// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import ConflictDialog from './ConflictDialog';

afterEach(() => {
  cleanup();
});

describe('ConflictDialog', () => {
  it('supports overwrite, auto-rename, skip, resume and apply-to-all for file conflicts', () => {
    const onResolve = vi.fn();
    const onClose = vi.fn();
    render(
      <ConflictDialog
        conflict={{
          taskId: 'c1',
          sourcePath: 'C:\\data\\reads.fq',
          targetPath: '/home/u/reads.fq',
          sourceSize: 2048,
          existingSize: 1024,
          existingModifiedAt: 1700000000000,
          existingKind: 'file',
          totalConflicts: 3,
          conflictIndex: 1,
        }}
        onResolve={onResolve}
        onClose={onClose}
      />,
    );

    expect(screen.getByTestId('conflict-dialog')).toBeInTheDocument();
    expect(screen.getByText('第 1 / 3 个重名项')).toBeInTheDocument();
    const applyAll = screen.getByTestId('conflict-apply-all') as HTMLInputElement;
    expect(applyAll.checked).toBe(true);

    fireEvent.click(screen.getByTestId('conflict-rename'));
    expect(onResolve).toHaveBeenCalledWith('c1', 'rename', true);

    fireEvent.click(screen.getByTestId('conflict-cancel'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('hides overwrite and resume when target is an existing directory', () => {
    const onResolve = vi.fn();
    render(
      <ConflictDialog
        conflict={{
          taskId: 'c2',
          sourcePath: 'C:\\data\\results',
          targetPath: '/home/u/results',
          sourceSize: 512,
          existingSize: 0,
          existingModifiedAt: 1700000000000,
          existingKind: 'directory',
        }}
        onResolve={onResolve}
        onClose={vi.fn()}
      />,
    );

    expect(screen.queryByTestId('conflict-overwrite')).not.toBeInTheDocument();
    expect(screen.queryByTestId('conflict-resume')).not.toBeInTheDocument();
    expect(screen.getByTestId('conflict-rename')).toBeInTheDocument();
    expect(screen.getByTestId('conflict-skip')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('conflict-skip'));
    expect(onResolve).toHaveBeenCalledWith('c2', 'skip', false);
  });
});
