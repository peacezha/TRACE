import { groupLiteratureHits, type DossierHitLike } from './bioDossier';

const sectionIds = ['gene', 'protein', 'pathway', 'variant', 'compound', 'organism', 'literature'] as const;
export type DatabaseSectionId = typeof sectionIds[number];

export interface SectionChart {
  title: string;
  unit: string;
  kind: 'bar' | 'timeline' | 'range';
  /** For a range, start and value are the two coordinates as reported by the source. */
  buckets: Array<{ label: string; value: number; start?: number; hits: DossierHitLike[] }>;
  note?: string;
}

export interface DatabaseSection {
  id: DatabaseSectionId;
  hits: DossierHitLike[];
  charts: SectionChart[];
}

type Hit = DossierHitLike;
type RecordFields = Record<string, unknown>;
type Extractor = (raw: RecordFields, hit: Hit) => unknown;
const collator = new Intl.Collator('zh-CN', { numeric: true });

function fields(value: unknown): RecordFields {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as RecordFields : {};
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : value == null ? [] : [value];
}

function text(value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value !== 'string') return '';
  const clean = value.trim().replace(/\s+/g, ' ');
  return /^(?:unknown|null|undefined|n\/a|未知|\?|-)$/i.test(clean) ? '' : clean;
}

function numeric(value: unknown): number | undefined {
  if (typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim())) value = Number(value);
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function sectionOf(hit: Hit): DatabaseSectionId {
  // Several adapters use broad portal labels, e.g. Ensembl Plants returns both genes and assemblies.
  const raw = fields(hit.raw);
  if (hit.sourceId === 'ensembl-plants' && (raw.id || raw.seq_region_name)) return 'gene';
  if (hit.sourceId.startsWith('ensembl') && (raw.golden_path || hit.id.includes(':asm:'))) return 'organism';
  if (hit.sourceId === 'ncbi-datasets' && (raw.assembly_info || hit.id.includes(':asm:'))) return 'organism';
  if (['plantreactome', 'ols4', 'gtex'].includes(hit.sourceId)) return 'pathway';
  switch (hit.dataType) {
    case '文献': return 'literature';
    case '结构模型': case '结构域': case '蛋白': return 'protein';
    case '通路': case '表型/组学': return 'pathway';
    case '变异': return 'variant';
    case '化合物': return 'compound';
    case '植物/作物': case '微生物': case '种质': return 'organism';
    default: return 'gene';
  }
}

function species(hit: Hit): string {
  const raw = fields(hit.raw);
  // Some adapters attach a search scope or a generated record title as a fallback.
  // Those strings are not independent evidence of an observed species.
  if (hit.sourceId === 'ebi-biostudies') return text(raw.species);
  if (hit.sourceId === 'encode' && !/(?:Homo sapiens|Mus musculus|\bhuman\b)/i.test(text(raw.biosample_summary))) return '';
  const name = (text(hit.species) || text(raw.species) || text(raw.organismScientificName))
    .replace(/_/g, ' ');
  if (/^(plants|crop|microbes|unknown organism|gtdb-\d+)$/i.test(name)) return '';
  return name ? name[0].toUpperCase() + name.slice(1) : '';
}

// Category charts count a given record once per label. All buckets retain the original objects.
function distribution(title: string, hits: Hit[], read: Extractor, note?: string): SectionChart {
  const groups = new Map<string, Hit[]>();
  for (const hit of hits) {
    for (const label of new Set(list(read(fields(hit.raw), hit)).map(text).filter(Boolean))) {
      if (!groups.has(label)) groups.set(label, []);
      groups.get(label)!.push(hit);
    }
  }
  const buckets = Array.from(groups, ([label, hits]) => ({ label, value: hits.length, hits }));
  buckets.sort((a, b) => b.value - a.value || collator.compare(a.label, b.label));
  return { title, kind: 'bar', unit: '条', buckets, note };
}

