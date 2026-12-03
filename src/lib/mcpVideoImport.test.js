import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import { handleMcpVideoImport } from './mcpImageImport.js';
import { browserCreativeAsset } from './creativeMediaStorage.js';
import { publishingQueueMedia } from '../../packages/studio/src/lib/publishing/publishingQueueCard.js';

function box(type, ...parts) {
  const body = Buffer.concat(parts);
  const header = Buffer.alloc(8);
  header.writeUInt32BE(body.length + 8, 0);
  header.write(type, 4);
  return Buffer.concat([header, body]);
}

test('MP4 import registers an owned, previewable asset and retries reuse its ID', async t => {
  const secret = 'local-test-secret-for-hub-mp4-import';
  const prior = process.env.MAVENSYNC_CREATOR_HANDOFF_SECRET;
  process.env.MAVENSYNC_CREATOR_HANDOFF_SECRET = secret;
  t.after(() => {
    if (prior === undefined) delete process.env.MAVENSYNC_CREATOR_HANDOFF_SECRET;
    else process.env.MAVENSYNC_CREATOR_HANDOFF_SECRET = prior;
  });
  const now = Math.floor(Date.now() / 1000);
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  function request(scope = 'creative.video.import') {
    const message = [encode({ alg: 'HS256', typ: 'JWT' }), encode({
      iss: 'mavensync-hub', aud: 'mavensync-creator-os', sid: 'mavensync-hub',
      sub: 'video-test@example.test', scp: [scope], iat: now, exp: now + 45, jti: 'a'.repeat(32),
    })].join('.');
    const token = message + '.' + createHmac('sha256', secret).update(message).digest('base64url');
    return new Request('https://creator.test/api/creative-assets/mcp-video', {
      method: 'POST', headers: { Authorization: 'Bearer ' + token },
      body: JSON.stringify({ file_id: 'mp4-fixture', download_url: 'https://files.example.test/asset', mime_type: 'video/mp4' }),
    });
  }
  const movie = Buffer.concat([
    box('ftyp', Buffer.from('isom\0\0\0\0')),
    box('moov', box('trak', box('mdia', box('hdlr', Buffer.alloc(8), Buffer.from('vide'))))),
    box('mdat', Buffer.from([1, 2, 3])),
  ]);
  let uploaded = 0;
  let saved;
  let bytes = movie;
  const accountId = '1'.repeat(64);
  const options = {
    downloadHosts: ['files.example.test'],
    lookup: async () => [{ address: '8.8.8.8', family: 4 }],
    resolveAccountId: async () => accountId,
    fetchImpl: async () => new Response(bytes, { headers: { 'Content-Type': 'video/mp4' } }),
    repository: { get: async (_id, scope) => { assert.equal(scope.accountId, accountId); return saved; }, saveOnConnection: async (_db, asset) => (saved = asset) },
    storage: { putObject: async input => { assert.equal(input.contentType, 'video/mp4'); uploaded++; } },
  };
  assert.equal((await handleMcpVideoImport(request('creative.image.import'), options)).status, 401);
  const result = await handleMcpVideoImport(request(), options);
  assert.equal(result.status, 201);
  const { assetId } = await result.json();
  assert.match(assetId, /^asset_[a-f0-9]{64}$/);
  assert.equal(saved.accountId, accountId);
  const preview = publishingQueueMedia(browserCreativeAsset(saved, accountId));
  assert.equal(preview.kind, 'video');
  assert.match(preview.videoUrl, /api\/creative-assets\/media/);
  assert.deepEqual(await (await handleMcpVideoImport(request(), options)).json(), { assetId });
  assert.equal(uploaded, 1);
  bytes = movie.subarray(0, movie.length - 1);
  assert.equal((await handleMcpVideoImport(request(), options)).status, 415);
  assert.equal(uploaded, 1);
});
