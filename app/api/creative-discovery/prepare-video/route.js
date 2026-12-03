import { requireCreatorIdentityOrService } from '../../../../src/lib/creatorOsAuthOrService.js';
import { requireCreatorOsRateLimit } from '../../../../src/lib/creatorOsRateLimit.js';
import { MySqlCreativeAssetRepository } from '../../../../src/lib/creativeAssetRepository.js';
import { i2vModels } from '../../../../packages/studio/src/models.js';
import { selectMavenImageToVideoRoute } from '../../../../src/lib/mavenImageToVideoModelRouter.js';
import { videoModelUnitPrice, videoRoutingOptions } from '../../../../src/lib/mavenVideoApproval.js';

const headers = { 'Cache-Control': 'no-store' };

export async function prepareOwnedImageVideo(request, {
  authenticate = requireCreatorIdentityOrService, rateLimit = requireCreatorOsRateLimit, repository,
} = {}) {
  const auth = await authenticate(request, { requiredScope: 'creative.read' });
  if (auth.response) return auth.response;
  const limited = await rateLimit(request, auth.identity);
  if (limited) return limited;
  const fail = (error, status) => Response.json({ error }, { status, headers });
  const args = await request.json().catch(() => null);
  if (!args || Array.isArray(args) || Object.keys(args).some(key => !['assetId', 'prompt', 'modelId', 'duration', 'aspectRatio', 'resolution'].includes(key))
    || typeof args.assetId !== 'string' || !/^[A-Za-z0-9_-]{1,191}$/.test(args.assetId)
    || typeof args.prompt !== 'string' || !args.prompt.trim() || args.prompt.length > 8000
    || !Number.isSafeInteger(args.duration) || args.duration < 1 || args.duration > 60
    || (args.aspectRatio !== undefined && (typeof args.aspectRatio !== 'string' || !/^\d{1,2}:\d{1,2}$/.test(args.aspectRatio)))
    || (args.resolution !== undefined && (typeof args.resolution !== 'string' || !/^(\d{3,4}p|[1248]k)$/i.test(args.resolution)))) return fail('invalid_arguments', 400);
  const catalog = i2vModels.filter(model => ['image_url', 'images_list'].includes(model.imageField || 'image_url')
    && model.inputs?.duration && (args.modelId === undefined || model.id === args.modelId)
    && (!args.aspectRatio || model.inputs.aspect_ratio?.enum?.includes(args.aspectRatio))
    && (!args.resolution || model.inputs.resolution?.enum?.some(value => String(value).toLowerCase() === args.resolution.toLowerCase())));
  if (!catalog.length) return fail('video_model_unavailable', 422);
  try {
    const asset = await (repository || new MySqlCreativeAssetRepository()).get(args.assetId, { accountId: auth.identity.accountId });
    if (!asset || String(asset.accountId) !== String(auth.identity.accountId) || asset.creatorIdentityKey !== auth.identity.identityKey) return fail('not_found', 404);
    const mime = asset.metadata?.mimeType || asset.mimeType;
    if (mime ? !mime.startsWith('image/') : !['image', 'image_generation', 'image_editing'].includes(asset.metadata?.modality || asset.type)) return fail('image_reference_required', 422);
    const settings = [args.modelId, `${args.duration} seconds`, args.aspectRatio, args.resolution].filter(Boolean).join(' ');
    const route = selectMavenImageToVideoRoute(settings, { ...videoRoutingOptions('i2v'), catalog });
    if (route.inputs.duration !== args.duration
      || (args.aspectRatio && route.inputs.aspect_ratio !== args.aspectRatio)
      || (args.resolution && String(route.inputs.resolution || '').toLowerCase() !== args.resolution.toLowerCase())) {
      return fail('video_option_unsupported', 422);
    }
    return Response.json({
      operation: 'image_to_video', assetId: asset.id, modelId: route.model.id, provider: route.providerId,
      settings: route.inputs, referenceField: route.imageField,
      catalogPricing: videoModelUnitPrice(route.model.id), accountEstimate: null,
      browserApprovalRequired: true, paidExecutionEnabled: false, durableJobCreated: false,
    }, { headers });
  } catch (error) {
    return error?.status === 422 ? fail(error.code, 422) : fail('creative_preparation_unavailable', 503);
  }
}

export async function POST(request) {
  return prepareOwnedImageVideo(request);
}