function measurement(
  title: string, unit: string, hits: Hit[], read: Extractor, options: {
    zero?: boolean;
    integer?: boolean;
    note?: string;
    label?: Extractor;
  } = {},
): SectionChart {
  const buckets: SectionChart['buckets'] = [];
  for (const hit of hits) {
    const raw = fields(hit.raw);
    const value = numeric(read(raw, hit));
    if (value === undefined || (!options.zero && value === 0) || (options.integer && !Number.isSafeInteger(value))) continue;
    const label = text(options.label?.(raw, hit)) || hit.title || hit.id;
    buckets.push({ label, value, hits: [hit] });
  }
  buckets.sort((a, b) => b.value - a.value || collator.compare(a.label, b.label));
  return { title, kind: 'bar', unit, buckets, note: options.note };
}

function chromosome(value: unknown): string {
  return text(value).replace(/^chr(?=[\dXYMWZ])/i, '');
}

function coordinateCharts(hits: Hit[], variant: boolean): SectionChart[] {
  const ranges = new Map<string, SectionChart>();
  const chromosomes = new Map<Hit, string[]>();
  for (const hit of hits) {
    const raw = fields(hit.raw);
    const organism = species(hit);
    const dbsnp = fields(raw.dbsnp);
    const clinvar = fields(raw.clinvar);
    const hgvsChr = variant ? /^chr([^:]+):g\./i.exec(text(raw._id))?.[1] : undefined;
    const parentChr = chromosome(raw.seq_region_name ?? raw.chromosome ?? raw.chr ?? raw.chrom ?? dbsnp.chrom ?? clinvar.chrom ?? hgvsChr);
    const locations = [raw, ...list(raw.genomic_pos).map(fields)];
    if (variant) {
      for (const assembly of ['hg19', 'hg38']) {
        for (const position of list(raw[assembly])) locations.push({ ...fields(position), assembly_name: assembly });
      }
    }
    const names = new Set<string>();
    const seen = new Set<string>();
    for (const loc of locations) {
      const chr = chromosome(loc.chr ?? loc.chrom ?? loc.chromosome ?? loc.seq_region_name) || parentChr;
      if (!chr) continue;
      names.add(chr);
      const assembly = text(loc.assembly_name ?? loc.genome ?? loc.assembly ?? raw.assembly_name ?? raw.genome ?? raw.assembly);
      const start = numeric(loc.start);
      const end = numeric(loc.end);
      if (!assembly || !organism || start === undefined || end === undefined ||
          !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end < start) continue;

      // Never infer an assembly from the species or overlay different providers' coordinate conventions.
      const key = JSON.stringify([hit.sourceId, organism.toLowerCase(), assembly, chr]);
      const position = JSON.stringify([key, start, end]);
      if (seen.has(position)) continue;
      seen.add(position);
      if (!ranges.has(key)) {
        ranges.set(key, {
          title: `${variant ? '变异' : '基因'}位置 · ${organism} · ${assembly} · ${chr} · ${hit.sourceName}`,
          kind: 'range', unit: 'bp', buckets: [],
          note: '按起点排序，坐标沿用来源记录。仅展示物种、组装、染色体和起止位置完整的记录。',
        });
      }
      ranges.get(key)!.buckets.push({ label: hit.title || hit.id, start, value: end, hits: [hit] });
    }
    chromosomes.set(hit, [...names]);
  }
  const charts = [...ranges.values()].sort((a, b) => b.buckets.length - a.buckets.length || collator.compare(a.title, b.title));
  for (const chart of charts) chart.buckets.sort((a, b) => a.start! - b.start! || a.value - b.value);
  charts.push(distribution('染色体分布', hits, (_, h) => chromosomes.get(h),
    '按来源中的染色体名称统计，跨染色体记录可计入多组。'));
  return charts;
}

