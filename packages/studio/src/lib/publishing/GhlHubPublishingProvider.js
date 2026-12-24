import { PublishingProvider } from "./PublishingProvider.js";
import { PublishingError } from "./publishingErrors.js";
import { PUBLISHING_PROVIDER_IDS, PUBLISHING_STATUS, normalizePublishingDraft } from "./publishingTypes.js";
import { orderedDraftMedia } from "./publishingComposer.js";

export const GHL_HUB_ACCOUNTS_URL = "https://hub.mavensync.space/api/ghl/social/accounts";
export const GHL_HUB_DRAFTS_URL = "https://hub.mavensync.space/api/ghl/social/creator-drafts";
const SUPPORTED_PLATFORMS = new Set(["facebook", "instagram", "threads", "pinterest"]);
function firstValue(...values) {
  return values.find((value) => value !== undefined && value !== null && value !== "");
}

function listFromResponse(input) {
  if (Array.isArray(input)) return input;
  if (Array.isArray(input?.accounts)) return input.accounts;
  if (Array.isArray(input?.data)) return input.data;
  if (Array.isArray(input?.results)) return input.results;
  return null;
}

function platformOf(input = {}) {
  return String(firstValue(input.platform, input.platform_name, input.platformName, input.network, input.type) || "").trim().toLowerCase();
}

export function normalizeGhlHubAccount(input = {}) {
  const platform = platformOf(input);
  const suppliedId = firstValue(input.id, input.account_id, input.accountId);
  const id = typeof suppliedId === "string" || Number.isSafeInteger(suppliedId) ? String(suppliedId).trim() : "";
  if (!SUPPORTED_PLATFORMS.has(platform) || !/^[A-Za-z0-9_:-]{1,256}$/.test(id)) return null;
  const connected = input.connected !== false && input.is_connected !== false;
  return {
    id,
    accountId: id,
    platform,
    name: firstValue(input.name, input.account_name, input.accountName, input.username, input.handle, platform),
    username: firstValue(input.username, input.handle, input.account_name, input.accountName, input.name),
    avatarUrl: firstValue(input.avatar, input.avatar_url, input.avatarUrl, input.profile_picture_url, input.profilePictureUrl, input.image_url, input.imageUrl) || null,
    status: connected ? PUBLISHING_STATUS.PUBLISHED : PUBLISHING_STATUS.CANCELLED,
    connected,
    provider: PUBLISHING_PROVIDER_IDS.GHL_HUB,
  };
}

export function normalizeGhlHubAccounts(input) {
  const list = listFromResponse(input);
  if (!list) throw new PublishingError("MavenSync Hub returned an invalid accounts response.", { code: "hub_malformed_response" });
  return list.map(normalizeGhlHubAccount).filter(Boolean);
}

function hubError(message, code, status, details = {}) {
  return new PublishingError(message, { code, status, provider: PUBLISHING_PROVIDER_IDS.GHL_HUB, ...details });
}

export class GhlHubPublishingProvider extends PublishingProvider {
  constructor(options = {}) {
    super({ id: PUBLISHING_PROVIDER_IDS.GHL_HUB, name: "MavenSync Hub / GoHighLevel" });
    this.fetchFn = options.fetchFn || globalThis.fetch?.bind(globalThis);
    this.accountsUrl = options.accountsUrl || GHL_HUB_ACCOUNTS_URL;
    this.draftsUrl = options.draftsUrl || (options.accountsUrl?.replace(/accounts$/, "creator-drafts") ?? GHL_HUB_DRAFTS_URL);
    this.schedulesUrl = options.schedulesUrl || this.draftsUrl.replace(/creator-drafts$/, "creator-schedules");
    this.timeoutMs = options.timeoutMs || 10000;
  }

  // Local composer changes never update the remote draft.
  createDraft(input) { return normalizePublishingDraft({ ...input, provider: this.id }); }
  updateDraft(input) { return this.createDraft({ ...input, updatedAt: new Date().toISOString() }); }

