import { PUBLISHING_PROVIDER_IDS, PUBLISHING_STATUS } from "./publishingTypes.js";

const hub = PUBLISHING_PROVIDER_IDS.GHL_HUB;

// Commit the unscheduled ID first. A timeout must not lose the link or trigger a new creation.
export async function scheduleApprovedHubDraft(center, draft, instant, timezone, { approved, campaignApproved = false } = {}) {
  if (approved !== true || draft.provider !== hub || draft.status !== PUBLISHING_STATUS.DRAFT
      || (draft.id.startsWith("campaign-") && !campaignApproved)) {
    throw new Error("Review this draft and approve scheduling first.");
  }
  if (!Number.isFinite(Date.parse(instant)) || Date.parse(instant) < Date.now() + 60000) {
    throw new Error("Choose a time at least one minute ahead.");
  }
  if (!timezone || typeof timezone !== "string") throw new Error("Choose a timezone before scheduling.");
  new Intl.DateTimeFormat("en-US", { timeZone: timezone });
  if (!draft.providerJobId) {
    await center.runDraftAction(() => center.sendGhlDraft(draft.id, { campaignApproved }), draft);
    draft = center.getDrafts().find(item => item.id === draft.id);
    if (!draft?.providerJobId) throw new Error("GHL draft ID was not saved. Check Hub before retrying.");
  }
  let confirmed;
  try {
    return await center.runDraftAction(async () => {
      confirmed = await center.scheduleDraft(draft.id, instant, timezone, { approved, campaignApproved });
      return confirmed;
    }, draft);
  } catch (error) {
    if (confirmed) throw new Error("GHL confirmed " + confirmed.providerJobId + " but Creator OS could not save it. Refresh Calendar before retrying.");
    throw error;
  }
}

// Replace only the Hub projection. Never import remote posts into local editable draft storage.
export function hubCalendarEntries(local, posts, timezone) {
  const known = new Map(local.filter(d => d.provider === hub && d.providerJobId).map(d => [d.providerJobId, d]));
  const entries = new Map();
  for (const post of posts) {
    if (!post?.id || post.status !== "scheduled" || !Number.isFinite(Date.parse(post.scheduledTime))
        || !Array.isArray(post.destinations) || !post.destinations.length || !post.destinations.every(d => d?.id && d.platform)) {
      throw new Error("GHL returned an incomplete schedule. Refresh Calendar.");
    }
    const match = known.get(post.id);
    const labels = new Map();
    for (const d of post.destinations) labels.set(d.platform, [...(labels.get(d.platform) || []), d.name || d.id]);
    entries.set(post.id, {
      id: match?.id || "ghl-calendar-" + post.id, providerJobId: post.id, provider: hub,
      status: PUBLISHING_STATUS.SCHEDULED, scheduledAt: post.scheduledTime, timezone: match?.scheduledAt ? match.timezone : timezone,
      title: match?.title || post.title || "GHL scheduled post", platforms: [...labels.keys()],
      platformOverrides: Object.fromEntries([...labels].map(([key, names]) => [key, { accountName: names.join(", ") }])),
      assets: match?.assets || [], calendarOnly: true,
    });
  }
  return [...entries.values()];
}
