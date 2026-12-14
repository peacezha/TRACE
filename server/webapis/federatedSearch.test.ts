import { describe, expect, it, vi } from 'vitest';
import { runFederatedBioSearch } from './federatedSearch';

describe('runFederatedBioSearch (TRACE Lab multi-species federated Bio-API search)', () => {
  it('fans out across multiple public bio APIs, normalizes hits, and builds facets', async () => {
    const mockInvokeApi = vi.fn(async (service: string, endpoint: string) => {
      if (service === 'mygene' && endpoint === 'query') {
        return {
          ok: true as const, service, endpoint, url: 'https://mygene.info/v3/query', status: 200,
          durationMs: 42, contentType: 'application/json', truncated: false,
          data: { hits: [{ _id: '7157', entrezgene: 7157, symbol: 'TP53', name: 'tumor protein p53', taxid: 9606, _score: 18.5 }] },
        };
      }
      if (service === 'uniprot' && endpoint === 'search') {
        return {
          ok: true as const, service, endpoint, url: 'https://rest.uniprot.org/uniprotkb/search', status: 200,
          durationMs: 65, contentType: 'application/json', truncated: false,
          data: {
            results: [{
              primaryAccession: 'P04637',
              uniProtkbId: 'P53_HUMAN',
              entryType: 'UniProtKB reviewed (Swiss-Prot)',
              proteinDescription: { recommendedName: { fullName: { value: 'Cellular tumor antigen p53' } } },
              genes: [{ geneName: { value: 'TP53' } }],
              organism: { scientificName: 'Homo sapiens' },
              sequence: { length: 393, value: 'MEEPQSDPSV' },
            }],
          },
        };
      }
      if (service === 'kegg' && endpoint === 'find') {
        return {
          ok: true as const, service, endpoint, url: 'https://rest.kegg.jp/find/pathway/TP53', status: 200,
          durationMs: 51, contentType: 'text/plain', truncated: false,
          text: 'path:map04115\tp53 signaling pathway\npath:map04210\tApoptosis\n',
        };
      }
      if (service === 'europepmc' && endpoint === 'search') {
        return {
          ok: true as const, service, endpoint, url: 'https://www.ebi.ac.uk/europepmc/webservices/rest/search', status: 200,
          durationMs: 80, contentType: 'application/json', truncated: false,
          data: {
            resultList: {
              result: [{ id: '123', pmid: '123456', title: 'TP53 guardian of the genome', pubYear: '2024', journalTitle: 'Nature', citedByCount: 412, doi: '10.1038/test' }],
            },
          },
        };
      }
      return {
        ok: false as const,
        error: { code: 'timeout' as const, message: 'mock timeout' },
        durationMs: 10,
      };
    });

    const result = await runFederatedBioSearch('TP53', 'all', { invokeApi: mockInvokeApi as any });

    expect(result.query).toBe('TP53');
    expect(result.totalHits).toBe(5); // 1 mygene + 1 uniprot + 2 kegg + 1 epmc
    expect(result.facets.databases.map(b => b.key)).toEqual(expect.arrayContaining(['KEGG', 'MyGene.info', 'UniProtKB', 'Europe PMC']));
    expect(result.facets.dataTypes.map(b => b.key)).toEqual(expect.arrayContaining(['基因', '蛋白', '通路', '文献']));
    expect(result.hits.find(h => h.sourceId === 'uniprot')?.score).toBe(393);
    expect(result.hits.find(h => h.sourceId === 'europepmc')?.score).toBe(412);
    // Partial failure of other APIs must not break the whole search
    expect(result.sources.some(s => !s.ok)).toBe(true);
    expect(result.sources.filter(s => s.ok).length).toBe(4);
    // Visual gallery, interactive portal links, and analytics are automatically enriched
    expect(result.visualGallery.some(v => v.kind === 'pathway_map' && v.sourceName === 'KEGG')).toBe(true);
    expect(result.visualGallery.some(v => v.kind === 'ppi_network' && v.sourceName === 'STRING-db')).toBe(true);
    expect(result.visualGallery.some(v => v.kind === 'alphafold_pae')).toBe(true);
    expect(result.portalLinks.some(p => p.url.includes('alphafold.ebi.ac.uk/entry/P04637'))).toBe(true);
    expect(result.portalLinks.some(p => p.url.includes('string-db.org'))).toBe(true);
    expect(result.analytics.publicationTimeline).toEqual([{ year: '2024', count: 1, citations: 412 }]);
    expect(result.analytics.proteinLengths[0]).toMatchObject({ accession: 'P04637', length: 393, reviewed: true });
    // Organic cross-database dossier synthesizes ID bridges, dimension buckets, and knowledge graph
    expect(result.dossier.entityTitle).toBe('TP53');
    expect(result.dossier.activeDatabaseCount).toBe(4);
    expect(result.dossier.crossLinks.map(l => l.label)).toEqual(
      expect.arrayContaining(['NCBI:7157', 'UniProt:P04637', 'AlphaFold:P04637', 'KEGG:map04115']),
    );
    expect(result.dossier.sections.genomics.length).toBe(1);
    expect(result.dossier.sections.proteinsAndStructures.length).toBe(1);
    expect(result.dossier.sections.pathwaysExpressionTraits.length).toBe(2);
    expect(result.dossier.sections.literature.length).toBe(1);
    expect(result.dossier.graph.nodes.length).toBeGreaterThanOrEqual(4);
    expect(result.dossier.graph.edges.length).toBe(result.dossier.graph.nodes.length);
  });

  it('routes wheat species queries to independent Ensembl Plants & FAIDARE BrAPI without askWheat', async () => {
    const mockInvokeApi = vi.fn(async (service: string, endpoint: string) => {
      if (service === 'ensembl-plants' && endpoint === 'lookup-id') {
        return {
          ok: true as const, service, endpoint,
          url: 'https://rest.ensembl.org/lookup/id/TraesCS7D02G080300', status: 200,
          durationMs: 75, contentType: 'application/json', truncated: false,
          data: {
            id: 'TraesCS7D02G080300',
            species: 'triticum_aestivum',
            biotype: 'protein_coding',
            assembly_name: 'IWGSC',
            seq_region_name: '7D',
            start: 47412611,
            end: 47424490,
            description: 'ABC transporter G family member (Lr34)',
          },
        };
      }
      if (service === 'faidare' && endpoint === 'germplasm') {
        return {
          ok: true as const, service, endpoint,
          url: 'https://urgi.versailles.inrae.fr/faidare/brapi/v2/germplasm', status: 200,
          durationMs: 90, contentType: 'application/json', truncated: false,
          data: {
            result: {
              data: [{ germplasmDbId: 'W1', germplasmName: 'Chinese Spring', commonCropName: 'Wheat', genus: 'Triticum', species: 'aestivum' }],
            },
          },
        };
      }
      return { ok: false as const, error: { code: 'timeout' as const, message: 'skip' }, durationMs: 5 };
    });

    const result = await runFederatedBioSearch('TraesCS7D02G080300', 'all', {
      invokeApi: mockInvokeApi as any,
      species: 'wheat',
    });

    expect(result.species).toBe('wheat');
    expect(result.sources.some(s => s.sourceId === 'askwheat')).toBe(false);
    expect(result.hits.some(h => h.sourceId === 'ensembl-plants' && h.title.includes('TraesCS7D02G080300'))).toBe(true);
    expect(result.hits.some(h => h.sourceId === 'faidare' && h.title === 'Chinese Spring')).toBe(true);
  });

  it('routes rice and maize species queries to dedicated species databases (KEGG osa / MaizeMine)', async () => {
    const mockInvokeApi = vi.fn(async (service: string, endpoint: string) => {
      if (service === 'kegg' && endpoint === 'find') {
        return {
          ok: true as const, service, endpoint, url: 'https://rest.kegg.jp/find/osa/GS3', status: 200,
          durationMs: 40, contentType: 'text/plain', truncated: false,
          text: 'osa:4337272\tGS3; grain size 3\n',
        };
      }
      if (service === 'maizemine' && endpoint === 'search') {
        return {
          ok: true as const, service, endpoint, url: 'https://maizemine.rnet.missouri.edu/maizemine/service/search', status: 200,
          durationMs: 65, contentType: 'application/json', truncated: false,
          data: {
            totalHits: 1,
            results: [{ id: 1, type: 'Gene', relevance: 9.5, fields: { primaryIdentifier: 'Zm00001eb054440', symbol: 'tb1', name: 'teosinte branched1' } }],
          },
        };
      }
      return { ok: false as const, error: { code: 'timeout' as const, message: 'skip' }, durationMs: 5 };
    });

    const riceRes = await runFederatedBioSearch('GS3', 'all', { invokeApi: mockInvokeApi as any, species: 'rice' });
    expect(riceRes.species).toBe('rice');
    expect(riceRes.hits.some(h => h.sourceId === 'kegg' && h.title.includes('osa:4337272'))).toBe(true);

    const maizeRes = await runFederatedBioSearch('tb1', 'all', { invokeApi: mockInvokeApi as any, species: 'maize-crops' });
    expect(maizeRes.species).toBe('maize-crops');
    expect(maizeRes.hits.some(h => h.sourceId === 'maizemine' && h.title.includes('tb1'))).toBe(true);
  });

  it('organically fuses Monarch xrefs, BioStudies omics, ENCODE, and deduplicates cross-DB literature by DOI', async () => {
    const mockInvokeApi = vi.fn(async (service: string, endpoint: string) => {
      if (service === 'monarch' && endpoint === 'search') {
        return {
          ok: true as const, service, endpoint, url: 'https://api-v3.monarchinitiative.org/v3/api/search', status: 200,
          durationMs: 30, contentType: 'application/json', truncated: false,
          data: {
            items: [{
              id: 'HGNC:11998',
              name: 'TP53',
              category: 'biolink:Gene',
              in_taxon_label: 'Homo sapiens',
              xref: ['ENSEMBL:ENSG00000141510', 'OMIM:191170'],
              synonym: ['p53', 'LFS1'],
            }],
          },
        };
      }
      if (service === 'encode' && endpoint === 'search') {
        return {
          ok: true as const, service, endpoint, url: 'https://www.encodeproject.org/search/', status: 200,
          durationMs: 45, contentType: 'application/json', truncated: false,
          data: {
            '@graph': [{
              accession: 'ENCSR980EGJ',
              assay_title: 'TF ChIP-seq',
              biosample_summary: 'Homo sapiens HepG2',
              target: { label: 'TP53' },
            }],
          },
        };
      }
      if (service === 'europepmc' && endpoint === 'search') {
        return {
          ok: true as const, service, endpoint, url: 'https://www.ebi.ac.uk/europepmc/webservices/rest/search', status: 200,
          durationMs: 40, contentType: 'application/json', truncated: false,
          data: {
            resultList: {
              result: [
                { id: '1', pmid: '111', title: 'TP53 review', pubYear: '2024', citedByCount: 150, doi: '10.1038/same-doi' },
                { id: '2', pmid: '111-dup', title: 'TP53 review', pubYear: '2024', citedByCount: 120, doi: '10.1038/same-doi' },
              ],
            },
          },
        };
      }
      return { ok: false as const, error: { code: 'timeout' as const, message: 'skip' }, durationMs: 5 };
    });

    const res = await runFederatedBioSearch('TP53', 'all', { invokeApi: mockInvokeApi as any, species: 'human' });
    expect(res.dossier.crossLinks.map(l => l.label)).toEqual(
      expect.arrayContaining(['HGNC:11998', 'ENSG00000141510', 'OMIM:191170', 'ENCSR980EGJ']),
    );
    // Duplicate DOI papers merged keeping higher citation count (150)
    expect(res.dossier.sections.literature).toHaveLength(1);
    expect(res.dossier.sections.literature[0].score).toBe(150);
    expect(res.analytics.publicationTimeline).toEqual([{ year: '2024', count: 1, citations: 150 }]);
    expect(res.analytics.topCitedPapers).toHaveLength(1);
    expect(res.dossier.crossSpeciesJumps.length).toBeGreaterThanOrEqual(3);
  });
});

