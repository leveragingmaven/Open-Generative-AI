const DEFAULT_CREATOR_OS_ORIGIN = 'https://create.mavensync.space';

export function creatorOsOrigin(request, env = process.env) {
  if (env.NODE_ENV === 'production') {
    return (env.CREATOR_OS_ORIGIN || DEFAULT_CREATOR_OS_ORIGIN).trim();
  }

  return (env.APP_URL || new URL(request.url).origin).trim();
}

export function isCreatorOsBrowserOrigin(request, env = process.env) {
  // Production uses the same server-configured public origin as the SSO
  // redirect. Neither the internal Next.js URL nor forwarded headers can
  // authorize a browser request through the reverse proxy.
  const origin = request.headers.get('origin');
  if (!origin) return false;
  try {
    const expected = new URL(creatorOsOrigin(request, env));
    return (expected.protocol === 'https:' || expected.protocol === 'http:') && origin === expected.origin;
  } catch {
    return false;
  }
}
