import {memberTextConfig,memberMuKey} from '../../../../src/lib/providerCredentialResolver.js';
import { requireCreatorIdentity } from '../../../../src/lib/creatorOsAuth.js';
import { requireCreatorOsRateLimit } from '../../../../src/lib/creatorOsRateLimit.js';
import {
  ConversationAgentExecutionService,
  ConversationProposalBuilder,
  ConversationReaderResolver,
  MuApiConversationReader,
} from '../../../../src/lib/conversationProposalBuilder.js';
import { DesignAgentConversationReader } from '../../../../src/lib/designAgentConversationReader.js';
import { DesignAgentSessionOwnershipService } from '../../../../src/lib/designAgentSessionOwnership.js';
import { getMuApiBaseUrl, getServerMuApiKey } from '../../../../src/lib/agencyMode.js';
import { CreativeIntentExtractionService } from '../../../../packages/studio/src/lib/intelligence/CreativeIntentExtractionService.js';
import {
  createServerTextIntelligence,
  serverTextIntelligenceConfig,
  validHttpEndpoint,
} from '../../../../src/lib/serverTextIntelligence.js';
import { MuApiDesignAgentProvider } from '../../../../packages/studio/src/lib/providers/design/MuApiDesignAgentProvider.js';

const REQUEST_FIELDS = new Set(['agentId', 'conversationId']);

const SAFE_PREPARATION_ERRORS = new Map([
  ['creative_intelligence_not_configured', {
    status: 503,
    message: 'Creative intent preparation is not configured for this Creator OS deployment.',
  }],
  ['provider_execution_failed', {
    status: 502,
    message: 'Creative intent analysis could not be completed. No media was created.',
  }],
  ['creative_intent_result_invalid', {
    status: 422,
    message: 'The conversation could not be converted into a safe creative request.',
  }],
  ['authorization_not_active', {
    status: 409,
    message: 'Creative work authorization is no longer active. Start creative work again.',
  }],
  ['planning_failed', {
    status: 422,
    message: 'Creator OS could not build an executable creative plan from this conversation.',
  }],
]);

function errorResponse(error) {
  if(String(error?.code||'').startsWith('provider_credential_'))return Response.json({error:'Connect your OpenRouter key in Creator OS settings.',code:'member_provider_required'},{status:409});
  const safePreparationError = SAFE_PREPARATION_ERRORS.get(error?.code);
  const status = error?.status || safePreparationError?.status || (error?.code === 'creator_os_auth_required' ? 401 : 422);
  const safeCodes = new Set([
    'creator_os_auth_required', 'invalid_json', 'invalid_request_payload',
    'unsupported_conversation_execution_fields', 'agentId_required', 'conversationId_required',
    'conversation_not_found', 'conversation_scope_mismatch', 'request_aborted',
    'design_session_ownership_unverified', 'design_session_scope_mismatch',
    'design_session_ownership_schema_missing', 'design_asset_scope_mismatch',
    'design_session_asset_invalid', 'design_session_assets_invalid',
    'unsupported_design_attachment_kind', 'fabricated_design_asset_reference',
  ]);
  return Response.json({
    error: safePreparationError?.message
      || (safeCodes.has(error?.code) ? error.message : 'Unable to prepare creative work from this conversation.'),
    code: error?.code || 'conversation_execution_preparation_failed',
  }, { status });
}

export function createServerDesignAgentProvider({
  fetchImpl = globalThis.fetch,
  baseUrl = getMuApiBaseUrl(),
  apiKey,
} = {}) {
  return new MuApiDesignAgentProvider({
    basePath: `${String(baseUrl).replace(/\/+$/, '')}/api/v1/creative-agent`,
    fetchFn: async (url, options = {}) => {
      if (!apiKey) {
        throw Object.assign(new Error('Design Agent history is unavailable.'), {
          code: 'muapi_server_key_required', status: 503,
        });
      }
      const headers = new Headers(options.headers);
      headers.set('x-api-key', apiKey);
      return fetchImpl(url, { ...options, headers });
    },
  });
}

