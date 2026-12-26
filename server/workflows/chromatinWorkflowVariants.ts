import type { Workflow, WorkflowParam, WorkflowStep } from './workflowTypes';

type Assay = 'dap' | 'chip-tf' | 'chip-histone' | 'atac';

interface QcSpec {
  assay: Assay;
  bamGlob: string;
  bamSuffix: string;
  peakSuffix: string;
  fripPass: number;
  tssPass?: number;
  includeInsertSize?: boolean;
}

const TARGETS: Array<{ id: string; assay: Assay }> = [
  { id: 'builtin-dapseq-tf', assay: 'dap' },
  { id: 'encode-chipseq-tf', assay: 'chip-tf' },
  { id: 'encode-chipseq-histone', assay: 'chip-histone' },
  { id: 'encode-atacseq', assay: 'atac' },
];

const ENGLISH_IDS: Record<string, string> = {
  'builtin-dapseq-tf': 'builtin-dapseq-tf-en',
  'encode-chipseq-tf': 'encode-chipseq-tf-en',
  'encode-chipseq-histone': 'encode-chipseq-histone-en',
  'encode-atacseq': 'encode-atacseq-en',
};

const ZH_NAMES: Record<Assay, string> = {
  dap: 'ENCODE 适配 DAP-seq 分析流程',
  'chip-tf': 'ENCODE 转录因子 ChIP-seq 分析与质控流程（中文版）',
  'chip-histone': 'ENCODE 适配 ChIP-seq 分析流程',
  atac: 'ENCODE 适配 ATAC-seq 分析流程',
};

const EN_NAMES: Record<Assay, string> = {
  dap: 'ENCODE-adapted DAP-seq analysis pipeline (English)',
  'chip-tf': 'ENCODE-aligned TF ChIP-seq Analysis and QC (English)',
  'chip-histone': 'ENCODE-adapted ChIP-seq analysis pipeline (English)',
  atac: 'ENCODE-adapted ATAC-seq analysis pipeline (English)',
};

const ZH_DESCRIPTIONS: Record<Assay, string> = {
  dap: 'ENCODE 适配 DAP-seq 分析与质控流程：原始序列质控、BWA MEM 比对、过滤去重、裸 gDNA 对照 MACS2 峰调用、FRiP/SPOT/TSS 质控、按转录因子与条件分组的生物学重复 IDR、可重复峰的基序富集与基因注释。',
  'chip-tf': '参照 ENCODE 转录因子 ChIP-seq 分析框架：比对、过滤去重、链交叉相关性、MACS2 窄峰、FRiP 与 IDR；扩展输出 SPOT 值和 TSS 富集曲线。',
  'chip-histone': 'ENCODE 适配 ChIP-seq 分析与质控流程：FastQC 原始质控、Trim Galore + Trimmomatic 去接头与质量修剪、BWA MEM 比对、过滤去重、链交叉相关性、SPP 峰调用、FRiP 与 IDR，并扩展输出 SPOT 值和 TSS 富集曲线。',
  atac: 'ENCODE 适配 ATAC-seq 分析与质控流程：Bowtie2 比对、细胞器序列去除、高质量比对筛选与去重、Tn5 插入位点校正、MACS2 开放染色质峰调用，并输出 FRiP、SPOT、TSS 富集曲线和片段长度分布。',
};

const EN_DESCRIPTIONS: Record<Assay, string> = {
  dap: 'ENCODE-adapted DAP-seq analysis and QC pipeline: raw-read QC, BWA-MEM alignment, filtering and deduplication, MACS2 peaks against matched naked-gDNA controls, FRiP/SPOT/TSS QC, biological-replicate IDR grouped by transcription factor and condition, and motif enrichment and gene annotation of reproducible peaks.',
  'chip-tf': 'ENCODE-aligned TF ChIP-seq analysis with alignment, filtering and deduplication, strand cross-correlation, MACS2 narrow peaks, FRiP and IDR, plus extended SPOT and TSS-enrichment-profile QC.',
  'chip-histone': 'ENCODE-adapted ChIP-seq analysis and QC pipeline: raw-read FastQC, Trim Galore + Trimmomatic adapter trimming and quality filtering, BWA-MEM alignment, filtering and deduplication, strand cross-correlation, SPP peak calling, FRiP and IDR, plus extended SPOT and TSS-enrichment-profile QC.',
  atac: 'ENCODE-adapted ATAC-seq analysis and QC pipeline: Bowtie2 alignment, organelle-read removal, high-quality alignment filtering and deduplication, Tn5 insertion-site correction, MACS2 accessible-chromatin peaks, FRiP, SPOT, TSS-enrichment profiles, and fragment-size distribution.',
};

const CHIP_TRIM_COMMAND = `#BSUB -J chipseq_trim -n {{THREADS}} -q {{QUEUE}}
set -euo pipefail
module load Trimmomatic/0.32-Java-1.8.0_92 2>/dev/null || true
module load Trim_Galore 2>/dev/null || true
TRIMMER="\${TRIMMER:-{{TRIMMER}}}"
[ -z "$TRIMMER" ] && TRIMMER="trim_galore+trimmomatic"

run_trimmomatic() {
  local in1="$1" in2="$2" out1="$3" out1u="$4" out2="$5" out2u="$6" log="$7"
  local adapters=""
  for cand in "\${EBROOTTRIMMOMATIC:-}/adapters/TruSeq3-PE-2.fa" "\${EBROOTTRIMMOMATIC:-}/adapters/TruSeq3-PE.fa" "\${EBROOTTRIMMOMATIC:-}/adapters/NexteraPE-PE.fa"; do
    if [ -n "$cand" ] && [ -s "$cand" ]; then adapters="$cand"; break; fi
  done
  local clip_arg=""
  [ -n "$adapters" ] && clip_arg="ILLUMINACLIP:\${adapters}:2:30:10:8:TRUE"
  if command -v trimmomatic >/dev/null 2>&1; then
    trimmomatic PE -threads {{THREADS}} -phred33 "$in1" "$in2" "$out1" "$out1u" "$out2" "$out2u" \${clip_arg:+$clip_arg} LEADING:3 TRAILING:3 SLIDINGWINDOW:4:15 MINLEN:20 2>"$log"
  elif [ -n "\${EBROOTTRIMMOMATIC:-}" ] && ls "\${EBROOTTRIMMOMATIC}"/trimmomatic-*.jar >/dev/null 2>&1; then
    local jar
    jar=$(ls "\${EBROOTTRIMMOMATIC}"/trimmomatic-*.jar | head -1)
    java -jar "$jar" PE -threads {{THREADS}} -phred33 "$in1" "$in2" "$out1" "$out1u" "$out2" "$out2u" \${clip_arg:+$clip_arg} LEADING:3 TRAILING:3 SLIDINGWINDOW:4:15 MINLEN:20 2>"$log"
  else
    echo "Trimmomatic executable/jar not found" >&2
    exit 1
  fi
}

trim_dir() {
  local target_dir="$1"
  [ -d "$target_dir" ] || return 0
  cd "$target_dir"
  mkdir -p trimmed/stage1 qc
  shopt -s nullglob
  for r1 in *_R1.fq.gz *_R1.fastq.gz; do
    local suffix="_R1.fq.gz"
    [[ "$r1" == *_R1.fastq.gz ]] && suffix="_R1.fastq.gz"
    local s="\${r1%\${suffix}}"
    local r2="\${s}_R2\${suffix#_R1}"
    [ -s "$r2" ] || continue
    if [ "$TRIMMER" = "trim_galore" ] || [ "$TRIMMER" = "trim_galore+trimmomatic" ]; then
      trim_galore --paired --quality 20 --length 20 --cores {{THREADS}} --gzip -o trimmed/stage1 "$r1" "$r2"
      local tg1 tg2
      tg1=$(ls trimmed/stage1/"\${s}"*_val_1.fq.gz trimmed/stage1/"\${s}"*_val_1.fastq.gz 2>/dev/null | head -1)
      tg2=$(ls trimmed/stage1/"\${s}"*_val_2.fq.gz trimmed/stage1/"\${s}"*_val_2.fastq.gz 2>/dev/null | head -1)
      test -s "$tg1" && test -s "$tg2"
      if [ "$TRIMMER" = "trim_galore" ]; then
        mv "$tg1" trimmed/"\${s}"_R1.trimmed.fq.gz
        mv "$tg2" trimmed/"\${s}"_R2.trimmed.fq.gz
      else
        run_trimmomatic "$tg1" "$tg2" trimmed/"\${s}"_R1.trimmed.fq.gz trimmed/"\${s}"_R1.unpaired.fq.gz trimmed/"\${s}"_R2.trimmed.fq.gz trimmed/"\${s}"_R2.unpaired.fq.gz qc/trim_"\${s}".log
      fi
    else
      run_trimmomatic "$r1" "$r2" trimmed/"\${s}"_R1.trimmed.fq.gz trimmed/"\${s}"_R1.unpaired.fq.gz trimmed/"\${s}"_R2.trimmed.fq.gz trimmed/"\${s}"_R2.unpaired.fq.gz qc/trim_"\${s}".log
    fi
    test -s trimmed/"\${s}"_R1.trimmed.fq.gz && test -s trimmed/"\${s}"_R2.trimmed.fq.gz
  done
}

trim_dir "{{INPUT_DIR}}"
if [ -n "{{CONTROL_DIR}}" ] && [ -d "{{CONTROL_DIR}}" ] && [ "{{CONTROL_DIR}}" != "{{INPUT_DIR}}" ]; then
  trim_dir "{{CONTROL_DIR}}"
fi`;

