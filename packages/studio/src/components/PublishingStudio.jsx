"use client";

import { hubCalendarEntries, scheduleApprovedHubDraft } from "../lib/publishing/hubSchedules.js";
import { useEffect, useMemo, useRef, useState } from "react";
import { canChooseHub, hubChoices, hubLabels, hubSelection } from "../lib/publishing/hubDraftDestinations.js";
import { useRouter } from "next/navigation";
import { PersistentPublishingCenter } from "../lib/publishing/PersistentPublishingCenter.js";
import DmAutomationPanel from "./DmAutomationPanel.jsx";
import GhlHubPublishingAccounts from "./GhlHubPublishingAccounts.jsx";
import { publishingProviderRegistry } from "../lib/publishing/PublishingProviderRegistry.js";
import { effectivePublishingDraftStatus, isActivePublishingQueueDraft, isPublishingDraftNeedsAttention, isScheduledPublishingStatus, PUBLISHING_PROVIDER_IDS, PUBLISHING_STATUS } from "../lib/publishing/publishingTypes.js";
import { zernioEngagementEntitlement } from "../lib/publishing/zernioEntitlements.js";
import { captionWithHashtags, draftMediaFields, orderedDraftMedia, publishingComposerValues, publishingDraftUpdateFromComposer, publishingScheduleIssue, queueEditSelection } from "../lib/publishing/publishingComposer.js";
import { publishingCalendarActions, publishingCalendarDateTime, publishingCalendarDetails, publishingScheduledEditPolicy } from "../lib/publishing/publishingCalendar.js";
import { clockPartsFromTime, resolvedScheduleTimeZone, scheduleFieldsForInstant, scheduledForFromFields, timeFromClockParts } from "../lib/publishing/scheduleTime.js";
import { getZernioConnectionOption, ZERNIO_CONNECTION_CATALOG } from "../lib/publishing/zernioConnectionCatalog.js";
import { cleanOAuthReturnUrl, connectionUrl, parseOAuthReturn } from "../lib/publishing/zernioOAuth.js";
import { useNearViewport } from "../lib/assets/useNearViewport.js";
import { CREATIVE_LIBRARY_PAGE_SIZE, libraryPageRemaining, libraryPageWindow } from "../lib/assets/libraryPaging.js";
import { fetchDurableCreativeAssets } from "../lib/intelligence/AssetLibraryService.js";
import { withTimeout } from "../lib/publishing/boundedRequest.js";

// Provider history can stall; bound it so the rest of the Publishing Center still loads.
const REMOTE_HISTORY_TIMEOUT_MS = 15000;
import { publishingLibraryAssets } from "../lib/publishing/publishingLibraryAssets.js";
import { attachmentFromLibraryAsset, draftAttachmentAvailability, libraryPickerEntries } from "../lib/publishing/publishingLibraryPicker.js";
import { publishingQueueCard, publishingQueueMedia, publishingSaveAvailability } from "../lib/publishing/publishingQueueCard.js";
import { publishingDuplicateSource, publishingNextAvailableSlot, publishingScheduleConfirmation, publishingSlotLabel, publishingSlotReservation, publishingTakenSlotKeys, publishingUpcomingSlots, publishingWeekScheduleSummary } from "../lib/publishing/publishingWeeklySlots.js";
import { useActiveCampaign } from "../lib/campaigns/CampaignContext.js";
import {
  EmptyState,
  ErrorState,
  ExperiencePage,
  LoadingState,
  PrimaryButton,
  SecondaryButton,
  StatusBadge,
  WorkspaceCard,
  WorkspaceHeader,
  WorkspaceHero,
  WorkspaceSection,
} from "./experience/ExperienceComponents.jsx";

/**
 * Slot suggestions are derived from the schedules this browser has loaded, so they must never read as a
 * guarantee about every device or the provider.
 */
const WEEKLY_SLOT_NOTE = "Based on the schedules this browser has loaded. Posts created on another device appear after the Calendar refreshes.";

const LEGACY_PLATFORM_OPTIONS = [
  { id: "instagram", label: "Instagram", enabled: true },
  { id: "tiktok", label: "TikTok", enabled: true },
  { id: "youtube", label: "YouTube", enabled: true },
  { id: "facebook", label: "Facebook", enabled: true },
  { id: "linkedin", label: "LinkedIn", enabled: false, flag: "publishing.linkedin" },
  { id: "pinterest", label: "Pinterest", enabled: false, flag: "publishing.pinterest" },
  { id: "threads", label: "Threads", enabled: false, flag: "publishing.threads" },
  { id: "x", label: "X", enabled: false, flag: "publishing.x" },
];

function Icon({ type, size = 18 }) {
  const paths = {
    publish: <><path d="M12 3v12M7 8l5-5 5 5" /><path d="M5 13v6h14v-6" /></>,
    ready: <path d="M20 6 9 17l-5-5" />,
    schedule: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
    history: <><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /><path d="M12 7v5l4 2" /></>,
    platform: <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c2.4 2.5 3.5 5.5 3.5 9s-1.1 6.5-3.5 9c-2.4-2.5-3.5-5.5-3.5-9S9.6 5.5 12 3z" /></>,
    asset: <><rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="8.5" cy="8.5" r="1.5" /><path d="m21 15-5-5L5 21" /></>,
    arrow: <path d="M5 12h14M13 6l6 6-6 6" />,
    attention: <><path d="M12 3 2.8 20h18.4L12 3Z" /><path d="M12 9v4M12 17h.01" /></>,
  };
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{paths[type]}</svg>;
}

function assetTitle(asset) { return asset?.title || asset?.name || asset?.description || "Untitled Asset"; }
function assetType(asset) { return asset?.type || asset?.kind || asset?.metadata?.assetType || "creative"; }
function providerPlatformId(platform) {
  if (platform?.zernioPlatform) return platform.zernioPlatform;
  if (platform && typeof platform === "object") return platform.id;
  return getZernioConnectionOption(platform)?.zernioPlatform || platform;
}
function accountForPlatform(accounts, platform) {
  const providerPlatform = providerPlatformId(platform);
  return accounts.find((account) => account.platform === providerPlatform && account.connected !== false) || null;
}
function accountsForPlatform(accounts, platform) {
  const providerPlatform = providerPlatformId(platform);
  return accounts.filter((account) => account.platform === providerPlatform && account.connected !== false);
}
function accountProvider(account) { return account?.provider || PUBLISHING_PROVIDER_IDS.MUAPI; }
function isReadOnlyProvider(providerId) { return providerId === PUBLISHING_PROVIDER_IDS.GHL_HUB || providerId === PUBLISHING_PROVIDER_IDS.POSTIZ; }
function isAccountOnlyProvider(providerId) { return providerId === PUBLISHING_PROVIDER_IDS.ZERNIO; }
function draftStatus(draft) {
  const provider = publishingProviderRegistry.get(draft.provider);
  return effectivePublishingDraftStatus(draft, provider.supportsCapability("schedulePost"));
}
function scheduledEditPolicy(draft) {
  return publishingScheduledEditPolicy(draft, publishingProviderRegistry.get(draft?.provider || undefined));
}

const PUBLISHING_OAUTH_RETURN_KEY = "creator_os_publishing_oauth_return";
function hashtagsToText(value) { return Array.isArray(value) ? value.join(", ") : ""; }

function readableDate(value, withTime = false) {
  if (!value) return "Not scheduled";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Date unavailable";
  return new Intl.DateTimeFormat(undefined, withTime
    ? { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }
    : { month: "short", day: "numeric", year: "numeric" }).format(date);
}

const TIME_ZONE_OPTIONS = (() => {
  try {
    return ["UTC", ...Intl.supportedValuesOf("timeZone")].filter((zone, index, zones) => zones.indexOf(zone) === index).sort();
  } catch {
    return ["UTC", "America/Los_Angeles", "America/Denver", "America/Chicago", "America/New_York", "Europe/London", "Europe/Paris", "Asia/Tokyo", "Australia/Sydney"];
  }
})();

function ScheduleControls({ date, time, timezone, onDateChange, onTimeChange, onTimezoneChange, labelPrefix }) {
  const timezones = [...new Set([timezone, ...TIME_ZONE_OPTIONS])].filter(Boolean).sort();
  const today = scheduleFieldsForInstant(new Date(), timezone).date;
  const clock = clockPartsFromTime(time);
  const inputClass = "mt-2 min-h-10 rounded-[var(--ms-radius-button)] border border-[var(--ms-color-border-subtle)] bg-[var(--ms-color-background)] px-3 text-xs text-white outline-none focus:border-[var(--ms-color-gold-primary)]";
  return <>
    <label className="block"><span className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[var(--ms-color-text-muted)]">Date</span><input aria-label={`${labelPrefix} date`} type="date" min={today} value={date} onChange={(event) => onDateChange(event.target.value)} className={inputClass} /></label>
    <fieldset className="block"><legend className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[var(--ms-color-text-muted)]">Time</legend><div className="mt-2 flex items-center gap-1"><select aria-label={`${labelPrefix} hour`} value={clock.hour} onChange={(event) => onTimeChange(timeFromClockParts(event.target.value, clock.minute, clock.period))} className={inputClass}>{Array.from({ length: 12 }, (_, index) => String(index + 1).padStart(2, "0")).map((hour) => <option key={hour} value={hour}>{hour}</option>)}</select><span>:</span><select aria-label={`${labelPrefix} minute`} value={clock.minute} onChange={(event) => onTimeChange(timeFromClockParts(clock.hour, event.target.value, clock.period))} className={inputClass}>{Array.from({ length: 60 }, (_, minute) => String(minute).padStart(2, "0")).map((minute) => <option key={minute} value={minute}>{minute}</option>)}</select><select aria-label={`${labelPrefix} AM or PM`} value={clock.period} onChange={(event) => onTimeChange(timeFromClockParts(clock.hour, clock.minute, event.target.value))} className={inputClass}><option value="AM">AM</option><option value="PM">PM</option></select></div></fieldset>
    <label className="block"><span className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[var(--ms-color-text-muted)]">Timezone</span><select aria-label={`${labelPrefix} timezone`} value={timezone} onChange={(event) => onTimezoneChange(event.target.value)} className={inputClass}>{timezones.map((zone) => <option key={zone} value={zone}>{zone}</option>)}</select></label>
  </>;
}

/**
 * The next unused publishing slots, offered as one-tap suggestions.
 *
 * Choosing a suggestion only fills the date, time, and timezone controls. The schedule is still sent by
 * Confirm Schedule, so looking at a suggestion can never book it.
 */
function SlotSuggestions({ slots, onPick, labelPrefix, note }) {
  if (!slots.length) return null;
  return <div className="w-full">
    <p className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[var(--ms-color-text-muted)]">{labelPrefix || "Next free slots"}</p>
    <div className="mt-2 flex flex-wrap gap-2">
      {slots.map((slot) => <button key={slot.key} type="button" onClick={() => onPick(slot)} title={`Fill in ${publishingSlotLabel(slot)}`} className="rounded-full border border-[var(--ms-color-border-subtle)] bg-black/10 px-3 py-1.5 text-[10px] font-semibold text-[var(--ms-color-text-secondary)] transition-colors hover:border-[var(--ms-color-gold-primary)] hover:text-white">{publishingSlotLabel(slot)}</button>)}
    </div>
    {note ? <p className="mt-2 text-[9px] leading-4 text-[var(--ms-color-text-muted)]">{note}</p> : null}
  </div>;
}

/**
 * The short weekday name for a local calendar date key (`YYYY-MM-DD`).
 *
 * The weekday is read from the calendar date itself, anchored at midday UTC, so the label can never slip onto
 * the neighbouring day for a viewer in another timezone. Display only: no schedule is derived from it.
 */
const WEEKDAY_SHORT_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function weeklyDayLabel(date) {
  const [year, month, day] = String(date || "").split("-").map(Number);
  if (![year, month, day].every(Number.isInteger)) return "";
  return WEEKDAY_SHORT_LABELS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()] || "";
}

/**
 * One day of the week: its weekday label and how many posts it holds.
 *
 * A day with scheduled posts is a solid gold chip carrying its count, so a scheduled day is never mistaken for
 * an empty one; an empty day is a muted dashed chip reading 0.
 */
function WeeklyDayCell({ day }) {
  const label = weeklyDayLabel(day.date);
  const filled = day.count > 0;
  const posts = day.count === 1 ? "post" : "posts";
  return <span
    title={`${label} ${day.date} · ${filled ? `${day.count} ${posts} scheduled` : "free"}`}
    aria-label={`${label} ${day.date}: ${filled ? `${day.count} ${posts} scheduled` : "free"}`}
    className={`inline-flex min-w-[34px] flex-col items-center justify-center gap-0.5 rounded-[var(--ms-radius-button)] px-1.5 py-1 text-center ${filled ? "bg-[var(--ms-color-gold-primary)] text-black" : "border border-dashed border-[var(--ms-color-border-subtle)] text-[var(--ms-color-text-muted)]"}`}
  >
    <span className={`text-[8px] font-bold uppercase tracking-[0.08em] ${filled ? "text-black/70" : ""}`}>{label}</span>
    <span className="text-[10px] font-bold leading-none">{day.count}</span>
  </span>;
}

/**
 * The weekly plan, shown in the composer whether or not a post is open yet.
 *
 * It is read-only planning information derived from the drafts this browser has loaded: how many posts the
 * next seven local days already hold, how full each day is, and which slot is still free. Offering the free
 * slot only fills the schedule controls of the focused post, so the panel itself can never schedule anything.
 */
function WeeklyPlanPanel({ summary, nextFreeSlot, scheduledNote = null, onUseNextSlot = null }) {
  return <div className="rounded-[var(--ms-radius-card-small)] border border-[var(--ms-color-border-subtle)] bg-black/10 p-3">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <p className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[var(--ms-color-text-muted)]">This week</p>
        <p className="mt-1 text-xs font-semibold">{summary.scheduledCount} {summary.scheduledCount === 1 ? "post" : "posts"} scheduled in the next 7 days</p>
      </div>
      <div className="flex flex-wrap items-center gap-1" aria-label="Scheduled posts per day for the next seven days">
        {summary.perDay.map((day) => <WeeklyDayCell key={day.date} day={day} />)}
      </div>
    </div>
    {scheduledNote
      ? <p className="mt-2 text-[10px] text-[var(--ms-color-text-muted)]">{scheduledNote}</p>
      : nextFreeSlot
        ? (onUseNextSlot
          ? <div className="mt-3 flex flex-wrap items-center gap-2"><span className="text-[10px] text-[var(--ms-color-text-muted)]">Next free slot</span><button type="button" onClick={onUseNextSlot} title="Fills the schedule controls with this slot. Nothing is sent until you confirm." className="rounded-full border border-[var(--ms-color-border-subtle)] px-3 py-1.5 text-[10px] font-semibold text-[var(--ms-color-text-secondary)] hover:border-[var(--ms-color-gold-primary)] hover:text-white">{publishingSlotLabel(nextFreeSlot)}</button></div>
          : <p className="mt-3 text-[10px] text-[var(--ms-color-text-secondary)]">Next free slot <span className="font-semibold text-white">{publishingSlotLabel(nextFreeSlot)}</span>. Open or create a post to use it.</p>)
        : <p className="mt-2 text-[10px] text-[var(--ms-color-warning)]">No free slot in the next seven days. Choose a date and time manually.</p>}
    <p className="mt-2 text-[9px] leading-4 text-[var(--ms-color-text-muted)]">{WEEKLY_SLOT_NOTE} A suggested slot is not a reservation until you confirm it.</p>
  </div>;
}

function calendarDateKey(value, timezone) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  const pad = (part) => String(part).padStart(2, "0");
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone || undefined,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(date);
    const values = Object.fromEntries(parts.map(({ type, value: part }) => [type, part]));
    return `${values.year}-${values.month}-${values.day}`;
  } catch {
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }
}

function monthCalendarDays(month) {
  const firstDay = new Date(month.getFullYear(), month.getMonth(), 1);
  const gridStart = new Date(firstDay);
  gridStart.setDate(firstDay.getDate() - firstDay.getDay());
  const dayCount = Math.ceil((firstDay.getDay() + new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate()) / 7) * 7;
  return Array.from({ length: dayCount }, (_, index) => {
    const date = new Date(gridStart);
    date.setDate(gridStart.getDate() + index);
    return date;
  });
}

function calendarTime(value, timezone) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "Time unavailable";
  try {
    return new Intl.DateTimeFormat(undefined, {
      hour: "numeric",
      minute: "2-digit",
      timeZone: timezone || undefined,
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(date);
  }
}

function statusTone(status) {
  if (status === PUBLISHING_STATUS.PUBLISHED) return "success";
  if (status === PUBLISHING_STATUS.FAILED || status === PUBLISHING_STATUS.CANCELLED) return "error";
  if (status === PUBLISHING_STATUS.SCHEDULED || status === PUBLISHING_STATUS.QUEUED) return "gold";
  if (status === PUBLISHING_STATUS.PARTIALLY_PUBLISHED) return "warning";
  return "neutral";
}

function inboxDate(value) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(date);
}

function inboxParticipant(conversation) {
  return conversation.participantName || conversation.participantId || "Unknown participant";
}

const ANALYTICS_METRIC_LABELS = [
  ["impressions", "Impressions"],
  ["reach", "Reach"],
  ["views", "Views"],
  ["likes", "Likes"],
  ["comments", "Comments"],
  ["shares", "Shares"],
  ["saves", "Saves"],
  ["clicks", "Clicks"],
  ["follows", "New follows"],
  ["reposts", "Reposts"],
  ["engagementRate", "Engagement"],
];

function formatMetric(key, value) {
  if (value === null || value === undefined) return "—";
  const formatted = typeof value === "number" ? new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(value) : String(value);
  return key === "engagementRate" ? `${formatted}%` : formatted;
}

function AnalyticsMetricGrid({ metrics }) {
  const entries = ANALYTICS_METRIC_LABELS.filter(([key]) => metrics?.[key] !== undefined && metrics?.[key] !== null);
  if (!entries.length) return <p className="mt-2 text-[9px] text-[var(--ms-color-text-muted)]">Metrics pending sync.</p>;
  return <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-5">{entries.map(([key, label]) => <div key={key}><p className="text-sm font-semibold">{formatMetric(key, metrics[key])}</p><p className="mt-0.5 text-[8px] uppercase tracking-[0.1em] text-[var(--ms-color-text-muted)]">{label}</p></div>)}</div>;
}

/**
 * The media thumbnail for one Queue card, picker entry, Calendar detail panel, or composer preview.
 *
 * Images come from the already-authenticated Creative Assets endpoint through its `variant=thumbnail`
 * rendering, so a card loads a small WebP instead of the original multi-megabyte file. A video shows a
 * poster tile with a play control and only mounts a `<video>` once the creator asks for it, so opening
 * the library, composer, or Queue downloads no video bytes. A preview that fails over all of its sources
 * reports the failure and can be retried. `publishingQueueMedia` refuses a private object key, so this
 * component can never render a stored R2 reference.
 */
