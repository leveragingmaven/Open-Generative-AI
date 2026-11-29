import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareOwnedImageVideo } from './route.js';

test('prepares five seconds with an owned DA HQ fixture and rejects foreign or video inputs', async () => {
  const identity = { accountId: 'workspace-a', identityKey: 'creator-a' };
  let asset = { id: 'image-1', accountId: identity.accountId, creatorIdentityKey: identity.identityKey, type: 'image' };
  const options = {
    authenticate: async (_request, scope) => {
      assert.equal(scope.requiredScope, 'creative.read');
      return { identity };
    },
    rateLimit: async () => null,
    repository: { get: async (id, owner) => {
      assert.equal(id, 'image-1');
      assert.deepEqual(owner, { accountId: identity.accountId });
      return asset;
    } },
  };
  const prepare = (overrides = {}) => prepareOwnedImageVideo(new Request('https://creator.test/api/creative-discovery/prepare-video', {
    method: 'POST',
    body: JSON.stringify({ assetId: 'image-1', prompt: 'Animate the DA HQ reference with a slow zoom.', duration: 5, ...overrides }),
  }), options);
  const response = await prepare();
  assert.equal(response.status, 200, await response.clone().text());
  const plan = await response.json();
  assert.equal(plan.assetId, 'image-1');
  assert.equal(plan.settings.duration, 5);
  assert(plan.modelId);
  assert.equal(plan.accountEstimate, null);
  assert.equal(plan.browserApprovalRequired, true);
  assert.equal(plan.paidExecutionEnabled, false);
  assert.equal(plan.durableJobCreated, false);
  assert.equal((await prepare({ aspectRatio: '99:99' })).status, 422);
  asset = { ...asset, accountId: 'foreign' };
  assert.equal((await prepare()).status, 404);
  asset = { ...asset, accountId: identity.accountId, type: 'video' };
  assert.equal((await prepare()).status, 422);
});
