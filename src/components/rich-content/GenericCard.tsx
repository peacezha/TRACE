import { useWorkflowText } from '../../i18n';
import { FileText, Download, ExternalLink } from 'lucide-react';
import type { CardProps } from './RendererRegistry';
import { getFileCategory } from './FileTypeDetector';

const CATEGORY_ICONS: Record<string, string> = {
  image: 'text-emerald-600',
  table: 'text-blue-600',
  code: 'text-amber-600',
  sequence: 'text-emerald-600',
  variant: 'text-purple-600',
  pdf: 'text-red-600',
  log: 'text-zinc-500',
};

export default function GenericCard({ content, onExpand }: CardProps) {
  const t = useWorkflowText();
  const category = getFileCategory(content.filePath);
  const iconColor = CATEGORY_ICONS[category] || 'text-zinc-500';

  return (
    <div className="rich-card p-3 rounded-lg flex items-center gap-3">
      <div className={`p-2 bg-scholar-800 rounded-lg shrink-0 ${iconColor}`}>
        <FileText className="w-5 h-5" />
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-xs font-medium text-scholar-100 truncate">{content.fileName}</p>
        <p className="text-[10px] text-scholar-400">
          {(content.metadata.size / 1024).toFixed(0)}KB · {content.metadata.mime || category}
        </p>
      </div>
      <div className="flex items-center gap-1 shrink-0">
        {onExpand && (
          <button
            type="button"
            onClick={onExpand}
            className="p-1.5 text-scholar-400 hover:text-scholar-100 hover:bg-scholar-800 rounded"
            aria-label={t('在面板中打开')}
          >
            <ExternalLink className="w-3.5 h-3.5" />
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            const a = document.createElement('a');
            a.href = `/api/files/download?path=${encodeURIComponent(content.filePath)}`;
            a.download = content.fileName;
            a.click();
          }}
          className="p-1.5 text-scholar-400 hover:text-accent hover:bg-scholar-800 rounded"
          aria-label={t('下载文件')}
        >
          <Download className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
