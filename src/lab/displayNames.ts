// Keep persisted names stable across language changes. Only the built-in
// placeholders and the generated branch suffix have localized equivalents.
export function taskDisplayName(title: string | undefined, english: boolean): string {
  if (!english || !title) return title ?? '';
  const base = title.replace(/(?: · 分支)+$/, '');
  const name = base === '新的研究任务' ? 'New Research Task'
    : base === '未命名任务' ? 'Untitled Task'
    : base === '集群对话' ? 'Cluster chat' : base;
  return name + title.slice(base.length).replaceAll(' · 分支', ' · Branch');
}

export function projectDisplayName(project: { id: string; name: string } | undefined, english: boolean): string {
  if (english && project?.id === 'quick' && project.name === '默认项目') return 'Default Project';
  return project?.name ?? '';
}
