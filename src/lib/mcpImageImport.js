import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { resolveCreatorAccountId } from './creatorAccountStore.js';
import { MySqlCreativeAssetRepository } from './creativeAssetRepository.js';
import { creativeObjectKey } from './creativeMediaStorage.js';
import { CREATOR_OS_HUB_IMAGE_IMPORT_SCOPE, CREATOR_OS_HUB_VIDEO_IMPORT_SCOPE, verifyCreatorOsHubHandoffToken } from './creatorOsHubHandoffAuth.js';
import { requireCreatorOsRateLimit } from './creatorOsRateLimit.js';
import { getR2MediaStorage } from './r2MediaStorage.js';
import { maxBytesFor } from './uploadSecurity.js';
import { hostAllowed, resolveSafeAddresses } from './zernioMediaResolver.js';

const FORMATS = { 'image/png': 'png', 'image/jpeg': 'jpeg', 'image/webp': 'webp' };
const CHATGPT_FILE_HOSTS = ['*.oaiusercontent.com', 'oaisdmntprcentralus.blob.core.windows.net'];
const CHATGPT_IMAGE_HOSTS = [...CHATGPT_FILE_HOSTS, 'oaisdmntpreastus3.blob.core.windows.net'];

function failure(code, status) {
  return Response.json({ code }, { status, headers: { 'Cache-Control': 'no-store' } });
}

