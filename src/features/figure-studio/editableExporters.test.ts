import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import AdmZip from 'adm-zip';
import type { ArtboardConfig, CanvasItem } from '@/shared/figureStudio';
import { buildDrawioXml, buildPptxBytes } from './editableExporters';

const TEST_ARTBOARD: ArtboardConfig = {
  presetId: 'nature-double',
  label: 'Nature 双栏组合图',
  width: 1200,
  height: 840,
  background: '#FFFFFF',
  dpi: 300,
};

const SAMPLE_ITEMS: CanvasItem[] = [
  {
    id: 'txt-1',
    kind: 'text',
    name: '角标 A',
    x: 24,
    y: 20,
    width: 40,
    height: 28,
    rotation: 0,
    opacity: 1,
    zIndex: 2,
    text: 'A',
    fontSize: 22,
    fontWeight: 'bold',
    fontFamily: 'Arial',
    color: '#0F172A',
    align: 'left',
    isPanelBadge: true,
  },
  {
    id: 'shp-1',
    kind: 'shape',
    name: '机制框',
    x: 80,
    y: 80,
    width: 320,
    height: 180,
    rotation: 0,
    opacity: 1,
    zIndex: 1,
    variant: 'rounded',
    fill: '#F8FAFC',
    stroke: '#3C5488',
    strokeWidth: 2,
    label: 'MAPK Cascade',
    labelColor: '#0F172A',
  },
  {
    id: 'arr-1',
    kind: 'arrow',
    name: '激活箭头',
    x: 400,
    y: 160,
    width: 120,
    height: 24,
    x1: 400,
    y1: 170,
    x2: 520,
    y2: 170,
    rotation: 0,
    opacity: 1,
    zIndex: 3,
    stroke: '#E64B35',
    strokeWidth: 2,
    headStyle: 'arrow',
  },
];

describe('多格式原生可编辑导出器 (.drawio & .pptx)', () => {
  it('builds valid editable .drawio XML with vertices and arrow edge', async () => {
    const xml = await buildDrawioXml(TEST_ARTBOARD, SAMPLE_ITEMS);
    expect(xml).toContain('<mxfile');
    expect(xml).toContain('MAPK Cascade');
    expect(xml).toContain('value="A"');
    expect(xml).toContain('edge="1"');
    expect(xml).toContain('endArrow=block');
  });

  it('builds a real OOXML .pptx ZIP archive openable by AdmZip / PowerPoint with editable shapes & text', async () => {
    const bytes = await buildPptxBytes(TEST_ARTBOARD, SAMPLE_ITEMS);
    // Standard PK ZIP magic header
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4B);
    expect(bytes[2]).toBe(0x03);
    expect(bytes[3]).toBe(0x04);

    // Write to a real temp .pptx file and read back via AdmZip (verifies CRC32, directory, and UTF-8 XML)
    const tmpFile = path.join(os.tmpdir(), `trace-composite-test-${Date.now()}.pptx`);
    fs.writeFileSync(tmpFile, bytes);
    try {
      const zip = new AdmZip(tmpFile);
      const names = zip.getEntries().map(e => e.entryName);
      expect(names).toContain('[Content_Types].xml');
      expect(names).toContain('ppt/presentation.xml');
      expect(names).toContain('ppt/slides/slide1.xml');
      expect(names).toContain('ppt/theme/theme1.xml');

      const slideXml = zip.readAsText('ppt/slides/slide1.xml');
      expect(slideXml).toContain('<p:sp>');
      expect(slideXml).toContain('<a:t>A</a:t>');
      expect(slideXml).toContain('<a:t>MAPK Cascade</a:t>');
      expect(slideXml).toContain('<p:cxnSp>');
    } finally {
      try { fs.unlinkSync(tmpFile); } catch { /* ignore */ }
    }
  });
});
