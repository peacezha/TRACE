export interface BioIconDef {
  id: string;
  label: string;
  category: 'molecular' | 'cellular' | 'lab' | 'organism';
  defaultColor: string;
  defaultSecondary: string;
  viewBox: string;
  buildInner: (color: string, secondary: string) => string;
}

export const BIO_ICONS: BioIconDef[] = [
  {
    id: 'dna',
    label: 'DNA 双螺旋',
    category: 'molecular',
    defaultColor: '#3C5488',
    defaultSecondary: '#4DBBD5',
    viewBox: '0 0 64 64',
    buildInner: (c, s) => `
      <path d="M18 8 C46 18, 46 30, 18 40 C46 50, 46 56, 46 58" fill="none" stroke="${c}" stroke-width="3.2" stroke-linecap="round"/>
      <path d="M46 8 C18 18, 18 30, 46 40 C18 50, 18 56, 18 58" fill="none" stroke="${s}" stroke-width="3.2" stroke-linecap="round"/>
      <line x1="24" y1="14" x2="40" y2="14" stroke="${c}" stroke-width="2" opacity="0.7"/>
      <line x1="21" y1="22" x2="43" y2="22" stroke="${s}" stroke-width="2" opacity="0.7"/>
      <line x1="26" y1="30" x2="38" y2="30" stroke="${c}" stroke-width="2" opacity="0.7"/>
      <line x1="21" y1="46" x2="43" y2="46" stroke="${s}" stroke-width="2" opacity="0.7"/>
      <line x1="24" y1="53" x2="40" y2="53" stroke="${c}" stroke-width="2" opacity="0.7"/>
    `,
  },
  {
    id: 'rna',
    label: 'mRNA 单链',
    category: 'molecular',
    defaultColor: '#E64B35',
    defaultSecondary: '#F39B7F',
    viewBox: '0 0 64 64',
    buildInner: (c, s) => `
      <path d="M8 38 Q16 18, 24 38 T40 38 T56 38" fill="none" stroke="${c}" stroke-width="3.2" stroke-linecap="round"/>
      <line x1="14" y1="29" x2="14" y2="20" stroke="${s}" stroke-width="2.4" stroke-linecap="round"/>
      <line x1="20" y1="31" x2="20" y2="22" stroke="${c}" stroke-width="2.4" stroke-linecap="round"/>
      <line x1="32" y1="46" x2="32" y2="54" stroke="${s}" stroke-width="2.4" stroke-linecap="round"/>
      <line x1="46" y1="29" x2="46" y2="20" stroke="${c}" stroke-width="2.4" stroke-linecap="round"/>
      <line x1="52" y1="32" x2="52" y2="23" stroke="${s}" stroke-width="2.4" stroke-linecap="round"/>
    `,
  },
  {
    id: 'protein',
    label: '蛋白质 / 酶',
    category: 'molecular',
    defaultColor: '#00A087',
    defaultSecondary: '#91D1C2',
    viewBox: '0 0 64 64',
    buildInner: (c, s) => `
      <path d="M18 22 C12 28, 12 42, 22 48 C30 53, 44 52, 50 42 C56 32, 50 16, 38 14 C28 12, 24 16, 18 22 Z" fill="${s}" fill-opacity="0.35" stroke="${c}" stroke-width="2.6"/>
      <path d="M22 30 C26 22, 36 22, 40 30 C44 38, 34 44, 28 38" fill="none" stroke="${c}" stroke-width="2.6" stroke-linecap="round"/>
      <circle cx="43" cy="24" r="3.5" fill="${c}"/>
    `,
  },
  {
    id: 'receptor',
    label: '跨膜受体',
    category: 'molecular',
    defaultColor: '#2E86AB',
    defaultSecondary: '#E85D75',
    viewBox: '0 0 64 64',
    buildInner: (c, s) => `
      <line x1="6" y1="34" x2="58" y2="34" stroke="#94A3B8" stroke-width="2" stroke-dasharray="3 2"/>
      <line x1="6" y1="42" x2="58" y2="42" stroke="#94A3B8" stroke-width="2" stroke-dasharray="3 2"/>
      <path d="M22 14 C22 24, 28 28, 28 32 L28 52" fill="none" stroke="${c}" stroke-width="3.6" stroke-linecap="round"/>
      <path d="M42 14 C42 24, 36 28, 36 32 L36 52" fill="none" stroke="${c}" stroke-width="3.6" stroke-linecap="round"/>
      <circle cx="32" cy="14" r="6" fill="${s}" stroke="${c}" stroke-width="1.8"/>
    `,
  },
  {
    id: 'antibody',
    label: '抗体 IgG',
    category: 'molecular',
    defaultColor: '#631879',
    defaultSecondary: '#CC79A7',
    viewBox: '0 0 64 64',
    buildInner: (c, s) => `
      <path d="M30 56 L30 34 L14 14" fill="none" stroke="${c}" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M34 56 L34 34 L50 14" fill="none" stroke="${c}" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M20 12 L28 22" fill="none" stroke="${s}" stroke-width="3" stroke-linecap="round"/>
      <path d="M44 12 L36 22" fill="none" stroke="${s}" stroke-width="3" stroke-linecap="round"/>
    `,
  },
  {
    id: 'chromosome',
    label: '染色体',
    category: 'molecular',
    defaultColor: '#3B4992',
    defaultSecondary: '#8491B4',
    viewBox: '0 0 64 64',
    buildInner: (c, s) => `
      <path d="M22 10 C22 24, 28 28, 32 32 C28 36, 22 40, 22 54" fill="none" stroke="${c}" stroke-width="6" stroke-linecap="round"/>
      <path d="M42 10 C42 24, 36 28, 32 32 C36 36, 42 40, 42 54" fill="none" stroke="${s}" stroke-width="6" stroke-linecap="round"/>
      <circle cx="32" cy="32" r="4.5" fill="#FFFFFF" stroke="${c}" stroke-width="2"/>
    `,
  },
  {
    id: 'plasmid',
    label: '质粒载体',
    category: 'molecular',
    defaultColor: '#008280',
    defaultSecondary: '#E64B35',
    viewBox: '0 0 64 64',
    buildInner: (c, s) => `
      <circle cx="32" cy="32" r="20" fill="none" stroke="${c}" stroke-width="3.4"/>
      <path d="M32 12 A20 20 0 0 1 50 23" fill="none" stroke="${s}" stroke-width="6" stroke-linecap="round"/>
      <path d="M48 44 A20 20 0 0 1 24 50" fill="none" stroke="#F4A261" stroke-width="5.5" stroke-linecap="round"/>
      <circle cx="32" cy="32" r="14" fill="none" stroke="${c}" stroke-width="1" stroke-dasharray="3 3" opacity="0.5"/>
    `,
  },
  {
    id: 'cell',
    label: '真核细胞',
    category: 'cellular',
    defaultColor: '#2E86AB',
    defaultSecondary: '#A8DADC',
    viewBox: '0 0 64 64',
    buildInner: (c, s) => `
      <ellipse cx="32" cy="32" rx="26" ry="22" fill="${s}" fill-opacity="0.35" stroke="${c}" stroke-width="2.6"/>
      <circle cx="28" cy="31" r="10" fill="${c}" fill-opacity="0.25" stroke="${c}" stroke-width="2"/>
      <circle cx="26" cy="30" r="3.2" fill="${c}"/>
      <ellipse cx="45" cy="26" rx="5" ry="2.6" transform="rotate(-25 45 26)" fill="#E64B35" fill-opacity="0.7"/>
      <ellipse cx="44" cy="40" rx="4.5" ry="2.4" transform="rotate(20 44 40)" fill="#00A087" fill-opacity="0.7"/>
    `,
  },
  {
    id: 'nucleus',
    label: '细胞核',
    category: 'cellular',
    defaultColor: '#5F559B',
    defaultSecondary: '#C7B8EA',
    viewBox: '0 0 64 64',
    buildInner: (c, s) => `
      <circle cx="32" cy="32" r="22" fill="${s}" fill-opacity="0.38" stroke="${c}" stroke-width="2.8" stroke-dasharray="8 3"/>
      <circle cx="32" cy="32" r="17" fill="none" stroke="${c}" stroke-width="1.4" opacity="0.6"/>
      <circle cx="28" cy="29" r="6" fill="${c}" fill-opacity="0.75"/>
      <path d="M36 22 Q42 30, 36 42" fill="none" stroke="${c}" stroke-width="1.8" stroke-linecap="round"/>
    `,
  },
  {
    id: 'mitochondrion',
    label: '线粒体',
    category: 'cellular',
    defaultColor: '#D55E00',
    defaultSecondary: '#F39B7F',
    viewBox: '0 0 64 64',
    buildInner: (c, s) => `
      <rect x="8" y="18" width="48" height="28" rx="14" fill="${s}" fill-opacity="0.35" stroke="${c}" stroke-width="2.6"/>
      <path d="M16 32 C16 24, 22 24, 22 32 C22 38, 28 38, 28 30 C28 24, 34 24, 34 32 C34 38, 40 38, 40 30 C40 24, 48 24, 48 32" fill="none" stroke="${c}" stroke-width="2.2" stroke-linecap="round"/>
    `,
  },
  {
    id: 'membrane',
    label: '磷脂双分子层',
    category: 'cellular',
    defaultColor: '#E69F00',
    defaultSecondary: '#56B4E9',
    viewBox: '0 0 64 64',
    buildInner: (c, s) => {
      const xs = [10, 19, 28, 37, 46, 55];
      return xs.map(x => `
        <circle cx="${x}" cy="20" r="3.4" fill="${c}"/>
        <line x1="${x - 1.2}" y1="23.5" x2="${x - 1.2}" y2="30.5" stroke="${s}" stroke-width="1.4"/>
        <line x1="${x + 1.2}" y1="23.5" x2="${x + 1.2}" y2="30.5" stroke="${s}" stroke-width="1.4"/>
        <circle cx="${x}" cy="44" r="3.4" fill="${c}"/>
        <line x1="${x - 1.2}" y1="40.5" x2="${x - 1.2}" y2="33.5" stroke="${s}" stroke-width="1.4"/>
        <line x1="${x + 1.2}" y1="40.5" x2="${x + 1.2}" y2="33.5" stroke="${s}" stroke-width="1.4"/>
      `).join('');
    },
  },
  {
    id: 'microscope',
    label: '显微镜',
    category: 'lab',
    defaultColor: '#334155',
    defaultSecondary: '#4DBBD5',
    viewBox: '0 0 64 64',
    buildInner: (c, s) => `
      <path d="M16 54 H48" stroke="${c}" stroke-width="3.6" stroke-linecap="round"/>
      <path d="M28 54 V46 M22 44 H42" stroke="${c}" stroke-width="2.8" stroke-linecap="round"/>
      <path d="M36 44 C46 42, 48 28, 38 22" fill="none" stroke="${c}" stroke-width="3.2" stroke-linecap="round"/>
      <rect x="25" y="10" width="9" height="22" rx="2" transform="rotate(-22 29 21)" fill="${s}" stroke="${c}" stroke-width="2.2"/>
    `,
  },
  {
    id: 'pipette',
    label: '移液枪',
    category: 'lab',
    defaultColor: '#0072B2',
    defaultSecondary: '#56B4E9',
    viewBox: '0 0 64 64',
    buildInner: (c, s) => `
      <path d="M44 10 L54 20 L30 44 L20 34 Z" fill="${s}" fill-opacity="0.35" stroke="${c}" stroke-width="2.4" stroke-linejoin="round"/>
      <path d="M22 36 L12 52 L28 42" fill="${c}"/>
      <path d="M47 13 L51 9 L55 13 L51 17" fill="none" stroke="${c}" stroke-width="2.4"/>
      <circle cx="10" cy="56" r="2.2" fill="${s}"/>
    `,
  },
  {
    id: 'flask',
    label: '反应锥形瓶',
    category: 'lab',
    defaultColor: '#009E73',
    defaultSecondary: '#91D1C2',
    viewBox: '0 0 64 64',
    buildInner: (c, s) => `
      <path d="M25 10 H39 M27 10 V24 L14 48 C12 51, 14 54, 18 54 H46 C50 54, 52 51, 50 48 L37 24 V10" fill="none" stroke="${c}" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M18 42 H46 L49 48 C50 50, 49 52, 46 52 H18 C15 52, 14 50, 15 48 Z" fill="${s}" fill-opacity="0.65"/>
      <circle cx="28" cy="46" r="2" fill="${c}"/>
      <circle cx="37" cy="48" r="1.6" fill="${c}"/>
    `,
  },
  {
    id: 'sequencer',
    label: '高通量测序仪',
    category: 'lab',
    defaultColor: '#3C5488',
    defaultSecondary: '#4DBBD5',
    viewBox: '0 0 64 64',
    buildInner: (c, s) => `
      <rect x="10" y="14" width="44" height="36" rx="5" fill="${s}" fill-opacity="0.18" stroke="${c}" stroke-width="2.6"/>
      <rect x="16" y="20" width="20" height="14" rx="2" fill="${c}" fill-opacity="0.15" stroke="${c}" stroke-width="1.8"/>
      <polyline points="18,30 22,24 26,28 30,22 34,27" fill="none" stroke="#E64B35" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
      <circle cx="44" cy="24" r="3" fill="#00A087"/>
      <rect x="16" y="40" width="32" height="4" rx="2" fill="${c}" fill-opacity="0.6"/>
    `,
  },
  {
    id: 'mouse',
    label: '实验小鼠',
    category: 'organism',
    defaultColor: '#64748B',
    defaultSecondary: '#F39B7F',
    viewBox: '0 0 64 64',
    buildInner: (c, s) => `
      <ellipse cx="32" cy="36" rx="16" ry="11" fill="${c}" fill-opacity="0.22" stroke="${c}" stroke-width="2.4"/>
      <circle cx="46" cy="32" r="7" fill="${c}" fill-opacity="0.22" stroke="${c}" stroke-width="2.4"/>
      <circle cx="43" cy="24" r="4" fill="${s}" fill-opacity="0.7" stroke="${c}" stroke-width="1.8"/>
      <circle cx="49" cy="31" r="1.4" fill="${c}"/>
      <path d="M16 37 C8 38, 8 48, 16 50" fill="none" stroke="${c}" stroke-width="2.2" stroke-linecap="round"/>
    `,
  },
  {
    id: 'wheat',
    label: '小麦 / 作物株系',
    category: 'organism',
    defaultColor: '#D97706',
    defaultSecondary: '#16A34A',
    viewBox: '0 0 64 64',
    buildInner: (c, s) => `
      <line x1="32" y1="56" x2="32" y2="12" stroke="${s}" stroke-width="2.8" stroke-linecap="round"/>
      <ellipse cx="25" cy="20" rx="5.5" ry="3" transform="rotate(35 25 20)" fill="${c}"/>
      <ellipse cx="39" cy="20" rx="5.5" ry="3" transform="rotate(-35 39 20)" fill="${c}"/>
      <ellipse cx="24" cy="29" rx="6" ry="3.2" transform="rotate(35 24 29)" fill="${c}"/>
      <ellipse cx="40" cy="29" rx="6" ry="3.2" transform="rotate(-35 40 29)" fill="${c}"/>
      <ellipse cx="25" cy="38" rx="5.5" ry="3" transform="rotate(35 25 38)" fill="${c}"/>
      <ellipse cx="39" cy="38" rx="5.5" ry="3" transform="rotate(-35 39 38)" fill="${c}"/>
      <path d="M32 48 Q20 46, 14 54" fill="none" stroke="${s}" stroke-width="2.4" stroke-linecap="round"/>
      <path d="M32 48 Q44 46, 50 54" fill="none" stroke="${s}" stroke-width="2.4" stroke-linecap="round"/>
    `,
  },
  {
    id: 'chart',
    label: '统计图谱模块',
    category: 'lab',
    defaultColor: '#3C5488',
    defaultSecondary: '#E64B35',
    viewBox: '0 0 64 64',
    buildInner: (c, s) => `
      <polyline points="12,12 12,52 54,52" fill="none" stroke="${c}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
      <rect x="18" y="34" width="7" height="15" rx="1.5" fill="${c}" fill-opacity="0.75"/>
      <rect x="29" y="24" width="7" height="25" rx="1.5" fill="#00A087"/>
      <rect x="40" y="18" width="7" height="31" rx="1.5" fill="${s}"/>
    `,
  },
];

export function getBioIcon(iconId: string): BioIconDef {
  return BIO_ICONS.find(i => i.id === iconId) || BIO_ICONS[0];
}

export function renderBioIconSvgMarkup(
  iconId: string,
  color?: string,
  secondaryColor?: string,
): string {
  const def = getBioIcon(iconId);
  const c = color || def.defaultColor;
  const s = secondaryColor || def.defaultSecondary;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${def.viewBox}" width="100%" height="100%">${def.buildInner(c, s)}</svg>`;
}
