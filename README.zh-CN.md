<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/Language-English-6e7781?style=for-the-badge" alt="English"></a>
  <a href="./README.zh-CN.md"><img src="https://img.shields.io/badge/%E8%AF%AD%E8%A8%80-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-0969da?style=for-the-badge" alt="简体中文"></a>
</p>

<p align="center">
  <img src="docs/figures/trace-hero-zh.svg" alt="TRACE — AI 原生、有人监督的 HPC 与生物信息科研工作台" width="100%">
</p>

<div align="center">

[![最新版本](https://img.shields.io/badge/Release-v2.4.6-6D28D9?style=flat-square&logo=github)](https://github.com/peacezha/TRACE/releases/tag/v2.4.6)
[![支持平台](https://img.shields.io/badge/Desktop-Windows%20%C2%B7%20macOS%20(ARM64%20%26%20Intel)-0EA5E9?style=flat-square)](https://github.com/peacezha/TRACE/releases/tag/v2.4.6)
[![内置运行时](https://img.shields.io/badge/Bundled-Python%203.12%20%C2%B7%20R%20%C2%B7%20DSH%200.3-10B981?style=flat-square)](#downloads)
[![License: MIT](https://img.shields.io/badge/License-MIT-22C55E?style=flat-square)](LICENSE)
[![Windows CI](https://github.com/peacezha/TRACE/actions/workflows/package-windows.yml/badge.svg)](https://github.com/peacezha/TRACE/actions/workflows/package-windows.yml)

<br />

[![下载 Windows x64](https://img.shields.io/badge/%E4%B8%8B%E8%BD%BD_Windows_x64-v2.4.6_(.exe)-0078D4?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/peacezha/TRACE/releases/download/v2.4.6/TRACE-Lab-Setup-2.4.6-x64.exe)
[![下载 macOS Apple Silicon](https://img.shields.io/badge/%E4%B8%8B%E8%BD%BD_macOS_Apple_Silicon-v2.4.6_(.dmg)-18181B?style=for-the-badge&logo=apple&logoColor=white)](https://github.com/peacezha/TRACE/releases/download/v2.4.6/TRACE-Lab-2.4.6-mac-arm64.dmg)
[![下载 macOS Intel](https://img.shields.io/badge/%E4%B8%8B%E8%BD%BD_macOS_Intel-v2.4.6_(.dmg)-52525B?style=for-the-badge&logo=apple&logoColor=white)](https://github.com/peacezha/TRACE/releases/download/v2.4.6/TRACE-Lab-2.4.6-mac-x64.dmg)

<br />

[核心优势](#highlights) · [界面图文一览](#showcase) · [受控架构](#architecture) · [安装下载](#downloads) · [快速开始](#quick-start) · [开发文档](#documentation)

</div>

<br />

<p align="center">
  <img src="docs/figures/trace-lab-workspace.png" alt="TRACE Lab 一体化科研工作台运行小麦 RNA-seq 差异表达分析界面" width="98%">
  <br />
  <sub><b>一体化科研工作台</b> — 项目与任务管理、带实测 QC 表的受控 AI 分析、点击集群报告链接软件内直接预览、实时待办清单与 Markdown 实验笔记。</sub>
</p>

---

<a id="highlights"></a>
## ✨ 核心优势

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>🤖 双引擎受控 AI 科研智能体</h3>
      <p>融合内嵌 <b>DSH 0.3.0</b> 智能体底座（支持实时会话级取消、<code>/plan</code> 规划、<code>/goal</code> 目标推进、<code>/compact</code> 压缩、子智能体并行与多模态视觉）与 TRACE 原生多模型引擎（DeepSeek、OpenAI、Gemini、Grok、Kimi、Kimi Code OAuth 与自定义 OpenAI 兼容网关）。</p>
    </td>
    <td width="50%" valign="top">
      <h3>🧬 53+ 可复现组学分析流程</h3>
      <p>内置 ENCODE 标准与 BioSkills 生信流程库，覆盖 RNA-seq、ATAC-seq、ChIP-seq、DAP-seq、Hi-C、WGS/WES、GWAS、CNV 与基因组组装——每次运行拥有严格隔离目录、可编辑 <code>step-NN.sh</code> 脚本与硬性 QC 质控闸门。</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>🖥️ 学术集群调度器与断点续传 SFTP</h3>
      <p>原生 SSH 连接支持主机指纹校验、2FA/TOTP 与休眠/断网自动重连；覆盖 <b>LSF、Slurm、PBS、Donau</b> 作业提交、后台监控与完工自动唤醒续跑，内置断点续传文件传输与集群报告软件内直接预览。</p>
    </td>
    <td width="50%" valign="top">
      <h3>📊 科研绘图工坊 V4 与 95+ BioHub 数据库</h3>
      <p>随包内置 <b>Python 3.12 + R</b> 科研绘图运行时、Nature/Science/Cell 学术配色与多图层可拖拽矢量画布（支持 SVG/PPTX 导出）；内置 <b>TRACE BioHub</b> 聚合检索 95 个多物种公共生物数据库与自定义 MCP 扩展。</p>
    </td>
  </tr>
</table>

---

<a id="showcase"></a>
## 🖼️ 界面图文一览

<table>
  <tr>
    <td width="50%" valign="top">
      <p align="center">
        <img src="docs/figures/trace-lab-workflows.png" alt="TRACE Lab 53 套内置生信流程运行器" width="100%">
      </p>
      <b>🧬 受控生信流程运行器（53+ 流程）</b><br />
      <sub>按基因组、转录组与表观遗传分类检索流程模板，按需检测集群软件环境、审阅样本表并在 <code>~/trace_lab_flows/</code> 隔离目录执行。</sub>
    </td>
    <td width="50%" valign="top">
      <p align="center">
        <img src="docs/figures/trace-lab-databases.png" alt="TRACE BioHub 95+ 多物种公共生物数据库" width="100%">
      </p>
      <b>🌐 TRACE BioHub（95+ 多物种数据库）</b><br />
      <sub>覆盖小麦/谷物、水稻、玉米/大豆、拟南芥、人类临床、模式动物、畜牧水产与微生物 95 个公共数据接口，并支持自定义 MCP 扩展。</sub>
    </td>
  </tr>
</table>

<p align="center">
  <img src="docs/figures/trace-lab-figures.png" alt="TRACE Lab 科研绘图工坊多图层可编辑 Nature 风格火山图与 KEGG 富集图" width="98%">
  <br />
  <sub><b>📊 科研绘图工坊（<code>scientific-figures</code> V4）</b> — 上传本地或集群数据表、套用顶刊学术色卡、在画布上自由拖拽编辑坐标轴/散点/标注与多子图拼版，一键导出 <b>SVG、300 DPI PNG、PPTX 与 draw.io</b>。</sub>
</p>

---

<a id="architecture"></a>
## 🏗️ 受控执行架构

TRACE 坚持**“有人监督的科研可复现性”**：AI 负责制定计划、预检集群软件与参考基因组、编写脚本、跟踪调度作业并汇总实测指标；**高风险命令、核心生物学参数与未达标的 QC 闸门始终暂停交由科研人员审定**。

```mermaid
flowchart LR
    User["科研工作台\n项目 · 任务 · 实验笔记"] --> Agent["AI 智能体引擎\nDSH 0.3.0 · 原生多模型"]
    Agent --> Gate{"人工确认与\nQC 质控闸门"}
    Gate -->|审核通过| Run["隔离执行引擎\nrun.json · step-NN.sh · 日志"]
    Run --> HPC["HPC 作业调度器\nLSF · Slurm · PBS · Donau"]
    Run --> SFTP["断点续传 SFTP 与\n软件内报告预览"]
    Agent --> Studio["科研绘图工坊 V4\nPython 3.12 · R · SVG/PPTX"]
    Agent --> BioHub["TRACE BioHub\n95+ 生物 API 与 MCP"]
    HPC -->|作业完成事件| Monitor["后台作业监控\n自动唤醒智能体"]
    Monitor --> Agent

    style User fill:#EEF2FF,stroke:#4F46E5,color:#1E1B4B
    style Agent fill:#F5F3FF,stroke:#7C3AED,color:#2E1065
    style Gate fill:#FFFBEB,stroke:#D97706,color:#78350F
    style Run fill:#ECFDF5,stroke:#059669,color:#064E3B
    style HPC fill:#EFF6FF,stroke:#2563EB,color:#1E3A8A
    style SFTP fill:#F0FDFA,stroke:#0D9488,color:#134E4A
    style Studio fill:#FDF2F8,stroke:#DB2777,color:#831843
    style BioHub fill:#ECFEFF,stroke:#0891B2,color:#164E63
    style Monitor fill:#F8FAFC,stroke:#64748B,color:#0F172A
```

<details>
<summary><b>🔬 展开查看完整科研流程引擎与人工监督 ATAC-seq 架构图</b></summary>
<br />
<p align="center">
  <img src="docs/figures/hpclaw_workflow_execution_integrated_en.png" alt="从校验输入到可审计产物的 HPC 流程执行架构" width="94%">
  <br />
  <sub>端到端受控集群执行闭环：输入校验、环境预检、隔离运行目录、调度器监控与可追溯的 <code>run.json</code> 质控状态记录。</sub>
</p>
<p align="center">
  <img src="docs/figures/preset_and_custom_workflows_en.png" alt="预置流程、BioSkills 与自定义流程共用执行引擎" width="94%">
  <br />
  <sub>内置精选流程、BioSkills 模板及由自然语言、DOI、PDF 生成的自定义流程均共用同一套受控审查与执行引擎。</sub>
</p>
<p align="center">
  <img src="docs/figures/figure1c_human_review_atacseq_combined_en.png" alt="人工监督的 ATAC-seq 执行前审查流程" width="94%">
  <br />
  <sub>执行前科学审查：在真正提交作业前先确认样本表、参考基因组、算力预估与 QC 质控阈值。</sub>
</p>
</details>

---

<a id="downloads"></a>
## 📦 安装与下载 — TRACE Lab `v2.4.6`

开箱即用的桌面直装包，内置 **Electron、Node.js 24、DSH 0.3.0、Python 3.12 与 R 运行时**，无需配置任何本地开发环境。

| 系统平台 | 适用设备 | 安装包直链 | 说明 |
| --- | --- | --- | --- |
| **Windows 10 / 11 (x64)** | 普通 Windows 电脑 | [TRACE-Lab-Setup-2.4.6-x64.exe](https://github.com/peacezha/TRACE/releases/download/v2.4.6/TRACE-Lab-Setup-2.4.6-x64.exe) | NSIS 安装包 · 支持软件内增量在线更新 |
| **macOS Apple Silicon** | M1 / M2 / M3 / M4 Mac | [TRACE-Lab-2.4.6-mac-arm64.dmg](https://github.com/peacezha/TRACE/releases/download/v2.4.6/TRACE-Lab-2.4.6-mac-arm64.dmg) | Apple Silicon 镜像（含 `.zip`） |
| **macOS Intel (x64)** | Intel 芯片 Mac | [TRACE-Lab-2.4.6-mac-x64.dmg](https://github.com/peacezha/TRACE/releases/download/v2.4.6/TRACE-Lab-2.4.6-mac-x64.dmg) | Intel x86_64 镜像（含 `.zip`） |

> **`v2.4.6` 核心亮点**
> - **真正的 DSH 会话级实时取消**：受令牌保护的桥接实时控制流（`GET /api/bridge/control/events`）在用户点击停止或看门狗超时时直接调用内嵌 DSH 插件的 `agent.cancel(...)` 立即中止主会话与子智能体，并在对话中提供一键 **「停止旧任务」** 按钮（绝不影响 SSH 与集群已提交作业）。
> - **60 分钟活跃执行窗口**：单轮有效执行上限提升至 60 分钟（总墙钟上限 120 分钟），保障长周期多步骤组学分析顺畅跑完。
> - **集群文件软件内直览与全链路流畅度优化**：点击对话中的集群路径（如 `/public/home/.../ANALYSIS_REPORT.md`）直接呼出内置 `FilePreview` 预览 Markdown、代码、表格、PDF、HTML 与图表；同步包含 Windows 智能 GPU 加速、DSH 空闲自动休眠、持久化上下文同步、断线自动重连与 `scientific-figures` V4 绘图体系。
>
> 完整资产与 `SHA256SUMS.txt` 校验文件请访问 **[v2.4.6 发布页](https://github.com/peacezha/TRACE/releases/tag/v2.4.6)**。macOS 安装包暂未经过 Apple 公证，首次打开请参照 [macOS 使用指南](docs/MAC_WEB_DEPLOYMENT.md) 允许运行。

---

<a id="quick-start"></a>
## 🚀 快速开始

1. **安装桌面软件**：下载上方 Windows `.exe` 或 macOS `.dmg` 安装包直接安装。
2. **连接算力集群**：打开左侧「计算资源 → 添加集群」，填写学校/机构 SSH 账号，核对并信任主机指纹，保存加密凭据即可支持自动重连。
3. **配置 AI 模型**：打开「设置 → AI 设置」，选择模型服务商（DeepSeek / DSH 0.3.0、OpenAI、Gemini、Grok、Kimi 或 OpenAI 兼容网关）并填入 API Key。
4. **受控推进科研**：直接在对话中描述分析目标，或从 **53 套内置流程**中选择模板——核对参数、参考基因组、生成脚本与 QC 阈值后批准执行。

---

<a id="security"></a>
## 🛡️ 监督机制与安全边界

TRACE 是**有人监督的科研辅助工具**，绝非无人值守的科学结论生成器。科研人员须核验命令、参考基因组版本、QC 指标与最终生物学结论（作业 `DONE` 不等同于科学验收通过）。

- **零越权设计**：集群权限完全来源于用户自身的 SSH 账号，TRACE 不绕过任何调度器或文件系统授权策略。
- **凭据本地加密**：SSH 账号凭据与模型 API Key 均通过操作系统安全存储（`safeStorage` / AES-256-GCM）加密保存在本机，不上传任何遥测。
- **Linux 网页部署**：如需在服务器部署 Docker 单用户版或多访客 Node.js 网页版，请查阅 [`docs/`](docs/MAC_WEB_DEPLOYMENT.md) 部署文档。

---

<a id="documentation"></a>
## 💻 开发与文档

```bash
git clone https://github.com/peacezha/TRACE.git
cd TRACE
npm ci
npm run dev      # 启动本地 Express 后端与 Vite 前端
npm run lint     # TypeScript 类型检查（tsc --noEmit）
npm test         # 运行单元测试与集成测试
```

<details>
<summary><b>🗂️ 仓库目录结构与技术文档</b></summary>
<br />

```text
TRACE/
├── README.md                          # 英文主主页（默认）
├── README.zh-CN.md                    # 简体中文主页（本页）
├── electron/                          # Electron 主进程、预加载脚本、加密存储与在线更新
├── server/                            # Express 后端：SSH/SFTP、调度器、AI 引擎、DSH 桥接与 BioHub
├── src/                               # React 19 + TypeScript 工作台、科研绘图工坊与流程运行器
├── shared/                            # 前后端共享类型、流程 Schema、QC 校验与时钟逻辑
├── pipelines/ & workflows/            # 内置 ENCODE 与多组学生信流程定义
├── skills/ lsf_skills/ donau_skills/  # 生物信息与 HPC 调度器技能库
├── deploy/                            # Linux Docker 与网页部署模板
├── scripts/                           # 打包、冒烟验证与发布脚本
└── docs/                              # 架构与部署文档、figures/ 图表资源、releases/ 与 archive/
```

- [项目总览](docs/PROJECT_OVERVIEW.md)
- [开发总说明](docs/DEVELOPMENT_GUIDE.md)
- [流程自动化约定](docs/FLOW_AUTOMATION.md)
- [macOS 安装与私有网页部署](docs/MAC_WEB_DEPLOYMENT.md)
- [公共网页部署指南](docs/PUBLIC_WEB_DEPLOYMENT.md)
- [文件传输与远程编辑工作区](docs/XFTP_WORKSPACE.md)
- [历史版本发布说明](docs/releases/)

</details>

---

<p align="center">
  <b>MIT License</b> © 2026 <a href="https://github.com/peacezha">peacezha</a> · 基于 Electron、React 19、TypeScript 与 Express 构建
</p>
