/**
 * Pure keep-alive pool selector for Lab task chat instances.
 *
 * Switching between tasks must NEVER unmount a running task's AIChat component
 * (otherwise its live SSE stream, streaming thought steps, tool progress, and
 * pending approval/question cards are torn down). Keeping the active task,
 * EVERY currently running task, and a small MRU window of recent idle tasks
 * mounted (with `isOpen={false}` when hidden so React renders `null` and incurs
 * zero DOM layout cost) preserves seamless multi-task execution.
 */
export interface MountedTasksInput {
  activeTaskId: string;
  runningTaskIds: ReadonlySet<string>;
  recentTaskIds: readonly string[];
  orderedTaskIds: readonly string[];
  maxIdle?: number;
}

export function selectMountedTaskIds(input: MountedTasksInput): string[] {
  const maxIdle = Math.max(0, input.maxIdle ?? 4);
  const existing = new Set(input.orderedTaskIds);
  const selected = new Set<string>();

  if (input.activeTaskId && existing.has(input.activeTaskId)) {
    selected.add(input.activeTaskId);
  }
  for (const id of input.runningTaskIds) {
    if (existing.has(id)) selected.add(id);
  }

  let idleAdded = 0;
  for (const id of input.recentTaskIds) {
    if (idleAdded >= maxIdle) break;
    if (!existing.has(id) || selected.has(id)) continue;
    selected.add(id);
    idleAdded += 1;
  }

  // Return in stable task-list order so React never reorders/remounts siblings
  // when MRU recency changes.
  return input.orderedTaskIds.filter(id => selected.has(id));
}

export function pushRecentTaskId(recent: readonly string[], taskId: string, max = 12): string[] {
  if (!taskId) return [...recent];
  const next = [taskId, ...recent.filter(id => id !== taskId)];
  return next.slice(0, Math.max(1, max));
}
