// Federated multi-database search & normalization layer across TRACE Lab's 95+ public
// multi-species bioinformatics WebAPIs with species-scoped routing, faceted filtering,
// organic cross-database dossier synthesis, and scientific visualization aggregation.

import { invokeWebApi, type WebApiInvokeSuccess } from './invoke';
import { buildBioImageProxyUrl } from './imageProxy';
import { mapWithConcurrency, waitForRequest } from './requestControl';
import { WEB_API_SPECIES_META, type WebApiSpeciesId } from './registry';
import {
  synthesizeBioDossier,
  publicationYear,
  type DossierCrossLink,
  type DossierCrossSpeciesJump,
  type DossierGraphEdge,
  type DossierGraphNode,
  type FederatedBioDossier,
} from '../../shared/bioDossier';

export type {
  DossierCrossLink,
  DossierCrossSpeciesJump,
  DossierGraphEdge,
  DossierGraphNode,
  FederatedBioDossier,
};

import {
  FEDERATED_BIO_TOOLS,
  type FederatedBioToolId,
  type FederatedDataType,
  type FederatedVisualAsset,
  type FederatedPortalWindow,
  type FederatedAnalytics,
  type FederatedHit,
  type FederatedSourceStatus,
  type FederatedFacetBucket,
  type FederatedSearchResponse,
} from '../../shared/federatedSearch';
export * from '../../shared/federatedSearch';

const FEDERATED_CONCURRENCY = 6;
const FEDERATED_TIMEOUT_MS = 12_000;

export interface FederatedSearchDeps {
  signal?: AbortSignal;
  /** One elapsed-time budget for all sources, including queued calls and fallbacks. */
  timeoutMs?: number;
  invokeApi?: typeof invokeWebApi;
  species?: WebApiSpeciesId | 'all';
}

const PLANT_GENE_ID_RE = /^(?:Traes[A-Za-z0-9_.]+|Os\d+g\d+|LOC_Os\d+g\d+|Zm\d+[a-z]+\d+|AT[1-5MC]G\d+|HORVU[A-Za-z0-9_.]+|Glyma\.[A-Za-z0-9_.]+)$/i;
const WHEAT_QUERY_RE = /wheat|小麦|traes[a-z0-9_]*|iwgsc|triticum|\b(?:lr|yr|sr|pm|rht|vrn|ppd|fhb)\d+[a-z0-9-]*\b/i;
const RICE_QUERY_RE = /rice|水稻|oryza|os\d+g\d+|loc_os\d+g\d+|\b(?:gs3|hd1|dep1|gn1a|sd1|gw2|ipa1)\b/i;
const UNIPROT_ACC_RE = /^(?:[OPQ][0-9][A-Z0-9]{3}[0-9]|[A-NR-Z][0-9](?:[A-Z][A-Z0-9]{2}[0-9]){1,2})$/;
const PDB_ID_RE = /^[0-9][A-Za-z0-9]{3}$/;
const ENSEMBL_ID_RE = /^ENS[A-Z]*[GTPE]\d{6,}$/i;

