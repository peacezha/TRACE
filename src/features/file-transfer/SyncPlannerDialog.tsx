import { useMemo, useState } from 'react';
import { GitCompareArrows, X } from 'lucide-react';
import type { FileEntry } from '@/shared/fileTransfer';
import { buildMissingFilePlan } from './syncPlanUtils';

interface SyncPlannerDialogProps {
  open: boolean;
  onClose: () => void;
  onApply: (paths: string[], reverse: boolean) => Promise<void>;
  leftEntries: FileEntry[];
  rightEntries: FileEntry[];
  leftLabel: string;
  rightLabel: string;
  leftIsLocal: boolean;
  rightIsLocal: boolean;
}

export default function SyncPlannerDialog({
  open, onClose, onApply, leftEntries, rightEntries, leftLabel, rightLabel, leftIsLocal, rightIsLocal,
}: SyncPlannerDialogProps) {
  const [reverse, setReverse] = useState(false);
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState('');
  const plan = useMemo(() => buildMissingFilePlan(
    reverse ? rightEntries : leftEntries,
    reverse ? leftEntries : rightEntries,
    reverse ? leftIsLocal : rightIsLocal,
  ), [leftEntries, rightEntries, reverse, leftIsLocal, rightIsLocal]);
  const selected = plan.files.filter(file => !excluded.has(file.path));

  const apply = async () => {
    if (applying || selected.length === 0) return;
    setApplying(true);
    setError('');
    try {
      await onApply(selected.map(file => file.path), reverse);
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '添加到队列失败');
    } finally {
      setApplying(false);
    }
  };
  const close = () => { if (!applying) onClose(); };

  if (!open) return null;
  return (
    <div className="file-transfer-dialog-overlay" onClick={close}>
      <div className="file-transfer-dialog file-transfer-sync" role="dialog" aria-modal="true"
        aria-label="比较目录" data-testid="sync-planner" onClick={event => event.stopPropagation()}
        onKeyDown={event => {
          if (event.key === 'Escape') {
            event.stopPropagation();
            close();
          }
        }}>
        <div className="dialog-title flex items-center gap-2">
          <GitCompareArrows size={16} /><span className="flex-1">比较目录</span>
          <button type="button" className="queue-action-btn" aria-label="关闭比较目录" disabled={applying} onClick={close}><X size={14} /></button>
        </div>
        <div className="dialog-body file-transfer-sync-body">
          <label>复制方向
            <select autoFocus value={reverse ? 'left' : 'right'} disabled={applying}
              onChange={event => { setReverse(event.target.value === 'left'); setExcluded(new Set()); }}>
              <option value="right">左侧 → 右侧</option>
              <option value="left">右侧 → 左侧</option>
            </select>
          </label>
          <dl>
            <dt>来源</dt><dd data-user-content="true">{reverse ? rightLabel : leftLabel}</dd>
            <dt>目标</dt><dd data-user-content="true">{reverse ? leftLabel : rightLabel}</dd>
          </dl>
          <p>补传目标中缺少的普通文件。目标已有文件会保留，子目录和链接跳过。</p>
          <div className="sync-counts" data-testid="sync-summary">
            <span>可补传 {plan.files.length}</span><span>目标已有 {plan.existing}</span><span>跳过 {plan.skipped}</span>
          </div>
          {plan.files.length > 0 && <>
            <label className="sync-file-check">
              <input type="checkbox" checked={selected.length === plan.files.length} disabled={applying}
                onChange={event => setExcluded(event.target.checked ? new Set() : new Set(plan.files.map(file => file.path)))} />全选
            </label>
            <div className="sync-file-list" data-testid="sync-action-list">
              {plan.files.map(file => <label data-user-content="true" key={file.path} className="sync-file-check" title={file.path}>
                <input type="checkbox" checked={!excluded.has(file.path)} disabled={applying} onChange={event => {
                  const checked = event.target.checked;
                  setExcluded(previous => {
                    const next = new Set(previous);
                    if (checked) next.delete(file.path);
                    else next.add(file.path);
                    return next;
                  });
                }} /><span>{file.name}</span>
              </label>)}
            </div>
          </>}
          {plan.files.length === 0 && <p>当前没有需要补传的文件。</p>}
          {error && <p role="alert">{error}</p>}
        </div>
        <div className="file-transfer-dialog-actions">
          <button type="button" className="file-transfer-btn-cancel" disabled={applying} onClick={close}>关闭</button>
          <button type="button" className="file-transfer-btn-primary" disabled={applying || selected.length === 0}
            onClick={() => void apply()} data-testid="sync-apply-btn">
            {applying ? '正在加入队列…' : `加入队列（${selected.length}）`}
          </button>
        </div>
      </div>
    </div>
  );
}
