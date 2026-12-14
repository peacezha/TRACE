// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import DataResultVisualizer, { humanizeValue } from './DataResultVisualizer';

afterEach(cleanup);

describe('DataResultVisualizer 零纯文本 JSON 可视化引擎', () => {
  it('humanizeValue 优雅展开嵌套生物对象，不输出原始 JSON 花括号', () => {
    expect(humanizeValue({ scientificName: 'Homo sapiens', taxonId: 9606 })).toBe('Homo sapiens');
    expect(humanizeValue({ recommendedName: { fullName: { value: 'Cellular tumor antigen p53' } } })).toBe('Cellular tumor antigen p53');
    expect(humanizeValue({ chr: '17', start: 7668421, end: 7687538 })).toBe('chr17:7,668,421-7,687,538');
  });

  it('Ensembl 基因坐标对象渲染 SVG 基因组定位图谱与结构化字段卡，不输出纯 JSON', () => {
    const { container } = render(
      <DataResultVisualizer
        title="Ensembl · TP53"
        data={{
          id: 'ENSG00000141510',
          display_name: 'TP53',
          biotype: 'protein_coding',
          seq_region_name: '17',
          start: 7668421,
          end: 7687538,
          strand: -1,
          assembly_name: 'GRCh38',
          Exon: [
            { id: 'E1', start: 7687377, end: 7687538 },
            { id: 'E2', start: 7676521, end: 7676622 },
          ],
        }}
      />,
    );

    expect(screen.getByTestId('viz-genomic-track')).toBeInTheDocument();
    expect(screen.getByText(/chr17/)).toBeInTheDocument();
    expect(screen.getByText(/2 外显子/)).toBeInTheDocument();
    expect(container.querySelector('pre')).toBeNull();
  });

  it('UniProt / AlphaFold 蛋白结构渲染蛋白视图、pLDDT 仪表与结构域轨道', () => {
    render(
      <DataResultVisualizer
        title="AlphaFold · P04637"
        data={{
          primaryAccession: 'P04637',
          entryType: 'UniProtKB reviewed (Swiss-Prot)',
          proteinDescription: { recommendedName: { fullName: { value: 'Cellular tumor antigen p53' } } },
          organism: { scientificName: 'Homo sapiens' },
          sequence: { length: 393, molWeight: 43653 },
          globalMetricValue: 86.4,
          features: [
            { type: 'Domain', description: 'p53 DNA-binding domain', location: { start: { value: 102 }, end: { value: 292 } } },
          ],
        }}
      />,
    );

    const card = screen.getByTestId('viz-protein-card');
    expect(card.textContent).toContain('P04637');
    expect(card.textContent).toContain('Swiss-Prot 已审校');
    expect(card.textContent).toContain('86.4');
    expect(card.textContent).toContain('p53 DNA-binding domain');
  });

  it('PubChem / ChEMBL 化合物渲染分子式下标、Lipinski 成药性徽章与 SMILES 条', () => {
    render(
      <DataResultVisualizer
        title="PubChem · Aspirin"
        data={{
          PropertyTable: {
            Properties: [
              {
                CID: 2244,
                Title: 'Aspirin',
                MolecularFormula: 'C9H8O4',
                MolecularWeight: 180.16,
                XLogP: 1.2,
                HBondDonorCount: 1,
                HBondAcceptorCount: 4,
                TPSA: 63.6,
                CanonicalSMILES: 'CC(=O)OC1=CC=CC=C1C(=O)O',
              },
            ],
          },
        }}
      />,
    );

    const card = screen.getByTestId('viz-compound-card');
    expect(card.textContent).toContain('Aspirin');
    expect(card.textContent).toContain('CID 2244');
    expect(card.textContent).toContain('MW 180.2');
    expect(card.textContent).toContain('CC(=O)OC1=CC=CC=C1C(=O)O');
  });

  it('KEGG 纯文本平文件自动解析为结构化卡片与通路表，不回退 raw pre', () => {
    const keggText = [
      'ENTRY       hsa04210          Pathway',
      'NAME        Apoptosis - Homo sapiens (human)',
      'DEFINITION  Programmed cell death signaling pathway',
      'PATHWAY     map04210  Apoptosis',
      '            map04115  p53 signaling pathway',
      '///',
    ].join('\n');

    const { container } = render(
      <DataResultVisualizer title="KEGG · hsa04210" text={keggText} />,
    );

    expect(container.textContent).toContain('Apoptosis - Homo sapiens (human)');
    expect(container.textContent).toContain('map04115');
    expect(container.querySelector('pre')).toBeNull();
  });

  it('Watkins PAV 泛基因组结果渲染 SVG 环形图，切换到 JSON 页签才展示语法高亮源码', () => {
    const { container } = render(
      <DataResultVisualizer
        title="askWheat · Lr34 PAV"
        data={{ gene_id: 'TraesCS7D02G080300', present: 680, absent: 147 }}
      />,
    );

    expect(container.querySelector('svg[role="img"]')).not.toBeNull();
    expect(container.textContent).toContain('680');
    expect(container.textContent).toContain('147');
    expect(container.querySelector('.trace-code-block')).toBeNull();

    // 显式点击 JSON 页签后显示语法高亮 JSON
    fireEvent.click(within(container).getByRole('button', { name: 'JSON' }));
    const jsonBlock = container.querySelector('.trace-code-block');
    expect(jsonBlock).not.toBeNull();
    expect(jsonBlock?.querySelector('.trace-syn-fn')).not.toBeNull();
  });

  it('数据更新时自动切回可视化页签，不会停留在上一次的 JSON 视图', () => {
    const { rerender, container } = render(
      <DataResultVisualizer title="Query 1" data={{ symbol: 'TP53', count: 1 }} />,
    );
    fireEvent.click(within(container).getByRole('button', { name: 'JSON' }));
    expect(container.querySelector('.trace-code-block')).not.toBeNull();

    rerender(<DataResultVisualizer title="Query 2" data={{ symbol: 'BRCA1', count: 2 }} />);
    expect(container.querySelector('.trace-code-block')).toBeNull();
    expect(screen.getByTestId('viz-structured-properties')).toBeInTheDocument();
  });
});