const CHIP_ALIGN_TRIMMED_COMMAND = `#BSUB -J chipseq_align -n {{THREADS}} -q {{QUEUE}}
set -euo pipefail
module load BWA/0.7.17 SAMtools/1.17
cd {{INPUT_DIR}}
shopt -s nullglob
trimmed_r1=(trimmed/*_R1.trimmed.fq.gz)
if [ "\${#trimmed_r1[@]}" -gt 0 ]; then
  for i in "\${trimmed_r1[@]}"; do
    base=$(basename "$i")
    s="\${base%_R1.trimmed.fq.gz}"
    bwa mem -t {{THREADS}} {{BWA_INDEX}} "$i" "trimmed/\${s}_R2.trimmed.fq.gz" | samtools sort -@ {{THREADS}} -o "\${s}.sorted.bam" -
  done
else
  for i in *_R1.fq.gz *_R1.fastq.gz; do
    suffix="_R1.fq.gz"
    [[ "$i" == *_R1.fastq.gz ]] && suffix="_R1.fastq.gz"
    s="\${i%\${suffix}}"
    bwa mem -t {{THREADS}} {{BWA_INDEX}} "$i" "\${s}_R2\${suffix#_R1}" | samtools sort -@ {{THREADS}} -o "\${s}.sorted.bam" -
  done
fi`;

function replaceParam(params: WorkflowParam[], param: WorkflowParam): WorkflowParam[] {
  const next = params.filter(item => item.name !== 'BLACKLIST' && item.name !== param.name);
  const referenceIndex = next.findIndex(item => item.name === 'REF_FA');
  next.splice(referenceIndex >= 0 ? referenceIndex + 1 : next.length, 0, param);
  return next;
}

function tssParam(language: 'zh' | 'en'): WorkflowParam {
  return language === 'zh'
    ? {
      name: 'TSS_BED', label: 'TSS 曲线基因区间（BED6/GTF/GFF）', type: 'path',
      placeholder: '/public/home/chaohe/db/geneR1.bed',
      help: '必填；可直接提供 geneR1.bed（BED6，第 6 列为链方向），也可提供与参考基因组版本一致的 GTF/GFF，流程会自动提取基因区间。',
    }
    : {
      name: 'TSS_BED', label: 'Gene regions for the TSS profile (BED6/GTF/GFF)', type: 'path',
      placeholder: '/public/home/chaohe/db/geneR1.bed',
      help: 'Required. Provide a strand-aware BED6 gene-region file such as geneR1.bed, or a GTF/GFF matching the reference assembly; gene regions are extracted automatically.',
    };
}

const PREPARE_GENE_BED = `python3 - "{{TSS_BED}}" qc/geneR1.bed qc/geneR1.source.txt <<'PY'
import gzip
import sys

source, target, provenance = sys.argv[1:]
opener = gzip.open if source.lower().endswith('.gz') else open
with opener(source, 'rt', encoding='utf-8', errors='replace') as handle:
    lines = [line.rstrip('\\n') for line in handle if line.strip() and not line.startswith(('#', 'track', 'browser'))]

def bed6_rows(records):
    rows = []
    for line in records:
        fields = line.split('\\t')
        if len(fields) < 6 or fields[5] not in ('+', '-'):
            return []
        try:
            start, end = int(fields[1]), int(fields[2])
        except ValueError:
            return []
        if start < 0 or end <= start:
            continue
        rows.append((fields[0], start, end, fields[3] or '.', fields[4] or '.', fields[5]))
    return rows

def attributes(text):
    result = {}
    for item in text.strip().strip(';').split(';'):
        item = item.strip()
        if not item:
            continue
        if '=' in item:
            key, value = item.split('=', 1)
        else:
            parts = item.split(None, 1)
            if len(parts) != 2:
                continue
            key, value = parts
        result[key.strip()] = value.strip().strip('"')
    return result

rows = bed6_rows(lines)
mode = 'BED6'
if not rows:
    parsed = []
    for line in lines:
        fields = line.split('\\t')
        if len(fields) < 9 or fields[6] not in ('+', '-'):
            continue
        try:
            start, end = int(fields[3]) - 1, int(fields[4])
        except ValueError:
            continue
        if start < 0 or end <= start:
            continue
        attrs = attributes(fields[8])
        name = attrs.get('gene_id') or attrs.get('ID') or attrs.get('gene') or attrs.get('Name') or attrs.get('transcript_id') or attrs.get('Parent')
        if name:
            parsed.append((fields[2].lower(), fields[0], start, end, name, fields[6]))
    preferred = [row for row in parsed if row[0] == 'gene']
    if not preferred:
        preferred = [row for row in parsed if row[0] in ('transcript', 'mrna')]
    if not preferred:
        spans = {}
        for _feature, chrom, start, end, name, strand in parsed:
            key = (chrom, name, strand)
            if key in spans:
                spans[key] = (min(spans[key][0], start), max(spans[key][1], end))
            else:
                spans[key] = (start, end)
        preferred = [('derived', chrom, start, end, name, strand) for (chrom, name, strand), (start, end) in spans.items()]
    rows = [(chrom, start, end, name, '.', strand) for _feature, chrom, start, end, name, strand in preferred]
    mode = 'GTF/GFF extraction'

if not rows:
    raise SystemExit('No valid strand-aware BED6 gene regions or GTF/GFF gene annotations were found in: ' + source)
rows = sorted(set(rows), key=lambda row: (row[0], row[1], row[2], row[3], row[5]))
with open(target, 'w', encoding='utf-8', newline='') as output:
    for row in rows:
        output.write('%s\\t%d\\t%d\\t%s\\t%s\\t%s\\n' % row)
with open(provenance, 'w', encoding='utf-8') as output:
    output.write('source\\t%s\\nmode\\t%s\\ngene_regions\\t%d\\n' % (source, mode, len(rows)))
print('Prepared %d strand-aware gene regions in %s from %s (%s)' % (len(rows), target, source, mode))
PY
test -s qc/geneR1.bed`;

