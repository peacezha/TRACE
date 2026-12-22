/** Keep PDF pages in reading order; prioritize tail pages without appending middle pages after References. */
export function selectPaperPages(total: number, limit = 50): number[] {
  if (!Number.isInteger(total) || total < 1 || !Number.isInteger(limit) || limit < 1) return [];
  if (total <= limit) return Array.from({ length: total }, (_, index) => index + 1);
  const tail = Math.min(10, Math.floor(limit / 3));
  return [...Array.from({ length: limit - tail }, (_, index) => index + 1),
    ...Array.from({ length: tail }, (_, index) => total - tail + index + 1)];
}

/** Describe skipped 1-based page ranges when a long PDF exceeds the page limit. */
export function describeSkippedPages(total: number, selected: readonly number[]): string[] {
  if (!Number.isInteger(total) || total < 1 || selected.length >= total) return [];
  const kept = new Set(selected);
  const ranges: string[] = [];
  let start = -1;
  for (let p = 1; p <= total; p++) {
    if (!kept.has(p)) {
      if (start < 0) start = p;
    } else if (start >= 0) {
      ranges.push(start === p - 1 ? `${start}` : `${start}-${p - 1}`);
      start = -1;
    }
  }
  if (start >= 0) ranges.push(start === total ? `${start}` : `${start}-${total}`);
  return ranges;
}

type PdfFragment = {
  str: string;
  hasEOL?: boolean;
  transform?: number[];
  width?: number;
  height?: number;
};

function fragmentHeight(item: PdfFragment): number {
  if (typeof item.height === 'number' && Number.isFinite(item.height) && Math.abs(item.height) > 0.5) {
    return Math.abs(item.height);
  }
  if (Array.isArray(item.transform) && item.transform.length >= 6) {
    const scaleY = Math.hypot(item.transform[2] || 0, item.transform[3] || 0);
    if (scaleY > 0.5) return scaleY;
    const scaleX = Math.hypot(item.transform[0] || 0, item.transform[1] || 0);
    if (scaleX > 0.5) return scaleX;
  }
  return 10;
}

function joinOrderedFragments(fragments: readonly PdfFragment[]): string {
  return fragments.map((item, index) => {
    let separator = item.hasEOL ? '\n' : ' ';
    const next = fragments[index + 1];
    if (!item.hasEOL && next) {
      if (/\s$/.test(item.str) || /^\s/.test(next.str)) {
        separator = '';
      } else if (item.transform && next.transform && item.transform.length >= 6 && next.transform.length >= 6) {
        const height = fragmentHeight(item);
        const baseline = Math.abs(next.transform[5] - item.transform[5]);
        if (baseline > height * 0.65) {
          // Significant Y jump means a visual line break / heading boundary even when pdf.js sets hasEOL=false.
          separator = '\n';
        } else if (typeof item.width === 'number' && Number.isFinite(item.width)) {
          const gap = next.transform[4] - item.transform[4] - item.width;
          // Adjacent glyph fragments (especially fi/fl ligatures) are parts of the
          // same word. Do not turn OrthoFinder into "Ortho fi nder".
          if (baseline < height * 0.2 && Math.abs(gap) < height * 0.15) separator = '';
        }
      }
    }
    return item.str + separator;
  }).join('');
}

/**
 * Detect standard two-column academic page layouts and reorder fragments into
 * reading order (top spanning headers -> left column -> right column -> bottom spanning footers).
 * Falls back to stream order when the page is single-column or lacks geometry.
 */
function reorderTwoColumnFragments(fragments: readonly PdfFragment[]): PdfFragment[] | null {
  const positioned = fragments.filter(
    f => f.str.trim().length > 0 && Array.isArray(f.transform) && f.transform.length >= 6 && typeof f.width === 'number' && Number.isFinite(f.width),
  );
  if (positioned.length < 24) return null;

  let minX = Infinity;
  let maxX = -Infinity;
  for (const f of positioned) {
    const x0 = f.transform![4];
    const x1 = x0 + Math.max(0, f.width!);
    if (x0 < minX) minX = x0;
    if (x1 > maxX) maxX = x1;
  }
  const pageWidth = maxX - minX;
  if (pageWidth < 250) return null;

  // Search for a clear vertical gutter in the middle 38%-62% of the page width.
  let bestGutterX = -1;
  let minCrossings = Infinity;
  const steps = 12;
  for (let s = 0; s <= steps; s++) {
    const candidateX = minX + pageWidth * (0.38 + (0.24 * s) / steps);
    let crossings = 0;
    for (const f of positioned) {
      const x0 = f.transform![4];
      const x1 = x0 + Math.max(0, f.width!);
      if (x0 < candidateX - 3 && x1 > candidateX + 3) crossings++;
    }
    if (crossings < minCrossings) {
      minCrossings = crossings;
      bestGutterX = candidateX;
    }
  }

  // If too many fragments span the center, it's a single-column layout.
  if (bestGutterX < 0 || minCrossings > Math.max(6, positioned.length * 0.12)) return null;

  const left: PdfFragment[] = [];
  const right: PdfFragment[] = [];
  const spanning: PdfFragment[] = [];
  for (const f of positioned) {
    const x0 = f.transform![4];
    const x1 = x0 + Math.max(0, f.width!);
    if (x1 <= bestGutterX + 4) left.push(f);
    else if (x0 >= bestGutterX - 4) right.push(f);
    else spanning.push(f);
  }

  // Require substantial content on BOTH sides with overlapping vertical bands.
  const distinctLines = (list: PdfFragment[]) => new Set(list.map(f => Math.round(f.transform![5] / 8))).size;
  if (distinctLines(left) < 6 || distinctLines(right) < 6) return null;

  const leftYs = left.map(f => f.transform![5]);
  const rightYs = right.map(f => f.transform![5]);
  const colMaxY = Math.max(Math.max(...leftYs), Math.max(...rightYs));
  const colMinY = Math.min(Math.min(...leftYs), Math.min(...rightYs));
  const overlap = Math.min(Math.max(...leftYs), Math.max(...rightYs)) - Math.max(Math.min(...leftYs), Math.min(...rightYs));
  if (overlap < 60) return null;

  const sortReading = (list: PdfFragment[]) => [...list].sort((a, b) => {
    const dy = b.transform![5] - a.transform![5];
    const h = Math.min(fragmentHeight(a), fragmentHeight(b));
    if (Math.abs(dy) > h * 0.45) return dy;
    return a.transform![4] - b.transform![4];
  });

  const topSpan = sortReading(spanning.filter(f => f.transform![5] > colMaxY));
  const midSpan = sortReading(spanning.filter(f => f.transform![5] <= colMaxY && f.transform![5] >= colMinY));
  const bottomSpan = sortReading(spanning.filter(f => f.transform![5] < colMinY));

  const markBreak = (list: PdfFragment[]): PdfFragment[] => {
    if (!list.length) return list;
    const copy = [...list];
    copy[copy.length - 1] = { ...copy[copy.length - 1], hasEOL: true };
    return copy;
  };

  return [
    ...markBreak(topSpan),
    ...markBreak(sortReading(left)),
    ...markBreak(sortReading(right)),
    ...markBreak(midSpan),
    ...bottomSpan,
  ];
}

