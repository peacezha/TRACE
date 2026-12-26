import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { builtinWorkflows } from './workflowStore';

const IDS = [
  'builtin-dapseq-tf', 'encode-chipseq-tf', 'encode-chipseq-histone', 'encode-atacseq',
  'builtin-dapseq-tf-en', 'encode-chipseq-tf-en', 'encode-chipseq-histone-en', 'encode-atacseq-en',
  'encode-chipseq-tf-dag',
];

describe('DAP/ChIP/ATAC bilingual QC workflows', () => {
  it.each(IDS)('%s has SPOT, scale-region TSS outputs, explicit library verdicts, and no blacklist dependency', id => {
    const workflow = builtinWorkflows(true).find(item => item.id === id);
    expect(workflow).toBeDefined();
    const serialized = JSON.stringify(workflow);
    expect(workflow!.params.some(param => param.name === 'TSS_BED')).toBe(true);
    expect(workflow!.params.some(param => param.name === 'SPOT_SUBSAMPLE_READS')).toBe(true);
    expect(workflow!.params.some(param => param.name === 'BLACKLIST')).toBe(false);
    expect(workflow!.assets?.some(asset => asset.remotePath === 'tools/encode_spot.py')).toBe(true);
    expect(serialized).toContain('encode_spot.py');
    expect(serialized).toContain('--subsample');
    expect(serialized).not.toContain('hotspot2.sh');
    expect(serialized).toContain('*.SPOT.txt');
    expect(serialized).toContain('computeMatrix scale-regions');
    expect(serialized).toContain('-R qc/geneR1.bed -b 3000 -a 3000 -m 5000 --skipZeros');
    expect(serialized).toContain('--dpi 720');
    expect(serialized).toContain('.profile.pdf');
    expect(serialized).toContain('plotHeatmap');
    expect(serialized).toContain('.merge.png');
    expect(serialized).toContain('library_verdict.tsv');
    expect(serialized).not.toMatch(/blacklist|黑名单/i);
    expect(serialized).not.toMatch(/测序深度|sequencing depth/i);
  });

  it('keeps distinct Chinese and English report entry points', () => {
    const workflows = builtinWorkflows(true);
    for (const id of IDS.filter(item => item.endsWith('-en'))) {
      const workflow = workflows.find(item => item.id === id)!;
      expect(workflow.name).toContain('(English)');
      expect(workflow.steps.at(-1)?.command).toContain('--language en');
      expect(workflow.steps.at(-1)?.notes).toContain('Library QC failed');
      expect(JSON.stringify(workflow)).not.toMatch(/[\u3400-\u9fff]/);
    }
    for (const id of ['builtin-dapseq-tf', 'encode-chipseq-histone', 'encode-atacseq']) {
      const workflow = workflows.find(item => item.id === id)!;
      expect(workflow.name).toMatch(/^ENCODE 适配 .+ 分析流程$/);
      expect(workflow.steps.at(-1)?.command).toContain('--language zh');
      expect(workflow.steps.at(-1)?.notes).toContain('文库质控失败');
    }
    const chipAdapted = workflows.find(item => item.id === 'encode-chipseq-histone')!;
    expect(chipAdapted.name).toBe('ENCODE 适配 ChIP-seq 分析流程');
    expect(chipAdapted.params.some(param => param.name === 'TRIMMER')).toBe(true);
    expect(chipAdapted.steps.some(step => step.id === 'trim' && step.title.includes('Trim Galore + Trimmomatic'))).toBe(true);
    expect(chipAdapted.manifest?.software.some(item => item.name === 'Trim Galore')).toBe(true);
    expect(chipAdapted.manifest?.software.some(item => item.name === 'Trimmomatic')).toBe(true);
    expect(chipAdapted.steps[3].command).toContain('trimmed/*_R1.trimmed.fq.gz');
  });

  it('uses the requested geneR1 BED6 profile and does not apply the old reference-point TSS gate', () => {
    const workflows = builtinWorkflows(true);
    const atac = workflows.find(item => item.id === 'encode-atacseq')!;
    const chip = workflows.find(item => item.id === 'encode-chipseq-tf')!;
    const dap = workflows.find(item => item.id === 'builtin-dapseq-tf')!;
    expect(atac.params.find(param => param.name === 'TSS_BED')?.placeholder).toBe('/public/home/chaohe/db/geneR1.bed');
    expect(atac.steps[5].command).toContain('0.2 None');
    expect(atac.steps[5].command).not.toContain('reference-point');
    expect(atac.steps[5].command).toContain('qc/atac.profile.pdf');
    expect(chip.steps[6].command).toContain('qc/chip.profile.pdf');
    expect(chip.steps[6].command).toContain('0.01 None');
    expect(dap.steps[5].command).toContain('qc/dap.profile.pdf');
    expect(dap.steps[5].command).toContain('0.05 None');
  });

  it('accepts a supplied BED6 file or extracts strand-aware gene regions from GTF/GFF', () => {
    const workflow = builtinWorkflows(true).find(item => item.id === 'encode-chipseq-tf')!;
    const command = workflow.steps[6].command;
    expect(command).toContain('BED6');
    expect(command).toContain("row[0] == 'gene'");
    expect(command).toContain("('transcript', 'mrna')");
    expect(command).toContain('qc/geneR1.source.txt');
  });

  it('normalizes the supplied geneR1 BED6 content with the embedded extractor', () => {
    const command = builtinWorkflows(true).find(item => item.id === 'encode-chipseq-tf')!.steps[6].command;
    const script = command.match(/qc\/geneR1\.source\.txt <<'PY'\n([\s\S]*?)\nPY\ntest -s qc\/geneR1\.bed/)?.[1];
    expect(script).toBeTruthy();
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'trace_lab-gene-bed-'));
    try {
      const source = path.join(temp, 'geneR1.bed');
      const output = path.join(temp, 'normalized.bed');
      const provenance = path.join(temp, 'source.txt');
      const scriptPath = path.join(temp, 'extract.py');
      fs.writeFileSync(source, 'chr1A\t40098\t70338\tTraesCS1A02G000100\t.\t-\nchr1A\t70239\t89245\tTraesCS1A02G000200\t.\t+\n');
      fs.writeFileSync(scriptPath, script!);
      const result = spawnSync(process.platform === 'win32' ? 'python' : 'python3', [scriptPath, source, output, provenance], { encoding: 'utf8' });
      expect(result.status, result.stderr).toBe(0);
      expect(fs.readFileSync(output, 'utf8')).toBe(fs.readFileSync(source, 'utf8'));
      expect(fs.readFileSync(provenance, 'utf8')).toContain('mode\tBED6');
    } finally {
      fs.rmSync(temp, { recursive: true, force: true });
    }
  });

  it('computes ENCODE two-pass tag-centric SPOT accurately and writes standard outputs via encode_spot.py', () => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'trace_lab-encode-spot-'));
    try {
      const runner = path.join(temp, 'test_spot.py');
      const outDir = path.join(temp, 'out');
      const encodeDir = path.join(process.cwd(), 'pipelines', 'encode');
      fs.writeFileSync(runner, `
import json, os, random, sys
sys.path.insert(0, ${JSON.stringify(encodeDir)})
import encode_spot as es

rng = random.Random(42)
chrom_sizes = {'chr1': 5_000_000}
centers = [rng.randint(50_000, 4_950_000) for _ in range(100)]
sig = [max(0, min(4_999_999, int(rng.gauss(rng.choice(centers), 80)))) for _ in range(12_000)]
bg = [rng.randint(0, 4_999_999) for _ in range(18_000)]
spot_sig, n_sig, tih_sig, h_sig = es.compute_spot_python_two_pass({'chr1': sorted(sig + bg)}, chrom_sizes)

noise = sorted(rng.randint(0, 4_999_999) for _ in range(30_000))
spot_bg, n_bg, tih_bg, h_bg = es.compute_spot_python_two_pass({'chr1': noise}, chrom_sizes)

es.write_outputs(${JSON.stringify(outDir)}, 'demo', spot_sig, 8_000_000, n_sig, tih_sig, h_sig, 'encode-hotspot-two-pass-py', 5_000_000, 42, False, 0.05)
print(json.dumps({'spot_sig': spot_sig, 'spot_bg': spot_bg, 'hotspots': len(h_sig)}))
`);
      const res = spawnSync(process.platform === 'win32' ? 'python' : 'python3', [runner], { encoding: 'utf8' });
      expect(res.status, res.stderr).toBe(0);
      const parsed = JSON.parse(res.stdout.trim());
      expect(parsed.spot_sig).toBeGreaterThan(0.35);
      expect(parsed.spot_bg).toBeLessThan(0.15);
      expect(parsed.spot_sig).toBeGreaterThan(parsed.spot_bg * 3);
      expect(parsed.hotspots).toBeGreaterThan(50);

      const spotTxt = fs.readFileSync(path.join(outDir, 'demo.SPOT.txt'), 'utf8').trim();
      expect(Number(spotTxt)).toBeCloseTo(parsed.spot_sig, 3);
      expect(fs.readFileSync(path.join(outDir, 'demo.spot.out'), 'utf8')).toContain('hotspot tags');
      expect(fs.readFileSync(path.join(outDir, 'demo.hotspots.bed'), 'utf8')).toContain('hotspot_1');
      const meta = JSON.parse(fs.readFileSync(path.join(outDir, 'demo.spot_meta.json'), 'utf8'));
      expect(meta.subsample_target).toBe(5_000_000);
      expect(meta.total_mapped_reads).toBe(8_000_000);
    } finally {
      fs.rmSync(temp, { recursive: true, force: true });
    }
  });
});
