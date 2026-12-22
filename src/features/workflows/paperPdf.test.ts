import { describe, expect, it } from 'vitest';
import {
  analyzePdfTextQuality,
  describeSkippedPages,
  extractPdfAnnotationUrls,
  paperPageText,
  selectPaperPages,
} from './paperPdf';

describe('paper PDF input', () => {
  it('reads the entire 16-page DAP paper in chronological order', () => {
    expect(selectPaperPages(16)).toEqual(Array.from({ length: 16 }, (_, index) => index + 1));
  });

  it('limits long papers to 50 pages including the last 10 in reading order and reports skipped ranges', () => {
    const pages = selectPaperPages(120);
    expect(pages).toHaveLength(50);
    expect(pages.slice(-10)).toEqual([111, 112, 113, 114, 115, 116, 117, 118, 119, 120]);
    expect(pages).toEqual([...pages].sort((a, b) => a - b));
    expect(describeSkippedPages(120, pages)).toEqual(['41-110']);
    expect(describeSkippedPages(16, selectPaperPages(16))).toEqual([]);
  });

  it('preserves section line endings without emitting undefined for PDF marked-content records', () => {
    expect(paperPageText([{ str: 'Method', hasEOL: true }, { type: 'beginMarkedContent' }, { str: 'Reads were mapped.' }]))
      .toBe('Method\nReads were mapped. ');
  });

  it('joins touching ligature fragments but retains real inter-word spaces', () => {
    const fragment = (str: string, x: number, width: number) => ({ str, width, height: 10, transform: [10, 0, 0, 10, x, 100] });
    expect(paperPageText([fragment('Ortho', 0, 25), fragment('fi', 25, 5), fragment('nder', 30, 20),
      fragment('software', 54, 30)])).toBe('Orthofinder software ');
  });

  it('emits newlines on vertical Y-baseline jumps even when hasEOL is false (prevents glued Methods headings)', () => {
    const items = [
      { str: 'Methods', width: 50, height: 12, transform: [12, 0, 0, 12, 50, 700] },
      { str: 'Sequencing reads were aligned using BWA.', width: 200, height: 10, transform: [10, 0, 0, 10, 50, 680] },
    ];
    expect(paperPageText(items)).toBe('Methods\nSequencing reads were aligned using BWA. ');
  });

  it('de-interleaves two-column journal layouts into left-column then right-column reading order', () => {
    const items: any[] = [];
    // Interleaved stream: left col (x=40..240) and right col (x=310..520) on 12 shared Y rows
    for (let row = 0; row < 12; row++) {
      const y = 700 - row * 18;
      items.push({ str: `L${row}`, width: 160, height: 10, transform: [10, 0, 0, 10, 40, y] });
      items.push({ str: `R${row}`, width: 160, height: 10, transform: [10, 0, 0, 10, 310, y] });
    }
    const text = paperPageText(items);
    expect(text.indexOf('L11')).toBeLessThan(text.indexOf('R0'));
  });

  it('extracts relevant code and data URLs from PDF link annotations', () => {
    const urls = extractPdfAnnotationUrls([
      { url: 'https://github.com/org/pipeline' },
      { unsafeUrl: 'https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE12345' },
      { url: 'https://example.com/unrelated-ad' },
      { url: 'https://github.com/org/pipeline' },
    ]);
    expect(urls).toEqual([
      'https://github.com/org/pipeline',
      'https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE12345',
    ]);
  });

  it('rejects 50-page scanned PDFs with repeated headers while accepting short 1-page Methods excerpts', () => {
    const scannedPages = Array.from({ length: 50 }, (_, i) => `Journal Running Header 2026\n${i + 1}`);
    expect(analyzePdfTextQuality(scannedPages).likelyScanned).toBe(true);

    const singleMethodsPage = [
      'Methods\nSequencing reads were trimmed with fastp (v0.23.4) and aligned to the reference genome using STAR (v2.7.10a) with --outFilterMultimapNmax 20. '
      + 'Gene expression counts were quantified using featureCounts and differential expression was tested with DESeq2 (FDR < 0.05). '
      + 'Raw sequencing reads are deposited under PRJNA123456 in NCBI SRA.',
    ];
    expect(analyzePdfTextQuality(singleMethodsPage).likelyScanned).toBe(false);
  });
});
