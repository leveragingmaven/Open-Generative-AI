import { publishingProviderRegistry } from "./PublishingProviderRegistry.js";
import { deletePublishingDraft, readPublishingDrafts, readPublishingHistory, replacePublishingDrafts, savePublishingDraft, savePublishingJob } from "./publishingHistory.js";
import { assetCampaignInfo } from "../campaigns/campaignAssetMetadata.js";
import { AssetLibraryService } from "../intelligence/AssetLibraryService.js";
import { InMemoryAssetIndexer } from "../intelligence/AssetIndexer.js";
import { localAssetManager } from "../intelligence/AssetManager.js";
import { PublishingError, PublishingValidationError, UnsupportedPublishingCapabilityError } from "./publishingErrors.js";
import { captionWithHashtags } from "./publishingComposer.js";
import { isScheduledPublishingStatus, PUBLISHING_PROVIDER_IDS, PUBLISHING_STATUS, effectivePublishingDraftStatus } from "./publishingTypes.js";
import { draftCopyForDuplicate, publishingProviderSchedule } from "./publishingDraftSafety.js";

function freshDraftId() {
  const suffix = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `draft-${suffix}`;
}

function committedDraftCaption(content) {
  const lines = content.split(/\r?\n/);
  const heading = /^(?:#{1,6}\s+)?(?:\*\*|__)?caption(?:(?:\*\*|__)?\s*:\s*(?:\*\*|__)?\s*(.*)|(?:\*\*|__)?)$/i;
  const start = lines.findIndex(line => heading.test(line.trim()));
  if (start === -1) return content;

  const internalSection = /^(?:#{1,6}\s+)?(?:\*\*|__)?(?:image creative brief|media handoff note|qa checklist|production instructions|metadata|test notes?|handoff instructions)(?:(?:\*\*|__)?\s*:.*|(?:\*\*|__)?)$/i;
  const metadataLine = /^(?:\*\*|__)?(?:status|platform|brand|format)\s*(?:\*\*|__)?\s*:/i;
  const end = lines.findIndex((line, index) => index > start && (internalSection.test(line.trim()) || metadataLine.test(line.trim())));
  const inlineCaption = heading.exec(lines[start].trim())[1] || "";
  return [inlineCaption, ...lines.slice(start + 1, end === -1 ? lines.length : end)].join("\n").trim();
}

export class PublishingCenterMVP {
  constructor(options = {}) {
    this.storage = options.storage || localStorage;
    this.publishingProviderRegistry = options.publishingProviderRegistry || publishingProviderRegistry;
    this.publishingProvider = options.publishingProvider || this.publishingProviderRegistry.getActiveProvider();
    this.scheduleInFlight = new Map();
    // One in-flight cancel/delete per draft (`{ kind, promise }`), so a double click or a concurrent
    // Cancel + Delete can never send the provider two cancellation requests for the same post.
    this.draftActionInFlight = new Map();
  }

  providerForDraft(draft = {}, options = {}) {
    if (options.publishingProvider) return options.publishingProvider;
    if (draft.provider === this.publishingProvider.id) return this.publishingProvider;
    if (options.providerId || draft.provider) return this.publishingProviderRegistry.resolveForDraft(draft, options);
    return this.publishingProvider;
  }

  /**
   * Get all available assets from history
   */
  getAvailableAssets() {
    const service = new AssetLibraryService({
      repository: localAssetManager.adapter,
      indexer: new InMemoryAssetIndexer(),
      storage: this.storage,
    });
    return service.list();
  }

  /** Create a new publishing draft, optionally seeded with an existing asset. */
  createDraft(input = {}, options = {}) {
    const provider = options.publishingProvider || (options.providerId ? this.publishingProviderRegistry.get(options.providerId) : this.publishingProvider);
    const draft = provider.createDraft({
      ...input,
      id: input.id || freshDraftId(),
      assets: Array.isArray(input.assets) ? input.assets : [],
      assetIds: Array.isArray(input.assetIds) ? input.assetIds : [],
      platforms: Array.isArray(input.platforms) ? input.platforms : [],
      scheduledAt: input.scheduledAt || null,
    }, { storage: this.storage });
    savePublishingDraft(draft, this.storage);
    return draft;
  }

  importCommittedDraft({ proposalId, title, content, assets, assetIds }) {
    const id = `mcp-${proposalId}`;
    if (this.getDrafts().some(draft => draft.id === id)) return false;

    const providerId = this.publishingProvider.supportsCapability("createDraft")
      ? this.publishingProvider.id
      : PUBLISHING_PROVIDER_IDS.MUAPI;
    this.createDraft({
      id,
      title,
      caption: committedDraftCaption(content),
      assets: Array.isArray(assets) ? assets.filter(asset => asset && typeof asset === "object" && !Array.isArray(asset)) : [],
      assetIds,
      status: PUBLISHING_STATUS.DRAFT,
    }, { providerId });
    return true;
  }

  async sendGhlDraft(draftId, { campaignApproved = false } = {}) {
    const draft = readPublishingDrafts(this.storage).find((item) => item.id === draftId);
    if (!draft || draft.provider !== PUBLISHING_PROVIDER_IDS.GHL_HUB) throw new Error("Select a GHL draft first.");
    // Freeze the approved request before network activity. Retries replay exactly this snapshot.
    const key = `ghl-approved:${draft.id}`;
    let submission = JSON.parse(this.storage.getItem(key) || "null");
    const approved = { ...draft, caption: captionWithHashtags(draft.caption, draft.hashtags) };
    if (campaignApproved) {
      if (approved.link && !approved.caption.includes(approved.link)) approved.caption += `\n\n${approved.link}`;
      approved.link = "";
      approved.firstComment = "";
    }
    const fields = (item) => JSON.stringify([item.caption, item.assets, item.assetIds || [], item.platforms, item.accountIds, item.firstComment, item.link]);
    if (submission && fields(submission.draft) !== fields(approved)) throw new Error("This draft already has a submitted snapshot. Check GHL first; duplicate the local draft to submit revised content.");
    if (!submission) {
      // A lost local save or a second device must replay the same Hub creation.
      const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(draft.id));
      const stableId = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
      submission = { key: campaignApproved ? `draft:${draft.id}` : `draft:${stableId}`, draft: approved };
      this.storage.setItem(key, JSON.stringify(submission));
    }
    const post = await this.providerForDraft(draft).sendDraft(submission.draft, submission.key);
    savePublishingDraft({ ...draft, providerJobId: post.id, status: PUBLISHING_STATUS.DRAFT }, this.storage);
    return post;
  }

  createDraftFromAsset(asset, options = {}) {
    const campaignInfo = assetCampaignInfo(asset);
    return this.createDraft({
      assetIds: [asset.id],
      assets: [asset],
      caption: asset.description || asset.title || "",
      title: asset.title || "",
      campaignId: options.campaignId || campaignInfo?.campaignId || null,
      campaignName: options.campaignName || campaignInfo?.campaignName || null,
      platforms: [],
      scheduledAt: null,
    }, options);
  }

  attachAsset(draftId, asset) {
    const draft = readPublishingDrafts(this.storage).find((item) => item.id === draftId);
    if (!draft) throw new Error("Draft not found");
    if (!asset?.id || !asset?.url) throw new Error("Uploaded media is unavailable");
    const updated = this.providerForDraft(draft).updateDraft({
      ...draft,
      assets: [asset],
      assetIds: [asset.id],
    }, { storage: this.storage });
    savePublishingDraft(updated, this.storage);
    return updated;
  }

  /**
   * Update draft platforms
   */
  updateDraftPlatforms(draftId, platforms, options = {}) {
    const drafts = readPublishingDrafts(this.storage);
    const draft = drafts.find(d => d.id === draftId);
    
    if (!draft) {
      throw new Error("Draft not found");
    }

    const provider = this.providerForDraft(draft, options);
    if (provider.id !== draft.provider && (draft.providerJobId || draft.scheduledAt || draft.publishedAt)) {
      throw new Error("This draft already has a publishing destination and cannot switch providers.");
    }
    const updatedDraft = provider.updateDraft({
      ...draft,
      platforms,
      accountIds: options.accountIds || draft.accountIds,
      platformOverrides: options.platformOverrides || draft.platformOverrides,
    }, { storage: this.storage });

    // Save using the publishing history abstraction
    savePublishingDraft(updatedDraft, this.storage);
    return updatedDraft;
  }

  /**
   * Update editable draft metadata without changing publishing execution.
   */
  updateDraft(draftId, updates = {}) {
    const drafts = readPublishingDrafts(this.storage);
    const draft = drafts.find(d => d.id === draftId);

    if (!draft) {
      throw new Error("Draft not found");
    }

    const updatedDraft = this.providerForDraft(draft).updateDraft({
      ...draft,
      ...updates,
      id: draft.id,
      assetIds: Array.isArray(updates.assetIds) ? updates.assetIds : draft.assetIds,
      assets: Array.isArray(updates.assets) ? updates.assets : draft.assets,
      createdAt: draft.createdAt,
    }, { storage: this.storage });

    savePublishingDraft(updatedDraft, this.storage);
    return updatedDraft;
  }

  /**
   * Schedule a draft for publishing
   */
  async scheduleDraft(draftId, scheduledAt, timezone = "UTC", approval = {}) {
    if (this.scheduleInFlight.has(draftId)) return this.scheduleInFlight.get(draftId);
    const pending = this.submitScheduleDraft(draftId, scheduledAt, timezone, approval);
    this.scheduleInFlight.set(draftId, pending);
    try {
      return await pending;
    } finally {
      this.scheduleInFlight.delete(draftId);
    }
  }

  async submitScheduleDraft(draftId, scheduledAt, timezone, approval = {}) {
    const drafts = readPublishingDrafts(this.storage);
    const draft = drafts.find(d => d.id === draftId);
    
    if (!draft) {
      throw new Error("Draft not found");
    }
    const scheduledTime = new Date(scheduledAt).getTime();
    if (!Number.isFinite(scheduledTime) || scheduledTime <= Date.now()) {
      throw new PublishingValidationError("Choose a future date and time before scheduling.", { field: "scheduledAt" });
    }

    const provider = this.providerForDraft(draft);
    if (!provider.supportsCapability("schedulePost")) {
      throw new UnsupportedPublishingCapabilityError("schedulePost", provider.id);
    }

    const scheduledDraft = {
      ...draft,
      scheduledAt,
      timezone,
      updatedAt: new Date().toISOString(),
    };

    let result;
    if (provider.id === PUBLISHING_PROVIDER_IDS.GHL_HUB) {
      if (!approval.approved || !draft.providerJobId || (draft.id.startsWith("campaign-") && !approval.campaignApproved)) {
        throw new Error("Review and approve the GHL draft before scheduling.");
      }
      const reviewed = { ...scheduledDraft, caption: captionWithHashtags(draft.caption, draft.hashtags) };
      if (approval.campaignApproved) {
        if (reviewed.link && !reviewed.caption.includes(reviewed.link)) reviewed.caption += "\n\n" + reviewed.link;
        reviewed.link = "";
        reviewed.firstComment = "";
      }
      result = await provider.schedulePost(reviewed, { approved: approval.approved });
      if (result?.status !== PUBLISHING_STATUS.SCHEDULED || result.providerJobId !== draft.providerJobId) {
        throw new Error("GHL did not confirm this draft. Refresh Calendar before retrying.");
      }
    } else if (scheduledDraft.providerJobId && [PUBLISHING_STATUS.SCHEDULED, PUBLISHING_STATUS.QUEUED].includes(draft.status)) {
      if (!provider.supportsCapability("reschedulePost")) {
        throw new UnsupportedPublishingCapabilityError("reschedulePost", provider.id);
      }
      result = await provider.reschedulePost(scheduledDraft.providerJobId, {
        scheduled_at: new Date(scheduledAt).toISOString(),
        scheduledAt: new Date(scheduledAt).toISOString(),
        timezone,
      });
      savePublishingJob({ ...(result || {}), draftId: draft.id, provider: provider.id, providerJobId: scheduledDraft.providerJobId, status: PUBLISHING_STATUS.SCHEDULED, updatedAt: new Date().toISOString() }, this.storage);
    } else {
      result = await provider.schedulePost(scheduledDraft, { storage: this.storage });
    }

    const scheduledStatus = effectivePublishingDraftStatus({ ...scheduledDraft, status: result?.status || PUBLISHING_STATUS.SCHEDULED });
    const providerPostIds = {
      ...(draft.providerPostIds || {}),
      ...(result?.providerPostIds || {}),
      ...Object.fromEntries(Object.entries(result?.platformResults || {})
        .filter(([, platformResult]) => platformResult?.providerPostId)
        .map(([platform, platformResult]) => [platform, platformResult.providerPostId])),
    };
    const providerRequestIds = {
      ...(draft.providerRequestIds || {}),
      ...(result?.providerRequestIds || {}),
      ...Object.fromEntries(Object.entries(result?.platformResults || {})
        .filter(([, platformResult]) => platformResult?.providerRequestId)
        .map(([platform, platformResult]) => [platform, platformResult.providerRequestId])),
    };
    // Only a provider-issued id may be persisted as providerJobId. Falling back to the local draft id
    // (result.id) would make a malformed provider response look like a successful schedule and would
    // send a draft id to the provider on the next reschedule or cancel.
    const providerJobId = result?.providerJobId || result?.providerPostId || scheduledDraft.providerJobId || null;
    if (!providerJobId && provider.id === PUBLISHING_PROVIDER_IDS.ZERNIO) {
      throw new PublishingError('Maven Social did not confirm a provider post id, so this post is not scheduled.', {
        code: 'zernio_post_id_missing',
        status: 502,
      });
    }
    savePublishingDraft({
      ...scheduledDraft,
      status: scheduledStatus,
      providerJobId,
      providerPostIds,
      providerRequestIds,
    }, this.storage);
    return result;
  }

  /**
   * Publish a draft immediately
   */
  async publishDraft(draftId) {
    const drafts = readPublishingDrafts(this.storage);
    const draft = drafts.find(d => d.id === draftId);
    
    if (!draft) {
      throw new Error("Draft not found");
    }

    const publishingProvider = this.providerForDraft(draft);
    // A post the provider already has scheduled must never be published a second time: that would create a
    // duplicate live post while the scheduled delivery stays queued. Reschedule or cancel it instead.
    if (draft.providerJobId && isScheduledPublishingStatus(effectivePublishingDraftStatus(draft, publishingProvider.supportsCapability("schedulePost")))) {
      throw new PublishingValidationError(
        "This post is already scheduled with the provider. Reschedule or cancel it instead of publishing another copy.",
        { field: "status" },
      );
    }

    const result = await publishingProvider.publishNow(draft, { storage: this.storage });
    
    // Save the job using the publishing history abstraction
    savePublishingJob(result, this.storage);
    return result;
  }

  /**
   * Persist composer edits for a draft the provider already has scheduled.
   *
   * The provider owns the scheduled post, so the edit is submitted there first and the local draft is only
   * written after the provider confirms it. "Saved" therefore never means "saved in this browser only".
   */
  async updateScheduledDraft(draftId, updates = {}) {
    const drafts = readPublishingDrafts(this.storage);
    const draft = drafts.find((item) => item.id === draftId);
    if (!draft) throw new Error("Draft not found");

    const provider = this.providerForDraft(draft);
    if (!provider.supportsCapability("updateScheduledPost")) {
      throw new UnsupportedPublishingCapabilityError("updateScheduledPost", provider.id);
    }
    const providerJobId = draft.providerJobId || draft.providerPostIds?.[draft.platforms?.[0]];
    if (!providerJobId) {
      throw new PublishingValidationError("This draft has no provider post to update.", { field: "providerJobId" });
    }

    const requestedTime = new Date(updates.scheduledAt || draft.scheduledAt).getTime();
    const requestedSchedule = Number.isFinite(requestedTime) && requestedTime > Date.now();
    const scheduledAt = requestedSchedule ? new Date(requestedTime).toISOString() : draft.scheduledAt;

    const result = await provider.updateScheduledPost(providerJobId, {
      // The caption that publishes is the caption with hashtags folded in, exactly like a new schedule.
      content: captionWithHashtags(updates.caption ?? draft.caption ?? draft.description ?? "", updates.hashtags ?? draft.hashtags),
      firstComment: updates.firstComment ?? draft.firstComment ?? "",
      // Media is only replaced when the caller supplied an asset list; otherwise the provider keeps its own copy.
      assetIds: Array.isArray(updates.assetIds) ? updates.assetIds : undefined,
      // Only an explicit schedule change is sent, so the provider keeps the delivery time it already stored.
      scheduledAt: updates.scheduledAt && requestedSchedule ? scheduledAt : null,
      timezone: updates.timezone || draft.timezone || "UTC",
    });

    const savedDraft = this.providerForDraft(draft).updateDraft({
      ...draft,
      ...updates,
      id: draft.id,
      status: effectivePublishingDraftStatus({
        ...draft,
        scheduledAt: result?.scheduledAt || scheduledAt,
        status: result?.status || PUBLISHING_STATUS.SCHEDULED,
      }),
      scheduledAt: result?.scheduledAt || scheduledAt,
      timezone: result?.timezone || updates.timezone || draft.timezone,
      providerJobId: result?.providerJobId || providerJobId,
      error: null,
    }, { storage: this.storage });
    savePublishingDraft(savedDraft, this.storage);
    return savedDraft;
  }

  async cancelScheduledDraft(draftId) {
    const existing = this.draftActionInFlight.get(draftId);
    if (existing) return existing.promise;
    const promise = this.submitCancelScheduledDraft(draftId);
    this.draftActionInFlight.set(draftId, { kind: "cancel", promise });
    try {
      return await promise;
    } finally {
      this.draftActionInFlight.delete(draftId);
    }
  }

  async submitCancelScheduledDraft(draftId) {
    const draft = readPublishingDrafts(this.storage).find((item) => item.id === draftId);
    if (!draft) throw new Error("Draft not found");
    if (!["scheduled", "queued"].includes(draft.status) && !draft.scheduledAt) {
      throw new PublishingValidationError("Only scheduled publishing jobs can be cancelled.", { field: "status" });
    }
    const historyJob = readPublishingHistory(this.storage).find((job) => job.draftId === draft.id);
    const providerJobId = draft.providerJobId || historyJob?.providerJobId || historyJob?.id;
    if (!providerJobId) {
      throw new PublishingValidationError("This scheduled draft has no provider job to cancel.", { field: "providerJobId" });
    }
    const provider = this.providerForDraft(draft);
    if (!provider.supportsCapability("cancelScheduledPost")) {
      throw new UnsupportedPublishingCapabilityError("cancelScheduledPost", provider.id);
    }
    const result = await provider.cancelScheduledPost(providerJobId, { storage: this.storage });
    const cancelledDraft = provider.updateDraft({
      ...draft,
      status: "cancelled",
      scheduledAt: null,
      error: null,
      providerJobId,
    }, { storage: this.storage });
    savePublishingDraft(cancelledDraft, this.storage);
    savePublishingJob({
      ...(historyJob || {}),
      id: historyJob?.id || providerJobId,
      draftId: draft.id,
      provider: draft.provider,
      providerJobId,
      status: "cancelled",
      raw: result,
    }, this.storage);
    return result;
  }

  /**
   * Duplicate a draft into a new, independent draft.
   *
   * Reusable content and destinations are copied, but every provider identifier and the schedule are
   * dropped so the copy can never inherit the original post's schedule or disturb it. The original draft
   * and its provider post are left exactly as they were.
   */
  duplicateDraft(source, options = {}) {
    const drafts = readPublishingDrafts(this.storage);
    const sourceDraft = typeof source === "string" ? drafts.find((draft) => draft.id === source) : source;
    if (!sourceDraft) throw new Error("Draft not found");
    const copy = draftCopyForDuplicate(sourceDraft, { id: freshDraftId() });
    return this.createDraft(copy, { providerId: sourceDraft.provider, ...options });
  }

  /**
   * Get all publishing drafts
   */
  getDrafts() {
    return readPublishingDrafts(this.storage);
  }

  /**
   * Get publishing history
   */
  getHistory() {
    return readPublishingHistory(this.storage);
  }

  async getConnectedAccounts() {
    if (!this.publishingProvider.getConnectedAccounts) return [];
    return await this.publishingProvider.getConnectedAccounts();
  }

  async getEngagementEntitlement() {
    if (!this.publishingProvider.getEngagementEntitlement) return null;
    return await this.publishingProvider.getEngagementEntitlement();
  }

  async disconnectAccount(accountId) {
    if (!this.publishingProvider.disconnectAccount) {
      throw new UnsupportedPublishingCapabilityError("disconnectAccount", this.publishingProvider.id);
    }
    return await this.publishingProvider.disconnectAccount(accountId);
  }

  async listAutomations() {
    if (!this.publishingProvider.listAutomations) return [];
    return await this.publishingProvider.listAutomations();
  }

  async getAutomation(id) { return this.publishingProvider.getAutomation(id); }

  async getAutomationLogs(id) { return this.publishingProvider.getAutomationLogs(id); }

  async createAutomation(input) {
    if (!this.publishingProvider.createAutomation) throw new PublishingValidationError("Automations are unavailable for this account source.");
    return await this.publishingProvider.createAutomation(input);
  }

  async updateAutomation(id, input) {
    if (!this.publishingProvider.updateAutomation) throw new PublishingValidationError("Automations are unavailable for this account source.");
    return await this.publishingProvider.updateAutomation(id, input);
  }

  async deleteAutomation(id) {
    if (!this.publishingProvider.deleteAutomation) throw new PublishingValidationError("Automations are unavailable for this account source.");
    return await this.publishingProvider.deleteAutomation(id);
  }

  async listInboxConversations() {
    if (!this.publishingProvider.listInboxConversations) return { conversations: [] };
    return await this.publishingProvider.listInboxConversations();
  }

  async getInboxMessages(conversationId, query = {}) {
    if (!this.publishingProvider.getInboxMessages) return { messages: [] };
    return await this.publishingProvider.getInboxMessages(conversationId, query);
  }

  async sendInboxMessage(conversationId, message, query = {}) {
    if (!this.publishingProvider.sendInboxMessage) return { success: false };
    return await this.publishingProvider.sendInboxMessage(conversationId, message, query);
  }

  async getAnalytics(query = {}) {
    if (!this.publishingProvider.getAnalytics) return null;
    return await this.publishingProvider.getAnalytics(query);
  }

  async connectAccount(platform, options = {}) {
    if (!this.publishingProvider.connectAccount) throw new Error("Connected accounts are unavailable");
    const input = typeof platform === "object" && platform !== null
      ? platform
      : { ...options, platform };
    return await this.publishingProvider.connectAccount({
      platform: input.platform,
      externalUserId: input.externalUserId,
      redirectTo: input.redirectTo,
      reconnectAccountId: input.reconnectAccountId,
    });
  }

  async getRemoteHistory() {
    if (!this.publishingProvider.supportsCapability("getScheduledPosts")) return [];
    const remoteJobs = await this.publishingProvider.getScheduledPosts();
    if (this.publishingProvider.id !== PUBLISHING_PROVIDER_IDS.MUAPI) return this.reconcileProviderScheduledPosts(remoteJobs);

    const drafts = readPublishingDrafts(this.storage);
    const history = readPublishingHistory(this.storage);
    return remoteJobs.map((remoteJob) => {
      const remoteIds = new Set([
        remoteJob.providerJobId,
        remoteJob.providerPostId,
        remoteJob.providerRequestId,
        remoteJob.id,
      ].filter(Boolean).map(String));
      const remoteRaw = remoteJob.raw || {};
      const remoteDraftId = remoteJob.draftId || remoteRaw.draftId || remoteRaw.draft_id;
      const draft = drafts.find((item) => item.provider === PUBLISHING_PROVIDER_IDS.MUAPI
        && (isScheduledPublishingStatus(item.status) || Boolean(item.scheduledAt))
        && ((remoteDraftId && item.id === remoteDraftId)
          || [item.providerJobId, ...Object.values(item.providerPostIds || {}), ...Object.values(item.providerRequestIds || {})]
            .some((id) => id && remoteIds.has(String(id)))));
      if (!draft || ![PUBLISHING_STATUS.PUBLISHED, PUBLISHING_STATUS.FAILED].includes(remoteJob.status)) return remoteJob;

      const historyJob = history.find((item) => item.draftId === draft.id);
      const platforms = remoteJob.platforms?.length ? remoteJob.platforms : draft.platforms;
      const providerPostIds = {
        ...(draft.providerPostIds || {}),
        ...(remoteJob.providerPostIds || {}),
        ...(remoteJob.providerPostId && platforms.length === 1 ? { [platforms[0]]: remoteJob.providerPostId } : {}),
      };
      const providerJobId = remoteJob.providerJobId || draft.providerJobId;
      const error = remoteJob.status === PUBLISHING_STATUS.FAILED
        ? remoteJob.error || "MuAPI reported that this scheduled post failed."
        : null;
      const updatedDraft = this.providerForDraft(draft).updateDraft({
        ...draft,
        status: remoteJob.status,
        providerJobId,
        providerPostIds,
        scheduledAt: draft.scheduledAt || remoteJob.scheduledAt,
        publishedAt: remoteJob.status === PUBLISHING_STATUS.PUBLISHED
          ? remoteJob.publishedAt || draft.publishedAt || new Date().toISOString()
          : draft.publishedAt,
        error,
      }, { storage: this.storage });
      savePublishingDraft(updatedDraft, this.storage);

      const reconciledJob = {
        ...historyJob,
        ...remoteJob,
        id: historyJob?.id || remoteJob.id || providerJobId || remoteJob.providerPostId || draft.id,
        draftId: draft.id,
        provider: PUBLISHING_PROVIDER_IDS.MUAPI,
        providerJobId,
        providerPostIds,
        platforms,
        status: remoteJob.status,
        scheduledAt: draft.scheduledAt || remoteJob.scheduledAt,
        publishedAt: remoteJob.status === PUBLISHING_STATUS.PUBLISHED ? updatedDraft.publishedAt : remoteJob.publishedAt,
        error,
      };
      savePublishingJob(reconciledJob, this.storage);
      return reconciledJob;
    });
  }

  /** Every provider-issued identifier a draft is known by, so a provider post can never be joined to a draft by guesswork. */
  providerIdentifiersForDraft(draft = {}) {
    return [draft.providerJobId, ...Object.values(draft.providerPostIds || {}), ...Object.values(draft.providerRequestIds || {})]
      .filter(Boolean)
      .map((value) => String(value));
  }

  /**
   * Join provider-side scheduled posts to local drafts for any provider that can list scheduled posts.
   *
   * Joining is by provider-issued identifier first, so repeated syncs (and several browsers) converge on one
   * draft per provider post instead of duplicating it. A scheduled post this browser has never seen is
   * materialized as a provider-originated draft, which keeps the real schedule visible in later sessions
   * instead of showing an empty calendar. Only drafts belonging to the active provider are matched.
   */
  reconcileProviderScheduledPosts(remoteJobs = []) {
    const providerId = this.publishingProvider.id;
    const drafts = readPublishingDrafts(this.storage);
    const byIdentifier = new Map();
    const indexDraft = (draft) => {
      if (!draft || draft.provider !== providerId) return;
      this.providerIdentifiersForDraft(draft).forEach((identifier) => {
        if (!byIdentifier.has(identifier)) byIdentifier.set(identifier, draft);
      });
    };
    drafts.forEach(indexDraft);

    return (Array.isArray(remoteJobs) ? remoteJobs : []).map((remoteJob) => {
      if (!remoteJob) return remoteJob;
      const identifiers = [remoteJob.providerJobId, remoteJob.providerPostId, remoteJob.providerRequestId, remoteJob.id]
        .filter(Boolean)
        .map((value) => String(value));
      let draft = identifiers.map((identifier) => byIdentifier.get(identifier)).find(Boolean) || null;
      if (!draft && remoteJob.draftId) {
        draft = drafts.find((item) => item.provider === providerId && item.id === String(remoteJob.draftId)) || null;
      }
      draft = draft
        ? this.mergeProviderScheduleIntoDraft(draft, remoteJob)
        : this.importProviderScheduledDraft(remoteJob);
      if (!draft) return remoteJob;
      indexDraft(draft);
      return {
        ...remoteJob,
        draftId: draft.id,
        provider: providerId,
        providerJobId: remoteJob.providerJobId || remoteJob.providerPostId || draft.providerJobId || null,
        platforms: (remoteJob.platforms || []).length ? remoteJob.platforms : draft.platforms,
        scheduledAt: draft.scheduledAt || remoteJob.scheduledAt || null,
        timezone: remoteJob.timezone || draft.timezone || "UTC",
      };
    });
  }

  /** Refresh a local draft that the provider already knows about, taking the provider's schedule as the truth. */
  mergeProviderScheduleIntoDraft(draft, remoteJob = {}) {
    const providerPostId = remoteJob.providerPostId || remoteJob.providerJobId || null;
    const platforms = (remoteJob.platforms || []).length ? remoteJob.platforms : draft.platforms;
    const scheduledAt = remoteJob.scheduledAt || draft.scheduledAt || null;
    const updatedDraft = this.providerForDraft(draft).updateDraft({
      ...draft,
      status: isScheduledPublishingStatus(remoteJob.status) ? PUBLISHING_STATUS.SCHEDULED : draft.status,
      providerJobId: remoteJob.providerJobId || remoteJob.providerPostId || draft.providerJobId,
      providerPostIds: {
        ...(draft.providerPostIds || {}),
        ...(remoteJob.providerPostIds || {}),
        ...(providerPostId && platforms.length === 1 ? { [platforms[0]]: String(providerPostId) } : {}),
      },
      scheduledAt,
      timezone: remoteJob.timezone || draft.timezone,
    }, { storage: this.storage });
    savePublishingDraft(updatedDraft, this.storage);
    return updatedDraft;
  }

  /** Materialize a provider-side scheduled post so it survives the browser session that discovered it. */
  importProviderScheduledDraft(remoteJob = {}) {
    const provider = this.publishingProvider;
    const providerPostId = remoteJob.providerPostId || remoteJob.providerJobId || remoteJob.id;
    const scheduledAt = remoteJob.scheduledAt || null;
    // A scheduled post without a provider id or a time cannot be joined, cancelled, or placed on a calendar.
    if (!providerPostId || !scheduledAt) return null;
    const draft = provider.createDraft({
      id: `${provider.id}-provider-${providerPostId}`,
      title: "",
      caption: typeof remoteJob.content === "string" ? remoteJob.content : "",
      assets: [],
      assetIds: [],
      platforms: Array.isArray(remoteJob.platforms) ? remoteJob.platforms : [],
      accountIds: {},
      scheduledAt,
      timezone: remoteJob.timezone || "UTC",
      status: PUBLISHING_STATUS.SCHEDULED,
      providerJobId: String(providerPostId),
      providerPostIds: {},
      providerRequestIds: {},
      importedFromProvider: true,
    }, { storage: this.storage });
    savePublishingDraft(draft, this.storage);
    return draft;
  }

  /**
   * Delete a draft that has no live provider schedule.
   *
   * A post the provider still holds scheduled is refused here even though a provider draft id is only
   * local bookkeeping: `ZernioPublishingProvider.deleteDraft` is a no-op, so deleting would silently leave
   * a post that still publishes. Use `deleteDraftSafely` for provider-scheduled drafts.
   */
  deleteDraft(draftId) {
    const draft = readPublishingDrafts(this.storage).find((item) => item.id === draftId);
    if (!draft) throw new Error("Draft not found");
    const ownership = this.providerScheduleFor(draft);
    if (ownership.requiresProviderCancellation) {
      throw new PublishingError("This post is scheduled in Maven Social. Cancel the schedule before deleting the draft.", {
        code: "publishing_schedule_must_be_cancelled",
        field: "providerJobId",
      });
    }
    const result = this.providerForDraft(draft).deleteDraft(draftId, {
      storage: this.storage,
      readDrafts: () => readPublishingDrafts(this.storage),
      writeDrafts: (drafts) => {
        replacePublishingDrafts(drafts, this.storage);
        return { ok: true, draftId };
      }
    });
    deletePublishingDraft(draftId, this.storage);
    return result;
  }

  /**
   * Delete a draft, cancelling a live provider schedule first.
   *
   * Nothing local is removed until the provider confirms the cancellation, so a failed cancellation keeps
   * the draft record, its provider identifiers, and its Calendar visibility intact.
   */
  async deleteDraftSafely(draftId) {
    const existing = this.draftActionInFlight.get(draftId);
    if (existing?.kind === "delete") return existing.promise;
    // A cancellation already running is exactly the safety step this delete needs, so wait for it and
    // then continue instead of returning the cancellation as if the delete had happened.
    if (existing) await existing.promise.catch(() => {});
    const promise = this.submitDeleteDraftSafely(draftId);
    this.draftActionInFlight.set(draftId, { kind: "delete", promise });
    try {
      return await promise;
    } finally {
      this.draftActionInFlight.delete(draftId);
    }
  }

  async submitDeleteDraftSafely(draftId) {
    const draft = readPublishingDrafts(this.storage).find((item) => item.id === draftId);
    if (!draft) throw new Error("Draft not found");
    const ownership = this.providerScheduleFor(draft);
    // The provider call is the only proof of cancellation, so it runs first and its failure aborts the delete.
    if (ownership.requiresProviderCancellation) await this.submitCancelScheduledDraft(draftId);
    const result = this.providerForDraft(draft).deleteDraft(draftId, {
      storage: this.storage,
      readDrafts: () => readPublishingDrafts(this.storage),
      writeDrafts: (drafts) => {
        replacePublishingDrafts(drafts, this.storage);
        return { ok: true, draftId };
      }
    });
    deletePublishingDraft(draftId, this.storage);
    return {
      ...(result && typeof result === "object" ? result : {}),
      ok: true,
      draftId,
      providerScheduleCancelled: ownership.requiresProviderCancellation,
    };
  }

  /** The provider schedule state of one stored draft, including its publishing-history job. */
  providerScheduleFor(draft = {}) {
    const historyJob = readPublishingHistory(this.storage).find((job) => job.draftId === draft.id) || null;
    return { ...publishingProviderSchedule(draft, historyJob), historyJob };
  }
}
