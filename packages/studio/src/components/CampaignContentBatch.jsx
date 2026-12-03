import { useState } from "react";
import { PrimaryButton, SecondaryButton, WorkspaceCard, WorkspaceSection } from "./experience/ExperienceComponents.jsx";
import { getCurrentCreatorOsKnowledgePack } from "../lib/intelligence/creatorOsKnowledgePackService.js";
import { ghlHubPublishingProvider } from "../lib/publishing/GhlHubPublishingProvider.js";

const blankDraft = () => ({
  source: "",
  brand: { name: "", font: "", logoId: "", logoPosition: "left", voice: "", visualDirection: "", background: "", foreground: "", accent: "", highlight: "" },
  destinations: { instagram: "", facebook: "", pinterest: "" },
  seed: {
    headline: "", overview: "", takeaway: "", cta: "", photoId: "", hashtags: [],
    angles: Array.from({ length: 3 }, () => ({ headline: "", detail: "", photoId: "" })),
  },
});

const inputStyle = "mt-1 block w-full rounded border border-white/10 bg-black/30 p-2";

function CampaignInputs({ draft, update, images, accounts }) {
  const field = (label, value, onChange, list) => (
    <label key={label} className="block text-sm">{label}
      <input className={inputStyle} value={value || ""} list={list} onChange={event => onChange(event.target.value)} />
    </label>
  );
  const brand = (key, value) => update({ brand: { ...draft.brand, [key]: value } });
  const seed = (key, value) => update({ seed: { ...draft.seed, [key]: value } });
  const destination = (key, value) => update({ destinations: { ...draft.destinations, [key]: value } });
  return <div className="space-y-4">
    {draft.offer && <>
      {field("Affiliate URL", draft.offer.link, value => update({ offer: { ...draft.offer, link: value } }))}
      {field("Affiliate disclosure", draft.offer.disclosure, value => update({ offer: { ...draft.offer, disclosure: value } }))}
    </>}
    <label className="block text-sm">Approved source
      <textarea className={inputStyle} rows={3} value={draft.source} onChange={event => update({ source: event.target.value })} />
    </label>
    <details className="rounded border border-white/10 p-3">
      <summary className="cursor-pointer text-sm font-semibold">Brand and destinations</summary>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {field("Brand name", draft.brand.name, value => brand("name", value))}
        {field("Font family", draft.brand.font, value => brand("font", value))}
        {field("Brand voice", draft.brand.voice, value => brand("voice", value))}
        {field("Visual direction", draft.brand.visualDirection, value => brand("visualDirection", value))}
        {field("Approved logo", draft.brand.logoId, value => brand("logoId", value), "campaign-images")}
        {field("Logo position (left or right)", draft.brand.logoPosition, value => brand("logoPosition", value))}
        {["background", "foreground", "accent", "highlight"].map(color =>
          field(`${color[0].toUpperCase()}${color.slice(1)} hex`, draft.brand[color], value => brand(color, value)))}
        {field("GHL Instagram account", draft.destinations.instagram, value => destination("instagram", value), "campaign-instagram")}
        {field("GHL Facebook account", draft.destinations.facebook, value => destination("facebook", value), "campaign-facebook")}
        {field("PinMaven Creator Board ID", draft.destinations.pinterest, value => destination("pinterest", value))}
      </div>
    </details>
    <details className="rounded border border-white/10 p-3">
      <summary className="cursor-pointer text-sm font-semibold">Copy and approved imagery</summary>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {field("Headline", draft.seed.headline, value => seed("headline", value))}
        {field("Overview", draft.seed.overview, value => seed("overview", value))}
        {field("Takeaway", draft.seed.takeaway, value => seed("takeaway", value))}
        {field("Call to action", draft.seed.cta, value => seed("cta", value))}
        {field("Approved cover image", draft.seed.photoId, value => seed("photoId", value), "campaign-images")}
        {field("Hashtags (comma-separated)", draft.seed.hashtags.join(","), value => seed("hashtags", value.split(",")))}
        {draft.seed.angles.map((angle, index) => {
          const edit = (key, value) => seed("angles", draft.seed.angles.map((entry, i) => i === index ? { ...entry, [key]: value } : entry));
          return <fieldset key={index} className="space-y-2 rounded border border-white/10 p-2">
            <legend className="text-sm">Angle {index + 1}</legend>
            {field("Headline", angle.headline, value => edit("headline", value))}
            {field("Detail", angle.detail, value => edit("detail", value))}
            {field("Approved image (optional)", angle.photoId, value => edit("photoId", value), "campaign-images")}
          </fieldset>;
        })}
      </div>
    </details>
    <datalist id="campaign-images">{images.map(image => <option key={image.id} value={image.id}>{image.title || image.filename}</option>)}</datalist>
    {["instagram", "facebook"].map(platform => <datalist key={platform} id={`campaign-${platform}`}>
      {accounts.filter(account => account.connected && account.platform === platform).map(account =>
        <option key={account.id} value={account.id}>{account.name}</option>)}
    </datalist>)}
  </div>;
}

