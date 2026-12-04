import test from 'node:test';
import assert from 'node:assert/strict';
import { CampaignBatchService, normalizeCampaignBatch } from './campaignBatchService.js';
import { CAMPAIGN_LAYOUTS } from './campaignBatchLayouts.js';
import { creativeObjectKey } from './creativeMediaStorage.js';

const logoId = `asset_${'a'.repeat(64)}`;
const photoId = `asset_${'b'.repeat(64)}`;
const batchId = 'a'.repeat(64);
const request = { projectId: 'campaign-1', batchId, identity: { accountId: '7', identityKey: 'owner' } };

function campaignInput() {
  return {
    source: 'Approved campaign source',
    offer: { id: 'offer-1', revision: '1', link: 'https://example.test/ref', disclosure: 'Affiliate disclosure' },
    brand: { name: 'Example brand', voice: 'Plainspoken', visualDirection: 'Bold typography', font: 'sans-serif',
      logoId, foreground: '#FFFFFF', background: '#000000', accent: '#DDBB88', highlight: '#FF0099' },
    destinations: { instagram: 'ig-1', facebook: 'fb-1', pinterest: 'board-1' },
    items: Object.fromEntries(Object.entries(CAMPAIGN_LAYOUTS).map(([format, layout]) => [format, {
      title: format, caption: 'Reviewed text', hashtags: ['workspace'],
      slides: Array.from({ length: layout.pages }, () => ({ headline: 'Smart work', detail: 'Organize your work.', cta: 'Explore', photoId })),
    }])),
  };
}

test('validates the exact eight formats and requires bounded approved asset references', () => {
  const input = campaignInput();
  assert.equal(Object.keys(normalizeCampaignBatch(input).items).length, 8);
  input.items['instagram-carousel'].slides.pop();
  assert.throws(() => normalizeCampaignBatch(input), /complete copy for instagram-carousel/);
  const foreignImage = campaignInput();
  foreignImage.brand.logoId = 'https://example.test/logo.png';
  assert.throws(() => normalizeCampaignBatch(foreignImage), /Creative Library image/);
});

test('one approved copy seed expands into distinct pin, carousel, and Facebook drafts', () => {
  const { items: _items, ...input } = campaignInput();
  const batch = normalizeCampaignBatch({ ...input, seed: {
    headline: 'Better work starts here', overview: 'An overview of the offer.',
    takeaway: 'Choose what fits your workflow.', cta: 'Explore the offer', photoId,
    hashtags: ['workspace'], angles: [
      { headline: 'First angle', detail: 'First approved point.' },
      { headline: 'Second angle', detail: 'Second approved point.' },
      { headline: 'Third angle', detail: 'Third approved point.' },
    ],
  } });
  assert.equal(batch.items['instagram-carousel'].slides.length, 6);
  assert.match(batch.items['instagram-static'].firstComment, /example\.test\/ref/);
  assert.match(batch.items['facebook-post'].caption, /Third approved point/);
  assert.deepEqual(['pinterest-1', 'pinterest-2', 'pinterest-3'].map(format => batch.items[format].title),
    ['First angle', 'Second angle', 'Third angle']);
});

