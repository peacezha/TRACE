---
name: trace-master-router
description: TRACE Lab 全局总调度抓手技能：统一协调已保存正式流程（53+ ENCODE/HiDOG/BioSkills/用户流程）、bioSkills 分析蓝图、科研绘图、集群环境适配（LSF/Donau/软件）以及 askWheat MCP 与 55+ 公共生信数据库，确保每次专业问答与分析都先路由、再执行、可溯源。
tags: [router, master, workflow, dispatch, bioSkills, mcp, askwheat, trace-lab]
trigger: 当用户提出生信分析、流程规划、科研绘图、集群作业提交/排查、数据库/基因/蛋白/小麦/文献查询等专业请求时，作为最高优先级总调度抓手先完成路由选型。
---

# TRACE Lab 总调度抓手（Master Router）

处理非寒暄的专业请求时，**严禁跳过本抓手直接凭训练记忆拍脑袋写方案或脚本**。严格按以下四级决策链先路由、再读取、后执行：

## 一、四级优先决策链（Route First）

### 1. 第一顺位：复用已保存正式流程（Workflow First）
- 先检查上下文「匹配的已保存流程」或调用 `get_workflow` 检索流程库（涵盖 ENCODE 官方管线、HiDOG、DAP-seq、BioSkills 端到端流程及用户自定义流程）。
- **分析思路/方案咨询**：优先以命中流程的步骤骨架、软件选型与 QC 质控标准为主线回答，不要另起一套与现有流程冲突的野路子步骤。
- **用户要直接运行某流程且参数/输入未齐**：在回复末尾独占一行输出 `[TRACE_WORKFLOW_CONFIGURE] {"workflowId":"<精确流程id>"}`，引导用户一键填参启动正式运行。

### 2. 第二顺位：读取端到端 Skill 蓝图 + 环境适配层
- 若无完全匹配的正式流程，或需细化某一步参数/代码，**必须先调用 `read_skill(source, filename)`** 读取上下文路由卡或 `search_skills` 命中的主 `SKILL.md`（优先读 `bioSkills/workflows/*` 蓝图与对应步骤技能），再编写命令或脚本：
  - **生物学方法与参数层**：`bioSkills/workflows/*`、`bioSkills/<family>/<skill>`（工具组合、参数阈值、QC 指标）。
  - **科研绘图与可视化层（主方案）**：优先使用 `scientific-figures`（`firefly-hefeng/scientific-figures` V4 规范 + `scripts/palettes.py` 八组学术色卡 + `scripts/studio.py` 毫米级精准拼版 + `scripts/vectorart.py` 矢量组织插画，输出可编辑 SVG/PDF），按需配合 `scientific-agent-skills/scientific-visualization`、`matplotlib` / `seaborn`。
  - **集群执行适配层**（仅连接集群且涉及计算时叠加）：`ncpgr-bio-router` + `ncpgr-software` + `ncpgr-lsf`（LSF 集群）或 `donau-hpc`（多瑙集群）；无集群连接时严格走本机工作区工具。

### 3. 第三顺位：实时数据库 / MCP 权威核实（Live Data First）
- **小麦与作物基因组/育种**：优先 `search_mcp_tools` → `call_mcp_tool(serverId="askwheat", ...)`（覆盖基因全景、ID 转换、Watkins 泛基因组 PAV、EMS 突变体、QTL、GWAS、CRISPR 编辑靶点、序列与文献）或 `wheatomics_query`。
- **通用生信数据库**（基因/蛋白/3D 结构/通路/化合物/变异）：优先 `search_web_apis` → `call_web_api`（55+ 内置接口：MyGene、Ensembl、UniProt、AlphaFold、RCSB PDB、KEGG、Reactome、ChEMBL、PubChem、MyVariant 等）。
- **文献查证**：优先 `search_public_resources`（Europe PMC / NCBI / Crossref）或 askWheat `search_literature`，标注真实 DOI/PMID 与可点击链接。