function qcCommand(spec: QcSpec): string {
  const tssThreshold = spec.tssPass === undefined ? 'None' : String(spec.tssPass);
  const profilePrefix = spec.assay.startsWith('chip') ? 'chip' : spec.assay;
  const insert = spec.includeInsertSize
    ? '\n  java -jar $EBROOTPICARD/picard.jar CollectInsertSizeMetrics I="$b" O=qc/"${s}".insert_size_metrics.txt H=qc/"${s}".insert_size.png'
    : '';
  const bamList = spec.assay === 'dap'
    ? 'python3 <RUN>/tools/dapseq_idr.py list-bams --sample-sheet "{{DAP_SAMPLE_SHEET}}" --input-dir "{{INPUT_DIR}}" > qc/dap-experimental-bams.txt\nwhile IFS= read -r b; do'
    : `for b in ${spec.bamGlob}; do`;
  const endLoop = spec.assay === 'dap' ? 'done < qc/dap-experimental-bams.txt' : 'done';
  return `#BSUB -J ${spec.assay.replace(/[^a-z]/g, '_')}_signal_qc -n {{THREADS}} -q {{QUEUE}}
module load deepTools/3.5.1 SAMtools/1.17 BEDTools/2.30.0${spec.includeInsertSize ? ' Picard/2.27.4' : ''}
cd {{INPUT_DIR}} && mkdir -p qc/tracks hotspots
${PREPARE_GENE_BED}
: > qc/frip.tsv
: > qc/spot.tsv
: > qc/tss_enrichment.tsv
bw_files=()
sample_labels=()
${bamList}
  s=$(basename "$b" ${spec.bamSuffix})
  bw=qc/tracks/"\${s}".rpkm.bw
  bamCoverage -b "$b" -o "$bw" -p {{THREADS}} --normalizeUsing RPKM
  bw_files+=("$bw")
  sample_labels+=("$s")${insert}
  total=$(samtools view -c "$b")
  inpeak=$(bedtools intersect -a "$b" -b peaks/"\${s}"${spec.peakSuffix} -u | samtools view -c -${spec.assay === 'dap' ? '' : ' || true'})
  printf '%s\\t%s\\t%s\\n' "$s" "$total" "$inpeak" >> qc/frip.tsv
  samtools view -H "$b" | awk -F'\\t' '/^@SQ/{split($2,a,":");split($3,c,":");print a[2]"\\t0\\t"c[2]}' > qc/"\${s}".chrom.sizes.bed
  SPOT_SUBSAMPLE="{{SPOT_SUBSAMPLE_READS}}"
  [ -z "$SPOT_SUBSAMPLE" ] && SPOT_SUBSAMPLE=5000000
  python3 <RUN>/tools/encode_spot.py --bam "$b" --out-dir hotspots/"\${s}" --sample "$s" --subsample "$SPOT_SUBSAMPLE" --seed 42 --threads {{THREADS}} --dupok ${spec.assay === 'atac' ? 'true' : 'false'}
  spot_file=$(find hotspots/"\${s}" -type f -name '*.SPOT.txt' | head -1)
  test -s "$spot_file"
  printf '%s\\t%s\\n' "$s" "$(tr -d '[:space:]' < "$spot_file")" >> qc/spot.tsv
${endLoop}
test "\${#bw_files[@]}" -gt 0
computeMatrix scale-regions -p {{THREADS}} -S "\${bw_files[@]}" -R qc/geneR1.bed -b 3000 -a 3000 -m 5000 --skipZeros --samplesLabel "\${sample_labels[@]}" -o qc/${profilePrefix}.mat.gz
plotProfile --dpi 720 -m qc/${profilePrefix}.mat.gz -out qc/${profilePrefix}.profile.pdf --plotFileFormat pdf --perGroup --outFileNameData qc/${profilePrefix}.profile.tsv
plotHeatmap -m qc/${profilePrefix}.mat.gz -out qc/${profilePrefix}.merge.png
python3 - qc/${profilePrefix}.mat.gz qc/tss_enrichment.tsv <<'PY'
import math
import sys
from deeptools import heatmapper

matrix_path, output_path = sys.argv[1:]
hm = heatmapper.heatmapper()
hm.read_matrix_file(matrix_path)
with open(output_path, 'w', encoding='utf-8', newline='') as output:
    for index, sample in enumerate(hm.matrix.sample_labels):
        start = hm.matrix.sample_boundaries[index]
        end = hm.matrix.sample_boundaries[index + 1]
        profile = hm.matrix.matrix[:, start:end].mean(axis=0)
        if hasattr(profile, 'filled'):
            profile = profile.filled(float('nan'))
        values = [float(value) for value in profile]
        tss_index = min(int(round(len(values) * 3000 / 11000)), len(values) - 1)
        signal = [value for value in values[max(0, tss_index - 5):tss_index + 6] if math.isfinite(value)]
        background = [value for value in values[:max(1, min(100, tss_index // 2))] if math.isfinite(value)]
        baseline = sum(background) / len(background) if background else 0.0
        score = max(signal) / baseline if signal and baseline > 0 else 0.0
        output.write('%s\\t%.4f\\n' % (sample, score))
PY
python3 - ${spec.fripPass} ${tssThreshold} <<'PY'
import csv, json, os, sys
frip_min = float(sys.argv[1])
tss_min = None if sys.argv[2] == 'None' else float(sys.argv[2])
def ratios(path):
    out = {}
    with open(path) as fh:
        for row in csv.reader(fh, delimiter='\\t'):
            if len(row) >= 3:
                out[row[0]] = int(row[2]) / int(row[1]) if int(row[1]) else 0.0
            elif len(row) >= 2:
                out[row[0]] = float(row[1])
    return out
frip, spot, tss = ratios('qc/frip.tsv'), ratios('qc/spot.tsv'), ratios('qc/tss_enrichment.tsv')
libqc = {}
if os.path.exists('qc/qc.json'):
    with open('qc/qc.json') as fh: libqc = json.load(fh)
samples = sorted(set(frip) | set(spot) | set(tss))
with open('qc/library_verdict.tsv', 'w', newline='') as out:
    writer = csv.writer(out, delimiter='\\t', lineterminator='\\n')
    writer.writerow(['sample', 'verdict', 'reason'])
    for sample in samples:
        reasons = []
        if sample not in frip or frip[sample] < frip_min: reasons.append('FRiP below QC threshold')
        if sample not in spot: reasons.append('SPOT unavailable')
        if sample not in tss: reasons.append('TSS enrichment unavailable')
        if tss_min is not None and sample in tss and tss[sample] < tss_min: reasons.append('TSS enrichment below QC threshold')
        for metric, cutoff in [('NSC', 1.05), ('RSC', 0.8), ('NRF', 0.8)]:
            value = (libqc.get(sample) or {}).get(metric)
            if value is not None and float(value) < cutoff: reasons.append(metric + ' below QC threshold')
        verdict = 'FAILED' if reasons else 'PASS'
        writer.writerow([sample, verdict, '; '.join(reasons) if reasons else 'All required library QC checks passed'])
PY
test -s qc/library_verdict.tsv`;
}

