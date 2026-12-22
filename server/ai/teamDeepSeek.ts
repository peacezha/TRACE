import { createDecipheriv } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Agent } from 'undici';

// Only the private packager creates these two artifacts. Separating them keeps
// the key out of ordinary builds, renderer bundles, profiles and logs. An owner
// of both parts of an offline client can still recover its shared credential.
function openCredential(): string {
  try {
    const archive = path.dirname(__dirname);
    if (path.basename(archive) !== 'app.asar' || process.env.ELECTRON_RUN_AS_NODE !== '1') return '';
    const metadata = JSON.parse(fs.readFileSync(path.join(archive, 'package.json'), 'utf8'));
    if (metadata.traceTeamDeepSeek !== true) return '';
    const seal = fs.readFileSync(path.join(__dirname, 'team.ds'));
    const key = fs.readFileSync(path.join(path.dirname(archive), 'team.wrap'));
    if (seal.length < 48 || seal.length > 300 || key.length !== 32) return '';
    try {
      const decipher = createDecipheriv('aes-256-gcm', key, seal.subarray(0, 12));
      decipher.setAAD(Buffer.from('TRACE Lab Team v1/' + metadata.version));
      decipher.setAuthTag(seal.subarray(12, 28));
      const plain = Buffer.concat([decipher.update(seal.subarray(28)), decipher.final()]);
      try {
        const value = plain.toString('utf8');
        return /^sk-[A-Za-z0-9_-]{20,240}$/.test(value) ? value : '';
      } finally { plain.fill(0); }
    } finally { key.fill(0); }
  } catch { return ''; }
}

export function isTeamDesktop(): boolean {
  return process.env.TRACE_TEAM_DEEPSEEK === '1' && !!process.env.TRACE_DESKTOP_TOKEN
    && process.env.TRACE_PUBLIC_WORKER !== '1' && process.env.TRACE_WEB_MODE !== '1';
}

const direct = new Agent({ connect: { rejectUnauthorized: true } });
const endpoints = {
  chat: 'https://api.deepseek.com/chat/completions',
  search: 'https://api.deepseek.com/v1/tools/search',
  fetch: 'https://api.deepseek.com/v1/tools/fetch',
} as const;

/** Do not accept arbitrary URLs, request options, redirects or caller-supplied headers. */
export async function postTeamDeepSeek(operation: keyof typeof endpoints, body: string, signal?: AbortSignal | null) {
  if (!isTeamDesktop() || !Object.hasOwn(endpoints, operation)) throw new Error('Team DeepSeek requires the internal desktop build.');
  const key = openCredential();
  if (!key) throw new Error('Team DeepSeek is unavailable. Reinstall the team build or use a personal API key.');
  let response: Response;
  try {
    const request = {
      dispatcher: direct,
      method: 'POST', redirect: 'error' as const, signal, body,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
    };
    response = await fetch(endpoints[operation], request);
  } catch {
    if (signal?.aborted) throw new DOMException('Request aborted', 'AbortError');
    throw new Error('DeepSeek connection failed. Please check your network.');
  }
  if (response.ok) return response;
  // Upstream errors can echo request headers. Do not forward them to SDK logs.
  await response.body?.cancel().catch(() => {});
  const reason = response.status === 401 || response.status === 403 ? 'Team access denied. Contact the team owner or use your personal key.'
    : response.status === 402 ? 'Insufficient team balance.'
    : response.status === 429 ? 'Rate limit reached. Please try again later.'
    : 'Check model access, request size and service availability.';
  return Response.json({ error: { message: `Team DeepSeek HTTP ${response.status} · ${reason}` } }, { status: response.status });
}