function literatureCharts(hits: Hit[]): SectionChart[] {
  const groups = groupLiteratureHits(hits);
  const representatives = groups.map(group => group.representative);
  const byHit = new Map(groups.map(group => [group.representative, group]));
  function journal(hit: Hit): string {
    const raw = fields(hit.raw);
    return text(raw.journalTitle) || text(list(raw['container-title'])[0]) ||
      text(fields(fields(raw.primary_location).source).display_name);
  }
  const years = distribution('发表年份', representatives, (_, hit) => byHit.get(hit)?.year);
  years.kind = 'timeline';
  years.buckets.sort((a, b) => Number(a.label) - Number(b.label));
  const journals = distribution('发表刊物', representatives, (_, hit) =>
    journal(hit) || byHit.get(hit)?.sources.map(journal).find(Boolean));
  for (const chart of [years, journals]) {
    chart.unit = '篇';
    chart.note = '按去重后的文献计数，缺少该字段的文献不计入。点击可查看对应的全部来源记录。';
    for (const bucket of chart.buckets) bucket.hits = bucket.hits.flatMap(hit => byHit.get(hit)!.sources);
  }

  const charts = [years, journals];
  for (const source of distribution('', hits, (_, h) => h.sourceId).buckets) {
    const title = `被引次数 · ${source.hits[0].sourceName || source.label}`;
    charts.push(measurement(title, '次', source.hits, (raw, h) =>
      raw.citedByCount ?? raw.cited_by_count ?? raw['is-referenced-by-count'] ?? (h.scoreLabel === '引用数' ? h.score : undefined),
      { zero: true, integer: true, note: '仅展示该来源报告的引用次数，未跨库累加。' }));
  }
  return charts;
}

