// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import BioFederatedHub from '../../components/BioFederatedHub';

const row = (id: string, sourceId: string, dataType: string, raw: unknown) => ({
  id, sourceId, dataType, raw, title: 'Record ' + id, sourceName: 'Source ' + sourceId,
  description: 'Abstract ' + id, tags: [], url: 'https://example.org/' + id,
});
const hits = [
  row('region', 'ensembl', '基因', { chromosome: '4', assembly_name: 'demo', start: 0, end: 12 }),
  row('alpha', 'uniprot', '蛋白', { primaryAccession: 'P1', length: 300 }),
  row('beta', 'uniprot', '蛋白', { primaryAccession: 'P2', length: 100 }),
  row('set', 'reactome', '通路', { exactType: 'Example' }),
  row('location', 'myvariant', '变异', { type: 'sample' }),
  row('molecule', 'chembl', '化合物', { molecular_weight: 123.4 }),
  row('sample', 'faidare', '植物/作物', { commonCropName: 'Example' }),
  row('first', 'europepmc', '文献', { doi: '10.1234/demo', pubYear: '2023', journalTitle: 'Demo' }),
  row('mirror', 'openalex', '文献', { doi: 'https://doi.org/10.1234/demo', publication_year: 2023 }),
  row('another', 'openalex', '文献', { doi: '10.1234/new', publication_year: 2024 }),
].map(h => h.dataType === '基因' ? { ...h, species: 'Example' } : h);

async function renderResults() {
  const onOpenFigure = vi.fn(), onAskAi = vi.fn(), onOpenWebPanel = vi.fn();
  const sources = [...new Set(hits.map(h => h.sourceId))].map(sourceId => ({
    sourceId, sourceName: 'Source ' + sourceId, ok: true,
    hitCount: hits.filter(h => h.sourceId === sourceId).length, durationMs: 10,
  }));
  const data = { hits, sources, totalHits: hits.length, durationMs: 23, facets: {
    databases: sources.map(s => ({ key: s.sourceName, count: s.hitCount })), species: [], dataTypes: [],
  } };
  const request = vi.fn(async (url: string, init: RequestInit) =>
    new Response(JSON.stringify(url.endsWith('/from-search') ? { id: 'chart' } : data)));
  vi.stubGlobal('fetch', request);
  render(<BioFederatedHub {...{ onOpenFigure, onAskAi, onOpenWebPanel }} />);
  fireEvent.change(screen.getByLabelText('生信全库联邦检索'), { target: { value: 'demo' } });
  fireEvent.click(screen.getByTestId('federated-search-submit'));
  await screen.findByTestId('bio-organic-dossier');
  return { request, onOpenFigure, onAskAi, onOpenWebPanel };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('database section explorer', () => {
  it('groups all seven topics and resets the drill-down on facet changes and on new results', async () => {
    const { onOpenWebPanel } = await renderResults();
    for (const name of ['基因与注释', '蛋白与结构', '通路与组学', '变异', '化合物', '物种与种质', '文献']) {
      const pane = screen.getByRole('region', { name });
      expect(within(pane).getByRole('group', { name: /图表$/ })).toBeInTheDocument();
    }
    fireEvent.click(screen.getByLabelText(/Record region，0–12 bp/));
    fireEvent.click(screen.getByText('原始记录'));
    expect(onOpenWebPanel).toHaveBeenCalledWith('https://example.org/region', 'Record region');
    fireEvent.click(screen.getByText('展开详情'));
    expect(screen.getByText('收起字段')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: /Source uniprot/ }));
    expect(screen.queryByText('清除选中')).toBeNull();
    expect(screen.queryByRole('region', { name: '基因与注释' })).toBeNull();
    fireEvent.click(screen.getByLabelText(/P1，300 aa/));
    expect(screen.queryByText('Record beta')).toBeNull();
    fireEvent.click(screen.getByTestId('federated-search-submit'));
    await screen.findByRole('region', { name: '文献' });
    expect(screen.queryByText('清除选中')).toBeNull();
  });

  it('deduplicates publication bars, keeps all corresponding sources and passes the selection to AI and Figure Studio', async () => {
    const { request, onAskAi, onOpenFigure } = await renderResults();
    fireEvent.click(screen.getByLabelText('2023，1 篇，查看 2 条记录'));
    expect(screen.getByText(/来源记录 · 1 篇文献，2 条记录/)).toBeInTheDocument();
    expect(screen.getByText('Abstract first')).toBeInTheDocument();
    expect(screen.getByText('Abstract mirror')).toBeInTheDocument();
    expect(screen.queryByText('Abstract another')).toBeNull();
    fireEvent.click(screen.getByText('AI 综合研判'));
    expect(onAskAi.mock.calls[0][0]).toContain('发表年份 / 2023');
    expect(onAskAi.mock.calls[0][0]).not.toContain('Record another');
    fireEvent.click(screen.getByText('在绘图工坊制图'));
    await waitFor(() => expect(onOpenFigure).toHaveBeenCalledWith('chart'));
    const payload = JSON.parse(String(request.mock.calls.at(-1)![1].body));
    expect(payload.rows.map((h: { id: string }) => h.id)).toEqual(['first', 'mirror']);
    expect(payload.rows[0]).not.toHaveProperty('raw');
    fireEvent.change(screen.getByLabelText('文献图表指标'), { target: { value: '1' } });
    expect(screen.queryByText('清除选中')).toBeNull();
    expect(screen.getByText(/来源记录 · 2 篇文献，3 条记录/)).toBeInTheDocument();
    fireEvent.click(screen.getByText('返回总览'));
    expect(screen.getByRole('region', { name: '化合物' })).toBeInTheDocument();
  });

  it('retains the same record selection in the comparison view and the exported CSV', async () => {
    await renderResults();
    const create = vi.fn((_file: Blob) => 'blob:local');
    vi.stubGlobal('URL', class extends URL { static createObjectURL = create; static revokeObjectURL = vi.fn(); });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    fireEvent.click(screen.getByLabelText(/P2，100 aa/));
    fireEvent.click(screen.getByText('对比表'));
    expect(screen.getByRole('table')).toHaveTextContent('Record beta');
    expect(screen.getByRole('table')).not.toHaveTextContent('Record alpha');
    fireEvent.click(screen.getByText('导出 CSV'));
    const reader = new FileReader();
    const csv = await new Promise<string>(resolve => {
      reader.onload = () => resolve(String(reader.result));
      reader.readAsText(create.mock.calls[0][0]);
    });
    expect(csv).toContain('Record beta');
    expect(csv).not.toContain('Record alpha');
  });
});