async function readMedia(response, maxBytes) {
  const reader = response.body?.getReader();
  if (!reader) return null;
  const chunks = [];
  let size = 0;
  try {
    if (Number(response.headers.get('content-length')) > maxBytes) return null;
    while (true) {
      const { value, done } = await reader.read();
      if (done) return size ? Buffer.concat(chunks, size) : null;
      size += value.byteLength;
      if (size > maxBytes) return null;
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function mp4Boxes(bytes, start, end) {
  const boxes = [];
  for (let cursor = start; cursor < end;) {
    if (end - cursor < 8 || boxes.length >= 4096) return [];
    const size = bytes.readUInt32BE(cursor);
    if (size < 8 || size > end - cursor) return [];
    boxes.push({ type: bytes.toString('ascii', cursor + 4, cursor + 8), start: cursor + 8, end: cursor + size });
    cursor += size;
  }
  return boxes;
}

export function isMp4Video(bytes) {
  const top = mp4Boxes(bytes, 0, bytes.length);
  const brand = top[0];
  if (brand?.type !== 'ftyp' || brand.end - brand.start < 8
    || !/^(isom|iso[2-9]|mp4[12]|avc1|M4V |dash)$/.test(bytes.toString('ascii', brand.start, brand.start + 4))
    || !top.some(box => box.type === 'mdat' && box.end > box.start)) return false;
  const children = box => mp4Boxes(bytes, box.start, box.end);
  return top.filter(box => box.type === 'moov').some(movie =>
    children(movie).filter(box => box.type === 'trak').some(track =>
      children(track).filter(box => box.type === 'mdia').some(media =>
        children(media).some(box => box.type === 'hdlr' && box.end - box.start >= 12
          && bytes.toString('ascii', box.start + 8, box.start + 12) === 'vide'))));
}

async function handleMcpMediaImport(request, {
  kind = 'image',
  resolveAccountId = resolveCreatorAccountId,
  fetchImpl = fetch,
  lookup,
  repository,
  storage,
  downloadHosts = (process.env.CHATGPT_FILE_DOWNLOAD_HOSTS || undefined)?.split(',').map(host => host.trim().toLowerCase()),
} = {}) {
  const video = kind === 'video';
  const formats = video ? { 'video/mp4': 'mp4' } : FORMATS;
  const mediaType = video ? 'video' : 'image';
  const fail = (code, status) => failure(video ? code.replaceAll('image', 'video') : code, status);
  let subject;
  try {
    const token = /^Bearer ([\w.-]+)$/.exec(request.headers.get('authorization') || '')?.[1];
    ({ subject } = verifyCreatorOsHubHandoffToken({ token, requiredScope: video ? CREATOR_OS_HUB_VIDEO_IMPORT_SCOPE : CREATOR_OS_HUB_IMAGE_IMPORT_SCOPE }));
  } catch {
    return fail('image_import_unauthorized', 401);
  }

  const identityKey = `ai-gency:${createHash('sha256').update(subject).digest('hex')}`;
  const limited = requireCreatorOsRateLimit(request, { identityKey }, { agencyFunded: true });
  if (limited) return limited;
  const file = await request.json().catch(() => null);
  if (typeof file?.file_id !== 'string' || !file.file_id.trim() || file.file_id.length > 256
    || typeof file.download_url !== 'string' || file.download_url.length > 8192) {
    return fail('invalid_image_reference', 400);
  }
  let url;
  try {
    url = new URL(file.download_url);
  } catch {
    return fail('invalid_image_download_url', 400);
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash) {
    return fail('invalid_image_download_url', 400);
  }
  const allowedHost = downloadHosts === undefined
    ? hostAllowed(url.hostname, video ? CHATGPT_FILE_HOSTS : CHATGPT_IMAGE_HOSTS)
    : downloadHosts.includes(url.hostname);
  if (!allowedHost) {
    const hostname = /^[a-z0-9.-]{1,253}$/i.test(url.hostname) ? url.hostname : null;
    console.warn(JSON.stringify({ event: `mcp_${mediaType}_source_rejected`, hostname, code: `${mediaType}_source_not_allowed` }));
    return fail('image_source_not_allowed', 400);
  }
  try {
    await resolveSafeAddresses(url.hostname, lookup);
  } catch (error) {
    return fail(error?.code === 'zernio_media_unavailable' ? 'image_source_dns_unavailable' : 'image_source_unsafe_address', 422);
  }

  let bytes, declaredType;
  try {
    const response = await fetchImpl(url, { redirect: 'error', signal: AbortSignal.timeout(12000) });
    if (!response.ok) {
      await response.body?.cancel();
      return fail('image_download_failed', 422);
    }
    declaredType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    if (!Object.hasOwn(formats, declaredType) && declaredType !== 'application/octet-stream') {
      await response.body?.cancel();
      return fail('unsupported_image_type', 415);
    }
    bytes = await readMedia(response, video ? Math.min(maxBytesFor('video'), 25 * 1024 * 1024) : maxBytesFor('image'));
    if (!bytes) return fail('invalid_image_size', 413);
  } catch {
    return fail('image_download_failed', 422);
  }

  let format, contentType;
  if (video) {
    format = 'mp4';
    contentType = 'video/mp4';
    if ([declaredType, file.mime_type].some(type => type !== undefined && type !== contentType && type !== 'application/octet-stream')) {
      return fail('unsupported_image_type', 415);
    }
    if (!isMp4Video(bytes)) return fail('invalid_image_data', 415);
  } else {
  try {
    const image = sharp(bytes, { limitInputPixels: 16_000_000, failOn: 'warning' });
    const info = await image.metadata();
    format = info.format;
    contentType = Object.keys(FORMATS).find(type => FORMATS[type] === format);
    if (!contentType || (info.pages || 1) !== 1
      || [declaredType, file.mime_type].some(type => type !== undefined && type !== contentType && type !== 'application/octet-stream')) {
      return failure('unsupported_image_type', 415);
    }
    await image.stats();
  } catch {
    return failure('invalid_image_data', 415);
  }
  }

  try {
    const accountId = await resolveAccountId(identityKey);
    const checksum = createHash('sha256').update(bytes).digest('hex');
    // Map validated bytes to the Library's account-scoped ID and object key.
    const id = `asset_${createHash('sha256').update(JSON.stringify([`chatgpt-${mediaType}`, accountId, checksum])).digest('hex')}`;
    const key = creativeObjectKey(accountId, id);
    const library = repository || new MySqlCreativeAssetRepository();
    const media = storage || getR2MediaStorage();
    const existing = await library.get(id, { accountId });
    if (!existing) {
      await media.putObject({ key, body: bytes, contentType, sizeBytes: bytes.length, metadata: { sha256: checksum } });
      const filename = `chatgpt-${mediaType}.${format}`;
      const saved = await library.saveOnConnection(library.db, {
        id, accountId, creatorIdentityKey: identityKey,
        jobId: id, attemptId: id, requestId: id, authorizationId: id, conversationId: id,
        agentId: 'chatgpt-mcp', type: mediaType, title: filename, filename,
        storageReference: `storage://${key}`,
        metadata: { assetType: 'uploaded', modality: mediaType, mimeType: contentType, filename },
      });
      if (saved?.id !== id) throw new Error('image_registration_failed');
    }
    return Response.json({ assetId: id }, { status: existing ? 200 : 201, headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return fail('image_import_unavailable', 503);
  }
}

export function handleMcpImageImport(request, options) {
  return handleMcpMediaImport(request, { ...options, kind: 'image' });
}

export function handleMcpVideoImport(request, options) {
  return handleMcpMediaImport(request, { ...options, kind: 'video' });
}
