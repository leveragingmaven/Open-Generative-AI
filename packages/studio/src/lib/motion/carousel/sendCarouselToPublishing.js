export async function sendCarouselToPublishing({ jobId, brief, campaign, register, publishingCenter }) {
  const data = await register({ action: "publish", jobId });
  const assets = data.assets || [];
  if (assets.length === 0) throw new Error("No carousel slides were registered.");
  const draft = await publishingCenter.persistDraftOnce({
    id: `carousel-${jobId}`,
    assetIds: assets.map(asset => asset.id),
    assets,
    caption: brief,
    title: brief.trim().slice(0, 80) || "Motion carousel",
    campaignId: campaign?.id || null,
    campaignName: campaign?.name || null,
    platforms: [],
    scheduledAt: null,
  });
  return { draft, count: assets.length };
}
