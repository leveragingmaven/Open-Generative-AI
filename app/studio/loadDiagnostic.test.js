import assert from "node:assert/strict";
import test from "node:test";
import { studioLoadDiagnostic } from "./loadDiagnostic.js";

const browser = {
  location: { origin: "https://create.example.test" },
  performance: { getEntriesByName: () => [{ duration: 5010.5, transferSize: 312, responseStatus: 200 }] },
};

test("records a same-origin static chunk without query data or error text", () => {
  assert.deepEqual(studioLoadDiagnostic({
    name: "ChunkLoadError", digest: "12341", message: "private value",
    request: "https://create.example.test/_next/static/chunks/78-deadbeef.js?private=value",
  }, browser), { name: "ChunkLoadError", digest: "12341", chunk: "/_next/static/chunks/78-deadbeef.js", durationMs: 5011, bytes: 312, status: 200 });
});

test("omits unexpected error names, private paths, and external URLs", () => {
  assert.deepEqual(studioLoadDiagnostic({
    name: "private value", digest: "user-secret", request: "https://foreign.example/_next/static/chunks/file.js",
  }, browser), { name: "UnknownError" });
  assert.deepEqual(studioLoadDiagnostic({
    name: "TypeError", request: "/api/campaigns/my-project",
  }, browser), { name: "TypeError" });
});
