// Optional release check. Read only manifests and their tiny config blobs.
// This does not run in the app and never requests any model weight layer.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { RUNTIME_VERSION } from '../electron/ollama-runtime.cjs';
import { requiresUpgrade } from '../electron/local-model-tags.mjs';

const catalog = JSON.parse(readFileSync(new URL('../electron/local-model-catalog.json', import.meta.url)));
async function metadata(resource, expected) {
  let failure;
  for (const host of ['registry.ollama.ai', 'registry.ollama.com', 'ollama.com']) {
    try {
      const res = await fetch('https://' + host + '/v2/library/' + resource, { signal: AbortSignal.timeout(14000) });
      if (!res.ok || Number(res.headers.get('content-length')) > 256 * 1024) {
        await res.body?.cancel();
        throw Error('Unexpected metadata response from ' + host + ' (' + res.status + ')');
      }
      const chunks = [];
      let length = 0;
      for await (const chunk of res.body) {
        length += chunk.byteLength;
        if (length > 256 * 1024) throw Error('Oversized registry metadata');
        chunks.push(chunk);
      }
      const buffer = Buffer.concat(chunks);
      if (expected && 'sha256:' + createHash('sha256').update(buffer).digest('hex') !== expected) {
        throw Error('Config digest mismatch');
      }
      return JSON.parse(buffer);
    } catch (error) { failure = error; }
  }
  throw failure;
}

async function check(item) {
  if (!/^[a-z0-9.-]+:[a-z0-9._-]+$/i.test(item.name)) throw Error('Expected an explicit official tag');
  const [family, tag] = item.name.split(':');
  const manifest = await metadata(family + '/manifests/' + tag);
  const { digest, size } = manifest.config;
  if (!/^sha256:[0-9a-f]{64}$/.test(digest) || !(size > 0 && size <= 256 * 1024)) throw Error('Invalid config descriptor');
  const config = await metadata(family + '/blobs/' + digest, digest);
  if (config.remote_host || config.remote_model || config.model_format !== 'gguf') throw Error('Expected a local GGUF model');
  const bytes = manifest.layers.reduce((sum, layer) => sum + layer.size, 0);
  const version = config.requires;
  if (bytes !== item.bytes || version !== item.minVersion || requiresUpgrade(RUNTIME_VERSION, item.minVersion)) {
    throw Error('Review catalog and runtime version. Registry reports ' + bytes + ' bytes and Ollama ' + version);
  }
  console.log(item.name, config.file_type, bytes, 'bytes, minimum Ollama', version);
}

const results = await Promise.allSettled(catalog.map(check));
results.forEach((result, i) => {
  if (result.status === 'rejected') {
    console.error(catalog[i].name, result.reason.message);
    process.exitCode = 1;
  }
});