describe('publication analytics', () => {
  it('uses one citation count per paper, retains missing-year papers in the ranking, and keeps raw source counts', async () => {
    const result = await runFederatedBioSearch('sample', 'literature', {
      invokeApi: async (service, endpoint) => {
        const data: Record<string, unknown> = {
          europepmc: { resultList: { result: [
            { id: 'a', title: 'First article', doi: '10.1234/test', citedByCount: 3, pubYear: '2021' },
            { id: 'b', title: 'Undated article', pmid: '10001', citedByCount: 17 },
          ] } },
          openalex: { results: [
            { id: 'c', display_name: 'Same article', doi: 'https://doi.org/10.1234/TEST', cited_by_count: 7 },
          ] },
          crossref: { message: { items: [
            { DOI: '10.1234/test', title: ['Same article'], 'is-referenced-by-count': 4 },
            { DOI: '10.1234/next', title: ['Next article'], issued: { 'date-parts': [[2021]] }, 'is-referenced-by-count': 1 },
            { DOI: '10.1234/last', title: ['Missing citations'], published: { 'date-parts': [[2022]] } },
          ] } },
        };
        return {
          service, endpoint, url: 'https://example.org/', status: 200, ok: true, durationMs: 1,
          contentType: 'application/json', truncated: false, data: data[service] ?? [],
        };
      },
    });
    expect(result.totalHits).toBe(6);
    expect(result.dossier.sections.literature).toHaveLength(4);
    expect(result.dossier.literatureSources?.find(row => row.doi === '10.1234/test')?.sources).toHaveLength(3);
    expect(result.analytics.publicationTimeline).toEqual([
      { year: '2021', count: 2, citations: 8 },
      { year: '2022', count: 1, citations: 0 },
    ]);
    expect(result.analytics.topCitedPapers).toMatchObject([
      { source: 'Europe PMC', year: '—', citations: 17 },
      { source: 'OpenAlex', year: '2021', citations: 7 },
      { source: 'Crossref', year: '2021', citations: 1 },
    ]);
  });
});

