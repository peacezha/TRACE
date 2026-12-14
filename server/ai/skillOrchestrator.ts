import type { BibleChunk, SkillIndex, SkillKnowledgePack, SkillMetadata, SkillSnippet } from './types';
import { SkillGraphInstance } from './skillGraph';
import { searchBibleChunks, resolveTaskSkills } from './skillIndex';
import { clipByTokens, estimateTokens } from './tokenBudget';

export interface BuildPackInput {
  userQuery: string;
  clusterHints: string[];
  planHints: string[];
  memoryHints: string[];
  tokenBudget: number;
}

export class SkillOrchestrator {
  constructor(
    private index: SkillIndex,
    private graph: SkillGraphInstance,
    private bibleChunks: BibleChunk[],
  ) {}

  buildPack(input: BuildPackInput): SkillKnowledgePack {
    const budget = input.tokenBudget;

    const { candidates: entrySkills, text } = resolveTaskSkills(
      this.index, input.userQuery,
      [...input.planHints, ...input.clusterHints, ...input.memoryHints], 4,
    );

    if (!entrySkills.length || budget <= 0) {
      return {
        core: null,
        dependencies: [],
        related: [],
        // 没有明确技能命中时不要塞入“技能手册的前三章”。普通寒暄和简单问答
        // 因此保持轻量；真正的领域查询会由文件名/名称/标签达到上面的阈值。
        bible: [],
        totalTokens: 0,
      };
    }

    const coreSkill = entrySkills[0];
    const coreKey = this.graph.keyOf(coreSkill);
    const expanded = this.graph.expandFromSkill(coreKey, {
      maxHops: 2,
      minWeight: 5,
      maxSkills: 8,
    });

    const coreEdges = this.graph.getEdges(coreKey);
    const dependsOnTargets = new Set(
      coreEdges.filter(e => e.relation === 'depends_on').map(e => e.to)
    );
    const relatedTargets = new Set(
      coreEdges.filter(e => e.relation !== 'depends_on').map(e => e.to)
    );

    const dependencies: SkillMetadata[] = [];
    const related: SkillMetadata[] = [];

    for (const skill of expanded) {
      const key = this.graph.keyOf(skill);
      if (key === coreKey) continue;
      if (dependsOnTargets.has(key)) {
        dependencies.push(skill);
      } else if (relatedTargets.has(key)) {
        related.push(skill);
      }
    }

    const coreBudget = Math.floor(budget * 0.35);
    const depBudget = Math.floor(budget * 0.25);
    const relBudget = Math.floor(budget * 0.15);
    const bibleBudget = Math.floor(budget * 0.25);

    const core = this.toSnippet(coreSkill, coreBudget);
    const depSnippets = this.toSnippets(dependencies, depBudget);
    const relSnippets = this.toSnippets(related, relBudget);
    const bible = text ? this.searchBible(text, bibleBudget) : [];

    const totalTokens = (core?.tokenCount ?? 0) +
      depSnippets.reduce((s, sn) => s + sn.tokenCount, 0) +
      relSnippets.reduce((s, sn) => s + sn.tokenCount, 0) +
      bible.reduce((s, b) => s + b.tokenCount, 0);

    return { core, dependencies: depSnippets, related: relSnippets, bible, totalTokens };
  }

  private toSnippet(skill: SkillMetadata, maxTokens: number): SkillSnippet | null {
    const content = this.trimToTokens(skill.content, maxTokens);
    if (!content) return null;
    return {
      skillFile: skill.filename,
      source: skill.source,
      content,
      tokenCount: estimateTokens(content),
      relevanceScore: skill.score ?? 0,
    };
  }

  private toSnippets(skills: SkillMetadata[], maxTokens: number): SkillSnippet[] {
    const perSkill = Math.floor(maxTokens / Math.max(1, skills.length));
    return skills.map(s => this.toSnippet(s, perSkill)).filter(Boolean) as SkillSnippet[];
  }

  private searchBible(query: string, maxTokens: number): BibleChunk[] {
    const results = searchBibleChunks(this.bibleChunks, query, 3);
    let used = 0;
    const out: BibleChunk[] = [];
    for (const chunk of results) {
      if (used + chunk.tokenCount > maxTokens) continue;
      out.push(chunk);
      used += chunk.tokenCount;
    }
    return out;
  }

  trimToTokens(text: string, maxTokens: number): string {
    if (!text) return '';
    const body = text.replace(/^---[\s\S]*?---\s*/, '').trim();
    return clipByTokens(body, maxTokens, '\n...[truncated for token budget]');
  }
}