test('a saved approval is invalid after the Publishing revision changes', async () => {
  let revision = 1;
  let approval = null;
  const db = {
    async execute(sql, args) {
      if (sql.startsWith('SELECT input_json')) {
        assert.deepEqual(args, ['7', batchId, 'campaign-1']);
        return [[{ input_json: campaignInput() }]];
      }
      if (sql.startsWith('SELECT draft_json')) return [args.at(-1) === revision ? [{ draft_json: {
        caption: 'Example\n\nAffiliate disclosure', link: 'https://example.test/ref',
        platforms: ['facebook'], accountIds: { facebook: 'fb-1' }, assetIds: [photoId],
        assets: [{ id: photoId, url: `/api/creative-assets/media?assetId=${photoId}` }],
      } }] : []];
      if (sql.startsWith('UPDATE')) {
        if (args.at(-1) !== revision) return [{ affectedRows: 0 }];
        approval = revision;
        return [{ affectedRows: 1 }];
      }
      return [Object.keys(CAMPAIGN_LAYOUTS).map(format => ({
        format, state: 'ready', revision, approved_revision: approval, draft_json: { caption: 'Example' },
      }))];
    },
  };
  const projects = { verifyOwnedProject: async ({ identity }) => {
    if (identity.identityKey !== 'owner') throw new Error('project_not_found');
    return { name: 'Campaign' };
  } };
  const assets = { get: async id => ({
    id, creatorIdentityKey: 'owner', storageReference: `storage://${creativeObjectKey('7', id)}`,
  }) };
  const service = new CampaignBatchService({ db, projects, assets });
  const approvalArgs = { ...request, format: 'facebook-post', revision: 1 };
  assert.equal((await service.approve(approvalArgs)).items.at(-1).approved, true);
  revision++;
  assert.equal((await service.status(request)).items.at(-1).approved, false);
  await assert.rejects(service.approve(approvalArgs), /changed/);
  await assert.rejects(service.status({ ...request, identity: { accountId: '7', identityKey: 'other' } }), /project_not_found/);
});

test('rendering a six-slide carousel twice creates only one ordered Publishing draft', async () => {
  let state = 'pending';
  let failBeforeDraft = true;
  const drafts = [];
  const assets = new Map();
  const connection = {
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    release() {},
    async execute(sql, args) {
      if (sql.startsWith('INSERT INTO publishing_drafts')) drafts.push(JSON.parse(args[2]));
      else state = 'ready';
      return [{ affectedRows: 1 }];
    },
  };
  const db = {
    getConnection: async () => connection,
    async execute(sql) {
      if (sql.startsWith('SELECT render_json')) return [[{ render_json: null, replace_revision: null }]];
      assert.match(sql, /state = 'failed'/);
      state = 'failed';
      return [{ affectedRows: 1 }];
    },
  };
  const service = new CampaignBatchService({ db, projects: {}, assets: {}, storage: {},
    renderSlide: async () => Buffer.from('rendered') });
  const source = campaignInput();
  delete source.destinations;
  service.load = async () => ({ input: normalizeCampaignBatch(source), project: { name: 'Campaign' } });
  service.status = async () => ({ state, drafts });
  service.claim = async () => ['pending', 'failed'].includes(state);
  service.image = async () => Buffer.from('owned image');
  service.saveAsset = async ({ index }) => {
    if (index === 3 && failBeforeDraft) {
      failBeforeDraft = false;
      throw new Error('storage unavailable');
    }
    const id = `slide-${index + 1}`;
    if (!assets.has(id)) assets.set(id, { id, type: 'image' });
    return assets.get(id);
  };
  const args = { ...request, format: 'instagram-carousel' };
  assert.equal((await service.render(args)).state, 'failed');
  assert.equal(drafts.length, 0);
  assert.equal((await service.render(args)).state, 'ready');
  await service.render(args);
  assert.equal(drafts.length, 1);
  assert.deepEqual(drafts[0].accountIds, {});
  assert.deepEqual(drafts[0].assetIds, ['slide-1', 'slide-2', 'slide-3', 'slide-4', 'slide-5', 'slide-6']);
  assert.equal(assets.size, 6);
});

test('an initial artwork overflow can be edited before a Publishing draft exists', async () => {
  const input = campaignInput();
  const edited = { ...input.items['instagram-static'], title: 'Shortened headline' };
  const db = { async execute(sql, args) {
    assert.match(sql, /LEFT JOIN publishing_drafts/);
    assert.match(sql, /d\.revision IS NULL/);
    assert.equal(JSON.parse(args[1]).title, 'Shortened headline');
    assert.equal(args[2], null);
    return [{ affectedRows: 1 }];
  } };
  const service = new CampaignBatchService({ db, projects: {}, assets: {} });
  service.load = async () => ({ input });
  service.ownedImage = async (_identity, id) => assert.equal(id, photoId);
  service.render = async ({ format }) => ({ format, state: 'ready' });
  const result = await service.regenerate({ ...request, format: 'instagram-static', revision: null, item: edited });
  assert.deepEqual(result, { format: 'instagram-static', state: 'ready' });
});
