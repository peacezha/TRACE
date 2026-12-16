import { timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';
import { getWebApiService } from '../webapis/registry';

// The DSH child has its own credential. Never give it general desktop access
// or extend its permissions when adding another route under the same prefix.
const bridgePosts = new Set([
  '/api/bridge/exec', '/api/bridge/webapi',
  '/api/bridge/fs/list', '/api/bridge/fs/read', '/api/bridge/fs/write',
  '/api/bridge/fs/push', '/api/bridge/fs/pull',
  '/api/bridge/interaction/approval', '/api/bridge/interaction/questions',
]);
const bridgeReads = new Set([
  '/api/bridge/status', '/api/bridge/control/events', '/api/workflows', '/api/jobs/scheduler', '/api/jobs/events',
  '/api/skills', '/api/skills/search', '/api/skills/content', '/api/notify/config',
  '/api/webapis', '/api/webapis/tools',
]);

function allowsBridgeRoute(method: string, path: string): boolean {
  if (method === 'POST') return bridgePosts.has(path);
  if (method !== 'GET') return false;
  if (bridgeReads.has(path)) return true;
  const service = /^\/api\/webapis\/([a-z0-9][a-z0-9_-]*)$/.exec(path);
  return !!service && !!getWebApiService(service[1]);
}

export function isLocalBridgeRequest(req: Request, getToken?: () => string): boolean {
  const supplied = req.get('X-TRACE-Bridge');
  if (!getToken || !supplied || req.get('Origin')) return false;
  const address = req.socket.remoteAddress;
  if (address !== '127.0.0.1' && address !== '::1' && address !== '::ffff:127.0.0.1') return false;
  // The desktop middleware is mounted at /api, the web and route guards at /.
  if (!allowsBridgeRoute(req.method, req.baseUrl + req.path)) return false;
  const expected = Buffer.from(getToken());
  const actual = Buffer.from(supplied);
  return expected.length > 0 && actual.length === expected.length && timingSafeEqual(actual, expected);
}
