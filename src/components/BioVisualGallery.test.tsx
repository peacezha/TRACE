// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import BioVisualGallery, {
  type FederatedAnalytics,
  type FederatedPortalWindow,
  type FederatedVisualAsset,
} from './BioVisualGallery';

afterEach(cleanup);

const SAMPLE_ASSETS: FederatedVisualAsset[] = [
  {
    id: 'pdb-3d:4HHB',
    kind: 'structure_3d',
    title: 'PDB 4HHB · 3D 晶体结构',
    subtitle: 'Hemoglobin',
    sourceName: 'RCSB PDB',
    imageUrl: '/api/webapis/image-proxy?url=https%3A%2F%2Fcdn.rcsb.org%2Fimages%2Fstructures%2F4hhb_assembly-1.jpeg',
    directImageUrl: 'https://cdn.rcsb.org/images/structures/4hhb_assembly-1.jpeg',
    interactiveUrl: 'https://www.rcsb.org/3d-view/4HHB',
    interactiveLabel: '打开 Mol* 3D 视窗',
    tags: ['PDB', '4HHB'],
  },
  {
    id: 'string-ppi:TP53',
    kind: 'ppi_network',
    title: 'TP53 · STRING 蛋白互作网络 (PPI)',
    subtitle: 'NCBI TaxID 9606',
    sourceName: 'STRING-db',
    imageUrl: '/api/webapis/image-proxy?url=https%3A%2F%2Fstring-db.org%2Fapi%2Fhighres_image%2Fnetwork%3Fidentifiers%3DTP53',
    directImageUrl: 'https://string-db.org/api/highres_image/network?identifiers=TP53',
    interactiveUrl: 'https://string-db.org/cgi/network?identifiers=TP53',
    interactiveLabel: '打开 STRING 交互网络',
  },
];

const SAMPLE_PORTALS: FederatedPortalWindow[] = [
  {
    id: 'portal-rcsb-4HHB',
    label: 'RCSB Mol* 3D (4HHB)',
    category: '3D 结构',
    description: '交互式旋转蛋白三维晶体结构',
    url: 'https://www.rcsb.org/3d-view/4HHB',
  },
];

const SAMPLE_ANALYTICS: FederatedAnalytics = {
  publicationTimeline: [
    { year: '2022', count: 2, citations: 120 },
    { year: '2023', count: 4, citations: 340 },
    { year: '2024', count: 3, citations: 210 },
  ],
  topCitedPapers: [
    { title: 'TP53 structural landscape', year: '2023', citations: 340, source: 'Europe PMC', url: 'https://europepmc.org/article/MED/123' },
  ],
  compoundProperties: [
    { id: 'CHEMBL25', name: 'ASPIRIN', mw: 180.2, logP: 1.31, maxPhase: 4, formula: 'C9H8O4', url: 'https://www.ebi.ac.uk/chembl/compound_report_card/CHEMBL25/' },
    { id: 'CHEMBL941', name: 'IMATINIB', mw: 493.6, logP: 4.59, maxPhase: 4, formula: 'C29H31N7O' },
  ],
  proteinLengths: [
    { accession: 'P04637', name: 'Cellular tumor antigen p53', length: 393, reviewed: true, pdbCount: 48, url: 'https://www.uniprot.org/uniprotkb/P04637' },
  ],
};

describe('BioVisualGallery scientific imagery, lightbox & analytics dashboard', () => {
  it('renders portal launchers, image cards, category filters, and zoomable lightbox', () => {
    const onOpenWebPanel = vi.fn();
    render(
      <BioVisualGallery
        query="TP53"
        visualGallery={SAMPLE_ASSETS}
        portalLinks={SAMPLE_PORTALS}
        analytics={SAMPLE_ANALYTICS}
        onOpenWebPanel={onOpenWebPanel}
      />,
    );

    // Portal launcher works
    fireEvent.click(screen.getByText('RCSB Mol* 3D (4HHB)'));
    expect(onOpenWebPanel).toHaveBeenCalledWith('https://www.rcsb.org/3d-view/4HHB', 'RCSB Mol* 3D (4HHB)');

    // Both cards rendered initially
    expect(screen.getByTestId('bio-visual-card-structure_3d')).toBeInTheDocument();
    expect(screen.getByTestId('bio-visual-card-ppi_network')).toBeInTheDocument();

    // Filter to 3D 结构 only
    fireEvent.click(screen.getByRole('tab', { name: /3D 结构/ }));
    expect(screen.getByTestId('bio-visual-card-structure_3d')).toBeInTheDocument();
    expect(screen.queryByTestId('bio-visual-card-ppi_network')).not.toBeInTheDocument();

    // Open lightbox and zoom in
    fireEvent.click(screen.getByTitle('高清放大查看'));
    const dialog = screen.getByTestId('bio-visual-lightbox');
    expect(dialog).toBeInTheDocument();
    expect(dialog.textContent).toContain('100%');
    fireEvent.click(screen.getByTitle('放大'));
    expect(dialog.textContent).toContain('125%');

    // Close lightbox
    fireEvent.click(screen.getByLabelText('关闭大图预览'));
    expect(screen.queryByTestId('bio-visual-lightbox')).not.toBeInTheDocument();

    // Analytics charts rendered (timeline, MW vs LogP scatter, protein lengths)
    const dashboard = screen.getByTestId('bio-analytics-dashboard');
    expect(dashboard.textContent).toContain('文献产出趋势与高被引排行');
    // Count the papers in the displayed years, independently of the ranking cap.
    expect(dashboard.textContent).toContain('图中 9 篇 · 3 个年份');
    expect(dashboard.textContent).toContain('被引排行 · 前 1 篇');
    expect(dashboard.textContent).toContain('Europe PMC · 2023 年');
    expect(dashboard.textContent).toContain('每篇取各库报告的最高被引数');
    expect(dashboard.textContent).toContain('化合物化学空间分布');
    expect(dashboard.textContent).toContain('蛋白序列长度与 PDB 晶体结构覆盖');
    expect(dashboard.textContent).toContain('48 PDB');
  });

  it('falls back to direct URL on first error, then gracefully hides broken visual card', () => {
    render(
      <BioVisualGallery
        query="OBSCURE"
        visualGallery={[SAMPLE_ASSETS[1]]}
      />,
    );

    const img = screen.getByAltText('TP53 · STRING 蛋白互作网络 (PPI)') as HTMLImageElement;
    expect(img.src).toContain('/api/webapis/image-proxy');

    // First error switches to direct URL
    fireEvent.error(img);
    expect((screen.getByAltText('TP53 · STRING 蛋白互作网络 (PPI)') as HTMLImageElement).src).toContain('https://string-db.org/');

    // Second error hides card completely so no broken icon remains
    fireEvent.error(screen.getByAltText('TP53 · STRING 蛋白互作网络 (PPI)'));
    expect(screen.queryByTestId('bio-visual-card-ppi_network')).not.toBeInTheDocument();
  });
});
