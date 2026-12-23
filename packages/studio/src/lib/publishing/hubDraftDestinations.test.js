import test from "node:test";
import assert from "node:assert/strict";
import { hubChoices, hubSelection, canChooseHub } from "./hubDraftDestinations.js";
import { GhlHubPublishingProvider, normalizeGhlHubAccounts } from "./GhlHubPublishingProvider.js";
import { PersistentPublishingCenter } from "./PersistentPublishingCenter.js";
import { MuApiPublishingProvider } from "./MuApiPublishingProvider.js";

const accounts = normalizeGhlHubAccounts([
  { platform: "facebook", id: "one", name: "Page One" },
  { platform: "facebook", id: "two", name: "Page Two" },
  { platform: "facebook", id: "off", connected: false },
  { platform: "instagram", id: "ig", name: "Studio" },
]);

test("only eligible accounts can be selected, without mixing provider destinations", () => {
  const draft = { status: "draft", provider: "muapi", platforms: [] };
  assert.deepEqual(hubChoices([...accounts, { ...accounts[0], provider: "muapi" }], "facebook").map(a => a.id), ["one", "two"]);
  for (const id of ["off", "ig", "unknown"]) assert.throws(() => hubSelection(draft, accounts, "facebook", id));
  for (const locked of [{ providerJobId: "job" }, { scheduledAt: "future" }, { publishedAt: "past" },
    { platforms: ["instagram"] }, { accountIds: { facebook: "other" } }, { provider: "zernio" }]) {
    assert.equal(canChooseHub({ ...draft, ...locked }), false);
  }
});

for (const source of ["manual", "mcp"]) test(source + " draft retains selected Page and account after save and refresh", async t => {
  const records = new Map();
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async (url, init) => {
    assert.equal(url, "/api/publishing/drafts");
    if (init.method === "GET") return Response.json({ accountId: "test", drafts: [...records.values()] });
    const input = JSON.parse(init.body);
    const changes = input.changes || input.drafts.map(draft => ({ id: draft.id, draft }));
    const results = changes.map(({ id, draft, revision }) => {
      assert.equal(revision ?? null, records.get(id)?.revision ?? null);
      records.set(id, { draft, revision: (revision || 0) + 1 });
      return { id, revision: records.get(id).revision };
    });
    return Response.json({ results });
  };
  const center = new PersistentPublishingCenter({ publishingProvider: new MuApiPublishingProvider() });
  const publishingProvider = new GhlHubPublishingProvider({ fetchFn: () => assert.fail("unexpected provider request") });
  const assetIds = ["first", "second", "third", "fourth", "fifth", "sixth"];
  if (source === "mcp") {
    await center.importMcpDrafts([{ proposalId: "a".repeat(43), title: "Carousel", content: "Caption", assetIds }], "test");
  } else {
    await center.runDraftAction(() => center.createDraft({ title: "Carousel", caption: "Caption", assetIds }));
  }
  const choose = async (platform, id) => {
    const [draft] = center.getDrafts();
    const next = hubSelection(draft, accounts, platform, id);
    return center.runDraftAction(() => center.updateDraftPlatforms(draft.id, next.platforms, { ...next, publishingProvider }), draft);
  };
  await choose("facebook", "one");
  await choose("instagram", "ig");
  const saved = await choose("facebook", "two");
  await center.runDraftAction(() => center.updateDraft(saved.id, { caption: "Updated" }), saved);
  await center.refreshDrafts();
  const [draft] = center.getDrafts();
  assert.equal(draft.provider, "ghl_hub");
  assert.equal(draft.caption, "Updated");
  assert.deepEqual(draft.accountIds, { facebook: "two", instagram: "ig" });
  assert.equal(draft.platformOverrides.facebook.accountName, "Page Two");
  assert.deepEqual(draft.assetIds, assetIds);
  assert.equal(draft.status, "draft");
  assert.ok(!draft.scheduledAt);
  const removed = await choose("facebook", "");
  assert.deepEqual(removed.accountIds, { instagram: "ig" });
  assert.deepEqual(removed.platforms, ["instagram"]);
});
