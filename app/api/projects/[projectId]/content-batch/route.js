import { createHash } from 'node:crypto';
import { CampaignBatchError, CampaignBatchService } from '@/src/lib/campaignBatchService';
import { resolveCreatorAccountId } from '@/src/lib/creatorAccountStore';
import { requireCreatorIdentity } from '@/src/lib/creatorOsAuth';
import { verifyCreatorOsHubHandoffToken } from '@/src/lib/creatorOsHubHandoffAuth';
import { requireCreatorOsRateLimit } from '@/src/lib/creatorOsRateLimit';
import { isCreatorOsBrowserOrigin } from '@/src/lib/creatorOsOrigin';

const headers = { 'Cache-Control': 'no-store' };
const json = (body, status = 200) => Response.json(body, { status, headers });

async function readBatchRequest(request) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder();
  let bytes = 0;
  let payload = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return JSON.parse(payload + decoder.decode());
    bytes += value.byteLength;
    if (bytes > 40_000) {
      await reader.cancel();
      throw new CampaignBatchError('Batch input is too large.', 413);
    }
    payload += decoder.decode(value, { stream: true });
  }
}

export async function POST(request, { params }) {
  const bearer = request.headers.get('authorization');
  let identity;
  try {
    if (bearer) {
      const token = /^Bearer ([\w.-]+)$/.exec(bearer)?.[1];
      const { subject } = verifyCreatorOsHubHandoffToken({ token, requiredScope: 'creative.campaign.batch' });
      const identityKey = `ai-gency:${createHash('sha256').update(subject).digest('hex')}`;
      identity = { identityKey, accountId: await resolveCreatorAccountId(identityKey) };
    } else {
      if (!isCreatorOsBrowserOrigin(request)) return json({ error: 'Invalid request origin.' }, 403);
      const auth = await requireCreatorIdentity(request);
      if (auth.response) return auth.response;
      identity = auth.identity;
    }
    const limited = requireCreatorOsRateLimit(request, identity, { agencyFunded: true });
    if (limited) return limited;
    if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type') || '')) return json({ error: 'Expected JSON.' }, 415);
    let body;
    try { body = await readBatchRequest(request); }
    catch (error) {
      if (error instanceof CampaignBatchError) throw error;
      return json({ error: 'Invalid JSON.' }, 400);
    }
    const { projectId } = await params;
    const service = new CampaignBatchService();
    const args = { identity, projectId, batchId: body?.batchId, format: body?.format };
    switch (body?.action) {
      case 'start': return json(await service.start({ ...args, input: body.input }));
      case 'status': return json(await service.status(args));
      case 'media': return json(await service.media(args));
      case 'render': return json(await service.render(args));
      case 'approve':
        if (bearer) return json({ error: 'Approve in the signed-in browser.' }, 403);
        return json(await service.approve({ ...args, revision: body.revision }));
      case 'regenerate':
        if (bearer) return json({ error: 'Edit artwork in the signed-in browser.' }, 403);
        return json(await service.regenerate({ ...args, revision: body.revision, item: body.item }));
      default: return json({ error: 'Unknown campaign action.' }, 400);
    }
  } catch (error) {
    if (error instanceof CampaignBatchError) return json({ error: error.message }, error.status);
    if (error?.code === 'project_not_found') return json({ error: 'Campaign not found.' }, 404);
    if (String(error?.code || '').startsWith('hub_handoff_')) return json({ error: 'Invalid Hub authorization.' }, 401);
    return json({ error: 'Campaign batch service is unavailable.' }, 503);
  }
}
