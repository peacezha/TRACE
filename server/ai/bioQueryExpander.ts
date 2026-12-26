// Shared bilingual bioinformatics query tokenizer & domain-synonym expander.
// Bridges Chinese user questions ("差异表达", "峰值检测", "单细胞", "火山图", "变异检测")
// to English skill/workflow catalogs (bioSkills, ENCODE pipelines, scientific-agent-skills)
// while filtering generic Chinese filler bigrams ("分析", "流程", "帮我") that otherwise
// drown out domain-specific matches.

export interface ExpandedBioQuery {
  /** Direct terms tokenized from the user's original query (minus generic filler stopwords). */
  primaryTerms: string[];
  /** Canonical bilingual / bioinformatics terms inferred from domain patterns. */
  expandedTerms: string[];
  /** High-confidence workflow/blueprint slugs directly indicated by the query. */
  blueprintSlugs: string[];
  /** Whether the user is asking for a workflow / pipeline / end-to-end analysis plan. */
  wantsWorkflow: boolean;
  /** True if user explicitly asks for small RNA / miRNA (prevents bulk RNA-seq hijacking). */
  wantsSmallRna: boolean;
  /** True if user explicitly asks for spatial transcriptomics (prevents scRNA-seq confusion). */
  wantsSpatial: boolean;
  /** True if user explicitly asks for scripts/code examples (avoids damping helper scripts). */
  wantsCodeAsset: boolean;
}

const GENERIC_FILLER_BIGRAMS = new Set([
  '帮我', '我想', '请问', '怎么', '如何', '一下', '一个', '这个', '那个', '什么',
  '可以', '能够', '需要', '进行', '开展', '处理', '使用', '方法', '步骤', '思路',
  '分析', '流程', '数据', '结果', '文件', '工具', '软件', '代码', '看看', '查一',
  '了解', '告诉', '推荐', '方案', '教程', '指南', '帮忙', '给我', '我要', '做一',
]);

// Keep function words from matching arbitrary substrings in the English manuals.
// Full-name matches (including custom skills) are still resolved by the index.
const ENGLISH_FILLER = new Set([
  'the', 'and', 'or', 'an', 'of', 'to', 'for', 'from', 'in', 'on', 'at', 'by', 'with', 'as', 'about',
  'is', 'it', 'be', 'are', 'am', 'was', 'do', 'does', 'did', 'can', 'could', 'may', 'would', 'should',
  'what', 'how', 'who', 'where', 'when', 'why', 'which', 'this', 'that', 'these', 'those', 'there',
  'you', 'me', 'my', 'our', 'we', 'your', 'please', 'help', 'want', 'need', 'using', 'use', 'tell',
  'read', 'write', 'start', 'working', 'create', 'make', 'show', 'time', 'table', 'tables', 'data', 'file', 'files',
]);

interface ExpansionRule {
  pattern: RegExp;
  exclude?: RegExp;
  terms: string[];
  blueprints?: string[];
}

const SMALL_RNA_RE = /small[- ]?rna|mirna|microrna|smrna|sncrna|pirna|sirna|mirdeep|小rna/i;
const SPATIAL_RE = /空间转录组|spatial|visium|xenium|merfish|slideseq|stereoseq|squidpy/i;
const WORKFLOW_INTENT_RE = /流程|管线|全流程|端到端|从头|步骤|方案|怎么做|分析|pipeline|workflow|end-to-end/i;
const CODE_ASSET_RE = /\.(?:py|r|sh|bash|yaml|yml|json|mplstyle)\b|脚本示例|参考脚本|example\s+script/i;

