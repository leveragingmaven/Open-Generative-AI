import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sendCarouselToPublishing } from '../packages/studio/src/lib/motion/carousel/sendCarouselToPublishing.js';
import { PersistentPublishingCenter } from '../packages/studio/src/lib/publishing/PersistentPublishingCenter.js';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('carousel retries reconcile a committed draft after the response was lost', async (t) => {
  const records = [];
  let registered = false;
  let inserts = 0;
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    if (options.method === 'GET') return Response.json({ accountId: '1', drafts: records });
    assert.equal(options.method, 'POST');
    assert.equal(registered, true, 'slide registration completes before draft persistence');
    const [draft] = JSON.parse(options.body).drafts;
    records.push({ draft, revision: 1 });
    inserts++;
    throw new Error('response lost after commit');
  });
  const storage = { getItem: () => null, setItem() {}, removeItem() {} };
  const input = {
    jobId: 'job-1',
    brief: 'Reviewed carousel',
    register: async () => {
      registered = true;
      return { assets: [{ id: 'slide-1' }, { id: 'slide-2' }] };
    },
  };
  await assert.rejects(sendCarouselToPublishing({ ...input, publishingCenter: new PersistentPublishingCenter({ storage }) }), /response lost/);
  const result = await sendCarouselToPublishing({ ...input, publishingCenter: new PersistentPublishingCenter({ storage }) });
  assert.equal(result.draft.id, 'carousel-job-1');
  assert.deepEqual(result.draft.assetIds, ['slide-1', 'slide-2']);
  assert.equal(inserts, 1);
});

test('the publish handoff keeps slide order and refuses decks over the Instagram limit', () => {
  const source = read('src/lib/motionCarouselPublishing.js');
  assert.match(source, /\.sort\(\(a, b\) => a\.number - b\.number\)/);
  assert.match(source, /MAX_CAROUSEL_PUBLISH_SLIDES = 10/);
  assert.match(source, /slides\.length > MAX_CAROUSEL_PUBLISH_SLIDES/);
});

test('slide assets reuse a stable id so a retried handoff does not duplicate library assets', () => {
  const source = read('src/lib/motionCarouselPublishing.js');
  assert.match(source, /motion-carousel:\$\{accountId\}:\$\{jobId\}:\$\{slide\}/);
  assert.match(source, /saveOnConnection\(assetRepository\.db, asset\)/);
});
