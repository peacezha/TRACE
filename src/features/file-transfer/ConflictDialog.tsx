import { useEffect, useState } from 'react';
import type { ConflictPolicy } from '@/shared/fileTransfer';
import type { ConflictRequest } from './controller';

interface ConflictDialogProps {
  conflict: ConflictRequest | null;
  onResolve: (taskId: string, policy: ConflictPolicy, applyToAll?: boolean) => void;
  onClose: () => void;
}

function formatSize(bytes: number | undefined): string {
  if (bytes === undefined || bytes === null) return '-';
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

function formatDate(ms: number): string {
  if (!ms) return '-';
  const d = new Date(ms);
  const pad = (n: number) => n.toString().padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function ConflictDialog({
  conflict,
  onResolve,
  onClose,
}: ConflictDialogProps) {
  const [applyToAll, setApplyToAll] = useState(true);

  useEffect(() => {
    if (conflict) {
      setApplyToAll((conflict.totalConflicts ?? 1) > 1);
    }
  }, [conflict?.taskId, conflict?.totalConflicts]);

  if (!conflict) return null;

  const isDirectoryCollision = conflict.existingKind === 'directory';
  const totalConflicts = conflict.totalConflicts ?? 1;
  const conflictIndex = conflict.conflictIndex ?? 1;

  return (
    <div className="file-transfer-dialog-overlay" data-testid="conflict-dialog">
      <div
        className="file-transfer-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="文件冲突"
      >
        <div className="flex items-center justify-between gap-2 mb-3">
          <h3 className="dialog-title !mb-0">
            {isDirectoryCollision ? '目标存在同名目录' : '目标已存在同名文件'}
          </h3>
          {totalConflicts > 1 && (
            <span className="rounded-full bg-amber-500/15 border border-amber-500/35 px-2 py-0.5 text-[11px] font-medium text-[var(--color-warn)]">
              {`第 ${conflictIndex} / ${totalConflicts} 个重名项`}
            </span>
          )}
        </div>

        {isDirectoryCollision && (
          <p className="mb-3 rounded-md border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-xs text-[var(--color-warn)]">
            目标路径已存在同名目录，无法直接覆盖。建议选择“自动重命名”或“跳过”。
          </p>
        )}

        <div className="conflict-info">
          <div className="conflict-info-row">
            <span className="conflict-label">源文件:</span>
            <span data-user-content="true" className="conflict-value" title={conflict.sourcePath}>{conflict.sourcePath}</span>
          </div>
          {conflict.sourceSize !== undefined && (
            <div className="conflict-info-row">
              <span className="conflict-label">源文件大小:</span>
              <span className="conflict-value">{formatSize(conflict.sourceSize)}</span>
            </div>
          )}
          <div className="conflict-info-row">
            <span className="conflict-label">目标路径:</span>
            <span data-user-content="true" className="conflict-value" title={conflict.targetPath}>{conflict.targetPath}</span>
          </div>
          <div className="conflict-info-row">
            <span className="conflict-label">已有目标类型:</span>
            <span className="conflict-value">
              {isDirectoryCollision ? '目录' : `文件（${formatSize(conflict.existingSize)}）`}
            </span>
          </div>
          <div className="conflict-info-row">
            <span className="conflict-label">已有修改时间:</span>
            <span className="conflict-value">
              {formatDate(conflict.existingModifiedAt)}
            </span>
          </div>
        </div>

        {totalConflicts > 1 && (
          <label className="mt-3 mb-1 flex items-center gap-2 text-xs text-scholar-300 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={applyToAll}
              onChange={e => setApplyToAll(e.target.checked)}
              data-testid="conflict-apply-all"
            />
            <span>{`将此选择应用到本次剩余的全部 ${totalConflicts - conflictIndex + 1} 个同名项`}</span>
          </label>
        )}

        <div className="file-transfer-dialog-actions mt-4">
          {!isDirectoryCollision && (
            <button
              type="button"
              className="file-transfer-btn-primary"
              onClick={() => onResolve(conflict.taskId, 'overwrite', applyToAll)}
              data-testid="conflict-overwrite"
            >
              覆盖
            </button>
          )}
          <button
            type="button"
            className={isDirectoryCollision ? 'file-transfer-btn-primary' : 'file-transfer-btn-secondary'}
            onClick={() => onResolve(conflict.taskId, 'rename', applyToAll)}
            data-testid="conflict-rename"
          >
            自动重命名
          </button>
          <button
            type="button"
            className="file-transfer-btn-secondary"
            onClick={() => onResolve(conflict.taskId, 'skip', applyToAll)}
            data-testid="conflict-skip"
          >
            跳过
          </button>
          {!isDirectoryCollision && (
            <button
              type="button"
              className="file-transfer-btn-secondary"
              onClick={() => onResolve(conflict.taskId, 'resume', applyToAll)}
              data-testid="conflict-resume"
            >
              断点续传
            </button>
          )}
          <button
            type="button"
            className="file-transfer-btn-cancel"
            onClick={onClose}
            data-testid="conflict-cancel"
          >
            取消本次传输
          </button>
        </div>
      </div>
    </div>
  );
}
