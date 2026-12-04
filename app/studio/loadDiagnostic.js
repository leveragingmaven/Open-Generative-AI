const studioErrorNames = new Set(["Error", "ChunkLoadError", "TypeError", "ReferenceError", "SyntaxError", "AbortError"]);
const chunkPath = /^\/_next\/static\/chunks\/(?:[A-Za-z0-9_.%+-]+\/)*[A-Za-z0-9_.%+-]+\.js$/;

export function studioLoadDiagnostic(error, browser) {
  const name = studioErrorNames.has(error?.name) ? error.name : "UnknownError";
  const reported = { name };
  if (typeof error?.digest === "string" && /^[0-9a-f]{1,32}$/i.test(error.digest)) reported.digest = error.digest;

  let request;
  try {
    if (typeof error?.request === "string") request = new URL(error.request, browser.location.origin);
  } catch {
    return reported;
  }
  if (request?.origin !== browser.location.origin || !chunkPath.test(request.pathname)) return reported;

  reported.chunk = request.pathname;
  const entry = browser.performance?.getEntriesByName(request.href, "resource").at(-1);
  if (entry) {
    reported.durationMs = Math.round(entry.duration);
    reported.bytes = entry.transferSize;
    if (Number.isInteger(entry.responseStatus)) reported.status = entry.responseStatus;
  }
  return reported;
}
