import { useState } from "react";
import { PrimaryButton, SecondaryButton, WorkspaceCard, WorkspaceSection } from "./experience/ExperienceComponents.jsx";
import { getCurrentCreatorOsKnowledgePack } from "../lib/intelligence/creatorOsKnowledgePackService.js";

export default function CampaignContentBatch({ campaign, onNavigate }) {
  const [source, setSource] = useState("");
  const [batchId, setBatchId] = useState("");
  const [batch, setBatch] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(null);

  async function loadOffer() {
    const pack = await getCurrentCreatorOsKnowledgePack();
    const offer = pack?.offers.active[0];
    if (!offer) throw new Error("Select an offer in Hub, then try again.");
    const content = offer.content || "";
    const link = content.match(/affiliate link:\*{0,2}\s*(https:\/\/\S+)/i)?.[1] || "";
    const disclosure = content.match(/affiliate disclosure:\*{0,2}\s*([^\r\n]+)/i)?.[1] || "";
    const draft = source.trim() ? JSON.parse(source) : {
      source: "",
      brand: { name: "", font: "", logoId: "", logoPosition: "left", voice: "", visualDirection: "", background: "", foreground: "", accent: "", highlight: "" },
      destinations: { instagram: "", facebook: "", pinterest: "" },
      seed: {
        headline: "", overview: "", takeaway: "", cta: "", photoId: "", hashtags: [],
        angles: Array.from({ length: 3 }, () => ({ headline: "", detail: "", photoId: "" })),
      },
    };
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(content));
    const revision = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
    draft.offer = { id: offer.id, revision, link, disclosure };
    setSource(JSON.stringify(draft, null, 2));
  }

  async function action(payload) {
    const response = await fetch(`/api/projects/${encodeURIComponent(campaign.id)}/content-batch`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Campaign batch request failed.");
    setBatch(result);
    setBatchId(result.batchId);
    return result;
  }

  async function run(task) {
    setBusy(true);
    setError("");
    try { await task(); }
    catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }

  async function start() {
    const result = await action({ action: "start", input: JSON.parse(source) });
    for (const item of result.items.filter(entry => entry.state === "pending")) {
      await action({ action: "render", batchId: result.batchId, format: item.format });
    }
  }

  function exportBatch() {
    const items = batch.items.filter(item => item.draft).map(({ draft, ...item }) => ({
      ...item,
      draft: { ...draft, assets: draft.assets.map(asset => ({ ...asset, url: new URL(asset.url, window.location.origin).href })) },
    }));
    const blob = new Blob([JSON.stringify({ batchId, items }, null, 2)], { type: "application/json" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `campaign-${batchId.slice(0, 12)}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  return (
    <WorkspaceSection title="Content batch">
      <WorkspaceCard className="space-y-4 p-4">
        <label className="block text-sm">
          Campaign brief and deliverable copy (JSON)
          <textarea className="mt-2 block w-full rounded bg-black/30 p-2 font-mono" rows={4} value={source} onChange={event => setSource(event.target.value)} />
        </label>
        <div className="flex flex-wrap items-end gap-2">
          <PrimaryButton type="button" disabled={busy || !source.trim()} onClick={() => run(start)}>Create batch</PrimaryButton>
          <SecondaryButton type="button" disabled={busy} onClick={() => run(loadOffer)}>Load selected Hub offer</SecondaryButton>
          <label className="text-sm">
            Batch ID
            <input className="ml-2 rounded bg-black/30 p-2" value={batchId} onChange={event => setBatchId(event.target.value)} />
          </label>
          <SecondaryButton type="button" disabled={busy || !batchId} onClick={() => run(() => action({ action: "status", batchId }))}>Load batch</SecondaryButton>
        </div>
        {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
        {busy && <p role="status" className="text-sm">Working on the batch…</p>}
        {batch && <>
          <div className="flex flex-wrap gap-2">
            <SecondaryButton type="button" onClick={() => onNavigate("publishing")}>Edit in Publishing</SecondaryButton>
            <SecondaryButton type="button" disabled={!batch.items.some(item => item.draft)} onClick={exportBatch}>Export package details</SecondaryButton>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {batch.items.map(item => <article key={item.format} className="space-y-2 rounded border border-white/10 p-3 text-sm">
              <h3 className="font-semibold">{item.draft?.title || item.format}</h3>
              <p>{item.approved ? "Approved" : item.state}</p>
              {item.draft && <>
                <div className="flex flex-wrap gap-2">{item.draft.assets.map(asset => (
                  <div key={asset.id}>
                    {asset.type === "video" ? <video className="h-28" src={asset.url} controls preload="metadata" /> :
                      <img className="h-28" src={asset.url} alt={asset.filename} />}
                    <a className="underline" href={asset.url} download={asset.filename}>Download</a>
                  </div>
                ))}</div>
                <p className="whitespace-pre-wrap">{item.draft.caption}</p>
                <p>{item.draft.hashtags.join(" ")}</p>
                <p className="break-all">{item.draft.link}</p>
                {item.draft.firstComment && <p>First comment · {item.draft.firstComment}</p>}
                <p className="break-all">Destination · {Object.values(item.draft.accountIds).join(", ")}</p>
                <SecondaryButton type="button" disabled={busy || item.approved || item.state !== "ready"} onClick={() => run(() =>
                  action({ action: "approve", batchId: batch.batchId, format: item.format, revision: item.revision }))}>Approve revision</SecondaryButton>
                <SecondaryButton type="button" disabled={busy || item.state === "rendering" || Boolean(item.draft.providerJobId)}
                  onClick={() => setEditing({ format: item.format, json: JSON.stringify(item.artwork, null, 2) })}>Edit artwork</SecondaryButton>
                {editing?.format === item.format && <>
                  <textarea aria-label="Editable artwork fields" className="block w-full rounded bg-black/30 p-2 font-mono" rows={8}
                    value={editing.json} onChange={event => setEditing({ ...editing, json: event.target.value })} />
                  <SecondaryButton type="button" disabled={busy} onClick={() => run(async () => {
                    await action({ action: "regenerate", batchId: batch.batchId, format: item.format, revision: item.revision, item: JSON.parse(editing.json) });
                    setEditing(null);
                  })}>Regenerate this deliverable</SecondaryButton>
                </>}
              </>}
              {item.state !== "ready" && <SecondaryButton type="button" disabled={busy} onClick={() => run(() =>
                action({ action: "render", batchId: batch.batchId, format: item.format }))}>{item.state === "failed" ? "Retry render" : "Render"}</SecondaryButton>}
            </article>)}
          </div>
        </>}
      </WorkspaceCard>
    </WorkspaceSection>
  );
}
