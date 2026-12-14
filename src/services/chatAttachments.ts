/**
 * 对话附件：只记录路径引用，不在内存/IndexedDB 里保存文件内容。
 * - 本地模式：文件由桌面端 IPC 复制进工作区 attachments/ 子目录，引用为工作区相对路径
 * - 集群模式：文件经传输队列上传到 ~/trace_lab_uploads/，引用为 ~ 开头的远程路径
 */

export interface InlineImageAttachment {
  type: 'image';
  data: string;
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';
  name?: string;
}

export interface ChatAttachment {
  id: string;
  /** 展示用文件名（本地复制后可能与原文件不同——重名自动加序号） */
  name: string;
  /** 随消息发给 AI 的路径引用 */
  refPath: string;
  /** DSH 0.3.0 内联视觉图片块（≤6MB PNG/JPEG/WebP/GIF 时可选附带，仅当次请求内存传递） */
  inlineImage?: InlineImageAttachment;
}

const INLINE_IMAGE_MIMES = new Map<string, InlineImageAttachment['mimeType']>([
  ['image/png', 'image/png'],
  ['image/jpeg', 'image/jpeg'],
  ['image/jpg', 'image/jpeg'],
  ['image/webp', 'image/webp'],
  ['image/gif', 'image/gif'],
]);
const INLINE_IMAGE_EXT_MIMES = new Map<string, InlineImageAttachment['mimeType']>([
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.gif', 'image/gif'],
]);
const MAX_INLINE_IMAGE_BYTES = 6 * 1024 * 1024;

/** 将不超过 6MB 的图片附件编码为 DSH 0.3.0 SdkEncodedImageBlock；非图片或超大文件返回 undefined。 */
export async function readInlineImageAttachment(file: File): Promise<InlineImageAttachment | undefined> {
  if (!file || file.size <= 0 || file.size > MAX_INLINE_IMAGE_BYTES) return undefined;
  const ext = (file.name || '').toLowerCase().match(/\.[a-z0-9]+$/)?.[0] || '';
  const mimeType = INLINE_IMAGE_MIMES.get((file.type || '').toLowerCase()) || INLINE_IMAGE_EXT_MIMES.get(ext);
  if (!mimeType) return undefined;
  try {
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return {
      type: 'image',
      data: btoa(binary),
      mimeType,
      ...(file.name ? { name: file.name } : {}),
    };
  } catch {
    return undefined;
  }
}

/** 集群模式下对话附件的固定上传目录（SFTP 相对路径，解析到用户家目录） */
export const CLUSTER_ATTACHMENT_DIR = 'trace_lab_uploads';

/** 本地路径拼接：工作区可能是 Windows（E:\work）或 POSIX（/home/u）风格 */
export function joinLocalPath(dir: string, name: string): string {
  const trimmed = dir.replace(/[\\/]+$/, '');
  const separator = /[\\]/.test(dir) || /^[A-Za-z]:/.test(dir) ? '\\' : '/';
  return `${trimmed}${separator}${name}`;
}

/** 取路径的最后一段作为文件名（兼容两种分隔符） */
export function baseName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() || path;
}

/**
 * 发送时把附件路径追加进消息文本：
 * "看看这个数据\n\n附件：\n- attachments/data.csv"
 */
export function appendAttachmentRefs(
  text: string,
  attachments: ChatAttachment[],
  isEnglish: boolean,
): string {
  if (attachments.length === 0) return text;
  const header = isEnglish ? 'Attachments' : '附件';
  const lines = attachments.map(item => `- ${item.refPath}`).join('\n');
  return text ? `${text}\n\n${header}:\n${lines}` : `${header}:\n${lines}`;
}