function stripHtml(text: unknown): string {
  return String(text ?? '')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function asObj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

const TAXID_TO_SPECIES: Record<string, string> = {
  '9606': 'Homo sapiens',
  '10090': 'Mus musculus',
  '10116': 'Rattus norvegicus',
  '7955': 'Danio rerio',
  '7227': 'Drosophila melanogaster',
  '3702': 'Arabidopsis thaliana',
  '4565': 'Triticum aestivum',
  '4530': 'Oryza sativa',
  '39947': 'Oryza sativa',
  '4577': 'Zea mays',
  '3847': 'Glycine max',
  '9823': 'Sus scrofa',
  '9913': 'Bos taurus',
  '9031': 'Gallus gallus',
};

type SpeciesScope = Exclude<WebApiSpeciesId, 'universal'>;

// Scoped tasks may use different endpoints on the same service. For example,
// the rice KEGG lookup is a gene search, not the general pathway search.
const SCOPED_TOPIC_SOURCES: Record<Exclude<FederatedBioToolId, 'all'>, readonly string[]> = {
  gene: [
    'mygene', 'ensembl-plants', 'ensembl-livestock', 'kegg', 'maizemine', 'thalemine', 'tair',
    'hgnc', 'gtex', 'humanmine', 'mousemine', 'flymine', 'zfin', 'rgd',
  ],
  protein: ['uniprot'],
  pathway: ['plantreactome', 'reactome'],
  compound: [], // Neither molecule lookup accepts an organism constraint.
  variant: ['gtex', 'monarch', 'myvariant', 'hpo-jax'],
  literature: ['europepmc'],
  plant_microbe: ['ensembl-plants', 'plantreactome', 'faidare', 'maizemine', 'thalemine', 'tair', 'ols4', 'gtdb', 'bvbrc'],
};

const SCOPE_SPECIES: Partial<Record<SpeciesScope, string[]>> = {
  wheat: [TAXID_TO_SPECIES['4565'], 'Hordeum vulgare'],
  rice: [TAXID_TO_SPECIES['4530']],
  'maize-crops': [TAXID_TO_SPECIES['4577'], TAXID_TO_SPECIES['3847']],
  'arabidopsis-plants': [TAXID_TO_SPECIES['3702']],
  human: [TAXID_TO_SPECIES['9606']],
  'model-animals': ['10090', '10116', '7955', '7227'].map(id => TAXID_TO_SPECIES[id]),
  livestock: ['9823', '9913', '9031'].map(id => TAXID_TO_SPECIES[id]),
};

function matchesScope(name: string, scope: SpeciesScope): boolean {
  const normalized = name.trim().replace(/_/g, ' ').toLowerCase();
  return SCOPE_SPECIES[scope]?.some(value =>
    normalized === value.toLowerCase() || normalized.startsWith(value.toLowerCase() + ' '),
  ) ?? false;
}

// Verify multi-species sources before computing counts, analytics or links.
// Other endpoints use a native species constraint or a species-specific index.
function acceptsHit(hit: FederatedHit, scope: SpeciesScope): boolean {
  if (hit.sourceId === 'monarch' || (hit.sourceId === 'ensembl-plants' && asObj(hit.raw)?.id)) {
    return !!hit.species && matchesScope(hit.species, scope);
  }
  if (['mygene', 'uniprot', 'encode'].includes(hit.sourceId)) {
    const raw = asObj(hit.raw);
    const taxon = TAXID_TO_SPECIES[String(raw?.taxid ?? raw?.taxonId)];
    if (scope === 'microbes') return !taxon && !Object.values(TAXID_TO_SPECIES).includes(hit.species ?? '');
    return (!taxon || matchesScope(taxon, scope)) && (!hit.species || matchesScope(hit.species, scope));
  }
  return true;
}

function normalizeMyGene(data: unknown): FederatedHit[] {
  const obj = asObj(data);
  const hits = Array.isArray(obj?.hits) ? obj.hits : [];
  return hits.slice(0, 8).map((item, idx) => {
    const r = asObj(item) || {};
    const symbol = String(r.symbol || r.name || r._id || `Gene-${idx + 1}`);
    const entrez = r.entrezgene ? String(r.entrezgene) : String(r._id || '');
    const rawTax = r.taxid ? String(r.taxid) : '';
    const species = rawTax ? (TAXID_TO_SPECIES[rawTax] || `taxid:${rawTax}`) : undefined;
    return {
      id: `mygene:${entrez || idx}`,
      title: symbol,
      subtitle: entrez ? `NCBI Gene ${entrez}` : undefined,
      description: stripHtml(r.name || r.summary || 'MyGene 基因注释条目'),
      url: /^\d+$/.test(entrez) ? `https://www.ncbi.nlm.nih.gov/gene/${entrez}` : undefined,
      sourceId: 'mygene',
      sourceName: 'MyGene.info',
      dataType: '基因',
      species,
      tags: ['Gene', ...(r.type_of_gene ? [String(r.type_of_gene)] : [])],
      score: typeof r._score === 'number' ? Math.round(r._score * 10) / 10 : undefined,
      scoreLabel: typeof r._score === 'number' ? '相关度' : undefined,
      raw: r,
    };
  });
}

function normalizeEnsemblLookup(data: unknown): FederatedHit[] {
  const r = asObj(data);
  if (!r || !r.id) return [];
  const id = String(r.id);
  const species = r.species ? String(r.species).replace(/_/g, ' ') : undefined;
  return [{
    id: `ensembl:${id}`,
    title: String(r.display_name || id),
    subtitle: `${id} · chr${r.seq_region_name || '?'}:${r.start || '?'}-${r.end || '?'}`,
    description: stripHtml(r.description || `${r.biotype || 'gene'} (${r.assembly_name || 'Ensembl'})`),
    url: `https://www.ensembl.org/id/${encodeURIComponent(id)}`,
    sourceId: 'ensembl',
    sourceName: 'Ensembl REST',
    dataType: '基因',
    species,
    tags: [String(r.biotype || 'Ensembl'), String(r.assembly_name || '')].filter(Boolean),
    raw: r,
  }];
}

function normalizeHgnc(data: unknown): FederatedHit[] {
  const obj = asObj(data);
  const resp = asObj(obj?.response);
  const docs = Array.isArray(resp?.docs) ? resp.docs : [];
  return docs.slice(0, 6).map((item, idx) => {
    const r = asObj(item) || {};
    const symbol = String(r.symbol || `HGNC-${idx + 1}`);
    const hgncId = String(r.hgnc_id || '');
    return {
      id: `hgnc:${hgncId || idx}`,
      title: symbol,
      subtitle: hgncId,
      description: stripHtml(r.name || 'HGNC 人类官方基因命名'),
      url: hgncId ? `https://www.genenames.org/data/gene-symbol-report/#!/hgnc_id/${encodeURIComponent(hgncId)}` : undefined,
      sourceId: 'hgnc',
      sourceName: 'HGNC',
      dataType: '基因',
      species: 'Homo sapiens',
      tags: ['Official Symbol'],
      score: typeof r.score === 'number' ? Math.round(r.score * 10) / 10 : undefined,
      scoreLabel: typeof r.score === 'number' ? '匹配分' : undefined,
      raw: r,
    };
  });
}

function normalizeGeneOntology(data: unknown): FederatedHit[] {
  const obj = asObj(data);
  const docs = Array.isArray(obj?.docs) ? obj.docs : [];
  return docs.slice(0, 6).map((item, idx) => {
    const r = asObj(item) || {};
    const goId = String(r.id || `GO-${idx + 1}`);
    const isGo = /^GO:\d+$/.test(goId);
    const chartDirect = isGo ? `https://www.ebi.ac.uk/QuickGO/services/ontology/go/terms/${encodeURIComponent(goId)}/chart` : undefined;
    return {
      id: `go:${goId}`,
      title: `${goId} · ${String(r.label || '')}`.trim(),
      subtitle: String(r.category || 'Gene Ontology'),
      description: stripHtml(r.label || goId),
      url: isGo ? `https://www.ebi.ac.uk/QuickGO/term/${encodeURIComponent(goId)}` : undefined,
      sourceId: 'geneontology',
      sourceName: 'Gene Ontology',
      dataType: '基因',
      tags: ['GO Term', String(r.category || '')].filter(Boolean),
      thumbnailUrl: chartDirect ? buildBioImageProxyUrl(chartDirect) : undefined,
      interactiveUrl: isGo ? `https://www.ebi.ac.uk/QuickGO/term/${encodeURIComponent(goId)}` : undefined,
      interactiveLabel: isGo ? 'QuickGO 交互图谱' : undefined,
      raw: r,
    };
  });
}

function normalizeUniProt(data: unknown): FederatedHit[] {
  const obj = asObj(data);
  const results = Array.isArray(obj?.results) ? obj.results : [];
  return results.slice(0, 8).map((item, idx) => {
    const r = asObj(item) || {};
    const acc = String(r.primaryAccession || `UP-${idx + 1}`);
    const proteinDesc = asObj(r.proteinDescription);
    const recName = asObj(proteinDesc?.recommendedName);
    const fullName = asObj(recName?.fullName);
    const titleName = String(fullName?.value || r.uniProtkbId || acc);
    const genes = Array.isArray(r.genes) ? r.genes : [];
    const geneSym = asObj(asObj(genes[0])?.geneName)?.value;
    const org = asObj(r.organism);
    const species = org?.scientificName ? String(org.scientificName) : undefined;
    const taxonId = typeof org?.taxonId === 'number' ? org.taxonId : undefined;
    const seq = asObj(r.sequence);
    const length = typeof seq?.length === 'number' ? seq.length : undefined;
    const reviewed = String(r.entryType || '').toLowerCase().includes('swiss-prot');
    const xrefs = Array.isArray(r.uniProtKBCrossReferences) ? r.uniProtKBCrossReferences : [];
    const pdbIds = xrefs
      .map(x => asObj(x))
      .filter(x => x && String(x.database || '').toUpperCase() === 'PDB' && typeof x.id === 'string')
      .map(x => String(x!.id).toUpperCase())
      .slice(0, 6);
    const features = Array.isArray(r.features) ? r.features : [];
    const firstPdb = pdbIds[0];
    const thumbDirect = firstPdb
      ? `https://cdn.rcsb.org/images/structures/${firstPdb.toLowerCase()}_assembly-1.jpeg`
      : undefined;
    return {
      id: `uniprot:${acc}`,
      title: geneSym ? `${String(geneSym)} — ${titleName}` : titleName,
      subtitle: `UniProt ${acc}${r.uniProtkbId ? ` (${r.uniProtkbId})` : ''}${pdbIds.length > 0 ? ` · ${pdbIds.length} PDB` : ''}`,
      description: `${species || 'Unknown organism'}${length ? ` · 长度 ${length} aa` : ''}${reviewed ? ' · Swiss-Prot 已审编' : ''}`,
      url: `https://www.uniprot.org/uniprotkb/${encodeURIComponent(acc)}`,
      sourceId: 'uniprot',
      sourceName: 'UniProtKB',
      dataType: '蛋白',
      species,
      tags: [reviewed ? 'Swiss-Prot' : 'TrEMBL', acc, ...(firstPdb ? [`PDB:${firstPdb}`] : [])],
      score: length,
      scoreLabel: length ? '长度(aa)' : undefined,
      thumbnailUrl: thumbDirect ? buildBioImageProxyUrl(thumbDirect) : undefined,
      interactiveUrl: firstPdb
        ? `https://www.rcsb.org/3d-view/${encodeURIComponent(firstPdb)}`
        : `https://alphafold.ebi.ac.uk/entry/${encodeURIComponent(acc)}`,
      interactiveLabel: firstPdb ? `3D 结构 (${firstPdb})` : 'AlphaFold 3D',
      raw: {
        primaryAccession: acc,
        accession: acc,
        entryType: r.entryType,
        gene: geneSym,
        proteinName: titleName,
        organism: species,
        taxonId,
        length,
        pdbIds,
        features,
        sequence: seq?.value,
        url: `https://www.uniprot.org/uniprotkb/${acc}`,
      },
    };
  });
}

function normalizeInterPro(data: unknown): FederatedHit[] {
  const obj = asObj(data);
  const results = Array.isArray(obj?.results) ? obj.results : [];
  return results.slice(0, 6).map((item, idx) => {
    const r = asObj(item) || {};
    const meta = asObj(r.metadata) || r;
    const acc = String(meta.accession || `IPR-${idx + 1}`);
    const name = String(meta.name || acc);
    const type = String(meta.type || 'domain');
    return {
      id: `interpro:${acc}`,
      title: `${acc} · ${name}`,
      subtitle: `InterPro ${type}`,
      description: `${String(meta.source_database || 'interpro').toUpperCase()} 蛋白家族/结构域条目`,
      url: `https://www.ebi.ac.uk/interpro/entry/InterPro/${encodeURIComponent(acc)}/`,
      sourceId: 'interpro',
      sourceName: 'InterPro',
      dataType: '结构域',
      tags: [type, acc],
      raw: meta,
    };
  });
}

function normalizeAlphaFold(data: unknown): FederatedHit[] {
  const list = Array.isArray(data) ? data : [data];
  return list.slice(0, 4).flatMap((item, idx) => {
    const r = asObj(item);
    if (!r || !r.entryId) return [];
    const entryId = String(r.entryId);
    const acc = String(r.uniprotAccession || '');
    const paeDirect = typeof r.paeImageUrl === 'string' && r.paeImageUrl.startsWith('https://')
      ? r.paeImageUrl
      : acc
        ? `https://alphafold.ebi.ac.uk/files/AF-${encodeURIComponent(acc)}-F1-predicted_aligned_error_v4.png`
        : undefined;
    return [{
      id: `alphafold:${entryId || idx}`,
      title: `${String(r.gene || acc || entryId)} · AlphaFold 3D 预测模型`,
      subtitle: `${entryId} · ${String(r.uniprotDescription || '')}`,
      description: `物种：${String(r.organismScientificName || '未知')} · 版本 v${String(r.latestVersion || '?')} · 支持 PDB/CIF 下载`,
      url: `https://alphafold.ebi.ac.uk/entry/${encodeURIComponent(acc || entryId)}`,
      sourceId: 'alphafold',
      sourceName: 'AlphaFold DB',
      dataType: '结构模型',
      species: r.organismScientificName ? String(r.organismScientificName) : undefined,
      tags: ['3D Structure', acc].filter(Boolean),
      thumbnailUrl: paeDirect ? buildBioImageProxyUrl(paeDirect) : undefined,
      interactiveUrl: `https://alphafold.ebi.ac.uk/entry/${encodeURIComponent(acc || entryId)}`,
      interactiveLabel: 'AlphaFold 3D 交互模型',
      raw: r,
    }];
  });
}

function normalizeRcsb(data: unknown): FederatedHit[] {
  const r = asObj(data);
  if (!r || !r.rcsb_id) return [];
  const id = String(r.rcsb_id);
  const struct = asObj(r.struct);
  const info = asObj(r.rcsb_entry_info);
  const res = Array.isArray(info?.resolution_combined) ? Number(info.resolution_combined[0]) : undefined;
  const imgDirect = `https://cdn.rcsb.org/images/structures/${id.toLowerCase()}_assembly-1.jpeg`;
  return [{
    id: `rcsb:${id}`,
    title: `PDB ${id} — ${String(struct?.title || id)}`,
    subtitle: `${String(info?.experimental_method || 'Structure')}${Number.isFinite(res) ? ` · ${res?.toFixed(2)} Å` : ''}`,
    description: stripHtml(struct?.pdbx_descriptor || struct?.title || ''),
    url: `https://www.rcsb.org/structure/${encodeURIComponent(id)}`,
    sourceId: 'rcsb',
    sourceName: 'RCSB PDB',
    dataType: '结构模型',
    tags: ['PDB', id],
    score: Number.isFinite(res) ? Number(res!.toFixed(2)) : undefined,
    scoreLabel: Number.isFinite(res) ? '分辨率(Å)' : undefined,
    thumbnailUrl: buildBioImageProxyUrl(imgDirect),
    interactiveUrl: `https://www.rcsb.org/3d-view/${encodeURIComponent(id)}`,
    interactiveLabel: 'RCSB Mol* 3D 视窗',
    raw: r,
  }];
}

function normalizeKeggFind(text?: string, dbLabel = 'KEGG Pathway', dataType: FederatedHit['dataType'] = '通路'): FederatedHit[] {
  if (!text) return [];
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  return lines.slice(0, 10).map((line, idx) => {
    const [rawId, ...rest] = line.split('\t');
    const id = (rawId || `kegg-${idx}`).trim();
    const desc = rest.join(' · ').trim() || id;
    const cleanId = id.replace(/^path:/, '');
    const isPathway = dataType === '通路' || /^(?:map|ko|hsa|mmu|ath|osa|taes)\d{4,5}$/i.test(cleanId);
    const pathwayImgDirect = isPathway ? `https://rest.kegg.jp/get/${encodeURIComponent(cleanId)}/image` : undefined;
    return {
      id: `kegg:${id}`,
      title: `${cleanId} — ${desc}`,
      subtitle: dbLabel,
      description: desc,
      url: isPathway
        ? `https://www.kegg.jp/pathway/${encodeURIComponent(cleanId)}`
        : `https://www.kegg.jp/entry/${encodeURIComponent(cleanId)}`,
      sourceId: 'kegg',
      sourceName: 'KEGG',
      dataType,
      tags: ['KEGG', cleanId],
      thumbnailUrl: pathwayImgDirect ? buildBioImageProxyUrl(pathwayImgDirect) : undefined,
      interactiveUrl: isPathway ? `https://www.kegg.jp/pathway/${encodeURIComponent(cleanId)}` : undefined,
      interactiveLabel: isPathway ? 'KEGG 交互通路图' : undefined,
      raw: { id, entry: cleanId, description: desc, pathwayImageUrl: pathwayImgDirect, url: `https://www.kegg.jp/entry/${cleanId}` },
    };
  });
}

function normalizeReactome(
  data: unknown, sourceId: 'reactome' | 'plantreactome', sourceName: string, scope?: SpeciesScope,
): FederatedHit[] {
  const obj = asObj(data);
  const groups = Array.isArray(obj?.results) ? obj.results : [];
  const out: FederatedHit[] = [];
  for (const g of groups) {
    const gObj = asObj(g);
    const entries = Array.isArray(gObj?.entries) ? gObj.entries : [];
    for (const item of entries) {
      if (out.length >= 8) break;
      const r = asObj(item) || {};
      const stId = String(r.stId || r.dbId || out.length);
      const name = stripHtml(r.name || stId);
      const names = Array.isArray(r.species) ? r.species.map(String) : [String(r.species || '')];
      const species = scope ? names.find(name => matchesScope(name, scope)) : names[0];
      if (scope && !species) continue;
      const baseHost = sourceId === 'plantreactome' ? 'https://plantreactome.gramene.org' : 'https://reactome.org';
      const hasDiagram = /^R-[A-Z]{3}-\d+$/i.test(stId);
      const diagramDirect = hasDiagram
        ? `${baseHost}/ContentService/exporter/diagram/${encodeURIComponent(stId)}.png?quality=6`
        : undefined;
      out.push({
        id: `${sourceId}:${stId}`,
        title: name,
        subtitle: `${stId}${r.exactType ? ` · ${r.exactType}` : ''}`,
        description: stripHtml(r.summation || `${sourceName} ${r.exactType || 'Pathway'}`),
        url: `${baseHost}/content/detail/${encodeURIComponent(stId)}`,
        sourceId,
        sourceName,
        dataType: sourceId === 'plantreactome' ? '植物/作物' : '通路',
        species: species || undefined,
        tags: [String(r.exactType || 'Pathway'), stId],
        thumbnailUrl: diagramDirect ? buildBioImageProxyUrl(diagramDirect) : undefined,
        interactiveUrl: hasDiagram ? `${baseHost}/PathwayBrowser/#/${encodeURIComponent(stId)}` : undefined,
        interactiveLabel: hasDiagram ? 'Reactome 通路浏览器' : undefined,
        raw: r,
      });
    }
    if (out.length >= 8) break;
  }
  return out;
}

function normalizeChembl(data: unknown): FederatedHit[] {
  const obj = asObj(data);
  const molecules = Array.isArray(obj?.molecules) ? obj.molecules : [];
  return molecules.slice(0, 8).map((item, idx) => {
    const r = asObj(item) || {};
    const id = String(r.molecule_chembl_id || `CHEMBL-${idx + 1}`);
    const props = asObj(r.molecule_properties);
    const structs = asObj(r.molecule_structures);
    const mw = Number(props?.full_mwt);
    const formula = props?.full_molformula ? String(props.full_molformula) : '';
    const name = String(r.pref_name || id);
    const svgDirect = /^CHEMBL\d+$/i.test(id)
      ? `https://www.ebi.ac.uk/chembl/api/data/image/${encodeURIComponent(id)}.svg`
      : undefined;
    return {
      id: `chembl:${id}`,
      title: name,
      subtitle: `${id}${formula ? ` · ${formula}` : ''}`,
      description: `${String(r.molecule_type || 'Small molecule')}${Number.isFinite(mw) ? ` · 分子量 ${mw.toFixed(1)} Da` : ''}${r.max_phase ? ` · 临床最高阶段 Phase ${r.max_phase}` : ''}`,
      url: `https://www.ebi.ac.uk/chembl/compound_report_card/${encodeURIComponent(id)}/`,
      sourceId: 'chembl',
      sourceName: 'ChEMBL',
      dataType: '化合物',
      tags: [id, ...(formula ? [formula] : [])],
      score: Number.isFinite(mw) ? Math.round(mw * 10) / 10 : undefined,
      scoreLabel: Number.isFinite(mw) ? '分子量(Da)' : undefined,
      thumbnailUrl: svgDirect ? buildBioImageProxyUrl(svgDirect) : undefined,
      interactiveUrl: `https://www.ebi.ac.uk/chembl/compound_report_card/${encodeURIComponent(id)}/`,
      interactiveLabel: 'ChEMBL 药物报告',
      raw: {
        molecule_chembl_id: id,
        chembl_id: id,
        name,
        formula,
        molecular_weight: Number.isFinite(mw) ? mw : undefined,
        alogp: props?.alogp,
        hbd: props?.hbd,
        hba: props?.hba,
        psa: props?.psa,
        max_phase: r.max_phase,
        smiles: structs?.canonical_smiles,
        url: `https://www.ebi.ac.uk/chembl/compound_report_card/${id}/`,
      },
    };
  });
}

function normalizePubChem(data: unknown): FederatedHit[] {
  const obj = asObj(data);
  const table = asObj(obj?.PropertyTable);
  const props = Array.isArray(table?.Properties) ? table.Properties : [];
  return props.slice(0, 5).map((item, idx) => {
    const r = asObj(item) || {};
    const cid = String(r.CID || idx);
    const mw = Number(r.MolecularWeight);
    const pngDirect = /^\d+$/.test(cid)
      ? `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/${encodeURIComponent(cid)}/PNG?image_size=large`
      : undefined;
    return {
      id: `pubchem:${cid}`,
      title: String(r.IUPACName || `PubChem CID ${cid}`),
      subtitle: `CID ${cid} · ${String(r.MolecularFormula || '')}`,
      description: `分子式 ${String(r.MolecularFormula || '-')} · 分子量 ${Number.isFinite(mw) ? `${mw} Da` : '-'} · SMILES: ${String(r.CanonicalSMILES || r.ConnectivitySMILES || '-').slice(0, 60)}`,
      url: `https://pubchem.ncbi.nlm.nih.gov/compound/${encodeURIComponent(cid)}`,
      sourceId: 'pubchem',
      sourceName: 'PubChem',
      dataType: '化合物',
      tags: [`CID:${cid}`, String(r.MolecularFormula || '')].filter(Boolean),
      score: Number.isFinite(mw) ? Math.round(mw * 10) / 10 : undefined,
      scoreLabel: Number.isFinite(mw) ? '分子量(Da)' : undefined,
      thumbnailUrl: pngDirect ? buildBioImageProxyUrl(pngDirect) : undefined,
      interactiveUrl: /^\d+$/.test(cid) ? `https://pubchem.ncbi.nlm.nih.gov/compound/${encodeURIComponent(cid)}#section=3D-Conformer` : undefined,
      interactiveLabel: 'PubChem 3D 构象',
      raw: r,
    };
  });
}

function normalizeMyVariant(data: unknown): FederatedHit[] {
  const obj = asObj(data);
  const hits = Array.isArray(obj?.hits) ? obj.hits : [];
  return hits.slice(0, 8).map((item, idx) => {
    const r = asObj(item) || {};
    const id = String(r._id || `var-${idx + 1}`);
    const dbsnp = asObj(r.dbsnp);
    const rsid = dbsnp?.rsid ? String(dbsnp.rsid) : undefined;
    const clinvar = asObj(r.clinvar);
    const gene = asObj(clinvar?.gene)?.symbol || asObj(dbsnp?.gene)?.symbol;
    return {
      id: `myvariant:${id}`,
      title: rsid ? `${rsid} (${id})` : id,
      subtitle: gene ? `基因 ${String(gene)}` : 'MyVariant 基因组变异',
      description: stripHtml(clinvar?.rcv ? JSON.stringify(clinvar.rcv).slice(0, 160) : `HGVS 变异位点 ${id}`),
      url: rsid ? `https://www.ncbi.nlm.nih.gov/snp/${encodeURIComponent(rsid)}` : undefined,
      sourceId: 'myvariant',
      sourceName: 'MyVariant.info',
      dataType: '变异',
      species: 'Homo sapiens',
      tags: ['Variant', ...(gene ? [String(gene)] : []), ...(rsid ? [rsid] : [])],
      raw: r,
    };
  });
}

function normalizeEuropePmc(data: unknown): FederatedHit[] {
  const obj = asObj(data);
  const listObj = asObj(obj?.resultList);
  const list = Array.isArray(listObj?.result) ? listObj.result : [];
  return list.slice(0, 8).map((item, idx) => {
    const r = asObj(item) || {};
    const pmid = r.pmid ? String(r.pmid) : '';
    const doi = r.doi ? String(r.doi) : '';
    const cites = typeof r.citedByCount === 'number' ? r.citedByCount : undefined;
    const year = r.pubYear ? String(r.pubYear) : '';
    const journal = r.journalTitle ? String(r.journalTitle) : '';
    return {
      id: `epmc:${r.id || pmid || idx}`,
      title: stripHtml(r.title || 'Untitled article'),
      subtitle: [journal, year, pmid ? `PMID:${pmid}` : '', doi ? `DOI:${doi}` : ''].filter(Boolean).join(' · '),
      description: stripHtml(r.authorString || 'Europe PMC 生物医学文献'),
      url: doi ? `https://doi.org/${doi}` : pmid ? `https://europepmc.org/article/MED/${pmid}` : undefined,
      sourceId: 'europepmc',
      sourceName: 'Europe PMC',
      dataType: '文献',
      tags: ['Paper', ...(year ? [year] : []), ...(r.isOpenAccess === 'Y' ? ['Open Access'] : [])],
      score: cites,
      scoreLabel: cites !== undefined ? '引用数' : undefined,
      raw: r,
    };
  });
}

function normalizeOpenAlex(data: unknown): FederatedHit[] {
  const obj = asObj(data);
  const results = Array.isArray(obj?.results) ? obj.results : [];
  return results.slice(0, 8).map((item, idx) => {
    const r = asObj(item) || {};
    const doi = r.doi ? String(r.doi) : undefined;
    const cites = typeof r.cited_by_count === 'number' ? r.cited_by_count : undefined;
    const year = r.publication_year ? String(r.publication_year) : '';
    return {
      id: `openalex:${r.id || idx}`,
      title: stripHtml(r.display_name || r.title || 'Untitled work'),
      subtitle: [year, doi ? doi.replace(/^https?:\/\/doi\.org\//i, 'DOI:') : ''].filter(Boolean).join(' · '),
      description: `OpenAlex 开放学术图谱 · 引用 ${cites ?? 0} 次`,
      url: doi || (typeof r.id === 'string' ? r.id : undefined),
      sourceId: 'openalex',
      sourceName: 'OpenAlex',
      dataType: '文献',
      tags: ['OpenAlex', ...(year ? [year] : [])],
      score: cites,
      scoreLabel: cites !== undefined ? '引用数' : undefined,
      raw: r,
    };
  });
}

function normalizeCrossref(data: unknown): FederatedHit[] {
  const obj = asObj(data);
  const msg = asObj(obj?.message);
  const items = Array.isArray(msg?.items) ? msg.items : [];
  return items.slice(0, 6).map((item, idx) => {
    const r = asObj(item) || {};
    const title = Array.isArray(r.title) ? String(r.title[0] || '') : String(r.title || '');
    const doi = r.DOI ? String(r.DOI) : '';
    const cites = typeof r['is-referenced-by-count'] === 'number' ? r['is-referenced-by-count'] : undefined;
    const journal = Array.isArray(r['container-title']) ? String(r['container-title'][0] || '') : '';
    return {
      id: `crossref:${doi || idx}`,
      title: stripHtml(title || doi || 'Crossref Record'),
      subtitle: [journal, doi ? `DOI:${doi}` : ''].filter(Boolean).join(' · '),
      description: `Crossref DOI 元数据${cites !== undefined ? ` · 被引 ${cites} 次` : ''}`,
      url: doi ? `https://doi.org/${doi}` : undefined,
      sourceId: 'crossref',
      sourceName: 'Crossref',
      dataType: '文献',
      tags: ['DOI', ...(r.type ? [String(r.type)] : [])],
      score: cites,
      scoreLabel: cites !== undefined ? '引用数' : undefined,
      raw: r,
    };
  });
}

function normalizeGrameneOrTair(data: unknown, sourceId: 'gramene' | 'tair', sourceName: string): FederatedHit[] {
  const obj = asObj(data);
  const docs = Array.isArray(data)
    ? data
    : Array.isArray(asObj(obj?.response)?.docs)
      ? (asObj(obj?.response)!.docs as unknown[])
      : Array.isArray(obj?.docs)
        ? obj.docs
        : [];
  return docs.slice(0, 8).map((item, idx) => {
    const r = asObj(item) || {};
    const id = String(r._id || r.id || r.gene_id || `${sourceId}-${idx + 1}`);
    const name = String(r.name || r.symbol || id);
    const sp = r.system_name || r.taxon_id || (sourceId === 'tair' ? 'Arabidopsis thaliana' : undefined);
    return {
      id: `${sourceId}:${id}`,
      title: name !== id ? `${name} (${id})` : id,
      subtitle: sourceName,
      description: stripHtml(r.description || r.biotype || `${sourceName} 植物基因注释`),
      url: sourceId === 'tair'
        ? `https://www.arabidopsis.org/servlets/TairObject?type=locus&name=${encodeURIComponent(id)}`
        : `https://ensembl.gramene.org/id/${encodeURIComponent(id)}`,
      sourceId,
      sourceName,
      dataType: '植物/作物',
      species: sp ? String(sp).replace(/_/g, ' ') : undefined,
      tags: ['Plant Gene', String(r.biotype || '')].filter(Boolean),
      raw: r,
    };
  });
}

function normalizeGtdb(data: unknown): FederatedHit[] {
  const obj = asObj(data);
  const rows = Array.isArray(obj?.rows) ? obj.rows : Array.isArray(data) ? data : [];
  return rows.slice(0, 6).map((item, idx) => {
    const r = asObj(item) || {};
    const name = String(r.name || r.taxon || `GTDB-${idx + 1}`);
    return {
      id: `gtdb:${name}:${idx}`,
      title: name,
      subtitle: String(r.rank || 'GTDB Taxonomy'),
      description: `GTDB 原核生物基因组分类单元${r.nGenomes ? ` · 含 ${r.nGenomes} 个基因组` : ''}`,
      url: `https://gtdb.ecogenomic.org/tree?r=${encodeURIComponent(name)}`,
      sourceId: 'gtdb',
      sourceName: 'GTDB',
      dataType: '微生物',
      species: name,
      tags: ['Microbe', String(r.rank || 'Taxon')],
      score: typeof r.nGenomes === 'number' ? r.nGenomes : undefined,
      scoreLabel: typeof r.nGenomes === 'number' ? '基因组数' : undefined,
      raw: r,
    };
  });
}

function normalizeBvbrc(data: unknown): FederatedHit[] {
  const rows = Array.isArray(data) ? data : [];
  return rows.slice(0, 6).map((item, idx) => {
    const r = asObj(item) || {};
    const gid = String(r.genome_id || `bvbrc-${idx + 1}`);
    const name = String(r.genome_name || gid);
    return {
      id: `bvbrc:${gid}`,
      title: name,
      subtitle: `BV-BRC Genome ${gid}`,
      description: `${String(r.organism_name || name)}${r.genome_length ? ` · ${(Number(r.genome_length) / 1e6).toFixed(2)} Mb` : ''}${r.isolation_country ? ` · ${r.isolation_country}` : ''}`,
      url: `https://www.bv-brc.org/view/Genome/${encodeURIComponent(gid)}`,
      sourceId: 'bvbrc',
      sourceName: 'BV-BRC',
      dataType: '微生物',
      species: r.species ? String(r.species) : undefined,
      tags: ['Bacterial/Viral Genome', String(r.genome_status || '')].filter(Boolean),
      raw: r,
    };
  });
}

function normalizeInterMine(
  data: unknown,
  sourceId: string,
  sourceName: string,
  basePortal: string,
  dataType: FederatedDataType,
  defaultSpecies: string,
): FederatedHit[] {
  const obj = asObj(data);
  const results = Array.isArray(obj?.results) ? obj.results : [];
  return results.slice(0, 8).map((item, idx) => {
    const r = asObj(item) || {};
    const fields = asObj(r.fields) || {};
    const primaryId = String(fields.primaryIdentifier || fields.secondaryIdentifier || fields.symbol || r.id || `${sourceId}-${idx + 1}`);
    const symbol = fields.symbol ? String(fields.symbol) : '';
    const title = symbol && symbol !== primaryId ? `${symbol} (${primaryId})` : primaryId;
    const itemType = String(r.type || 'Entity');
    const org = String(fields['organism.shortName'] || fields['organism.name'] || defaultSpecies);
    const desc = stripHtml(fields.name || fields.description || fields.briefDescription || `${sourceName} ${itemType} 记录`);
    return {
      id: `${sourceId}:${primaryId}:${idx}`,
      title,
      subtitle: `${sourceName} · ${itemType}`,
      description: desc,
      url: `${basePortal.replace(/\/$/, '')}/portal.do?externalids=${encodeURIComponent(primaryId)}`,
      sourceId,
      sourceName,
      dataType,
      species: org,
      tags: [itemType, org].filter(Boolean),
      score: typeof r.relevance === 'number' ? Number(r.relevance.toFixed(2)) : undefined,
      scoreLabel: typeof r.relevance === 'number' ? '相关性' : undefined,
      raw: r,
    };
  });
}

function normalizeEnsemblPlantsLookup(data: unknown, sourceId = 'ensembl-plants', sourceName = 'Ensembl Plants'): FederatedHit[] {
  const obj = asObj(data);
  if (!obj) return [];
  // Single gene lookup response
  if (obj.id) {
    const id = String(obj.id);
    const species = String(obj.species || 'plants');
    const display = obj.display_name ? String(obj.display_name) : id;
    const biotype = obj.biotype ? String(obj.biotype) : 'gene';
    const region = obj.seq_region_name ? `${obj.seq_region_name}:${obj.start ?? ''}-${obj.end ?? ''}` : '';
    const isPlant = sourceId === 'ensembl-plants';
    const urlBase = isPlant ? 'https://plants.ensembl.org' : 'https://www.ensembl.org';
    return [{
      id: `${sourceId}:${id}`,
      title: display !== id ? `${display} (${id})` : id,
      subtitle: `${species} · ${biotype}${region ? ` · ${region}` : ''}`,
      description: stripHtml(obj.description || `${sourceName} 基因注释（assembly: ${obj.assembly_name || 'Ref'}）`),
      url: `${urlBase}/${encodeURIComponent(species)}/Gene/Summary?g=${encodeURIComponent(id)}`,
      sourceId,
      sourceName,
      dataType: isPlant ? '植物/作物' : '基因',
      species: species.replace(/_/g, ' '),
      tags: [biotype, String(obj.assembly_name || ''), String(obj.source || '')].filter(Boolean),
      raw: obj,
    }];
  }
  // Assembly summary response
  if (obj.assembly_name || obj.default_coord_system_version) {
    const asm = String(obj.assembly_name || obj.default_coord_system_version);
    const acc = String(obj.assembly_accession || '');
    const karyo = Array.isArray(obj.karyotype) ? obj.karyotype.slice(0, 8).join(', ') : '';
    return [{
      id: `${sourceId}:asm:${asm}`,
      title: `参考基因组 ${asm}`,
      subtitle: `${acc || sourceName} · ${obj.assembly_date || ''}`,
      description: `基因组总长 ${obj.golden_path ? `${Math.round(Number(obj.golden_path) / 1e6)} Mb` : 'N/A'}${karyo ? ` · 染色体: ${karyo}` : ''}`,
      url: sourceId === 'ensembl-plants' ? 'https://plants.ensembl.org/' : 'https://www.ensembl.org/',
      sourceId,
      sourceName,
      dataType: sourceId === 'ensembl-plants' ? '植物/作物' : '基因',
      tags: [asm, acc].filter(Boolean),
      raw: obj,
    }];
  }
  return [];
}

function normalizeFaidareBrapi(data: unknown): FederatedHit[] {
  const obj = asObj(data);
  const res = asObj(obj?.result);
  const rows = Array.isArray(res?.data) ? res.data : [];
  return rows.slice(0, 8).map((item, idx) => {
    const r = asObj(item) || {};
    const acc = String(r.accessionNumber || r.germplasmDbId || r.germplasmName || `FAIDARE-${idx + 1}`);
    const name = String(r.germplasmName || acc);
    const crop = String(r.commonCropName || 'Crop');
    const species = [r.genus, r.species].filter(Boolean).join(' ') || crop;
    return {
      id: `faidare:${acc}:${idx}`,
      title: name,
      subtitle: `FAIDARE BrAPI · ${crop} · ${acc}`,
      description: stripHtml(
        [r.instituteName, r.countryOfOriginCode ? `Origin: ${r.countryOfOriginCode}` : '', r.pedigree ? `Pedigree: ${r.pedigree}` : '']
          .filter(Boolean)
          .join(' | ') || `${crop} 国际种质资源记录`,
      ),
      url: `https://urgi.versailles.inrae.fr/faidare/germplasm?id=${encodeURIComponent(String(r.germplasmDbId || acc))}`,
      sourceId: 'faidare',
      sourceName: 'FAIDARE BrAPI',
      dataType: '植物/作物',
      species,
      tags: [crop, String(r.biologicalStatusOfAccessionDescription || 'Germplasm')].filter(Boolean),
      raw: r,
    };
  });
}

function normalizeNcbiDatasets(data: unknown, defaultSpecies: string): FederatedHit[] {
  const obj = asObj(data);
  const reports = Array.isArray(obj?.reports) ? obj.reports : [];
  return reports.slice(0, 6).map((item, idx) => {
    const r = asObj(item) || {};
    const gene = asObj(r.gene);
    if (gene) {
      const sym = String(gene.symbol || gene.gene_id || `Gene-${idx + 1}`);
      const gid = String(gene.gene_id || '');
      const org = String(gene.taxname || defaultSpecies);
      return {
        id: `ncbi-datasets:gene:${gid || sym}:${idx}`,
        title: sym,
        subtitle: `NCBI Gene ${gid} · ${org}`,
        description: stripHtml(gene.description || `${org} NCBI 注释基因`),
        url: gid ? `https://www.ncbi.nlm.nih.gov/gene/${encodeURIComponent(gid)}` : 'https://www.ncbi.nlm.nih.gov/datasets/',
        sourceId: 'ncbi-datasets',
        sourceName: 'NCBI Datasets v2',
        dataType: '基因',
        species: org,
        tags: [String(gene.type || 'GENE'), org].filter(Boolean),
        raw: r,
      };
    }
    const acc = String(r.accession || r.current_accession || `ASM-${idx + 1}`);
    const orgObj = asObj(r.organism);
    const asmInfo = asObj(r.assembly_info);
    const orgName = String(orgObj?.organism_name || defaultSpecies);
    const asmName = String(asmInfo?.assembly_name || acc);
    return {
      id: `ncbi-datasets:asm:${acc}:${idx}`,
      title: `${asmName} (${acc})`,
      subtitle: `NCBI Genome · ${orgName} · ${asmInfo?.assembly_level || 'Assembly'}`,
      description: stripHtml(`物种 ${orgName} 参考组装 ${asmName}，发布时间 ${asmInfo?.release_date || 'N/A'}`),
      url: `https://www.ncbi.nlm.nih.gov/datasets/genome/${encodeURIComponent(acc)}/`,
      sourceId: 'ncbi-datasets',
      sourceName: 'NCBI Datasets v2',
      dataType: '基因',
      species: orgName,
      tags: [String(asmInfo?.assembly_level || 'Genome'), acc].filter(Boolean),
      raw: r,
    };
  });
}

function normalizeGtex(data: unknown): FederatedHit[] {
  const obj = asObj(data);
  const rows = Array.isArray(obj?.data) ? obj.data : [];
  return rows.slice(0, 6).map((item, idx) => {
    const r = asObj(item) || {};
    const sym = String(r.geneSymbol || r.gencodeId || `GTEx-${idx + 1}`);
    const gencode = String(r.gencodeId || '');
    return {
      id: `gtex:${gencode || sym}:${idx}`,
      title: sym,
      subtitle: `GTEx v10 · ${gencode} · ${r.chromosome || ''}`,
      description: stripHtml(r.description || `${sym} 人体 54 组织表达与 eQTL 参考基因`),
      url: `https://gtexportal.org/home/gene/${encodeURIComponent(sym)}`,
      sourceId: 'gtex',
      sourceName: 'GTEx Portal v2',
      dataType: '基因',
      species: 'Homo sapiens',
      tags: ['GTEx', String(r.geneType || 'gene')].filter(Boolean),
      raw: r,
    };
  });
}

function normalizeOls4(data: unknown): FederatedHit[] {
  const obj = asObj(data);
  const resp = asObj(obj?.response);
  const docs = Array.isArray(resp?.docs) ? resp.docs : [];
  return docs.slice(0, 6).map((item, idx) => {
    const r = asObj(item) || {};
    const oboId = String(r.obo_id || r.short_form || `OLS-${idx + 1}`);
    const label = String(r.label || oboId);
    const onto = String(r.ontology_name || '').toUpperCase();
    const descArr = Array.isArray(r.description) ? r.description : [];
    return {
      id: `ols4:${oboId}:${idx}`,
      title: `${label} (${oboId})`,
      subtitle: `EBI OLS4 · ${onto || 'Ontology'}`,
      description: stripHtml(descArr[0] || `${onto} 标准生物性状/组织本体术语`),
      url: typeof r.iri === 'string' && /^https?:\/\//.test(r.iri)
        ? r.iri
        : `https://www.ebi.ac.uk/ols4/search?q=${encodeURIComponent(label)}`,
      sourceId: 'ols4',
      sourceName: 'EBI OLS4 本体',
      dataType: '植物/作物',
      tags: [onto, oboId].filter(Boolean),
      raw: r,
    };
  });
}

function normalizeAgrSearch(data: unknown, sourceId: string, sourceName: string, defaultSpecies: string): FederatedHit[] {
  const obj = asObj(data);
  const results = Array.isArray(obj?.results) ? obj.results : [];
  return results.slice(0, 6).map((item, idx) => {
    const r = asObj(item) || {};
    const id = String(r.id || r.primaryKey || `${sourceId}-${idx + 1}`);
    const name = String(r.symbol || r.name || id);
    const sp = String(r.species || defaultSpecies);
    return {
      id: `${sourceId}:${id}:${idx}`,
      title: name,
      subtitle: `${sourceName} · ${id}`,
      description: stripHtml(r.name_key || r.description || `${sp} 模式动物基因记录`),
      url: `https://www.alliancegenome.org/gene/${encodeURIComponent(id)}`,
      sourceId,
      sourceName,
      dataType: '基因',
      species: sp,
      tags: [sourceName, sp].filter(Boolean),
      raw: r,
    };
  });
}

function normalizeEnaPortal(data: unknown, defaultSpecies?: string): FederatedHit[] {
  const rows = Array.isArray(data) ? data : [];
  return rows.slice(0, 6).map((item, idx) => {
    const r = asObj(item) || {};
    const acc = String(r.accession || r.run_accession || r.study_accession || `ENA-${idx + 1}`);
    return {
      id: `ena:${acc}:${idx}`,
      title: acc,
      subtitle: `EBI ENA · TaxID ${r.tax_id || 'N/A'}`,
      description: stripHtml(r.description || r.scientific_name || `ENA 测序/组装档案 ${acc}`),
      url: `https://www.ebi.ac.uk/ena/browser/view/${encodeURIComponent(acc)}`,
      sourceId: 'ena-portal',
      sourceName: 'EBI ENA Portal',
      dataType: '基因',
      species: String(r.scientific_name || defaultSpecies || ''),
      tags: ['ENA', acc].filter(Boolean),
      raw: r,
    };
  });
}

function normalizeBioStudies(data: unknown, defaultSpecies?: string): FederatedHit[] {
  const obj = asObj(data);
  const rows = Array.isArray(obj?.hits) ? obj.hits : [];
  return rows.slice(0, 5).map((item, idx) => {
    const r = asObj(item) || {};
    const acc = String(r.accession || `BS-${idx + 1}`);
    const title = stripHtml(r.title || acc);
    const author = stripHtml(r.author || '');
    const release = r.release_date ? String(r.release_date) : '';
    const files = typeof r.files === 'number' ? r.files : undefined;
    return {
      id: `biostudies:${acc}:${idx}`,
      title,
      subtitle: [`EBI BioStudies ${acc}`, release, files !== undefined ? `${files} 文件` : ''].filter(Boolean).join(' · '),
      description: stripHtml(r.content || author || `EBI BioStudies / ArrayExpress 公开多组学研究 ${acc}`).slice(0, 220),
      url: `https://www.ebi.ac.uk/biostudies/studies/${encodeURIComponent(acc)}`,
      sourceId: 'ebi-biostudies',
      sourceName: 'EBI BioStudies',
      dataType: '表型/组学',
      species: defaultSpecies,
      tags: ['Omics Study', acc, ...(release ? [release.slice(0, 4)] : [])].filter(Boolean),
      score: files,
      scoreLabel: files !== undefined ? '文件数' : undefined,
      raw: r,
    };
  });
}

function normalizeMonarch(data: unknown): FederatedHit[] {
  const obj = asObj(data);
  const items = Array.isArray(obj?.items) ? obj.items : [];
  return items.slice(0, 5).map((item, idx) => {
    const r = asObj(item) || {};
    const id = String(r.id || `MONARCH-${idx + 1}`);
    const name = String(r.name || id);
    const cat = String(r.category || 'Entity').replace(/^biolink:/, '');
    const species = r.in_taxon_label ? String(r.in_taxon_label) : undefined;
    const syns = Array.isArray(r.synonym) ? r.synonym.slice(0, 3).map(String) : [];
    const xrefs = Array.isArray(r.xref) ? r.xref.slice(0, 3).map(String) : [];
    return {
      id: `monarch:${id}:${idx}`,
      title: name !== id ? `${name} (${id})` : id,
      subtitle: [`Monarch ${cat}`, ...xrefs].filter(Boolean).join(' · '),
      description: stripHtml(r.description || (syns.length > 0 ? `别名：${syns.join(' / ')}` : `Monarch 跨物种基因-表型-疾病图谱节点 (${cat})`)),
      url: `https://monarchinitiative.org/${encodeURIComponent(id)}`,
      sourceId: 'monarch',
      sourceName: 'Monarch 图谱',
      dataType: cat === 'Gene' ? '基因' : '表型/组学',
      species,
      tags: ['Monarch', cat, id].filter(Boolean),
      raw: r,
    };
  });
}

function normalizeHpoJax(data: unknown): FederatedHit[] {
  const obj = asObj(data);
  const terms = Array.isArray(obj?.terms) ? obj.terms : [];
  return terms.slice(0, 5).map((item, idx) => {
    const r = asObj(item) || {};
    const id = String(r.id || `HP-${idx + 1}`);
    const name = String(r.name || id);
    return {
      id: `hpo:${id}:${idx}`,
      title: `${name} (${id})`,
      subtitle: 'HPO 人类表型本体',
      description: stripHtml(r.definition || `人类临床表型标准本体术语 ${id}`).slice(0, 220),
      url: `https://hpo.jax.org/browse/term/${encodeURIComponent(id)}`,
      sourceId: 'hpo-jax',
      sourceName: 'HPO 表型本体',
      dataType: '表型/组学',
      species: 'Homo sapiens',
      tags: ['HPO', id].filter(Boolean),
      raw: r,
    };
  });
}

function normalizeEncode(data: unknown): FederatedHit[] {
  const obj = asObj(data);
  const rows = Array.isArray(obj?.['@graph']) ? (obj!['@graph'] as unknown[]) : [];
  return rows.slice(0, 4).map((item, idx) => {
    const r = asObj(item) || {};
    const acc = String(r.accession || `ENCODE-${idx + 1}`);
    const assay = String(r.assay_title || r.assay_term_name || 'Epigenomics');
    const targetObj = asObj(r.target);
    const targetLabel = targetObj?.label ? String(targetObj.label) : '';
    const biosample = r.biosample_summary ? String(r.biosample_summary) : '';
    return {
      id: `encode:${acc}:${idx}`,
      title: targetLabel ? `${assay} · ${targetLabel} (${acc})` : `${assay} (${acc})`,
      subtitle: `ENCODE · ${acc}`,
      description: stripHtml(biosample || r.description || `ENCODE 功能基因组实验 ${acc}`).slice(0, 220),
      url: `https://www.encodeproject.org/experiments/${encodeURIComponent(acc)}/`,
      sourceId: 'encode',
      sourceName: 'ENCODE 表观组',
      dataType: '表型/组学',
      species: /Mus musculus/i.test(biosample) ? 'Mus musculus' : 'Homo sapiens',
      tags: ['ENCODE', assay, acc].filter(Boolean),
      raw: r,
    };
  });
}

function normalizePubTator3(data: unknown): FederatedHit[] {
  const rows = Array.isArray(data) ? data : [];
  return rows.slice(0, 4).map((item, idx) => {
    const r = asObj(item) || {};
    const id = String(r._id || `PT3-${idx + 1}`);
    const name = String(r.name || id);
    const biotype = String(r.biotype || 'entity');
    const db = r.db ? String(r.db) : '';
    const dbId = r.db_id ? String(r.db_id) : '';
    return {
      id: `pubtator3:${id}:${idx}`,
      title: `${name} (${id})`,
      subtitle: [`PubTator 3.0 · ${biotype}`, db && dbId ? `${db}:${dbId}` : ''].filter(Boolean).join(' · '),
      description: stripHtml(`NCBI PubTator 3.0 语义文献实体标准节点：${name}（${r.description || '跨物种文献关系图谱'}）`),
      url: `https://www.ncbi.nlm.nih.gov/research/pubtator3/publications?text=${encodeURIComponent(id)}`,
      sourceId: 'pubtator3',
      sourceName: 'PubTator 3.0',
      dataType: '表型/组学',
      tags: ['PubTator3', biotype, ...(dbId ? [dbId] : [])].filter(Boolean),
      raw: r,
    };
  });
}

function buildVisualGalleryAndPortals(
  tool: FederatedBioToolId,
  hits: FederatedHit[],
): { visualGallery: FederatedVisualAsset[]; portalLinks: FederatedPortalWindow[] } {
  const gallery: FederatedVisualAsset[] = [];
  const seenImg = new Set<string>();
  const pushVisual = (item: FederatedVisualAsset) => {
    if (seenImg.has(item.directImageUrl) || gallery.length >= 16) return;
    seenImg.add(item.directImageUrl);
    gallery.push(item);
  };

  const portals: FederatedPortalWindow[] = [];
  const seenPortal = new Set<string>();
  const pushPortal = (item: FederatedPortalWindow) => {
    if (seenPortal.has(item.url) || portals.length >= 10) return;
    seenPortal.add(item.url);
    portals.push(item);
  };

  let primaryGeneSymbol = '';
  let primaryTaxonId: number | undefined;
  let primaryEntrez = '';
  let primaryUniprot = '';
  let primaryPdb = '';
  let primaryCid = '';
  let primaryPathwayId = '';
  let primaryReactomeId = '';

  // 1. 提取实体标识符并直接收集命中条目的官方科学图像
  for (const hit of hits) {
    const raw = asObj(hit.raw);

    if (hit.sourceId === 'mygene' && raw) {
      if (!primaryGeneSymbol && typeof raw.symbol === 'string' && raw.symbol) {
        primaryGeneSymbol = raw.symbol;
        if (typeof raw.taxid === 'number') primaryTaxonId = raw.taxid;
      }
      if (!primaryEntrez && (typeof raw.entrezgene === 'number' || typeof raw.entrezgene === 'string')) {
        primaryEntrez = String(raw.entrezgene);
      }
    }

    if (hit.sourceId === 'uniprot' && raw) {
      const acc = String(raw.primaryAccession || raw.accession || '');
      const geneSym = typeof raw.gene === 'string' ? raw.gene : '';
      if (!primaryUniprot && acc) primaryUniprot = acc;
      if (!primaryGeneSymbol && geneSym) {
        primaryGeneSymbol = geneSym;
        if (typeof raw.taxonId === 'number') primaryTaxonId = raw.taxonId;
      }
      const pdbIds = Array.isArray(raw.pdbIds) ? raw.pdbIds.map(String) : [];
      for (const pdbId of pdbIds.slice(0, 2)) {
        if (!primaryPdb) primaryPdb = pdbId;
        const direct = `https://cdn.rcsb.org/images/structures/${pdbId.toLowerCase()}_assembly-1.jpeg`;
        pushVisual({
          id: `pdb-3d:${pdbId}`,
          kind: 'structure_3d',
          title: `PDB ${pdbId} · 3D 晶体结构`,
          subtitle: `${geneSym || acc} (${String(raw.organism || 'UniProt')})`,
          sourceName: 'RCSB PDB',
          imageUrl: buildBioImageProxyUrl(direct),
          directImageUrl: direct,
          interactiveUrl: `https://www.rcsb.org/3d-view/${encodeURIComponent(pdbId)}`,
          interactiveLabel: '打开 Mol* 3D 视窗',
          tags: ['PDB', pdbId, acc].filter(Boolean),
        });
      }
    }

    if (hit.sourceId === 'rcsb' && raw && typeof raw.rcsb_id === 'string') {
      const pdbId = raw.rcsb_id.toUpperCase();
      if (!primaryPdb) primaryPdb = pdbId;
      const direct = `https://cdn.rcsb.org/images/structures/${pdbId.toLowerCase()}_assembly-1.jpeg`;
      pushVisual({
        id: `pdb-3d:${pdbId}`,
        kind: 'structure_3d',
        title: `PDB ${pdbId} · 生物组装体 3D 渲染`,
        subtitle: hit.subtitle || hit.title,
        sourceName: 'RCSB PDB',
        imageUrl: buildBioImageProxyUrl(direct),
        directImageUrl: direct,
        interactiveUrl: `https://www.rcsb.org/3d-view/${encodeURIComponent(pdbId)}`,
        interactiveLabel: '打开 Mol* 3D 视窗',
        tags: ['PDB', pdbId],
      });
    }

    if (hit.sourceId === 'alphafold' && raw) {
      const acc = String(raw.uniprotAccession || '');
      if (!primaryUniprot && acc) primaryUniprot = acc;
      const paeDirect = typeof raw.paeImageUrl === 'string' && raw.paeImageUrl.startsWith('https://')
        ? raw.paeImageUrl
        : acc
          ? `https://alphafold.ebi.ac.uk/files/AF-${encodeURIComponent(acc)}-F1-predicted_aligned_error_v4.png`
          : '';
      if (paeDirect) {
        pushVisual({
          id: `af-pae:${acc || hit.id}`,
          kind: 'alphafold_pae',
          title: `${String(raw.gene || acc)} · AlphaFold PAE 置信矩阵`,
          subtitle: `${String(raw.entryId || acc)} · 预测比对误差热图`,
          sourceName: 'AlphaFold DB',
          imageUrl: buildBioImageProxyUrl(paeDirect),
          directImageUrl: paeDirect,
          interactiveUrl: `https://alphafold.ebi.ac.uk/entry/${encodeURIComponent(acc)}`,
          interactiveLabel: '打开 AlphaFold 3D 视窗',
          tags: ['AlphaFold', 'PAE', acc].filter(Boolean),
        });
      }
    }

    if (hit.sourceId === 'kegg' && raw && typeof raw.pathwayImageUrl === 'string') {
      const cleanId = String(raw.entry || '');
      if (!primaryPathwayId && cleanId) primaryPathwayId = cleanId;
      pushVisual({
        id: `kegg-map:${cleanId}`,
        kind: 'pathway_map',
        title: `${cleanId} · KEGG 通路图谱`,
        subtitle: String(raw.description || hit.description),
        sourceName: 'KEGG',
        imageUrl: buildBioImageProxyUrl(raw.pathwayImageUrl),
        directImageUrl: raw.pathwayImageUrl,
        interactiveUrl: `https://www.kegg.jp/pathway/${encodeURIComponent(cleanId)}`,
        interactiveLabel: '打开 KEGG 交互通路图',
        tags: ['KEGG', cleanId],
      });
    }

    if ((hit.sourceId === 'reactome' || hit.sourceId === 'plantreactome') && raw && typeof raw.stId === 'string') {
      const stId = raw.stId;
      if (/^R-[A-Z]{3}-\d+$/i.test(stId)) {
        if (!primaryReactomeId) primaryReactomeId = stId;
        const baseHost = hit.sourceId === 'plantreactome' ? 'https://plantreactome.gramene.org' : 'https://reactome.org';
        const direct = `${baseHost}/ContentService/exporter/diagram/${encodeURIComponent(stId)}.png?quality=6`;
        pushVisual({
          id: `reactome-diag:${stId}`,
          kind: 'pathway_map',
          title: `${hit.title} · 通路流程图`,
          subtitle: `${stId}${hit.species ? ` · ${hit.species}` : ''}`,
          sourceName: hit.sourceName,
          imageUrl: buildBioImageProxyUrl(direct),
          directImageUrl: direct,
          interactiveUrl: `${baseHost}/PathwayBrowser/#/${encodeURIComponent(stId)}`,
          interactiveLabel: '打开 Reactome 通路浏览器',
          tags: [hit.sourceName, stId],
        });
      }
    }

    if (hit.sourceId === 'pubchem' && raw && raw.CID) {
      const cid = String(raw.CID);
      if (!primaryCid && /^\d+$/.test(cid)) primaryCid = cid;
      if (/^\d+$/.test(cid)) {
        const direct = `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/${encodeURIComponent(cid)}/PNG?image_size=large`;
        pushVisual({
          id: `pubchem-2d:${cid}`,
          kind: 'compound_2d',
          title: `${hit.title} · 2D 化学结构`,
          subtitle: `PubChem CID ${cid}${raw.MolecularFormula ? ` · ${String(raw.MolecularFormula)}` : ''}`,
          sourceName: 'PubChem',
          imageUrl: buildBioImageProxyUrl(direct),
          directImageUrl: direct,
          interactiveUrl: `https://pubchem.ncbi.nlm.nih.gov/compound/${encodeURIComponent(cid)}#section=3D-Conformer`,
          interactiveLabel: '打开 PubChem 3D 构象',
          tags: [`CID:${cid}`, String(raw.MolecularFormula || '')].filter(Boolean),
        });
      }
    }

    if (hit.sourceId === 'chembl' && raw && typeof raw.molecule_chembl_id === 'string') {
      const id = raw.molecule_chembl_id;
      if (/^CHEMBL\d+$/i.test(id)) {
        const direct = `https://www.ebi.ac.uk/chembl/api/data/image/${encodeURIComponent(id)}.svg`;
        pushVisual({
          id: `chembl-2d:${id}`,
          kind: 'compound_2d',
          title: `${hit.title} · 分子结构 (SVG)`,
          subtitle: `${id}${raw.formula ? ` · ${String(raw.formula)}` : ''}`,
          sourceName: 'ChEMBL',
          imageUrl: buildBioImageProxyUrl(direct),
          directImageUrl: direct,
          interactiveUrl: `https://www.ebi.ac.uk/chembl/compound_report_card/${encodeURIComponent(id)}/`,
          interactiveLabel: '打开 ChEMBL 药化卡片',
          tags: [id, String(raw.formula || '')].filter(Boolean),
        });
      }
    }

    if (hit.sourceId === 'geneontology' && raw && typeof raw.id === 'string' && /^GO:\d+$/.test(raw.id)) {
      const goId = raw.id;
      const direct = `https://www.ebi.ac.uk/QuickGO/services/ontology/go/terms/${encodeURIComponent(goId)}/chart`;
      pushVisual({
        id: `quickgo:${goId}`,
        kind: 'go_dag',
        title: `${goId} · GO 本体层级 DAG 图`,
        subtitle: String(raw.label || goId),
        sourceName: 'EBI QuickGO',
        imageUrl: buildBioImageProxyUrl(direct),
        directImageUrl: direct,
        interactiveUrl: `https://www.ebi.ac.uk/QuickGO/term/${encodeURIComponent(goId)}`,
        interactiveLabel: '打开 QuickGO 交互图谱',
        tags: ['GO DAG', goId],
      });
    }
  }

  // 2. 自动为基因/蛋白检索合成 STRING-db 高清蛋白互作网络图（真实外部 API 实时生成 PNG）
  // Only use a symbol and taxon observed together in the same result.
  const ppiCandidate = primaryGeneSymbol;
  if (primaryTaxonId && ppiCandidate && (tool === 'all' || tool === 'gene' || tool === 'protein' || tool === 'pathway')) {
    const stringDirect = `https://string-db.org/api/highres_image/network?identifiers=${encodeURIComponent(ppiCandidate)}&species=${primaryTaxonId}&network_flavor=confidence&add_white_nodes=8`;
    pushVisual({
      id: `string-ppi:${ppiCandidate}:${primaryTaxonId}`,
      kind: 'ppi_network',
      title: `${ppiCandidate} · STRING 蛋白互作网络 (PPI)`,
      subtitle: `NCBI TaxID ${primaryTaxonId} · 置信度互作边（前 8 个高置信互作伙伴）`,
      sourceName: 'STRING-db',
      imageUrl: buildBioImageProxyUrl(stringDirect),
      directImageUrl: stringDirect,
      interactiveUrl: `https://string-db.org/cgi/network?identifiers=${encodeURIComponent(ppiCandidate)}&species=${primaryTaxonId}`,
      interactiveLabel: '打开 STRING 交互网络',
      tags: ['PPI Network', ppiCandidate],
    });
  }

  // 3. 若命中 UniProt 但尚未生成 AlphaFold PAE，补充 AlphaFold PAE 误差矩阵图
  if (primaryUniprot && !gallery.some(v => v.kind === 'alphafold_pae')) {
    const paeDirect = `https://alphafold.ebi.ac.uk/files/AF-${encodeURIComponent(primaryUniprot)}-F1-predicted_aligned_error_v4.png`;
    pushVisual({
      id: `af-pae-auto:${primaryUniprot}`,
      kind: 'alphafold_pae',
      title: `${primaryGeneSymbol || primaryUniprot} · AlphaFold PAE 置信矩阵`,
      subtitle: `AF-${primaryUniprot}-F1 · 结构域相对位置置信度热图`,
      sourceName: 'AlphaFold DB',
      imageUrl: buildBioImageProxyUrl(paeDirect),
      directImageUrl: paeDirect,
      interactiveUrl: `https://alphafold.ebi.ac.uk/entry/${encodeURIComponent(primaryUniprot)}`,
      interactiveLabel: '打开 AlphaFold 3D 视窗',
      tags: ['AlphaFold', primaryUniprot],
    });
  }

  // 4. 构建上下文交互式门户视窗列表（一键在侧边栏 WebPanel 打开权威交互界面）
  if (primaryPdb) {
    pushPortal({
      id: `portal-rcsb-${primaryPdb}`,
      label: `RCSB Mol* 3D (${primaryPdb})`,
      category: '3D 结构',
      description: '交互式旋转/测量蛋白三维晶体结构与配体口袋',
      url: `https://www.rcsb.org/3d-view/${encodeURIComponent(primaryPdb)}`,
    });
  }
  if (primaryUniprot) {
    pushPortal({
      id: `portal-af-${primaryUniprot}`,
      label: `AlphaFold 3D (${primaryUniprot})`,
      category: '3D 预测',
      description: '交互式 pLDDT 置信度着色 3D 模型与 PAE 矩阵',
      url: `https://alphafold.ebi.ac.uk/entry/${encodeURIComponent(primaryUniprot)}`,
    });
  }
  if (primaryTaxonId && ppiCandidate) {
    pushPortal({
      id: `portal-string-${ppiCandidate}`,
      label: `STRING 互作网 (${ppiCandidate})`,
      category: '蛋白互作',
      description: '交互式蛋白互作网络、功能富集与共表达视图',
      url: `https://string-db.org/cgi/network?identifiers=${encodeURIComponent(ppiCandidate)}&species=${primaryTaxonId}`,
    });
  }
  if (primaryEntrez) {
    pushPortal({
      id: `portal-gdv-${primaryEntrez}`,
      label: `NCBI 基因组浏览器`,
      category: '基因组',
      description: '查看外显子/内含子轨道、变异与转录本剪接结构',
      url: `https://www.ncbi.nlm.nih.gov/gdv/browser/gene/?id=${encodeURIComponent(primaryEntrez)}`,
    });
  }
  if (primaryGeneSymbol && primaryTaxonId === 9606) {
    pushPortal({
      id: `portal-hpa-${primaryGeneSymbol}`,
      label: `Human Protein Atlas (${primaryGeneSymbol})`,
      category: '组织表达',
      description: '查看人体各组织 RNA/蛋白表达图谱与免疫组化显微图像',
      url: `https://www.proteinatlas.org/search/${encodeURIComponent(primaryGeneSymbol)}`,
    });
  }
  if (primaryPathwayId) {
    pushPortal({
      id: `portal-kegg-${primaryPathwayId}`,
      label: `KEGG 交互通路 (${primaryPathwayId})`,
      category: '代谢/信号通路',
      description: '交互式点击通路节点查看基因、酶和化合物注释',
      url: `https://www.kegg.jp/pathway/${encodeURIComponent(primaryPathwayId)}`,
    });
  }
  if (primaryReactomeId) {
    pushPortal({
      id: `portal-reactome-${primaryReactomeId}`,
      label: `Reactome 通路浏览器`,
      category: '信号通路',
      description: '缩放浏览细胞亚区室反应级联与分子复合物',
      url: `https://reactome.org/PathwayBrowser/#/${encodeURIComponent(primaryReactomeId)}`,
    });
  }
  if (primaryCid) {
    pushPortal({
      id: `portal-pubchem-${primaryCid}`,
      label: `PubChem 3D 构象 (CID ${primaryCid})`,
      category: '化合物 3D',
      description: '查看 3D 分子构象、GHS 安全性与生物活性测定数据',
      url: `https://pubchem.ncbi.nlm.nih.gov/compound/${encodeURIComponent(primaryCid)}#section=3D-Conformer`,
    });
  }

  return { visualGallery: gallery, portalLinks: portals };
}

function buildAnalytics(hits: FederatedHit[], dossier: FederatedBioDossier<FederatedHit>): FederatedAnalytics {
  const yearMap = new Map<string, { count: number; citations: number }>();
  const papers: FederatedAnalytics['topCitedPapers'] = [];
  const compounds: FederatedAnalytics['compoundProperties'] = [];
  const proteins: FederatedAnalytics['proteinLengths'] = [];
  const seenCompounds = new Set<string>();
  const seenProteins = new Set<string>();

  // The dossier already contains one representative per paper, ordered by
  // citations. Another source may have supplied its publication year.
  for (const [index, hit] of dossier.sections.literature.entries()) {
    const year = dossier.literatureSources?.[index]?.year ?? publicationYear(hit);
    const cites = typeof hit.score === 'number' && Number.isFinite(hit.score) && hit.score >= 0 ? hit.score : undefined;
    if (year) {
      const cur = yearMap.get(year) || { count: 0, citations: 0 };
      cur.count += 1;
      cur.citations += cites ?? 0;
      yearMap.set(year, cur);
    }
    if (cites !== undefined) {
      papers.push({ title: hit.title, year: year || '—', citations: cites, source: hit.sourceName, url: hit.url });
    }
  }

  for (const hit of hits) {
    const raw = asObj(hit.raw);
    if (hit.dataType === '化合物' && raw) {
      const id = String(raw.molecule_chembl_id || raw.chembl_id || (raw.CID ? `CID:${raw.CID}` : hit.id));
      if (!seenCompounds.has(id)) {
        seenCompounds.add(id);
        const mwNum = Number(raw.molecular_weight ?? raw.MolecularWeight);
        const logPNum = Number(raw.alogp ?? raw.XLogP);
        const phaseNum = Number(raw.max_phase);
        compounds.push({
          id,
          name: hit.title,
          mw: Number.isFinite(mwNum) && mwNum > 0 ? Math.round(mwNum * 10) / 10 : undefined,
          logP: Number.isFinite(logPNum) ? Math.round(logPNum * 100) / 100 : undefined,
          maxPhase: Number.isFinite(phaseNum) ? phaseNum : undefined,
          formula: String(raw.formula || raw.MolecularFormula || '') || undefined,
          imageUrl: hit.thumbnailUrl,
          url: hit.url,
        });
      }
    } else if (hit.sourceId === 'uniprot' && raw) {
      const acc = String(raw.primaryAccession || raw.accession || hit.id);
      const length = Number(raw.length);
      if (!seenProteins.has(acc) && Number.isFinite(length) && length > 0) {
        seenProteins.add(acc);
        const pdbCount = Array.isArray(raw.pdbIds) ? raw.pdbIds.length : 0;
        proteins.push({
          accession: acc,
          name: hit.title,
          length,
          reviewed: String(raw.entryType || '').toLowerCase().includes('swiss-prot'),
          pdbCount,
          url: hit.url,
        });
      }
    }
  }

  const publicationTimeline = [...yearMap.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .slice(-12)
    .map(([year, stats]) => ({ year, count: stats.count, citations: stats.citations }));

  return {
    publicationTimeline,
    topCitedPapers: papers.slice(0, 8),
    compoundProperties: compounds.slice(0, 10),
    proteinLengths: proteins.sort((a, b) => b.length - a.length).slice(0, 8),
  };
}

function buildFacets(hits: FederatedHit[]): FederatedSearchResponse['facets'] {
  const tally = (extractor: (h: FederatedHit) => string | undefined): FederatedFacetBucket[] => {
    const map = new Map<string, number>();
    for (const h of hits) {
      const k = extractor(h)?.trim();
      if (!k) continue;
      map.set(k, (map.get(k) || 0) + 1);
    }
    return [...map.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 15)
      .map(([key, count]) => ({ key, count }));
  };
  return {
    databases: tally(h => h.sourceName),
    dataTypes: tally(h => h.dataType),
    species: tally(h => h.species),
  };
}

interface SourceTask {
  sourceId: string;
  sourceName: string;
  run: () => Promise<{ hits: FederatedHit[]; durationMs: number; ok: boolean; error?: string; url?: string }>;
}

export async function runFederatedBioSearch(
  rawQuery: string,
  tool: FederatedBioToolId = 'all',
  deps: FederatedSearchDeps = {},
): Promise<FederatedSearchResponse> {
  const query = rawQuery.trim();
  const startedAt = Date.now();
  const callApi = deps.invokeApi ?? invokeWebApi;
  const timeoutMs = deps.timeoutMs ?? FEDERATED_TIMEOUT_MS;
  const deadline = AbortSignal.timeout(timeoutMs);
  const signal = deps.signal ? AbortSignal.any([deadline, deps.signal]) : deadline;
  const interrupted = () => deadline.aborted ? `联邦检索超时（${timeoutMs / 1000}s）` : '已取消联邦检索';
  const species: WebApiSpeciesId | 'all' = deps.species || 'all';
  const scope = species !== 'all' && species !== 'universal' ? species : undefined;

  const wrapApi = (
    sourceId: string,
    sourceName: string,
    service: string,
    endpoint: string,
    params: Record<string, unknown>,
    normalize: (res: WebApiInvokeSuccess) => FederatedHit[],
  ): SourceTask => ({
    sourceId,
    sourceName,
    run: async () => {
      const t0 = Date.now();
      try {
        signal.throwIfAborted();
        const res = await waitForRequest(callApi(service, endpoint, params, { signal, timeoutMs }), signal);
        signal.throwIfAborted();
        if (res.ok === false) {
          return {
            hits: [],
            durationMs: res.durationMs ?? (Date.now() - t0),
            ok: false,
            error: res.error.message,
          };
        }
        // When the raw endpoint returns incomplete or malformed JSON, an empty
        // normalized list would incorrectly count the database as a successful search.
        if (res.contentType?.includes('text/html')) {
          return { hits: [], durationMs: res.durationMs, ok: false, url: res.url, error: '上游返回网页，未获得结构化数据' };
        }
        if (res.contentType?.includes('json') && res.data === undefined) {
          return {
            hits: [], durationMs: res.durationMs, ok: false, url: res.url,
            error: res.truncated ? '上游返回数据过大，JSON 已截断' : '上游返回的 JSON 无法解析',
          };
        }
        const hits = normalize(res);
        return {
          hits: scope ? hits.filter(hit => acceptsHit(hit, scope)) : hits,
          durationMs: res.durationMs,
          ok: true,
          url: res.url,
        };
      } catch (err) {
        return {
          hits: [],
          durationMs: Date.now() - t0,
          ok: false,
          error: signal.aborted ? interrupted() : err instanceof Error ? err.message : String(err),
        };
      }
    },
  });

  const UNIPROT_COMPACT_FIELDS = 'accession,id,protein_name,gene_names,organism_name,length,reviewed,xref_pdb,ft_domain';

  const keggSmartTask: SourceTask = {
    sourceId: 'kegg',
    sourceName: 'KEGG',
    run: async () => {
      const t0 = Date.now();
      const first = await wrapApi('kegg', 'KEGG', 'kegg', 'find', { database: 'pathway', query }, r => normalizeKeggFind(r.text, 'KEGG Pathway', '通路')).run();
      if (signal.aborted || (first.ok && first.hits.length > 0)) return first;
      const orgDb = species === 'rice' ? 'osa' : species === 'arabidopsis-plants' ? 'ath' : species === 'model-animals' ? 'mmu' : 'hsa';
      const fallback = await wrapApi('kegg', 'KEGG', 'kegg', 'find', { database: orgDb, query }, r => normalizeKeggFind(r.text, `KEGG Gene (${orgDb})`, '基因')).run();
      return { ...fallback, durationMs: Date.now() - t0 };
    },
  };

  const tasks: SourceTask[] = [];
  const plantPathways = () => wrapApi('plantreactome', 'Plant Reactome', 'plantreactome', 'search', {
    query,
    ...(tool === 'pathway' ? { types: 'Pathway' } : {}),
    // Multi-species groups must filter locally to preserve all members.
    ...(scope && SCOPE_SPECIES[scope]?.length === 1 ? { species: SCOPE_SPECIES[scope][0] } : {}),
  }, r => normalizeReactome(r.data, 'plantreactome', 'Plant Reactome', scope));
  const isPlantGeneId = PLANT_GENE_ID_RE.test(query);
  const isWheatQuery = WHEAT_QUERY_RE.test(query);
  const isRiceQuery = RICE_QUERY_RE.test(query);

  // 分物种定向联邦路由：按目标物种自动调度最匹配的权威开放公共数据库
  if (species === 'wheat') {
    if (isPlantGeneId) {
      tasks.push(
        wrapApi('ensembl-plants', 'Ensembl Plants (小麦)', 'ensembl-plants', 'lookup-id', { id: query, 'content-type': 'application/json' }, r => normalizeEnsemblPlantsLookup(r.data, 'ensembl-plants', 'Ensembl Plants')),
      );
    } else {
      tasks.push(
        wrapApi('ensembl-plants', 'Ensembl Plants (小麦)', 'ensembl-plants', 'assembly', { species: 'triticum_aestivum', 'content-type': 'application/json' }, r => normalizeEnsemblPlantsLookup(r.data, 'ensembl-plants', 'Ensembl Plants')),
      );
    }
    tasks.push(
      wrapApi('mygene', 'MyGene.info (小麦)', 'mygene', 'query', { q: query, species: '4565', size: '6' }, r => normalizeMyGene(r.data)),
      wrapApi('faidare', 'FAIDARE 小麦种质 BrAPI', 'faidare', 'germplasm', { commonCropName: 'Wheat', pageSize: '6' }, r => normalizeFaidareBrapi(r.data)),
      wrapApi('uniprot', 'UniProtKB (小麦)', 'uniprot', 'search', { query: `organism_id:4565 AND (${query})`, size: '6', format: 'json', fields: UNIPROT_COMPACT_FIELDS }, r => normalizeUniProt(r.data)),
      plantPathways(),
      wrapApi('ols4', 'EBI OLS4 性状本体', 'ols4', 'search', { q: query, ontology: 'to', rows: '5' }, r => normalizeOls4(r.data)),
      wrapApi('ebi-biostudies', 'EBI BioStudies (小麦组学)', 'ebi-biostudies', 'search', { query: `${query} wheat`, pageSize: '4' }, r => normalizeBioStudies(r.data, 'Triticum aestivum')),
      wrapApi('ncbi-datasets', 'NCBI Datasets (小麦)', 'ncbi-datasets', 'genome-by-taxon', { taxon: '4565', page_size: '3' }, r => normalizeNcbiDatasets(r.data, 'Triticum aestivum')),
      wrapApi('europepmc', 'Europe PMC (小麦文献)', 'europepmc', 'search', { query: `(${query}) AND (wheat OR Triticum)`, format: 'json', pageSize: '6' }, r => normalizeEuropePmc(r.data)),
    );
  } else if (species === 'rice') {
    if (isPlantGeneId) {
      tasks.push(
        wrapApi('ensembl-plants', 'Ensembl Plants (水稻)', 'ensembl-plants', 'lookup-id', { id: query, 'content-type': 'application/json' }, r => normalizeEnsemblPlantsLookup(r.data, 'ensembl-plants', 'Ensembl Plants')),
      );
    } else {
      tasks.push(
        wrapApi('ensembl-plants', 'Ensembl Plants (水稻)', 'ensembl-plants', 'assembly', { species: 'oryza_sativa', 'content-type': 'application/json' }, r => normalizeEnsemblPlantsLookup(r.data, 'ensembl-plants', 'Ensembl Plants')),
      );
    }
    tasks.push(
      wrapApi('mygene', 'MyGene.info (水稻)', 'mygene', 'query', { q: query, species: '39947', size: '6' }, r => normalizeMyGene(r.data)),
      wrapApi('kegg', 'KEGG 水稻 (osa)', 'kegg', 'find', { database: 'osa', query }, r => normalizeKeggFind(r.text, 'KEGG Rice (osa)', '基因')),
      wrapApi('uniprot', 'UniProtKB (水稻)', 'uniprot', 'search', { query: `organism_id:39947 AND (${query})`, size: '6', format: 'json', fields: UNIPROT_COMPACT_FIELDS }, r => normalizeUniProt(r.data)),
      plantPathways(),
      wrapApi('ebi-biostudies', 'EBI BioStudies (水稻组学)', 'ebi-biostudies', 'search', { query: `${query} rice`, pageSize: '4' }, r => normalizeBioStudies(r.data, 'Oryza sativa')),
      wrapApi('ncbi-datasets', 'NCBI Datasets (水稻)', 'ncbi-datasets', 'genome-by-taxon', { taxon: '4530', page_size: '3' }, r => normalizeNcbiDatasets(r.data, 'Oryza sativa')),
      wrapApi('europepmc', 'Europe PMC (水稻文献)', 'europepmc', 'search', { query: `(${query}) AND (rice OR Oryza)`, format: 'json', pageSize: '6' }, r => normalizeEuropePmc(r.data)),
    );
  } else if (species === 'maize-crops') {
    tasks.push(
      wrapApi('mygene', 'MyGene.info (玉米/大豆)', 'mygene', 'query', { q: query, species: '4577,3847', size: '6' }, r => normalizeMyGene(r.data)),
      wrapApi('maizemine', 'MaizeMine (玉米)', 'maizemine', 'search', { q: query, size: '8' }, r => normalizeInterMine(r.data, 'maizemine', 'MaizeMine', 'https://maizemine.rnet.missouri.edu/maizemine', '植物/作物', 'Zea mays')),
      wrapApi('faidare', 'FAIDARE 作物种质 BrAPI', 'faidare', 'germplasm', { commonCropName: 'Maize', pageSize: '5' }, r => normalizeFaidareBrapi(r.data)),
      wrapApi('uniprot', 'UniProtKB (玉米/大豆)', 'uniprot', 'search', { query: `(organism_id:4577 OR organism_id:3847) AND (${query})`, size: '6', format: 'json', fields: UNIPROT_COMPACT_FIELDS }, r => normalizeUniProt(r.data)),
      plantPathways(),
      wrapApi('ols4', 'EBI OLS4 性状本体', 'ols4', 'search', { q: query, ontology: 'to', rows: '5' }, r => normalizeOls4(r.data)),
      wrapApi('ebi-biostudies', 'EBI BioStudies (作物组学)', 'ebi-biostudies', 'search', { query: `${query} maize`, pageSize: '4' }, r => normalizeBioStudies(r.data, 'Zea mays')),
      wrapApi('europepmc', 'Europe PMC (大田作物文献)', 'europepmc', 'search', { query: `(${query}) AND (maize OR soybean OR Zea OR Glycine)`, format: 'json', pageSize: '6' }, r => normalizeEuropePmc(r.data)),
    );
  } else if (species === 'arabidopsis-plants') {
    tasks.push(
      wrapApi('mygene', 'MyGene.info (拟南芥)', 'mygene', 'query', { q: query, species: '3702', size: '6' }, r => normalizeMyGene(r.data)),
      wrapApi('thalemine', 'BAR ThaleMine (拟南芥)', 'thalemine', 'search', { q: query, size: '8' }, r => normalizeInterMine(r.data, 'thalemine', 'BAR ThaleMine', 'https://bar.utoronto.ca/thalemine', '植物/作物', 'Arabidopsis thaliana')),
      wrapApi('tair', 'TAIR (拟南芥)', 'tair', 'search-arabidopsis', { q: query, rows: '6' }, r => normalizeGrameneOrTair(r.data, 'tair', 'TAIR')),
      wrapApi('uniprot', 'UniProtKB (拟南芥)', 'uniprot', 'search', { query: `organism_id:3702 AND (${query})`, size: '6', format: 'json', fields: UNIPROT_COMPACT_FIELDS }, r => normalizeUniProt(r.data)),
      plantPathways(),
      wrapApi('ebi-biostudies', 'EBI BioStudies (拟南芥组学)', 'ebi-biostudies', 'search', { query: `${query} Arabidopsis`, pageSize: '4' }, r => normalizeBioStudies(r.data, 'Arabidopsis thaliana')),
      wrapApi('europepmc', 'Europe PMC (拟南芥文献)', 'europepmc', 'search', { query: `(${query}) AND Arabidopsis`, format: 'json', pageSize: '6' }, r => normalizeEuropePmc(r.data)),
    );
  } else if (species === 'human') {
    tasks.push(
      wrapApi('mygene', 'MyGene.info (人类)', 'mygene', 'query', { q: query, species: 'human', size: '6' }, r => normalizeMyGene(r.data)),
      wrapApi('hgnc', 'HGNC', 'hgnc', 'search', { query }, r => normalizeHgnc(r.data)),
      wrapApi('gtex', 'GTEx Portal v2', 'gtex', 'gene-search', { geneId: query }, r => normalizeGtex(r.data)),
      wrapApi('humanmine', 'HumanMine', 'humanmine', 'search', { q: query, size: '6' }, r => normalizeInterMine(r.data, 'humanmine', 'HumanMine', 'https://www.humanmine.org/humanmine', '基因', 'Homo sapiens')),
      wrapApi('uniprot', 'UniProtKB (人类)', 'uniprot', 'search', { query: `organism_id:9606 AND (${query})`, size: '6', format: 'json', fields: UNIPROT_COMPACT_FIELDS }, r => normalizeUniProt(r.data)),
      wrapApi('reactome', 'Reactome', 'reactome', 'search', { query, types: 'Pathway', species: 'Homo sapiens' }, r => normalizeReactome(r.data, 'reactome', 'Reactome', scope)),
      wrapApi('monarch', 'Monarch 图谱', 'monarch', 'search', { q: query, limit: '5' }, r => normalizeMonarch(r.data)),
      wrapApi('encode', 'ENCODE 表观组', 'encode', 'search', { type: 'Experiment', searchTerm: query, limit: '4', format: 'json' }, r => normalizeEncode(r.data)),
      wrapApi('pubtator3', 'PubTator 3.0', 'pubtator3', 'entity-autocomplete', { query }, r => normalizePubTator3(r.data)),
      wrapApi('europepmc', 'Europe PMC', 'europepmc', 'search', { query: `(${query}) AND human`, format: 'json', pageSize: '5' }, r => normalizeEuropePmc(r.data)),
    );
    if (tool === 'variant') {
      tasks.push(
        wrapApi('myvariant', 'MyVariant.info', 'myvariant', 'query', { q: query, size: '8' }, r => normalizeMyVariant(r.data)),
        wrapApi('hpo-jax', 'HPO 表型本体', 'hpo-jax', 'search', { q: query, max: '4' }, r => normalizeHpoJax(r.data)),
      );
    }
  } else if (species === 'model-animals') {
    tasks.push(
      wrapApi('mousemine', 'MouseMine (小鼠)', 'mousemine', 'search', { q: query, size: '6' }, r => normalizeInterMine(r.data, 'mousemine', 'MouseMine', 'https://www.mousemine.org/mousemine', '基因', 'Mus musculus')),
      wrapApi('flymine', 'FlyMine (果蝇)', 'flymine', 'search', { q: query, size: '6' }, r => normalizeInterMine(r.data, 'flymine', 'FlyMine', 'https://www.flymine.org/flymine', '基因', 'Drosophila melanogaster')),
      wrapApi('zfin', 'ZFIN (斑马鱼)', 'zfin', 'search', { q: query, category: 'gene', species: 'Danio rerio', limit: '5' }, r => normalizeAgrSearch(r.data, 'zfin', 'ZFIN', 'Danio rerio')),
      wrapApi('rgd', 'RGD (大鼠)', 'rgd', 'search', { q: query, category: 'gene', species: 'Rattus norvegicus', limit: '5' }, r => normalizeAgrSearch(r.data, 'rgd', 'RGD', 'Rattus norvegicus')),
      wrapApi('monarch', 'Monarch 图谱', 'monarch', 'search', { q: query, limit: '5' }, r => normalizeMonarch(r.data)),
      wrapApi('mygene', 'MyGene.info', 'mygene', 'query', { q: query, species: '10090,10116,7955,7227', size: '6' }, r => normalizeMyGene(r.data)),
      wrapApi('ebi-biostudies', 'EBI BioStudies', 'ebi-biostudies', 'search', { query, pageSize: '4' }, r => normalizeBioStudies(r.data)),
      wrapApi('europepmc', 'Europe PMC', 'europepmc', 'search', { query: `(${query}) AND (mouse OR rat OR zebrafish OR Drosophila)`, format: 'json', pageSize: '5' }, r => normalizeEuropePmc(r.data)),
    );
  } else if (species === 'livestock') {
    tasks.push(
      wrapApi('mygene', 'MyGene.info (畜禽)', 'mygene', 'query', { q: query, species: '9823,9913,9031', size: '6' }, r => normalizeMyGene(r.data)),
      wrapApi('ensembl-livestock', 'Ensembl 畜禽 (家猪)', 'ensembl-livestock', 'lookup-symbol', { species: 'sus_scrofa', symbol: query, 'content-type': 'application/json' }, r => normalizeEnsemblPlantsLookup(r.data, 'ensembl-livestock', 'Ensembl 畜禽基因组')),
      wrapApi('ncbi-datasets', 'NCBI Datasets (家猪)', 'ncbi-datasets', 'genome-by-taxon', { taxon: '9823', page_size: '3' }, r => normalizeNcbiDatasets(r.data, 'Sus scrofa')),
      wrapApi('ena-portal', 'EBI ENA (畜禽组装)', 'ena-portal', 'search', { result: 'assembly', query: 'tax_eq(9823) OR tax_eq(9913)', limit: '5', format: 'json' }, r => normalizeEnaPortal(r.data, 'Livestock')),
      wrapApi('uniprot', 'UniProtKB (畜禽)', 'uniprot', 'search', { query: `(organism_id:9823 OR organism_id:9913 OR organism_id:9031) AND (${query})`, size: '6', format: 'json', fields: UNIPROT_COMPACT_FIELDS }, r => normalizeUniProt(r.data)),
      wrapApi('ebi-biostudies', 'EBI BioStudies (畜禽组学)', 'ebi-biostudies', 'search', { query: `${query} pig OR cattle`, pageSize: '4' }, r => normalizeBioStudies(r.data, 'Livestock')),
      wrapApi('europepmc', 'Europe PMC (畜禽文献)', 'europepmc', 'search', { query: `(${query}) AND (pig OR cattle OR chicken OR Sus scrofa OR Bos taurus)`, format: 'json', pageSize: '6' }, r => normalizeEuropePmc(r.data)),
    );
  } else if (species === 'microbes') {
    tasks.push(
      wrapApi('gtdb', 'GTDB', 'gtdb', 'taxon-search', { query, limit: '6' }, r => normalizeGtdb(r.data)),
      wrapApi('bvbrc', 'BV-BRC', 'bvbrc', 'genome-search', { keyword: query, limit: '6' }, r => normalizeBvbrc(r.data)),
      wrapApi('uniprot', 'UniProtKB (细菌/原核)', 'uniprot', 'search', { query: `taxonomy_id:2 AND (${query})`, size: '6', format: 'json', fields: UNIPROT_COMPACT_FIELDS }, r => normalizeUniProt(r.data)),
      wrapApi('ebi-biostudies', 'EBI BioStudies (微生物组学)', 'ebi-biostudies', 'search', { query: `${query} bacteria OR microbiome`, pageSize: '4' }, r => normalizeBioStudies(r.data, 'Microbes')),
      wrapApi('europepmc', 'Europe PMC (微生物文献)', 'europepmc', 'search', { query: `(${query}) AND (bacteria OR microbiome OR metagenome)`, format: 'json', pageSize: '6' }, r => normalizeEuropePmc(r.data)),
    );
  } else if (tool === 'all') {
    tasks.push(
      wrapApi('mygene', 'MyGene.info', 'mygene', 'query', { q: query, size: '6' }, r => normalizeMyGene(r.data)),
      wrapApi('uniprot', 'UniProtKB', 'uniprot', 'search', { query, size: '6', format: 'json', fields: UNIPROT_COMPACT_FIELDS }, r => normalizeUniProt(r.data)),
      keggSmartTask,
      wrapApi('reactome', 'Reactome', 'reactome', 'search', { query, types: 'Pathway' }, r => normalizeReactome(r.data, 'reactome', 'Reactome')),
      wrapApi('chembl', 'ChEMBL', 'chembl', 'molecule-search', { q: query, format: 'json' }, r => normalizeChembl(r.data)),
      wrapApi('monarch', 'Monarch 图谱', 'monarch', 'search', { q: query, limit: '4' }, r => normalizeMonarch(r.data)),
      wrapApi('ebi-biostudies', 'EBI BioStudies', 'ebi-biostudies', 'search', { query, pageSize: '4' }, r => normalizeBioStudies(r.data)),
      wrapApi('pubtator3', 'PubTator 3.0', 'pubtator3', 'entity-autocomplete', { query }, r => normalizePubTator3(r.data)),
      wrapApi('europepmc', 'Europe PMC', 'europepmc', 'search', { query, format: 'json', pageSize: '6' }, r => normalizeEuropePmc(r.data)),
    );
    if (isPlantGeneId) {
      tasks.unshift(
        wrapApi('ensembl-plants', 'Ensembl Plants', 'ensembl-plants', 'lookup-id', { id: query, 'content-type': 'application/json' }, r => normalizeEnsemblPlantsLookup(r.data, 'ensembl-plants', 'Ensembl Plants')),
      );
    } else if (isWheatQuery) {
      tasks.unshift(
        wrapApi('faidare', 'FAIDARE 小麦种质 BrAPI', 'faidare', 'germplasm', { commonCropName: 'Wheat', pageSize: '5' }, r => normalizeFaidareBrapi(r.data)),
      );
    } else if (isRiceQuery) {
      tasks.unshift(
        wrapApi('kegg', 'KEGG 水稻 (osa)', 'kegg', 'find', { database: 'osa', query }, r => normalizeKeggFind(r.text, 'KEGG Rice (osa)', '基因')),
      );
    }
  } else if (tool === 'gene') {
    if (ENSEMBL_ID_RE.test(query)) {
      tasks.push(
        wrapApi('ensembl', 'Ensembl REST', 'ensembl', 'lookup-id', { id: query, 'content-type': 'application/json' }, r => normalizeEnsemblLookup(r.data)),
      );
    }
    if (isPlantGeneId) {
      tasks.unshift(
        wrapApi('ensembl-plants', 'Ensembl Plants', 'ensembl-plants', 'lookup-id', { id: query, 'content-type': 'application/json' }, r => normalizeEnsemblPlantsLookup(r.data, 'ensembl-plants', 'Ensembl Plants')),
      );
    }
    tasks.push(
      wrapApi('mygene', 'MyGene.info', 'mygene', 'query', { q: query, size: '8' }, r => normalizeMyGene(r.data)),
      wrapApi('hgnc', 'HGNC', 'hgnc', 'search', { query }, r => normalizeHgnc(r.data)),
      wrapApi('monarch', 'Monarch 图谱', 'monarch', 'search', { q: query, limit: '4' }, r => normalizeMonarch(r.data)),
      wrapApi('geneontology', 'Gene Ontology', 'geneontology', 'autocomplete', { term: query }, r => normalizeGeneOntology(r.data)),
      wrapApi('ebi-biostudies', 'EBI BioStudies', 'ebi-biostudies', 'search', { query, pageSize: '4' }, r => normalizeBioStudies(r.data)),
    );
  } else if (tool === 'protein') {
    if (UNIPROT_ACC_RE.test(query)) {
      tasks.push(
        wrapApi('alphafold', 'AlphaFold DB', 'alphafold', 'prediction', { accession: query }, r => normalizeAlphaFold(r.data)),
      );
    }
    if (PDB_ID_RE.test(query)) {
      tasks.push(
        wrapApi('rcsb', 'RCSB PDB', 'rcsb', 'entry', { pdbId: query.toUpperCase() }, r => normalizeRcsb(r.data)),
      );
    }
    tasks.push(
      wrapApi('uniprot', 'UniProtKB', 'uniprot', 'search', { query, size: '8', format: 'json', fields: UNIPROT_COMPACT_FIELDS }, r => normalizeUniProt(r.data)),
      wrapApi('interpro', 'InterPro', 'interpro', 'entries', { search: query, page_size: '6' }, r => normalizeInterPro(r.data)),
    );
  } else if (tool === 'pathway') {
    tasks.push(
      wrapApi('kegg', 'KEGG', 'kegg', 'find', { database: 'pathway', query }, r => normalizeKeggFind(r.text, 'KEGG Pathway', '通路')),
      wrapApi('reactome', 'Reactome', 'reactome', 'search', { query, types: 'Pathway' }, r => normalizeReactome(r.data, 'reactome', 'Reactome')),
      wrapApi('plantreactome', 'Plant Reactome', 'plantreactome', 'search', { query, types: 'Pathway' }, r => normalizeReactome(r.data, 'plantreactome', 'Plant Reactome')),
    );
  } else if (tool === 'compound') {
    tasks.push(
      wrapApi('pubchem', 'PubChem', 'pubchem', 'compound-by-name', { name: query, properties: 'MolecularFormula,MolecularWeight,IUPACName,CanonicalSMILES' }, r => normalizePubChem(r.data)),
      wrapApi('chembl', 'ChEMBL', 'chembl', 'molecule-search', { q: query, format: 'json' }, r => normalizeChembl(r.data)),
    );
  } else if (tool === 'variant') {
    tasks.push(
      wrapApi('myvariant', 'MyVariant.info', 'myvariant', 'query', { q: query, size: '8' }, r => normalizeMyVariant(r.data)),
      wrapApi('gtex', 'GTEx Portal v2', 'gtex', 'gene-search', { geneId: query }, r => normalizeGtex(r.data)),
      wrapApi('monarch', 'Monarch 图谱', 'monarch', 'search', { q: query, limit: '5' }, r => normalizeMonarch(r.data)),
      wrapApi('hpo-jax', 'HPO 表型本体', 'hpo-jax', 'search', { q: query, max: '4' }, r => normalizeHpoJax(r.data)),
      wrapApi('europepmc', 'Europe PMC', 'europepmc', 'search', { query: `${query} variant OR mutation`, format: 'json', pageSize: '6' }, r => normalizeEuropePmc(r.data)),
    );
  } else if (tool === 'literature') {
    tasks.push(
      wrapApi('europepmc', 'Europe PMC', 'europepmc', 'search', { query, format: 'json', pageSize: '8' }, r => normalizeEuropePmc(r.data)),
      wrapApi('openalex', 'OpenAlex', 'openalex', 'works', { search: query, 'per-page': '8' }, r => normalizeOpenAlex(r.data)),
      wrapApi('crossref', 'Crossref', 'crossref', 'works', { query, rows: '6' }, r => normalizeCrossref(r.data)),
      wrapApi('pubtator3', 'PubTator 3.0', 'pubtator3', 'entity-autocomplete', { query }, r => normalizePubTator3(r.data)),
    );
  } else if (tool === 'plant_microbe') {
    if (isPlantGeneId) {
      tasks.push(
        wrapApi('ensembl-plants', 'Ensembl Plants', 'ensembl-plants', 'lookup-id', { id: query, 'content-type': 'application/json' }, r => normalizeEnsemblPlantsLookup(r.data, 'ensembl-plants', 'Ensembl Plants')),
      );
    }
    tasks.push(
      wrapApi('plantreactome', 'Plant Reactome', 'plantreactome', 'search', { query }, r => normalizeReactome(r.data, 'plantreactome', 'Plant Reactome')),
      wrapApi('maizemine', 'MaizeMine (玉米)', 'maizemine', 'search', { q: query, size: '5' }, r => normalizeInterMine(r.data, 'maizemine', 'MaizeMine', 'https://maizemine.rnet.missouri.edu/maizemine', '植物/作物', 'Zea mays')),
      wrapApi('thalemine', 'BAR ThaleMine (拟南芥)', 'thalemine', 'search', { q: query, size: '5' }, r => normalizeInterMine(r.data, 'thalemine', 'BAR ThaleMine', 'https://bar.utoronto.ca/thalemine', '植物/作物', 'Arabidopsis thaliana')),
      wrapApi('gramene', 'Gramene', 'gramene', 'search', { q: query }, r => normalizeGrameneOrTair(r.data, 'gramene', 'Gramene')),
      wrapApi('ols4', 'EBI OLS4 性状本体', 'ols4', 'search', { q: query, ontology: 'to', rows: '4' }, r => normalizeOls4(r.data)),
      wrapApi('ebi-biostudies', 'EBI BioStudies', 'ebi-biostudies', 'search', { query, pageSize: '4' }, r => normalizeBioStudies(r.data)),
      wrapApi('gtdb', 'GTDB', 'gtdb', 'taxon-search', { query, limit: '6' }, r => normalizeGtdb(r.data)),
      wrapApi('bvbrc', 'BV-BRC', 'bvbrc', 'genome-search', { keyword: query, limit: '6' }, r => normalizeBvbrc(r.data)),
    );
  }

  // Apply the intersection before dispatch. Never widen an unsupported
  // combination to another species, or return assembly metadata as gene hits.
  const selectedTasks = scope && tool !== 'all'
    ? tasks.filter(task => SCOPED_TOPIC_SOURCES[tool].includes(task.sourceId)
      && !(tool === 'gene' && task.sourceId === 'ensembl-plants' && !isPlantGeneId))
    : tasks;
  const notice = scope && !selectedTasks.length
    ? `“${WEB_API_SPECIES_META[scope].shortZh}”和“${FEDERATED_BIO_TOOLS.find(t => t.id === tool)?.label}”暂无共同支持的数据源。请改选“全库联邦检索”或“全部物种”。`
    : undefined;

  // Keep registry order for stable facets even when fast sources finish first.
  const settled = await mapWithConcurrency(selectedTasks, FEDERATED_CONCURRENCY, async task => {
    const res = signal.aborted
      ? { hits: [], ok: false, durationMs: 0, error: interrupted(), url: undefined }
      : await task.run();
    return { task, res };
  });

  const sources: FederatedSourceStatus[] = [];
  const allHits: FederatedHit[] = [];

  for (const { task, res } of settled) {
    sources.push({
      sourceId: task.sourceId,
      sourceName: task.sourceName,
      ok: res.ok,
      hitCount: res.hits.length,
      durationMs: res.durationMs,
      error: res.error,
      url: res.url,
    });
    allHits.push(...res.hits);
  }

  const { visualGallery, portalLinks } = buildVisualGalleryAndPortals(tool, allHits);
  const dossier = synthesizeBioDossier(query, species, allHits);
  const analytics = buildAnalytics(allHits, dossier);

  return {
    query,
    tool,
    species,
    durationMs: Date.now() - startedAt,
    ...(notice ? { notice } : {}),
    totalHits: allHits.length,
    sources,
    facets: buildFacets(allHits),
    hits: allHits,
    visualGallery,
    portalLinks,
    analytics,
    dossier,
  };
}