describe('单库与 MCP 结果概览', () => {
  const table = () => within(screen.getByRole('table'));

  it('从嵌套结果取完整记录，按字段精确筛选，同时保留接口报告的总数', () => {
    render(<DataResultVisualizer compact data={{
      total_hits: 99,
      payload: { body: { search: { hits: [
        { id: 'A1', source: { name: 'Plant' }, organism: { scientificName: 'Rice' } },
        { id: 'A2', source: { name: 'Plant' }, organism: { scientificName: 'Wheat' } },
        { id: 'A3', source: { name: 'Plant Extended' }, organism: { scientificName: 'Rice' } },
      ] } } },
    }} />);
    expect(screen.getByText('99')).toBeInTheDocument();
    expect(screen.getByText(/本次返回 3 条/)).toBeInTheDocument();
    const summary = screen.getByLabelText('汇总方式');
    const bySpecies = within(summary).getByRole('option', { name: /学名/ }) as HTMLOptionElement;
    fireEvent.change(summary, { target: { value: bySpecies.value } });
    const filter = screen.getByRole('button', { name: '筛选 Rice，2 条' });
    fireEvent.click(filter);
    expect(table().queryByText('A2')).toBeNull();
    expect(table().getByText('A3')).toBeInTheDocument();
    expect(screen.getByText('已筛选 2 / 3 条')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '表格 (3)' }));
    expect(table().getAllByRole('row')).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: /清除筛选/ }));
    expect(table().getAllByRole('row')).toHaveLength(4);
  });

  it('切换结果集不会复用上一个表的筛选，并保留联结子记录的来源', () => {
    render(<DataResultVisualizer data={{
      sources: [
        { source: 'One', records: [{ id: 'a' }, { id: 'b' }] },
        { source: 'OnePlus', records: [{ id: 'c' }] },
      ],
      references: ['ref'],
    }} />);
    fireEvent.click(screen.getByRole('button', { name: '筛选 One，2 条' }));
    expect(table().queryByText('c')).toBeNull();
    const switcher = screen.getByLabelText('切换结果集');
    const destination = within(switcher).getByRole('option', { name: /References/ }) as HTMLOptionElement;
    fireEvent.change(switcher, { target: { value: destination.value } });
    expect(table().getByText('ref')).toBeInTheDocument();
    expect(screen.queryByText(/已筛选/)).toBeNull();
  });

  it('支持简单值列表、MCP 代码块、列表式文本和真正的空结果', () => {
    const { rerender } = render(<DataResultVisualizer text={'```json\n["A", "A", "B"]\n```'} />);
    fireEvent.click(screen.getByRole('button', { name: '筛选 A，2 条' }));
    expect(table().getAllByText('A')).toHaveLength(2);
    expect(table().queryByText('B')).toBeNull();
    rerender(<DataResultVisualizer text={'- ID123\n- ID456'} />);
    fireEvent.click(screen.getByRole('button', { name: '筛选 ID456' }));
    expect(table().queryByText('ID123')).toBeNull();
    rerender(<DataResultVisualizer data={{ results: [] }} />);
    expect(screen.getByText('本次查询未返回记录')).toBeInTheDocument();
    expect(screen.queryByText(/已筛选/)).toBeNull();
  });

  it('单个对象按字段类型查看，坐标数值不会被解释成占比，零和 false 不丢失', () => {
    const { container } = render(<DataResultVisualizer data={{
      offsets: { start: 1, end: 500 }, readCount: 0, reviewed: false, p: 0.000001,
    }} />);
    expect(container.querySelector('svg[role="img"]')).toBeNull();
    expect(table().getByText('否')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '筛选 数值，4 个字段' }));
    expect(table().queryByText('否')).toBeNull();
    expect(table().getByText('0')).toBeInTheDocument();
    expect(table().getByText('0.000001')).toBeInTheDocument();
    expect(table().getByText('offsets.start')).toBeInTheDocument();
  });

  it('数值排名包含负值和零，缺失值不会变成零，重复名称仍精确联动到单行', () => {
    render(<DataResultVisualizer data={[
      { id: 1, name: 'A', score: -2 }, { id: 2, name: 'A', score: 0 }, { id: 3, name: 'B', score: null },
    ]} />);
    const rank = screen.getByRole('group', { name: /匹配分排名/ });
    const buttons = within(rank).getAllByRole('button');
    expect(buttons).toHaveLength(2);
    expect(buttons[0]).toHaveTextContent('0');
    fireEvent.click(buttons[1]);
    expect(table().getByText('-2')).toBeInTheDocument();
    expect(table().queryByText('0')).toBeNull();
  });

  it('表格可翻到第 120 条之后，并能按后续记录才有的字段筛选', () => {
    const rows = Array.from({ length: 125 }, (_, i) => i === 124
      ? { id: `id-${i}`, extra: 'rare' } : { id: `id-${i}` });
    render(<DataResultVisualizer data={rows} />);
    fireEvent.click(screen.getByRole('button', { name: '展开表格 →' }));
    fireEvent.click(screen.getByText('下一页'));
    fireEvent.click(screen.getByText('下一页'));
    expect(table().getByText('id-124')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('筛选表格行'), { target: { value: 'rare' } });
    expect(table().getAllByRole('row')).toHaveLength(2);
    expect(table().getByText('id-124')).toBeInTheDocument();
  });

  it('按 UID 顺序识别 NCBI 汇总并准确聚合长尾，不将重复的 UID 索引作为独立结果集', () => {
    const uids = Array.from({ length: 12 }, (_, i) => String(101 - i));
    const result = { uids, ...Object.fromEntries(uids.map(id => [id, { category: `class-${id}` }])) };
    render(<DataResultVisualizer data={{ result }} />);
    expect(screen.queryByLabelText('切换结果集')).toBeNull();
    expect(table().getAllByRole('row')[1]).toHaveTextContent('101');
    fireEvent.click(screen.getByRole('button', { name: '筛选 其余 5 类，5 条' }));
    expect(table().getAllByRole('row')).toHaveLength(6);
    expect(table().getByText('90')).toBeInTheDocument();
  });

  it('列名与二维矩阵配对，稀疏字段按非空行统计，点击后只导出命中的原值', async () => {
    render(<DataResultVisualizer data={{
      columns: ['id', 'assay', 'note'],
      rows: [['X', 0, 'a,b'], ['Y', null, 'skip'], ['Z', false, 'quote "ok"']],
    }} />);
    fireEvent.click(screen.getByRole('button', { name: '筛选 Assay，2 条' }));
    expect(table().getAllByRole('row')).toHaveLength(3);
    const link = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const realUrl = globalThis.URL;
    const makeUrl = vi.fn((_blob: Blob) => 'blob:local');
    vi.stubGlobal('URL', class extends realUrl {
      static createObjectURL = makeUrl;
      static revokeObjectURL = vi.fn();
    });
    vi.useFakeTimers();
    try {
      fireEvent.click(screen.getByText('导出筛选结果 CSV'));
      expect(link).toHaveBeenCalledOnce();
      vi.runAllTimers();
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
      link.mockRestore();
    }
    const csv = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = reject;
      reader.readAsText(makeUrl.mock.calls[0][0]);
    });
    expect(csv).toContain('"X","0","a,b"');
    expect(csv).toContain('"Z","false","quote ""ok""' + '"');
    expect(csv).not.toContain('skip');
  });

  it('TSV 超过 300 行保留末行、空列与原始文本', () => {
    const text = ['id\tlabel\tnote', ...Array.from({ length: 310 }, (_, i) => `id-${i}\tlabel-${i}\t`)].join('\n');
    render(<DataResultVisualizer text={text} />);
    expect(screen.getByText(/本次返回 310 条/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('筛选表格行'), { target: { value: 'label-309' } });
    expect(table().getByText('id-309')).toBeInTheDocument();
    expect(table().getByText('Note')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '原文' }));
    expect(document.querySelector('pre code')?.textContent).toEqual(text);
  });
});
