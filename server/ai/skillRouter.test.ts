import { describe, expect, it } from 'vitest';
import { buildSkillAndDataRoutingBlock, classifyQueryDomains } from './skillRouter';
import type { SkillIndex, SkillMetadata } from './types';

function makeSkill(overrides: Partial<SkillMetadata>): SkillMetadata {
  return {
    filename: 'bio/rnaseq',
    name: 'RNA-seq Pipeline',
    description: 'Standard RNA-seq QC, STAR alignment and DESeq2 differential expression',
    tags: ['rnaseq', 'deseq2'],
    category: 'system',
    content: '# RNA-seq',
    excerpt: 'Standard RNA-seq QC and DESeq2',
    size: 120,
    isSystem: true,
    source: 'system',
    sourcePath: '/skills/bio/rnaseq.md',
    ...overrides,
  };
}

describe('skillRouter (reverse-skill MASTER-ROUTING)', () => {
  it('returns empty routing block for casual greetings', () => {
    expect(classifyQueryDomains('你好')).toEqual([]);
    expect(classifyQueryDomains('hello!')).toEqual([]);
    const index: SkillIndex = { generatedAt: new Date().toISOString(), skills: [makeSkill({})] };
    expect(buildSkillAndDataRoutingBlock({ query: '你好', skillIndex: index })).toBe('');
  });

  it('routes wheat genomics queries to askWheat MCP and bio databases', () => {
    const domains = classifyQueryDomains('查一下小麦 Lr34 (TraesCS7D02G080300) 的基因功能和 Watkins 泛基因组分布');
    expect(domains).toContain('wheat_crop');
    expect(domains).toContain('bio_database');

    const block = buildSkillAndDataRoutingBlock({
      query: '查一下小麦 Lr34 的基因功能和 QTL',
      mcpSummary: '## 已配置的 MCP 数据与工具服务\n- **askwheat**',
    });
    expect(block).toContain('askWheat MCP');
    expect(block).toContain('wheat_gene_view');
    expect(block).toContain('search_mcp_tools');
    expect(block).toContain('call_mcp_tool');
    expect(block).toContain('已配置的 MCP');
  });

  it('surfaces candidate installed skills with low threshold so the model calls read_skill', () => {
    const index: SkillIndex = {
      generatedAt: new Date().toISOString(),
      skills: [
        makeSkill({ filename: 'plotting/volcano', name: 'Volcano Plot', description: 'Publication-ready DESeq2 volcano plot in R ggplot2', tags: ['volcano', 'ggplot2'] }),
        makeSkill({ filename: 'bio/rnaseq', name: 'RNA-seq Pipeline', description: 'RNA-seq QC and alignment', tags: ['rnaseq'] }),
      ],
    };
    const block = buildSkillAndDataRoutingBlock({
      query: '帮我画一张 DESeq2 火山图',
      skillIndex: index,
    });
    expect(block).toContain('system:plotting/volcano');
    expect(block).toContain('read_skill');
  });

  it('injects pre-matched saved workflows and trace-master-router reference into the routing handle', () => {
    const masterSkill = makeSkill({
      filename: 'trace-master-router',
      name: 'trace-master-router',
      description: 'TRACE Lab master dispatcher',
    });
    const index: SkillIndex = {
      generatedAt: new Date().toISOString(),
      skills: [
        masterSkill,
        makeSkill({
          filename: 'bioSkills/workflows/rnaseq-to-de',
          name: 'rnaseq-to-de',
          description: 'End-to-end bulk RNA-seq differential expression workflow',
          tags: ['rnaseq', 'deseq2'],
          sourcePath: '/skills/bioSkills/workflows/rnaseq-to-de/SKILL.md',
        }),
      ],
    };
    const block = buildSkillAndDataRoutingBlock({
      query: '帮我做RNA-seq差异表达分析',
      skillIndex: index,
      masterRouterSkill: masterSkill,
      workflows: [
        {
          id: 'encode-rnaseq-bulk',
          name: 'ENCODE Bulk RNA-seq Analysis & QC Pipeline',
          description: 'Standard ENCODE bulk RNA-seq pipeline with STAR and RSEM',
          keywords: ['rnaseq', 'bulk', '转录组', '差异表达'],
          params: [],
          steps: [
            { title: 'FASTQ 质控', command: 'fastp' },
            { title: 'STAR 比对', command: 'STAR' },
            { title: 'DESeq2 差异分析', command: 'Rscript de.R' },
          ],
          source: 'builtin',
          createdAt: 0,
          updatedAt: 0,
        },
      ],
    });
    expect(block).toContain('TRACE 总调度抓手');
    expect(block).toContain('encode-rnaseq-bulk');
    expect(block).toContain('1.FASTQ 质控 → 2.STAR 比对 → 3.DESeq2 差异分析');
    expect(block).toContain('TRACE_WORKFLOW_CONFIGURE');
    expect(block).toContain('system:bioSkills/workflows/rnaseq-to-de');
    expect(block).toContain('system:trace-master-router');
    expect(block).toContain('参考体系');
  });
});
