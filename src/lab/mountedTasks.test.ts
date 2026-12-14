import { describe, expect, it } from 'vitest';
import { pushRecentTaskId, selectMountedTaskIds } from './mountedTasks';

describe('mountedTasks keep-alive pool', () => {
  it('always keeps the active task and every running task mounted in stable task order', () => {
    const orderedTaskIds = ['t1', 't2', 't3', 't4', 't5', 't6', 't7', 't8'];
    const mounted = selectMountedTaskIds({
      activeTaskId: 't7',
      runningTaskIds: new Set(['t1', 't3', 't5']),
      recentTaskIds: ['t7', 't6', 't4', 't2', 't8'],
      orderedTaskIds,
      maxIdle: 2,
    });
    // Keeps active (t7) + all running (t1, t3, t5) + 2 most recent idle (t6, t4), in stable order
    expect(mounted).toEqual(['t1', 't3', 't4', 't5', 't6', 't7']);
  });

  it('never drops running tasks even when switching across many tasks', () => {
    const orderedTaskIds = ['t1', 't2', 't3', 't4', 't5', 't6'];
    const mounted = selectMountedTaskIds({
      activeTaskId: 't6',
      runningTaskIds: new Set(['t1', 't2', 't3', 't4', 't5']),
      recentTaskIds: ['t6'],
      orderedTaskIds,
      maxIdle: 0,
    });
    expect(mounted).toEqual(['t1', 't2', 't3', 't4', 't5', 't6']);
  });

  it('drops deleted tasks cleanly', () => {
    const mounted = selectMountedTaskIds({
      activeTaskId: 't2',
      runningTaskIds: new Set(['deleted-1', 't1']),
      recentTaskIds: ['t2', 'deleted-2', 't3'],
      orderedTaskIds: ['t1', 't2', 't3'],
      maxIdle: 4,
    });
    expect(mounted).toEqual(['t1', 't2', 't3']);
  });

  it('pushRecentTaskId deduplicates and caps MRU history', () => {
    expect(pushRecentTaskId(['t2', 't1', 't3'], 't1', 3)).toEqual(['t1', 't2', 't3']);
    expect(pushRecentTaskId(['t1', 't2', 't3'], 't4', 3)).toEqual(['t4', 't1', 't2']);
  });
});