function QueueMediaThumbnail({ media, eager = false }) {
  const [failedSources, setFailedSources] = useState([]);
  const [imageLoaded, setImageLoaded] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [frameRef, nearViewport] = useNearViewport({ enabled: !eager });
  const label = media?.title || "Post media";
  const fail = (source) => setFailedSources((sources) => (sources.includes(source) ? sources : [...sources, source]));
  const retry = () => { setFailedSources([]); setImageLoaded(false); setPlaying(false); setAttempt((value) => value + 1); };
  const imageUrl = media?.imageUrl && !failedSources.includes(media.imageUrl) ? media.imageUrl : null;
  const videoUrl = media?.videoUrl && !failedSources.includes(media.videoUrl) ? media.videoUrl : null;
  const frame = (children) => <div ref={frameRef} className="relative flex h-full w-full items-center justify-center overflow-hidden bg-black/20">{children}</div>;
  if (!eager && !nearViewport) return frame(<span role="status" aria-label={`Waiting to load ${label}`} className="absolute inset-0 animate-pulse bg-[var(--ms-color-panel)]" />);
  // A stored video shows its poster frame here — the same still the Creative Library shows — so a
  // card is recognizable before it plays. The still is a button, not a dead image: the play control
  // a video card has always had stays reachable, now drawn over the real frame.
  if (imageUrl) return frame(<>
    {!imageLoaded ? <span role="status" aria-label={`Loading ${label}`} className="absolute inset-0 animate-pulse bg-[var(--ms-color-panel)]" /> : null}
    <img key={`${imageUrl}#${attempt}`} src={imageUrl} alt={label} loading={eager ? "eager" : "lazy"} decoding="async" onLoad={() => setImageLoaded(true)} onError={() => fail(imageUrl)} className={`h-full w-full object-cover transition-opacity duration-200 ${imageLoaded ? "opacity-100" : "opacity-0"}`} />
    {media?.kind === "video" && videoUrl ? <button type="button" onClick={() => setPlaying(true)} aria-label={`Play ${label}`} className="absolute inset-0 flex items-center justify-center">
      <span className="flex h-10 w-10 items-center justify-center rounded-full border border-[var(--ms-color-gold-primary)] bg-black/40 text-[var(--ms-color-gold-primary)]"><svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg></span>
    </button> : null}
  </>);
  if (videoUrl && !playing) return frame(<button type="button" onClick={() => setPlaying(true)} aria-label={`Play ${label}`} className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-[var(--ms-color-gold-muted)] transition-colors hover:text-white">
    <span className="flex h-10 w-10 items-center justify-center rounded-full border border-[var(--ms-color-gold-primary)] bg-black/40 text-[var(--ms-color-gold-primary)]"><svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg></span>
    <span className="text-[8px] font-semibold uppercase tracking-[0.14em]">video · play</span>
  </button>);
  if (videoUrl) return <video key={`${videoUrl}#${attempt}`} src={videoUrl} poster={media.imageUrl || undefined} muted playsInline controls autoPlay preload="metadata" aria-label={label} onError={() => fail(videoUrl)} className="h-full w-full object-contain" />;
  return frame(<div className="flex h-full w-full flex-col items-center justify-center gap-1.5 px-3 text-center">
    <Icon type="asset" size={22} />
    <span className="text-[8px] font-semibold uppercase tracking-[0.14em] text-[var(--ms-color-gold-muted)]">{media?.kind || "no media"}{failedSources.length ? " · preview failed" : ""}</span>
    {failedSources.length ? <button type="button" onClick={retry} className="rounded-[var(--ms-radius-button)] border border-[var(--ms-color-border-subtle)] px-2 py-1 text-[8px] font-semibold uppercase tracking-[0.12em] text-[var(--ms-color-text-secondary)] hover:text-white">Retry</button> : null}
  </div>);
}

