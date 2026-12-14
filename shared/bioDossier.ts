// Source-aware summary of a search result. A query can describe multiple unrelated records.
// Shared between backend federatedSearch.ts (API response enrichment) and
// frontend BioFederatedHub.tsx (live facet-filtered dossier & SVG knowledge graph).

import { WEB_API_SPECIES_META, type WebApiSpeciesId } from './webApiSpecies';

export interface DossierHitLike {
  id: string;
  title: string;
  subtitle?: string;
  description: string;
  url?: string;
  sourceId: string;
  sourceName: string;
  dataType: string;
  species?: string;
  tags: string[];
  score?: number;
  scoreLabel?: string;
  thumbnailUrl?: string;
  interactiveUrl?: string;
  interactiveLabel?: string;
  raw?: unknown;
}

export interface DossierSource {
  hitId: string;
  sourceId: string;
  sourceName: string;
  url?: string;
  species?: string;
  taxonId?: string;
  assembly?: string;
  version?: string;
  score?: number;
}

export interface DossierIdentity extends Partial<DossierSource> {
  status: 'exact-id' | 'exact-symbol' | 'ambiguous' | 'query';
  candidateCount: number;
  identifier?: string;
  symbol?: string;
}

export interface DossierPublication {
  hitId: string;
  sourceId: string;
  doi?: string;
  pmid?: string;
  year?: string;
  sources: DossierSource[];
}

export interface DossierCrossLink {
  sources?: (DossierSource & { evidence: 'record' | 'xref' | 'lookup' })[];
  db: string;
  id: string;
  label: string;
  url?: string;
  kind: 'gene' | 'protein' | 'structure' | 'pathway' | 'compound' | 'phenotype' | 'study' | 'taxonomy';
}

export interface DossierGraphNode {
  hitId?: string;
  sourceId?: string;
  id: string;
  label: string;
  sublabel?: string;
  group: 'gene' | 'protein' | 'structure' | 'pathway' | 'compound' | 'phenotype' | 'study' | 'literature';
  db: string;
  url?: string;
}

export interface DossierGraphEdge {
  from: string;
  to: string;
  relation: string;
}

export interface DossierCrossSpeciesJump {
  species: WebApiSpeciesId;
  label: string;
  query: string;
}

export interface FederatedBioDossier<THit extends DossierHitLike = DossierHitLike> {
  identity?: DossierIdentity;
  /** One compact provenance entry per sections.literature row, in matching order. */
  literatureSources?: DossierPublication[];
  entityTitle: string;
  entitySubtitle: string;
  summary: string;
  primarySpecies?: string;
  locus?: string;
  activeDatabaseCount: number;
  dimensionCoverage: {
    genomics: number;
    proteins: number;
    pathwaysAndOmics: number;
    variantsAndCompounds: number;
    literature: number;
  };
  crossLinks: DossierCrossLink[];
  sections: {
    genomics: THit[];
    proteinsAndStructures: THit[];
    pathwaysExpressionTraits: THit[];
    variantsCompounds: THit[];
    literature: THit[];
  };
  graph: {
    centerLabel: string;
    centerSublabel?: string;
    nodes: DossierGraphNode[];
    edges: DossierGraphEdge[];
  };
  crossSpeciesJumps: DossierCrossSpeciesJump[];
}

function asObj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function truncateLabel(text: string, maxLen = 24): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

function text(value: unknown): string | undefined {
  if (typeof value === 'string') return value.trim() || undefined;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return undefined;
}