function reportCommand(language: 'zh' | 'en', assay: Assay): string {
  return `python3 <RUN>/tools/encode_native_report.py --run-dir <RUN> --input-dir {{INPUT_DIR}} --report-dir <RUN>/reports/final-report --language ${language} --assay ${assay}\ntest -s <RUN>/reports/final-report/report.html`;
}

function preflightCommand(assay: Assay): string {
  const indexCheck = assay === 'atac' ? 'test -s {{BOWTIE2_INDEX}}.1.bt2' : 'test -s {{BWA_INDEX}}.sa';
  const trimCheck = assay === 'chip-histone'
    ? '\ncommand -v trim_galore\n(command -v trimmomatic >/dev/null 2>&1 || module load Trimmomatic/0.32-Java-1.8.0_92 >/dev/null 2>&1)'
    : '';
  return `set -euo pipefail
test -d {{INPUT_DIR}}
${indexCheck}
test -s {{REF_FA}}
test -s "{{TSS_BED}}"
command -v python3
test -s <RUN>/tools/encode_spot.py
command -v samtools
command -v bedtools
command -v computeMatrix
command -v plotProfile
command -v plotHeatmap${trimCheck}`;
}

function englishCommand(commandText: string): string {
  return commandText
    .replace('# 重复≥2 时对真重复跑 IDR（合并池峰为 oracle）；单重复改用自我伪重复 IDR', '# Run true-replicate IDR for two or more replicates; use self-pseudoreplicates for a single replicate')
    .replace('SKIP: 需要至少 2 个重复 peaks 才能算 IDR', 'SKIP: at least two replicate peak sets are required for IDR')
    .replace('Np(伪重复)/Nt(真重复) < 2 达标，>= 2 判重复间不一致', 'Np(pseudoreplicate)/Nt(true replicate) < 2 passes; >= 2 indicates replicate inconsistency')
    .replace('SKIP: 未提供 MOTIF_DB 或无 MEME Suite（ame），跳过基序富集', 'SKIP: MOTIF_DB or MEME Suite (ame) is unavailable; motif enrichment was skipped')
    .replace('SKIP: 未提供 GENES_BED，跳过峰基因注释', 'SKIP: GENES_BED is unavailable; peak-to-gene annotation was skipped');
}

function setStep(step: WorkflowStep, title: string, command: string, notes: string): void {
  step.title = title;
  step.command = command;
  step.notes = notes;
}

function commonManifest(workflow: Workflow, language: 'zh' | 'en'): void {
  if (!workflow.manifest) return;
  workflow.manifest.references = (workflow.manifest.references || []).filter(ref => ref.path !== '{{TSS_BED}}' && !/BLACKLIST/i.test(String(ref.path)) && !/blacklist|黑名单/i.test(ref.name));
  workflow.manifest.references.push({
    name: language === 'zh' ? 'TSS 曲线基因区间（BED6/GTF/GFF）' : 'Gene regions for the TSS profile (BED6/GTF/GFF)',
    path: '{{TSS_BED}}', type: 'annotation',
    source: language === 'zh' ? '用户提供 geneR1.bed，或由同版本 GTF/GFF 自动提取' : 'Provide geneR1.bed or extract gene regions automatically from a matching GTF/GFF',
    required: true,
  });
  workflow.manifest.software = workflow.manifest.software.filter(item => !/hotspot2/i.test(item.name));
  if (!workflow.manifest.software.some(item => /python\s*3/i.test(item.name))) {
    workflow.manifest.software.push({ name: 'Python 3', checkCmd: 'command -v python3', required: true });
  }
  if (!workflow.manifest.software.some(item => /rthurman\/hotspot/i.test(item.name))) {
    workflow.manifest.software.push({ name: 'Hotspot (rthurman/hotspot, optional)', checkCmd: 'command -v hotspot', required: false });
  }
}

