// TRACE Lab 多物种生物信息数据库分类体系（独立于任何第三方单物种 MCP）。
// 供后端 WebAPI 注册表、分物种联邦检索与前端分物种数据库工作台共用。

export type WebApiSpeciesId =
  | 'wheat'
  | 'rice'
  | 'maize-crops'
  | 'arabidopsis-plants'
  | 'human'
  | 'model-animals'
  | 'livestock'
  | 'microbes'
  | 'universal';

export interface WebApiSpeciesMeta {
  id: WebApiSpeciesId;
  zh: string;
  shortZh: string;
  en: string;
  latinHint: string;
  description: string;
  /** 主代表物种 NCBI Taxonomy ID（可选，用于跨库物种限定检索） */
  taxId?: number;
  /** KEGG 物种前缀（可选，如 hsa / osa / ath / mmu） */
  keggOrg?: string;
  /** Ensembl 物种名（可选，如 triticum_aestivum / oryza_sativa） */
  ensemblSpecies?: string;
  /** 前端主题色标记 */
  accent: 'amber' | 'emerald' | 'lime' | 'teal' | 'sky' | 'indigo' | 'orange' | 'purple' | 'slate';
  /** 联邦检索推荐示例词 */
  examples: string[];
}

export const WEB_API_SPECIES_ORDER: WebApiSpeciesId[] = [
  'wheat',
  'rice',
  'maize-crops',
  'arabidopsis-plants',
  'human',
  'model-animals',
  'livestock',
  'microbes',
  'universal',
];

export const WEB_API_SPECIES_META: Record<WebApiSpeciesId, WebApiSpeciesMeta> = {
  wheat: {
    id: 'wheat',
    zh: '小麦与麦类作物',
    shortZh: '小麦/麦类',
    en: 'Wheat & Triticeae',
    latinHint: 'Triticum aestivum · Hordeum vulgare',
    description: '小麦（IWGSC）、大麦、燕麦等麦类基因组、同源基因、种质 BrAPI、植物通路与性状本体',
    taxId: 4565,
    ensemblSpecies: 'triticum_aestivum',
    accent: 'amber',
    examples: ['TraesCS7D02G080300', 'Lr34', 'Rht-B1', 'grain weight'],
  },
  rice: {
    id: 'rice',
    zh: '水稻',
    shortZh: '水稻',
    en: 'Rice (Oryza sativa)',
    latinHint: 'Oryza sativa Japonica / Indica',
    description: '水稻 RAP-DB/Ensembl 基因注释、KEGG 水稻通路、Plant Reactome、比较基因组与种质资源',
    taxId: 4530,
    keggOrg: 'osa',
    ensemblSpecies: 'oryza_sativa',
    accent: 'emerald',
    examples: ['Os03g0407400', 'GS3', 'Hd1', 'photosynthesis'],
  },
  'maize-crops': {
    id: 'maize-crops',
    zh: '玉米、大豆与大田作物',
    shortZh: '玉米/大豆/作物',
    en: 'Maize, Soybean & Field Crops',
    latinHint: 'Zea mays · Glycine max · Ipomoea',
    description: 'MaizeMine（玉米）、Ensembl Plants（玉米/大豆/大麦）、Breedbase BrAPI 与跨作物种质/性状库',
    taxId: 4577,
    keggOrg: 'zma',
    ensemblSpecies: 'zea_mays',
    accent: 'lime',
    examples: ['tb1', 'Zm00001eb000010', 'Glycine max', 'starch'],
  },
  'arabidopsis-plants': {
    id: 'arabidopsis-plants',
    zh: '拟南芥与模式植物',
    shortZh: '拟南芥/植物',
    en: 'Arabidopsis & Model Plants',
    latinHint: 'Arabidopsis thaliana · Viridiplantae',
    description: 'TAIR、BAR ThaleMine、Gramene、Phytozome 与 Plant Reactome 植物功能基因组学资源',
    taxId: 3702,
    keggOrg: 'ath',
    ensemblSpecies: 'arabidopsis_thaliana',
    accent: 'teal',
    examples: ['AT1G01010', 'FLC', 'phytochrome', 'auxin'],
  },
  human: {
    id: 'human',
    zh: '人类与临床医学',
    shortZh: '人类/医学',
    en: 'Human & Clinical Genomics',
    latinHint: 'Homo sapiens',
    description: 'HGNC、GTEx 组织表达、HumanMine、HPA、cBioPortal、Open Targets、ClinGen 与药物临床库',
    taxId: 9606,
    keggOrg: 'hsa',
    ensemblSpecies: 'homo_sapiens',
    accent: 'sky',
    examples: ['TP53', 'BRCA1', 'rs121913529', 'EGFR'],
  },
  'model-animals': {
    id: 'model-animals',
    zh: '模式动物与真核模式生物',
    shortZh: '小鼠/模式动物',
    en: 'Model Organisms',
    latinHint: 'Mus · Rattus · Danio · Drosophila · Yeast',
    description: 'MGI/MouseMine（小鼠）、RGD（大鼠）、ZFIN（斑马鱼）、FlyBase/FlyMine（果蝇）、WormBase 与 SGD 酵母',
    taxId: 10090,
    keggOrg: 'mmu',
    ensemblSpecies: 'mus_musculus',
    accent: 'indigo',
    examples: ['Sox2', 'dpp', 'Shh', 'Pax6'],
  },
  livestock: {
    id: 'livestock',
    zh: '畜禽与经济动物',
    shortZh: '畜禽/水产',
    en: 'Livestock & Aquaculture',
    latinHint: 'Sus scrofa · Bos taurus · Gallus gallus',
    description: '猪、牛、鸡、绵羊及水产经济动物参考基因组组装、基因注释与测序档案查询',
    taxId: 9823,
    keggOrg: 'ssc',
    ensemblSpecies: 'sus_scrofa',
    accent: 'orange',
    examples: ['IGF2', 'MSTN', 'sus_scrofa', 'bos_taurus'],
  },
  microbes: {
    id: 'microbes',
    zh: '微生物、病原体与宏基因组',
    shortZh: '微生物/宏基因',
    en: 'Microbes & Metagenomics',
    latinHint: 'Bacteria · Archaea · Viruses · Fungi',
    description: 'GTDB 原核分类、MGnify 宏基因组、BV-BRC 细菌病毒资源与 ENA 微生物组装存档',
    taxId: 562,
    keggOrg: 'eco',
    accent: 'purple',
    examples: ['Escherichia', 'Akkermansia', 'rpoB', 'Mycobacterium'],
  },
  universal: {
    id: 'universal',
    zh: '跨物种通用组学与文献',
    shortZh: '跨物种通用',
    en: 'Cross-Species Omics & Literature',
    latinHint: 'All Taxa · Proteins · Structures · Compounds · Papers',
    description: 'UniProt、NCBI、RCSB PDB、AlphaFold、KEGG、STRING、PubChem、ChEMBL 与 Europe PMC/OpenAlex 等全物种通用底座',
    accent: 'slate',
    examples: ['P69905', '4HHB', 'aspirin', 'CRISPR'],
  },
};

export function isValidWebApiSpeciesId(value: string): value is WebApiSpeciesId {
  return Object.prototype.hasOwnProperty.call(WEB_API_SPECIES_META, value);
}
