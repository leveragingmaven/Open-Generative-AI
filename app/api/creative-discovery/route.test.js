import assert from 'node:assert/strict';
import test from 'node:test';
import { handleCreativeDiscovery } from './route.js';

const request = query => new Request(`https://creator.test/api/creative-discovery?${query}`);
const auth = {
  authenticate: async (_request, options) => {
    assert.equal(options.requiredScope, 'creative.read');
    return { identity: { accountId: 'owner' } };
  },
  rateLimit: async () => null,
};

test('Creator discovery lists native image-to-video models and includes their input schemas on inspection', async () => {
  const list = await handleCreativeDiscovery(request('kind=image_to_video&search=motion-controls'), auth);
  assert.equal(list.status, 200);
  const { items } = await list.json();
  assert.equal(items[0].id, 'motion-controls');
  const detail = await handleCreativeDiscovery(request('kind=image_to_video&id=motion-controls'), auth);
  const { item } = await detail.json();
  assert(item.inputs.duration.enum.includes(5));
  assert(item.referenceFields.image);
  assert.equal(item.accountEstimate, null);
});

test('Creator asset discovery uses only the authenticated owner and omits storage and provider references', async () => {
  const repository = {
    list: async scope => {
      assert.deepEqual(scope, { accountId: 'owner' });
      return [{ id: 'image-1', title: 'DA HQ fixture', storageReference: 'private-key', providerOutputReference: 'private-provider-url' }];
    },
    get: async (id, scope) => {
      assert.equal(id, 'foreign-image');
      assert.deepEqual(scope, { accountId: 'owner' });
      return null;
    },
  };
  const list = await handleCreativeDiscovery(request('kind=assets&search=DA+HQ&accountId=foreign'), { ...auth, repository });
  const data = await list.json();
  assert.equal(data.items[0].assetId, 'image-1');
  assert.doesNotMatch(JSON.stringify(data), /private/);
  const foreign = await handleCreativeDiscovery(request('kind=assets&id=foreign-image'), { ...auth, repository });
  assert.equal(foreign.status, 404);
});
