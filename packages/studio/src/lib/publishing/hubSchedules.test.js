import test from "node:test";
import assert from "node:assert/strict";
import { PersistentPublishingCenter } from "./PersistentPublishingCenter.js";
import { GhlHubPublishingProvider } from "./GhlHubPublishingProvider.js";
import { scheduledForFromFields } from "./scheduleTime.js";
import { scheduleApprovedHubDraft, hubCalendarEntries } from "./hubSchedules.js";

const zone = "America/Chicago";
const time = scheduledForFromFields("2099-07-01", "09:00", zone);
test("Hub scheduling converts the chosen local clock and rejects nonexistent times", () => {
  assert.equal(time, "2099-07-01T14:00:00.000Z");
  assert.equal(scheduledForFromFields("2099-01-01", "09:00", zone), "2099-01-01T15:00:00.000Z");
  assert.equal(scheduledForFromFields("2026-03-08", "02:30", zone), null);
});

test("save the ID first, retry a failed schedule and reopen the same approved draft", async t => {
  let record, creates = 0, schedules = 0;
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async (url, init) => {
    assert.equal(url, "/api/publishing/drafts");
    if (init.method === "GET") return Response.json({ accountId: "qa", drafts: record ? [record] : [] });
    const [change] = JSON.parse(init.body).changes;
    assert.equal(change.revision ?? null, record?.revision ?? null);
    record = { draft: change.draft, revision: (change.revision || 0) + 1 };
    return Response.json({ results: [{ id: change.id, revision: record.revision }] });
  };
  const data = new Map();
  const storage = { getItem: k => data.get(k), setItem: (k,v) => data.set(k,v), removeItem: k => data.delete(k) };
  const assets = ["one","two"].map(id => ({ id, type: "image", url: "https://cdn.example.test/" + id + ".png" }));
  const publishingProvider = new GhlHubPublishingProvider({ fetchFn: async (url, init) => {
    const input = JSON.parse(init.body);
    assert.equal(init.credentials, "include");
    assert.equal(input.content, "QA only");
    assert.deepEqual(input.media.map(m => m.url), assets.map(a => a.url));
    assert.deepEqual(input.accountIds, ["page","ig"]);
    if (input.operation === "draft") {
      creates++;
      return Response.json({ success: true, post: { id: "qa-post", status: "draft" } });
    }
    assert.equal(record.draft.providerJobId, "qa-post");
    assert.equal(input.postId, "qa-post");
    assert.equal(input.approved, true);
    assert.equal(input.scheduledTime, time);
    if (++schedules === 1) return Response.json({ error: "QA rejection" }, { status: 422 });
    return Response.json({ success: true, post: { id: input.postId, status: "scheduled", scheduledTime: time, timezone: zone, accountIds: input.accountIds } });
  } });
  const center = new PersistentPublishingCenter({ storage, publishingProvider });
  await center.runDraftAction(() => center.createDraft({ caption: "QA only", assets, assetIds: assets.map(a => a.id),
    platforms: ["facebook","instagram"], accountIds: { facebook: "page", instagram: "ig" } }));
  const run = approved => scheduleApprovedHubDraft(center, center.getDrafts()[0], time, zone, { approved });
  await assert.rejects(run(false), /approve/);
  assert.equal(creates, 0);
  await assert.rejects(run(true), /QA rejection/);
  assert.equal(record.draft.status, "draft");
  await center.refreshDrafts();
  await run(true);
  await center.refreshDrafts();
  const [draft] = center.getDrafts();
  assert.equal(draft.status, "scheduled");
  assert.equal(draft.providerJobId, "qa-post");
  assert.equal(draft.scheduledAt, time);
  assert.equal(draft.timezone, zone);
  assert.equal(draft.caption, "QA only");
  assert.deepEqual(draft.assetIds, ["one","two"]);
  await assert.rejects(run(true), /approve/);
  assert.equal(creates, 1);
  assert.equal(schedules, 2);
});

test("sync matches existing IDs, leaves drafts untouched and surfaces failed reads", async () => {
  const local = [{ provider: "ghl_hub", id: "local", providerJobId: "qa" }];
  const post = { id: "qa", status: "scheduled", scheduledTime: time, destinations: [{ id: "page", platform: "facebook" }] };
  const rows = hubCalendarEntries(local, [post, post, { ...post, id: "other" }], zone);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].id, "local");
  assert.equal(rows[0].scheduledAt, time);
  assert.ok(rows.every(r => r.calendarOnly));
  assert.equal(local[0].scheduledAt, undefined);
  assert.throws(() => hubCalendarEntries(local, [{ ...post, scheduledTime: null }], zone));
  const provider = new GhlHubPublishingProvider({ fetchFn: async () => Response.json({ error: "Sync unavailable" }, { status: 502 }) });
  await assert.rejects(provider.getHubSchedules(), /Sync unavailable/);
});