export function createConversationExecutionService({
  genericConversationReader = new MuApiConversationReader(),
  designAgentProvider = createServerDesignAgentProvider(),
  designAgentOwnershipService = new DesignAgentSessionOwnershipService(),
  intentExtractionService,
  textIntelligence = createServerTextIntelligence({env:{}}),
  preparationService,
  issueApproval,
  normalizeAuthorizedRequest,
} = {}) {
  const extractor = intentExtractionService || new CreativeIntentExtractionService({ textIntelligence });
  const conversationReader = new ConversationReaderResolver({
    defaultReader: genericConversationReader,
    readers: {
      'design-agent': new DesignAgentConversationReader({
        designAgentProvider,
        ownershipService: designAgentOwnershipService,
      }),
    },
  });
  const proposalBuilder = new ConversationProposalBuilder({
    conversationReader,
    intentExtractionService: extractor,
  });
  return new ConversationAgentExecutionService({
    proposalBuilder,
    ...(preparationService ? { preparationService } : {}),
    ...(issueApproval ? { issueApproval } : {}),
    ...(normalizeAuthorizedRequest ? { normalizeAuthorizedRequest } : {}),
  });
}

export async function handleAgentExecutionFromConversationPost(request, { identity, service } = {}) {
  if (!identity) return errorResponse(Object.assign(new Error('Creator OS authentication required.'), { code: 'creator_os_auth_required', status: 401 }));
  let payload;
  try {
    payload = await request.json();
  } catch {
    return errorResponse(Object.assign(new Error('Request body must be valid JSON.'), { code: 'invalid_json', status: 400 }));
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return errorResponse(Object.assign(new Error('Request body must be a JSON object.'), { code: 'invalid_request_payload', status: 400 }));
  }
  const unsupportedFields = Object.keys(payload).filter((field) => !REQUEST_FIELDS.has(field));
  if (unsupportedFields.length) {
    return errorResponse(Object.assign(new Error('Only agentId and conversationId are accepted.'), {
      code: 'unsupported_conversation_execution_fields',
      status: 400,
    }));
  }
  try {
    let selected = service;
    if (!selected) {
      const env = await memberTextConfig(identity);
      const apiKey = await memberMuKey(identity);
      if (!apiKey) return Response.json({error:'Connect your MuAPI key in Creator OS settings.'},{status:409});
      selected = createConversationExecutionService({
        textIntelligence:createServerTextIntelligence({env}),
        designAgentProvider:createServerDesignAgentProvider({apiKey}),
        genericConversationReader:new MuApiConversationReader({apiKey}),
      });
    }
    const result = await selected.prepare({
      agentId: payload.agentId,
      conversationId: payload.conversationId,
      identity,
      signal: request.signal,
    });
    return Response.json(result);
  } catch (error) {
    if (error?.name === 'AbortError') return errorResponse(Object.assign(new Error('Request was cancelled.'), { code: 'request_aborted', status: 499 }));
    return errorResponse(error);
  }
}

export async function handleAgentExecutionFromConversationRoute(
  request,
  { authenticate = requireCreatorIdentity, rateLimit = requireCreatorOsRateLimit, ...options } = {},
) {
  const auth = await authenticate(request);
  if (auth.response) return auth.response;
  // Conversation history and preparation use server credentials. Never infer funding from the request body.
  const limited = await rateLimit(request, auth.identity, { agencyFunded: false });
  if (limited) return limited;
  return handleAgentExecutionFromConversationPost(request, { ...options, identity: auth.identity });
}

export async function POST(request) {
  return handleAgentExecutionFromConversationRoute(request);
}

export const agentExecutionFromConversationInternals = {
  createServerTextIntelligence,
  serverTextIntelligenceConfig,
  validHttpEndpoint,
};
