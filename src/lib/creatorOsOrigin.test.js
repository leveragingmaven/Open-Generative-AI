import assert from 'node:assert/strict';
import test from 'node:test';
import { isCreatorOsBrowserOrigin } from './creatorOsOrigin.js';

const production = { NODE_ENV: 'production' };
const liveOrigin = 'https://create.mavensync.space';

function proxyRequest(origin, headers = {}) {
  return new Request('http://creator-os:3000/api/projects/test/content-batch', {
    method: 'POST',
    headers: {
      'x-forwarded-host': 'create.mavensync.space',
      'x-forwarded-proto': 'https',
      ...(origin === undefined ? {} : { origin }),
      ...headers,
    },
  });
}

test('accepts the Creator OS public HTTPS origin through the production HTTP proxy', () => {
  const request = proxyRequest(liveOrigin);
  assert.notEqual(new URL(request.url).origin, liveOrigin);
  assert.equal(isCreatorOsBrowserOrigin(request, production), true);
});

test('rejects absent, foreign, and internal origins even with spoofed forwarding', () => {
  const spoofed = {
    host: 'foreign.example',
    forwarded: 'host=foreign.example;proto=https',
    'x-forwarded-host': 'foreign.example',
    'x-forwarded-proto': 'https',
  };
  for (const origin of [undefined, 'null', 'https://foreign.example', 'http://creator-os:3000', 'http://create.mavensync.space']) {
    assert.equal(isCreatorOsBrowserOrigin(proxyRequest(origin, spoofed), production), false);
  }
  assert.equal(isCreatorOsBrowserOrigin(proxyRequest(liveOrigin, spoofed), production), true);
});

test('honors the configured public origin without allowing other domains', () => {
  const env = { ...production, CREATOR_OS_ORIGIN: 'https://studio.example.test/' };
  assert.equal(isCreatorOsBrowserOrigin(proxyRequest('https://studio.example.test'), env), true);
  assert.equal(isCreatorOsBrowserOrigin(proxyRequest(liveOrigin), env), false);
  assert.equal(isCreatorOsBrowserOrigin(proxyRequest(liveOrigin), { ...env, CREATOR_OS_ORIGIN: '*' }), false);
});