const EXPANSION_RULES: ExpansionRule[] = [
  // Bulk RNA-seq & differential expression (explicitly guarded against small RNA & single-cell)
  {
    pattern: /rna-?seq|转录组|差异表达|差异基因|表达定量|bulk\s*rna|deseq2|edger|limma/i,
    exclude: /small[- ]?rna|mirna|microrna|smrna|单细胞|scrna|single[- ]?cell|空间转录组|spatial/i,
    terms: ['rnaseq', 'rna-seq', 'differential-expression', 'deseq2', 'edger', 'featurecounts', 'hisat2', 'star', 'bulk'],
    blueprints: ['encode-rnaseq-bulk', 'rnaseq-to-de'],
  },
  // Small RNA / miRNA
  {
    pattern: SMALL_RNA_RE,
    terms: ['small-rna-seq', 'mirna', 'mirdeep2', 'smrna'],
    blueprints: ['smrna-pipeline', 'encode-mirnaseq'],
  },
  // Single-cell RNA-seq
  {
    pattern: /单细胞|scrna-?seq|single[- ]?cell|10x\s*genomics|seurat|scanpy|cell\s*ranger/i,
    exclude: SPATIAL_RE,
    terms: ['single-cell', 'scrnaseq', 'seurat', 'scanpy', 'cellranger', 'clustering'],
    blueprints: ['scrnaseq-pipeline'],
  },
  // Spatial transcriptomics
  {
    pattern: SPATIAL_RE,
    terms: ['spatial-transcriptomics', 'spatial', 'visium', 'squidpy'],
    blueprints: ['spatial-pipeline'],
  },
  // ChIP-seq
  {
    pattern: /chip-?seq|染色质免疫共沉淀|组蛋白修饰|峰值检测|call\s*peak|macs[23]/i,
    exclude: /atac-?seq|dap-?seq/i,
    terms: ['chip-seq', 'chipseq', 'peak-calling', 'macs2', 'chipseq-qc', 'deeptools', 'trim-galore', 'trimmomatic'],
    blueprints: ['encode-chipseq-histone', 'chipseq-pipeline'],
  },
  // ATAC-seq
  {
    pattern: /atac-?seq|染色质可及|开放染色质|转座酶/i,
    terms: ['atac-seq', 'atacseq', 'peak-calling', 'macs2', 'footprint'],
    blueprints: ['encode-atacseq', 'atacseq-pipeline'],
  },
  // DAP-seq
  {
    pattern: /dap-?seq|转录因子结合/i,
    terms: ['dapseq', 'dap-seq', 'peak-calling', 'idr', 'motif'],
    blueprints: ['builtin-dapseq-tf'],
  },
  // Pathway & enrichment
  {
    pattern: /富集|通路|go\s*富集|kegg|gsea|clusterprofiler|功能注释/i,
    terms: ['pathway-analysis', 'go-enrichment', 'kegg-pathways', 'enrichment-visualization', 'clusterprofiler'],
    blueprints: ['expression-to-pathways'],
  },
  // Variant calling / WGS / WES
  {
    pattern: /变异检测|call\s*snp|snp\s*检测|indel|\b(?:wgs|wes)\b|全基因组重测序|外显子测序|gatk|bcftools/i,
    terms: ['variant-calling', 'gatk', 'bcftools', 'bwa-alignment', 'vcf'],
    blueprints: ['fastq-to-variants'],
  },
  // GWAS / population genetics
  {
    pattern: /gwas|全基因组关联|群体遗传|群体结构|admixture|plink/i,
    terms: ['gwas', 'population-genetics', 'plink', 'manhattan'],
    blueprints: ['gwas-pipeline'],
  },
  // Genome assembly
  {
    pattern: /基因组组装|从头组装|de\s*novo\s*assembly|hifiasm|flye|spades/i,
    terms: ['genome-assembly', 'hifiasm', 'flye', 'busco'],
    blueprints: ['genome-assembly-pipeline'],
  },
  // Genome annotation
  {
    pattern: /基因组注释|基因预测|结构注释|braker|maker|repeatmasker/i,
    terms: ['genome-annotation', 'braker', 'eggnog', 'repeatmasker'],
    blueprints: ['genome-annotation-pipeline'],
  },
  // Metagenomics
  {
    pattern: /宏基因组|metagenom|kraken2|metaphlan|humann/i,
    terms: ['metagenomics', 'kraken-classification', 'metaphlan', 'humann'],
    blueprints: ['metagenomics-pipeline'],
  },
  // Microbiome / 16S / ITS
  {
    pattern: /微生物组|16s|its\s*扩增子|qiime2|dada2|otu|asv/i,
    terms: ['microbiome', 'qiime2', 'dada2', 'amplicon'],
    blueprints: ['microbiome-pipeline'],
  },
  // Methylation / WGBS / RRBS
  {
    pattern: /甲基化|wgbs|rrbs|亚硫酸氢盐|bismark/i,
    terms: ['methylation-analysis', 'bismark', 'wgbs', 'dmr'],
    blueprints: ['encode-wgbs', 'methylation-pipeline'],
  },
  // Hi-C / 3D genome
  {
    pattern: /\bhi-?c\b|三维基因组|染色质互作|\btads?\b|compartment/i,
    terms: ['hi-c-analysis', 'hic', 'cooler', 'juicer'],
    blueprints: ['hic-pipeline', 'encode-hic'],
  },
  // Proteomics / Metabolomics
  {
    pattern: /蛋白质?组|proteom|maxquant|diann|质谱定量/i,
    terms: ['proteomics', 'maxquant', 'msfragger'],
    blueprints: ['proteomics-pipeline'],
  },
  {
    pattern: /代谢组|metabolom|xcms|metaboanalyst/i,
    terms: ['metabolomics', 'xcms'],
    blueprints: ['metabolomics-pipeline'],
  },
  // CRISPR / gene editing / HiDOG
  {
    pattern: /crispr|基因编辑|扩增子编辑|载体追踪|hidog|mageck|sgrna/i,
    terms: ['crispr', 'crispr-screens', 'genome-engineering', 'hidog', 'amplicon'],
    blueprints: ['crispr-editing-pipeline', 'crispr-screen-pipeline', 'builtin-hidog-amplicon', 'builtin-hidog-vector-trace'],
  },
  // Alternative splicing
  {
    pattern: /可变剪接|选择性剪接|rmats|suppa2|splicing/i,
    terms: ['alternative-splicing', 'rmats', 'stringtie'],
    blueprints: ['splicing-pipeline'],
  },
  // Scientific plotting & visualization (primary: firefly-hefeng/scientific-figures)
  {
    pattern: /画图|绘图|作图|出图|配图|可视化|配色|组图|拼版|多子图|显微|病理|插画|机制图|图形摘要|火山图|热图|曼哈顿图|箱线图|小提琴图|气泡图|散点图|饼图|折线图|柱状图|直方图|条形图|ggplot|matplotlib|seaborn|volcano|heatmap|scientific-?figures|studio\.py|vectorart|palettes/i,
    terms: ['scientific-figures', 'scientific-visualization', 'matplotlib', 'seaborn', 'data-visualization'],
    blueprints: ['scientific-figures'],
  },
  // Wheat / crop genomics
  {
    pattern: /小麦|麦类|普通小麦|中国春|条锈|叶锈|白粉病|赤霉病|wheat|triticum|traes|iwgsc|wheatomics|\b(?:lr|yr|sr|pm|rht|vrn|ppd|fhb)\d+[a-z0-9-]*/i,
    terms: ['wheatomics-query', 'wheat', 'ensembl-plants', 'crop-genomics'],
  },
  // QC / alignment / quantification steps
  {
    pattern: /质控|质量控制|去接头|过滤\s*reads|fastqc|fastp|multiqc/i,
    terms: ['read-qc', 'fastp-workflow', 'quality-filtering', 'fastqc'],
  },
  {
    pattern: /比对|序列比对|参考基因组比对|hisat2|\bstar\b|bwa|bowtie2|minimap2/i,
    terms: ['read-alignment', 'hisat2-alignment', 'star-alignment', 'bwa-alignment'],
  },
  {
    pattern: /定量|计数矩阵|featurecounts|salmon|kallisto/i,
    terms: ['rna-quantification', 'featurecounts-counting', 'salmon'],
  },
  // HPC schedulers & job troubleshooting
  {
    pattern: /lsf|bsub|bjobs|bpeek|bkill|bhist|队列|提交作业|集群作业/i,
    terms: ['ncpgr-lsf', 'lsf-ncpgr', 'lsf-memory-scaling', 'bsub'],
  },
  {
    pattern: /多瑙|donau|dsub|djob/i,
    terms: ['donau-hpc', 'donau', 'dsub'],
  },
  {
    pattern: /作业排查|作业失败|报错排查|内存超限|term_memlimit|\boom\b|exit\s*137|pend\s*不动/i,
    terms: ['troubleshoot', 'lsf-memory-scaling', 'bjobs', 'hpc-job-troubleshooting'],
    blueprints: ['hpc-job-troubleshooting', 'job-troubleshooting'],
  },
  {
    pattern: /磁盘空间|磁盘爆满|磁盘清理|配额超限|disk\s*quota|disk\s*cleanup|no\s*space\s*left/i,
    terms: ['disk-cleanup', 'hpc-disk-cleanup', 'quota', 'du'],
    blueprints: ['hpc-disk-cleanup', 'disk-cleanup'],
  },
];