describe('federated search scheduling', () => {
  it('bounds fan-out and preserves the source order when some normalize or fail earlier', async () => {
    let active = 0;
    let peak = 0;
    const result = await runFederatedBioSearch('sample', 'all', {
      invokeApi: async (service, endpoint) => {
        peak = Math.max(peak, ++active);
        await Promise.resolve();
        active--;
        if (service === 'reactome') throw new Error('source unavailable');
        if (service === 'mygene') return {
          service, endpoint, url: 'https://example.org/', status: 200, ok: true, durationMs: 2,
          contentType: 'application/json', text: '{"incomplete"', truncated: true,
        };
        return { service, endpoint, ok: true, durationMs: 2, status: 200, contentType: 'application/json',
          url: 'https://example.org/', data: {}, truncated: false };
      },
    });
    expect(peak).toBe(6);
    expect(result.sources.map(source => source.sourceId)).toEqual([
      'mygene', 'uniprot', 'kegg', 'reactome', 'chembl', 'monarch', 'ebi-biostudies', 'pubtator3', 'europepmc',
    ]);
    expect(result.sources[0]).toMatchObject({ ok: false, error: expect.stringContaining('截断') });
    expect(result.sources[3]).toMatchObject({ ok: false, error: 'source unavailable' });
    expect(result.sources[8]).toMatchObject({ ok: true, hitCount: 0 });
  });

  it('retains finished hits and cancels outstanding sources at the shared deadline', async () => {
    const signals: AbortSignal[] = [];
    const result = await runFederatedBioSearch('sample', 'all', {
      timeoutMs: 25,
      invokeApi: async (service, endpoint, _params, options) => {
        if (service === 'mygene') return {
          service, endpoint, url: 'https://example.org/', status: 200, ok: true, durationMs: 1,
          contentType: 'application/json', truncated: false,
          data: { hits: [{ _id: 'test', symbol: 'sample', name: 'sample' }] },
        };
        signals.push(options!.signal!);
        return new Promise(() => {});
      },
    });
    expect(result.totalHits).toBe(1);
    expect(result.sources[0].ok).toBe(true);
    expect(result.sources.slice(1).every(source => !source.ok && source.error?.includes('超时'))).toBe(true);
    expect(signals).toHaveLength(6);
    expect(signals.every(signal => signal.aborted)).toBe(true);
  });

  it('stops before dispatching queued work or a fallback when the client cancels', async () => {
    const controller = new AbortController();
    const invokeApi = vi.fn(() => new Promise<never>(() => {}));
    const pending = runFederatedBioSearch('sample', 'all', { signal: controller.signal, invokeApi });
    expect(invokeApi).toHaveBeenCalledTimes(6);
    controller.abort();
    const result = await pending;
    expect(result.sources).toHaveLength(9);
    expect(result.sources.every(source => !source.ok && source.error?.includes('取消'))).toBe(true);
    expect(invokeApi).toHaveBeenCalledTimes(6);
  });
});


