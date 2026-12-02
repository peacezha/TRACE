import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearBioImageCache,
  fetchProxiedBioImage,
  isAllowedBioImageUrl,
  sanitizeSvgBuffer,
} from './imageProxy';

beforeEach(() => {
  clearBioImageCache();
});

describe('bio imageProxy allowlist, SSRF protection & SVG sanitization', () => {
  it('allows HTTPS URLs on authoritative bioinformatics image hosts', () => {
    expect(isAllowedBioImageUrl('https://cdn.rcsb.org/images/structures/4hhb_assembly-1.jpeg').ok).toBe(true);
    expect(isAllowedBioImageUrl('https://string-db.org/api/highres_image/network?identifiers=TP53&species=9606').ok).toBe(true);
    expect(isAllowedBioImageUrl('https://rest.kegg.jp/get/map04210/image').ok).toBe(true);
    expect(isAllowedBioImageUrl('https://reactome.org/ContentService/exporter/diagram/R-HSA-109581.png').ok).toBe(true);
    expect(isAllowedBioImageUrl('https://www.ebi.ac.uk/chembl/api/data/image/CHEMBL25.svg').ok).toBe(true);
  });

  it('rejects non-HTTPS, private/loopback IPs, credentials, and unapproved domains', () => {
    expect(isAllowedBioImageUrl('http://cdn.rcsb.org/images/structures/4hhb_assembly-1.jpeg').ok).toBe(false);
    expect(isAllowedBioImageUrl('https://127.0.0.1/secret.png').ok).toBe(false);
    expect(isAllowedBioImageUrl('https://localhost:8080/a.png').ok).toBe(false);
    expect(isAllowedBioImageUrl('https://evil.example.com/phish.png').ok).toBe(false);
    expect(isAllowedBioImageUrl('https://user:pass@cdn.rcsb.org/a.png').ok).toBe(false);
  });

  it('blocks SSRF redirects to unapproved hosts', async () => {
    const fakeFetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      url: 'http://169.254.169.254/latest/meta-data/',
      headers: new Headers({ 'content-type': 'image/png' }),
      arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
    })) as unknown as typeof fetch;

    const res = await fetchProxiedBioImage('https://rest.kegg.jp/get/map04210/image', fakeFetch);
    expect(res.ok).toBe(false);
    if (res.ok === false) {
      expect(res.status).toBe(403);
    }
  });

  it('sanitizes scripts and inline event handlers inside SVG responses', async () => {
    const unsafeSvg = '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>evil()</script><a href="javascript:alert(2)"><rect width="10" height="10"/></a></svg>';
    const clean = sanitizeSvgBuffer(Buffer.from(unsafeSvg, 'utf8')).toString('utf8');
    expect(clean).not.toContain('<script');
    expect(clean).not.toContain('onload=');
    expect(clean).not.toContain('javascript:');
    expect(clean).toContain('<rect width="10" height="10"/>');

    const fakeFetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      url: 'https://www.ebi.ac.uk/chembl/api/data/image/CHEMBL25.svg',
      headers: new Headers({ 'content-type': 'image/svg+xml' }),
      arrayBuffer: async () => Buffer.from(unsafeSvg, 'utf8'),
    })) as unknown as typeof fetch;

    const res = await fetchProxiedBioImage('https://www.ebi.ac.uk/chembl/api/data/image/CHEMBL25.svg', fakeFetch);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.contentType).toBe('image/svg+xml');
      const body = res.buffer.toString('utf8');
      expect(body).not.toContain('<script');
      expect(body).not.toContain('onload=');
    }
  });

  it('rejects non-image HTML error pages returned with HTTP 200', async () => {
    const fakeFetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      url: 'https://rest.kegg.jp/get/map99999/image',
      headers: new Headers({ 'content-type': 'text/html; charset=utf-8' }),
      arrayBuffer: async () => Buffer.from('<html>not found</html>', 'utf8'),
    })) as unknown as typeof fetch;

    const res = await fetchProxiedBioImage('https://rest.kegg.jp/get/map99999/image', fakeFetch);
    expect(res.ok).toBe(false);
    if (res.ok === false) {
      expect(res.status).toBe(415);
    }
  });
});