function upgradeChinese(workflow: Workflow, assay: Assay): void {
  workflow.name = ZH_NAMES[assay];
  workflow.description = ZH_DESCRIPTIONS[assay];
  workflow.keywords = Array.from(new Set([...workflow.keywords, 'SPOT', 'TSS 富集', '文库质控', '中文版']));
  workflow.params = replaceParam(workflow.params, tssParam('zh'));
  const zhLabels: Record<string, string> = {
    INPUT_DIR: '原始 FASTQ 文件目录（*_R1.fq.gz / *_R2.fq.gz）',
    CONTROL_DIR: assay === 'dap' ? '裸 gDNA 阴性对照文库目录' : 'Input/IgG 对照文库目录',
    BWA_INDEX: 'BWA 参考基因组索引前缀', BOWTIE2_INDEX: 'Bowtie2 参考基因组索引前缀',
    REF_FA: '参考基因组 FASTA', TSS_BED: 'TSS 曲线基因区间（BED6/GTF/GFF）',
    GENES_BED: '基因注释 BED/GFF', GENOME_SIZE: 'MACS2 有效基因组大小', MOTIF_DB: 'MEME 格式基序数据库',
    ORGANELLE_REGEX: '细胞器染色体名称模式（线粒体+叶绿体）', QUEUE: '作业队列', THREADS: '线程数',
  };
  workflow.params = workflow.params.map(param => ({ ...param, label: zhLabels[param.name] || param.label }));
  if (!workflow.params.some(param => param.name === 'SPOT_SUBSAMPLE_READS')) {
    const queueIndex = workflow.params.findIndex(param => param.name === 'QUEUE');
    const spotParam: WorkflowParam = {
      name: 'SPOT_SUBSAMPLE_READS',
      label: 'SPOT 随机抽样读段数（ENCODE 5M 标准）',
      type: 'number',
      defaultValue: '5000000',
      min: 10000,
      max: 100000000,
      required: false,
      help: '遵循 ENCODE Quality Metrics 与 rthurman/hotspot 规范：默认随机抽样 5,000,000 条比对 reads 计算 SPOT（不足 5M 时使用全部 reads），避免逐碱基全基因组扫描耗时过长。',
    };
    workflow.params.splice(queueIndex >= 0 ? queueIndex : workflow.params.length, 0, spotParam);
  }
  if (!(workflow.assets || []).some(a => a.remotePath === 'tools/encode_spot.py')) {
    workflow.assets = [...(workflow.assets || []), {
      source: 'encode/encode_spot.py',
      remotePath: 'tools/encode_spot.py',
      label: 'ENCODE 5M 随机抽样 SPOT 计算工具（rthurman/hotspot 模型）',
    }];
  }
  commonManifest(workflow, 'zh');

  const preflight = workflow.steps[0];
  preflight.title = '运行前检查：软件、输入文件与参考数据';
  preflight.command = preflightCommand(assay);
  preflight.notes = '只读检查。必须提供 BED6 基因区间（如 geneR1.bed）或 GTF/GFF 基因注释；流程将在质控步骤自动生成标准 qc/geneR1.bed。';

  if (assay === 'dap') {
    workflow.params = workflow.params.map(param => param.name === 'GENOME_SIZE' ? {
      ...param, required: true, defaultValue: undefined,
      help: '必填：填写当前物种的有效基因组大小；hs/mm 仅适用于人/小鼠，不得用于小麦等其他物种。',
    } : param);
    workflow.params.push(
      { name: 'DAP_SAMPLE_SHEET', label: 'DAP 生物学重复与对照分组表（TSV）', type: 'path', required: true,
        help: '必填列：sample、target、condition、replicate、bam、control_bam。每个转录因子/条件至少两个独立重复；bam 为该样本的 sample.dedup.bam，control_bam 显式指定匹配的裸 gDNA 对照。相对 BAM 路径以 INPUT_DIR 为基准。' },
      { name: 'IDR_THRESHOLD', label: '全局 IDR 阈值', type: 'number', defaultValue: '0.05', min: 0.000001, max: 0.99, required: false },
      { name: 'IDR_PEAK_PVALUE', label: 'IDR 候选峰的宽松 p 值阈值', type: 'number', defaultValue: '0.001', min: 0.000001, max: 0.99, required: false,
        help: 'IDR 单独使用宽松候选峰，不使用经过严格阈值筛选的最终峰；默认 p=0.001，可按实验设计调整。这是 TRACE 的 DAP-seq 扩展，并非 ENCODE 官方流程。' },
    );
    const dapCommand = (action: string) => `#BSUB -J dapseq_${action} -n {{THREADS}} -q {{QUEUE}}\nset -euo pipefail\nmodule load SAMtools/1.17 MACS2/2.2.7.1${action === 'idr' ? ' IDR/2.0.4.2' : ''}\npython3 <RUN>/tools/dapseq_idr.py ${action} --sample-sheet "{{DAP_SAMPLE_SHEET}}" --input-dir "{{INPUT_DIR}}" --genome-size "{{GENOME_SIZE}}" --threads {{THREADS}} --idr-threshold {{IDR_THRESHOLD}} --idr-peak-pvalue {{IDR_PEAK_PVALUE}}`;
    preflight.command = preflight.command.replace('set -euo pipefail', 'set -euo pipefail\nmodule load SAMtools/1.17 BEDTools/2.30.0 deepTools/3.5.1 IDR/2.0.4.2');
    preflight.command += '\ncommand -v python3\ncommand -v idr\npython3 <RUN>/tools/dapseq_idr.py validate --sample-sheet "{{DAP_SAMPLE_SHEET}}" --input-dir "{{INPUT_DIR}}"';
    workflow.assets = [...(workflow.assets || []), { source: 'encode/dapseq_idr.py', remotePath: 'tools/dapseq_idr.py', label: 'DAP-seq 生物学重复 IDR 分析工具' }];
    workflow.manifest?.software.push({ name: 'IDR', module: 'IDR/2.0.4.2', checkCmd: 'command -v idr', required: true });
    workflow.manifest?.references.push({ name: 'DAP 生物学重复与对照分组表（TSV）', path: '{{DAP_SAMPLE_SHEET}}', type: 'other', required: true,
      source: '显式提供样本、转录因子、条件、独立重复和匹配裸 gDNA 对照；禁止仅根据文件名推测分组。' });
    setStep(workflow.steps[1], '原始序列质控（FastQC）', workflow.steps[1].command, '检查碱基质量、接头残留和序列含量分布。');
    setStep(workflow.steps[2], 'BWA MEM 比对与坐标排序', workflow.steps[2].command, '实验文库和裸 gDNA 对照文库需采用相同参数处理。');
    setStep(workflow.steps[3], '高质量比对筛选与 PCR 重复去除', workflow.steps[3].command.replace(/\bsamtools index(?!\s+-c)\b/g, 'samtools index -c'), 'MAPQ≥30；保留正确配对并去除未比对、次要比对、质控失败和 PCR 重复 reads。');
    setStep(workflow.steps[4], 'MACS2 窄峰调用（匹配裸 gDNA 对照与 IDR 候选峰）', dapCommand('peaks'), '按分组表逐样本匹配裸 gDNA 对照；采用 BAMPE，分别产出常规峰与独立的宽松 IDR 候选峰。');
    setStep(workflow.steps[5], '扩展质控：FRiP、SPOT、TSS/基因体富集曲线与信号轨迹', qcCommand({ assay, bamGlob: '*.dedup.bam', bamSuffix: '.dedup.bam', peakSuffix: '.peaks.final.bed', fripPass: 0.05 }), '由 BED6 或 GTF/GFF 自动生成 qc/geneR1.bed；按上游 3 kb、标准化基因体 5 kb、下游 3 kb 生成 720 dpi profile PDF 和 heatmap PNG。qc/library_verdict.tsv 对每个文库直接给出 PASS 或 FAILED。');
    workflow.steps[6].title = '基序富集与峰关联基因注释';
    workflow.steps[6].command = workflow.steps[6].command.replace('for p in peaks/*.peaks.final.bed;', 'for p in idr/final/*.peaks.final.bed;');
    setStep(workflow.steps[7], '生成中文分析与质控报告', reportCommand('zh', assay), '采用生物信息学规范术语；对未达标样本明确标记“文库质控失败”并列出实际失败指标。');
    workflow.steps.splice(6, 0, { title: '生物学重复 IDR 一致性评估', command: dapCommand('idr'), phase: 'IDR',
      notes: '仅比较同一转录因子、同一条件的独立生物学重复。全局 IDR 使用第 12 列的 -log10 分数；输出重复对诊断图、分组汇总和可重复峰。单重复、零可重复峰或计算失败均不得标记通过；下游使用 IDR 可重复峰。' });
    if (workflow.manifest) workflow.manifest.qcGates = [
      { afterStep: 4, metric: '比对质量与文库复杂度', pass: '高质量比对率与去重后保留率达到项目预设标准', warn: '任一关键指标低于阈值时直接标记文库质控失败' },
      { afterStep: 6, metric: 'FRiP、SPOT 与 TSS 富集曲线', pass: 'FRiP≥5%；SPOT 和 TSS 曲线必须成功产出', warn: '指标缺失或 FRiP<5% 时标记文库质控失败' },
      { afterStep: 7, metric: 'DAP 生物学重复 IDR', pass: '每组至少两个独立重复，且存在通过全局 IDR 阈值的可重复峰', warn: '单重复、零可重复峰、缺少证据或 IDR 计算失败时，不建议继续下游分析' },
    ];
  } else if (assay === 'chip-tf' || assay === 'chip-histone') {
    const broad = assay === 'chip-histone';
    workflow.steps[1].title = '原始序列质控（FastQC）';
    if (broad) {
      if (!workflow.params.some(param => param.name === 'TRIMMER')) {
        const queueIndex = workflow.params.findIndex(param => param.name === 'QUEUE');
        const trimmerParam: WorkflowParam = {
          name: 'TRIMMER',
          label: '去接头与修剪模式（Trim Galore + Trimmomatic）',
          type: 'select',
          options: ['trim_galore+trimmomatic', 'trim_galore', 'trimmomatic'],
          defaultValue: 'trim_galore+trimmomatic',
          required: false,
          help: '默认串行执行 Trim Galore 去接头 + Trimmomatic 质量修剪；也可按需单独选择 Trim Galore 或 Trimmomatic。',
        };
        workflow.params.splice(queueIndex >= 0 ? queueIndex : workflow.params.length, 0, trimmerParam);
      }
      if (workflow.manifest) {
        if (!workflow.manifest.software.some(item => /trim.?galore/i.test(item.name))) {
          workflow.manifest.software.splice(1, 0, { name: 'Trim Galore', checkCmd: 'command -v trim_galore', required: true });
        }
        if (!workflow.manifest.software.some(item => /trimmomatic/i.test(item.name))) {
          workflow.manifest.software.splice(2, 0, { name: 'Trimmomatic', module: 'Trimmomatic/0.32-Java-1.8.0_92', required: true });
        }
      }
      workflow.keywords = Array.from(new Set([...workflow.keywords, 'Trim Galore', 'Trimmomatic', '去接头', 'adapter trimming']));
      workflow.steps.splice(2, 0, {
        title: '去接头与质量修剪（Trim Galore + Trimmomatic）',
        command: CHIP_TRIM_COMMAND,
        notes: '支持 Trim Galore + Trimmomatic 联合去接头与滑窗质量修剪（或通过 TRIMMER 参数二选一），同步处理实验组与对照 FASTQ 并输出 trimmed/*_R1/R2.trimmed.fq.gz。',
      });
      setStep(workflow.steps[3], 'BWA MEM 比对与坐标排序', CHIP_ALIGN_TRIMMED_COMMAND, '优先比对 trimmed/ 下去接头后的双端 FASTQ；若跳过修剪步骤则自动回退到原始 FASTQ。');
    } else {
      workflow.steps[2].title = 'BWA MEM 比对与坐标排序';
    }
    const offset = broad ? 1 : 0;
    const peakIndex = 5 + offset;
    const qcIndex = 6 + offset;
    workflow.steps[3 + offset].title = '高质量比对筛选与 PCR 重复去除';
    workflow.steps[4 + offset].title = '链交叉相关性与文库复杂度质控';
    workflow.steps[peakIndex].title = broad ? 'SPP 宽峰调用' : 'MACS2 窄峰调用';
    workflow.steps[peakIndex].command = broad
      ? workflow.steps[peakIndex].command.replace(/\n  bedtools intersect -a peaks\/"\$\{s\}"\.regionPeak -b \{\{BLACKLIST\}\} -v > peaks\/"\$\{s\}"\.peaks\.final\.bed/, '\n  cp peaks/"${s}".regionPeak peaks/"${s}".peaks.final.bed')
      : workflow.steps[peakIndex].command.replace(/\n  bedtools intersect -a peaks\/"\$\{s\}"_peaks\.narrowPeak -b \{\{BLACKLIST\}\} -v > peaks\/"\$\{s\}"\.peaks\.final\.bed/, '\n  cp peaks/"${s}"_peaks.narrowPeak peaks/"${s}".peaks.final.bed');
    workflow.steps[peakIndex].notes = '使用 Input/IgG 文库估计背景；候选峰供后续 FRiP 与 IDR 评估。';
    setStep(workflow.steps[qcIndex], '扩展质控：SPOT、TSS/基因体富集曲线与信号轨迹', qcCommand({ assay, bamGlob: '*.dedup.bam', bamSuffix: '.dedup.bam', peakSuffix: '.peaks.final.bed', fripPass: 0.01 }), '由 BED6 或 GTF/GFF 自动生成 qc/geneR1.bed；使用 computeMatrix scale-regions 生成 qc/chip.profile.pdf（720 dpi）和 qc/chip.merge.png。曲线形态受靶蛋白或组蛋白修饰类型影响，不作为 ChIP-seq 的统一强制阈值。');
    workflow.steps[7 + offset].title = 'FRiP 与重复间 IDR 一致性评估';
    setStep(workflow.steps[8 + offset], '生成中文分析与质控报告', reportCommand('zh', assay), '采用生物信息学规范术语；对未达标样本明确标记“文库质控失败”并列出实际失败指标。');
    if (workflow.manifest) workflow.manifest.qcGates = [
      ...(broad ? [{ afterStep: 3, metric: '修剪后 reads 保留率', pass: '双端保留率 >70%', warn: '50-70%' }] : []),
      { afterStep: 5 + offset, metric: '链交叉相关性与文库复杂度', pass: 'NSC≥1.05、RSC≥0.8、NRF≥0.8', warn: '任一关键指标低于阈值时标记文库质控失败' },
      { afterStep: 7 + offset, metric: 'SPOT 与 TSS 富集曲线', pass: 'SPOT 值与 TSS 富集曲线均成功产出', warn: '任一产物缺失时标记文库质控失败' },
      { afterStep: 8 + offset, metric: 'FRiP 与重复间 IDR', pass: 'FRiP≥1%，IDR rescue ratio<2', warn: 'FRiP<1% 或 IDR 不一致时标记文库质控失败' },
    ];
  } else {
    workflow.steps[1].title = '原始序列质控（FastQC）';
    workflow.steps[2].title = 'Bowtie2 比对与坐标排序';
    setStep(workflow.steps[3], '细胞器序列去除、高质量比对筛选与去重', workflow.steps[3].command
      .replace('  bedtools intersect -a "${s}.dedup.bam" -b {{BLACKLIST}} -v > "${s}.final.bam"', '  cp "${s}.dedup.bam" "${s}.final.bam"'), '去除线粒体/叶绿体序列、低质量比对、次要比对、质控失败 reads 和 PCR 重复。');
    workflow.steps[4].title = 'Tn5 插入位点校正与 MACS2 开放染色质峰调用';
    setStep(workflow.steps[5], '质控：TSS/基因体富集曲线、FRiP、SPOT、片段长度分布与信号轨迹', qcCommand({ assay, bamGlob: '*.final.bam', bamSuffix: '.final.bam', peakSuffix: '_peaks.narrowPeak', fripPass: 0.2, includeInsertSize: true }), '由 BED6 或 GTF/GFF 自动生成 qc/geneR1.bed；按上游 3 kb、标准化基因体 5 kb、下游 3 kb 生成 720 dpi profile PDF 和 heatmap PNG。FRiP<0.2 或必需产物缺失时直接标记 FAILED。');
    setStep(workflow.steps[6], '生成中文分析与质控报告', reportCommand('zh', assay), '采用生物信息学规范术语；对未达标样本明确标记“文库质控失败”并列出实际失败指标。');
    if (workflow.manifest) workflow.manifest.qcGates = [
      { afterStep: 4, metric: '高质量比对率与细胞器序列占比', pass: '高质量比对率达到项目标准，线粒体+叶绿体占比<20%', warn: '任一关键指标低于阈值时标记文库质控失败' },
      { afterStep: 6, metric: 'TSS/基因体富集曲线、FRiP 与 SPOT', pass: 'FRiP≥0.2，且 SPOT、720 dpi profile PDF 与 heatmap PNG 产物完整', warn: '任一必需产物缺失或 FRiP 低于阈值时标记文库质控失败' },
    ];
  }
  // These dependencies are backed by the commands' actual input files. ATAC's
  // combined peak/QC steps stay sequential; do not invent cosmetic branches.
  const dependencies: string[][] = assay === 'dap'
    ? [[], ['preflight'], ['fastqc'], ['align'], ['filter-dedup'], ['peaks'], ['peaks'], ['idr'], ['extended-qc', 'idr', 'motif-annotation']]
    : assay === 'atac'
      ? [[], ['preflight'], ['fastqc'], ['align'], ['filter-dedup'], ['peaks'], ['extended-qc']]
      : assay === 'chip-histone'
        ? [[], ['preflight'], ['fastqc'], ['trim'], ['align'], ['filter-dedup'], ['filter-dedup'], ['peaks'], ['peaks'], ['xcor', 'extended-qc', 'idr-frip']]
        : [[], ['preflight'], ['fastqc'], ['align'], ['filter-dedup'], ['filter-dedup'], ['peaks'], ['peaks'], ['xcor', 'extended-qc', 'idr-frip']];
  const ids = assay === 'dap' ? ['preflight', 'fastqc', 'align', 'filter-dedup', 'peaks', 'extended-qc', 'idr', 'motif-annotation', 'report']
    : assay === 'atac' ? ['preflight', 'fastqc', 'align', 'filter-dedup', 'peaks', 'extended-qc', 'report']
      : assay === 'chip-histone'
        ? ['preflight', 'fastqc', 'trim', 'align', 'filter-dedup', 'xcor', 'peaks', 'extended-qc', 'idr-frip', 'report']
        : ['preflight', 'fastqc', 'align', 'filter-dedup', 'xcor', 'peaks', 'extended-qc', 'idr-frip', 'report'];
  workflow.steps.forEach((step, i) => { step.id = ids[i]; step.dependsOn = dependencies[i]; });
  if (workflow.provenance) workflow.provenance.importerVersion = assay === 'dap' ? 'chromatin-qc-bilingual-v6' : assay === 'chip-histone' ? 'chromatin-qc-bilingual-v6-trim' : 'chromatin-qc-bilingual-v5';
}

