// @vitest-environment jsdom
import { describe, it, expect, afterEach } from 'vitest';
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
