import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Express } from 'express';
import { z } from 'zod';
import { countSearchSources, searchResultsCsv, type SearchFigureInput } from '../../shared/searchResultTable';
import type { CanvasItem, FigureProject } from '../../shared/figureStudio';
import { createDefaultFigureProject, figureUploadsDir, inspectLocalDataFile, upsertFigureProject } from './figureStore';

const inputSchema = z.object({
  query: z.string().trim().min(1).max(2000),
  totalHits: z.number().int().nonnegative(),
  failedSources: z.number().int().nonnegative(),
  rows: z.array(z.object({
    id: z.string().max(1000),
    title: z.string().max(4000),
    subtitle: z.string().max(4000).optional(),
    sourceName: z.string().trim().min(1).max(160),
    dataType: z.string().max(120),
    species: z.string().max(500).optional(),
    score: z.number().finite().optional(),
    description: z.string().max(8000),
    url: z.string().max(4000).optional(),
  })).min(1).max(500),
}).refine(value => value.rows.length <= value.totalHits);

function shorten(text: string, max: number) {
  const visible = Array.from(text.replace(/\s+/g, ' '));
  return visible.length > max ? visible.slice(0, max - 1).join('') + '…' : visible.join('');
}

/** Native text and shape objects remain editable when exported. Counts
 * describe exactly the rows in the attached CSV, including any facet filters. */
export function buildSearchFigure(input: SearchFigureInput): FigureProject {
  const { query, rows, totalHits, failedSources } = input;
  const groups = countSearchSources(rows);
  const project = createDefaultFigureProject('检索分布 · ' + shorten(query, 50));
  const { items, artboard } = project;
  const step = Math.min(82, Math.max(44, Math.floor(430 / groups.length)));
  const plotHeight = step * groups.length;
  artboard.height = Math.max(380, plotHeight + 238);
  artboard.presetId = 'custom';
  artboard.label = '数据库命中分布';
  project.journalStyle = 'okabe-ito';
  function base(name: string, x: number, y: number, width: number, height: number) {
    return { id: 'item-' + randomUUID(), name, x, y, width, height, rotation: 0, opacity: 1, zIndex: items.length };
  }
  function label(text: string, x: number, y: number, width: number, fontSize: number, strong = false, right = false) {
    items.push({ ...base(text, x, y, width, fontSize + 14), kind: 'text', text, fontSize,
      fontFamily: 'Arial, sans-serif', fontWeight: strong ? 'bold' : 'normal',
      color: strong ? '#122E42' : '#304C61', align: right ? 'right' : 'left', padding: 0 });
  }
  function rect(name: string, x: number, y: number, width: number, height: number, fill: string) {
    const item: CanvasItem = { ...base(name, x, y, width, height), kind: 'shape', variant: 'rect', fill,
      stroke: 'transparent', strokeWidth: 0 };
    items.push(item);
  }
  label('各数据库命中分布', 62, 34, 1030, 34, true);
  label(shorten(query, 34) + '   ·   ' + rows.length + ' 条记录   /   ' + groups.length + ' 个来源', 64, 88, 1075, 20);
  rect('分隔线', 64, 139, 1072, 2, '#CEDDE5');
  const top = Math.round((artboard.height - 230 - plotHeight) / 2) + 151;
  groups.forEach(({ sourceName, hitCount }, index) => {
    const center = top + index * step + Math.round(step / 2);
    const width = 720 * hitCount / groups[0].hitCount;
    label(shorten(sourceName, 23), 28, center - 17, 264, 19, false, true);
    rect(sourceName, 312, center - 12, width, 24, '#0072B2');
    label(String(hitCount), 326 + width, center - 17, 110, 20, true);
  });
  rect('注释分隔线', 64, artboard.height - 72, 1072, 1, '#CEDDE5');
  const note = rows.length < totalHits ? '已筛选 ' + rows.length + ' / ' + totalHits + ' 条' : '本次检索返回的记录';
  label(note + '，按来源计数，跨库记录未去重。' + (failedSources ? '有 ' + failedSources + ' 个来源未响应或请求失败。' : ''),
    64, artboard.height - 56, 1080, 17);
  return project;
}

export function createSearchFigure(input: SearchFigureInput) {
  const project = buildSearchFigure(input);
  const filename = 'biohub-' + randomUUID() + '.csv';
  const filePath = path.join(figureUploadsDir(), filename);
  fs.writeFileSync(filePath, searchResultsCsv(input.rows), { flag: 'wx', mode: 0o600 });
  try {
    const label = Array.from(input.query.replace(/[^\p{L}\p{N}._-]+/gu, '-')).slice(0, 26).join('');
    const dataset = inspectLocalDataFile(filePath, 'BioHub-' + label + '.csv');
    project.dataSources = [{ ...dataset, rowCountHint: input.rows.length }];
    return upsertFigureProject(project, null);
  } catch (error) {
    fs.rmSync(filePath, { force: true });
    throw error;
  }
}

export function registerSearchFigureRoute(app: Express) {
  app.post('/api/figure-studio/from-search', (req, res) => {
    const parsed = inputSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: '无法读取检索结果，请选择 1 至 500 条有效记录。' });
      return;
    }
    try {
      const project = createSearchFigure(parsed.data);
      res.status(201).json({ id: project.id });
    } catch {
      res.status(500).json({ error: '无法保存图稿和数据表，请检查画板存储及可用空间。' });
    }
  });
}