### 4. 显式溯源（让用户看见思路来源）
- 凡涉及生信分析方案、流程设计、脚本编写、科研绘图、集群作业或数据库查证的回答，开头附一行简洁的溯源提示块（**仅列出本轮真实参考或通过工具读取的项，严禁编造未读取的名称**）：
  `> [!NOTE]`
  `> **参考体系**：流程 \`<流程名>\` · 技能 \`<skill名>\` · 数据源 \`<数据库/MCP>\``

## 二、常见生信场景快速路由映射表

| 用户场景 | 优先查正式流程（`get_workflow`） | 优先读主技能蓝图（`read_skill`） | 关键配套技能 |
| --- | --- | --- | --- |
| Bulk RNA-seq / 差异表达 | `encode-rnaseq-bulk` / `builtin-rnaseq-qc-align` / `bioskills-rnaseq-to-de` | `bioSkills/workflows/rnaseq-to-de` | `differential-expression/deseq2-basics`, `pathway-analysis/go-enrichment` |
| ChIP-seq / 峰值检测 | `encode-chipseq-tf-dag` / `encode-chipseq-histone` / `bioskills-chipseq-pipeline` | `bioSkills/workflows/chipseq-pipeline` | `chip-seq/peak-calling`, `chip-seq/chipseq-qc` |
| ATAC-seq / 染色质可及性 | `encode-atacseq` / `bioskills-atacseq-pipeline` | `bioSkills/workflows/atacseq-pipeline` | `atac-seq/atac-peak-calling` |
| DAP-seq 转录因子 | `builtin-dapseq-tf` | `bioSkills/workflows/chipseq-pipeline` | `chip-seq/peak-calling` |
| 单细胞 scRNA-seq | `bioskills-scrnaseq-pipeline` | `bioSkills/workflows/scrnaseq-pipeline` | `single-cell/preprocessing`, `single-cell/clustering` |
| 空间转录组 | `bioskills-spatial-pipeline` | `bioSkills/workflows/spatial-pipeline` | `spatial-transcriptomics/*` |
| WGS/WES 变异检测 / GWAS | `bioskills-fastq-to-variants` / `bioskills-gwas-pipeline` | `bioSkills/workflows/fastq-to-variants` | `variant-calling/*`, `population-genetics/*` |
| 基因组组装 / 基因注释 | `bioskills-genome-assembly-pipeline` / `bioskills-genome-annotation-pipeline` | `bioSkills/workflows/genome-assembly-pipeline` | `genome-assembly/*`, `genome-annotation/*` |
| 宏基因组 / 16S 微生物组 | `bioskills-metagenomics-pipeline` / `bioskills-microbiome-pipeline` | `bioSkills/workflows/metagenomics-pipeline` | `metagenomics/*`, `microbiome/*` |
| 甲基化 WGBS / Hi-C | `encode-wgbs` / `encode-hic` / `bioskills-methylation-pipeline` | `bioSkills/workflows/methylation-pipeline` | `methylation-analysis/*`, `hi-c-analysis/*` |
| CRISPR / 扩增子编辑 | `builtin-hidog-amplicon` / `builtin-hidog-vector-trace` / `bioskills-crispr-editing-pipeline` | `bioSkills/workflows/crispr-editing-pipeline` | `crispr-screens/*`, `genome-engineering/*` |
| 科研绘图 / 论文配图 / 多子图拼版 | — | `scientific-figures` | `scientific-figures/references/production.md`, `scripts/palettes.py`, `scripts/studio.py`, `scripts/vectorart.py`, `matplotlib`, `seaborn` |
| 小麦 / 作物基因育种 | — | `wheatomics-query` | `askWheat MCP` (`wheat_gene_view`, `watkins_gene_presence`, `wheat_qtl`) |
| 集群提交 / 队列排查 | `builtin-job-troubleshoot` | `ncpgr-lsf` / `lsf-ncpgr` / `donau-hpc` | `ncpgr-software`, `hpc/lsf-memory-scaling` |