export function paperPageText(items: readonly unknown[]): string {
  const fragments = items.filter((item): item is PdfFragment =>
    Boolean(item && typeof item === 'object' && 'str' in item && typeof (item as any).str === 'string'));
  const reordered = reorderTwoColumnFragments(fragments);
  return joinOrderedFragments(reordered ?? fragments);
}

const RELEVANT_ANNOTATION_URL = /^https?:\/\/(?:(?:www\.)?(?:github\.com|gitlab\.com|zenodo\.org|figshare\.com|dryad\.org|ncbi\.nlm\.nih\.gov|ebi\.ac\.uk|ngdc\.cncb\.ac\.cn|bigd\.big\.ac\.cn|biorxiv\.org|medrxiv\.org|arxiv\.org|doi\.org)\b)/i;

/** Extract clickable repository and data-deposition URLs hidden behind PDF link annotations. */
export function extractPdfAnnotationUrls(annotations: readonly unknown[]): string[] {
  const seen = new Set<string>();
  const urls: string[] = [];
  for (const item of annotations) {
    if (!item || typeof item !== 'object') continue;
    const candidate = String((item as any).url || (item as any).unsafeUrl || '').trim();
    if (!candidate || !RELEVANT_ANNOTATION_URL.test(candidate)) continue;
    if (!seen.has(candidate)) {
      seen.add(candidate);
      urls.push(candidate);
    }
  }
  return urls;
}

/**
 * Measure genuine body text density across extracted PDF pages, stripping synthetic `[Page N]` markers
 * and repeated running headers/footers so scanned image PDFs cannot slip past the text-length guard.
 */
export function analyzePdfTextQuality(pageBodies: readonly string[]): {
  cleanChars: number;
  avgCharsPerPage: number;
  likelyScanned: boolean;
} {
  if (pageBodies.length === 0) return { cleanChars: 0, avgCharsPerPage: 0, likelyScanned: true };
  const lineFreq = new Map<string, number>();
  const pageLines = pageBodies.map(body =>
    body
      .split(/\r?\n/)
      .map(line => line.replace(/^\[Page\s+\d+\]$/i, '').trim())
      .filter(Boolean),
  );
  if (pageBodies.length >= 3) {
    for (const lines of pageLines) {
      for (const uniqueLine of new Set(lines)) {
        if (uniqueLine.length <= 120) {
          lineFreq.set(uniqueLine, (lineFreq.get(uniqueLine) || 0) + 1);
        }
      }
    }
  }
  const repeatThreshold = Math.max(3, Math.ceil(pageBodies.length * 0.4));
  let cleanChars = 0;
  for (const lines of pageLines) {
    for (const line of lines) {
      if ((lineFreq.get(line) || 0) >= repeatThreshold) continue;
      // Ignore pure page numbers like "12" or "- 12 -"
      if (/^[-–—\s]*\d{1,4}[-–—\s]*$/.test(line)) continue;
      const meaningful = line.replace(/[^A-Za-z0-9\u4e00-\u9fff]/g, '');
      cleanChars += meaningful.length;
    }
  }
  const avgCharsPerPage = cleanChars / pageBodies.length;
  // A 1-page Methods excerpt (~300 raw chars ≈ 200 alphanumeric/CJK chars) is accepted; multi-page scanned PDFs with sparse header artifacts are rejected.
  const likelyScanned = cleanChars < 200 || (pageBodies.length >= 4 && avgCharsPerPage < 50);
  return { cleanChars, avgCharsPerPage, likelyScanned };
}
