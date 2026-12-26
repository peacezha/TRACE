import { describe, expect, it } from 'vitest';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseSkillRequest, refreshSkillIndex, scoreSkill, searchSkillIndex } from './skillIndex';
import type { SkillIndex, SkillMetadata } from './types';

function makeSkill(overrides: Partial<SkillMetadata>): SkillMetadata {
  return {
    filename: 'fastqc',
    name: 'fastqc',
    description: '',
    tags: [],
    category: 'bio',
    content: '',
    excerpt: '',
    size: 0,
    isSystem: false,
    source: 'system',
    ...overrides,
  } as SkillMetadata;
}

const index: SkillIndex = {
  generatedAt: '2026-01-01',
  skills: [
    makeSkill({
      filename: 'bio/fastqc',
      name: 'FASTQ 质控',
      description: '对 FASTQ 测序数据做质量控制分析',
      tags: ['qc', 'fastq'],
      excerpt: '使用 fastqc 对原始测序 reads 进行质控',
    }),
    makeSkill({
      filename: 'hpc/bsub',
      name: 'LSF 作业提交',
      description: '用 bsub 提交集群作业',
      tags: ['lsf', 'bsub'],
      excerpt: 'bsub -q normal -n 8 提交并行作业',
    }),
  ],
};

describe('skillIndex 中文检索', () => {
  it('中文查询能命中中文技能（bigram 分词）', () => {
    const results = searchSkillIndex(index, '帮我做转录组测序质控', 5);
    expect(results.length).toBeGreaterThan(0);
    expect(results[0].filename).toBe('bio/fastqc');
  });

  it('纯中文两二字词也有得分', () => {
    expect(scoreSkill(index.skills[0], '质控')).toBeGreaterThan(0);
  });

  it('英文查询行为保持不变', () => {
    const results = searchSkillIndex(index, 'bsub submit job', 5);
    expect(results.length).toBeGreaterThan(0);
    expect(results[0].filename).toBe('hpc/bsub');
  });

  it('中英混合查询可命中', () => {
    const results = searchSkillIndex(index, '用 fastqc 做质控', 5);
    expect(results.map(r => r.filename)).toContain('bio/fastqc');
  });
});

describe('donauSkillDir 技能包接入', () => {
  it('加载 donau_skills 包进索引：source=donau，按系统技能处理', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'trace_lab-donau-skills-'));
    const skillsDir = path.join(root, 'skills');
    const donauDir = path.join(root, 'donau_skills');
    await fs.mkdir(path.join(donauDir, 'references'), { recursive: true });
    await fs.mkdir(skillsDir, { recursive: true });
    await fs.writeFile(
      path.join(donauDir, 'SKILL.md'),
      '---\nname: hpc-donau\ndescription: 多瑙调度系统使用指南\n---\n\n# Donau\n\ndsub -s job.dsub\n',
    );
    await fs.writeFile(
      path.join(donauDir, 'references', 'djob.md'),
      '# djob\n\n状态：WAITING RUNNING SUCCEEDED FAILED\n',
    );
    const idx = refreshSkillIndex({ skillsDir, donauSkillDir: donauDir, indexPath: path.join(root, '.skill-index.json') });
    const main = idx.skills.find(s => s.filename === 'donau-hpc');
    expect(main).toMatchObject({ source: 'donau', isSystem: true, category: 'system', name: 'hpc-donau' });
    const ref = idx.skills.find(s => s.filename === 'djob');
    expect(ref).toMatchObject({ source: 'donau', isSystem: true, category: 'system' });
    // 不提供 donauSkillDir 时索引不含 donau 技能
    const without = refreshSkillIndex({ skillsDir, indexPath: path.join(root, '.skill-index.json') });
    expect(without.skills.some(s => s.source === 'donau')).toBe(false);
  });
});