function domainCharts(id: DatabaseSectionId, hits: Hit[]): SectionChart[] {
  const from = (source: string) => hits.filter(hit => hit.sourceId === source);
  switch (id) {
    case 'gene':
      return [
        ...coordinateCharts(hits, false),
        distribution('基因类型', hits, r => r.biotype ?? r.type_of_gene ?? r.locus_type ?? fields(r.gene).type),
        distribution('GO 词条类别', from('geneontology'), r => r.category),
      ];
    case 'protein':
      return [
        measurement('蛋白序列长度', 'aa', from('uniprot'), r => r.length ?? fields(r.sequence).length,
          { integer: true, label: r => r.primaryAccession ?? r.accession }),
        measurement('PDB 结构分辨率', 'Å', from('rcsb'), r => list(fields(r.rcsb_entry_info).resolution_combined)[0],
          { label: r => r.rcsb_id, note: '取每个结构报告的首个分辨率。' }),
        distribution('PDB 实验方法', from('rcsb'), r => fields(r.rcsb_entry_info).experimental_method),
        distribution('UniProt 审编类别', from('uniprot'), r => r.entryType),
        distribution('InterPro 条目类型', from('interpro'), r => r.type),
        distribution('蛋白与结构类型', hits, (_, h) => h.dataType),
      ];
    case 'pathway':
      return [
        distribution('通路与组学类型', hits, (r, h) => {
          if (h.sourceId === 'ols4') return text(r.ontology_name).toUpperCase() || '本体词条';
          if (h.sourceId === 'gtex') return 'GTEx 参考基因';
          if (h.sourceId === 'encode') return r.assay_title ?? r.assay_term_name ?? 'ENCODE 实验';
          if (h.sourceId === 'ebi-biostudies') return '组学研究';
          if (h.sourceId === 'hpo-jax') return '人类表型词条';
          if (h.sourceId === 'monarch') return text(r.category).replace(/^biolink:/, '') || h.dataType;
          if (h.sourceId === 'pubtator3') return r.biotype ?? h.dataType;
          const type = text(r.exactType);
          if (type) return /^pathway$/i.test(type) ? '通路' : type;
          return h.sourceId === 'plantreactome' ? '通路' : h.dataType;
        }),
        measurement('BioStudies 研究文件数', '个', from('ebi-biostudies'), r => r.files, { zero: true, integer: true }),
        distribution('GTEx 基因类型', from('gtex'), r => r.geneType),
        distribution('ENCODE 靶标', from('encode'), r => fields(r.target).label),
      ];
    case 'variant':
      return [
        ...coordinateCharts(hits, true),
        distribution('变异类型', hits, r => fields(r.dbsnp).vartype ?? fields(r.clinvar).type ?? r.type),
        distribution('关联基因', hits, r =>
          [...list(fields(r.clinvar).gene), ...list(fields(r.dbsnp).gene)].map(g => fields(g).symbol),
        '同一变异可关联多个基因，每个基因下只计一次。'),
        distribution('ClinVar 意义分类', hits, r =>
          list(fields(r.clinvar).rcv).flatMap(row => list(fields(row).clinical_significance)),
        '按来源标注统计。同一条记录可能包括多个分类。'),
      ];
    case 'compound':
      return [
        measurement('分子量', 'Da', hits, (r, h) => h.sourceId === 'chembl' ? r.molecular_weight
          : h.sourceId === 'pubchem' ? r.MolecularWeight : h.scoreLabel === '分子量(Da)' ? h.score : undefined,
          { label: (r, h) => text(r.molecule_chembl_id) || (text(r.CID) ? `CID ${r.CID}` : h.title) }),
        distribution('分子式', hits, r => r.formula ?? r.MolecularFormula),
        measurement('ChEMBL 极性表面积', 'Å²', from('chembl'), r => r.psa, { zero: true }),
        measurement('ChEMBL 氢键供体数', '个', from('chembl'), r => r.hbd, { zero: true, integer: true }),
        measurement('ChEMBL 氢键受体数', '个', from('chembl'), r => r.hba, { zero: true, integer: true }),
      ];
    case 'organism':
      return [
        distribution('物种与分类单元', hits, (_, h) => species(h) || fields(h.raw).taxon),
        distribution('种质来源国代码', from('faidare'), r => r.countryOfOriginCode),
        distribution('种质作物类别', from('faidare'), r => r.commonCropName),
        distribution('种质保存机构', from('faidare'), r => r.instituteName),
        measurement('GTDB 分类单元基因组数', '个', from('gtdb'), r => r.nGenomes, { zero: true, integer: true }),
        measurement('BV-BRC 基因组长度', 'bp', from('bvbrc'), r => r.genome_length, { integer: true }),
        measurement('Ensembl 参考组装长度', 'bp', hits.filter(h => h.sourceId.startsWith('ensembl')), r => r.golden_path, { integer: true }),
        distribution('组装级别', from('ncbi-datasets'), r => fields(r.assembly_info).assembly_level),
        distribution('植物门户条目类型', hits.filter(h => ['maizemine', 'thalemine'].includes(h.sourceId)), r => r.type),
      ];
    case 'literature': return literatureCharts(hits);
  }
}

export function buildDatabaseSections(hits: DossierHitLike[]): DatabaseSection[] {
  const sections = sectionIds.map((id): DatabaseSection => ({ id, hits: [], charts: [] }));
  const byId = new Map(sections.map(section => [section.id, section]));
  for (const hit of hits) byId.get(sectionOf(hit))!.hits.push(hit);
  for (const section of sections) {
    if (!section.hits.length) continue;
    const charts = domainCharts(section.id, section.hits);
    if (section.id !== 'organism' && section.id !== 'literature') {
      charts.push(distribution('物种分布', section.hits, (_, h) => species(h)));
    }
    charts.push(distribution('来源分布', section.hits, (_, h) => h.sourceName || h.sourceId,
      '按本次检索的原始记录计数，同一对象的多库记录分别计入。'));
    section.charts = charts.filter(chart => chart.buckets.length > 0);
    // A single label such as “通路” often repeats the section title. Prefer a real
    // measurement or a comparison when available, retaining every alternate chart.
    const first = section.charts[0];
    if (first?.unit === '条' && first.buckets.length === 1) {
      const moreUseful = section.charts.findIndex(c => c.unit !== '条' || c.buckets.length > 1);
      if (moreUseful > 0) section.charts.unshift(...section.charts.splice(moreUseful, 1));
    }
  }
  return sections;
}
