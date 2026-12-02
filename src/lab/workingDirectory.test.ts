import { describe, expect, it } from 'vitest';
import { formatWorkflowExecutionContext } from '../../shared/workflowExecution';
import {
  extractWorkingDirectoryInfo,
  resolveLocalPathCandidates,
  resolveRemotePathCandidates,
} from './workingDirectory';

describe('workingDirectory path extraction & relative-path resolution', () => {
  it('extracts remote working directory from thoughtSteps cd/pwd and expands ~/', () => {
    const info = extractWorkingDirectoryInfo(
      [
        {
          role: 'assistant',
          content: '分析已完成，主要结果见 results/deseq2_summary.tsv 和 plots/volcano.png。',
          thoughtSteps: [
            {
              step: 1,
              content: 'cd ~/projects/wheat_rnaseq/run03 && Rscript run_deseq2.R --outdir /public1/home/alice/projects/wheat_rnaseq/run03/results',
            },
          ],
        },
      ],
      {
        isRemote: true,
        endpointHome: '/public1/home/alice',
      },
    );

    expect(info.primaryDir).toBe('/public1/home/alice/projects/wheat_rnaseq/run03');
    expect(info.candidateDirs).toContain('/public1/home/alice/projects/wheat_rnaseq/run03/results');
    expect(info.candidateDirs).toContain('/public1/home/alice');
  });

  it('prefers explicit formal workflow runDir when present in conversation messages', () => {
    const marker = formatWorkflowExecutionContext({
      workflowId: 'rnaseq-de',
      runId: 'run-2026-01',
      runDir: '/lustre/user/formal_pipeline_2026',
    });
    const info = extractWorkingDirectoryInfo(
      [
        {
          role: 'user',
          content: `${marker}\n启动差异表达流程`,
        },
        {
          role: 'assistant',
          content: '参考日志在 /lustre/user/other/dir/log.txt',
        },
      ],
      {
        isRemote: true,
        endpointHome: '/lustre/user',
      },
    );

    expect(info.primaryDir).toBe('/lustre/user/formal_pipeline_2026');
    expect(info.candidateDirs).toContain('/lustre/user/formal_pipeline_2026/results');
  });

  it('resolves relative, tilde, and overlapping-tail remote paths cleanly', () => {
    const candidates = resolveRemotePathCandidates(
      'results/counts.tsv',
      ['/public1/home/alice/rnaseq/results', '/public1/home/alice/rnaseq'],
      '/public1/home/alice',
    );

    // Deduplicates overlapping tail directory (results/results) first
    expect(candidates[0]).toBe('/public1/home/alice/rnaseq/results/counts.tsv');
    expect(candidates).toContain('/public1/home/alice/rnaseq/results/results/counts.tsv');

    const tildeResolved = resolveRemotePathCandidates(
      '~/data/sample.fastq.gz',
      ['/public1/home/alice/rnaseq'],
      '/public1/home/alice',
    );
    expect(tildeResolved[0]).toBe('/public1/home/alice/data/sample.fastq.gz');
  });

  it('extracts and resolves local Windows working directory paths', () => {
    const info = extractWorkingDirectoryInfo(
      [
        {
          role: 'assistant',
          content: '已在 E:\\bio_projects\\exp04\\outputs\\summary.csv 生成汇总表。',
        },
      ],
      {
        isRemote: false,
        localWorkspaces: ['E:\\bio_projects\\default'],
      },
    );

    expect(info.primaryDir).toBe('E:\\bio_projects\\exp04\\outputs');
    const resolved = resolveLocalPathCandidates('./charts/heatmap.png', [
      ...info.candidateDirs,
      'E:\\bio_projects\\default',
    ]);
    expect(resolved[0]).toBe('E:\\bio_projects\\exp04\\outputs\\charts\\heatmap.png');
    expect(resolved).toContain('E:\\bio_projects\\default\\charts\\heatmap.png');
  });
});
