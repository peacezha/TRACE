import http from 'node:http';
import express from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  auditParameterCoverage,
  checkToolsInBioconda,
  extractJsonObject,
  fetchPaperTextByDoi,
  findRepoUrls,
  markParameterEvidenceCoverage,
  normalizeDoi,
  paperModelOptions,
  paperTemperatureOption,
  parseWorkflowJson,
  preparePaperContext,
  stripHtmlToText,
} from './learnFromPaper';
import { generatePaperWorkflow } from './paperWorkflowGeneration';
import { paperQuoteExists, scanPaperAnalysis } from './paperLearningRecovery';
import {
  attachPublicDataDownload,
  parseEnaReport,
  resolvePaperPublicData,
  restoreInlineDataPayload,
  stripInlineDataPayload,
} from './paperPublicData';
import { evaluatePaperWorkflow, recomputePaperImportAudit, sanitizePaperExtractionMeta } from './paperWorkflowQuality';
import { registerWorkflowRoutes } from './registerWorkflowRoutes';

afterEach(() => vi.unstubAllGlobals());

describe('P0/P1/P2 literature learning upgrades', () => {
  it('accepts Chinese localized evidence with verbatim sourceQuote, repo-backed steps, predeclared OUTPUT_DIR, and structured REVIEW_REQUIRED', async () => {
    const paperText = 'Methods\nSequencing reads were cleaned using fastp (version 0.23.4). Peaks were called using MACS2.';
    const codeExcerpt = '### FILE: run.sh\nbwa mem ref.fa clean.fq > out.bam\n';
    const call = vi.fn(async (_prompt: string, stage: string) => {
      if (stage === 'outline') {
        return {
          text: JSON.stringify({
            name: 'DAP-seq 分析',
            keywords: ['dap-seq', 'macs2'],
            primaryPath: 'fastp -> bwa -> macs2',
            steps: [
              { title: '质控清洗', evidenceIds: ['E1'], agent: { sourceType: 'paper', sourcePath: 'paper', sourceQuote: 'Sequencing reads were cleaned using fastp (version 0.23.4).', evidence: '使用 fastp 清洗原始测序数据' } },
              { title: '仓库比对', evidenceIds: [], agent: { sourceType: 'repository', sourcePath: 'run.sh', sourceQuote: 'bwa mem ref.fa clean.fq > out.bam', evidence: '按仓库脚本执行 BWA 比对' } },
              { title: '峰识别', evidenceIds: ['E2'], agent: { sourceType: 'paper', sourcePath: 'paper', sourceQuote: 'Peaks were called using MACS2.', evidence: '使用 MACS2 识别富集峰' } },
            ],
          }),
        };
      }
      return {
        text: JSON.stringify({
          steps: [
            {
              id: 'S1',
              title: '质控清洗',
              command: 'fastp -i {{OUTPUT_DIR}}/raw_data/sample.fq.gz -o {{OUTPUT_DIR}}/clean.fq.gz',
              agent: { kind: 'compute', sourceType: 'paper', inputs: ['raw_data/*.fq.gz'], outputs: ['clean.fq.gz'], evidence: '中文转述：使用 fastp 0.23.4 清洗测序 reads' },
            },
            {
              id: 'S2',
              title: '仓库比对',
              command: 'bwa mem {{REF}} {{OUTPUT_DIR}}/clean.fq.gz > {{OUTPUT_DIR}}/out.bam',
              agent: { kind: 'compute', sourceType: 'repository', inputs: ['clean.fq.gz'], outputs: ['out.bam'], sourceQuote: 'bwa mem ref.fa clean.fq > out.bam', evidence: '仓库脚本比对' },
            },
            {
              id: 'S3',
              title: '峰识别',
              command: '# REVIEW_REQUIRED: 论文未给出 MACS2 完整参数\nexit 2',
              agent: { kind: 'compute', sourceType: 'paper', requiresReview: true, sourceQuote: 'Peaks were called using MACS2.', evidence: '使用 MACS2 识别峰' },
            },
          ],
          params: [{ name: 'REF', label: 'Reference' }],
        }),
      };
    });

    const result = JSON.parse(await generatePaperWorkflow({
      paperText,
      code: { files: ['run.sh'], excerpt: codeExcerpt },
      english: false,
      predeclaredParams: ['OUTPUT_DIR', 'DATA_PROJECT', 'DOWNLOAD_RUNS'],
      call,
      parse: parseWorkflowJson,
    }));

    expect(result.workflow.steps).toHaveLength(3);
    // S1 was NOT dropped for Chinese paraphrase and NOT broken with exit 2 for {{OUTPUT_DIR}}
    expect(result.workflow.steps[0].command).toContain('fastp -i {{OUTPUT_DIR}}/raw_data/sample.fq.gz');
    expect(result.workflow.steps[0].command).not.toContain('undeclared parameters');
    expect(result.workflow.steps[0].agent.sourceQuote).toContain('fastp (version 0.23.4)');
    // S2 from repository code was accepted
    expect(result.workflow.steps[1].command).toContain('bwa mem {{REF}}');
    // S3 structured REVIEW_REQUIRED was accepted on first pass without firing a retry
    expect(result.workflow.steps[2].command).toContain('论文未给出 MACS2 完整参数');
    expect(call.mock.calls.filter(c => c[1] === 'steps')).toHaveLength(1);
    expect(result.workflow.keywords).toEqual(['dap-seq', 'macs2']);
    expect(result.extraction.primaryPath).toBe('fastp -> bwa -> macs2');
  });

  it('preserves valid JSON containing Chinese curly quotes and Python True/False/None inside commands', async () => {
    const validWithCurly = '{"workflow":{"name":"测试“默认”流程","steps":[{"title":"Py","command":"python3 -c \\"x = True; y = None; z = False\\""}]}}';
    const parsed = await parseWorkflowJson(validWithCurly);
    expect(parsed.mode).toBe('strict');
    expect((parsed.value as any).workflow.name).toBe('测试“默认”流程');

    const withTrailingCommaAndPython = '<thought>thinking</thought>{"workflow":{"steps":[{"command":"python -c \'flag=True; val=None\'",}],}}';
    const repaired = extractJsonObject(withTrailingCommaAndPython) as any;
    expect(repaired.workflow.steps[0].command).toBe("python -c 'flag=True; val=None'");
  });

  it('normalizes curly quotes and dashes in paperQuoteExists and recognizes numbered/STAR/Chinese headings', () => {
    expect(paperQuoteExists('Reads with 5’–3’ adapters were trimmed.', "Reads with 5'-3' adapters were trimmed.")).toBe(true);
    const starPaper = 'Title\n1. Introduction\nBackground text.\n2. STAR Methods\nSequencing reads were aligned using HISAT2 (version 2.2.1).\n6. References\nReads were aligned using FakeTool.';
    const ctx = preparePaperContext(starPaper);
    expect(ctx.selectionMode).toBe('methods');
    expect(ctx.methodSections).toContain('2. STAR Methods');
    expect(ctx.text).not.toContain('FakeTool');

    const recovered = scanPaperAnalysis(starPaper);
    expect(recovered.stepsMentioned.some(s => s.sentence.includes('HISAT2'))).toBe(true);
    expect(recovered.stepsMentioned.some(s => s.sentence.includes('FakeTool'))).toBe(false);

    const zhPaper = '标题\n材料与方法\n使用 fastp 对测序数据进行质控过滤，并用 HISAT2 进行基因组比对分析。\n参考文献\n无关文献分析。';
    expect(preparePaperContext(zhPaper).selectionMode).toBe('methods');
    expect(scanPaperAnalysis(zhPaper).stepsMentioned.length).toBeGreaterThanOrEqual(1);
  });

  it('handles multi-model temperature omission and output token bounds properly', () => {
    expect(paperTemperatureOption({ provider: 'kimi-oauth', model: 'kimi-for-coding', apiKey: 'oauth-managed' }, 0.2)).toEqual({});
    expect(paperTemperatureOption({ provider: 'deepseek', model: 'deepseek-reasoner', apiKey: 'k' }, 0.2)).toEqual({});
    expect(paperTemperatureOption({ provider: 'deepseek', model: 'deepseek-chat', apiKey: 'k' }, 0.2)).toEqual({ temperature: 0.2 });

    expect(paperModelOptions({ provider: 'deepseek', model: 'deepseek-chat', apiKey: 'k' }, 16000)).toEqual({ maxOutputTokens: 8192 });
    expect(paperModelOptions({ provider: 'stepfun', model: 'step-3.7-flash', apiKey: 'k' }, 8000)).toEqual({ maxOutputTokens: 24000 });
    expect(paperModelOptions({ provider: 'deepseek', model: 'deepseek-reasoner', apiKey: 'k' }, 8000)).toEqual({ maxOutputTokens: 32000 });
  });

  it('avoids wet-lab false positives and verbatim-evidence self-defeat in parameter coverage audits', () => {
    const paper = 'Buffer at pH 7.4 was incubated at 37.5 degrees (Figure 2.1). Reads were aligned using BWA 0.7.17 with e-value 1e-5.';
    const draftOnlyInEvidence = {
      steps: [{
        title: 'Align',
        command: '# REVIEW_REQUIRED\nexit 2',
        agent: { evidence: 'Reads were aligned using BWA 0.7.17 with e-value 1e-5.' },
      }],
    };
    const report = auditParameterCoverage(paper, draftOnlyInEvidence);
    const missingTokens = report.missing.map(m => m.token);
    expect(missingTokens).toContain('0.7.17');
    expect(missingTokens).toContain('1e-5');
    // Wet-lab pH 7.4, 37.5, Figure 2.1 must NOT be flagged as missing software versions
    expect(missingTokens).not.toContain('7.4');
    expect(missingTokens).not.toContain('37.5');
    expect(missingTokens).not.toContain('2.1');

    const marked = markParameterEvidenceCoverage(
      [{ id: 'P1', name: 'BWA version', value: '0.7.17', evidence: 'BWA 0.7.17', covered: false }],
      draftOnlyInEvidence,
    );
    expect(marked[0].covered).toBe(false);
  });

  it('prioritizes Code Availability repo over incidental citations and supports GitLab', () => {
    const text = 'Reads were trimmed with fastp (https://github.com/OpenGene/fastp). '
      + 'Code Availability: All custom analysis scripts are available at https://gitlab.com/lab/wheat_pipeline.';
    const urls = findRepoUrls(text);
    expect(urls[0]).toBe('https://gitlab.com/lab/wheat_pipeline');
    expect(urls[1]).toBe('https://github.com/OpenGene/fastp');
  });

  it('recognizes standard runtime binaries in checkToolsInBioconda without network calls', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const res = await checkToolsInBioconda(['python3', 'Rscript', 'bash']);
    expect(res.every(item => item.status === 'ok' && item.hit === 'runtime')).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('decodes URL-encoded DOI, preserves balanced parens, decodes hex entities safely, and prefers Europe PMC / arXiv HTML', async () => {
    expect(normalizeDoi('https://doi.org/10.1002%2F(SICI)1097-0258(1998)?foo=bar#sec')).toBe('10.1002/(SICI)1097-0258(1998)');
    expect(stripHtmlToText('<p>&#x2264; 0.05 &#99999999;</p>')).toContain('≤ 0.05');

    vi.stubGlobal('fetch', vi.fn(async (url: any) => {
      const s = String(url);
      if (s.includes('europepmc') && s.includes('/search')) {
        return new Response(JSON.stringify({ resultList: { result: [{ pmcid: 'PMC999999', isOpenAccess: 'Y' }] } }), {
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (s.includes('PMC999999/fullTextXML')) {
        return new Response(`<article><sec><title>Methods</title><p>${'Reads were mapped using STAR 2.7.10. '.repeat(120)}</p></sec></article>`, {
          headers: { 'Content-Type': 'application/xml' },
        });
      }
      return new Response('', { status: 404 });
    }));
    const fetched = await fetchPaperTextByDoi('10.1093/nar/gkz123', 'en-US');
    expect(fetched.source).toBe('Europe PMC Full Text (PMC999999)');
    expect(fetched.text).toContain('STAR 2.7.10');
  });

  it('resolves NGDC GSA & ArrayExpress, compresses ENA payload with gzip, and round-trips strip/restore safely', async () => {
    const res = await resolvePaperPublicData('Raw reads are in NGDC GSA CRA001234 and ArrayExpress E-MTAB-9999.', undefined, true);
    expect(res.records.some(r => r.repository === 'NGDC GSA' && r.projectAccession === 'CRA001234')).toBe(true);
    expect(res.records.some(r => r.repository === 'ArrayExpress' && r.projectAccession === 'E-MTAB-9999')).toBe(true);

    const hash = '0'.repeat(32);
    const report = 'run_accession\tstudy_accession\tsample_accession\tsample_title\texperiment_title\tlibrary_strategy\tlibrary_layout\tfastq_ftp\tfastq_md5\n'
      + Array.from({ length: 40 }, (_, i) => `SRR100${i}\tPRJNA1\tSAMN${i}\tsample_${i}\tGSM${i}\tRNA-Seq\tPAIRED\tftp.sra.ebi.ac.uk/vol1/fastq/SRR100/SRR100${i}_1.fastq.gz\t${hash}`).join('\n');
    const parsed = parseEnaReport(report, 'PRJNA1', 'https://www.ebi.ac.uk/ena/portal/api/search');
    expect(parsed[0].assay).toBe('RNA-Seq');

    const wf: any = { params: [], steps: [{ id: 's1', title: 'Align', command: 'bwa mem' }] };
    attachPublicDataDownload(wf, { records: parsed, projects: ['PRJNA1'], warnings: [] }, true);
    expect(wf.steps[0].command).toContain("<<'__TRACE_OUT__'");
    expect(wf.steps[0].command).toContain('gzip.decompress');
    const { stripped, payload } = stripInlineDataPayload(wf.steps[0].command);
    expect(payload).toBeTruthy();
    expect(stripped).toContain('__TRACE_DATA_PAYLOAD_PRESERVED__');
    expect(restoreInlineDataPayload(stripped, payload)).toBe(wf.steps[0].command);
  });

  it('recomputes quality audit in English and upgrades readiness after manual fixes', () => {
    const initial = evaluatePaperWorkflow(
      { params: [], steps: [{ title: 'Step 1', command: '# REVIEW_REQUIRED\nexit 2', agent: { kind: 'compute', confidence: 'low', requiresReview: true } }] },
      sanitizePaperExtractionMeta({ methodSections: ['Methods'] }),
      { originalChars: 1000, selectedChars: 1000, truncated: false, selectionMode: 'methods', methodSections: ['Methods'] },
      'Uploaded PDF text',
      'en-US',
    );
    expect(initial.readiness).toBe('insufficient');
    expect(initial.blockers.some(b => b.includes('verifiable executable command'))).toBe(true);

    const fixed = recomputePaperImportAudit(
      {
        params: [{ name: 'INPUT', label: 'Input', required: true }],
        steps: [
          { title: 'Download', command: '#!/bin/bash\nprefetch SRR123 && fasterq-dump SRR123', agent: { kind: 'compute', sourceSection: 'Methods', evidence: 'SRA', confidence: 'high', inputs: ['SRR123'], outputs: ['raw.fq'] } },
          { title: 'Align', command: '#SBATCH -c 8\nbwa mem {{INPUT}} > out.bam', agent: { kind: 'compute', sourceSection: 'Methods', evidence: 'BWA', confidence: 'high', inputs: ['raw.fq'], outputs: ['out.bam'] } },
          { title: 'QC', command: 'samtools flagstat out.bam', agent: { kind: 'qc', sourceSection: 'Methods', evidence: 'QC', confidence: 'high', inputs: ['out.bam'], outputs: ['qc.txt'] } },
        ],
        manifest: {
          software: [{ name: 'bwa', module: 'bwa/0.7.17', required: true }],
          references: [{ name: 'ref', path: '/ref.fa', type: 'genome', required: true }],
          inputHint: 'FASTQ',
          qcGates: [{ afterStep: 2, metric: 'mapping', pass: '>80%' }],
        },
      },
      {
        importerVersion: 'paper-agent-v5',
        sourceLabel: 'Uploaded PDF text',
        methodSections: ['Methods'],
        excludedBranches: [],
        unresolvedQuestions: [],
        toolLinks: [{ canonicalName: 'bwa', paperMention: 'BWA', codeMention: 'bwa', status: 'matched' }],
        rawData: [{ id: 'D1', projectAccession: 'PRJNA1', sampleAccession: 'GSM1', runAccessions: ['SRR123'], sampleName: 'S1', files: ['SRR123.fq.gz'], urls: [], checksums: [], evidence: 'SRA' }],
        parameterEvidence: [{ id: 'P1', name: 'bwa version', value: '0.7.17', evidence: 'BWA 0.7.17', covered: true }],
        contextSelectionMode: 'methods',
        quality: initial,
      },
      'en-US',
    );
    expect(fixed.quality.readiness).toBe('ready_for_review');
    expect(fixed.quality.score).toBeGreaterThanOrEqual(75);
  });

  it('streams SSE progress events and handles paste minimum-length error cleanly on /api/workflows/learn', async () => {
    const app = express();
    app.use(express.json({ limit: '2mb' }));
    registerWorkflowRoutes(app);
    const server = http.createServer(app);
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
      const addr = server.address() as any;
      const res = await fetch(`http://127.0.0.1:${addr.port}/api/workflows/learn`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
        body: JSON.stringify({
          paperText: 'short pasted text',
          pasteSource: 'paste',
          locale: 'en-US',
          profile: { provider: 'deepseek', model: 'deepseek-chat', apiKey: 'fixture' },
        }),
      });
      expect(res.headers.get('content-type')).toContain('text/event-stream');
      const raw = await res.text();
      expect(raw).toContain('event: progress');
      expect(raw).toContain('event: error');
      expect(raw).toContain('at least 300 characters');
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });
});