export function tokenizeRaw(query: string): string[] {
  const terms: string[] = [];
  const cjkRun = /[一-鿿㐀-䶿぀-ヿ豈-﫿]+/g;
  const pushLatin = (text: string) => {
    for (const tok of text.toLowerCase().split(/[^\p{L}\p{N}_-]+/u)) {
      const t = tok.trim();
      if (t.length > 1) terms.push(t);
    }
  };
  let last = 0;
  for (const m of query.matchAll(cjkRun)) {
    pushLatin(query.slice(last, m.index));
    const run = m[0];
    if (run.length === 1) {
      terms.push(run);
    } else {
      for (let i = 0; i < run.length - 1; i++) terms.push(run.slice(i, i + 2));
    }
    last = (m.index ?? 0) + run.length;
  }
  pushLatin(query.slice(last));
  return terms;
}

export function expandBioQuery(query: string): ExpandedBioQuery {
  const text = (query || '').trim();
  const lower = text.toLowerCase();
  const rawTerms = tokenizeRaw(text).filter(term => term === lower || !ENGLISH_FILLER.has(term));
  const filteredPrimary = rawTerms.filter(t => !GENERIC_FILLER_BIGRAMS.has(t));
  // If every token was a filler word (e.g. a very short generic query), fall back to rawTerms
  // only when the query isn't empty, except keep empty if no terms.
  const primaryTerms = [...new Set(filteredPrimary.length > 0 ? filteredPrimary : rawTerms)];

  const expandedSet = new Set<string>();
  const blueprintSet = new Set<string>();

  for (const rule of EXPANSION_RULES) {
    if (!rule.pattern.test(text)) continue;
    if (rule.exclude && rule.exclude.test(text)) continue;
    for (const t of rule.terms) expandedSet.add(t.toLowerCase());
    if (rule.blueprints) {
      for (const b of rule.blueprints) blueprintSet.add(b.toLowerCase());
    }
  }

  // Avoid double-counting terms already present in primaryTerms
  for (const p of primaryTerms) expandedSet.delete(p);

  return {
    primaryTerms,
    expandedTerms: [...expandedSet],
    blueprintSlugs: [...blueprintSet],
    wantsWorkflow: WORKFLOW_INTENT_RE.test(text),
    wantsSmallRna: SMALL_RNA_RE.test(text),
    wantsSpatial: SPATIAL_RE.test(text),
    wantsCodeAsset: CODE_ASSET_RE.test(text),
  };
}