describe('species and topic intersection', () => {
  const ok = (service: string, endpoint: string, data: unknown) => ({
    service, endpoint, ok: true as const, durationMs: 1, status: 200,
    contentType: 'application/json', url: 'https://example.org/', data, truncated: false,
  });

  it.each([
    ['wheat', 'compound', '小麦', '化合物'],
    ['human', 'plant_microbe', '人类', '作物'],
    ['livestock', 'pathway', '畜禽', '通路'],
  ] as const)('explains unsupported %s + %s without issuing any calls', async (species, tool, label, topic) => {
    const invokeApi = vi.fn();
    const result = await runFederatedBioSearch('sample', tool, { species, invokeApi });
    expect(invokeApi).not.toHaveBeenCalled();
    expect(result.notice).toContain(label);
    expect(result.notice).toContain(topic);
    expect(result).toMatchObject({ sources: [], hits: [], totalHits: 0, visualGallery: [], portalLinks: [] });
  });

  it('only calls the scoped protein endpoint and removes off-species data before building the dossier', async () => {
    const invokeApi = vi.fn(async (service: string, endpoint: string, _params: unknown) => ok(service, endpoint, {
      results: [
        { primaryAccession: 'OTHER', organism: { scientificName: 'Homo sapiens', taxonId: 9606 } },
        { primaryAccession: 'MATCH', organism: { scientificName: 'Triticum aestivum', taxonId: 4565 } },
      ],
    }));
    const result = await runFederatedBioSearch('one OR two', 'protein', { species: 'wheat', invokeApi });
    expect(invokeApi).toHaveBeenCalledTimes(1);
    expect(invokeApi.mock.calls[0][2]).toMatchObject({ query: 'organism_id:4565 AND (one OR two)' });
    expect(result.notice).toBeUndefined();
    expect(result.sources).toMatchObject([{ sourceId: 'uniprot', hitCount: 1 }]);
    expect(result.hits.map(hit => hit.id)).toEqual(['uniprot:MATCH']);
    expect(result.dossier.sections.proteinsAndStructures).toHaveLength(1);
    expect(result.portalLinks.some(link => link.url.includes('OTHER') || link.url.includes('9606'))).toBe(false);
  });

  it('keeps just the scoped literature search and groups the whole query', async () => {
    const invokeApi = vi.fn(async (service: string, endpoint: string, _params: unknown) => ok(service, endpoint, {}));
    const result = await runFederatedBioSearch('one OR two', 'literature', { species: 'rice', invokeApi });
    expect(result.sources.map(source => source.sourceId)).toEqual(['europepmc']);
    expect(invokeApi.mock.calls[0][2]).toMatchObject({ query: '(one OR two) AND (rice OR Oryza)' });
    expect(result.notice).toBeUndefined();
  });

  it('selects the requested species from multi-valued records before the display limit', async () => {
    const result = await runFederatedBioSearch('sample', 'pathway', {
      species: 'wheat',
      invokeApi: async (service, endpoint) => ok(service, endpoint, {
        results: [{ entries: [
          ...Array(8).fill({ name: 'wrong', species: ['Oryza sativa'] }),
          { name: 'matching', species: ['Oryza sativa', 'Triticum aestivum'] },
          { name: 'unknown' },
        ] }],
      }),
    });
    expect(result.sources).toMatchObject([{ sourceId: 'plantreactome', hitCount: 1 }]);
    expect(result.hits).toMatchObject([{ title: 'matching', species: 'Triticum aestivum' }]);
    expect(result.portalLinks).toEqual([]);
  });

  it('does not return a generic assembly or fabricate a human STRING portal for an empty gene result', async () => {
    const result = await runFederatedBioSearch('sample', 'gene', {
      species: 'wheat', invokeApi: async (service, endpoint) => ok(service, endpoint, {}),
    });
    expect(result.sources.map(source => source.sourceId)).toEqual(['mygene']);
    expect(result.portalLinks).toEqual([]);
    expect(result.visualGallery).toEqual([]);
  });

  it('preserves the general topic search for a cross-species request', async () => {
    const result = await runFederatedBioSearch('sample', 'compound', {
      species: 'universal', invokeApi: async (service, endpoint) => ok(service, endpoint, {}),
    });
    expect(result.notice).toBeUndefined();
    expect(result.sources.map(source => source.sourceId)).toEqual(['pubchem', 'chembl']);
  });
});