it('keeps same-stem scripts independently addressable in the index', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'trace-lab-skill-id-'));
  try {
    const pkg = path.join(root, 'examples');
    await fs.mkdir(pkg);
    await fs.writeFile(path.join(pkg, 'summary.py'), 'python body');
    await fs.writeFile(path.join(pkg, 'summary.R'), 'R body');
    const index = refreshSkillIndex({ skillsDir: root });
    expect(new Set(index.skills.map(s => s.filename)).size).toBe(2);
    expect(index.skills.map(s => s.content).sort()).toEqual(['R body', 'python body']);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

describe('skillIndex 双语生信扩展与主技能加权', () => {
  it('中文 Bulk RNA-seq 差异表达查询优先命中 rnaseq-to-de 主技能，而不是 small-rna-seq 或辅助脚本', () => {
    const bioIdx: SkillIndex = {
      generatedAt: '2026-01-01',
      skills: [
        makeSkill({
          filename: 'bioSkills/small-rna-seq/mirdeep2-analysis',
          name: 'mirdeep2-analysis',
          description: 'small RNA-seq miRNA discovery and differential expression',
          sourcePath: '/skills/bioSkills/small-rna-seq/mirdeep2-analysis/SKILL.md',
        }),
        makeSkill({
          filename: 'bioSkills/workflows/rnaseq-to-de',
          name: 'rnaseq-to-de',
          description: 'End-to-end bulk RNA-seq to differential expression workflow using STAR, featureCounts, and DESeq2',
          sourcePath: '/skills/bioSkills/workflows/rnaseq-to-de/SKILL.md',
        }),
        makeSkill({
          filename: 'bioSkills/workflows/rnaseq-to-de/examples/run_deseq2',
          name: 'run_deseq2',
          description: 'DESeq2 helper script for RNA-seq differential expression',
          sourcePath: '/skills/bioSkills/workflows/rnaseq-to-de/examples/run_deseq2.R',
        }),
      ],
    };
    const results = searchSkillIndex(bioIdx, '帮我做RNA-seq差异表达分析', 5);
    expect(results[0]?.filename).toBe('bioSkills/workflows/rnaseq-to-de');
    expect(results[0]!.score!).toBeGreaterThan(results.find(r => r.filename.includes('mirdeep2'))?.score ?? 0);
    expect(results[0]!.score!).toBeGreaterThan(results.find(r => r.filename.includes('run_deseq2'))?.score ?? 0);
  });
});

it('ranks direct names and localized chart tags above adjacent expanded search terms', () => {
  const catalog: SkillIndex = {
    generatedAt: '2026-12-12',
    skills: [
      makeSkill({ filename: 'data-visualization/matplotlib-basics', name: 'matplotlib overview', description: 'matplotlib seaborn scientific-visualization' }),
      makeSkill({ filename: 'scientific-agent-skills/matplotlib', name: 'matplotlib' }),
      makeSkill({ filename: 'scientific-agent-skills/seaborn', name: 'seaborn', tags: ['热图'], description: 'matplotlib seaborn 热图' }),
    ],
  };
  expect(searchSkillIndex(catalog, 'matplotlib', 1)[0].name).toBe('matplotlib');
  expect(searchSkillIndex(catalog, '热图', 1)[0].name).toBe('seaborn');
  expect(searchSkillIndex(catalog, 'system:scientific-agent-skills/seaborn', 1)[0].name).toBe('seaborn');
});

it('accepts English skill references and preserves quoted prose and unmatched delimiters', () => {
  expect(parseSkillRequest([
    'Use skill “user:example”',
    '参考技能「user:example」',
    'Use skill “system:目录/plot”',
    'Explain Use skill “user:sample” here.',
    'Use skill “user:mismatch」',
  ].join('\r\n'))).toEqual({
    text: 'Explain Use skill “user:sample” here.\r\nUse skill “user:mismatch」',
    references: [
      { source: 'user', filename: 'example' },
      { source: 'system', filename: '目录/plot' },
    ],
  });
});

it('shares the library reference parser between readers and ignores inline quotations', () => {
  const query = [
    '参考技能「user:test」',
    '参考技能「user:test」',
    '参考技能「system:test」',
    '参考技能「cluster:misc/tool」',
    '参考技能「system:fourth」',
    '解释参考技能「system:example」这段话',
  ].join('\r\n');
  expect(parseSkillRequest(query)).toEqual({
    text: '解释参考技能「system:example」这段话',
    references: [
      { source: 'user', filename: 'test' },
      { source: 'system', filename: 'test' },
      { source: 'cluster', filename: 'misc/tool' },
    ],
  });
});

describe('HPC 任务管理内置技能索引', () => {
  it('indexes hpc/job-troubleshooting and hpc/disk-cleanup under category hpc', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'trace-lab-hpc-skills-'));
    try {
      const idx = refreshSkillIndex({
        skillsDir: path.join(process.cwd(), 'skills'),
        indexPath: path.join(tmp, '.skill-index.json'),
      });
      const jobSkill = idx.skills.find(s => s.name === 'hpc-job-troubleshooting');
      const diskSkill = idx.skills.find(s => s.name === 'hpc-disk-cleanup');
      expect(jobSkill).toBeDefined();
      expect(jobSkill?.category).toBe('hpc');
      expect(diskSkill).toBeDefined();
      expect(diskSkill?.category).toBe('hpc');

      expect(searchSkillIndex(idx, '集群作业排查 LSF bjobs Slurm', 5).map(s => s.name)).toContain('hpc-job-troubleshooting');
      expect(searchSkillIndex(idx, '磁盘空间排查 清理 quota du', 5).map(s => s.name)).toContain('hpc-disk-cleanup');
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });
});
