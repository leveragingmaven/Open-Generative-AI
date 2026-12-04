import { createHash, randomUUID } from 'node:crypto';
import { getCreatorDatabasePool } from './creatorAccountStore.js';
import { CreatorProjectService } from './creatorProjectService.js';
import { MySqlCreativeAssetRepository } from './creativeAssetRepository.js';
import { browserCreativeAsset, creativeObjectKey, ownedCreativeObjectKey, signedCreativeAsset } from './creativeMediaStorage.js';
import { getR2MediaStorage } from './r2MediaStorage.js';
import { CAMPAIGN_LAYOUTS, renderCampaignReel, renderCampaignSlide } from './campaignBatchLayouts.js';
import { normalizePublishingDraft, PUBLISHING_PROVIDER_IDS } from '../../packages/studio/src/lib/publishing/publishingTypes.js';

const hash = value => createHash('sha256').update(value).digest('hex');
const formats = Object.keys(CAMPAIGN_LAYOUTS);
const assetPattern = /^asset_[a-f0-9]{64}$/;
const maxAssetBytes = 12 * 1024 * 1024;
const fromJson = value => typeof value === 'string' ? JSON.parse(value) : value;
const draftId = (batchId, format) => `campaign-${batchId}-${format}`;

export class CampaignBatchError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

function text(value, max, optional = false) {
  if (optional && (value === undefined || value === '')) return '';
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)) {
    throw new CampaignBatchError('Campaign fields are missing, too long, or invalid.');
  }
  return value.trim();
}

function imageId(value) {
  if (typeof value !== 'string' || !assetPattern.test(value)) throw new CampaignBatchError('Select a stored Creative Library image.');
  return value;
}

function repurposeApprovedCopy(seed, link, disclosure) {
  if (!seed || !Array.isArray(seed.angles) || seed.angles.length !== 3 || !Array.isArray(seed.hashtags)) {
    throw new CampaignBatchError('Provide three approved angles and a hashtag list, or supply individual deliverables.');
  }
  const headline = text(seed.headline, 72);
  const overview = text(seed.overview, 115);
  const takeaway = text(seed.takeaway, 115);
  const cta = text(seed.cta, 27);
  const photoId = imageId(seed.photoId);
  const angles = seed.angles.map(angle => ({
    headline: text(angle?.headline, 64), detail: text(angle?.detail, 110), photoId: angle?.photoId ? imageId(angle.photoId) : photoId,
  }));
  const slide = (title, detail, image = photoId) => ({ headline: title, detail, cta, photoId: image });
  const cover = slide(headline, overview);
  const end = slide(cta, takeaway);
  const angleSlides = angles.map(angle => slide(angle.headline, angle.detail, angle.photoId));
  const firstComment = disclosure.length + link.length < 500 ? `${disclosure}\n${link}` : `${disclosure}\n${cta}`;
  const item = (title, caption, slides, comment = '') => ({ title, caption, slides, hashtags: seed.hashtags, firstComment: comment });
  return {
    'instagram-static': item(headline, `${overview}\n\n${angles[0].detail}\n\n${cta}`, [cover], firstComment),
    'instagram-carousel': item(headline, `${overview}\n\n${angles.map(angle => angle.headline).join(' · ')}\n\n${cta}`,
      [cover, ...angleSlides, slide('What to take away', takeaway), end], firstComment),
    'instagram-reel': item(headline, `${angles[1].detail}\n\n${cta}`, [angleSlides[1]], firstComment),
    'instagram-story': item(headline, `${takeaway}\n\n${cta}`, [end]),
    'pinterest-1': item(angles[0].headline, `${angles[0].detail} ${cta}`, [angleSlides[0]]),
    'pinterest-2': item(angles[1].headline, `${angles[1].detail} ${cta}`, [angleSlides[1]]),
    'pinterest-3': item(angles[2].headline, `${angles[2].detail} ${cta}`, [angleSlides[2]]),
    'facebook-post': item(headline, `${overview}\n\n${angles.map(angle => `• ${angle.detail}`).join('\n')}\n\n${takeaway}\n\n${cta}`, [cover], firstComment),
  };
}

