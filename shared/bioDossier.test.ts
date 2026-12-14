import { describe, expect, it } from 'vitest';
import {
  groupLiteratureHits,
  publicationYear,
  synthesizeBioDossier,
  type DossierHitLike,
} from './bioDossier';

function gene(id: string, extra: Partial<DossierHitLike> = {}): DossierHitLike {
  return {
    id: `ensembl:${id}`, title: 'Shared', sourceId: 'ensembl', sourceName: 'Ensembl',
    dataType: '基因', species: 'species_one', tags: [], description: '',
    url: `https://example.org/${id}`, raw: { id, display_name: 'Shared' },
    ...extra,
  };
}

function paper(id: string, raw: object, extra: Partial<DossierHitLike> = {}): DossierHitLike {
  return {
    id, title: 'A distinct publication title', sourceId: id.split(':')[0], sourceName: id.split(':')[0],
    dataType: '文献', tags: [], description: '', url: `https://example.org/${id}`, raw,
    ...extra,
  };
}

describe('record identity and provenance', () => {
  it('reads the symbol, species and coordinates from the exact ID, independent of provider order', () => {
    const target = gene('A', {
      raw: { id: 'A', display_name: 'Target', seq_region_name: 'chr3', start: 11, end: 12, assembly_name: 'build1', version: 2 },
    });
    const other = gene('B', {
      species: 'Species two', raw: { id: 'B', display_name: 'Other', seq_region_name: '2', assembly_name: 'build2' },
    });
    const third = gene('C', { species: 'Species two' });
    for (const hits of [[target, other, third], [other, third, target]]) {
      const dossier = synthesizeBioDossier('A.2', 'all', hits);
      expect(dossier.entityTitle).toBe('Target');
      expect(dossier.identity).toMatchObject({
        status: 'exact-id', candidateCount: 1, identifier: 'A', version: '2', assembly: 'build1',
        hitId: target.id, sourceId: 'ensembl', url: target.url,
      });
      expect(dossier.primarySpecies).toBe('Species one');
      expect(dossier.locus).toBe('chr3:11-12 (build1)');
      expect(dossier.graph.centerLabel).toBe('A.2');
    }
  });

  it('does not attach a location or species from other matches to a symbol-only candidate', () => {
    const target = gene('A', {
      sourceId: 'mygene', sourceName: 'MyGene', species: undefined,
      raw: { entrezgene: 12, symbol: 'Exact', name: 'Exact name' },
    });
    const other = gene('B', { raw: { id: 'B', display_name: 'Other', seq_region_name: '2' } });
    const dossier = synthesizeBioDossier('exact', 'all', [other, target]);
    expect(dossier.identity).toMatchObject({ status: 'exact-symbol', symbol: 'Exact', identifier: '12' });
    expect(dossier.primarySpecies).toBeUndefined();
    expect(dossier.locus).toBeUndefined();
  });

  it('keeps equal names distinct across identifiers, taxa, assemblies and record versions', () => {
    const base = gene('A');
    const rows = [
      base,
      { ...base },
      gene('B'),
      gene('A', { species: 'Species two' }),
      gene('A', { raw: { id: 'A', display_name: 'Shared', assembly_name: 'build1' } }),
      gene('A', { raw: { id: 'A', display_name: 'Shared', assembly_name: 'build2' } }),
      gene('A', { raw: { id: 'A', display_name: 'Shared', version: 2 } }),
    ];
    const dossier = synthesizeBioDossier('Shared', 'all', rows);
    expect(dossier.identity).toEqual({ status: 'ambiguous', candidateCount: 6 });
    expect(dossier.primarySpecies).toBeUndefined();
    expect(dossier.locus).toBeUndefined();
    expect(dossier.sections.genomics).toHaveLength(6);
    expect(dossier.crossLinks).toHaveLength(6);
    expect(dossier.summary).toContain('去重后保留 6 条');
    expect(synthesizeBioDossier('A', 'all', rows).identity).toMatchObject({ status: 'ambiguous', candidateCount: 5 });
  });

  it('does not assume a species for a selected group without supporting rows', () => {
    expect(synthesizeBioDossier('example', 'wheat', []).primarySpecies).toBeUndefined();
    const dossier = synthesizeBioDossier('example', 'universal', [paper('index:1', {})]);
    expect(dossier.primarySpecies).toBeUndefined();
    expect(dossier.identity?.status).toBe('query');
    expect(dossier.entityTitle).toBe('example');
  });

  it('records provenance of returned identifiers separately from cross-references and generated links', () => {
    const hits = [
      gene('A', { sourceId: 'uniprot', dataType: '蛋白', raw: { primaryAccession: 'ACC', pdbIds: ['1ABC'] } }),
      gene('B', { sourceId: 'rcsb', dataType: '结构模型', raw: { rcsb_id: '1ABC' } }),
      gene('C', { sourceId: 'kegg', raw: { entry: 'ID3' } }),
    ];
    const dossier = synthesizeBioDossier('example', 'all', hits);
    const structure = dossier.crossLinks.find(link => link.id === '1ABC');
    expect(structure?.sources).toMatchObject([
      { sourceId: 'uniprot', hitId: hits[0].id, url: hits[0].url, evidence: 'xref' },
      { sourceId: 'rcsb', hitId: hits[1].id, url: hits[1].url, evidence: 'record' },
    ]);
    expect(dossier.crossLinks.find(link => link.db === 'AlphaFold')?.sources?.[0].evidence).toBe('lookup');
    expect(dossier.crossLinks.find(link => link.db === 'KEGG')?.kind).toBe('gene');
  });

  it('uses the query as graph center and never asserts functional relationships between co-occurring hits', () => {
    const hits = [
      gene('A'), gene('A', { species: 'Species two' }),
      gene('B', { dataType: '蛋白' }), gene('C', { dataType: '通路' }),
      gene('D', { dataType: '化合物' }), paper('index:1', {}),
    ];
    const { graph } = synthesizeBioDossier('broad topic', 'all', hits);
    expect(graph.centerLabel).toBe('broad topic');
    expect(graph.centerSublabel).toBe('检索词');
    expect(new Set(graph.nodes.map(node => node.id)).size).toBe(hits.length);
    expect(graph.edges).toEqual(graph.nodes.map(node => ({ from: 'center', to: node.id, relation: '检索命中' })));
  });
});