function englishParam(param: WorkflowParam): WorkflowParam {
  const labels: Record<string, string> = {
    INPUT_DIR: 'FASTQ directory (*_R1.fq.gz / *_R2.fq.gz)', CONTROL_DIR: 'Control-library directory',
    BWA_INDEX: 'BWA index prefix', BOWTIE2_INDEX: 'Bowtie2 index prefix', REF_FA: 'Reference genome FASTA',
    TSS_BED: 'Gene regions for the TSS profile (BED6/GTF/GFF)', GENES_BED: 'Gene annotation, BED/GFF',
    GENOME_SIZE: 'MACS2 effective genome size', MOTIF_DB: 'Motif database in MEME format',
    ORGANELLE_REGEX: 'Organelle chromosome-name pattern', TRIMMER: 'Adapter trimming mode (Trim Galore + Trimmomatic)', SPOT_SUBSAMPLE_READS: 'SPOT random subsample reads (ENCODE 5M standard)', QUEUE: 'Queue', THREADS: 'Threads',
    DAP_SAMPLE_SHEET: 'DAP biological-replicate and matched-control sheet (TSV)', IDR_THRESHOLD: 'Global IDR threshold', IDR_PEAK_PVALUE: 'Permissive p-value threshold for IDR candidate peaks',
  };
  const help: Record<string, string> = {
    TSS_BED: 'Required. Provide a strand-aware BED6 file such as geneR1.bed, or a matching GTF/GFF; gene regions are extracted automatically.', GENOME_SIZE: 'Use hs, mm, or a numeric effective genome size.',
    ORGANELLE_REGEX: 'Adjust this pattern to the mitochondrial and chloroplast chromosome names in the selected assembly; leave empty to retain organelle reads.',
    TRIMMER: 'Default runs Trim Galore adapter trimming followed by Trimmomatic quality filtering; you may also select either tool alone.',
    SPOT_SUBSAMPLE_READS: 'Follows ENCODE Quality Metrics and rthurman/hotspot: randomly subsamples 5,000,000 mapped reads for SPOT (or uses all reads when below 5M), avoiding slow per-base whole-genome scans.',
    DAP_SAMPLE_SHEET: 'Required columns: sample, target, condition, replicate, bam, control_bam. Provide at least two independent replicates per target/condition. bam must be sample.dedup.bam; specify the matched naked-gDNA control explicitly. Relative BAM paths are resolved against INPUT_DIR.',
    IDR_PEAK_PVALUE: 'IDR uses separate permissive candidate peaks, not pre-filtered final peaks. Default p=0.001; adjust to the experimental design. This is a TRACE DAP-seq extension, not an official ENCODE workflow.',
  };
  return { ...param, label: labels[param.name] || param.label, placeholder: param.required === false ? 'Optional; the agent can help locate or prepare this input' : param.placeholder, help: help[param.name] };
}