export default function CampaignContentBatch({ campaign, onNavigate }) {
  const [source, setSource] = useState(() => JSON.stringify(blankDraft(), null, 2));
  const [batchId, setBatchId] = useState("");
  const [batch, setBatch] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(null);
  const [advanced, setAdvanced] = useState(false);
  const [images, setImages] = useState([]);
  const [accounts, setAccounts] = useState([]);
  let form;
  try { form = JSON.parse(source); } catch { /* Keep invalid JSON editable. */ }

  async function loadOffer() {
    const [pack, assets, connected] = await Promise.all([
      getCurrentCreatorOsKnowledgePack(),
      fetch("/api/creative-assets").then(response => response.ok ? response.json() : null).catch(() => null),
      ghlHubPublishingProvider.getConnectedAccounts().catch(() => []),
    ]);
    const offer = pack?.offers.active[0];
    if (!offer) throw new Error("Select an offer in Hub, then try again.");
    const content = offer.content || "";
    const link = content.match(/affiliate link:\*{0,2}\s*(https:\/\/\S+)/i)?.[1] || "";
    const disclosure = content.match(/affiliate disclosure:\*{0,2}\s*([^\r\n]+)/i)?.[1] || "";
    const draft = structuredClone(form || blankDraft());
    if (draft.brand && !draft.brand.name) draft.brand.name = content.match(/\*\*brand:\*\*\s*([^\r\n]+)/i)?.[1] || "";
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(content));
    const revision = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
    draft.offer = { id: offer.id, revision, link, disclosure };
    setSource(JSON.stringify(draft, null, 2));
    setImages((assets?.assets || []).filter(asset => (asset.type === "image" || asset.metadata?.modality === "image")
      && asset.url?.startsWith("/api/creative-assets/media") && asset.id?.startsWith("asset_")));
    setAccounts(connected);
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
    const input = JSON.parse(source);
    if (Array.isArray(input.seed?.hashtags)) input.seed.hashtags = input.seed.hashtags.map(tag => tag.trim()).filter(Boolean);
    const result = await action({ action: "start", input });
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
        <div className="flex flex-wrap gap-2">
          <SecondaryButton type="button" disabled={busy} onClick={() => run(loadOffer)}>Load selected Hub offer</SecondaryButton>
          <SecondaryButton type="button" disabled={busy} onClick={() => setAdvanced(!advanced)}>{advanced ? "Show campaign fields" : "Edit batch JSON"}</SecondaryButton>
        </div>
        {advanced || !Array.isArray(form?.seed?.angles) || !Array.isArray(form?.seed?.hashtags) || !form?.brand || !form?.destinations || form.items ? <label className="block text-sm">
          Campaign brief and deliverable copy (JSON)
          <textarea className={`${inputStyle} font-mono`} rows={8} value={source} onChange={event => setSource(event.target.value)} />
        </label> : <CampaignInputs draft={form} images={images} accounts={accounts}
          update={patch => setSource(JSON.stringify({ ...form, ...patch }, null, 2))} />}
        <div className="flex flex-wrap items-end gap-2">
          <PrimaryButton type="button" disabled={busy || !form?.offer} onClick={() => run(start)}>Create batch</PrimaryButton>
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
              {item.error === "artwork_text_overflow" && <p>Shorten the artwork text, then regenerate this deliverable.</p>}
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
              </>}
              {["failed", "ready"].includes(item.state) && <SecondaryButton type="button" disabled={busy || Boolean(item.draft?.providerJobId)}
                  onClick={() => setEditing({ format: item.format, json: JSON.stringify(item.artwork, null, 2) })}>Edit artwork</SecondaryButton>
              }
              {editing?.format === item.format && <>
                  <textarea aria-label="Editable artwork fields" className="block w-full rounded bg-black/30 p-2 font-mono" rows={8}
                    value={editing.json} onChange={event => setEditing({ ...editing, json: event.target.value })} />
                  <SecondaryButton type="button" disabled={busy} onClick={() => run(async () => {
                    await action({ action: "regenerate", batchId: batch.batchId, format: item.format, revision: item.revision, item: JSON.parse(editing.json) });
                    setEditing(null);
                  })}>Regenerate this deliverable</SecondaryButton>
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
