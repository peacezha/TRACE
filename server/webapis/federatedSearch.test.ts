import { describe, expect, it, vi } from 'vitest';
import { runFederatedBioSearch } from './federatedSearch';

describe('runFederatedBioSearch (AskWheat-style federated Bio-API search)', () => {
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
  });

  it('auto-includes askWheat MCP when querying wheat genes', async () => {
    const mockInvokeApi = vi.fn(async () => ({ ok: false as const, error: { code: 'timeout' as const, message: 'skip' } }));
    const mockInvokeMcp = vi.fn(async () => ({
      ok: true,
      serverId: 'askwheat',
      tool: 'search_data',
      durationMs: 110,
      text: '',
      parsed: { results: [{ name: 'TraesCS7D02G080300', databaseName: 'IWGSC RefSeq', entryType: 'Gene', description: 'Lr34 ABC transporter', url: 'https://askwheat.plantdatabases.org/gene.html?gene=TraesCS7D02G080300' }] },
    }));

    const result = await runFederatedBioSearch('Lr34', 'all', {
      invokeApi: mockInvokeApi as any,
      invokeMcp: mockInvokeMcp as any,
    });

    expect(mockInvokeMcp).toHaveBeenCalledWith('askwheat', 'search_data', { query: 'Lr34', limit: 10 }, { timeoutMs: 14_000 });
    expect(result.hits).toHaveLength(1);
    expect(result.hits[0].sourceId).toBe('askwheat');
    expect(result.hits[0].title).toBe('TraesCS7D02G080300');
  });
});