function sourceOf(hit: DossierHitLike): DossierSource {
  const raw = asObj(hit.raw);
  const species = [hit.species, raw?.species, raw?.organismScientificName, asObj(raw?.organism)?.scientificName]
    .map(text).find(value => value && !/^(unknown(?: organism)?|plants|crop|n\/a|null|undefined|未知|\?|-)$/i.test(value))
    ?.replace(/[_\s]+/g, ' ');
  return {
    hitId: hit.id, sourceId: hit.sourceId, sourceName: hit.sourceName, url: hit.url,
    species: species ? species[0].toUpperCase() + species.slice(1) : undefined,
    taxonId: text(raw?.taxid ?? raw?.taxonId ?? raw?.taxon_id ?? asObj(raw?.organism)?.taxonId),
    assembly: text(raw?.assembly_name ?? raw?.assembly ?? raw?.assembly_accession ?? raw?.genome_build ?? raw?.genome),
    version: text(raw?.version ?? raw?.version_number ?? raw?.versionNumber ?? raw?.annotation_version),
    score: Number.isFinite(hit.score) ? hit.score : undefined,
  };
}

function extractDoi(hit: DossierHitLike): string | undefined {
  const raw = asObj(hit.raw);
  const ids = asObj(raw?.ids);
  const subtitle = hit.subtitle?.match(/\bdoi\s*:\s*(\S+)|\b(10\.\d{4,9}\/\S+)/i);
  for (const field of [raw?.doi, raw?.DOI, ids?.doi, hit.url, subtitle?.[1] ?? subtitle?.[2]]) {
    let value = text(field)?.replace(/^doi\s*:\s*/i, '');
    if (!value) continue;
    if (/^https?:\/\/(?:dx\.)?doi\.org\//i.test(value)) {
      try {
        value = decodeURIComponent(new URL(value).pathname.slice(1));
      } catch {
        continue;
      }
    }
    if (/^10\.\d{4,9}\/\S+$/i.test(value)) return value.toLowerCase();
  }
  return undefined;
}

