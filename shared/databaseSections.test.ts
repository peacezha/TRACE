import { describe, expect, it } from 'vitest';
import type { DossierHitLike as Hit } from './bioDossier';
import { buildDatabaseSections, type DatabaseSectionId } from './databaseSections';

function row(sourceId: string, dataType: string, raw?: unknown, props: Partial<Hit> = {}): Hit {
  return {
    id: sourceId + ':1', title: sourceId, sourceId, sourceName: sourceId, dataType, raw,
    tags: [], description: '', ...props,
  };
}

function charts(id: DatabaseSectionId, hits: Hit[]) {
  return buildDatabaseSections(hits).find(section => section.id === id)!.charts;
}

describe('federated search section charts', () => {
  it('returns seven stable sections and preserves every original hit in exactly one section', () => {
    const ids = ['gene', 'protein', 'pathway', 'variant', 'compound', 'organism', 'literature'];
    expect(buildDatabaseSections([])).toEqual(ids.map(id => ({ id, hits: [], charts: [] })));
    const expected = [
      [row('ensembl-plants', '植物/作物', { id: 'gene' }), row('mygene', '基因')],
      [row('interpro', '结构域'), row('alphafold', '结构模型'), row('uniprot', '蛋白')],
      [row('gtex', '基因'), row('ols4', '植物/作物'), row('plantreactome', '植物/作物'), row('encode', '表型/组学')],
      [row('myvariant', '变异')],
      [row('chembl', '化合物')],
      [row('faidare', '植物/作物'), row('gtdb', '微生物'), row('ncbi-datasets', '基因', { assembly_info: {} })],
      [row('europepmc', '文献')],
    ];
    const input = expected.flat();
    const before = structuredClone(input);
    const result = buildDatabaseSections(input);
    expect(result.map(section => section.hits)).toEqual(expected);
    expect(input).toEqual(before);
    for (const section of result) {
      expect(section.charts.length).toBeGreaterThan(0);
      for (const chart of section.charts) {
        expect(chart.buckets.length).toBeGreaterThan(0);
        for (const bucket of chart.buckets) {
          expect(bucket.hits.every(hit => section.hits.includes(hit))).toBe(true);
          expect(Number.isFinite(bucket.value)).toBe(true);
        }
      }
    }
  });

  it('orders only comparable gene intervals and keeps partial evidence out of coordinate tracks', () => {
    const gene = (name: string, raw: object = {}, species = 'Triticum aestivum') =>
      row('ensembl-plants', '植物/作物', {
        id: name, seq_region_name: '7D', assembly_name: 'IWGSC', start: 80, end: 100, ...raw,
      }, { id: name, title: name, species });
    const first = gene('first', { start: '30', end: 45 });
    const second = gene('second');
    const hits = [
      second, gene('different assembly', { assembly_name: 'Ref2' }), gene('different chromosome', { seq_region_name: '2A' }),
      gene('different organism', {}, 'Synthetic species'), first,
      gene('no assembly', { assembly_name: null }), gene('bad interval', { end: 1 }),
      gene('no organism', {}, ''), gene('invalid start', { start: ' ' }),
    ];
    const tracks = charts('gene', hits).filter(chart => chart.kind === 'range');
    expect(tracks).toHaveLength(4);
    expect(tracks[0].title).toContain('Triticum aestivum · IWGSC · 7D');
    expect(tracks[0].buckets).toEqual([
      { start: 30, value: 45, label: 'first', hits: [first] },
      { start: 80, value: 100, label: 'second', hits: [second] },
    ]);
    expect(tracks[0].buckets[0].hits[0]).toBe(first);
    expect(hits[0]).toBe(second);
  });

  it('keeps substitutions, assemblies and multi-gene observations traceable without inventing coordinates', () => {
    const hit = row('myvariant', '变异', {
      _id: 'chr17:g.122A>T', hg19: { start: 122, end: 122 }, hg38: { start: 133, end: 133 },
      dbsnp: { vartype: 'snv', gene: { symbol: 'Gene A' } },
      clinvar: { gene: [{ symbol: 'Gene A' }, { symbol: 'Gene B' }] },
    }, { species: 'Homo sapiens' });
    const variants = charts('variant', [hit, row('myvariant', '变异', { _id: 'chr3:g.100A>C' })]);
    expect(variants.filter(c => c.kind === 'range').map(c => c.buckets[0].start)).toEqual([122, 133]);
    expect(variants.find(c => c.title === '染色体分布')?.buckets.map(b => b.label)).toEqual(['3', '17']);
    expect(variants.find(c => c.title === '关联基因')?.buckets.map(b => b.value)).toEqual([1, 1]);
    expect(variants.find(c => c.title === '变异类型')?.buckets[0]).toMatchObject({ label: 'snv', hits: [hit] });
  });

  it('keeps protein length and structure resolution separate even when a record has a high unrelated score', () => {
    const hits = [
      row('uniprot', '蛋白', { primaryAccession: 'P1', length: 410 }),
      row('uniprot', '蛋白', { length: ' ' }, { score: 100 }),
      row('rcsb', '结构模型', { rcsb_id: 'R1', rcsb_entry_info: { resolution_combined: [1.8] } }, { score: 1.8 }),
      row('interpro', '结构域', { type: 'domain' }, { score: 70 }),
    ];
    const protein = charts('protein', hits);
    expect(protein.find(c => c.unit === 'aa')?.buckets).toEqual([{ label: 'P1', value: 410, hits: [hits[0]] }]);
    expect(protein.find(c => c.unit === 'Å')?.buckets).toEqual([{ label: 'R1', value: 1.8, hits: [hits[2]] }]);
  });

  it('does not turn nulls, invalid scores or unrelated mass units into chemical measurements', () => {
    const chem = row('chembl', '化合物', { molecular_weight: '168.25', hbd: 0, hba: null, psa: -1 });
    const pub = row('pubchem', '化合物', { MolecularWeight: 99.5, CID: 9 });
    const compounds = charts('compound', [
      chem, pub, row('other', '化合物', { molecular_weight: 2 }, { scoreLabel: 'kDa' }),
      row('chembl', '化合物', { molecular_weight: '', hba: false, psa: Infinity }),
    ]);
    expect(compounds.find(c => c.unit === 'Da')?.buckets.map(b => b.value)).toEqual([168.25, 99.5]);
    expect(compounds.find(c => c.title.includes('供体'))?.buckets[0]).toMatchObject({ value: 0, hits: [chem] });
    expect(compounds.some(c => c.title.includes('受体') || c.title.includes('表面积'))).toBe(false);
  });

  it('separates measured organism properties from the counts of species and research types', () => {
    const organism = charts('organism', [
      row('faidare', '植物/作物', { countryOfOriginCode: 'CN' }, { species: 'Triticum aestivum' }),
      row('gtdb', '微生物', { nGenomes: 321 }, { species: 'Genus A' }),
      row('bvbrc', '微生物', { genome_length: '4123000' }, { species: 'Genus A' }),
    ]);
    expect(organism[0].buckets[0]).toMatchObject({ label: 'Genus A', value: 2 });
    expect(organism.find(c => c.unit === 'bp')?.buckets[0].value).toBe(4123000);
    expect(organism.find(c => c.unit === '个')?.buckets[0].value).toBe(321);
    const omics = charts('pathway', [
      row('plantreactome', '植物/作物', { exactType: 'Pathway' }), row('kegg', '通路'),
      row('encode', '表型/组学', { assay_title: 'ChIP-seq' }), row('ebi-biostudies', '表型/组学', { files: 31 }),
    ]);
    expect(omics[0].buckets[0]).toMatchObject({ label: '通路', value: 2 });
    expect(omics.find(c => c.unit === '个')?.buckets[0].value).toBe(31);
  });

  it('counts papers once per year but preserves the full source list and independent citation counts', () => {
    const pmc = row('europepmc', '文献', { doi: '10.1000/example', pubYear: '2023', citedByCount: 0, journalTitle: 'Journal' });
    const alex = row('openalex', '文献', { doi: 'https://doi.org/10.1000/example', cited_by_count: 41 }, { score: 41 });
    const crossref = row('crossref', '文献', { DOI: '10.1000/another', issued: { 'date-parts': [[2017, 8]] } });
    const docs = charts('literature', [pmc, alex, crossref, row('other', '文献')]);
    expect(docs[0].kind).toBe('timeline');
    expect(docs[0].buckets).toEqual([
      { label: '2017', value: 1, hits: [crossref] }, { label: '2023', value: 1, hits: [pmc, alex] },
    ]);
    expect(docs.find(c => c.title === '发表刊物')?.buckets[0].hits).toEqual([pmc, alex]);
    expect(docs.filter(c => c.unit === '次').map(c => c.buckets[0].value).sort((a, b) => a - b)).toEqual([0, 41]);
  });

  it('uses the normalized adapters without turning absent measurements into zero', async () => {
    const { runFederatedBioSearch } = await import('../server/webapis/federatedSearch');
    const payloads: Record<string, unknown> = {
      uniprot: { results: [{ primaryAccession: 'P1', sequence: { length: 241 } }, { primaryAccession: 'P2' }] },
      rcsb: { rcsb_id: '1ABC', rcsb_entry_info: { resolution_combined: [null], experimental_method: 'X-ray' } },
      chembl: { molecules: [
        { molecule_chembl_id: 'CHEMBL1', molecule_properties: { full_mwt: null, hbd: null } },
        { molecule_chembl_id: 'CHEMBL2', molecule_properties: { full_mwt: '180.1', hbd: 0 } },
      ] },
      pubchem: { PropertyTable: { Properties: [
        { CID: 1, MolecularWeight: '' }, { CID: 2, MolecularWeight: '211.4' },
      ] } },
      reactome: { results: [{ entries: [{ stId: 'R-TEST', name: 'Example', exactType: 'Pathway' }] }] },
      gtdb: { rows: [{ name: 'Taxon A', nGenomes: 14 }] },
    };
    async function query(tool: 'compound' | 'protein' | 'pathway' | 'plant_microbe') {
      const result = await runFederatedBioSearch('1ABC', tool, {
        invokeApi: async (service, endpoint) => ({
          ok: true, service, endpoint, url: '', durationMs: 1, status: 200,
          contentType: service === 'kegg' ? 'text/plain' : 'application/json',
          truncated: false, data: payloads[service] ?? {}, text: service === 'kegg' ? 'path:map12345\tExample' : undefined,
        }),
      });
      return charts(tool === 'plant_microbe' ? 'organism' : tool, result.hits);
    }
    const compounds = await query('compound');
    expect(compounds[0].buckets.map(b => b.value)).toEqual([211.4, 180.1]);
    expect(compounds.find(c => c.title.includes('供体'))?.buckets.map(b => b.value)).toEqual([0]);
    const proteins = await query('protein');
    expect(proteins[0].buckets.map(b => b.value)).toEqual([241]);
    expect(proteins.some(c => c.unit === 'Å')).toBe(false);
    const pathways = await query('pathway');
    expect(pathways[0].title).toBe('来源分布');
    expect(pathways[0].buckets.map(b => b.label)).toEqual(['KEGG', 'Reactome']);
    expect(pathways.find(c => c.title === '通路与组学类型')?.buckets).toHaveLength(1);
    const microbes = await query('plant_microbe');
    expect(microbes[0].buckets[0]).toMatchObject({ label: 'Taxon A', value: 14 });
  });

  it('prefers a measured quantity over a single category and ignores placeholder species', () => {
    const single = row('ebi-biostudies', '表型/组学', { files: 8 }, { species: 'Microbes' });
    const results = charts('pathway', [single]);
    expect(results[0]).toMatchObject({ title: 'BioStudies 研究文件数', buckets: [{ value: 8 }] });
    expect(results.some(c => c.title === '物种分布')).toBe(false);
    expect(charts('organism', [row('gtdb', '微生物', { nGenomes: null }, { species: 'GTDB-1' })]))
      .toMatchObject([{ title: '来源分布' }]);
  });

  it('falls back to actual sources when only a single sparse hit is available', () => {
    const lone = row('mygene', '基因', [], { score: 910 });
    expect(charts('gene', [lone])).toMatchObject([
      { title: '来源分布', unit: '条', buckets: [{ label: 'mygene', value: 1, hits: [lone] }] },
    ]);
  });
});