export function normalizeCampaignBatch(input) {
  if (!input || typeof input !== 'object' || !input.offer || !input.brand || (!input.items && !input.seed)) {
    throw new CampaignBatchError('Provide the source, offer, brand, and deliverable copy.');
  }
  const link = text(input.offer.link, 2048);
  let url;
  try { url = new URL(link); } catch { throw new CampaignBatchError('Provide a valid affiliate URL.'); }
  if (url.protocol !== 'https:' || url.username || url.password) throw new CampaignBatchError('Provide a valid HTTPS affiliate URL.');
  const disclosure = text(input.offer.disclosure, 300);
  const copy = input.items || repurposeApprovedCopy(input.seed, link, disclosure);
  const brand = { name: text(input.brand.name, 120), font: text(input.brand.font, 50), logoId: imageId(input.brand.logoId),
    voice: text(input.brand.voice, 1000), visualDirection: text(input.brand.visualDirection, 1000),
    logoPosition: input.brand.logoPosition === 'right' ? 'right' : 'left' };
  for (const field of ['foreground', 'background', 'accent', 'highlight']) {
    if (!/^#[0-9a-f]{6}$/i.test(input.brand[field])) throw new CampaignBatchError('Provide six-digit brand colors.');
    brand[field] = input.brand[field];
  }
  const destinations = Object.fromEntries(['instagram', 'facebook', 'pinterest'].map(platform => [platform, text(input.destinations?.[platform], 191, true)]));
  const items = Object.fromEntries(formats.map(format => {
    const item = copy[format];
    if (!item || !Array.isArray(item.slides) || item.slides.length !== CAMPAIGN_LAYOUTS[format].pages
      || !Array.isArray(item.hashtags) || item.hashtags.length > 15) throw new CampaignBatchError(`Provide complete copy for ${format}.`);
    return [format, {
      title: text(item.title, 100),
      caption: text(item.caption, 900),
      firstComment: text(item.firstComment, 500, true),
      hashtags: item.hashtags.map(tag => text(tag, 50)),
      slides: item.slides.map(slide => ({ headline: text(slide?.headline, 110), detail: text(slide?.detail, 180),
        cta: text(slide?.cta, 35), photoId: imageId(slide?.photoId),
        crop: ['attention', 'centre', 'north', 'south', 'east', 'west'].includes(slide?.crop) ? slide.crop : 'attention' })),
    }];
  }));
  const images = new Set([brand.logoId, ...Object.values(items).flatMap(item => item.slides.map(slide => slide.photoId))]);
  if (images.size > 8) throw new CampaignBatchError('Choose up to eight approved images, including the logo.');
  return {
    source: text(input.source, 8000), brand, destinations, items,
    offer: { id: text(input.offer.id, 191), revision: text(input.offer.revision, 100), link, disclosure },
  };
}

export class CampaignBatchService {
  constructor({ db = getCreatorDatabasePool(), projects, assets, storage, renderSlide = renderCampaignSlide, renderReel = renderCampaignReel } = {}) {
    this.db = db;
    this.projects = projects || new CreatorProjectService();
    this.assets = assets || new MySqlCreativeAssetRepository({ db });
    this.storage = storage;
    this.renderSlide = renderSlide;
    this.renderReel = renderReel;
  }

  async start({ identity, projectId, input }) {
    await this.projects.verifyOwnedProject({ identity, projectId });
    const normalized = normalizeCampaignBatch(input);
    const ids = new Set([normalized.brand.logoId, ...Object.values(normalized.items).flatMap(item => item.slides.map(slide => slide.photoId))]);
    for (const id of ids) await this.ownedImage(identity, id);
    const data = JSON.stringify(normalized);
    const batchId = hash(JSON.stringify([projectId, normalized]));
    const args = [identity.accountId, batchId];
    const connection = await this.db.getConnection();
    try {
      await connection.beginTransaction();
      await connection.execute('INSERT INTO campaign_batches (account_id, batch_id, project_id, input_json) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE batch_id = batch_id',
        [...args, projectId, data]);
      for (const format of formats) {
        await connection.execute('INSERT INTO campaign_batch_items (account_id, batch_id, format) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE format = format', [...args, format]);
      }
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
    return this.status({ identity, projectId, batchId });
  }

  async load(identity, projectId, batchId) {
    const project = await this.projects.verifyOwnedProject({ identity, projectId });
    if (!/^[a-f0-9]{64}$/.test(batchId)) throw new CampaignBatchError('Batch not found.', 404);
    const [rows] = await this.db.execute('SELECT input_json FROM campaign_batches WHERE account_id = ? AND batch_id = ? AND project_id = ?',
      [identity.accountId, batchId, projectId]);
    if (!rows.length) throw new CampaignBatchError('Batch not found.', 404);
    return { project, input: fromJson(rows[0].input_json) };
  }

  async status({ identity, projectId, batchId }) {
    const { input } = await this.load(identity, projectId, batchId);
    const [rows] = await this.db.execute(
      `SELECT i.format, i.state, i.error_code, i.approved_revision, i.render_json, d.draft_json, d.revision
       FROM campaign_batch_items i
       LEFT JOIN publishing_drafts d ON d.account_id = i.account_id AND d.draft_id = CONCAT('campaign-', i.batch_id, '-', i.format)
       WHERE i.account_id = ? AND i.batch_id = ?`, [identity.accountId, batchId]);
    const items = formats.map(format => {
      const item = rows.find(row => row.format === format);
      return { format, state: item.state, error: item.error_code,
        draft: fromJson(item.draft_json), revision: item.revision, artwork: fromJson(item.render_json) || input.items[format],
        approved: item.state === 'ready' && item.revision !== null && item.revision === item.approved_revision };
    });
    return { projectId, batchId, items };
  }

  async approve({ identity, projectId, batchId, format, revision }) {
    if (!formats.includes(format) || !Number.isSafeInteger(revision) || revision < 1) throw new CampaignBatchError('Choose a deliverable revision.');
    const { input } = await this.load(identity, projectId, batchId);
    const [[record]] = await this.db.execute(
      'SELECT draft_json FROM publishing_drafts WHERE account_id = ? AND draft_id = ? AND revision = ?',
      [identity.accountId, draftId(batchId, format), revision]);
    if (!record?.draft_json) throw new CampaignBatchError('The draft changed. Review the latest revision.', 409);
    const draft = fromJson(record.draft_json);
    const layout = CAMPAIGN_LAYOUTS[format];
    if (draft.link !== input.offer.link || !draft.caption?.includes(input.offer.disclosure)) {
      throw new CampaignBatchError('Restore the selected offer link and disclosure before approval.', 409);
    }
    if (!Array.isArray(draft.platforms) || draft.platforms.length !== 1 || draft.platforms[0] !== layout.platform
      || !Array.isArray(draft.assetIds) || draft.assetIds.length !== layout.pages || !Array.isArray(draft.assets)
      || draft.assets.length !== layout.pages || draft.assets.some((asset, index) => (asset?.assetId || asset?.id) !== draft.assetIds[index])) {
      throw new CampaignBatchError('Check the platform and attached media before approval.', 409);
    }
    for (const [index, id] of draft.assetIds.entries()) {
      const asset = await this.assets.get(id, { accountId: identity.accountId });
      if (!ownedCreativeObjectKey(asset, identity.accountId) || asset.creatorIdentityKey !== identity.identityKey
        || draft.assets[index].url !== `/api/creative-assets/media?assetId=${encodeURIComponent(id)}`) {
        throw new CampaignBatchError('A deliverable asset is unavailable.', 404);
      }
    }
    const [result] = await this.db.execute(
      `UPDATE campaign_batch_items i JOIN publishing_drafts d
       ON d.account_id = i.account_id AND d.draft_id = ?
       SET i.approved_revision = d.revision
       WHERE i.account_id = ? AND i.batch_id = ? AND i.format = ?
       AND i.state = 'ready' AND d.revision = ? AND d.draft_json IS NOT NULL`,
      [draftId(batchId, format), identity.accountId, batchId, format, revision]);
    if (result.affectedRows !== 1) throw new CampaignBatchError('The draft changed. Review the latest revision.', 409);
    return this.status({ identity, projectId, batchId });
  }

  async media({ identity, projectId, batchId, format }) {
    const batch = await this.status({ identity, projectId, batchId });
    const item = batch.items.find(entry => entry.format === format);
    if (!item?.approved || !item.draft) throw new CampaignBatchError('Approve the current deliverable revision before exporting media.', 409);
    if (!Array.isArray(item.draft.assetIds) || item.draft.assetIds.length !== CAMPAIGN_LAYOUTS[format].pages) {
      throw new CampaignBatchError('The approved deliverable has an unexpected number of assets.', 409);
    }
    const assets = [];
    for (const id of item.draft.assetIds) {
      const asset = await this.assets.get(id, { accountId: identity.accountId });
      if (!ownedCreativeObjectKey(asset, identity.accountId) || asset.creatorIdentityKey !== identity.identityKey) {
        throw new CampaignBatchError('A deliverable asset is unavailable.', 404);
      }
      const signed = await signedCreativeAsset(asset, identity.accountId, { storage: this.storage, expiresIn: 300 });
      assets.push({ id, url: signed.url, filename: asset.filename, mimeType: asset.metadata?.mimeType });
    }
    const pinterestBoard = item.draft.accountIds?.pinterest;
    const pinMaven = format.startsWith('pinterest-') && pinterestBoard ? {
      boardId: pinterestBoard,
      title: item.draft.title,
      description: item.draft.caption,
      tags: item.draft.hashtags,
      destinationUrl: item.draft.link,
      aspectRatio: '2:3',
    } : null;
    return { batchId, format, revision: item.revision, expiresIn: 300, assets, pinMaven };
  }

  async regenerate({ identity, projectId, batchId, format, revision, item }) {
    const { input } = await this.load(identity, projectId, batchId);
    if (!formats.includes(format) || (revision !== null && (!Number.isSafeInteger(revision) || revision < 1))) {
      throw new CampaignBatchError('Choose a deliverable revision.');
    }
    const updatedInput = normalizeCampaignBatch({ ...input, items: { ...input.items, [format]: item } }).items[format];
    for (const slide of updatedInput.slides) await this.ownedImage(identity, slide.photoId);
    const [updated] = await this.db.execute(
      `UPDATE campaign_batch_items i LEFT JOIN publishing_drafts d
       ON d.account_id = i.account_id AND d.draft_id = ?
       SET i.state = 'pending', i.render_json = ?, i.replace_revision = ?, i.approved_revision = NULL
       WHERE i.account_id = ? AND i.batch_id = ? AND i.format = ?
       AND ((i.state = 'failed' AND d.revision IS NULL AND ? IS NULL)
        OR (i.state IN ('ready', 'failed') AND d.revision = ? AND d.draft_json IS NOT NULL
         AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(d.draft_json, '$.providerJobId')), 'null') = 'null'))`,
      [draftId(batchId, format), JSON.stringify(updatedInput), revision, identity.accountId, batchId, format, revision, revision]);
    if (updated.affectedRows !== 1) throw new CampaignBatchError('The draft changed or was already handed off.', 409);
    return this.render({ identity, projectId, batchId, format });
  }

  async ownedImage(identity, id) {
    const asset = await this.assets.get(id, { accountId: identity.accountId });
    const key = ownedCreativeObjectKey(asset, identity.accountId);
    if (!key || asset.creatorIdentityKey !== identity.identityKey || (asset.type !== 'image' && asset.metadata?.modality !== 'image')) {
      throw new CampaignBatchError('An approved Creative Library image is unavailable.', 404);
    }
    return key;
  }

  async image(identity, id) {
    const key = await this.ownedImage(identity, id);
    const object = await this.storage.getObject(key, {});
    if (!object?.Body || !object.ContentLength || object.ContentLength > maxAssetBytes) throw new Error('Campaign image unavailable.');
    const bytes = Buffer.from(await object.Body.transformToByteArray());
    if (bytes.length > maxAssetBytes) throw new Error('Campaign image too large.');
    return bytes;
  }

  async saveAsset({ identity, projectId, batchId, format, index, bytes, video }) {
    const sha256 = hash(bytes);
    const id = `asset_${hash(JSON.stringify([identity.accountId, batchId, format, index, sha256]))}`;
    const key = creativeObjectKey(identity.accountId, id);
    const type = video ? 'video' : 'image';
    const mimeType = video ? 'video/mp4' : 'image/png';
    const filename = `${format}-${index + 1}.${video ? 'mp4' : 'png'}`;
    if (!(await this.storage.getMetadata(key))) await this.storage.putObject({ key, body: bytes, contentType: mimeType, sizeBytes: bytes.length, metadata: { sha256 } });
    const saved = await this.assets.saveOnConnection(this.db, {
      id, accountId: identity.accountId, creatorIdentityKey: identity.identityKey, campaignId: projectId, jobId: batchId,
      attemptId: id, requestId: id, authorizationId: id, agentId: 'campaign-batch', conversationId: batchId,
      filename, title: filename, type, provider: 'campaign-batch', storageReference: `storage://${key}`,
      metadata: { assetType: 'generated', modality: type, mimeType, filename, sha256 },
    });
    const asset = browserCreativeAsset(saved, identity.accountId);
    return { id, url: asset.url, filename, type, mimeType, sha256 };
  }

  async claim(identity, batchId, format, lease) {
    const connection = await this.db.getConnection();
    try {
      await connection.beginTransaction();
      await connection.execute('SELECT account_id FROM creator_accounts WHERE account_id = ? FOR UPDATE', [identity.accountId]);
      const [[{ active }]] = await connection.execute(
        "SELECT COUNT(*) AS active FROM campaign_batch_items WHERE account_id = ? AND state = 'rendering' AND leased_at >= NOW(3) - INTERVAL 2 MINUTE",
        [identity.accountId]);
      if (Number(active) >= 2) throw new CampaignBatchError('Two deliverables are already rendering. Check their progress before retrying.', 429);
      const [result] = await connection.execute(
        `UPDATE campaign_batch_items SET state = 'rendering', lease_id = ?, leased_at = NOW(3), error_code = NULL
         WHERE account_id = ? AND batch_id = ? AND format = ?
         AND (state IN ('pending', 'failed') OR (state = 'rendering' AND leased_at < NOW(3) - INTERVAL 2 MINUTE))`,
        [lease, identity.accountId, batchId, format]);
      await connection.commit();
      return result.affectedRows === 1;
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }

  async render({ identity, projectId, batchId, format }) {
    const { project, input } = await this.load(identity, projectId, batchId);
    if (!formats.includes(format)) throw new CampaignBatchError('Unknown deliverable.');
    const args = [identity.accountId, batchId, format];
    const lease = randomUUID();
    if (!(await this.claim(identity, batchId, format, lease))) return this.status({ identity, projectId, batchId });
    try {
      this.storage ||= getR2MediaStorage();
      const [[claimed]] = await this.db.execute(
        'SELECT render_json, replace_revision FROM campaign_batch_items WHERE account_id = ? AND batch_id = ? AND format = ? AND lease_id = ?',
        [...args, lease]);
      if (!claimed) return this.status({ identity, projectId, batchId });
      const item = fromJson(claimed.render_json) || input.items[format];
      const layout = CAMPAIGN_LAYOUTS[format];
      const logo = await this.image(identity, input.brand.logoId);
      const assets = [];
      for (const [index, slide] of item.slides.entries()) {
        const photo = await this.image(identity, slide.photoId);
        const still = await this.renderSlide({ format, brand: input.brand, slide, photo, logo });
        const bytes = layout.motion ? await this.renderReel(still) : still;
        assets.push(await this.saveAsset({ identity, projectId, batchId, format, index, bytes, video: Boolean(layout.motion) }));
      }
      const draft = normalizePublishingDraft({
        id: draftId(batchId, format), campaignId: projectId, campaignName: project.name, contentPlanId: batchId,
        title: item.title, caption: `${item.caption}\n\n${input.offer.disclosure}`,
        link: input.offer.link, firstComment: item.firstComment, hashtags: item.hashtags,
        assets, platforms: [layout.platform], accountIds: input.destinations[layout.platform]
          ? { [layout.platform]: input.destinations[layout.platform] } : {},
        provider: PUBLISHING_PROVIDER_IDS.GHL_HUB,
      });
      const connection = await this.db.getConnection();
      try {
        await connection.beginTransaction();
        const [updated] = await connection.execute(
          "UPDATE campaign_batch_items SET state = 'ready', lease_id = NULL WHERE account_id = ? AND batch_id = ? AND format = ? AND lease_id = ?",
          [...args, lease]);
        if (updated.affectedRows === 1) {
          if (claimed.replace_revision) {
            const [replaced] = await connection.execute(
              'UPDATE publishing_drafts SET draft_json = ?, revision = revision + 1 WHERE account_id = ? AND draft_id = ? AND revision = ? AND draft_json IS NOT NULL',
              [JSON.stringify(draft), identity.accountId, draft.id, claimed.replace_revision]);
            if (replaced.affectedRows !== 1) throw new Error('Draft changed while rendering.');
          } else {
            await connection.execute('INSERT INTO publishing_drafts (account_id, draft_id, draft_json) VALUES (?, ?, ?)',
              [identity.accountId, draft.id, JSON.stringify(draft)]);
          }
        }
        await connection.commit();
      } catch (error) {
        await connection.rollback();
        throw error;
      } finally {
        connection.release();
      }
    } catch (error) {
      const code = error?.code === 'artwork_text_overflow' ? error.code : 'render_failed';
      await this.db.execute(
        "UPDATE campaign_batch_items SET state = 'failed', error_code = ?, lease_id = NULL WHERE account_id = ? AND batch_id = ? AND format = ? AND lease_id = ?",
        [code, ...args, lease]);
    }
    return this.status({ identity, projectId, batchId });
  }
}