function extractPmid(hit: DossierHitLike): string | undefined {
  const raw = asObj(hit.raw);
  const ids = asObj(raw?.ids);
  for (const field of [raw?.pmid, raw?.PMID, ids?.pmid, hit.url, hit.subtitle?.match(/\bPMID\s*:\s*(\d+)\b/i)?.[1]]) {
    const match = text(field)?.match(/^(?:PMID\s*:\s*|https?:\/\/(?:pubmed\.ncbi\.nlm\.nih\.gov\/|europepmc\.org\/article\/MED\/))?([1-9]\d*)\/?(?:[?#].*)?$/i);
    if (match) return match[1];
  }
  return undefined;
}

export function publicationYear(hit: DossierHitLike): string | undefined {
  const raw = asObj(hit.raw);
  const dates = ['published', 'issued', 'published-print', 'published-online'].map(field => {
    const parts = asObj(raw?.[field])?.['date-parts'];
    return Array.isArray(parts) && Array.isArray(parts[0]) ? parts[0][0] : undefined;
  });
  const subtitleYear = hit.subtitle?.split('·').map(item => item.trim()).find(item => /^\d{4}$/.test(item));
  const tagYear = hit.tags?.find(item => /^\d{4}$/.test(item));
  for (const value of [raw?.pubYear, raw?.publication_year, raw?.publication_date, raw?.year, ...dates, tagYear, subtitleYear]) {
    const year = text(value)?.match(/^([12]\d{3})(?:$|-\d{2}\b)/)?.[1];
    if (year) return year;
  }
  return undefined;
}

export interface LiteratureGroup<THit extends DossierHitLike = DossierHitLike> {
  representative: THit;
  sources: THit[];
  doi?: string;
  pmid?: string;
  year?: string;
}

function publicationTitleKey(title: string): string | undefined {
  const value = title.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim().replace(/[.。]$/, '');
  if (!value || /^(untitled(?: article| work)?|crossref record|editorial|correction|erratum|无标题)$/i.test(value)) return;
  return value;
}

/** Keep every original row. A lower citation count from a second index is
 * independent evidence, not an extra contribution to the citation total. */
export function groupLiteratureHits<THit extends DossierHitLike>(hits: readonly THit[]): LiteratureGroup<THit>[] {
  const rows = hits.filter(hit => hit.dataType === '文献').map((hit, index) => {
    const doi = extractDoi(hit);
    const pmid = extractPmid(hit);
    const year = publicationYear(hit);
    const title = publicationTitleKey(hit.title);
    const version = sourceOf(hit).version;
    return { hit, index, doi, pmid, year, title, version, strength: Number(!!doi) + Number(!!pmid) };
  });
  // Process full identifier pairs first so a partial record cannot bridge
  // conflicting DOI/PMID pairs. Never truncate a title or strip a version.
  const groups: (typeof rows)[] = [];
  for (const row of rows.sort((a, b) => b.strength - a.strength || Number(!!b.version) - Number(!!a.version))) {
    const compatible = groups.filter(group => {
      if (group.some(other =>
        (row.doi && other.doi && row.doi !== other.doi)
        || (row.pmid && other.pmid && row.pmid !== other.pmid)
        || (row.version && other.version && row.version !== other.version)
      )) return false;
      if (row.strength) return group.some(other =>
        (row.doi && row.doi === other.doi) || (row.pmid && row.pmid === other.pmid),
      );
      if (group.some(other => row.hit.sourceId === other.hit.sourceId && row.hit.id !== other.hit.id)) return false;
      return group.some(other =>
        (row.hit.id && row.hit.sourceId === other.hit.sourceId && row.hit.id === other.hit.id)
        || (row.title && row.title === other.title && row.year && row.year === other.year),
      );
    });
    if (compatible.length === 1) compatible[0].push(row);
    else groups.push([row]);
  }

  const citations = (hit: THit) => Number.isFinite(hit.score) ? hit.score! : -1;
  return groups.map(group => {
    group.sort((a, b) => a.index - b.index);
    const sources = group.map(row => row.hit);
    const representative = sources.reduce((a, b) => citations(b) > citations(a) ? b : a);
    return {
      representative, sources,
      doi: group.find(row => row.doi)?.doi,
      pmid: group.find(row => row.pmid)?.pmid,
      year: publicationYear(representative) ?? group.find(row => row.year)?.year,
    };
  }).sort((a, b) => citations(b.representative) - citations(a.representative));
}

function buildCrossSpeciesJumps(
  query: string,
  activeSpecies: WebApiSpeciesId | 'all',
  primarySpecies?: string,
): DossierCrossSpeciesJump[] {
  const isPlantContext =
    activeSpecies === 'wheat' ||
    activeSpecies === 'rice' ||
    activeSpecies === 'maize-crops' ||
    activeSpecies === 'arabidopsis-plants' ||
    /triticum|oryza|zea|glycine|arabidopsis|hordeum/i.test(primarySpecies || '') ||
    /^(?:Traes|Os\d+g|LOC_Os|Zm\d+|AT[1-5MC]G|HORVU|Glyma)/i.test(query);

  const candidates: WebApiSpeciesId[] = isPlantContext
    ? ['wheat', 'rice', 'maize-crops', 'arabidopsis-plants', 'human']
    : ['human', 'model-animals', 'livestock', 'rice', 'wheat'];

  const jumps: DossierCrossSpeciesJump[] = [];
  for (const sp of candidates) {
    if (sp === activeSpecies) continue;
    const meta = WEB_API_SPECIES_META[sp];
    jumps.push({
      species: sp,
      label: `对照 ${meta.shortZh}`,
      query,
    });
    if (jumps.length >= 4) break;
  }
  return jumps;
}

// Stable identifiers, organism, reference assembly and record version are
// independent dimensions. A shared display name never proves identity.
function identifierOf(hit: DossierHitLike): string | undefined {
  const raw = asObj(hit.raw);
  const fields = asObj(raw?.fields);
  return text(raw?.entrezgene ?? raw?.hgnc_id ?? raw?.gencodeId ?? raw?.primaryAccession
    ?? raw?.accession ?? fields?.primaryIdentifier ?? raw?.gene_id ?? raw?.stId ?? raw?.id ?? raw?._id);
}

function geneSymbolOf(hit: DossierHitLike): string | undefined {
  const raw = asObj(hit.raw);
  const fields = asObj(raw?.fields);
  return text(raw?.symbol ?? raw?.geneSymbol ?? fields?.symbol ?? raw?.display_name);
}

function locusOf(hit: DossierHitLike): string | undefined {
  const raw = asObj(hit.raw);
  const region = text(raw?.seq_region_name ?? raw?.chromosome);
  if (!region) return;
  const chr = /^chr/i.test(region) ? region : `chr${region}`;
  const start = text(raw?.start);
  const end = text(raw?.end);
  const range = start && end && /^\d+$/.test(start) && /^\d+$/.test(end) && Number(end) >= Number(start)
    ? `:${start}-${end}` : '';
  const assembly = sourceOf(hit).assembly;
  return `${chr}${range}${assembly ? ` (${assembly})` : ''}`;
}

function distinctRecords<THit extends DossierHitLike>(hits: THit[]): THit[] {
  const seen = new Set<string>();
  return hits.filter(hit => {
    if (hit.dataType === '文献' || !hit.id) return true;
    const source = sourceOf(hit);
    const key = JSON.stringify([
      hit.sourceId, hit.id, identifierOf(hit), hit.dataType, source.species?.toLowerCase(), source.taxonId,
      source.assembly, source.version, locusOf(hit), hit.title, hit.subtitle, hit.url,
    ]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function resolveIdentity(query: string, hits: DossierHitLike[]): {
  identity: DossierIdentity; locus?: string; subtitle: string; primarySpecies?: string;
} {
  const needle = query.trim().toLowerCase();
  const exactIds: DossierHitLike[] = [];
  const exactSymbols: DossierHitLike[] = [];
  const observed = new Map<string, string>();
  const observedTaxa = new Set<string>();
  for (const hit of hits) {
    const source = sourceOf(hit);
    if (source.species) observed.set(source.species.toLowerCase(), source.species);
    if (source.taxonId) observedTaxa.add(source.taxonId);
    if (!needle || !['基因', '植物/作物', '蛋白'].includes(hit.dataType)) continue;
    const id = identifierOf(hit)?.toLowerCase();
    if (id && (id === needle || (source.version && `${id}.${source.version}` === needle))) {
      exactIds.push(hit);
    } else if (hit.dataType !== '蛋白' && geneSymbolOf(hit)?.toLowerCase() === needle) {
      exactSymbols.push(hit);
    }
  }

  const matches = exactIds.length ? exactIds : exactSymbols;
  if (matches.length !== 1) {
    const ambiguous = matches.length > 1;
    return {
      identity: { status: ambiguous ? 'ambiguous' : 'query', candidateCount: matches.length },
      primarySpecies: observed.size === 1 && observedTaxa.size <= 1 && matches.every(hit => sourceOf(hit).species)
        ? [...observed.values()][0] : undefined,
      subtitle: ambiguous
        ? `找到 ${matches.length} 条精确匹配的候选记录，请核对标识符、物种与参考版本。`
        : hits.length ? '按检索词汇总，尚未确定唯一条目。' : '暂无匹配记录',
    };
  }

  // Select every identity field, including species and locus, from the same
  // record. The majority species among unrelated results is not evidence.
  const match = matches[0];
  const source = sourceOf(match);
  const identifier = identifierOf(match);
  const symbol = geneSymbolOf(match);
  const raw = asObj(match.raw);
  const name = text(raw?.name ?? raw?.description ?? raw?.proteinName)?.replace(/\s*\[Source:[^\]]+\]/g, '').trim();
  return {
    identity: { ...source, identifier, symbol, status: exactIds.length ? 'exact-id' : 'exact-symbol', candidateCount: 1 },
    primarySpecies: source.species,
    locus: locusOf(match),
    subtitle: [
      exactIds.length ? '标识符匹配' : '符号匹配', identifier, source.version && `版本 ${source.version}`,
      source.sourceName, name,
    ].filter(Boolean).join(' · '),
  };
}

function collectLinks(hits: DossierHitLike[]): DossierCrossLink[] {
  const links = new Map<string, DossierCrossLink>();
  for (const hit of hits) {
    const raw = asObj(hit.raw);
    const source = sourceOf(hit);
    const pushLink = (link: DossierCrossLink, evidence: 'record' | 'xref' | 'lookup' = 'record') => {
      if (!link.id.trim()) return;
      const key = JSON.stringify([link.db, link.id, source.species?.toLowerCase(), source.taxonId, source.assembly, source.version]);
      const current = links.get(key);
      if (current) {
        current.sources?.push({ ...source, evidence });
      } else if (links.size < 16) {
        links.set(key, { ...link, sources: [{ ...source, evidence }] });
      }
    };

    if (hit.sourceId === 'mygene' && raw) {
      const entrez = text(raw.entrezgene ?? raw._id);
      if (entrez && /^\d+$/.test(entrez)) {
        pushLink({
          db: 'NCBI Gene',
          id: entrez,
          label: `NCBI:${entrez}`,
          url: `https://www.ncbi.nlm.nih.gov/gene/${entrez}`,
          kind: 'gene',
        });
      }
    }

    if ((hit.sourceId === 'ensembl' || hit.sourceId === 'ensembl-plants' || hit.sourceId === 'ensembl-livestock') && raw) {
      if (typeof raw.id === 'string') {
        const isPlant = hit.sourceId === 'ensembl-plants';
        pushLink({
          db: isPlant ? 'Ensembl Plants' : 'Ensembl',
          id: raw.id,
          label: raw.id,
          url: hit.url,
          kind: 'gene',
        });
      }
    }

    if (hit.sourceId === 'hgnc' && raw && typeof raw.hgnc_id === 'string') {
      pushLink({
        db: 'HGNC',
        id: raw.hgnc_id,
        label: raw.hgnc_id,
        url: hit.url,
        kind: 'gene',
      });
    }

    if (hit.sourceId === 'uniprot' && raw) {
      const acc = String(raw.primaryAccession || raw.accession || '');
      if (acc) {
        pushLink({
          db: 'UniProt',
          id: acc,
          label: `UniProt:${acc}`,
          url: `https://www.uniprot.org/uniprotkb/${encodeURIComponent(acc)}`,
          kind: 'protein',
        });
        pushLink({
          db: 'AlphaFold',
          id: `AF-${acc}`,
          label: `AlphaFold:${acc}`,
          url: `https://alphafold.ebi.ac.uk/entry/${encodeURIComponent(acc)}`,
          kind: 'structure',
        }, 'lookup');
      }
      const pdbIds = Array.isArray(raw.pdbIds) ? raw.pdbIds.map(String) : [];
      for (const pdb of pdbIds.slice(0, 2)) {
        pushLink({
          db: 'RCSB PDB',
          id: pdb,
          label: `PDB:${pdb}`,
          url: `https://www.rcsb.org/structure/${encodeURIComponent(pdb)}`,
          kind: 'structure',
        }, 'xref');
      }
    }

    if (hit.sourceId === 'rcsb' && raw && typeof raw.rcsb_id === 'string') {
      pushLink({
        db: 'RCSB PDB',
        id: raw.rcsb_id,
        label: `PDB:${raw.rcsb_id}`,
        url: hit.url,
        kind: 'structure',
      });
    }

    if (hit.sourceId === 'interpro' && raw && typeof raw.accession === 'string') {
      pushLink({
        db: 'InterPro',
        id: raw.accession,
        label: raw.accession,
        url: hit.url,
        kind: 'protein',
      });
    }

    if (hit.sourceId === 'kegg' && raw && typeof raw.entry === 'string') {
      pushLink({
        db: 'KEGG',
        id: raw.entry,
        label: `KEGG:${raw.entry}`,
        url: hit.url,
        kind: hit.dataType === '基因' ? 'gene' : 'pathway',
      });
    }

    if ((hit.sourceId === 'reactome' || hit.sourceId === 'plantreactome') && raw && typeof raw.stId === 'string') {
      pushLink({
        db: hit.sourceId === 'plantreactome' ? 'Plant Reactome' : 'Reactome',
        id: raw.stId,
        label: raw.stId,
        url: hit.url,
        kind: 'pathway',
      });
    }

    if (hit.sourceId === 'chembl' && raw && typeof raw.molecule_chembl_id === 'string') {
      pushLink({
        db: 'ChEMBL',
        id: raw.molecule_chembl_id,
        label: raw.molecule_chembl_id,
        url: hit.url,
        kind: 'compound',
      });
    }

    if (hit.sourceId === 'pubchem' && raw && raw.CID) {
      const cid = String(raw.CID);
      pushLink({
        db: 'PubChem',
        id: `CID:${cid}`,
        label: `PubChem:${cid}`,
        url: hit.url,
        kind: 'compound',
      });
    }

    if (hit.sourceId === 'monarch' && raw) {
      const curie = typeof raw.id === 'string' ? raw.id : '';
      if (curie) {
        pushLink({
          db: 'Monarch',
          id: curie,
          label: curie,
          url: `https://monarchinitiative.org/${encodeURIComponent(curie)}`,
          kind: curie.startsWith('MONDO:') || curie.startsWith('HP:') ? 'phenotype' : 'gene',
        });
      }
      if (Array.isArray(raw.xref)) {
        for (const x of raw.xref.slice(0, 3)) {
          const xs = String(x);
          if (xs.startsWith('ENSEMBL:')) {
            const ensId = xs.slice('ENSEMBL:'.length);
            pushLink({
              db: 'Ensembl',
              id: ensId,
              label: ensId,
              url: `https://www.ensembl.org/id/${encodeURIComponent(ensId)}`,
              kind: 'gene',
            }, 'xref');
          } else if (xs.startsWith('OMIM:')) {
            const omimId = xs.slice('OMIM:'.length);
            pushLink({
              db: 'OMIM',
              id: xs,
              label: xs,
              url: `https://www.omim.org/entry/${encodeURIComponent(omimId)}`,
              kind: 'phenotype',
            }, 'xref');
          }
        }
      }
    }

    if (hit.sourceId === 'hpo-jax' && raw && typeof raw.id === 'string') {
      pushLink({
        db: 'HPO',
        id: raw.id,
        label: raw.id,
        url: hit.url,
        kind: 'phenotype',
      });
    }

    if (hit.sourceId === 'encode' && raw && typeof raw.accession === 'string') {
      pushLink({
        db: 'ENCODE',
        id: raw.accession,
        label: raw.accession,
        url: hit.url,
        kind: 'study',
      });
    }

    if (hit.sourceId === 'ebi-biostudies' && raw && typeof raw.accession === 'string') {
      pushLink({
        db: 'BioStudies',
        id: raw.accession,
        label: raw.accession,
        url: hit.url,
        kind: 'study',
      });
    }
  }
  return [...links.values()];
}

function buildGraph(query: string, sections: FederatedBioDossier['sections']): FederatedBioDossier['graph'] {
  const nodes: DossierGraphNode[] = [];
  const edges: DossierGraphEdge[] = [];
  const add = (hit: DossierHitLike, group: DossierGraphNode['group']) => {
    const source = sourceOf(hit);
    const id = `${group}:${source.sourceId}:${source.hitId}:${nodes.length}`;
    const detail = group === 'literature'
      ? publicationYear(hit)
      : [source.species, source.assembly, source.version && `v${source.version}`].filter(Boolean).join(' ');
    nodes.push({
      id, group, sourceId: hit.sourceId, hitId: hit.id, db: hit.sourceName,
      label: truncateLabel(hit.title, 20),
      sublabel: truncateLabel([hit.sourceName, detail].filter(Boolean).join(' · '), 36),
      url: hit.url || hit.interactiveUrl,
    });
    // The center is always the query. Sharing a search result is the only
    // relationship supported by these records without separate evidence.
    edges.push({ from: 'center', to: id, relation: '检索命中' });
  };

  for (const hit of sections.genomics.slice(0, 2)) add(hit, 'gene');
  for (const hit of sections.proteinsAndStructures.slice(0, 3)) {
    add(hit, hit.dataType === '结构模型' || ['rcsb', 'alphafold'].includes(hit.sourceId) ? 'structure' : 'protein');
  }
  for (const hit of sections.pathwaysExpressionTraits.slice(0, 3)) {
    if (['ebi-biostudies', 'encode', 'gtex'].includes(hit.sourceId)) add(hit, 'study');
    else if (hit.dataType === '通路' || hit.sourceId === 'plantreactome') add(hit, 'pathway');
    else add(hit, 'phenotype');
  }
  for (const hit of sections.variantsCompounds.slice(0, 2)) add(hit, hit.dataType === '变异' ? 'phenotype' : 'compound');
  for (const hit of sections.literature.slice(0, 2)) add(hit, 'literature');

  return { centerLabel: truncateLabel(query, 18), centerSublabel: '检索词', nodes, edges };
}

export function synthesizeBioDossier<THit extends DossierHitLike>(
  query: string,
  species: WebApiSpeciesId | 'all',
  hits: THit[],
): FederatedBioDossier<THit> {
  const records = distinctRecords(hits);
  const { identity, locus, primarySpecies, subtitle } = resolveIdentity(query, records);
  const activeDatabaseCount = new Set(hits.map(hit => hit.sourceId)).size;
  const papers = groupLiteratureHits(records);
  const sections: FederatedBioDossier<THit>['sections'] = {
    genomics: [], proteinsAndStructures: [], pathwaysExpressionTraits: [], variantsCompounds: [],
    literature: papers.map(group => group.representative),
  };

  for (const hit of records) {
    if (hit.dataType === '文献') continue;
    if (['蛋白', '结构域', '结构模型'].includes(hit.dataType)) {
      sections.proteinsAndStructures.push(hit);
    } else if (['变异', '化合物'].includes(hit.dataType)) {
      sections.variantsCompounds.push(hit);
    } else if (['通路', '表型/组学'].includes(hit.dataType)
      || ['gtex', 'ols4', 'plantreactome', 'ebi-biostudies', 'encode', 'hpo-jax'].includes(hit.sourceId)) {
      sections.pathwaysExpressionTraits.push(hit);
    } else {
      sections.genomics.push(hit);
    }
  }

  const dimensionCoverage = {
    genomics: sections.genomics.length,
    proteins: sections.proteinsAndStructures.length,
    pathwaysAndOmics: sections.pathwaysExpressionTraits.length,
    variantsAndCompounds: sections.variantsCompounds.length,
    literature: sections.literature.length,
  };
  const uniqueCount = Object.values(dimensionCoverage).reduce((sum, n) => sum + n, 0);
  const articleCount = papers.reduce((sum, paper) => sum + paper.sources.length, 0);
  const summary = hits.length
    ? [
      `“${query}”在 ${activeDatabaseCount} 个数据库中命中 ${hits.length} 条记录${uniqueCount < hits.length ? `，去重后保留 ${uniqueCount} 条` : ''}。`,
      articleCount ? `${articleCount} 条文献记录对应 ${papers.length} 篇文献。` : '',
      uniqueCount > 1 ? '同次检索的不同条目之间是否存在生物学关联，需查阅原始证据。' : '',
    ].join('')
    : `未找到“${query}”的相关记录，请检查检索词与物种范围。`;

  return {
    identity,
    entityTitle: identity.symbol || query,
    entitySubtitle: subtitle,
    summary,
    primarySpecies,
    locus,
    activeDatabaseCount,
    dimensionCoverage,
    crossLinks: collectLinks(records),
    sections,
    literatureSources: papers.map(({ representative, sources, doi, pmid, year }) => ({
      hitId: representative.id, sourceId: representative.sourceId,
      doi, pmid, year, sources: sources.map(sourceOf),
    })),
    graph: buildGraph(query, sections),
    crossSpeciesJumps: buildCrossSpeciesJumps(query, species, primarySpecies),
  };
}