function englishClone(source: Workflow, assay: Assay, now: number): Workflow {
  const clone = JSON.parse(JSON.stringify(source)) as Workflow;
  clone.id = ENGLISH_IDS[source.id];
  clone.name = EN_NAMES[assay];
  clone.description = EN_DESCRIPTIONS[assay];
  clone.keywords = Array.from(new Set([...clone.keywords.filter(word => !/[\u3400-\u9fff]/.test(word)), 'English', 'SPOT', 'TSS enrichment', 'library QC']));
  clone.params = clone.params.map(englishParam);
  if (assay === 'dap') clone.params = clone.params.map(param => param.name === 'GENOME_SIZE' ? {
    ...param, help: 'Required: provide the effective genome size for the selected species. hs/mm apply only to human/mouse, not wheat or other species.',
  } : param);
  const titles: Record<Assay, string[]> = {
    dap: ['Preflight: software, inputs, and references', 'Raw-read QC with FastQC', 'BWA-MEM alignment and coordinate sorting', 'High-quality alignment filtering and PCR duplicate removal', 'MACS2 narrow-peak calling with matched naked-gDNA controls and IDR candidates', 'Extended QC: FRiP, SPOT, TSS/gene-body profile, and signal tracks', 'Biological-replicate IDR reproducibility assessment', 'Motif enrichment and peak-to-gene annotation', 'Generate the English analysis and QC report'],
    'chip-tf': ['Preflight: software, inputs, and references', 'Raw-read QC with FastQC', 'BWA-MEM alignment and coordinate sorting', 'High-quality alignment filtering and PCR duplicate removal', 'Strand cross-correlation and library-complexity QC', 'MACS2 narrow-peak calling', 'Extended QC: SPOT, TSS/gene-body profile, and signal tracks', 'FRiP and cross-replicate IDR reproducibility', 'Generate the English analysis and QC report'],
    'chip-histone': ['Preflight: software, inputs, and references', 'Raw-read QC with FastQC', 'Adapter trimming and quality filtering (Trim Galore + Trimmomatic)', 'BWA-MEM alignment and coordinate sorting', 'High-quality alignment filtering and PCR duplicate removal', 'Strand cross-correlation and library-complexity QC', 'SPP broad-peak calling', 'Extended QC: SPOT, TSS/gene-body profile, and signal tracks', 'FRiP and cross-replicate IDR reproducibility', 'Generate the English analysis and QC report'],
    atac: ['Preflight: software, inputs, and references', 'Raw-read QC with FastQC', 'Bowtie2 alignment and coordinate sorting', 'Organelle-read removal, high-quality alignment filtering, and deduplication', 'Tn5 insertion-site correction and MACS2 accessible-chromatin peak calling', 'QC: TSS/gene-body profile, FRiP, SPOT, fragment-size distribution, and signal tracks', 'Generate the English analysis and QC report'],
  };
  clone.steps.forEach((step, index) => {
    step.title = titles[assay][index] || step.title;
    step.command = englishCommand(step.command);
    step.notes = index === clone.steps.length - 1
      ? 'Uses standard bioinformatics terminology. A failed sample is reported explicitly as "Library QC failed" with the failed metrics.'
      : 'Follow the declared inputs, outputs, and assay-specific QC criteria.';
  });
  clone.steps[clone.steps.length - 1].command = reportCommand('en', assay);
  if (clone.manifest) {
    clone.manifest.inputHint = assay === 'dap'
      ? 'Paired-end DAP-seq FASTQs plus a naked-gDNA negative-control library'
      : assay === 'atac' ? 'Paired-end ATAC-seq FASTQs' : 'Paired-end ChIP-seq FASTQs plus an Input/IgG control library';
    const refNames: Record<string, string> = {
      '{{BWA_INDEX}}': 'BWA index', '{{BOWTIE2_INDEX}}': 'Bowtie2 index', '{{REF_FA}}': 'Reference genome FASTA',
      '{{TSS_BED}}': 'Gene regions for the TSS profile (BED6/GTF/GFF)', '{{GENES_BED}}': 'Gene annotation, BED/GFF',
      '{{MOTIF_DB}}': 'Motif database in MEME format',
      '{{DAP_SAMPLE_SHEET}}': 'DAP biological-replicate and matched-control sheet (TSV)',
    };
    clone.manifest.references = clone.manifest.references.map(ref => ({
      ...ref,
      name: refNames[String(ref.path)] || ref.name,
      source: ref.path === '{{TSS_BED}}'
        ? 'Provide geneR1.bed or a matching GTF/GFF; the workflow prepares qc/geneR1.bed automatically'
        : ref.required ? 'Provide a file matching the selected reference assembly' : 'Optional; locate or prepare this resource when needed',
    }));
    clone.manifest.qcGates = assay === 'atac' ? [
      { afterStep: 4, metric: 'High-quality alignment rate and organelle-read fraction', pass: 'Project alignment criterion met and mitochondrial + chloroplast fraction <20%', warn: 'Library QC failed when a required metric is below its threshold' },
      { afterStep: 6, metric: 'TSS/gene-body profile, FRiP, and SPOT', pass: 'FRiP ≥0.2 with complete SPOT, 720-dpi profile PDF, and heatmap PNG outputs', warn: 'Library QC failed when a required output is missing or FRiP is below its threshold' },
    ] : assay === 'dap' ? [
      { afterStep: 4, metric: 'Alignment quality and library complexity', pass: 'Project high-quality-alignment and post-deduplication retention criteria met', warn: 'Library QC failed when a required metric is below its threshold' },
      { afterStep: 6, metric: 'FRiP, SPOT, and TSS-enrichment profile', pass: 'FRiP ≥5% and complete SPOT/TSS-profile outputs', warn: 'Library QC failed when a required metric is missing or FRiP <5%' },
      { afterStep: 7, metric: 'DAP biological-replicate IDR', pass: 'At least two independent replicates per group, with reproducible peaks passing the global IDR threshold', warn: 'Downstream analysis is not recommended with a single replicate, zero reproducible peaks, missing evidence, or an IDR computation failure' },
    ] : assay === 'chip-histone' ? [
      { afterStep: 3, metric: 'Read retention after trimming', pass: 'Paired-end read retention >70%', warn: '50-70%' },
      { afterStep: 6, metric: 'Strand cross-correlation and library complexity', pass: 'NSC ≥1.05, RSC ≥0.8, and NRF ≥0.8', warn: 'Library QC failed when a required metric is below its threshold' },
      { afterStep: 8, metric: 'SPOT and TSS-enrichment profile', pass: 'Both the SPOT value and TSS-enrichment profile are produced', warn: 'Library QC failed when either required output is missing' },
      { afterStep: 9, metric: 'FRiP and cross-replicate IDR', pass: 'FRiP ≥1% and IDR rescue ratio <2', warn: 'Library QC failed when FRiP or IDR reproducibility does not meet the criterion' },
    ] : [
      { afterStep: 5, metric: 'Strand cross-correlation and library complexity', pass: 'NSC ≥1.05, RSC ≥0.8, and NRF ≥0.8', warn: 'Library QC failed when a required metric is below its threshold' },
      { afterStep: 7, metric: 'SPOT and TSS-enrichment profile', pass: 'Both the SPOT value and TSS-enrichment profile are produced', warn: 'Library QC failed when either required output is missing' },
      { afterStep: 8, metric: 'FRiP and cross-replicate IDR', pass: 'FRiP ≥1% and IDR rescue ratio <2', warn: 'Library QC failed when FRiP or IDR reproducibility does not meet the criterion' },
    ];
  }
  clone.createdAt = now;
  clone.updatedAt = now;
  clone.assets = clone.assets?.map(asset => ({
    ...asset,
    label: asset.remotePath === 'tools/encode_native_report.py'
      ? 'Deterministic analysis and QC report generator'
      : asset.remotePath === 'tools/encode_spot.py'
        ? 'ENCODE 5M subsampled SPOT calculator (rthurman/hotspot model)'
        : asset.remotePath === 'tools/dapseq_idr.py'
          ? 'DAP-seq biological-replicate IDR analysis helper'
          : asset.label,
  }));
  if (clone.provenance) clone.provenance.importerVersion = assay === 'dap' ? 'chromatin-qc-bilingual-v5-en' : 'chromatin-qc-bilingual-v3-en';
  return clone;
}

/** Apply the no-blacklist QC policy and add English variants while preserving legacy IDs for upgrades. */
export function addChromatinWorkflowVariants(workflows: Workflow[], now: number): void {
  for (const target of TARGETS) {
    const workflow = workflows.find(item => item.id === target.id);
    if (workflow) upgradeChinese(workflow, target.assay);
  }
  for (const target of TARGETS) {
    const source = workflows.find(item => item.id === target.id);
    if (!source || workflows.some(item => item.id === ENGLISH_IDS[target.id])) continue;
    workflows.push(englishClone(source, target.assay, now));
  }
}
