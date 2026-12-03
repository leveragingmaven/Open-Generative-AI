import { requireCreatorIdentityOrService } from '../../../src/lib/creatorOsAuthOrService.js';
import { requireCreatorOsRateLimit } from '../../../src/lib/creatorOsRateLimit.js';
import { MySqlCreativeAssetRepository } from '../../../src/lib/creativeAssetRepository.js';
import { t2iModels, i2iModels, t2vModels, i2vModels, v2vModels } from '../../../packages/studio/src/models.js';
import { listWorkflowTemplates } from '../../../packages/studio/src/lib/motion/templates.js';
import { MUAPI_MODEL_FIXTURES, PRODUCTION_DEPLOYMENTS } from '../../../packages/studio/src/lib/intelligence/ProductionCapabilityCatalog.js';
import { RECIPE_LIBRARY } from '../../../packages/studio/src/lib/intelligence/config.js';

const models = { text_to_image: t2iModels, image_to_image: i2iModels, text_to_video: t2vModels, image_to_video: i2vModels, video_to_video: v2vModels };
const headers = { 'Cache-Control': 'no-store' };

function response(body, status = 200) {
  return Response.json(body, { headers, status });
}

function assetView(asset) {
  return {
    assetId: asset.id,
    title: asset.title || asset.name || asset.metadata?.filename || null,
    type: asset.type || asset.metadata?.modality || null,
    mimeType: asset.metadata?.mimeType || asset.mimeType || null,
    campaignId: asset.campaignId || null,
    createdAt: asset.createdAt || null,
  };
}

export async function handleCreativeDiscovery(request, {
  authenticate = requireCreatorIdentityOrService,
  rateLimit = requireCreatorOsRateLimit,
  repository,
} = {}) {
  const auth = await authenticate(request, { requiredScope: 'creative.read' });
  if (auth.response) return auth.response;
  const limited = await rateLimit(request, auth.identity);
  if (limited) return limited;
  const query = new URL(request.url).searchParams;
  const kind = query.get('kind');
  const id = query.get('id');
  const search = (query.get('search') || '').trim().toLowerCase();
  const offset = Number(query.get('offset') || 0);
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 10000 || search.length > 120
    || (id !== null && !/^[A-Za-z0-9_./:-]{1,191}$/.test(id))) {
    return response({ error: 'invalid_arguments' }, 400);
  }
  try {
    let entries;
    if (kind === 'assets') {
      const assets = repository || new MySqlCreativeAssetRepository();
      const owner = { accountId: auth.identity.accountId };
      if (id) {
        const asset = await assets.get(id, owner);
        return asset ? response({ item: assetView(asset) }) : response({ error: 'not_found' }, 404);
      }
      entries = (await assets.list(owner)).map(assetView);
    } else if (kind === 'motion_templates') {
      entries = listWorkflowTemplates();
    } else if (kind === 'recipes') {
      entries = Object.values(RECIPE_LIBRARY).map(({ id, name, operation, outputModality, providerId, inputs, outputs, capabilityRequirements }) => ({
        id, name, operation, outputModality, provider: providerId, inputs, outputs, capabilityRequirements,
      }));
    } else if (kind === 'provider_capabilities') {
      entries = PRODUCTION_DEPLOYMENTS.map(({ id, providerId, logicalModel, operation, capabilities, inputs, outputs, parameters, limits, supports, availability }) => ({
        id, provider: providerId, logicalModel, operation, capabilities, inputs, outputs, parameters, limits, supports,
        catalogAvailability: availability || null,
      }));
    } else if (Object.hasOwn(models, kind)) {
      entries = models[kind].map(model => {
        const fixture = MUAPI_MODEL_FIXTURES.find(entry => entry.modelId === model.id);
        return {
          id: model.id,
          name: model.name,
          provider: model.provider || fixture?.providerId || null,
          inputs: model.inputs || {},
          referenceFields: {
            image: model.imageField || null,
            video: model.videoField || null,
            limits: fixture?.referenceLimits || null,
          },
          hasPrompt: model.hasPrompt ?? null,
          catalogPricing: fixture?.pricing || null,
          accountEstimate: null,
        };
      });
    } else {
      return response({ error: 'invalid_catalog' }, 400);
    }
    if (id) {
      const item = entries.find(entry => (entry.id || entry.templateId) === id);
      return item ? response({ item }) : response({ error: 'not_found' }, 404);
    }
    const matches = entries.filter(entry => [entry.name, entry.title, entry.id, entry.assetId, entry.templateId]
      .some(value => typeof value === 'string' && value.toLowerCase().includes(search)));
    return response({ items: matches.slice(offset, offset + 25), nextOffset: offset + 25 < matches.length ? offset + 25 : null });
  } catch {
    return response({ error: 'creative_discovery_unavailable' }, 503);
  }
}

export async function GET(request) {
  return handleCreativeDiscovery(request);
}
