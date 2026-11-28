// 流程匹配：与 skillIndex 一致的双语生信同义词 + bigram 中文分词评分。
import type { Workflow } from './workflowTypes';
import { isPendingDisposal } from '../../shared/workflowCatalog';
import { expandBioQuery } from '../ai/bioQueryExpander';

export function scoreWorkflow(workflow: Workflow, query: string): number {
  const expanded = expandBioQuery(query);
  if (expanded.primaryTerms.length === 0 && expanded.expandedTerms.length === 0) return 0;

  const id = workflow.id.toLowerCase();
  const name = workflow.name.toLowerCase();
  const keywordsLower = workflow.keywords.map(k => k.toLowerCase());
  const keywordsJoined = keywordsLower.join(' ');
  const desc = workflow.description.toLowerCase();
  const stepText = workflow.steps.map(s => `${s.title} ${s.command}`).join('\n').toLowerCase();

  let score = 0;
  for (const term of expanded.primaryTerms) {
    if (keywordsLower.some(k => k === term)) score += 12;
    else if (keywordsJoined.includes(term)) score += 6;
    if (id.includes(term)) score += 10;
    if (name.includes(term)) score += 8;
    if (desc.includes(term)) score += 3;
    if (stepText.includes(term)) score += 1;
  }

  for (const term of expanded.expandedTerms) {
    if (keywordsLower.some(k => k === term)) score += 10;
    else if (keywordsJoined.includes(term)) score += 5;
    if (id.includes(term)) score += 10;
    if (name.includes(term)) score += 8;
    if (desc.includes(term)) score += 3;
    if (stepText.includes(term)) score += 1;
  }

  for (const slug of expanded.blueprintSlugs) {
    if (id === slug || id.endsWith(slug) || id.includes(slug)) {
      score += 28;
    }
  }

  if (score <= 0) return 0;

  // Bulk RNA-seq queries should not rank microRNA/small-RNA or scRNA pipelines ahead of bulk RNA-seq
  if (!expanded.wantsSmallRna && (id.includes('mirna') || id.includes('smrna'))) {
    score = Math.round(score * 0.25);
  }
  const wantsSingleCell = /单细胞|scrna|single[- ]?cell|10x|seurat|scanpy|multiome/i.test(query);
  if (!wantsSingleCell && (id.includes('scrna') || id.includes('multiome'))) {
    score = Math.round(score * 0.35);
  }
  // Single-cell queries should not rank spatial transcriptomics ahead of scRNA-seq
  if (!expanded.wantsSpatial && id.includes('spatial')) {
    score = Math.round(score * 0.35);
  }

  return score;
}

/** 返回得分最高的前 limit 个流程（score > 0） */
export function matchWorkflows(workflows: Workflow[], query: string, limit = 3): (Workflow & { score: number })[] {
  return workflows
    .filter(w => !isPendingDisposal(w))
    .map(w => ({ ...w, score: scoreWorkflow(w, query) }))
    .filter(w => w.score > 0)
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    .slice(0, limit);
}