export default function PublishingStudio() {
  const router = useRouter();
  const { activeCampaign } = useActiveCampaign();
  const centerRef = useRef(null);
  const uploadInputRef = useRef(null);
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [libraryPickerOpen, setLibraryPickerOpen] = useState(false);
  const [libraryQuery, setLibraryQuery] = useState("");
  // Both Publishing Center asset surfaces page exactly like the Creative Library: twelve cards first and
  // twelve more per request, so neither surface mounts the whole account library at once.
  const [libraryPickerVisibleCount, setLibraryPickerVisibleCount] = useState(CREATIVE_LIBRARY_PAGE_SIZE);
  const [creativeWorkVisibleCount, setCreativeWorkVisibleCount] = useState(CREATIVE_LIBRARY_PAGE_SIZE);
  const [libraryDegraded, setLibraryDegraded] = useState(false);
  const [assets, setAssets] = useState([]);
  const [drafts, setDrafts] = useState([]);
  const [proposalId, setProposalId] = useState("");
  const [importingDraft, setImportingDraft] = useState(false);
  const [browserDrafts, setBrowserDrafts] = useState([]);
  const [syncingDrafts, setSyncingDrafts] = useState(false);
  const [migratingDrafts, setMigratingDrafts] = useState(false);
  const [history, setHistory] = useState([]);
  const [accounts, setAccounts] = useState([]);
  const [engagementEntitlement, setEngagementEntitlement] = useState(() => zernioEngagementEntitlement([]));
  const [providerId, setProviderId] = useState(PUBLISHING_PROVIDER_IDS.MUAPI);
  const [hubDestinations, setHubDestinations] = useState({ loading: true, accounts: [], error: null });
  const [previewMediaId, setPreviewMediaId] = useState(null);
  const [accountsError, setAccountsError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [remoteHistoryError, setRemoteHistoryError] = useState(null);
  const [scheduleSyncedAt, setScheduleSyncedAt] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const schedulePendingRef = useRef(new Set());
  const [notice, setNotice] = useState(null);
  const [draftEdits, setDraftEdits] = useState({});
  const [focusedDraftId, setFocusedDraftId] = useState(null);
  const [activeView, setActiveView] = useState("create");
  const [inboxConversations, setInboxConversations] = useState([]);
  const [selectedInboxConversation, setSelectedInboxConversation] = useState(null);
  const [inboxMessages, setInboxMessages] = useState([]);
  const [inboxLoading, setInboxLoading] = useState(false);
  const [inboxMessagesLoading, setInboxMessagesLoading] = useState(false);
  const [inboxError, setInboxError] = useState(null);
  const [inboxMessagesError, setInboxMessagesError] = useState(null);
  const [inboxReply, setInboxReply] = useState("");
  const [inboxReplySending, setInboxReplySending] = useState(false);
  const [inboxReplyError, setInboxReplyError] = useState(null);
  const [analytics, setAnalytics] = useState(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [analyticsError, setAnalyticsError] = useState(null);
  const inboxRequestRef = useRef(0);
  const [scheduleDraftId, setScheduleDraftId] = useState(null);
  const [selectedCalendarDraftId, setSelectedCalendarDraftId] = useState(null);
  const [calendarRescheduleDraftId, setCalendarRescheduleDraftId] = useState(null);
  const [scheduleDate, setScheduleDate] = useState("");
  const [scheduleTime, setScheduleTime] = useState("");
  const [scheduleTimezone, setScheduleTimezone] = useState(() => resolvedScheduleTimeZone());
  const [calendarMonth, setCalendarMonth] = useState(() => {
    const today = new Date();
    return new Date(today.getFullYear(), today.getMonth(), 1);
  });
  const libraryPublishPath = "/studio/asset-library?mode=publish&returnTo=publishing";
  const platformOptions = providerId === PUBLISHING_PROVIDER_IDS.ZERNIO
    ? ZERNIO_CONNECTION_CATALOG
    : LEGACY_PLATFORM_OPTIONS;

  const publishingViews = [
    { id: "create", label: "Create", detail: "Choose creative work" },
    { id: "inbox", label: "Inbox", detail: "Manage conversations" },
    { id: "automations", label: "Automations", detail: "Turn comments into DMs" },
    { id: "calendar", label: "Calendar", detail: "See what is scheduled" },
    { id: "queue", label: "Queue", detail: "Review drafts and actions" },
    { id: "analytics", label: "Analytics", detail: "Review performance" },
    { id: "accounts", label: "Accounts", detail: "Manage destinations" },
    { id: "history", label: "History", detail: "Review what went live" },
  ];

  const reload = async (center = centerRef.current) => {
    if (!center) return;
    try {
      await center.refreshDrafts();
      if (centerRef.current !== center) return;
      setBrowserDrafts([]); // Legacy browser drafts have no verified owner.
      const localAssets = center.getAvailableAssets();
      let durableAssets = [];
      let durableFailed = false;
      try { durableAssets = await fetchDurableCreativeAssets(); } catch { durableFailed = true; /* Local assets remain usable during a Library outage. */ }
      setAssets(publishingLibraryAssets(localAssets, durableAssets));
      // Attachment availability is only asserted against a fully loaded account library, so a Library
      // outage never reads to a creator as "your media is gone".
      setLibraryDegraded(durableFailed);
      let remoteHistory = [];
      try {
        remoteHistory = await withTimeout(center.runDraftAction(() => center.getRemoteHistory()), REMOTE_HISTORY_TIMEOUT_MS, "Maven Social scheduled posts did not respond in time.");
        setRemoteHistoryError(null);
        setScheduleSyncedAt(new Date().toISOString());
      } catch (error) {
        setRemoteHistoryError(error.message || "Maven Social scheduled posts are unavailable; showing the saved schedule.");
      }
      if (centerRef.current !== center) return;
      setDrafts(center.getDrafts());
      const localHistory = center.getHistory();
      const byId = new Map();
      [...remoteHistory, ...localHistory].forEach((item) => {
        if (item?.id) byId.set(item.id, item);
      });
      setHistory([...byId.values()]);
      try {
        const connectedAccounts = await center.getConnectedAccounts();
        setAccounts(connectedAccounts);
        if (center.publishingProvider.id === PUBLISHING_PROVIDER_IDS.ZERNIO) {
          setEngagementEntitlement(center.publishingProvider.engagementEntitlement || await center.getEngagementEntitlement() || zernioEngagementEntitlement(connectedAccounts));
        }
        setAccountsError(null);
      } catch (error) {
        setAccounts([]);
        setAccountsError(error);
      }
      setLoadError(null);
    } catch (error) {
      if (centerRef.current === center) {
        setDrafts(center.getDrafts());
        setLoadError(error.message || "Unable to load publishing information");
      }
    } finally {
      setLoading(false);
    }
  };

  const refreshConnectedAccounts = async (center = centerRef.current) => {
    if (!center) return;
    try {
      const connectedAccounts = await center.getConnectedAccounts();
      setAccounts(connectedAccounts);
      if (center.publishingProvider.id === PUBLISHING_PROVIDER_IDS.ZERNIO) {
        setEngagementEntitlement(center.publishingProvider.engagementEntitlement || await center.getEngagementEntitlement() || zernioEngagementEntitlement(connectedAccounts));
      } else {
        setEngagementEntitlement(zernioEngagementEntitlement([]));
      }
    } catch (error) {
      setAccountsError(error);
      // The account endpoint remains the source of truth; keep the current state on a transient refresh failure.
    }
  };

  const switchProvider = async (nextProviderId) => {
    const provider = publishingProviderRegistry.get(nextProviderId);
    const center = new PersistentPublishingCenter({ publishingProvider: provider });
    centerRef.current = center;
    setAccounts([]);
    setProviderId(nextProviderId);
    if (nextProviderId !== PUBLISHING_PROVIDER_IDS.ZERNIO) setEngagementEntitlement(zernioEngagementEntitlement([]));
    await reload(center);
  };

  useEffect(() => {
    const center = new PersistentPublishingCenter();
    centerRef.current = center;
    const returnedFromOAuth = window.sessionStorage.getItem(PUBLISHING_OAUTH_RETURN_KEY) === "1";
    if (returnedFromOAuth) window.sessionStorage.removeItem(PUBLISHING_OAUTH_RETURN_KEY);
    const params = new URLSearchParams(window.location.search);
    const oauthReturn = returnedFromOAuth ? parseOAuthReturn(params) : null;
    if (oauthReturn?.kind === "success") {
      setNotice({ tone: "success", text: "Maven Social account connected successfully." });
    } else if (oauthReturn?.kind === "error") {
      setNotice({ tone: "error", text: oauthReturn.message });
    }
    if (oauthReturn) {
      const cleanedUrl = cleanOAuthReturnUrl(window.location.href);
      window.history.replaceState(window.history.state, "", cleanedUrl);
    }
    const draftId = params.get("draft");
    if (draftId) {
      setFocusedDraftId(draftId);
      setNotice({ tone: "success", text: "Publishing draft created from Creative Library. Add caption details, choose destinations, then publish or schedule." });
    }
    void reload(center);
    if (returnedFromOAuth) void refreshConnectedAccounts(center);
    return () => { centerRef.current = null; };
  }, []);

  // A changed search term is a new result set, so the picker restarts at its first page rather than mixing two
  // batches. Attaching or replacing an asset is not a search change, so it leaves the revealed cards where they
  // are, and a later library refresh only ever appends to what is already shown.
  useEffect(() => { setLibraryPickerVisibleCount(CREATIVE_LIBRARY_PAGE_SIZE); }, [libraryQuery]);

  const loadInboxMessages = async (conversation, center = centerRef.current) => {
    if (!conversation || !center) return;
    const requestId = inboxRequestRef.current + 1;
    inboxRequestRef.current = requestId;
    setSelectedInboxConversation(conversation);
    setInboxMessages([]);
    setInboxMessagesError(null);
    setInboxReply("");
    setInboxReplyError(null);
    setInboxMessagesLoading(true);
    try {
      const response = await center.getInboxMessages(conversation.id, { accountId: conversation.accountId, sortOrder: "asc" });
      if (requestId !== inboxRequestRef.current) return;
      setInboxMessages(Array.isArray(response.messages) ? response.messages : []);
    } catch (error) {
      if (requestId !== inboxRequestRef.current) return;
      setInboxMessagesError(error);
    } finally {
      if (requestId === inboxRequestRef.current) setInboxMessagesLoading(false);
    }
  };

  const sendInboxReply = async (event) => {
    event.preventDefault();
    const conversation = selectedInboxConversation;
    const text = inboxReply.trim();
    if (!conversation || !text || inboxReplySending) return;
    setInboxReplySending(true);
    setInboxReplyError(null);
    try {
      const result = await centerRef.current.sendInboxMessage(conversation.id, text, { accountId: conversation.accountId });
      if (result?.success === false) throw new Error("Maven Social did not accept the message.");
      setInboxReply("");
      await loadInboxMessages(conversation);
    } catch (error) {
      setInboxReplyError(error);
    } finally {
      setInboxReplySending(false);
    }
  };

  useEffect(() => {
    if (activeView !== "analytics" || providerId !== PUBLISHING_PROVIDER_IDS.ZERNIO) return undefined;
    let cancelled = false;
    setAnalyticsLoading(true);
    setAnalyticsError(null);
    void centerRef.current.getAnalytics().then((result) => {
      if (!cancelled) setAnalytics(result);
    }).catch((error) => {
      if (!cancelled) {
        setAnalytics(null);
        setAnalyticsError(error);
      }
    }).finally(() => {
      if (!cancelled) setAnalyticsLoading(false);
    });
    return () => { cancelled = true; };
  }, [activeView, providerId]);

  useEffect(() => {
    if (activeView !== "inbox") return undefined;
    if (providerId !== PUBLISHING_PROVIDER_IDS.ZERNIO) {
      setInboxConversations([]);
      setSelectedInboxConversation(null);
      setInboxMessages([]);
      setInboxError(null);
      return undefined;
    }
    const center = centerRef.current;
    let cancelled = false;
    setInboxLoading(true);
    setInboxError(null);
    setSelectedInboxConversation(null);
    setInboxMessages([]);
    void (async () => {
      try {
        const response = await center.listInboxConversations();
        if (cancelled) return;
        const conversations = Array.isArray(response.conversations) ? response.conversations : [];
        setInboxConversations(conversations);
        if (conversations[0]) await loadInboxMessages(conversations[0], center);
      } catch (error) {
        if (!cancelled) {
          setInboxConversations([]);
          setInboxError(error);
        }
      } finally {
        if (!cancelled) setInboxLoading(false);
      }
    })();
    return () => {
      cancelled = true;
      inboxRequestRef.current += 1;
    };
  }, [activeView, providerId]);

  useEffect(() => {
    const refreshOnReturn = () => {
      if (window.sessionStorage.getItem(PUBLISHING_OAUTH_RETURN_KEY) !== "1") return;
      window.sessionStorage.removeItem(PUBLISHING_OAUTH_RETURN_KEY);
      void refreshConnectedAccounts();
    };
    window.addEventListener("pageshow", refreshOnReturn);
    window.addEventListener("focus", refreshOnReturn);
    return () => {
      window.removeEventListener("pageshow", refreshOnReturn);
      window.removeEventListener("focus", refreshOnReturn);
    };
  }, []);

  const [hubCalendar, setHubCalendar] = useState({ posts: null, error: null, loading: false });
  const [hubRefresh, setHubRefresh] = useState(0);
  useEffect(() => {
    if (activeView !== "calendar") return;
    let active = true;
    setHubCalendar({ posts: null, error: null, loading: true });
    publishingProviderRegistry.get(PUBLISHING_PROVIDER_IDS.GHL_HUB).getHubSchedules()
      .then(posts => {
        if (active) setHubCalendar({ posts: hubCalendarEntries(drafts, posts, resolvedScheduleTimeZone()), error: null, loading: false });
      })
      .catch(error => {
        if (active) setHubCalendar({ posts: null, error: error.message || "Hub calendar unavailable.", loading: false });
      });
    return () => { active = false; };
  }, [activeView, hubRefresh, drafts]);

  const scheduled = useMemo(() => {
    const local = drafts.filter(draft => isScheduledPublishingStatus(draftStatus(draft)));
    if (activeView !== "calendar" || !hubCalendar.posts) return local;
    return [...local.filter(d => d.provider !== PUBLISHING_PROVIDER_IDS.GHL_HUB), ...hubCalendar.posts];
  }, [drafts, hubCalendar.posts, activeView]);
  const calendarDays = useMemo(() => monthCalendarDays(calendarMonth), [calendarMonth]);
  const scheduledByDate = useMemo(() => {
    const grouped = new Map();
    scheduled.forEach((draft) => {
      const dateKey = calendarDateKey(draft.scheduledAt, draft.timezone);
      if (!dateKey) return;
      const entries = grouped.get(dateKey) || [];
      entries.push(draft);
      grouped.set(dateKey, entries);
    });
    return grouped;
  }, [scheduled]);
  const calendarMonthHasScheduled = useMemo(() => calendarDays.some((date) => (
    date.getMonth() === calendarMonth.getMonth()
      && Boolean(scheduledByDate.get(calendarDateKey(date))?.length)
  )), [calendarDays, calendarMonth, scheduledByDate]);
  const selectedCalendarDraft = scheduled.find((draft) => draft.id === selectedCalendarDraftId) || null;
  const todayDateKey = calendarDateKey(new Date());
  const calendarMonthLabel = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" }).format(calendarMonth);
  const published = useMemo(() => history.filter((item) => item.status === PUBLISHING_STATUS.PUBLISHED || item.status === PUBLISHING_STATUS.PARTIALLY_PUBLISHED), [history]);
  const queueDrafts = useMemo(() => drafts.filter(isActivePublishingQueueDraft), [drafts]);
  const attention = useMemo(() => queueDrafts.filter(isPublishingDraftNeedsAttention), [queueDrafts]);
  const draftMap = useMemo(() => new Map(drafts.map((draft) => [draft.id, draft])), [drafts]);
  const focusedDraft = useMemo(() => drafts.find((draft) => draft.id === focusedDraftId) || null, [drafts, focusedDraftId]);
  const focusedComposerValues = focusedDraft ? publishingComposerValues(focusedDraft, draftEdits[focusedDraft.id]) : null;
  // The live Library record is preferred for the preview, so a draft keeps showing its media even when only the
  // stored asset id survived; the draft's own snapshot remains the fallback.
  const focusedMedia = focusedComposerValues ? orderedDraftMedia(focusedComposerValues, assets) : [];
  const previewItem = focusedMedia.find((item, index) => (item.id || index) === previewMediaId) || focusedMedia[0];
  const focusedPreviewAsset = previewItem?.asset;
  // Saving is gated on real changes, so a Queue or composer save can never re-submit an unchanged post to
  // the provider, and the label states whether the provider or only the local draft is being written.
  const focusedSaveAction = publishingSaveAvailability(
    focusedDraft,
    focusedDraft ? draftEdits[focusedDraft.id] || null : null,
    focusedDraft ? scheduledEditPolicy(focusedDraft) : {},
  );
  const focusedHasPendingEdits = focusedSaveAction.hasPendingEdits;
  const focusedAttachment = focusedDraft ? draftAttachmentAvailability(focusedComposerValues, assets, { authoritative: !libraryDegraded }) : null;
  const showHubDestination = canChooseHub(focusedDraft);
  const allowCarousel = focusedDraft
    ? focusedDraft.id.startsWith("mcp-") || focusedDraft.provider === PUBLISHING_PROVIDER_IDS.GHL_HUB
    : providerId === PUBLISHING_PROVIDER_IDS.GHL_HUB;

  const focusedGhlDestinationMissing = focusedDraft?.provider === PUBLISHING_PROVIDER_IDS.GHL_HUB
    && publishingScheduleIssue(focusedDraft, hubDestinations.accounts, providerPlatformId, draftEdits[focusedDraft.id]);
  const focusedPreviewAccount = focusedComposerValues?.platforms.map(platform => {
    const selected = focusedComposerValues.accountIds[platform] || focusedComposerValues.platformOverrides[platform]?.accountId;
    const available = focusedDraft.provider === PUBLISHING_PROVIDER_IDS.GHL_HUB ? hubDestinations.accounts : accounts;
    return accountsForPlatform(available, platform).find(account => String(account.id) === String(selected)
      && accountProvider(account) === focusedDraft.provider);
  }).find(Boolean);
  useEffect(() => {
    if (!["create", "queue"].includes(activeView) || !showHubDestination) return;
    let active = true;
    setHubDestinations({ loading: true, accounts: [], error: null });
    publishingProviderRegistry.get(PUBLISHING_PROVIDER_IDS.GHL_HUB).getConnectedAccounts().then(accounts => {
      if (active) setHubDestinations({ loading: false, accounts, error: null });
    }).catch(error => {
      if (active) setHubDestinations({ loading: false, accounts: [], error });
    });
    return () => { active = false; };
  }, [activeView, showHubDestination]);
  const nextScheduled = useMemo(() => scheduled.filter((draft) => draft.scheduledAt)
    .sort((a, b) => new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime())[0] || null, [scheduled]);
  // Weekly planning stays read-only: the summary and the suggestions are derived from the drafts this browser
  // already knows about, and nothing here can schedule a post.
  const weekSummary = useMemo(() => publishingWeekScheduleSummary(drafts, { timezone: resolvedScheduleTimeZone() }), [drafts]);
  const composerWeekSummary = useMemo(() => publishingWeekScheduleSummary(drafts, { timezone: scheduleTimezone }), [drafts, scheduleTimezone]);
  const weeklySlots = useMemo(() => nextSlots(4), [drafts, scheduleDraftId, scheduleDate, scheduleTime, scheduleTimezone]);
  const nextFreeSlot = weeklySlots[0] || null;
  const pickerEntries = useMemo(() => libraryPickerEntries(assets, { query: libraryQuery }), [assets, libraryQuery]);
  // Both surfaces map a window rather than the whole result set, so the first page mounts twelve thumbnails and
  // Load More can only append the next twelve of the same sorted, already-filtered order: no duplicate, no
  // skipped asset, and the existing ordering is untouched.
  const pickerVisibleEntries = useMemo(() => libraryPageWindow(pickerEntries, libraryPickerVisibleCount), [pickerEntries, libraryPickerVisibleCount]);
  const pickerRemainingEntries = useMemo(() => libraryPageRemaining(pickerEntries, libraryPickerVisibleCount), [pickerEntries, libraryPickerVisibleCount]);
  const creativeWorkAssets = useMemo(() => libraryPageWindow(assets, creativeWorkVisibleCount), [assets, creativeWorkVisibleCount]);
  const creativeWorkRemaining = useMemo(() => libraryPageRemaining(assets, creativeWorkVisibleCount), [assets, creativeWorkVisibleCount]);
  const activePlatforms = useMemo(() => [...new Set([
    ...accounts.map((account) => account.platform).filter(Boolean),
    ...drafts.flatMap((draft) => draft.platforms || []),
    ...history.flatMap((item) => item.platforms || []),
  ])], [accounts, drafts, history]);

  const persistDraftAction = (action, expectedDraft) => {
    const center = centerRef.current;
    return center.runDraftAction(() => action(center), expectedDraft);
  };

  const createDraft = async (asset) => {
    try {
      const draft = await persistDraftAction(center => center.createDraftFromAsset(asset));
      setFocusedDraftId(draft.id);
      setNotice({ tone: "success", text: `Draft created for ${assetTitle(asset)}.` });
      void reload();
      return draft;
    } catch (error) {
      setNotice({ tone: "error", text: error.message || "Unable to create draft." });
      return null;
    }
  };

  const createBlankDraft = async () => {
    try {
      const draft = await persistDraftAction(center => center.createDraft({ caption: "", title: "" }));
      setFocusedDraftId(draft.id);
      setNotice({ tone: "success", text: "Blank publishing draft created. Add content, an optional asset, and a destination." });
      void reload();
      return draft;
    } catch (error) {
      setNotice({ tone: "error", text: error.message || "Unable to create draft." });
      return null;
    }
  };

  const importCommittedDraft = async (event) => {
    event.preventDefault();
    if (importingDraft) return;
    const id = proposalId.trim();
    if (!/^[A-Za-z0-9_-]{43}$/.test(id)) {
      setNotice({ tone: "error", text: "Enter a valid MCP proposal ID." });
      return;
    }
    setImportingDraft(true);
    try {
      const response = await fetch(`/api/publishing/committed-drafts/${id}`, { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Unable to import the MCP draft.");
      const center = centerRef.current;
      if (result.accountId !== center.accountId) throw new Error("Your signed-in account changed. Reload Publishing.");
      const counts = await center.importMcpDrafts([result.draft], result.accountId);
      if (counts.failed) throw new Error(counts.error || "Unable to import the MCP draft.");
      setDrafts(center.getDrafts());
      setProposalId("");
      setNotice({ tone: "success", text: counts.imported ? "MCP draft imported into Queue." : "This MCP draft was already synced." });
    } catch (error) {
      setNotice({ tone: "error", text: error.message || "Unable to import the MCP draft." });
    } finally {
      setImportingDraft(false);
    }
  };

  const syncMcpDrafts = async () => {
    if (syncingDrafts) return;
    const center = centerRef.current;
    const accountId = center.accountId;
    const counts = { imported: 0, skipped: 0, failed: 0 };
    let errorMessage;
    setSyncingDrafts(true);
    try {
      let after;
      do {
        const query = after ? `?after=${encodeURIComponent(after)}` : "";
        const response = await fetch(`/api/publishing/committed-drafts${query}`, { cache: "no-store" });
        const page = await response.json();
        if (!response.ok) throw new Error(page.error || "Unable to retrieve MCP drafts.");
        if (page.accountId !== accountId) throw new Error("Your signed-in account changed. Reload Publishing.");
        const result = await center.importMcpDrafts(page.drafts, accountId);
        for (const key of Object.keys(counts)) counts[key] += result[key];
        errorMessage ||= result.error;
        after = page.nextCursor;
      } while (after);
    } catch (error) {
      errorMessage = error.message;
    } finally {
      setDrafts(center.getDrafts());
      setNotice({
        tone: errorMessage || counts.failed ? "error" : "success",
        text: `MCP sync: ${counts.imported} imported, ${counts.skipped} skipped, ${counts.failed} failed.${errorMessage ? ` ${errorMessage}` : ""}`,
      });
      setSyncingDrafts(false);
    }
  };

  const importBrowserDrafts = async () => {
    if (migratingDrafts || !window.confirm(`Import ${browserDrafts.length} drafts from this browser into your signed-in account? Continue only if these drafts belong to you. Original browser drafts will be kept.`)) return;
    const center = centerRef.current;
    const accountId = center.accountId;
    setMigratingDrafts(true);
    try {
      const counts = await center.importBrowserDrafts(browserDrafts, accountId);
      if (!counts.failed) {
        window.localStorage.setItem(`publishing-draft-imported:${accountId}`, "1");
        setBrowserDrafts([]);
      }
      setDrafts(center.getDrafts());
      setNotice({
        tone: counts.failed ? "error" : "success",
        text: `Browser drafts: ${counts.imported} imported, ${counts.skipped} skipped, ${counts.failed} failed.${counts.error ? ` ${counts.error}` : ""}`,
      });
    } catch (error) {
      setNotice({ tone: "error", text: error.message || "Unable to import browser drafts." });
    } finally {
      setMigratingDrafts(false);
    }
  };

  const editQueuedDraft = async (draft) => {
    const selection = queueEditSelection(draft);
    if (selection.providerId !== providerId) await switchProvider(selection.providerId);
    setFocusedDraftId(selection.focusedDraftId);
    setActiveView(selection.activeView);
    if (draft.scheduledAt) openSchedule(draft);
    setNotice({ tone: "neutral", text: "Editing saved draft. Save Draft to update this queue item." });
  };

  const setDraftMedia = (draftId, items) => {
    const base = drafts.find(draft => draft.id === draftId);
    setDraftEdits(current => ({
      ...current,
      [draftId]: { ...(current[draftId] || { base }), ...draftMediaFields(items) },
    }));
  };

  const appendCarouselMedia = (draftId, nextAssets) => {
    const next = [...focusedMedia];
    for (const asset of nextAssets) {
      const id = String(asset.assetId || asset.id);
      if (!next.some(item => item.id === id)) next.push({ id, asset });
    }
    if (next.length > 10) throw new Error("GoHighLevel supports up to 10 media items per Instagram post.");
    setDraftMedia(draftId, next);
    setPreviewMediaId(String(nextAssets[0].assetId || nextAssets[0].id));
  };

  const moveDraftMedia = (index, offset) => {
    const next = [...focusedMedia];
    const newIndex = index + offset;
    if (newIndex < 0 || newIndex >= next.length) return;
    [next[index], next[newIndex]] = [next[newIndex], next[index]];
    setDraftMedia(focusedDraft.id, next);
  };

  const attachLibraryMedia = (asset) => {
    if (!asset) return;
    if (!focusedDraft) {
      setLibraryPickerOpen(false);
      createDraft(asset);
      return;
    }
    let attachment;
    try {
      if (allowCarousel) {
        appendCarouselMedia(focusedDraft.id, [asset]);
        setLibraryPickerOpen(false);
        return;
      }
      attachment = attachmentFromLibraryAsset(asset, { assets: focusedComposerValues?.assets, assetIds: focusedComposerValues?.assetIds });
    } catch (error) {
      setNotice({ tone: "error", text: error.message || "Unable to attach this media." });
      return;
    }
    updateDraftEdit(focusedDraft.id, "assets", attachment.assets);
    updateDraftEdit(focusedDraft.id, "assetIds", attachment.assetIds);
    setLibraryPickerOpen(false);
    setNotice({
      tone: "success",
      text: attachment.changed
        ? `${assetTitle(asset)} attached to this post. Save Draft, then schedule or publish to keep it.`
        : `${assetTitle(asset)} is already attached to this post.`,
    });
  };

  const attachLocalMedia = async (event) => {
    const files = Array.from(event.target.files || []);
    event.target.value = "";
    if (!files.length || uploadingMedia) return;
    if (allowCarousel && focusedMedia.length + files.length > 10) {
      setNotice({ tone: "error", text: "GoHighLevel supports up to 10 media items per Instagram post." });
      return;
    }
    setUploadingMedia(true);
    setNotice(null);
    try {
      const uploaded = [];
      for (const file of files) {
        const body = new FormData();
        body.append("file", file);
        const response = await fetch("/api/publishing/media", { method: "POST", credentials: "include", body });
        const result = await response.json().catch(() => ({}));
        if (!response.ok || !result.asset) throw new Error(result.error || "Unable to upload media.");
        uploaded.push(result.asset);
        if (focusedDraft && allowCarousel) appendCarouselMedia(focusedDraft.id, uploaded);
      }
      if (focusedDraft) {
        if (!allowCarousel) setDraftMedia(focusedDraft.id, [{ id: uploaded[0].id, asset: uploaded[0] }]);
      } else {
        const draft = await persistDraftAction(center => center.createDraft({ assets: uploaded, assetIds: uploaded.map(asset => asset.id) }));
        setFocusedDraftId(draft.id);
      }
      setNotice({ tone: "success", text: files.length === 1 ? `${files[0].name} attached to this post.` : `${files.length} media items attached.` });
      await reload();
    } catch (error) {
      setNotice({ tone: "error", text: error.message || "Unable to attach media." });
    } finally {
      setUploadingMedia(false);
    }
  };

  const draftField = (draft, field) => draftEdits[draft.id]?.[field] ?? (field === "hashtags" ? hashtagsToText(draft.hashtags) : draft[field] || "");
  const scheduleIssueForDraft = (draft) => {
    if (draft.provider !== PUBLISHING_PROVIDER_IDS.GHL_HUB) return publishingScheduleIssue(draft, accounts, providerPlatformId, draftEdits[draft.id]);
    if (draft.status !== PUBLISHING_STATUS.DRAFT) return "Only an unscheduled GHL draft can be scheduled.";
    const source = providerId === draft.provider ? accounts : hubDestinations.accounts;
    return publishingScheduleIssue(draft, source.filter(a => a.provider === draft.provider), platform => platform, draftEdits[draft.id]);
  };

  const updateDraftEdit = (draftId, field, value) => {
    const base = drafts.find(draft => draft.id === draftId);
    setDraftEdits((current) => ({
      ...current,
      [draftId]: {
        ...(current[draftId] || { base }),
        [field]: value,
      },
    }));
  };

  const saveDraftEdits = async (draft, options = {}) => {
    const edits = draftEdits[draft.id];
    const updates = publishingDraftUpdateFromComposer(draft, edits || {});
    const center = centerRef.current;
    const policy = scheduledEditPolicy(draft);
    const scheduledOnProvider = policy.contentUpdatesProvider;
    try {
      // A scheduled post belongs to the provider, so the edit is submitted there first and only reported as saved
      // after the provider confirms it. Nothing is written locally that the provider never accepted.
      if (policy.scheduledOnProvider && !policy.canEditContent) {
        throw new Error("this post is already scheduled and cannot be edited in place. Cancel the schedule to change it.");
      }
      const updated = await persistDraftAction(active => scheduledOnProvider
        ? active.updateScheduledDraft(draft.id, updates)
        : active.updateDraft(draft.id, updates), edits?.base || draft);
      setDraftEdits((current) => {
        const next = { ...current };
        delete next[draft.id];
        return next;
      });
      setDrafts(center.getDrafts());
      if (!options.silent) {
        setNotice({ tone: "success", text: scheduledOnProvider ? "Scheduled post updated in Maven Social." : "Draft saved." });
        if (options.returnToQueue) setActiveView("queue");
      }
      await reload();
      return updated;
    } catch (error) {
      setNotice({
        tone: "error",
        text: `Nothing was saved: ${error.message || "the provider did not accept this change."}`,
      });
      // The pending edits stay on screen so the creator can retry instead of believing they were stored.
      setDrafts(center.getDrafts());
      return null;
    }
  };

  const verifyCampaignApproval = async (saved) => {
    const campaignMatch = /^campaign-([a-f0-9]{64})-(.+)$/.exec(saved.id);
    if (campaignMatch) {
      const [, batchId, format] = campaignMatch;
      if (!["instagram-static", "instagram-carousel", "facebook-post"].includes(format)) {
        throw new Error("Export this format from Campaigns for its destination.");
      }
      const response = await fetch(`/api/projects/${encodeURIComponent(saved.campaignId)}/content-batch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "status", batchId }),
      });
      const batch = await response.json().catch(() => null);
      const item = batch?.items?.find(entry => entry.format === format);
      if (!response.ok || !item?.approved || item.revision !== saved.draftRevision) {
        throw new Error("Review and approve the saved revision in Campaigns first.");
      }
    }
    return Boolean(campaignMatch);
  };

  const sendGhlDraft = async (draft) => {
    if (!window.confirm("Approve the displayed caption, media and destinations for an unscheduled GHL draft?")) return;
    setBusyId(draft.id);
    try {
      const saved = await saveDraftEdits(draft, { silent: true });
      if (!saved) return;
      const campaignMatch = await verifyCampaignApproval(saved);
      const post = await persistDraftAction(center => center.sendGhlDraft(draft.id, { campaignApproved: Boolean(campaignMatch) }), saved);
      setNotice({ tone: "success", text: `GHL draft confirmed (${post.id}). It is unscheduled. Choose Schedule to approve a delivery time.` });
      await reload();
    } catch (error) {
      setNotice({ tone: "error", text: error.message || "GHL draft was not confirmed. Check GHL before retrying." });
    } finally { setBusyId(null); }
  };

  const saveDraftDestinations = async (draft, platforms, accountIds, platformOverrides, publishingProvider) => {
    const base = draftEdits[draft.id]?.base || draft;
    const saved = await persistDraftAction(center =>
      center.updateDraftPlatforms(draft.id, platforms, { accountIds, platformOverrides, publishingProvider }), base);
    setDraftEdits(current => current[draft.id]
      ? { ...current, [draft.id]: { ...current[draft.id], base: saved } }
      : current);
    setDrafts(current => current.map(item => item.id === saved.id ? saved : item));
  };

  const selectHubAccount = async (draft, platform, id) => {
    setBusyId(draft.id);
    try {
      const next = hubSelection(draft, hubDestinations.accounts, platform, id);
      await saveDraftDestinations(draft, next.platforms, next.accountIds, next.platformOverrides,
        publishingProviderRegistry.get(PUBLISHING_PROVIDER_IDS.GHL_HUB));
      setNotice({ tone: "success", text: "Draft destinations saved." });
    } catch (error) {
      setNotice({ tone: "error", text: error.message || "Unable to save destinations." });
    } finally {
      setBusyId(null);
    }
  };

  const hubPicker = (draft) => (
    <fieldset disabled={busyId === draft.id || !scheduledEditPolicy(draft).canChangeDestinations}
      className="mt-4 border-t border-[var(--ms-color-border-subtle)] pt-4">
      <legend className="text-xs font-semibold">Publishing destinations via MavenSync Hub / GoHighLevel</legend>
      {hubDestinations.loading ? <p role="status">Loading connected accounts…</p>
        : hubDestinations.error ? <p role="alert">{hubDestinations.error.message}</p>
        : <div className="grid gap-3 sm:grid-cols-2">
          {Object.entries(hubLabels).map(([platform, label]) => {
            const choices = hubChoices(hubDestinations.accounts, platform);
            const selected = draft.accountIds[platform] || draft.platformOverrides[platform]?.accountId || "";
            return <label key={platform} className="block min-w-0 text-xs">{label}
              <select value={selected} disabled={!choices.length && !selected}
                onChange={event => void selectHubAccount(draft, platform, event.target.value)}
                className="mt-2 min-h-10 w-full rounded-[var(--ms-radius-button)] border border-[var(--ms-color-border-subtle)] bg-[var(--ms-color-background)] px-3 text-xs text-white">
                <option value="">{selected ? "Remove destination" : choices.length ? "Choose " + label : "No connected accounts"}</option>
                {selected && !choices.some(account => account.id === selected) && <option disabled value={selected}>Account unavailable</option>}
                {choices.map(account => <option key={account.id} value={account.id}>
                  {account.name || account.id}{account.username && account.username !== account.name ? " · " + account.username : ""}
                </option>)}
              </select>
            </label>;
          })}
        </div>}
      <p className="mt-2 text-xs text-[var(--ms-color-text-secondary)]">Choose one account per platform. Changes save to this draft automatically.</p>
    </fieldset>
  );

  const sourceButton = draft => draft.provider !== providerId && draft.provider !== PUBLISHING_PROVIDER_IDS.GHL_HUB
    && scheduledEditPolicy(draft).canChangeDestinations && (
      <SecondaryButton type="button" onClick={() => void switchProvider(draft.provider)}>
        Show {publishingProviderRegistry.get(draft.provider).name} accounts
      </SecondaryButton>
    );

  const togglePlatform = async (draft, platform) => {
    try {
      if (draft.provider !== providerId) {
        setNotice({ tone: "error", text: "Choose a destination from the same publishing provider as this draft." });
        return;
      }
      const option = platformOptions.find((item) => item.key === platform || item.id === platform || item.zernioPlatform === platform);
      if (!option) {
        setNotice({ tone: "error", text: "This platform is not available for the selected provider." });
        return;
      }
      if (providerId === PUBLISHING_PROVIDER_IDS.ZERNIO && !option.connectable) {
        setNotice({ tone: "neutral", text: `${option.label} connection setup is coming separately.` });
        return;
      }
      if (option.enabled === false && !isReadOnlyProvider(providerId)) {
        setNotice({ tone: "error", text: `${option.label || platform} is behind a capability flag until live account validation is complete.` });
        return;
      }
      const draftPlatform = providerId === PUBLISHING_PROVIDER_IDS.ZERNIO ? option.key : platform;
      const current = draft.platforms || [];
      const platforms = current.includes(draftPlatform) ? current.filter((item) => item !== draftPlatform) : [...current, draftPlatform];
      const account = accountForPlatform(accounts, option);
      if (!current.includes(draftPlatform) && !account) {
        setNotice({ tone: "error", text: `Connect a ${option.label} account before selecting it for publishing.` });
        return;
      }
      const accountIds = { ...(draft.accountIds || {}) };
      const platformOverrides = { ...(draft.platformOverrides || {}) };
      if (platforms.includes(draftPlatform)) {
        accountIds[draftPlatform] = account.id;
        platformOverrides[draftPlatform] = { ...(platformOverrides[draftPlatform] || {}), accountId: account.id, accountName: account.name };
      } else {
        delete accountIds[draftPlatform];
        delete platformOverrides[draftPlatform];
      }
      await saveDraftDestinations(draft, platforms, accountIds, platformOverrides);
      setNotice({ tone: "success", text: "Publishing destinations updated." });
      void reload();
    } catch (error) {
      setNotice({ tone: "error", text: error.message || "Unable to update destinations." });
    }
  };

  const selectAccount = async (draft, platform, accountId) => {
    try {
      const account = accountsForPlatform(accounts, platform).find((item) => String(item.id) === String(accountId));
      if (!account) {
        setNotice({ tone: "error", text: "Choose a connected account for this platform." });
        return;
      }
      if (draft.provider !== providerId || accountProvider(account) !== draft.provider) {
        setNotice({ tone: "error", text: "MuAPI and MavenSync Hub destinations cannot be mixed in one selection." });
        return;
      }
      const accountIds = { ...(draft.accountIds || {}), [platform]: account.id };
      const platformOverrides = {
        ...(draft.platformOverrides || {}),
        [platform]: {
          ...(draft.platformOverrides?.[platform] || {}),
          accountId: account.id,
          accountName: account.name,
        },
      };
      await saveDraftDestinations(draft, draft.platforms || [], accountIds, platformOverrides);
      setNotice({ tone: "success", text: `${account.name || platform} selected for ${platform}.` });
      void reload();
    } catch (error) {
      setNotice({ tone: "error", text: error.message || "Unable to update connected account." });
    }
  };

  const connectPlatform = async (platform, reconnectAccountId = null) => {
    const option = platformOptions.find((item) => item.key === platform || item.id === platform || item.zernioPlatform === platform);
    if (!option) return;
    if (providerId === PUBLISHING_PROVIDER_IDS.ZERNIO && !option.connectable) {
      setNotice({ tone: "neutral", text: `${option.label} connection setup is coming separately.` });
      return;
    }
    if (option.enabled === false) {
      setNotice({ tone: "error", text: `${option.label || platform} is behind a capability flag until live validation is complete.` });
      return;
    }
    setBusyId(`connect:${platform}`);
    setNotice(null);
    try {
      const reconnectingAccount = providerId === PUBLISHING_PROVIDER_IDS.ZERNIO
        ? accounts.find((account) => reconnectAccountId && String(account.id) === String(reconnectAccountId))
          || (reconnectAccountId ? null : accounts.find((account) => account.platform === providerPlatformId(option) && (account.needsReconnect || !account.connected)))
        : null;
      const response = await centerRef.current.connectAccount(reconnectingAccount
        ? { platform, reconnectAccountId: reconnectingAccount.id, redirectTo: window.location.href }
        : platform, { redirectTo: window.location.href });
      if (response.entitlement) setEngagementEntitlement(response.entitlement);
      const url = connectionUrl(response);
      if (url) {
        window.sessionStorage.setItem(PUBLISHING_OAUTH_RETURN_KEY, "1");
        window.location.href = url;
        return;
      }
      setNotice({ tone: "success", text: `${option.label} connection started.` });
      await reload();
    } catch (error) {
      if (error.code === "zernio_engagement_account_limit") {
        setEngagementEntitlement(error.entitlement || { ...engagementEntitlement, canConnectEngagementAccount: false });
        setNotice({ tone: "warning", text: error.message || `You’ve used your ${engagementEntitlement.allowedEngagementAccounts} engagement accounts.` });
      } else if (error.code === "zernio_account_not_connected" && providerId === PUBLISHING_PROVIDER_IDS.ZERNIO) {
        const existing = accounts.find((account) => reconnectAccountId && String(account.id) === String(reconnectAccountId))
          || (reconnectAccountId ? null : accounts.find((account) => account.platform === providerPlatformId(option) && (account.needsReconnect || !account.connected)));
        if (existing) {
          setBusyId(`connect:${platform}`);
          try {
            const response = await centerRef.current.connectAccount({ platform, reconnectAccountId: existing.id, redirectTo: window.location.href });
            const reconnectUrl = connectionUrl(response);
            if (reconnectUrl) {
              window.sessionStorage.setItem(PUBLISHING_OAUTH_RETURN_KEY, "1");
              window.location.href = reconnectUrl;
              return;
            }
            setNotice({ tone: "success", text: `${option.label} account reconnected.` });
            await reload();
          } catch (reconnectError) {
            setNotice({ tone: "error", text: reconnectError.message || `Unable to reconnect ${option.label}.` });
          }
        } else {
          setNotice({ tone: "error", text: error.message || `Unable to connect ${option.label}.` });
        }
      } else {
        setNotice({ tone: "error", text: error.message || `Unable to connect ${option.label}.` });
      }
    } finally {
      setBusyId(null);
    }
  };

  const disconnectPlatformAccount = async (account, platform) => {
    const accountName = account.displayName || account.name || account.username || platform.label;
    const slotMessage = providerId === PUBLISHING_PROVIDER_IDS.ZERNIO ? " This frees one engagement account slot." : "";
    if (!account?.id || !window.confirm(`Disconnect ${accountName}?${slotMessage}`)) return;
    setBusyId(`disconnect:${account.id}`);
    try {
      await centerRef.current.disconnectAccount(account.id);
      setNotice({ tone: "success", text: providerId === PUBLISHING_PROVIDER_IDS.ZERNIO ? "Maven Social account disconnected. The engagement account slot is available again." : `${accountName} disconnected.` });
      await reload();
    } catch (error) {
      setNotice({ tone: "error", text: error.message || "Unable to disconnect account." });
    } finally {
      setBusyId(null);
    }
  };

  const openSchedule = (draft) => {
    if (!publishingProviderRegistry.get(draft.provider).supportsCapability("schedulePost")) {
      setNotice({ tone: "neutral", text: "Scheduling is unavailable for this account source." });
      return;
    }
    if (draft.provider === PUBLISHING_PROVIDER_IDS.GHL_HUB && draft.status !== PUBLISHING_STATUS.DRAFT) {
      setNotice({ tone: "neutral", text: "This GHL post is no longer an unscheduled draft. Refresh Calendar." });
      return;
    }
    if (draft.provider !== providerId) void switchProvider(draft.provider);
    const timezone = draft.scheduledAt ? (draft.timezone || resolvedScheduleTimeZone()) : (draft.timezone && draft.timezone !== "UTC" ? draft.timezone : resolvedScheduleTimeZone());
    const initialFields = scheduleFieldsForInstant(draft.scheduledAt || new Date(Date.now() + 24 * 60 * 60 * 1000), timezone);
    setScheduleDraftId(draft.id);
    setScheduleDate(initialFields.date);
    setScheduleTime(initialFields.time);
    setScheduleTimezone(timezone);
    setNotice(!draft.platforms?.length
      ? { tone: "error", text: "Choose at least one connected account before scheduling." }
      : null);
  };

  /** Choosing a suggested slot only fills the controls; Confirm Schedule is still the single sending action. */
  const applySlot = (slot) => {
    if (!slot) return;
    setScheduleDate(slot.date);
    setScheduleTime(slot.time);
    setScheduleTimezone(slot.timezone);
  };

  /**
   * The next free publishing slots in the selected timezone.
   *
   * The slot currently shown in the schedule controls is reserved while it is still unscheduled, so the same
   * time is never suggested for two different drafts.
   */
  function nextSlots(limit = 4) {
    const timezone = scheduleTimezone;
    const displayed = scheduleDraftId ? scheduledForFromFields(scheduleDate, scheduleTime, timezone) : null;
    const taken = displayed ? publishingTakenSlotKeys(drafts, timezone) : null;
    const displayedFields = displayed ? scheduleFieldsForInstant(displayed, timezone) : null;
    const reserved = displayed && taken && displayedFields?.date && !taken.has(`${displayedFields.date}T${displayedFields.time}`)
      ? publishingSlotReservation(displayed, timezone)
      : null;
    return publishingUpcomingSlots([...drafts, ...(reserved ? [reserved] : [])], { timezone, limit });
  }

  /** Fill the schedule controls with the next free slot, leaving the sending step to Confirm Schedule. */
  const applyNextSlot = (draft) => {
    const slot = nextSlots(1)[0] || null;
    if (!slot) {
      setNotice({ tone: "error", text: "No free publishing slot was found in the next seven days. Choose a date and time manually." });
      return;
    }
    openSchedule(draft);
    applySlot(slot);
    // openSchedule reports a missing destination; keep that message instead of hiding it behind the slot notice.
    if (draft.platforms?.length) {
      setNotice({ tone: "neutral", text: `Next free slot ${publishingSlotLabel(slot)} is filled in. Choose Confirm Schedule to send it.` });
    }
  };

  /**
   * Duplicate this post into a fresh, unscheduled draft with the next free slot filled in.
   *
   * The copy is created locally and still needs an explicit Confirm Schedule, so this can never schedule or
   * publish anything by itself. Unsaved edits travel into the copy; only a local draft is persisted first (a
   * local write), while a post the provider holds scheduled is copied from the composed view without sending a
   * provider update, so a duplicate click can never write to the provider.
   */
  const duplicateForNextSlot = async (source) => {
    if (!source || busyId) return;
    const prepared = publishingDuplicateSource(source, draftEdits[source.id] || null, scheduledEditPolicy(source));
    const slot = nextSlots(1)[0] || null;
    if (!slot) {
      setNotice({ tone: "error", text: "No free publishing slot was found in the next seven days. Choose a date and time manually." });
      return;
    }
    setBusyId(source.id);
    try {
      const saved = prepared.writeLocalFirst ? await saveDraftEdits(source, { silent: true }) : prepared.source;
      if (!saved) return;
      const copy = await persistDraftAction(center => center.duplicateDraft(saved));
      setFocusedDraftId(copy.id);
      setActiveView("create");
      openSchedule(copy);
      applySlot(slot);
      const needsDestination = !(copy.platforms || []).length;
      setNotice({
        tone: needsDestination ? "warning" : "success",
        text: `${saved.title || "Draft"} duplicated as a new unscheduled draft with ${publishingSlotLabel(slot)} filled in. ${needsDestination ? "Choose a connected destination, then" : "Review it, then"} choose Confirm Schedule — nothing is scheduled yet.`,
      });
      await reload();
    } catch (error) {
      setNotice({ tone: "error", text: error.message || "Unable to duplicate this post." });
    } finally {
      setBusyId(null);
    }
  };

  /**
   * Leaving the composer keeps unsaved edits only in this browser, so every exit path says so first.
   * Nothing is discarded here: the edits stay pending on the post until they are saved or the page reloads.
   */
  const switchView = (view) => {
    if (view !== "create" && activeView === "create" && focusedHasPendingEdits
      && !window.confirm("You have unsaved changes to this post. Leave the composer without saving them?")) return;
    setActiveView(view);
  };

  const goToQueue = () => switchView("queue");

  const destinationLabelsFor = (draft) => publishingCalendarDetails(draft, {
    accounts,
    accountsProviderId: providerId,
    platforms: draft.provider === PUBLISHING_PROVIDER_IDS.ZERNIO ? ZERNIO_CONNECTION_CATALOG : LEGACY_PLATFORM_OPTIONS,
    providerName: publishingProviderRegistry.get(draft.provider).name,
  }).destinations.map((destination) => destination.label);

  const openCalendarReschedule = (draft) => {
    setSelectedCalendarDraftId(draft.id);
    openSchedule(draft);
    setCalendarRescheduleDraftId(draft.id);
  };

  const rescheduleCalendarDraft = async (draft) => {
    const scheduledFor = scheduledForFromFields(scheduleDate, scheduleTime, scheduleTimezone);
    if (!scheduledFor) {
      setNotice({ tone: "error", text: "Choose a valid date and time for the selected timezone." });
      return;
    }
    if (new Date(scheduledFor).getTime() <= Date.now()) {
      setNotice({ tone: "error", text: "Choose a future date and time before rescheduling." });
      return;
    }
    setBusyId(draft.id);
    setNotice(null);
    try {
      await persistDraftAction(center => center.scheduleDraft(draft.id, scheduledFor, scheduleTimezone), draft);
      setScheduleDraftId(null);
      setCalendarRescheduleDraftId(null);
      setSelectedCalendarDraftId(draft.id);
      setNotice({ tone: "success", text: publishingScheduleConfirmation({ title: draft.title, scheduledFor, timezone: scheduleTimezone, destinations: destinationLabelsFor(draft), status: "rescheduled" }) });
    } catch (error) {
      setNotice({ tone: error.code === "unsupported_capability" ? "neutral" : "error", text: error.message || "Unable to reschedule draft." });
    } finally {
      setBusyId(null);
      void reload();
    }
  };

  const scheduleDraft = async (draft) => {
    if (schedulePendingRef.current.has(draft.id)) return;
    if (!publishingProviderRegistry.get(draft.provider).supportsCapability("schedulePost")) {
      setNotice({ tone: "neutral", text: "Scheduling is unavailable for this account source." });
      return;
    }
    const issue = scheduleIssueForDraft(draft);
    if (issue) {
      setNotice({ tone: "error", text: issue });
      return;
    }
    const scheduledFor = scheduledForFromFields(scheduleDate, scheduleTime, scheduleTimezone);
    if (!scheduledFor) {
      setNotice({ tone: "error", text: "Choose a valid date and time for the selected timezone." });
      return;
    }
    if (new Date(scheduledFor).getTime() <= Date.now()) {
      setNotice({ tone: "error", text: "Choose a future date and time before scheduling." });
      return;
    }
    const isHub = draft.provider === PUBLISHING_PROVIDER_IDS.GHL_HUB;
    if (isHub) {
      if (new Date(scheduledFor).getTime() < Date.now() + 60000) {
        setNotice({ tone: "error", text: "Choose a time at least one minute ahead." });
        return;
      }
      const values = publishingComposerValues(draft, draftEdits[draft.id]);
      const media = orderedDraftMedia(values, assets);
      const names = destinationLabelsFor(values).join(", ");
      const when = publishingCalendarDateTime(scheduledFor, scheduleTimezone);
      const caption = captionWithHashtags(values.caption, values.hashtags);
      const link = draft.id.startsWith("campaign-") && values.link && !caption.includes(values.link) ? "\n\n" + values.link : "";
      if (!window.confirm(["Approve and schedule in GoHighLevel?", names, when + " (" + scheduleTimezone + ")",
        media.length + " attachments in the displayed order", caption + link,
        "This will publish automatically at the approved time."].join("\n\n"))) return;
    } else if (!window.confirm(`Schedule ${draftField(draft, "title") || "this draft"} for ${readableDate(scheduledFor, true)} (${scheduleTimezone})?`)) return;
    schedulePendingRef.current.add(draft.id);
    setBusyId(draft.id);
    setNotice(null);
    try {
      const savedDraft = isHub && !draftEdits[draft.id] ? draft : await saveDraftEdits(draft, { silent: true });
      if (!savedDraft) return;
      if (isHub) {
        const campaignApproved = await verifyCampaignApproval(savedDraft);
        const confirmed = await scheduleApprovedHubDraft(centerRef.current, savedDraft, scheduledFor, scheduleTimezone,
          { approved: true, campaignApproved });
        setScheduleDraftId(null);
        setNotice({ tone: "success", text: "GHL confirmed scheduled post " + confirmed.providerJobId + " for " +
          publishingCalendarDateTime(confirmed.scheduledAt, scheduleTimezone) + " (" + scheduleTimezone + ")." });
        return;
      }
      await persistDraftAction(center => center.scheduleDraft(savedDraft.id, scheduledFor, scheduleTimezone), savedDraft);
      setScheduleDraftId(null);
      // The confirmation states the destination, date, time, timezone, and status, and points at the next free
      // slot so preparing the following post needs no extra navigation.
      const nextSlot = publishingNextAvailableSlot([
        ...drafts.filter((item) => item.id !== savedDraft.id),
        { ...savedDraft, scheduledAt: scheduledFor, status: PUBLISHING_STATUS.SCHEDULED },
      ], { timezone: scheduleTimezone });
      setNotice({ tone: "success", text: publishingScheduleConfirmation({ title: savedDraft.title, scheduledFor, timezone: scheduleTimezone, destinations: destinationLabelsFor(savedDraft), status: PUBLISHING_STATUS.SCHEDULED, nextSlot }) });
    } catch (error) {
      setNotice({
        tone: error.code === "unsupported_capability" ? "neutral" : "error",
        text: error.code === "unsupported_capability" ? "Scheduling is unavailable for this account source." : error.message || "Unable to schedule draft.",
      });
    } finally {
      schedulePendingRef.current.delete(draft.id);
      setBusyId(null);
      void reload();
    }
  };

  const cancelScheduledDraft = async (draft) => {
    if (!window.confirm(`Cancel the scheduled delivery for ${draft.title || "this draft"}?`)) return;
    setBusyId(`cancel:${draft.id}`);
    setNotice(null);
    try {
      await persistDraftAction(center => center.cancelScheduledDraft(draft.id), draft);
      setSelectedCalendarDraftId(null);
      if (scheduleDraftId === draft.id) setScheduleDraftId(null);
      if (calendarRescheduleDraftId === draft.id) setCalendarRescheduleDraftId(null);
      setNotice({ tone: "success", text: "Scheduled delivery cancelled. The draft remains available for editing in Queue." });
    } catch (error) {
      setNotice({ tone: "error", text: error.message || "Unable to cancel scheduled delivery." });
    } finally {
      setBusyId(null);
      void reload();
    }
  };

  const duplicateDraft = async (source, label = "Draft") => {
    try {
      const duplicate = await persistDraftAction(center => center.duplicateDraft(source));
      setFocusedDraftId(duplicate.id);
      setActiveView("queue");
      setNotice({ tone: "success", text: `${label} duplicated as a new editable draft.` });
      void reload();
    } catch (error) {
      setNotice({ tone: "error", text: error.message || "Unable to duplicate item." });
    }
  };

  const publishDraft = async (draft) => {
    if (!window.confirm(`Publish ${draftField(draft, "title") || "this draft"} now?`)) return;
    setBusyId(draft.id);
    setNotice(null);
    try {
      // A post the provider already holds scheduled is never resubmitted; the provider guard reports it instead.
      const savedDraft = scheduledEditPolicy(draft).scheduledOnProvider ? draft : await saveDraftEdits(draft, { silent: true });
      if (!savedDraft) return;
      const result = await persistDraftAction(center => center.publishDraft(draft.id), savedDraft);
      if (result.status === PUBLISHING_STATUS.PARTIALLY_PUBLISHED) {
        setNotice({ tone: "warning", text: `${savedDraft.title || "Draft"} was partially published. Review the platform results.` });
      } else if (result.status === PUBLISHING_STATUS.FAILED) {
        setNotice({ tone: "error", text: `${savedDraft.title || "Draft"} could not be published.` });
      } else {
        setNotice({ tone: "success", text: `${savedDraft.title || "Draft"} was published successfully.` });
      }
    } catch (error) {
      setNotice({ tone: "error", text: error.message || "Unable to publish draft." });
    } finally {
      setBusyId(null);
      void reload();
    }
  };

  // A draft the provider still holds scheduled has its schedule cancelled before the local record is
  // removed, so a deleted post can never publish behind the creator's back. If the provider refuses, the
  // draft, its provider identifiers, and its Calendar entry all stay exactly where they were.
  const deleteDraft = async (draft) => {
    const ownership = centerRef.current.providerScheduleFor(draft);
    const confirmation = ownership.requiresProviderCancellation
      ? `Delete ${draft.title || "this draft"}? This first cancels its Maven Social schedule so it cannot publish.`
      : `Delete ${draft.title || "this draft"}? This draft has no provider schedule.`;
    if (!window.confirm(confirmation)) return;
    setBusyId(`delete:${draft.id}`);
    setNotice(null);
    try {
      const result = await persistDraftAction(center => center.deleteDraftSafely(draft.id), draft);
      // The composer/preview must not keep pointing at a draft that no longer exists.
      if (focusedDraftId === draft.id) setFocusedDraftId(null);
      setNotice({
        tone: "success",
        text: result?.providerScheduleCancelled
          ? "Scheduled delivery cancelled, then the draft was deleted."
          : "Draft deleted. This draft had no provider schedule.",
      });
    } catch (error) {
      setNotice({
        tone: "error",
        text: `Nothing was deleted: ${error.message || "the provider did not confirm the cancellation."} The post may still publish in Maven Social — cancel it before deleting."`,
      });
    } finally {
      setBusyId(null);
      await reload();
    }
  };

  if (loading) return <ExperiencePage><LoadingState title="Loading Publishing Center" description="Gathering assets, drafts, schedules, and publishing history..." /></ExperiencePage>;

  return (
    <ExperiencePage>
      <WorkspaceHeader
        eyebrow="Publishing"
        title="Ready when you are."
        description="Review what is ready, scheduled, published, and still needs attention before content goes live."
        actions={<div className="flex flex-wrap gap-2"><PrimaryButton type="button" onClick={createBlankDraft} className="min-h-9 px-4 py-2 text-xs">Create Post</PrimaryButton><SecondaryButton type="button" onClick={() => router.push(libraryPublishPath)} className="min-h-9 px-4 py-2 text-xs">Select from Creative Library <Icon type="arrow" size={13} /></SecondaryButton></div>}
      />

      {activeCampaign && <div className="mt-5 flex flex-wrap items-center gap-3 rounded-[var(--ms-radius-card)] border border-[var(--ms-color-border-emphasized)] bg-[rgba(212,168,88,0.06)] px-4 py-3"><StatusBadge tone="gold" dot>Campaign context</StatusBadge><span className="truncate text-xs font-semibold">{activeCampaign.name}</span></div>}
      {notice && <div role={notice.tone === "error" ? "alert" : "status"} className={`mt-5 rounded-[var(--ms-radius-card-small)] border px-4 py-3 text-xs ${notice.tone === "error" ? "border-[rgba(239,107,114,0.35)] bg-[rgba(239,107,114,0.08)] text-[var(--ms-color-error)]" : notice.tone === "warning" ? "border-[rgba(212,168,88,0.35)] bg-[rgba(212,168,88,0.08)] text-[var(--ms-color-gold-muted)]" : notice.tone === "neutral" ? "border-[var(--ms-color-border-subtle)] bg-black/10 text-[var(--ms-color-text-muted)]" : "border-[rgba(99,197,155,0.3)] bg-[rgba(99,197,155,0.08)] text-[var(--ms-color-success)]"}`}>{notice.text}</div>}
      {accountsError && <div role="alert" className="mt-5 rounded-[var(--ms-radius-card-small)] border border-[rgba(239,107,114,0.35)] bg-[rgba(239,107,114,0.08)] px-4 py-3 text-xs text-[var(--ms-color-error)]">{accountsError.code === "hub_session_expired" ? "MavenSync Hub is not connected. Reconnect through MavenSync Hub, then refresh this page." : accountsError.message}</div>}
      {remoteHistoryError && <div role="status" className="mt-5 rounded-[var(--ms-radius-card-small)] border border-[rgba(212,168,88,0.24)] bg-[rgba(212,168,88,0.06)] px-4 py-3 text-xs text-[var(--ms-color-gold-muted)]">{remoteHistoryError}</div>}
      {loadError ? <ErrorState className="mt-5" title="Publishing Center unavailable" description={loadError} /> : null}

      <WorkspaceHero className="mt-5">
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1.25fr)_minmax(360px,0.75fr)] lg:items-center">
          <div>
            <StatusBadge tone="gold"><Icon type="publish" size={13} /> Final stage</StatusBadge>
            <h2 className="mt-4 text-2xl font-semibold tracking-[-0.035em] sm:text-3xl">Publishing Center</h2>
            <p className="mt-2 max-w-2xl text-xs leading-5 text-[var(--ms-color-text-secondary)]">Your final control room for selecting creative work, confirming destinations, scheduling releases, and reviewing outcomes.</p>
          </div>
          <div className="grid grid-cols-2 gap-2" aria-label="Publishing summary">
            <WorkspaceCard className="bg-black/10 p-3"><p className="text-xl font-semibold">{assets.length}</p><p className="mt-1 text-[9px] text-[var(--ms-color-text-muted)]">Ready assets</p></WorkspaceCard>
            <WorkspaceCard className="bg-black/10 p-3"><p className="text-xl font-semibold">{scheduled.length}</p><p className="mt-1 text-[9px] text-[var(--ms-color-text-muted)]">Scheduled</p></WorkspaceCard>
            <WorkspaceCard className="bg-black/10 p-3"><p className="text-xl font-semibold">{published.length}</p><p className="mt-1 text-[9px] text-[var(--ms-color-text-muted)]">Published</p></WorkspaceCard>
            <WorkspaceCard className="bg-black/10 p-3"><p className="text-xl font-semibold">{attention.length}</p><p className="mt-1 text-[9px] text-[var(--ms-color-text-muted)]">Needs attention</p></WorkspaceCard>
          </div>
        </div>
      </WorkspaceHero>

      {activeView === "accounts" && <GhlHubPublishingAccounts />}

      <nav aria-label="Publishing views" className="mt-5 overflow-x-auto rounded-[var(--ms-radius-card)] border border-[var(--ms-color-border-subtle)] bg-[var(--ms-color-surface)] p-1.5">
        <div className="flex min-w-max gap-1">
          {publishingViews.map((view) => (
            <button
              key={view.id}
              type="button"
              onClick={() => switchView(view.id)}
              aria-current={activeView === view.id ? "page" : undefined}
              className={`rounded-[var(--ms-radius-button)] px-4 py-2.5 text-left transition-colors ${activeView === view.id ? "bg-[var(--ms-color-pink-primary)] text-black" : "text-[var(--ms-color-text-secondary)] hover:bg-white/[0.05] hover:text-white"}`}
            >
              <span className="block text-[10px] font-semibold uppercase tracking-[0.14em]">{view.label}</span>
              <span className={`mt-0.5 block text-[9px] ${activeView === view.id ? "text-black/65" : "text-[var(--ms-color-text-muted)]"}`}>{view.detail}</span>
            </button>
          ))}
        </div>
      </nav>

      {activeView === "analytics" && (
        providerId !== PUBLISHING_PROVIDER_IDS.ZERNIO ? (
          <WorkspaceSection title="Maven Social Analytics" description="Review performance reported by Maven Social for your connected accounts.">
            <EmptyState title="Select Maven Social" description="Choose Maven Social as the account source in Accounts before opening Analytics." icon={<Icon type="history" />} />
          </WorkspaceSection>
        ) : (
          <WorkspaceSection title="Maven Social Analytics" description="Performance reported by Maven Social for your connected accounts. Only metrics the provider returns are shown.">
            {analyticsLoading ? <LoadingState title="Loading Analytics" description="Gathering performance from Maven Social..." /> : analyticsError ? <ErrorState title="Analytics unavailable" description={analyticsError.message || "Unable to load Maven Social analytics."} /> : !analytics || (!(analytics.posts || []).length && !analytics.overview) ? <EmptyState title="No analytics yet" description="Published post analytics will appear here once Maven Social reports them." icon={<Icon type="history" />} /> : (
              <div className="space-y-5">
                {analytics.hasAnalyticsAccess === false ? <p className="rounded-[var(--ms-radius-card-small)] border border-[rgba(212,168,88,0.24)] bg-[rgba(212,168,88,0.06)] p-3 text-[10px] leading-5 text-[var(--ms-color-gold-muted)]">The Maven Social analytics add-on is not enabled for these accounts. Ask your provider to enable analytics access.</p> : null}
                {analytics.overview ? <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="Analytics overview"><WorkspaceCard className="bg-black/10 p-3"><p className="text-xl font-semibold">{formatMetric("totalPosts", analytics.overview.totalPosts)}</p><p className="mt-1 text-[9px] text-[var(--ms-color-text-muted)]">Total posts</p></WorkspaceCard><WorkspaceCard className="bg-black/10 p-3"><p className="text-xl font-semibold">{formatMetric("publishedPosts", analytics.overview.publishedPosts)}</p><p className="mt-1 text-[9px] text-[var(--ms-color-text-muted)]">Published</p></WorkspaceCard><WorkspaceCard className="bg-black/10 p-3"><p className="text-xl font-semibold">{formatMetric("scheduledPosts", analytics.overview.scheduledPosts)}</p><p className="mt-1 text-[9px] text-[var(--ms-color-text-muted)]">Scheduled</p></WorkspaceCard><WorkspaceCard className="bg-black/10 p-3"><p className="text-sm font-semibold">{analytics.overview.lastSync ? readableDate(analytics.overview.lastSync, true) : "Not synced"}</p><p className="mt-1 text-[9px] text-[var(--ms-color-text-muted)]">Last sync</p></WorkspaceCard></div> : null}
                {(analytics.posts || []).length ? <div className="space-y-3">{analytics.posts.map((post, index) => <WorkspaceCard key={post.id || `post-${index}`} className="p-4"><div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0"><p className="line-clamp-2 text-xs font-semibold">{post.content || "Untitled post"}</p><p className="mt-1 text-[9px] text-[var(--ms-color-text-muted)]">{post.platform || post.platforms?.[0]?.platform || "Post"} · {readableDate(post.publishedAt || post.scheduledFor, true)}</p></div><div className="flex flex-wrap items-center gap-2">{post.isExternal ? <StatusBadge tone="neutral">Synced</StatusBadge> : null}{post.isAd ? <StatusBadge tone="gold">Paid</StatusBadge> : null}{post.status ? <StatusBadge tone={post.status === "published" ? "success" : post.status === "failed" ? "error" : "neutral"}>{post.status}</StatusBadge> : null}</div></div>
                  {post.platforms?.length ? <div className="mt-3 space-y-3">{post.platforms.map((platform, platformIndex) => <div key={`${platform.platform}-${platform.accountId}-${platformIndex}`} className="rounded-[var(--ms-radius-card-small)] border border-[var(--ms-color-border-subtle)] bg-black/10 p-3"><div className="flex flex-wrap items-center gap-2"><span className="text-[10px] font-semibold uppercase tracking-[0.12em]">{platform.platform || "Platform"}</span>{platform.accountUsername ? <span className="text-[9px] text-[var(--ms-color-text-muted)]">{platform.accountUsername}</span> : null}{platform.syncStatus && platform.syncStatus !== "synced" ? <StatusBadge tone="warning">{platform.syncStatus}</StatusBadge> : null}</div>{platform.syncStatus === "unavailable" && !platform.metrics ? <p className="mt-2 text-[9px] text-[var(--ms-color-text-muted)]">{platform.syncError || "Analytics are not available for this post yet."}</p> : <AnalyticsMetricGrid metrics={platform.metrics} />}</div>)}</div> : post.metrics ? <AnalyticsMetricGrid metrics={post.metrics} /> : null}
                </WorkspaceCard>)}</div> : null}
              </div>
            )}
          </WorkspaceSection>
        )
      )}

      {activeView === "inbox" && (
        providerId !== PUBLISHING_PROVIDER_IDS.ZERNIO ? (
          <WorkspaceSection title="Maven Social Inbox" description="Read connected Zernio conversations inside Publishing Studio.">
            <EmptyState title="Select Maven Social" description="Choose Maven Social as the account source in Accounts before opening the Inbox." icon={<Icon type="platform" />} />
          </WorkspaceSection>
        ) : (
          <WorkspaceSection title="Maven Social Inbox" description="Manage conversations from your connected social accounts.">
            {inboxLoading ? <LoadingState title="Loading Inbox" description="Gathering conversations from Maven Social..." /> : inboxError ? <ErrorState title="Inbox unavailable" description={inboxError.message || "Unable to load Maven Social conversations."} /> : inboxConversations.length === 0 ? <EmptyState title="No conversations yet" description="Connected Zernio conversations will appear here when available." icon={<Icon type="platform" />} /> : (
              <div className="grid gap-4 lg:grid-cols-[minmax(240px,0.75fr)_minmax(0,1.5fr)]">
                <div className="space-y-2" aria-label="Maven Social conversations">
                  {inboxConversations.map((conversation) => (
                    <button
                      key={conversation.id}
                      type="button"
                      onClick={() => void loadInboxMessages(conversation)}
                      className={`w-full rounded-[var(--ms-radius-card-small)] border p-3 text-left transition-colors ${selectedInboxConversation?.id === conversation.id ? "border-[var(--ms-color-pink-primary)] bg-[rgba(232,32,112,0.1)]" : "border-[var(--ms-color-border-subtle)] bg-black/10 hover:border-[var(--ms-color-border-emphasized)]"}`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <p className="truncate text-xs font-semibold">{inboxParticipant(conversation)}</p>
                        {conversation.unreadCount > 0 ? <span className="shrink-0 rounded-full bg-[var(--ms-color-pink-primary)] px-2 py-0.5 text-[9px] font-semibold text-black">{conversation.unreadCount}</span> : null}
                      </div>
                      <p className="mt-1 truncate text-[9px] text-[var(--ms-color-text-muted)]">{conversation.platform || ""}{conversation.accountUsername ? ` · ${conversation.accountUsername}` : ""}</p>
                      <p className="mt-2 line-clamp-2 text-[10px] leading-4 text-[var(--ms-color-text-secondary)]">{conversation.lastMessage || "No message preview"}</p>
                      {conversation.updatedTime ? <p className="mt-2 text-[9px] text-[var(--ms-color-text-muted)]">{inboxDate(conversation.updatedTime)}</p> : null}
                    </button>
                  ))}
                </div>
                <WorkspaceCard className="min-h-80 p-4">
                  {!selectedInboxConversation ? <EmptyState title="Select a conversation" description="Choose a conversation to view its messages." /> : (
                    <div className="flex min-h-72 flex-col" aria-label={`Messages with ${inboxParticipant(selectedInboxConversation)}`}>
                      <div className="border-b border-[var(--ms-color-border-subtle)] pb-3"><p className="text-sm font-semibold">{inboxParticipant(selectedInboxConversation)}</p><p className="mt-1 text-[9px] text-[var(--ms-color-text-muted)]">{selectedInboxConversation.platform || ""}{selectedInboxConversation.accountUsername ? ` · ${selectedInboxConversation.accountUsername}` : ""}</p></div>
                      <div className="min-h-32 flex-1 space-y-3 py-4">
                        {inboxMessagesLoading ? <LoadingState title="Loading conversation" description="Gathering messages..." /> : inboxMessagesError ? <ErrorState title="Conversation unavailable" description={inboxMessagesError.message || "Unable to load this conversation."} /> : inboxMessages.length === 0 ? <EmptyState title="No messages" description="This conversation has no messages available to display." /> : inboxMessages.map((message) => {
                          const outgoing = message.direction === "outgoing";
                          return <div key={message.id} className={`flex ${outgoing ? "justify-end" : "justify-start"}`}><div className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 ${outgoing ? "rounded-br-sm bg-[var(--ms-color-pink-primary)] text-white" : "rounded-bl-sm border border-[var(--ms-color-border-subtle)] bg-black/15 text-[var(--ms-color-text-primary)]"}`}><div className="flex items-center justify-between gap-3 text-[9px] opacity-70"><span>{message.senderName || message.senderId || message.direction || "Unknown sender"}</span>{message.createdAt ? <time dateTime={message.createdAt}>{inboxDate(message.createdAt)}</time> : null}</div><p className="mt-1 whitespace-pre-wrap break-words text-xs leading-5">{message.message || ""}</p></div></div>;
                        })}
                      </div>
                      <form onSubmit={sendInboxReply} className="border-t border-[var(--ms-color-border-subtle)] pt-3">
                        {inboxReplyError ? <p role="alert" className="mb-2 text-[10px] text-[var(--ms-color-error)]">{inboxReplyError.message || "Unable to send reply."}</p> : null}
                        <div className="flex items-end gap-2"><textarea aria-label="Reply to conversation" value={inboxReply} onChange={(event) => setInboxReply(event.target.value)} disabled={inboxReplySending} rows={2} className="min-h-16 flex-1 resize-y rounded-[var(--ms-radius-card-small)] border border-[var(--ms-color-border-subtle)] bg-[var(--ms-color-background)] px-3 py-2 text-xs leading-5 text-white outline-none placeholder:text-[var(--ms-color-text-muted)] focus:border-[var(--ms-color-pink-primary)]" placeholder="Write a reply..." /><PrimaryButton type="submit" disabled={inboxReplySending || !inboxReply.trim()} className="min-h-10 px-4 py-2 text-xs disabled:cursor-not-allowed disabled:opacity-40">{inboxReplySending ? "Sending..." : "Send"}</PrimaryButton></div>
                      </form>
                    </div>
                  )}
                </WorkspaceCard>
              </div>
            )}
          </WorkspaceSection>
        )
      )}

      {activeView === "automations" && <DmAutomationPanel center={centerRef.current} accounts={accounts} enabled={providerId === PUBLISHING_PROVIDER_IDS.ZERNIO} />}

      {activeView === "create" && (
        <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(320px,0.8fr)] lg:items-start">
          <WorkspaceSection title="Post Composer" description="Write a post, attach an image or video, then choose a destination.">
            <div className="mb-4 flex flex-wrap gap-2"><input ref={uploadInputRef} type="file" multiple={allowCarousel} accept="image/jpeg,image/png,image/gif,image/webp,video/mp4,video/webm,video/quicktime,video/mpeg,video/x-msvideo" onChange={attachLocalMedia} className="sr-only" aria-label="Choose media to attach" /><SecondaryButton type="button" disabled={uploadingMedia} onClick={() => uploadInputRef.current?.click()} className="min-h-9 px-4 py-2 text-xs">{uploadingMedia ? "Uploading media..." : "Upload/Attach Media"}</SecondaryButton><SecondaryButton type="button" aria-expanded={libraryPickerOpen} onClick={() => setLibraryPickerOpen((open) => !open)} className="min-h-9 px-4 py-2 text-xs">Choose from Library</SecondaryButton></div>
            {libraryPickerOpen && (
              <div className="mb-4 rounded-[var(--ms-radius-card-small)] border border-[var(--ms-color-border-subtle)] bg-black/10 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[var(--ms-color-text-muted)]">Choose from Library</p>
                  <button type="button" onClick={() => setLibraryPickerOpen(false)} className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--ms-color-text-muted)] hover:text-white">Close</button>
                </div>
                <input type="search" value={libraryQuery} onChange={(event) => setLibraryQuery(event.target.value)} aria-label="Search Creative Library media" placeholder="Search your saved images and videos" className="mt-3 min-h-10 w-full rounded-[var(--ms-radius-button)] border border-[var(--ms-color-border-subtle)] bg-[var(--ms-color-background)] px-3 text-xs text-white outline-none placeholder:text-[var(--ms-color-text-muted)] focus:border-[var(--ms-color-gold-primary)]" />
                {pickerEntries.length ? (
                  <div className="mt-3 grid max-h-80 gap-3 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3">
                    {pickerVisibleEntries.map((entry) => (
                      <div key={entry.id} className="rounded-[var(--ms-radius-card-small)] border border-[var(--ms-color-border-subtle)] bg-black/10 p-2">
                        <div className="aspect-[16/10] overflow-hidden rounded bg-black/20"><QueueMediaThumbnail media={publishingQueueMedia(entry.asset)} /></div>
                        <p className="mt-2 truncate text-[10px] font-semibold">{entry.title}</p>
                        {entry.fileName === entry.title ? null : <p className="mt-0.5 truncate text-[9px] text-[var(--ms-color-text-muted)]">{entry.fileName}</p>}
                        <div className="mt-2 flex items-center justify-between gap-2">
                          <StatusBadge>{entry.mediaType}</StatusBadge>
                          <SecondaryButton type="button" disabled={focusedMedia.some(item => item.id === entry.id) || uploadingMedia} onClick={() => attachLibraryMedia(entry.asset)} className="min-h-8 px-3 py-2 text-[10px]">{focusedMedia.some(item => item.id === entry.id) ? "Attached" : allowCarousel ? "Add media" : focusedDraft ? "Replace" : "Attach"}</SecondaryButton>
                        </div>
                      </div>
                    ))}
                    {pickerRemainingEntries > 0 ? <SecondaryButton type="button" onClick={() => setLibraryPickerVisibleCount((count) => count + CREATIVE_LIBRARY_PAGE_SIZE)} className="col-span-full min-h-9 px-4 py-2 text-xs">Load {Math.min(CREATIVE_LIBRARY_PAGE_SIZE, pickerRemainingEntries)} more assets</SecondaryButton> : null}
                  </div>
                ) : <p className="mt-3 text-xs leading-5 text-[var(--ms-color-text-muted)]">{assets.length ? "No saved library media matches this search." : "No images or videos are saved in your Creative Library yet. Create or upload media first, then choose it here."}</p>}
              </div>
            )}
            {focusedDraft ? (
              <div className="space-y-5">
                <div className="rounded-[var(--ms-radius-card-small)] border border-[var(--ms-color-border-subtle)] bg-black/10 p-4">
                  <div className="flex items-center justify-between gap-3"><div><p className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[var(--ms-color-text-muted)]">Selected creative</p><p className="mt-1 text-sm font-semibold">{assetTitle(focusedPreviewAsset) || focusedDraft.title || "Untitled draft"}</p></div><StatusBadge>{focusedDraft.status}</StatusBadge></div>
                  <p className="mt-3 text-xs text-[var(--ms-color-text-secondary)]">{focusedMedia.length ? focusedMedia.length + " media attached" : "No media attached"}</p>
                  {focusedMedia.length > 0 && <ol aria-label="Attached media in publishing order" className="mt-2 grid gap-2">
                    {focusedMedia.map(({ id, asset }, index) => <li key={id || index} className="flex flex-wrap items-center gap-2 rounded border border-[var(--ms-color-border-subtle)] p-2">
                      <button type="button" aria-pressed={previewItem === focusedMedia[index]} aria-label={"Preview media " + (index + 1)} onClick={() => setPreviewMediaId(id || index)} className="grid h-12 w-12 shrink-0 place-items-center overflow-hidden rounded bg-black/20 ring-[var(--ms-color-gold-primary)] aria-pressed:ring-2 focus-visible:ring-2">{publishingQueueMedia(asset)?.imageUrl ? <img src={publishingQueueMedia(asset).imageUrl} alt="" loading="lazy" className="h-full w-full object-cover" /> : <Icon type="asset" />}</button>
                      <span className="min-w-0 flex-1 text-xs"><span className="block truncate">{index + 1}. {asset ? assetTitle(asset) : "Preview unavailable"}</span>{index === 0 && focusedMedia.length > 1 ? <span className="text-[var(--ms-color-text-muted)]">Cover</span> : null}</span>
                      <div className="flex gap-1">
                        {focusedMedia.length > 1 && <><SecondaryButton type="button" aria-label={"Move media " + (index + 1) + " earlier"} disabled={index === 0 || uploadingMedia} onClick={() => moveDraftMedia(index, -1)} className="min-h-9 px-2 text-xs">↑</SecondaryButton><SecondaryButton type="button" aria-label={"Move media " + (index + 1) + " later"} disabled={index === focusedMedia.length - 1 || uploadingMedia} onClick={() => moveDraftMedia(index, 1)} className="min-h-9 px-2 text-xs">↓</SecondaryButton></>}
                        <SecondaryButton type="button" aria-label={"Remove media " + (index + 1)} disabled={uploadingMedia} onClick={() => setDraftMedia(focusedDraft.id, focusedMedia.filter((_, itemIndex) => itemIndex !== index))} className="min-h-9 px-2 text-xs">Remove</SecondaryButton>
                      </div>
                    </li>)}
                  </ol>}
                  {focusedAttachment?.unavailable && focusedMedia.some(item => !item.asset) ? <p role="alert" className="mt-3 text-xs text-[var(--ms-color-text-warning)]">Some previews are unavailable. The media IDs remain attached.</p> : null}
                </div>
                {showHubDestination && hubPicker(focusedDraft)}
                {sourceButton(focusedDraft)}

                {focusedDraft.provider === providerId && focusedDraft.provider !== PUBLISHING_PROVIDER_IDS.GHL_HUB && <fieldset><legend className="mb-2 text-[9px] font-semibold uppercase tracking-[0.14em] text-[var(--ms-color-text-muted)]">Choose accounts</legend>{scheduledEditPolicy(focusedDraft).scheduledOnProvider ? <p className="mb-2 text-[10px] leading-5 text-[var(--ms-color-gold-muted)]">{scheduledEditPolicy(focusedDraft).canEditContent ? "This post is already scheduled. Saving sends the change to your provider, and destinations stay locked while it is scheduled." : "This post is already scheduled and cannot be edited in place. Cancel the schedule to change it."}</p> : null}<div className="flex flex-wrap gap-2">{platformOptions.map((platform) => { const checked = focusedComposerValues.platforms.includes(platform.id); const account = accountForPlatform(accounts, platform.id); const disabled = !scheduledEditPolicy(focusedDraft).canChangeDestinations || !platform.enabled || (!checked && !account); return <label key={platform.id} className={`inline-flex items-center gap-2 rounded-full border px-3 py-2 text-[10px] font-semibold transition ${disabled ? "cursor-not-allowed opacity-45" : "cursor-pointer"} ${checked ? "border-[var(--ms-color-pink-primary)] bg-[rgba(232,32,112,0.12)] text-white" : "border-[var(--ms-color-border-subtle)] bg-black/10 text-[var(--ms-color-text-secondary)]"}`} title={!platform.enabled ? `${platform.label} is not available yet.` : !account ? `Connect ${platform.label} before selecting.` : ""}><input type="checkbox" checked={checked} disabled={disabled} onChange={() => togglePlatform(focusedDraft, platform.id)} className="sr-only" />{platform.label}</label>; })}</div>{focusedComposerValues.platforms.length > 0 && <div className="mt-3 grid gap-3 sm:grid-cols-2">{focusedComposerValues.platforms.map((platform) => { const option = platformOptions.find((item) => item.id === platform); const platformAccounts = accountsForPlatform(accounts, platform); const selectedAccount = focusedComposerValues.accountIds?.[platform] || focusedComposerValues.platformOverrides?.[platform]?.accountId || ""; return <label key={platform} className="block"><span className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[var(--ms-color-text-muted)]">{option?.label || platform} account</span><select value={selectedAccount} disabled={!scheduledEditPolicy(focusedDraft).canChangeDestinations} onChange={(event) => selectAccount(focusedDraft, platform, event.target.value)} className="mt-2 min-h-10 w-full rounded-[var(--ms-radius-button)] border border-[var(--ms-color-border-subtle)] bg-[var(--ms-color-background)] px-3 text-xs text-white outline-none focus:border-[var(--ms-color-gold-primary)]"><option value="">Choose connected account</option>{platformAccounts.map((account) => <option key={account.id} value={account.id}>{account.name || account.username || account.id}</option>)}</select></label>; })}</div>}</fieldset>}
                <div className="space-y-3 border-t border-[var(--ms-color-border-subtle)] pt-4"><label className="block"><span className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[var(--ms-color-text-muted)]">Title</span><input value={draftField(focusedDraft, "title")} onChange={(event) => updateDraftEdit(focusedDraft.id, "title", event.target.value)} className="mt-2 min-h-10 w-full rounded-[var(--ms-radius-button)] border border-[var(--ms-color-border-subtle)] bg-[var(--ms-color-background)] px-3 text-xs text-white outline-none focus:border-[var(--ms-color-gold-primary)]" placeholder="Optional post title" /></label><label className="block"><span className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[var(--ms-color-text-muted)]">Caption</span><textarea value={draftField(focusedDraft, "caption")} onChange={(event) => updateDraftEdit(focusedDraft.id, "caption", event.target.value)} className="mt-2 min-h-28 w-full resize-y rounded-[var(--ms-radius-card-small)] border border-[var(--ms-color-border-subtle)] bg-[var(--ms-color-background)] px-3 py-3 text-xs leading-5 text-white outline-none focus:border-[var(--ms-color-gold-primary)]" placeholder="Write the caption for this post." /></label><label className="block"><span className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[var(--ms-color-text-muted)]">First Comment (optional)</span><textarea value={draftField(focusedDraft, "firstComment")} onChange={(event) => updateDraftEdit(focusedDraft.id, "firstComment", event.target.value)} className="mt-2 min-h-20 w-full resize-y rounded-[var(--ms-radius-card-small)] border border-[var(--ms-color-border-subtle)] bg-[var(--ms-color-background)] px-3 py-3 text-xs leading-5 text-white outline-none focus:border-[var(--ms-color-gold-primary)]" placeholder="Optional first comment posted after publishing. Used by Instagram, Facebook, LinkedIn, Threads, and YouTube." /></label><label className="block"><span className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[var(--ms-color-text-muted)]">Hashtags</span><input value={draftField(focusedDraft, "hashtags")} onChange={(event) => updateDraftEdit(focusedDraft.id, "hashtags", event.target.value)} className="mt-2 min-h-10 w-full rounded-[var(--ms-radius-button)] border border-[var(--ms-color-border-subtle)] bg-[var(--ms-color-background)] px-3 text-xs text-white outline-none focus:border-[var(--ms-color-gold-primary)]" placeholder="launch, product, campaign" /></label></div>
                 <div className="border-t border-[var(--ms-color-border-subtle)] pt-4">
                   <div className="mb-3"><WeeklyPlanPanel summary={composerWeekSummary} nextFreeSlot={scheduledEditPolicy(focusedDraft).scheduledOnProvider ? null : nextFreeSlot} scheduledNote={scheduledEditPolicy(focusedDraft).scheduledOnProvider ? "This post already holds an existing schedule. Use Reschedule to move it." : null} onUseNextSlot={() => applyNextSlot(focusedDraft)} /></div>
                   {scheduledEditPolicy(focusedDraft).scheduledOnProvider ? <div className="mb-3 flex flex-wrap items-center gap-2 rounded-[var(--ms-radius-card-small)] border border-[rgba(212,168,88,0.24)] bg-[rgba(212,168,88,0.06)] px-3 py-2"><StatusBadge tone="gold">Scheduled {readableDate(focusedDraft.scheduledAt, true)}{focusedDraft.timezone ? ` · ${focusedDraft.timezone}` : ""}</StatusBadge>{focusedDraft.provider !== PUBLISHING_PROVIDER_IDS.GHL_HUB && isScheduledPublishingStatus(draftStatus(focusedDraft)) && focusedDraft.providerJobId ? <><SecondaryButton type="button" disabled={busyId === focusedDraft.id || uploadingMedia || (focusedDraft.provider === PUBLISHING_PROVIDER_IDS.GHL_HUB && focusedDraft.status !== PUBLISHING_STATUS.DRAFT)} onClick={() => openSchedule(focusedDraft)} className="min-h-8 px-3 py-2 text-[10px] disabled:cursor-not-allowed disabled:opacity-40">Reschedule</SecondaryButton><SecondaryButton type="button" disabled={busyId === `cancel:${focusedDraft.id}` || busyId === `delete:${focusedDraft.id}`} onClick={() => void cancelScheduledDraft(focusedDraft)} className="min-h-8 px-3 py-2 text-[10px] disabled:cursor-not-allowed disabled:opacity-40">{busyId === `cancel:${focusedDraft.id}` ? "Cancelling..." : "Cancel Scheduled Post"}</SecondaryButton></> : null}</div> : null}
                   <div className="flex flex-wrap gap-2">{focusedDraft.provider === PUBLISHING_PROVIDER_IDS.GHL_HUB && <SecondaryButton type="button" disabled={busyId === focusedDraft.id || uploadingMedia || Boolean(focusedDraft.providerJobId) || Boolean(focusedGhlDestinationMissing) || (focusedDraft.platforms.includes("instagram") && !focusedMedia.length)} onClick={() => void sendGhlDraft(focusedDraft)}>Approve &amp; Create GHL Draft</SecondaryButton>}<PrimaryButton type="button" disabled={focusedDraft.provider === PUBLISHING_PROVIDER_IDS.GHL_HUB || busyId === focusedDraft.id || focusedDraft.platforms.length === 0 || !scheduledEditPolicy(focusedDraft).canPublishNow} title={!scheduledEditPolicy(focusedDraft).canPublishNow ? "Already scheduled in Maven Social. Reschedule or cancel it instead of publishing another copy." : undefined} onClick={() => publishDraft(focusedDraft)} className="min-h-10 px-4 py-2 text-xs disabled:cursor-not-allowed disabled:opacity-40">Publish Now</PrimaryButton><SecondaryButton type="button" disabled={busyId === focusedDraft.id || uploadingMedia || (focusedDraft.provider === PUBLISHING_PROVIDER_IDS.GHL_HUB && focusedDraft.status !== PUBLISHING_STATUS.DRAFT)} onClick={() => openSchedule(focusedDraft)} className="min-h-10 px-4 py-2 text-xs disabled:cursor-not-allowed disabled:opacity-40">Schedule</SecondaryButton><SecondaryButton type="button" disabled={focusedSaveAction.disabled || busyId === focusedDraft.id} title={focusedSaveAction.reason} onClick={() => void saveDraftEdits(focusedDraft, { returnToQueue: true })} className="min-h-10 px-4 py-2 text-xs disabled:cursor-not-allowed disabled:opacity-40">{focusedSaveAction.label}</SecondaryButton><SecondaryButton type="button" onClick={() => duplicateDraft(focusedDraft)} className="min-h-10 px-4 py-2 text-xs">Duplicate</SecondaryButton><SecondaryButton type="button" disabled={busyId === focusedDraft.id || !publishingProviderRegistry.get(focusedDraft.provider).supportsCapability("schedulePost")} title="Creates a fresh unscheduled copy with the next free slot filled in. Nothing is scheduled until you confirm." onClick={() => void duplicateForNextSlot(focusedDraft)} className="min-h-10 px-4 py-2 text-xs disabled:cursor-not-allowed disabled:opacity-40">Duplicate for Next Slot</SecondaryButton><SecondaryButton type="button" onClick={goToQueue} className="min-h-10 px-4 py-2 text-xs">Back to Queue</SecondaryButton><button type="button" disabled={busyId === `delete:${focusedDraft.id}` || busyId === `cancel:${focusedDraft.id}`} title={focusedDraft.providerJobId && isScheduledPublishingStatus(draftStatus(focusedDraft)) ? "Cancels the Maven Social schedule first, then deletes the draft" : "Deletes this unscheduled draft"} onClick={() => void deleteDraft(focusedDraft)} className="min-h-10 px-3 text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--ms-color-text-muted)] hover:text-[var(--ms-color-error)] disabled:cursor-not-allowed disabled:opacity-40">{busyId === `delete:${focusedDraft.id}` ? "Deleting..." : "Delete Draft"}</button></div>
                   <p className="mt-2 text-[10px] leading-5 text-[var(--ms-color-text-muted)]">{focusedHasPendingEdits ? "You have unsaved changes. " : "No unsaved changes. "}{scheduledEditPolicy(focusedDraft).scheduledOnProvider ? `Update Scheduled Post sends your changes to ${publishingProviderRegistry.get(focusedDraft.provider).name}; Reschedule or Cancel Scheduled Post change the delivery itself.` : "Save Draft keeps this post editable for later, Schedule sends it to your provider at the time you choose, and Publish Now posts it immediately."}</p>
                 </div>
                 {scheduleDraftId === focusedDraft.id && <div className="flex flex-wrap items-end gap-3 rounded-[var(--ms-radius-card-small)] border border-[var(--ms-color-border-subtle)] bg-black/10 p-3">{scheduleIssueForDraft(focusedDraft) && <p role="alert" className="w-full text-[10px] text-[var(--ms-color-warning)]">{scheduleIssueForDraft(focusedDraft)}</p>}<ScheduleControls date={scheduleDate} time={scheduleTime} timezone={scheduleTimezone} onDateChange={setScheduleDate} onTimeChange={setScheduleTime} onTimezoneChange={setScheduleTimezone} labelPrefix="Schedule" /><SlotSuggestions slots={weeklySlots} onPick={applySlot} labelPrefix="Next free slots in this timezone" note={WEEKLY_SLOT_NOTE} /><SecondaryButton type="button" disabled={busyId === focusedDraft.id} onClick={() => scheduleDraft(focusedDraft)} className="min-h-10 px-4 py-2 text-xs">{busyId === focusedDraft.id ? "Scheduling..." : focusedDraft.provider === PUBLISHING_PROVIDER_IDS.GHL_HUB ? "Approve and schedule" : "Confirm Schedule"}</SecondaryButton><button type="button" onClick={() => setScheduleDraftId(null)} className="min-h-10 px-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--ms-color-text-muted)] hover:text-white">Cancel</button></div>}
                {!focusedDraft.platforms.length && <p className="text-[10px] text-[var(--ms-color-warning)]">Choose at least one connected account to publish or schedule.</p>}
              </div>
             ) : <div className="space-y-5"><WeeklyPlanPanel summary={composerWeekSummary} nextFreeSlot={nextFreeSlot} /><EmptyState title="Start a new post" description="Write a post, upload an image or video, or choose existing creative work." icon={<Icon type="asset" />} action={<div className="flex flex-wrap justify-center gap-2"><PrimaryButton type="button" onClick={createBlankDraft} className="min-h-9 px-4 py-2 text-xs">Create Post</PrimaryButton><SecondaryButton type="button" onClick={() => router.push(libraryPublishPath)} className="min-h-9 px-4 py-2 text-xs">Choose from Creative Library <Icon type="arrow" size={13} /></SecondaryButton></div>} /></div>}
          </WorkspaceSection>
          <WorkspaceSection title="Live Preview" description="A quiet preview of the selected post and destination.">
            {focusedDraft ? <WorkspaceCard className="overflow-hidden p-0"><div className="flex items-center gap-3 border-b border-[var(--ms-color-border-subtle)] p-4"><span className="flex h-9 w-9 items-center justify-center rounded-full bg-[rgba(232,32,112,0.14)] text-xs font-semibold text-[var(--ms-color-pink-primary)]">{((focusedPreviewAccount?.username || focusedPreviewAccount?.name) || "Y").charAt(0).toUpperCase()}</span><div className="min-w-0"><p className="truncate text-xs font-semibold">{(focusedPreviewAccount?.username || focusedPreviewAccount?.name) || "Your connected account"}</p><p className="mt-0.5 text-[9px] text-[var(--ms-color-text-muted)]">{platformOptions.find((platform) => focusedDraft.platforms.includes(platform.id))?.label || "Selected destination"}</p></div></div><div className="aspect-square bg-black/20">{focusedPreviewAsset ? <QueueMediaThumbnail media={publishingQueueMedia(focusedPreviewAsset)} eager /> : <div className="flex h-full items-center justify-center text-xs text-[var(--ms-color-text-muted)]">No media preview</div>}</div><div className="space-y-2 p-4">{focusedMedia.length > 1 && <p aria-live="polite" className="text-xs text-[var(--ms-color-text-muted)]">Preview {focusedMedia.indexOf(previewItem) + 1} of {focusedMedia.length}</p>}<p className="whitespace-pre-wrap text-xs leading-5 text-[var(--ms-color-text-secondary)]">{draftField(focusedDraft, "caption") || "Your caption will appear here."}</p>{draftField(focusedDraft, "hashtags") && <p className="text-[10px] text-[var(--ms-color-pink-primary)]">{draftField(focusedDraft, "hashtags")}</p>}{draftField(focusedDraft, "firstComment") && <p className="text-[10px] text-[var(--ms-color-text-muted)]"><span className="font-semibold uppercase tracking-[0.1em]">First comment:</span> {draftField(focusedDraft, "firstComment")}</p>}</div></WorkspaceCard> : <div className="flex min-h-[360px] flex-col items-center justify-center rounded-[var(--ms-radius-card)] border border-dashed border-[var(--ms-color-border-emphasized)] bg-black/10 px-6 text-center"><span className="flex h-12 w-12 items-center justify-center rounded-full bg-[rgba(212,168,88,0.08)] text-[var(--ms-color-gold-primary)]"><Icon type="asset" /></span><h3 className="mt-4 text-sm font-semibold">Your post preview will appear here</h3><p className="mt-2 max-w-xs text-xs leading-5 text-[var(--ms-color-text-muted)]">Choose an asset and destination to see the caption, account, and media together.</p></div>}
          </WorkspaceSection>
        </div>
      )}

      {activeView === "create" && <WorkspaceSection title="Choose creative work" description="Assets returned by the existing Publishing Center asset selection.">
        {assets.length ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {creativeWorkAssets.map((asset) => (
              <WorkspaceCard key={asset.id} className="overflow-hidden p-0">
                <div className="aspect-[16/10] bg-black/20"><QueueMediaThumbnail media={publishingQueueMedia(asset)} /></div>
                <div className="p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="truncate text-xs font-semibold">{assetTitle(asset)}</h3>
                      <p className="mt-1 truncate text-[9px] text-[var(--ms-color-text-muted)]">{assetType(asset)}{asset.model ? ` · ${asset.model}` : ""}</p>
                    </div>
                    <StatusBadge>{assetType(asset)}</StatusBadge>
                  </div>
                  {asset.campaignName || asset.metadata?.campaignName ? <p className="mt-3 text-[9px] text-[var(--ms-color-gold-muted)]">{asset.campaignName || asset.metadata.campaignName}</p> : null}
                  <PrimaryButton type="button" onClick={() => focusedDraft ? attachLibraryMedia(asset) : createDraft(asset)} className="mt-4 min-h-9 w-full px-4 py-2 text-xs">{focusedDraft ? "Attach to Draft" : "Create Draft"}</PrimaryButton>
                </div>
              </WorkspaceCard>
            ))}
            {creativeWorkRemaining > 0 ? <div className="col-span-full flex justify-center"><SecondaryButton type="button" onClick={() => setCreativeWorkVisibleCount((count) => count + CREATIVE_LIBRARY_PAGE_SIZE)} className="min-h-9 px-4 py-2 text-xs">Load {Math.min(CREATIVE_LIBRARY_PAGE_SIZE, creativeWorkRemaining)} more assets</SecondaryButton></div> : null}
          </div>
        ) : <EmptyState title="No assets ready for publishing" description="Open the Creative Library to choose an existing asset, or create new content first. Only real saved assets appear here." icon={<Icon type="ready" />} action={<SecondaryButton type="button" onClick={() => router.push(libraryPublishPath)} className="min-h-9 px-4 py-2 text-xs">Select from Creative Library</SecondaryButton>} />}
      </WorkspaceSection>}

      {activeView === "calendar" && <WorkspaceSection title="Calendar" description="Scheduled posts by date and stored timezone.">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <SecondaryButton type="button" disabled={hubCalendar.loading} onClick={() => setHubRefresh(n => n + 1)}>Refresh GHL schedules</SecondaryButton>
            {hubCalendar.error ? <span role="alert">GHL sync failed. {hubCalendar.error} Showing saved schedules only.</span>
              : <span role="status">{hubCalendar.loading || !hubCalendar.posts ? "Checking GHL schedules…" : "GHL schedules verified for the connected location."}</span>}
          </div>
          <div className="flex items-center justify-between gap-3">
            <button type="button" aria-label="Previous month" onClick={() => setCalendarMonth((month) => new Date(month.getFullYear(), month.getMonth() - 1, 1))} className="rounded-[var(--ms-radius-button)] border border-[var(--ms-color-border-subtle)] px-3 py-2 text-[10px] text-[var(--ms-color-text-muted)] hover:text-white">Previous</button>
            <h3 aria-live="polite" className="text-sm font-semibold">{calendarMonthLabel}</h3>
            <button type="button" aria-label="Next month" onClick={() => setCalendarMonth((month) => new Date(month.getFullYear(), month.getMonth() + 1, 1))} className="rounded-[var(--ms-radius-button)] border border-[var(--ms-color-border-subtle)] px-3 py-2 text-[10px] text-[var(--ms-color-text-muted)] hover:text-white">Next</button>
          </div>
          <div className="overflow-x-auto">
            <div className="min-w-[700px] overflow-hidden rounded-[var(--ms-radius-card-small)] border border-[var(--ms-color-border-subtle)]">
              <div className="grid grid-cols-7 border-b border-[var(--ms-color-border-subtle)] bg-black/10" role="row">
                {["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"].map((day) => <div key={day} role="columnheader" className="px-2 py-2 text-center text-[9px] font-semibold uppercase tracking-[0.12em] text-[var(--ms-color-text-muted)]">{day}</div>)}
              </div>
              <div className="grid grid-cols-7" role="grid" aria-label={`${calendarMonthLabel} scheduled posts calendar`}>
                {calendarDays.map((date) => {
                  const dateKey = calendarDateKey(date);
                  const entries = scheduledByDate.get(dateKey) || [];
                  const isCurrentMonth = date.getMonth() === calendarMonth.getMonth();
                  const isToday = dateKey === todayDateKey;
                  return (
                    <div key={dateKey} role="gridcell" aria-current={isToday ? "date" : undefined} className={`min-h-28 border-b border-r border-[var(--ms-color-border-subtle)] p-2 ${isCurrentMonth ? "bg-[var(--ms-color-surface)]" : "bg-black/10 text-[var(--ms-color-text-muted)]"}`}>
                      <span className={`inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-[10px] ${isToday ? "bg-[var(--ms-color-gold-primary)] font-semibold text-black" : "text-[var(--ms-color-text-secondary)]"}`}>{date.getDate()}</span>
                      <div className="mt-1 space-y-1">
                        {entries.map((draft) => {
                          const provider = publishingProviderRegistry.get(draft.provider);
                          const draftPlatforms = draft.provider === PUBLISHING_PROVIDER_IDS.ZERNIO ? ZERNIO_CONNECTION_CATALOG : LEGACY_PLATFORM_OPTIONS;
                          const details = publishingCalendarDetails(draft, { accounts, accountsProviderId: providerId, platforms: draftPlatforms, providerName: provider.name, status: draftStatus(draft) });
                          const actions = publishingCalendarActions(draft, provider);
                          const destinationLabel = details.destinations.map((destination) => destination.label).join(", ");
                          return <div key={draft.id} className="rounded border border-[rgba(212,168,88,0.2)] bg-[rgba(212,168,88,0.06)] px-1.5 py-1">
                            <button type="button" aria-expanded={selectedCalendarDraftId === draft.id} aria-label={`View ${draft.title || "scheduled draft"}${destinationLabel ? ` for ${destinationLabel}` : ""}`} onClick={() => setSelectedCalendarDraftId((current) => current === draft.id ? null : draft.id)} className="block w-full text-left focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--ms-color-gold-primary)]">
                              <p className="truncate text-[9px] font-semibold text-[var(--ms-color-text-primary)]" title={draft.title || "Untitled Draft"}>{draft.title || "Untitled Draft"}</p>
                              {destinationLabel ? <p className="truncate text-[8px] text-[var(--ms-color-gold-muted)]">{destinationLabel}</p> : null}
                              <p className="truncate text-[8px] text-[var(--ms-color-text-muted)]">{calendarTime(draft.scheduledAt, draft.timezone)}{draft.timezone ? ` · ${draft.timezone}` : ""}</p>
                              <StatusBadge tone="gold">{draftStatus(draft)}</StatusBadge>
                            </button>
                          </div>;
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
          <p role="status" className="text-[10px] text-[var(--ms-color-text-muted)]">{scheduleSyncedAt ? `Maven Social schedule last refreshed ${readableDate(scheduleSyncedAt, true)}.` : "Maven Social scheduled posts have not been refreshed in this browser yet."}</p>
          {remoteHistoryError ? <p role="status" className="rounded-[var(--ms-radius-card-small)] border border-[rgba(212,168,88,0.24)] bg-[rgba(212,168,88,0.06)] px-3 py-2 text-[10px] leading-5 text-[var(--ms-color-gold-muted)]">Scheduled posts from Maven Social could not be refreshed, so this calendar shows only the schedule saved in this browser: {remoteHistoryError}</p> : !hubCalendar.loading && !hubCalendar.error && !calendarMonthHasScheduled ? <p role="status" className="text-[10px] text-[var(--ms-color-text-muted)]">No scheduled posts in this month.</p> : null}
          {selectedCalendarDraft ? (() => {
            const provider = publishingProviderRegistry.get(selectedCalendarDraft.provider);
            const draftPlatforms = selectedCalendarDraft.provider === PUBLISHING_PROVIDER_IDS.ZERNIO ? ZERNIO_CONNECTION_CATALOG : LEGACY_PLATFORM_OPTIONS;
            const details = publishingCalendarDetails(selectedCalendarDraft, { accounts, accountsProviderId: providerId, platforms: draftPlatforms, providerName: provider.name, status: draftStatus(selectedCalendarDraft) });
            const actions = publishingCalendarActions(selectedCalendarDraft, provider);
            return <WorkspaceCard className="mt-4 border-[var(--ms-color-gold-primary)] p-4" aria-label={`Scheduled item details for ${details.title}`}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2"><h3 className="text-sm font-semibold">{details.title}</h3><StatusBadge tone={statusTone(details.status)}>{details.status}</StatusBadge></div>
                  <p className="mt-2 text-[10px] text-[var(--ms-color-text-secondary)]">{details.destinations.map((destination) => destination.label).join(", ") || "No destination recorded"}</p>
                  <p className="mt-1 text-[10px] text-[var(--ms-color-text-muted)]">{details.providerName} · {publishingCalendarDateTime(details.scheduledAt, details.timezone)} · {details.timezone || "Timezone not recorded"}</p>
                </div>
                {details.media ? <div className="h-16 w-24 shrink-0 overflow-hidden rounded border border-[var(--ms-color-border-subtle)]"><QueueMediaThumbnail media={publishingQueueMedia(details.media)} /></div> : null}
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                {actions.canEdit && !selectedCalendarDraft.calendarOnly ? <SecondaryButton type="button" onClick={() => void editQueuedDraft(selectedCalendarDraft)} className="min-h-8 px-3 py-2 text-[10px]">Edit</SecondaryButton> : null}
                {actions.canReschedule ? <SecondaryButton type="button" onClick={() => openCalendarReschedule(selectedCalendarDraft)} className="min-h-8 px-3 py-2 text-[10px]">Reschedule</SecondaryButton> : null}
                {actions.canCancel ? <SecondaryButton type="button" disabled={busyId === `cancel:${selectedCalendarDraft.id}` || busyId === `delete:${selectedCalendarDraft.id}`} title="Cancels the scheduled delivery in Maven Social and keeps this draft for editing" onClick={() => void cancelScheduledDraft(selectedCalendarDraft)} className="min-h-8 px-3 py-2 text-[10px]">{busyId === `cancel:${selectedCalendarDraft.id}` ? "Cancelling..." : "Cancel Scheduled Post"}</SecondaryButton> : null}
                <button type="button" onClick={() => setSelectedCalendarDraftId(null)} className="min-h-8 px-3 py-2 text-[10px] font-semibold text-[var(--ms-color-text-muted)]">Close</button>
              </div>
              {calendarRescheduleDraftId === selectedCalendarDraft.id && scheduleDraftId === selectedCalendarDraft.id && actions.canReschedule ? <div className="mt-4 flex flex-wrap items-end gap-3 border-t border-[var(--ms-color-border-subtle)] pt-4"><ScheduleControls date={scheduleDate} time={scheduleTime} timezone={scheduleTimezone} onDateChange={setScheduleDate} onTimeChange={setScheduleTime} onTimezoneChange={setScheduleTimezone} labelPrefix={`Reschedule ${details.title}`} /><PrimaryButton type="button" disabled={busyId === selectedCalendarDraft.id} onClick={() => void rescheduleCalendarDraft(selectedCalendarDraft)} className="min-h-9 px-4 py-2 text-xs">Save Reschedule</PrimaryButton><button type="button" onClick={() => { setScheduleDraftId(null); setCalendarRescheduleDraftId(null); }} className="min-h-9 px-2 text-[10px] font-semibold text-[var(--ms-color-text-muted)]">Cancel</button></div> : null}
            </WorkspaceCard>;
          })() : null}
        </div>
      </WorkspaceSection>}

      {activeView === "history" && <WorkspaceSection title="History" description="Existing successful publishing history, most recent first.">
          {published.length ? (
            <div className="space-y-3">
              {published.slice(0, 5).map((item) => {
                const draft = draftMap.get(item.draftId);
                return (
                  <WorkspaceCard key={item.id} className="flex items-center gap-4">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[var(--ms-radius-card-small)] bg-[rgba(99,197,155,0.08)] text-[var(--ms-color-success)]"><Icon type="history" /></span>
                    <div className="min-w-0 flex-1">
                      <h3 className="truncate text-xs font-semibold">{draft?.title || item.id}</h3>
                      <p className="mt-1 text-[9px] text-[var(--ms-color-text-muted)]">{(item.platforms || []).join(", ") || "No platform recorded"} · {readableDate(item.updatedAt, true)}</p>
                    </div>
                     <StatusBadge tone={statusTone(item.status)}>{item.status}</StatusBadge>
                     {draft && <SecondaryButton type="button" onClick={() => duplicateDraft(draft, "Published post")} className="min-h-8 px-3 py-2 text-[10px]">Reuse</SecondaryButton>}
                  </WorkspaceCard>
                );
              })}
            </div>
          ) : <EmptyState title="No published history yet" description="Successful publishing activity will appear here using the existing history store." icon={<Icon type="history" />} />}
      </WorkspaceSection>}

      {activeView === "accounts" && <WorkspaceSection title="Accounts" description="Keep your publishing destinations ready. Connect an account when you are ready to share.">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-[var(--ms-radius-card-small)] border border-[var(--ms-color-border-subtle)] bg-black/10 p-3">
          <div><p className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[var(--ms-color-text-muted)]">Account source</p><p className="mt-1 text-xs font-semibold">{publishingProviderRegistry.get(providerId).name}</p></div>
          <select aria-label="Account source" value={providerId} onChange={(event) => void switchProvider(event.target.value)} className="min-h-9 rounded-[var(--ms-radius-button)] border border-[var(--ms-color-border-subtle)] bg-[var(--ms-color-background)] px-3 text-xs text-white outline-none focus:border-[var(--ms-color-pink-primary)]">
            <option value={PUBLISHING_PROVIDER_IDS.MUAPI}>MuAPI</option>
            <option value={PUBLISHING_PROVIDER_IDS.GHL_HUB}>MavenSync Hub / GoHighLevel</option>
            <option value={PUBLISHING_PROVIDER_IDS.POSTIZ}>Postiz</option>
            <option value={PUBLISHING_PROVIDER_IDS.ZERNIO}>Maven Social</option>
          </select>
        </div>
        {isAccountOnlyProvider(providerId) ? <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-[var(--ms-radius-card-small)] border border-[var(--ms-color-border-subtle)] bg-black/10 p-3"><div><p className="text-xs font-semibold">{engagementEntitlement.connectedEngagementAccounts} of {engagementEntitlement.allowedEngagementAccounts} engagement accounts connected</p><p className="mt-1 text-[10px] leading-5 text-[var(--ms-color-text-muted)]">2 included accounts · Additional accounts +$6/month</p></div>{!engagementEntitlement.canConnectEngagementAccount ? <div className="flex flex-wrap gap-2"><SecondaryButton type="button" onClick={() => setNotice({ tone: "neutral", text: "Add engagement account (+$6/month): billing checkout will be available later." })} className="min-h-9 px-3 py-2 text-[10px]">Add Account / Upgrade</SecondaryButton><span className="self-center text-[9px] text-[var(--ms-color-text-muted)]">Publishing-only: MuAPI where supported · CRM + social: GHL</span></div> : null}</div> : null}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {platformOptions.filter((platform) => providerId === PUBLISHING_PROVIDER_IDS.GHL_HUB ? ["facebook", "instagram", "threads", "pinterest"].includes(platform.id) : true).map((platform) => {
            const platformKey = platform.key || platform.id;
            const allPlatformAccounts = accounts.filter((account) => account.platform === providerPlatformId(platform));
            const platformAccounts = allPlatformAccounts.filter((account) => account.connected !== false);
            const reauthorizationAccount = allPlatformAccounts.find((account) => account.needsReconnect === true) || null;
            const account = platformAccounts[0] || reauthorizationAccount;
            const connected = platformAccounts.length > 0;
            const provider = publishingProviderRegistry.get(providerId);
            const needsReauthorization = Boolean(reauthorizationAccount);
            const needsAttention = allPlatformAccounts.some((account) => account.needsReconnect || !account.connected || [PUBLISHING_STATUS.FAILED, PUBLISHING_STATUS.CANCELLED, PUBLISHING_STATUS.UNKNOWN].includes(account.status));
            const specialFlow = providerId === PUBLISHING_PROVIDER_IDS.ZERNIO && !platform.connectable;
            const canConnect = provider.supportsCapability("connectAccount");
            const zernioAtLimit = providerId === PUBLISHING_PROVIDER_IDS.ZERNIO && !engagementEntitlement.canConnectEngagementAccount;
            const canDisconnect = connected && provider.supportsCapability("disconnectAccount") && Boolean(account?.id);
            const canReconnect = connected && providerId === PUBLISHING_PROVIDER_IDS.ZERNIO && needsReauthorization && canConnect && !specialFlow;
            const disconnectAction = canDisconnect ? <SecondaryButton type="button" disabled={busyId === `disconnect:${account.id}`} onClick={() => void disconnectPlatformAccount(account, platform)} className="min-h-8 px-2 py-2 text-[9px]">Disconnect</SecondaryButton> : null;
            return (
              <WorkspaceCard key={platform.id} className="flex min-h-40 flex-col gap-3">
                <div className="flex items-center gap-3">
                  {account?.avatarUrl ? <img src={account.avatarUrl} alt="" className="h-10 w-10 shrink-0 rounded-[var(--ms-radius-card-small)] object-cover" /> : <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[var(--ms-radius-card-small)] bg-[rgba(212,168,88,0.08)] text-[var(--ms-color-gold-primary)]"><Icon type="platform" /></span>}
                  <div className="min-w-0">
                    <h3 className="truncate text-xs font-semibold">{platform.label}</h3>
                    <p className="mt-1 truncate text-[9px] text-[var(--ms-color-text-muted)]">{connected ? `${platformAccounts.length} connected account${platformAccounts.length === 1 ? "" : "s"}` : needsAttention ? "Connection needs a refresh" : specialFlow ? "Connection setup coming separately" : platform.availability === "beta" ? "Beta availability" : platform.availability === "billing_may_be_required" ? "Provider payment setup may be required" : platform.enabled ? "Ready to connect" : "Not available yet"}</p>
                    {allPlatformAccounts.length > 0 ? <p className="mt-1 truncate text-[8px] text-[var(--ms-color-text-muted)]">{allPlatformAccounts.map((account) => account.displayName || account.username || account.id).join(" · ")}</p> : null}
                    {connected && isReadOnlyProvider(providerId) ? <p className="mt-1 text-[8px] text-[var(--ms-color-gold-muted)]">{providerId === PUBLISHING_PROVIDER_IDS.POSTIZ ? "Postiz" : "MavenSync Hub / GoHighLevel"}</p> : null}
                  </div>
                </div>
                <div className="mt-auto flex items-center justify-between gap-2">
                  {connected ? <StatusBadge tone="success">Connected</StatusBadge> : needsAttention ? <StatusBadge tone="warning">Needs attention</StatusBadge> : specialFlow ? <StatusBadge tone="neutral">Setup coming</StatusBadge> : <StatusBadge tone="neutral">Not connected</StatusBadge>}
                  {isReadOnlyProvider(providerId) ? <span className="text-right text-[9px] text-[var(--ms-color-text-muted)]">{accountsError?.code === "hub_session_expired" ? "Reconnect through Hub" : "Read-only discovery"}</span> : canReconnect ? <div className="flex items-center gap-2"><SecondaryButton type="button" disabled={busyId === `connect:${platformKey}`} onClick={() => connectPlatform(platformKey, reauthorizationAccount.id)} className="min-h-8 px-2 py-2 text-[9px]">Reconnect</SecondaryButton>{disconnectAction}</div> : connected ? <div className="flex items-center gap-2"><span className="text-right text-[9px] text-[var(--ms-color-text-muted)]">{platformAccounts.length > 1 ? `${platformAccounts.length} accounts` : "Connected"}</span>{disconnectAction}</div> : specialFlow ? <span className="text-right text-[9px] text-[var(--ms-color-text-muted)]">Coming separately</span> : canConnect && platform.enabled !== false ? <SecondaryButton type="button" disabled={zernioAtLimit || busyId === `connect:${platformKey}`} title={zernioAtLimit ? "Engagement account limit reached. Use the page summary to review account options." : undefined} onClick={() => connectPlatform(platformKey)} className="min-h-8 px-3 py-2 text-[10px]">Connect</SecondaryButton> : <span className="text-right text-[9px] text-[var(--ms-color-text-muted)]">Unavailable</span>}
                </div>
              </WorkspaceCard>
            );
          })}
        </div>
        {activePlatforms.length === 0 ? <p className="mt-3 text-[10px] text-[var(--ms-color-text-muted)]">No platforms are active in current drafts, history, or connected-account state yet.</p> : null}
      </WorkspaceSection>}

      {activeView === "queue" && <WorkspaceSection title="Queue" description="Every saved post with its media, caption, destination, schedule, and status." actions={<div className="flex flex-wrap items-center gap-2">{nextScheduled ? <StatusBadge tone="gold">Next {readableDate(nextScheduled.scheduledAt, true)}</StatusBadge> : null}<StatusBadge tone={attention.length ? "warning" : "neutral"}>{attention.length} need attention</StatusBadge></div>}>
        <div className="mb-4 flex flex-wrap gap-2">
          <SecondaryButton type="button" disabled={syncingDrafts || !centerRef.current?.accountId} onClick={syncMcpDrafts}>{syncingDrafts ? "Syncing…" : "Sync MCP Drafts"}</SecondaryButton>
          {browserDrafts.length > 0 && <SecondaryButton type="button" disabled={migratingDrafts} onClick={importBrowserDrafts}>{migratingDrafts ? "Importing…" : "Import Existing Browser Drafts"}</SecondaryButton>}
        </div>
        <form onSubmit={importCommittedDraft} className="mb-4 flex flex-wrap items-end gap-2">
          <label className="flex min-w-0 flex-col gap-1 text-xs">
            MCP proposal ID
            <input value={proposalId} onChange={(event) => setProposalId(event.target.value)} required className="rounded border border-[var(--ms-color-border-subtle)] bg-transparent px-3 py-2" />
          </label>
          <SecondaryButton type="submit" disabled={importingDraft}>{importingDraft ? "Importing…" : "Import MCP Draft"}</SecondaryButton>
        </form>
        {queueDrafts.length ? (
          <div className="space-y-3">
            <p className="text-[10px] text-[var(--ms-color-text-muted)]">{queueDrafts.length} {queueDrafts.length === 1 ? "post" : "posts"} in Queue · {scheduled.length} scheduled · {published.length} published · {weekSummary.scheduledCount} in the next 7 days{weekSummary.nextAvailableSlot ? ` · next free ${publishingSlotLabel(weekSummary.nextAvailableSlot)}` : ""}. Edit opens a post in the composer.</p>
            {queueDrafts.map((draft) => {
              const provider = publishingProviderRegistry.get(draft.provider);
              const canEditDraft = provider.supportsCapability("updateDraft");
              const card = publishingQueueCard(draft, {
                accounts,
                accountsProviderId: providerId,
                platforms: draft.provider === PUBLISHING_PROVIDER_IDS.ZERNIO ? ZERNIO_CONNECTION_CATALOG : LEGACY_PLATFORM_OPTIONS,
                providerName: provider.name,
                supportsScheduling: provider.supportsCapability("schedulePost"),
                libraryAssets: assets,
              });
              const editingInline = focusedDraftId === draft.id;
              const saveAction = publishingSaveAvailability(draft, draftEdits[draft.id] || null, scheduledEditPolicy(draft));
              return <WorkspaceCard key={draft.id} className={`p-4 ${editingInline ? "border-[var(--ms-color-gold-primary)]" : ""}`}>
                <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
                  <div className="h-24 w-32 shrink-0 overflow-hidden rounded-[var(--ms-radius-card-small)] border border-[var(--ms-color-border-subtle)] bg-black/20 sm:h-28 sm:w-40"><QueueMediaThumbnail media={card.media} /></div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge tone={statusTone(card.status)}>{card.needsAttention ? "Needs Attention" : card.status}</StatusBadge>
                      {card.importedFromProvider ? <StatusBadge tone="neutral">Scheduled in Maven Social</StatusBadge> : null}
                      {card.campaignName ? <StatusBadge tone="gold">{card.campaignName}</StatusBadge> : null}
                    </div>
                    <h3 className="mt-2 truncate text-sm font-semibold">{card.title}</h3>
                    {card.hasCaption ? <p className="mt-1 line-clamp-2 text-[10px] leading-5 text-[var(--ms-color-text-secondary)]">{card.captionPreview}</p> : <p className="mt-1 text-[10px] text-[var(--ms-color-text-muted)]">No caption yet.</p>}
                    <p className="mt-2 truncate text-[10px] text-[var(--ms-color-text-secondary)]">{card.destinationLabel || "No destination selected"}</p>
                    {isScheduledPublishingStatus(card.status) && card.scheduledAt ? <p className="mt-1 text-[10px] text-[var(--ms-color-gold-muted)]">Scheduled {readableDate(card.scheduledAt, true)}{card.timezone ? ` · ${card.timezone}` : ""}</p> : null}
                    {card.error ? <p className="mt-2 text-[10px] text-[var(--ms-color-error)]">{card.error}</p> : null}
                    <p className="mt-1 text-[9px] text-[var(--ms-color-text-muted)]">{card.mediaCount ? `${card.mediaCount} attached ${card.mediaCount === 1 ? "media item" : "media items"} · ` : "No media attached · "}Updated {readableDate(draft.updatedAt, true)}</p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      {(canEditDraft || editingInline) ? <SecondaryButton type="button" onClick={() => (editingInline ? setFocusedDraftId(null) : void editQueuedDraft(draft))} className="min-h-9 px-4 py-2 text-xs">{editingInline ? "Close Editor" : "Edit"}</SecondaryButton> : null}
                      <SecondaryButton type="button" disabled={busyId === draft.id || (draft.provider === PUBLISHING_PROVIDER_IDS.GHL_HUB && draft.status !== PUBLISHING_STATUS.DRAFT)} onClick={() => openSchedule(draft)} className="min-h-9 px-4 py-2 text-xs disabled:cursor-not-allowed disabled:opacity-40">Schedule</SecondaryButton>
                      <PrimaryButton type="button" disabled={draft.provider === PUBLISHING_PROVIDER_IDS.GHL_HUB || busyId === draft.id || draft.platforms.length === 0 || !scheduledEditPolicy(draft).canPublishNow} title={!scheduledEditPolicy(draft).canPublishNow ? "Already scheduled in Maven Social. Reschedule or cancel it instead of publishing another copy." : undefined} onClick={() => void publishDraft(draft)} className="min-h-9 px-4 py-2 text-xs disabled:cursor-not-allowed disabled:opacity-40">Publish Now</PrimaryButton>
                      {(editingInline || draftEdits[draft.id]) ? <SecondaryButton type="button" disabled={saveAction.disabled || busyId === draft.id} title={saveAction.reason} onClick={() => void saveDraftEdits(draft)} className="min-h-9 px-4 py-2 text-xs disabled:cursor-not-allowed disabled:opacity-40">{saveAction.label}</SecondaryButton> : null}
                      <SecondaryButton type="button" disabled={busyId === draft.id || !provider.supportsCapability("schedulePost")} title="Creates a fresh unscheduled copy with the next free slot filled in and opens it for editing. Nothing is scheduled until you confirm." onClick={() => void duplicateForNextSlot(draft)} className="min-h-9 px-4 py-2 text-xs disabled:cursor-not-allowed disabled:opacity-40">Duplicate for Next Slot</SecondaryButton>
                      {isScheduledPublishingStatus(card.status) && draft.providerJobId ? <SecondaryButton type="button" disabled={busyId === `cancel:${draft.id}` || busyId === `delete:${draft.id}`} title="Cancels the scheduled delivery in Maven Social and keeps this draft for editing" onClick={() => void cancelScheduledDraft(draft)} className="min-h-9 px-4 py-2 text-xs disabled:cursor-not-allowed disabled:opacity-40">{busyId === `cancel:${draft.id}` ? "Cancelling..." : "Cancel Scheduled Post"}</SecondaryButton> : null}
                      <button type="button" disabled={busyId === `delete:${draft.id}` || busyId === `cancel:${draft.id}`} title={draft.providerJobId && isScheduledPublishingStatus(card.status) ? "Cancels the Maven Social schedule first, then deletes the draft" : "Deletes this unscheduled draft"} onClick={() => void deleteDraft(draft)} className="min-h-9 px-3 text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--ms-color-text-muted)] hover:text-[var(--ms-color-error)] disabled:cursor-not-allowed disabled:opacity-40">{busyId === `delete:${draft.id}` ? "Deleting..." : "Delete Draft"}</button>
                    </div>
                  </div>
                </div>

                {scheduleDraftId === draft.id && <div className="mt-4 flex flex-wrap items-end gap-3 border-t border-[var(--ms-color-border-subtle)] pt-4">{scheduleIssueForDraft(draft) && <p role="alert" className="w-full text-[10px] text-[var(--ms-color-warning)]">{scheduleIssueForDraft(draft)}</p>}<ScheduleControls date={scheduleDate} time={scheduleTime} timezone={scheduleTimezone} onDateChange={setScheduleDate} onTimeChange={setScheduleTime} onTimezoneChange={setScheduleTimezone} labelPrefix={`Schedule ${draft.title || "draft"}`} /><SlotSuggestions slots={weeklySlots} onPick={applySlot} labelPrefix="Next free slots" note={WEEKLY_SLOT_NOTE} /><SecondaryButton type="button" disabled={busyId === draft.id} onClick={() => scheduleDraft(draft)} className="min-h-10 px-4 py-2 text-xs">{busyId === draft.id ? "Scheduling..." : draft.provider === PUBLISHING_PROVIDER_IDS.GHL_HUB ? "Approve and schedule" : "Confirm Schedule"}</SecondaryButton><button type="button" onClick={() => setScheduleDraftId(null)} className="min-h-10 px-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--ms-color-text-muted)] hover:text-white">Cancel</button></div>}

                {editingInline && <div className="mt-5 grid gap-3 border-t border-[var(--ms-color-border-subtle)] pt-4 lg:grid-cols-[minmax(180px,0.4fr)_minmax(0,0.6fr)]">
                  <label className="block">
                    <span className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[var(--ms-color-text-muted)]">Optional title</span>
                    <input value={draftField(draft, "title")} onChange={(event) => updateDraftEdit(draft.id, "title", event.target.value)} className="mt-2 min-h-10 w-full rounded-[var(--ms-radius-button)] border border-[var(--ms-color-border-subtle)] bg-[var(--ms-color-background)] px-3 text-xs text-white outline-none placeholder:text-[var(--ms-color-text-muted)] focus:border-[var(--ms-color-gold-primary)]" placeholder="Title for platforms that use one" />
                  </label>
                  <label className="block">
                    <span className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[var(--ms-color-text-muted)]">Hashtags</span>
                    <input value={draftField(draft, "hashtags")} onChange={(event) => updateDraftEdit(draft.id, "hashtags", event.target.value)} className="mt-2 min-h-10 w-full rounded-[var(--ms-radius-button)] border border-[var(--ms-color-border-subtle)] bg-[var(--ms-color-background)] px-3 text-xs text-white outline-none placeholder:text-[var(--ms-color-text-muted)] focus:border-[var(--ms-color-gold-primary)]" placeholder="launch, product, campaign" />
                  </label>
                  <label className="block lg:col-span-2">
                    <span className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[var(--ms-color-text-muted)]">Caption</span>
                    <textarea value={draftField(draft, "caption")} onChange={(event) => updateDraftEdit(draft.id, "caption", event.target.value)} className="mt-2 min-h-24 w-full resize-y rounded-[var(--ms-radius-card-small)] border border-[var(--ms-color-border-subtle)] bg-[var(--ms-color-background)] px-3 py-3 text-xs leading-5 text-white outline-none placeholder:text-[var(--ms-color-text-muted)] focus:border-[var(--ms-color-gold-primary)]" placeholder="Write the caption that will travel with this publishing draft." />
                  </label>
                  <label className="block lg:col-span-2">
                    <span className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[var(--ms-color-text-muted)]">First Comment (optional)</span>
                    <textarea value={draftField(draft, "firstComment")} onChange={(event) => updateDraftEdit(draft.id, "firstComment", event.target.value)} className="mt-2 min-h-20 w-full resize-y rounded-[var(--ms-radius-card-small)] border border-[var(--ms-color-border-subtle)] bg-[var(--ms-color-background)] px-3 py-3 text-xs leading-5 text-white outline-none placeholder:text-[var(--ms-color-text-muted)] focus:border-[var(--ms-color-gold-primary)]" placeholder="Optional first comment posted after publishing. Used by Instagram, Facebook, LinkedIn, Threads, and YouTube." />
                  </label>
                </div>}

                {editingInline && showHubDestination && hubPicker(draft)}
                {editingInline && sourceButton(draft)}
                {editingInline && draft.provider === providerId && draft.provider !== PUBLISHING_PROVIDER_IDS.GHL_HUB && <fieldset className="mt-4 border-t border-[var(--ms-color-border-subtle)] pt-4">
                  <legend className="mb-2 text-[9px] font-semibold uppercase tracking-[0.14em] text-[var(--ms-color-text-muted)]">Publishing destinations</legend>
                  <div className="flex flex-wrap gap-2">
                    {platformOptions.map((platform) => {
                      const checked = draft.platforms.includes(platform.id);
                      const account = accountForPlatform(accounts, platform.id);
                      const disabled = !scheduledEditPolicy(draft).canChangeDestinations || !platform.enabled || (!checked && !account);
                      return <label key={platform.id} className={`inline-flex items-center gap-2 rounded-full border px-3 py-2 text-[10px] font-semibold transition ${disabled ? "cursor-not-allowed opacity-45" : "cursor-pointer"} ${checked ? "border-[var(--ms-color-gold-primary)] bg-[rgba(212,168,88,0.12)] text-white" : "border-[var(--ms-color-border-subtle)] bg-black/10 text-[var(--ms-color-text-secondary)]"}`} title={!platform.enabled ? `${platform.label} requires capability flag validation.` : !account ? `Connect ${platform.label} before selecting.` : ""}><input type="checkbox" checked={checked} disabled={disabled} onChange={() => togglePlatform(draft, platform.id)} className="sr-only" />{platform.label}</label>;
                    })}
                  </div>
                  {draft.platforms.length ? (
                    <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                      {draft.platforms.map((platform) => {
                        const option = platformOptions.find((item) => item.id === platform);
                        const platformAccounts = accountsForPlatform(accounts, platform);
                        const selectedAccount = draft.accountIds?.[platform] || draft.platformOverrides?.[platform]?.accountId || "";
                        return (
                          <label key={platform} className="block">
                            <span className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[var(--ms-color-text-muted)]">{option?.label || platform} account</span>
                            <select value={selectedAccount} disabled={!scheduledEditPolicy(draft).canChangeDestinations} onChange={(event) => selectAccount(draft, platform, event.target.value)} className="mt-2 min-h-10 w-full rounded-[var(--ms-radius-button)] border border-[var(--ms-color-border-subtle)] bg-[var(--ms-color-background)] px-3 text-xs text-white outline-none focus:border-[var(--ms-color-gold-primary)]">
                              <option value="">Choose connected account</option>
                              {platformAccounts.map((account) => <option key={account.id} value={account.id}>{account.name || account.username || account.id}</option>)}
                            </select>
                          </label>
                        );
                      })}
                    </div>
                  ) : <p className="mt-2 flex items-center gap-1.5 text-[9px] text-[var(--ms-color-warning)]"><Icon type="attention" size={12} /> Connect and select at least one enabled platform before scheduling or publishing.</p>}
                </fieldset>}
              </WorkspaceCard>;
            })}
          </div>
        ) : <EmptyState title="Publishing queue is clear" description="Select an asset from the Creative Library or create a draft from a ready asset to begin the existing publishing workflow." icon={<Icon type="publish" />} action={<SecondaryButton type="button" onClick={() => router.push(libraryPublishPath)} className="min-h-9 px-4 py-2 text-xs">Select from Creative Library</SecondaryButton>} />}
      </WorkspaceSection>}
    </ExperiencePage>
  );
}
