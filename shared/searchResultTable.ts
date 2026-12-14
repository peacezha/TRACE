import type { DossierHitLike } from './bioDossier';
import type { FederatedSearchResponse } from './federatedSearch';

// Keep imported datasets small and independent of provider-specific raw payloads.
export type SearchRow = Pick<DossierHitLike, 'id' | 'title' | 'sourceName' | 'dataType' | 'url' | 'species' | 'score' | 'description' | 'subtitle'>;
export interface SearchFigureInput {
  query: string;
  rows: SearchRow[];
  totalHits: number;
  failedSources: number;
}

export function searchFigureInput(result: FederatedSearchResponse, hits: DossierHitLike[]): SearchFigureInput {
  return {
    query: result.query,
    totalHits: result.totalHits,
    failedSources: result.sources.filter(source => !source.ok).length,
    rows: hits.map(({ id, title, subtitle, sourceName, dataType, species, score, description, url }) =>
      ({ id, title, subtitle, sourceName, dataType, species, score, description, url })),
  };
}

export function countSearchSources(hits: Pick<SearchRow, 'sourceName'>[]) {
  const counts = new Map<string, number>();
  for (const { sourceName } of hits) counts.set(sourceName, (counts.get(sourceName) ?? 0) + 1);
  return Array.from(counts, ([sourceName, hitCount]) => ({ sourceName, hitCount }))
    .sort((a, b) => b.hitCount - a.hitCount || a.sourceName.localeCompare(b.sourceName, 'en'));
}

// Cells originate from external databases. Preserve numeric scores, keep
// formulas inert in spreadsheets and one physical line per record for preview.
function csvCell(value?: number | string) {
  if (typeof value === 'number') return String(value);
  const text = (value ?? '').replace(/[\r\n\t\0]+/g, ' ').trim();
  return '"' + (/^[=+@-]/.test(text) ? "'" : '') + text.replace(/"/g, '""') + '"';
}

export function searchResultsCsv(hits: SearchRow[]) {
  const rows = hits.map(h =>
    [h.title, h.subtitle, h.dataType, h.sourceName, h.species, h.score, h.description, h.url, h.id].map(csvCell).join(','));
  return '\uFEFFTitle,Subtitle,DataType,Database,Species,Score,Description,URL,RecordID\n' + rows.join('\n');
}
