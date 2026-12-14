import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DATA_ROOT } from '../paths';
import { figureStudioRoot, figureUploadsDir, loadFigureProjects, saveFigureProjects } from './figureStore';
import { buildSearchFigure, registerSearchFigureRoute } from './searchFigure';

vi.mock('../paths', async importOriginal => {
  const original = await importOriginal<typeof import('../paths')>();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'trace-search-chart-'));
  return { ...original, DATA_ROOT: root, dataPath: (...parts: string[]) => path.join(root, ...parts) };
});

const app = express();
app.use(express.json());
registerSearchFigureRoute(app);
const server = app.listen(0, '127.0.0.1');
let endpoint = '';
beforeAll(async () => {
  if (!server.listening) await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing test port');
  endpoint = 'http://127.0.0.1:' + address.port + '/api/figure-studio/from-search';
});
afterAll(async () => {
  server.close();
  await once(server, 'close');
  if (path.dirname(DATA_ROOT) === os.tmpdir() && path.basename(DATA_ROOT).startsWith('trace-search-chart-')) {
    fs.rmSync(DATA_ROOT, { recursive: true, force: true, maxRetries: 3 });
  }
});
const post = (body: unknown) => fetch(endpoint, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});
const data = {
  query: 'sample', totalHits: 12, failedSources: 1,
  rows: ['Archive A', 'Archive A', 'B'].map((sourceName, i) => ({
    id: 'entry-' + i, sourceName, title: '=1+1', description: '标题, "原文"\n注释', dataType: '文献', score: -2,
  })),
};

describe('database selection to editable Figure Studio chart', () => {
  it('plots row counts at a common linear scale and labels incomplete coverage', () => {
    const project = buildSearchFigure(data);
    const bars = project.items.filter(item => item.kind === 'shape' && ['Archive A', 'B'].includes(item.name));
    expect(bars.map(bar => bar.width)).toEqual([720, 360]);
    expect(project.items.some(item => item.kind === 'text' && item.text.includes('3 / 12') && item.text.includes('请求失败'))).toBe(true);
    expect(project.items.every(item => item.y >= 0 && item.y + item.height <= project.artboard.height)).toBe(true);
  });
  it('adds a separate project and only the selected CSV rows, ignoring file paths from clients', async () => {
    const old = loadFigureProjects()[0];
    const response = await post({ ...data, path: '../client.csv', rows: data.rows.map(row => ({ ...row, raw: 'private' })) });
    expect(response.status).toBe(201);
    const { id } = await response.json();
    const projects = loadFigureProjects();
    expect(projects.find(p => p.id === old.id)).toEqual(old);
    const ds = projects.find(p => p.id === id)!.dataSources[0];
    expect(path.dirname(ds.path)).toBe(figureUploadsDir());
    expect(ds.rowCountHint).toBe(3);
    expect(ds.previewRows?.[0][0]).toBe("'=1+1");
    const csv = fs.readFileSync(ds.path, 'utf8');
    expect(csv.split('\n')).toHaveLength(4);
    expect(csv).not.toContain('private');
    expect(csv).toContain('标题, ""原文"" 注释');
    expect(csv).toContain(',-2,');
  });
  it('rejects empty selections and rolls back data files when the store cannot be read', async () => {
    const before = fs.readdirSync(figureUploadsDir());
    expect((await post({ ...data, rows: [] })).status).toBe(400);
    const saved = loadFigureProjects();
    try {
      const file = path.join(figureStudioRoot(), 'projects.json');
      fs.writeFileSync(file, 'invalid');
      expect((await post(data)).status).toBe(500);
      expect(fs.readFileSync(file, 'utf8')).toBe('invalid');
      expect(fs.readdirSync(figureUploadsDir())).toEqual(before);
    } finally {
      saveFigureProjects(saved);
    }
  });
});