describe('groupLiteratureHits', () => {
  it('links DOI and PMID through the record containing both and preserves each original source', () => {
    const rows = [
      paper('pmc:1', { pmid: '123', pubYear: 2021 }, { score: 4 }),
      paper('crossref:2', { DOI: 'DOI:10.1234/foo.v2' }, { score: 17 }),
      paper('openalex:3', { ids: { doi: 'https://doi.org/10.1234/FOO.v2?ref=example', pmid: 'https://pubmed.ncbi.nlm.nih.gov/123/' } }, { score: 12 }),
    ];
    const groups = groupLiteratureHits([gene('not-a-paper'), ...rows]);
    expect(groups).toEqual([{ doi: '10.1234/foo.v2', pmid: '123', year: '2021', representative: rows[1], sources: rows }]);
    expect(groupLiteratureHits([...rows].reverse())[0].representative).toBe(rows[1]);
    const dossier = synthesizeBioDossier('topic', 'all', rows);
    expect(dossier.activeDatabaseCount).toBe(3);
    expect(dossier.sections.literature).toEqual([rows[1]]);
    expect(dossier.literatureSources).toMatchObject([{
      hitId: rows[1].id, doi: '10.1234/foo.v2', year: '2021',
      sources: rows.map(row => ({ hitId: row.id, sourceId: row.sourceId, score: row.score, url: row.url })),
    }]);
    expect(dossier.summary).toContain('3 条文献记录对应 1 篇文献');
  });

  it('keeps conflicting DOI, PMID and version fields separate even when the title and year match', () => {
    const first = { doi: '10.1234/example', pmid: '123', pubYear: '2022', version: '1' };
    const rows = [
      paper('a:1', first),
      paper('b:2', { ...first, doi: '10.1234/other' }),
      paper('c:3', { ...first, pmid: '234' }),
      paper('d:4', { ...first, version: '2' }),
      paper('e:5', { pubYear: '2022' }),
      paper('f:6', { doi: '10.1234/example' }),
    ];
    expect(groupLiteratureHits(rows)).toHaveLength(6);
    expect(groupLiteratureHits([...rows].reverse())).toHaveLength(6);
  });

  it('only falls back to complete non-placeholder titles and matching publication years', () => {
    const prefix = 'Long article title '.repeat(8);
    const rows = [
      paper('a:1', { publication_year: 2020 }, { title: prefix + 'part 1' }),
      paper('b:2', { issued: { 'date-parts': [[2020]] } }, { title: prefix + 'Part 1.' }),
      paper('c:3', { publication_year: 2020 }, { title: prefix + 'part 2' }),
      paper('d:4', { publication_year: 2021 }, { title: prefix + 'part 1' }),
      paper('e:5', {}, { title: prefix + 'part 1' }),
      paper('f:6', { publication_year: 2021 }, { title: 'Untitled article' }),
      paper('g:7', { publication_year: 2021 }, { title: 'Untitled article' }),
    ];
    const groups = groupLiteratureHits(rows);
    expect(groups).toHaveLength(6);
    expect(groups.some(group => group.sources.includes(rows[0]) && group.sources.includes(rows[1]))).toBe(true);
    expect(groupLiteratureHits([paper('a:1', { year: 2021 }), paper('a:2', { year: 2021 })])).toHaveLength(2);
  });

  it('recognizes structured dates without inferring years from identifiers', () => {
    expect(publicationYear(paper('a', { 'published-online': { 'date-parts': [[2019, 3]] } }))).toBe('2019');
    expect(publicationYear(paper('a', { publication_date: '2023-06-01' }))).toBe('2023');
    expect(publicationYear(paper('a', {}, { subtitle: 'PMID:2021 · DOI:10.2022/2023' }))).toBeUndefined();
    expect(publicationYear(paper('a', {}, { tags: ['2024'] }))).toBe('2024');
  });
});
