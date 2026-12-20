<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/Language-English-6e7781?style=for-the-badge" alt="English"></a>
  <a href="./README.zh-CN.md"><img src="https://img.shields.io/badge/%E8%AF%AD%E8%A8%80-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-0969da?style=for-the-badge" alt="简体中文"></a>
</p>

<div align="center">

# TRACE

### AI 原生、有人监督的 HPC 与生物信息科研工作台

将对话式 AI 智能体、可复用组学分析流程、学术集群调度监控、断点续传文件管理、多物种公共生物数据库与科研出版级绘图工坊集成在同一个桌面与网页工作台中。

[![TRACE Lab 最新版](https://img.shields.io/badge/TRACE_Lab-v2.4.6-8250df?style=flat-square)](https://github.com/peacezha/TRACE/releases/tag/v2.4.6)
[![TRACE 经典版](https://img.shields.io/badge/TRACE_Classic-v0.5.18-0969da?style=flat-square)](https://github.com/peacezha/TRACE/releases/tag/v0.5.18)
[![支持平台](https://img.shields.io/badge/Windows%20%C2%B7%20macOS%20%C2%B7%20Linux%20%C2%B7%20Web-supported-2ea44f?style=flat-square)](https://github.com/peacezha/TRACE/releases)
[![内置流程](https://img.shields.io/badge/%E5%86%85%E7%BD%AE%E7%94%9F%E4%BF%A1%E6%B5%81%E7%A8%8B-53-1f883d?style=flat-square)](#workflows)
[![公共数据库](https://img.shields.io/badge/%E5%85%AC%E5%85%B1%E7%94%9F%E7%89%A9API-95-0a7ea4?style=flat-square)](#biohub)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg?style=flat-square)](LICENSE)
[![Windows CI](https://github.com/peacezha/TRACE/actions/workflows/package-windows.yml/badge.svg)](https://github.com/peacezha/TRACE/actions/workflows/package-windows.yml)

<br />

**Windows 与 macOS 均提供开箱即用的桌面直装包——内置 Python 3.12、R 与 DSH 运行时，无需配置本地开发环境。**

[![下载 Windows x64](https://img.shields.io/badge/Windows_x64-TRACE_Lab_v2.4.6-0078D4?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/peacezha/TRACE/releases/download/v2.4.6/TRACE-Lab-Setup-2.4.6-x64.exe)
[![下载 macOS Apple Silicon](https://img.shields.io/badge/macOS_Apple_Silicon-TRACE_Lab_v2.4.6-24292F?style=for-the-badge&logo=apple&logoColor=white)](https://github.com/peacezha/TRACE/releases/download/v2.4.6/TRACE-Lab-2.4.6-mac-arm64.dmg)
[![下载 macOS Intel](https://img.shields.io/badge/macOS_Intel-TRACE_Lab_v2.4.6-57606a?style=for-the-badge&logo=apple&logoColor=white)](https://github.com/peacezha/TRACE/releases/download/v2.4.6/TRACE-Lab-2.4.6-mac-x64.dmg)

[安装下载](#downloads) · [架构设计](#architecture) · [功能图文一览](#feature-tour) · [快速开始](#quick-start) · [安全边界](#security) · [开发文档](#documentation)

</div>

<p align="center">
  <img src="docs/figures/trace-lab-workspace.png" alt="TRACE Lab 一体化科研工作台主界面" width="960">
  <br />
  <em>TRACE Lab 项目与任务制科研工作台：集成 AI 对话与规划、实时待办清单、集群算力切换、产物浏览与 Markdown 实验笔记。</em>
</p>

---

## ✨ 核心特性

| 能力维度 | TRACE 提供的科研工作流体验 |
| --- | --- |
| **🤖 双引擎 AI 科研智能体** | 同时融合内嵌 **DSH 0.3.0** 智能体底座（支持实时会话级取消、`/plan` 规划、`/goal` 多轮目标推进、`/compact` 上下文压缩、子智能体并行与多模态视觉）与 TRACE 原生多模型引擎（支持 DeepSeek、OpenAI、Gemini、Grok、Moonshot/Kimi、Kimi Code OAuth 及自定义 OpenAI 兼容网关）。 |
| **🧬 53+ 受控生信分析流程** | 内置 ENCODE 标准与 BioSkills 流程库，覆盖 RNA-seq、ATAC-seq、ChIP-seq、DAP-seq、Hi-C、WGS/WES、GWAS、CNV、基因组组装及自然语言/DOI/PDF 自定义流程；每次运行拥有严格隔离目录、可编辑 `step-NN.sh` 脚本与硬性 QC 质控闸门。 |
| **🖥️ 学术集群调度器深度集成** | 原生 SSH/SFTP 与主机指纹校验、休眠/断网自动重连、2FA/TOTP 动态口令支持，覆盖 **LSF、Slurm、PBS、Donau** 等学术调度器，作业提交后后台自动监控并在完成后唤醒智能体续跑。 |
| **📊 科研绘图工坊（`scientific-figures V4`）** | 随包内嵌 Python 3.12 与 R 绘图运行时，内置 Nature/Science/Cell 学术配色方案、多图层可自由拖拽编辑矢量画布、多子图拼版及一键导出 **SVG / 300 DPI PNG / PPTX / draw.io**。 |
| **🌐 TRACE BioHub（95+ 公共生物数据库）** | 按物种与主题聚合检索 **小麦/谷物、水稻、玉米/大豆、拟南芥/植物、人类/临床、模式动物、畜牧水产与微生物** 95 个公共生信数据接口（NCBI、Ensembl、UniProt、KEGG、Reactome、STRING、RCSB PDB、ChEMBL、PubChem、Europe PMC、OpenAlex、WheatOmics 等），并支持自定义 MCP 扩展。 |
| **📁 断点续传与软件内文件预览** | 本地/集群双栏文件浏览器支持 SFTP 断点续传、在线代码编辑；对话中点击集群路径（如 `/public/home/.../ANALYSIS_REPORT.md`）可直接唤起软件内 `FilePreview` 预览 Markdown 报告、表格、PDF、HTML 与科研图表。 |

---

<a id="architecture"></a>
## 🏗️ 系统架构与受控执行

TRACE 围绕**“有人监督的科研可复现性”**构建：AI 负责规划步骤、预检环境、生成脚本、提交调度作业与汇总实测证据；而**高风险命令、关键科学参数与未达标的 QC 质控闸门始终由科研人员审查确认**。

```mermaid
flowchart LR
    User["科研工作台\n(项目 · 任务 · 实验笔记)"] --> Agent["AI 智能体引擎\n(DSH 0.3.0 + 原生多模型)"]
    Agent --> Gate{"人工确认与\nQC 质控闸门"}
    Gate -->|审核通过| Exec["隔离执行引擎\n(run.json · step-NN.sh · 日志)"]
    Exec --> HPC["HPC 作业调度器\n(LSF · Slurm · PBS · Donau)"]
    Exec --> SFTP["断点续传 SFTP 与\n软件内文件预览"]
    Agent --> Studio["科研绘图工坊\n(Python 3.12 · R · SVG/PPTX)"]
    Agent --> BioHub["TRACE BioHub\n(95+ 多物种数据库与 MCP)"]
    HPC -->|作业终态回调| Watch["后台作业监控\n与自动唤醒续跑"]
    Watch --> Agent
```

<p align="center">
  <img src="docs/figures/hpclaw_workflow_execution_integrated_en.png" alt="流程驱动的受控 HPC 执行架构" width="940">
  <br />
  <em>端到端受控集群执行闭环：输入校验、环境预检、隔离运行目录、调度器监控与可追溯的 <code>run.json</code> 质控证据链。</em>
</p>

---

<a id="feature-tour"></a>
## 🖼️ 功能图文一览

<a id="workflows"></a>
### 1. 可复用受控生信流程

按基因组、转录组与表观遗传、变异检测等类别检索 **53 套内置生信流程**，每次运行自动创建严格隔离目录（`~/trace_lab_flows/...`），支持按需检查集群软件与参考基因组，并在提交前审阅或修改每一步脚本。

<p align="center">
  <img src="docs/figures/trace-lab-workflows.png" alt="TRACE Lab 内置 53 套生信流程运行器" width="940">
</p>

<details>
<summary><b>展开查看流程编排架构图与人工监督 ATAC-seq 流程示意图</b></summary>
<br />
<p align="center">
  <img src="docs/figures/preset_and_custom_workflows_en.png" alt="预置流程、BioSkills 与自定义流程共用执行引擎" width="920">
  <br />
  <em>预置流程、BioSkills 模板以及由自然语言、DOI、PDF 或既有脚本生成的自定义流程均共用同一套受控审查与执行引擎。</em>
</p>
<p align="center">
  <img src="docs/figures/figure1c_human_review_atacseq_combined_en.png" alt="人工监督的 ATAC-seq 执行前审查与流程" width="920">
  <br />
  <em>执行前科学审查：在真正提交作业前，研究者先确认样本表、参考基因组、算力预估与 QC 质控标准。</em>
</p>
</details>

<a id="biohub"></a>
### 2. 多物种公共生物数据库（`TRACE BioHub`）

一站式检索 **95 个公共生物信息数据服务**，按物种与专题（基因注释、蛋白与 3D 结构、通路互作、化合物药靶、临床变异、文献与农作物/植物/微生物专库）整合展示，支持交互图表浏览与一键送入绘图工坊制图。

<p align="center">
  <img src="docs/figures/trace-lab-databases.png" alt="TRACE BioHub 多物种生物数据库聚合检索" width="940">
</p>

### 3. 出版级科研绘图工坊

内置 **`scientific-figures` V4** 科研绘图体系与独立 Python 3.12 / R 运行时，支持上传本地或集群数据、一键加载示例组学表格、在多图层矢量画布上自由拖拽编辑坐标轴/散点/标注与多子图拼版，并支持导出 **SVG、300 DPI PNG、PPTX 与 draw.io**。

<p align="center">
  <img src="docs/figures/trace-lab-figures.png" alt="TRACE Lab 科研绘图工坊" width="940">
</p>

---

<a id="downloads"></a>
## 📦 安装与下载

### TRACE Lab v2.4.6 桌面直装版（最新推荐）

源码位于 [`feat/trace-lab-sync`](https://github.com/peacezha/TRACE/tree/feat/trace-lab-sync) 分支，采用独立应用标识与数据目录，**下载即用，可与原 TRACE v0.5.18 经典版和平共存、互不影响**。

| 系统平台 | 适用设备 | 直接下载 |
| --- | --- | --- |
| **Windows 10/11 x64** | 普通 Windows 电脑（`.exe` 安装程序，支持软件内增量在线更新） | [TRACE-Lab-Setup-2.4.6-x64.exe](https://github.com/peacezha/TRACE/releases/download/v2.4.6/TRACE-Lab-Setup-2.4.6-x64.exe) |
| **macOS Apple Silicon** | M1 / M2 / M3 / M4 等 ARM 芯片 Mac（`.dmg`） | [TRACE-Lab-2.4.6-mac-arm64.dmg](https://github.com/peacezha/TRACE/releases/download/v2.4.6/TRACE-Lab-2.4.6-mac-arm64.dmg) |
| **macOS Intel** | Intel 芯片 Mac（`.dmg`） | [TRACE-Lab-2.4.6-mac-x64.dmg](https://github.com/peacezha/TRACE/releases/download/v2.4.6/TRACE-Lab-2.4.6-mac-x64.dmg) |

> **`v2.4.6` 核心更新亮点：**
> - **真正的 DSH 会话级实时取消**：新增受令牌保护的桥接实时控制流（`GET /api/bridge/control/events`），在内置 DSH 0.3.0 插件内直调 `agent.cancel(...)` 立即终止主会话及子智能体，彻底消除超时/停止后遗留后台幽灵回合导致的死锁，并在前端提供一键 **「停止旧任务」** 按钮（不影响 SSH 与已提交集群作业）。
> - **放宽长分析执行上限**：单轮有效执行上限提升至 60 分钟（总墙钟上限 120 分钟），避免活跃的多步骤生信分析流程被 15 分钟红线误杀。
> - **对话文件软件内直接预览与全链路性能优化**：点击对话中的集群 POSIX 路径（如 `/public/home/.../ANALYSIS_REPORT.md`）直接唤起内置 `FilePreview` 预览器；同步包含 Windows 智能 GPU 加速、DSH 空闲自动休眠、持久化上下文与 `/plan` 任务规划、集群双向对话同步、断线自动重连与 `scientific-figures` V4 科研绘图。

> **macOS 提示**：macOS 安装包未经 Apple Developer ID 签名与公证，首次打开请按系统提示允许运行，详见 [macOS 与私有网页部署指南](docs/MAC_WEB_DEPLOYMENT.md)。

<details>
<summary><b>展开查看 TRACE Classic v0.5.18（经典稳定版）与 Linux 网页部署包</b></summary>
<br />

| 版本形态 | 适用平台与运行时 | 下载链接 |
| --- | --- | --- |
| TRACE 经典版 Windows | Windows 10/11 x64（`.exe`） | [TRACE-Setup-0.5.18-x64.exe](https://github.com/peacezha/TRACE/releases/download/v0.5.18/TRACE-Setup-0.5.18-x64.exe) |
| TRACE 经典版 macOS ARM64 | Apple Silicon Mac（`.dmg`） | [TRACE-0.5.18-mac-arm64.dmg](https://github.com/peacezha/TRACE/releases/download/v0.5.18/TRACE-0.5.18-mac-arm64.dmg) |
| TRACE 经典版 macOS Intel | Intel Mac（`.dmg`） | [TRACE-0.5.18-mac-x64.dmg](https://github.com/peacezha/TRACE/releases/download/v0.5.18/TRACE-0.5.18-mac-x64.dmg) |
| 私有网页版 | Linux x64 · Docker Compose（可信单用户） | [TRACE-0.5.18-web-linux-x64.tar.gz](https://github.com/peacezha/TRACE/releases/download/v0.5.18/TRACE-0.5.18-web-linux-x64.tar.gz) |
| 公共网页版 | Linux x64 · Node.js 20.19.5+ / npm（多访客隔离） | [TRACE-0.5.18-public-web-linux-x64-node20.tar.gz](https://github.com/peacezha/TRACE/releases/download/v0.5.18/TRACE-0.5.18-public-web-linux-x64-node20.tar.gz) |

部署前请阅读 [私有网页指南](docs/MAC_WEB_DEPLOYMENT.md) 与 [公共网页指南](docs/PUBLIC_WEB_DEPLOYMENT.md)。所有版本的 `SHA256SUMS.txt` 校验文件与历史归档见 [GitHub Releases](https://github.com/peacezha/TRACE/releases)。

</details>

---

<a id="quick-start"></a>
## 🚀 快速开始

1. **安装软件**：下载上方 Windows 或 macOS 桌面直装包并安装（或按文档在 Linux 服务器部署网页版）。
2. **连接算力集群**：在左侧「计算资源」中添加集群 SSH 账号，核对并信任主机指纹；保存加密凭据后支持一键切换与断线自动重连。
3. **配置 AI 模型**：打开「设置 → AI 设置」，选择模型服务商（DeepSeek / DSH 0.3.0、OpenAI、Gemini、Grok、Kimi 或自定义 OpenAI 兼容接口）并填入 API Key。
4. **受控执行分析**：直接在对话中描述科研任务，或在流程库中选择 **53 套内置生信流程**——核查输入数据、参考基因组、脚本与 QC 阈值后批准执行，在同一界面追踪作业、日志与分析报告。

---

<a id="security"></a>
## 🛡️ 支持矩阵与安全边界

| 产品形态 | 平台与运行时 | 使用与安全边界 |
| --- | --- | --- |
| **Windows 桌面端** | Windows 10/11 x64 | 以当前系统用户权限运行；支持软件内增量在线更新 |
| **macOS 桌面端** | Apple Silicon / Intel | 未签名/未公证的 `.dmg` 与 `.zip`；通过 Releases 手动更新 |
| **私有网页版** | Linux x64 · Docker Engine + Compose | **单用户、单实例**，仅限可信个人环境 |
| **公共网页版** | Linux x64 · Node.js 20.19.5+ | 多访客隔离；用户自带集群账号与 API Key，禁用部署宿主机本地文件/命令与 DSH |

TRACE 是**有人监督的科研辅助工具**，而非无人值守的科学结论生成器。研究者须审查命令、流程来源、参考基因组、QC 指标与最终生物学结论（作业 `DONE` 不等同于科学验收通过）。

- 集群权限完全来自用户自己的 SSH 账号，TRACE 不绕过集群授权策略。
- 公网部署网页版必须使用 HTTPS、限制后端端口并定期备份。

---

## 🗂️ 仓库目录结构

```text
TRACE/
├── README.md                  # 英文主页介绍（默认）
├── README.zh-CN.md            # 简体中文介绍（本页）
├── electron/                  # Electron 主进程、预加载脚本、加密凭据库与在线更新
├── server/                    # Express 后端：SSH/SFTP、调度器监控、AI 引擎、DSH 桥接与 BioHub 接口
├── src/                       # React + TypeScript 前端工作台、科研绘图工坊与流程界面
├── shared/                    # 前后端共享类型、流程 Schema、QC 校验与时钟逻辑
├── pipelines/ & workflows/    # 内置 ENCODE 与多组学生信流程定义
├── skills/ lsf_skills/ donau_skills/  # 生物信息分析与 HPC 调度器技能库
├── deploy/                    # Docker 与网页端部署配置
├── scripts/                   # 构建、打包、冒烟测试与发布脚本
└── docs/                      # 架构文档、部署指南、figures/ 图表资源、releases/ 与 archive/
```

---

<a id="documentation"></a>
## 💻 开发与文档

```bash
npm ci
npm run dev      # 启动本地开发服务与前端
npm run lint     # TypeScript 类型检查（tsc --noEmit）
npm test         # 运行单元测试与集成测试
```

技术栈基于 **Electron、React 19、TypeScript、Express、Vite 与 Vitest**。

- [项目总览](docs/PROJECT_OVERVIEW.md)
- [开发总说明](docs/DEVELOPMENT_GUIDE.md)
- [流程自动化约定](docs/FLOW_AUTOMATION.md)
- [macOS 安装与私有网页 Docker 部署](docs/MAC_WEB_DEPLOYMENT.md)
- [公共网页 npm 部署](docs/PUBLIC_WEB_DEPLOYMENT.md)
- [文件传输与远程编辑工作区](docs/XFTP_WORKSPACE.md)
- [历史版本发布说明](docs/releases/)

---

## 📄 开源协议

[MIT](LICENSE) © 2026 peacezha