  async reviewedPayload(draft) {
    if (draft.firstComment || draft.link) throw hubError("Add links and first comments to the reviewed caption before sending this draft.", "unsupported_draft_fields");
    if (!draft.platforms?.length) throw hubError("Choose at least one connected destination.", "missing_accounts");
    const accountIds = draft.platforms.map((platform) => {
      const id = draft.accountIds?.[platform];
      return Number.isSafeInteger(id) ? String(id) : id;
    });
    if (accountIds.some((id) => typeof id !== "string" || !id)) throw hubError("Choose a connected account for each destination.", "missing_accounts");
    const ordered = orderedDraftMedia(draft);
    if (ordered.length > 10 || (draft.platforms.includes("instagram") && !ordered.length)) {
      throw hubError("Instagram posts need media and GoHighLevel accepts up to 10 items.", "invalid_media");
    }
    const libraryIds = ordered.filter(({ id, asset }) => id && (/^asset_[a-f0-9]{64}$/.test(id)
      || !String(asset?.url || "").startsWith("https://"))).map(({ id }) => id);
    const resolved = new Map();
    if (libraryIds.length) {
      const response = await this.fetchFn("/api/publishing/ghl-media", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ assetIds: libraryIds }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !Array.isArray(data?.media)) {
        throw hubError(data?.error || "Could not resolve the Creative Library images.", "invalid_media", response.status);
      }
      for (const { assetId, url, type } of data.media) resolved.set(assetId, { url, type });
      if (libraryIds.some(id => !resolved.has(id))) {
        throw hubError("Could not resolve every Creative Library image.", "invalid_media");
      }
    }
    const media = ordered.map(({ id, asset }) => {
      if (resolved.has(id)) return resolved.get(id);
      const type = asset.mimeType || asset.mime_type || (/^image\//.test(asset.type) ? asset.type : null);
      // Never guess the MIME type of extensionless generated media.
      const extension = String(asset.url || "").split("?")[0].split(".").pop().toLowerCase();
      const mime = type || ({ jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", mp4: "video/mp4", mov: "video/mov", webm: "video/webm" })[extension];
      if (!mime || !String(asset.url || "").startsWith("https://")) throw hubError("Each image or video needs a public HTTPS URL and supported MIME type.", "invalid_media");
      return { url: asset.url, type: mime };
    });
    return { accountIds: [...new Set(accountIds)], content: draft.caption || "", media };
  }

  async sendDraft(draft, idempotencyKey) {
    const payload = await this.reviewedPayload(draft);
    const response = await this.fetchFn(this.draftsUrl, {
      method: "POST", credentials: "include",
      headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
      body: JSON.stringify({ operation: "draft", ...payload }),
      signal: AbortSignal.timeout(payload.media.length ? Math.max(this.timeoutMs, 30_000) : this.timeoutMs),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || data?.success !== true) throw hubError(data?.error || "GHL draft was not confirmed. Check Hub before retrying.", data?.code || "hub_draft_failed", response.status);
    if (!data.post?.id || data.post.status !== "draft") throw hubError("GHL did not confirm an unscheduled draft. Check Hub before retrying.", "hub_malformed_response");
    return data.post;
  }

  async scheduleRequest(options) {
    let response;
    try {
      response = await this.fetchFn(this.schedulesUrl, {
        ...options, credentials: "include", cache: "no-store", signal: AbortSignal.timeout(Math.max(45000, this.timeoutMs)),
      });
    } catch {
      throw hubError("GHL schedule request failed or timed out. Refresh Calendar before retrying.", "hub_schedule_unconfirmed");
    }
    const data = await response.json().catch(() => null);
    if (!response.ok || data?.success !== true) {
      throw hubError(data?.error || "Could not verify the GHL schedule. Check your Hub session.", "hub_schedule_failed", response.status);
    }
    return data;
  }

  async schedulePost(draft, { approved = false } = {}) {
    if (approved !== true || draft.provider !== this.id || !draft.providerJobId || draft.status !== PUBLISHING_STATUS.DRAFT) {
      throw hubError("Approve a saved GHL draft before scheduling.", "approval_required");
    }
    const instant = Date.parse(draft.scheduledAt);
    if (!Number.isFinite(instant) || instant < Date.now() + 60000) throw hubError("Choose a time at least one minute ahead.", "invalid_schedule");
    const payload = await this.reviewedPayload(draft);
    const { post } = await this.scheduleRequest({
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ operation: "schedule", approved: true, postId: draft.providerJobId,
        scheduledTime: new Date(instant).toISOString(), timezone: draft.timezone, ...payload }),
    });
    if (post?.id !== draft.providerJobId || post.status !== "scheduled" || Date.parse(post.scheduledTime) !== instant
        || post.timezone !== draft.timezone || !Array.isArray(post.accountIds) || post.accountIds.length !== payload.accountIds.length
        || !payload.accountIds.every(id => post.accountIds.includes(id))) {
      throw hubError("GHL did not confirm the selected draft, time and destinations. Refresh Calendar.", "hub_schedule_unconfirmed");
    }
    return { providerJobId: post.id, status: PUBLISHING_STATUS.SCHEDULED, scheduledAt: post.scheduledTime };
  }

  // Location schedules are a read-only calendar overlay, never editable queue drafts.
  async getHubSchedules() {
    const { posts } = await this.scheduleRequest({ method: "GET" });
    if (!Array.isArray(posts)) throw hubError("Hub returned an invalid calendar.", "hub_schedule_invalid");
    return posts;
  }

  async getConnectedAccounts() {
    if (!this.fetchFn) throw hubError("MavenSync Hub account discovery is unavailable.", "hub_network_error");
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timeout = controller ? setTimeout(() => controller.abort(), this.timeoutMs) : null;
    let response;
    try {
      response = await this.fetchFn(this.accountsUrl, { method: "GET", credentials: "include", signal: controller?.signal });
    } catch (error) {
      if (error?.name === "AbortError") throw hubError("MavenSync Hub account discovery timed out. Try reconnecting through Hub.", "hub_timeout");
      throw hubError("MavenSync Hub account discovery failed. Check your connection and try again.", "hub_network_error", undefined, { cause: error });
    } finally {
      if (timeout) clearTimeout(timeout);
    }

    if (response.status === 401) {
      throw hubError("Your MavenSync Hub session is unavailable or expired. Reconnect through MavenSync Hub.", "hub_session_expired", 401, { reconnectRequired: true });
    }
    if (response.status === 403) {
      throw hubError("MavenSync Hub denied account discovery for this session.", "hub_forbidden", 403);
    }
    if (!response.ok) {
      throw hubError("MavenSync Hub account discovery is unavailable right now.", "hub_request_failed", response.status);
    }

    let data;
    try {
      data = await response.json();
    } catch (error) {
      throw hubError("MavenSync Hub returned malformed account data.", "hub_malformed_response", response.status, { cause: error });
    }
    return normalizeGhlHubAccounts(data);
  }
}

export const ghlHubPublishingProvider = new GhlHubPublishingProvider();
