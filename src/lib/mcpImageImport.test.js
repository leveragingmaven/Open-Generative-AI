import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import { handleMcpImageImport } from './mcpImageImport.js';
import { browserCreativeAsset } from './creativeMediaStorage.js';
import { PublishingCenterMVP } from '../../packages/studio/src/lib/publishing/PublishingCenterMVP.js';
import { MuApiPublishingProvider } from '../../packages/studio/src/lib/publishing/MuApiPublishingProvider.js';

test('ChatGPT East US 3 PNG imports into an unscheduled draft with strict host checks', async t => {
  const east = 'oaisdmntpreastus3.blob.core.windows.net';
  const secret = 'local-test-secret-for-hub-png-import';
  const prior = process.env.MAVENSYNC_CREATOR_HANDOFF_SECRET;
  process.env.MAVENSYNC_CREATOR_HANDOFF_SECRET = secret;
  t.after(() => {
    if (prior === undefined) delete process.env.MAVENSYNC_CREATOR_HANDOFF_SECRET;
    else process.env.MAVENSYNC_CREATOR_HANDOFF_SECRET = prior;
  });
  const now = Math.floor(Date.now() / 1000);
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  function request(host = east) {
    const message = [encode({ alg: 'HS256', typ: 'JWT' }), encode({
      iss: 'mavensync-hub', aud: 'mavensync-creator-os', sid: 'mavensync-hub',
      sub: 'video-test@example.test', scp: ['creative.image.import'], iat: now, exp: now + 45, jti: 'a'.repeat(32),
    })].join('.');
    const token = message + '.' + createHmac('sha256', secret).update(message).digest('base64url');
    return new Request('https://creator.test/api/creative-assets/mcp-image', {
      method: 'POST', headers: { Authorization: 'Bearer ' + token },
      body: JSON.stringify({ file_id: 'png-fixture', download_url: 'https://' + host + '/asset', mime_type: 'image/png' }),
    });
  }
  const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  const accountId = '1'.repeat(64);
  let saved;
  let downloads = 0;
  const options = {
    lookup: async () => [{ address: '8.8.8.8', family: 4 }],
    resolveAccountId: async () => accountId,
    fetchImpl: async (_, init) => {
      downloads++;
      assert.equal(init.redirect, 'error');
      return new Response(bytes, { headers: { 'Content-Type': 'image/png' } });
    },
    repository: { get: async () => saved, saveOnConnection: async (_, asset) => (saved = asset) },
    storage: { putObject: async input => assert.equal(input.contentType, 'image/png') },
  };
  for (const host of ['other.blob.core.windows.net', east + '.example.org']) {
    assert.equal((await handleMcpImageImport(request(host), options)).status, 400);
  }
  assert.equal((await handleMcpImageImport(request(), { ...options, downloadHosts: [] })).status, 400);
  const lookup = async () => [{ address: '127.0.0.1', family: 4 }];
  assert.equal((await handleMcpImageImport(request(), { ...options, lookup })).status, 422);
  assert.equal(downloads, 0);
  const result = await handleMcpImageImport(request(), options);
  assert.equal(result.status, 201);
  const { assetId } = await result.json();
  assert.match(assetId, /^asset_[a-f0-9]{64}$/);
  assert.equal(saved.id, assetId);
  const values = new Map();
  const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)) };
  const center = new PublishingCenterMVP({ storage, publishingProvider: new MuApiPublishingProvider() });
  center.importCommittedDraft({ proposalId: 'png-test', title: 'PNG', content: 'Test',
    assets: [browserCreativeAsset(saved, accountId)], assetIds: [assetId] });
  const [draft] = center.getDrafts();
  assert.deepEqual(draft.assetIds, [assetId]);
  assert.equal(draft.assets[0].id, assetId);
  assert.equal(draft.status, 'draft');
  assert.ok(!draft.scheduledAt);
});
