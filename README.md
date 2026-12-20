<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/Language-English-0969da?style=for-the-badge" alt="English"></a>
  <a href="./README.zh-CN.md"><img src="https://img.shields.io/badge/%E8%AF%AD%E8%A8%80-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-6e7781?style=for-the-badge" alt="简体中文"></a>
</p>

<p align="center">
  <img src="docs/figures/trace-hero-en.svg" alt="TRACE — AI-Native, Human-Supervised HPC & Bioinformatics Workbench" width="100%">
</p>

<div align="center">

[![Latest Release](https://img.shields.io/badge/Release-v2.4.6-6D28D9?style=flat-square&logo=github)](https://github.com/peacezha/TRACE/releases/tag/v2.4.6)
[![Platforms](https://img.shields.io/badge/Desktop-Windows%20%C2%B7%20macOS%20(ARM64%20%26%20Intel)-0EA5E9?style=flat-square)](https://github.com/peacezha/TRACE/releases/tag/v2.4.6)
[![Bundled Runtimes](https://img.shields.io/badge/Bundled-Python%203.12%20%C2%B7%20R%20%C2%B7%20DSH%200.3-10B981?style=flat-square)](#downloads)
[![License: MIT](https://img.shields.io/badge/License-MIT-22C55E?style=flat-square)](LICENSE)
[![Windows CI](https://github.com/peacezha/TRACE/actions/workflows/package-windows.yml/badge.svg)](https://github.com/peacezha/TRACE/actions/workflows/package-windows.yml)

<br />

[![Download Windows x64](https://img.shields.io/badge/Download_Windows_x64-v2.4.6_(.exe)-0078D4?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/peacezha/TRACE/releases/download/v2.4.6/TRACE-Lab-Setup-2.4.6-x64.exe)
[![Download macOS Apple Silicon](https://img.shields.io/badge/Download_macOS_Apple_Silicon-v2.4.6_(.dmg)-18181B?style=for-the-badge&logo=apple&logoColor=white)](https://github.com/peacezha/TRACE/releases/download/v2.4.6/TRACE-Lab-2.4.6-mac-arm64.dmg)
[![Download macOS Intel](https://img.shields.io/badge/Download_macOS_Intel-v2.4.6_(.dmg)-52525B?style=for-the-badge&logo=apple&logoColor=white)](https://github.com/peacezha/TRACE/releases/download/v2.4.6/TRACE-Lab-2.4.6-mac-x64.dmg)

<br />

[Why TRACE](#highlights) · [Feature Gallery](#showcase) · [Architecture](#architecture) · [Downloads](#downloads) · [Quick Start](#quick-start) · [Documentation](#documentation)

</div>

<br />

<p align="center">
  <img src="docs/figures/trace-lab-workspace.png" alt="TRACE Lab unified AI research workbench running an RNA-seq differential expression study" width="98%">
  <br />
  <sub><b>Unified Research Workbench</b> — Project & task orchestration, supervised AI analysis with verified QC tables, clickable in-app cluster file previews, live todos, and Markdown lab notes.</sub>
</p>

---

<a id="highlights"></a>
## ✨ Why TRACE

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>🤖 Dual-Engine Supervised AI Agents</h3>
      <p>Pairs the embedded <b>DSH 0.3.0</b> harness (real-time session cancel, <code>/plan</code>, <code>/goal</code>, <code>/compact</code>, subagents, multimodal vision) with TRACE's native multi-LLM engine (DeepSeek, OpenAI, Gemini, Grok, Kimi, Kimi Code OAuth &amp; custom OpenAI-compatible endpoints).</p>
    </td>
    <td width="50%" valign="top">
      <h3>🧬 53+ Reproducible Omics Workflows</h3>
      <p>Built-in ENCODE-aligned &amp; BioSkills pipelines for RNA-seq, ATAC-seq, ChIP-seq, DAP-seq, Hi-C, WGS/WES, GWAS, CNV, and genome assembly — each executed in a strictly isolated run directory with editable <code>step-NN.sh</code> scripts and mandatory QC gates.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>🖥️ Native HPC Schedulers &amp; Resilient SFTP</h3>
      <p>Connect over SSH with host-fingerprint verification, 2FA/TOTP, and automatic sleep/VPN recovery. Submit, monitor, and auto-resume jobs across <b>LSF, Slurm, PBS, and Donau</b>, with resumable SFTP transfers and direct in-app preview of remote reports.</p>
    </td>
    <td width="50%" valign="top">
      <h3>📊 Figures Studio V4 &amp; 95+ BioHub APIs</h3>
      <p>Includes bundled <b>Python 3.12 + R</b> plotting runtimes with Nature/Science/Cell palettes and editable multi-layer SVG/PPTX export, alongside <b>TRACE BioHub</b> federated search across 95 multi-species public biological databases and custom MCP extensions.</p>
    </td>
  </tr>
</table>

---

<a id="showcase"></a>
## 🖼️ Feature Gallery

<table>
  <tr>
    <td width="50%" valign="top">
      <p align="center">
        <img src="docs/figures/trace-lab-workflows.png" alt="TRACE Lab Workflow Runner with 53 built-in bioinformatics workflows" width="100%">
      </p>
      <b>🧬 Supervised Workflow Runner (53+ Pipelines)</b><br />
      <sub>Browse genomics, transcriptomics &amp; epigenomics templates, check cluster software on demand, review sample sheets, and isolate every run under <code>~/trace_lab_flows/</code>.</sub>
    </td>
    <td width="50%" valign="top">
      <p align="center">
        <img src="docs/figures/trace-lab-databases.png" alt="TRACE BioHub multi-species biological databases" width="100%">
      </p>
      <b>🌐 TRACE BioHub (95+ Multi-Species Databases)</b><br />
      <sub>Federated search across Wheat, Rice, Maize/Soybean, Arabidopsis, Human/Clinical, Model Animals, Livestock &amp; Microbes — plus custom MCP servers.</sub>
    </td>
  </tr>
</table>

<p align="center">
  <img src="docs/figures/trace-lab-figures.png" alt="TRACE Lab Scientific Figures Studio with editable multi-panel Nature-style volcano and KEGG enrichment figure" width="98%">
  <br />
  <sub><b>📊 Scientific Figures Studio (<code>scientific-figures</code> V4)</b> — Upload local or cluster tables, apply curated journal palettes, interactively move or edit axes, labels, and vector elements, and export directly to <b>SVG, 300-DPI PNG, PPTX, or draw.io</b>.</sub>
</p>

---

<a id="architecture"></a>
## 🏗️ Supervised Execution Architecture

TRACE enforces **human-in-the-loop scientific accountability**: the agent plans, validates software/references, generates scripts, tracks cluster jobs, and collects real measured metrics — while **destructive actions, key biological parameters, and failed QC gates always pause for researcher approval**.

```mermaid
flowchart LR
    User["Researcher Workbench\nProjects · Tasks · Lab Notes"] --> Agent["AI Agent Layer\nDSH 0.3.0 · Native Multi-LLM"]
    Agent --> Gate{"Human Approval\n& QC Gate"}
    Gate -->|Approved| Run["Isolated Run Engine\nrun.json · step-NN.sh · Logs"]
    Run --> HPC["HPC Schedulers\nLSF · Slurm · PBS · Donau"]
    Run --> SFTP["Resilient SFTP &\nIn-App Report Preview"]
    Agent --> Studio["Figures Studio V4\nPython 3.12 · R · SVG/PPTX"]
    Agent --> BioHub["TRACE BioHub\n95+ Bio APIs & MCP"]
    HPC -->|Job Completion| Monitor["Background Job Monitor\nAuto-Resume Agent"]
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
<summary><b>🔬 Explore detailed scientific workflow &amp; pre-execution review diagrams</b></summary>
<br />
<p align="center">
  <img src="docs/figures/hpclaw_workflow_execution_integrated_en.png" alt="Workflow-driven HPC execution from validated inputs to auditable results" width="94%">
  <br />
  <sub>End-to-end controlled HPC execution: validated inputs, preflight checks, isolated run directories, scheduler monitoring, and auditable QC state in <code>run.json</code>.</sub>
</p>
<p align="center">
  <img src="docs/figures/preset_and_custom_workflows_en.png" alt="Preset and custom workflow definition sharing one auditable execution engine" width="94%">
  <br />
  <sub>Curated built-ins, BioSkills templates, and custom workflows authored from natural language, DOIs, or PDFs all share the same review and execution engine.</sub>
</p>
<p align="center">
  <img src="docs/figures/figure1c_human_review_atacseq_combined_en.png" alt="Human-supervised ATAC-seq workflow with pre-execution review" width="94%">
  <br />
  <sub>Pre-execution biological review: inspect parameters, reference genomes, compute estimates, and QC criteria before submitting downstream cluster jobs.</sub>
</p>
</details>

---

<a id="downloads"></a>
## 📦 Downloads — TRACE Lab `v2.4.6`

Self-contained desktop installers bundling **Electron, Node.js 24, DSH 0.3.0, Python 3.12, and R** — ready to run out of the box with zero local environment setup.

| Platform | Target Devices | Installer | Notes |
| --- | --- | --- | --- |
| **Windows 10 / 11 (x64)** | Standard Windows PCs | [TRACE-Lab-Setup-2.4.6-x64.exe](https://github.com/peacezha/TRACE/releases/download/v2.4.6/TRACE-Lab-Setup-2.4.6-x64.exe) | NSIS installer · in-app delta auto-updates |
| **macOS Apple Silicon** | M1 / M2 / M3 / M4 Macs | [TRACE-Lab-2.4.6-mac-arm64.dmg](https://github.com/peacezha/TRACE/releases/download/v2.4.6/TRACE-Lab-2.4.6-mac-arm64.dmg) | Universal Apple Silicon `.dmg` & `.zip` |
| **macOS Intel (x64)** | Intel-based Macs | [TRACE-Lab-2.4.6-mac-x64.dmg](https://github.com/peacezha/TRACE/releases/download/v2.4.6/TRACE-Lab-2.4.6-mac-x64.dmg) | Intel x86_64 `.dmg` & `.zip` |

> **Release Highlights (`v2.4.6`)**
> - **Real-Time DSH Session Cancellation**: Token-authenticated bridge SSE control stream (`GET /api/bridge/control/events`) invokes `agent.cancel(...)` inside the embedded DSH plugin for main and child agents on stop/timeout, plus a one-click **"Stop old task"** button in chat (cluster SSH & running jobs remain untouched).
> - **60-Minute Active Execution Window**: Active execution budget raised from 15 min → 60 min (120 min wall safety limit) so long multi-step omics analyses complete uninterrupted.
> - **In-App Cluster File Previews & Full-Stack Performance**: Click any cluster path (e.g. `/public/home/.../ANALYSIS_REPORT.md`) in chat to preview Markdown, code, tables, PDFs, HTML, and figures directly inside TRACE; includes smart Windows GPU acceleration, DSH idle sleep, durable context sync, auto-reconnect, and `scientific-figures` V4 plotting.
>
> All release assets and `SHA256SUMS.txt` checksums are available on the **[v2.4.6 Release Page](https://github.com/peacezha/TRACE/releases/tag/v2.4.6)**. macOS installers are currently unsigned — confirm the first-launch system prompt per the [macOS Guide](docs/MAC_WEB_DEPLOYMENT.md).

---

<a id="quick-start"></a>
## 🚀 Quick Start

1. **Install** the Windows `.exe` or macOS `.dmg` installer above.
2. **Connect Your Cluster**: Open **Compute → Add Cluster**, enter your institutional SSH credentials, verify the host fingerprint, and enable encrypted credential storage for silent auto-reconnect.
3. **Configure Your Model**: Open **Settings → AI Settings**, choose a provider (DeepSeek / DSH 0.3.0, OpenAI, Gemini, Grok, Kimi, or an OpenAI-compatible gateway) and enter your API key.
4. **Analyze Under Supervision**: Describe your task in chat or pick any of the **53 built-in workflows** — review parameters, references, generated scripts, and QC thresholds before approving execution.

---

<a id="security"></a>
## 🛡️ Supervision & Security Boundaries

TRACE is a **human-supervised research assistant**, never an unattended scientific oracle. Researchers remain responsible for verifying commands, reference builds, QC metrics, and biological conclusions (`DONE` alone never substitutes for scientific validation).

- **Zero Privilege Escalation**: Cluster permissions come strictly from each researcher's own SSH account; TRACE never bypasses institutional scheduler or filesystem controls.
- **Local-First Credentials**: SSH credentials and API keys are stored via OS-backed encrypted storage (`safeStorage` / AES-256-GCM) and never shared with external telemetry.
- **Self-Hosted Web Option**: For Linux servers, Docker (single trusted user) and multi-visitor Node.js web deployment guides are documented under [`docs/`](docs/MAC_WEB_DEPLOYMENT.md).

---

<a id="documentation"></a>
## 💻 Development & Documentation

```bash
git clone https://github.com/peacezha/TRACE.git
cd TRACE
npm ci
npm run dev      # Start local Express backend + Vite frontend
npm run lint     # TypeScript type-check (tsc --noEmit)
npm test         # Run unit & integration tests
```

<details>
<summary><b>🗂️ Repository layout &amp; technical guides</b></summary>
<br />

```text
TRACE/
├── README.md                          # English homepage (this file)
├── README.zh-CN.md                    # 简体中文主页
├── electron/                          # Electron main process, preload, encrypted store & updater
├── server/                            # Express backend: SSH/SFTP, schedulers, AI engines, DSH bridge & BioHub
├── src/                               # React 19 + TypeScript UI, Figures Studio & Workflow Runner
├── shared/                            # Shared types, workflow schemas, QC checks & turn clock
├── pipelines/ & workflows/            # Built-in ENCODE & multi-omics workflow definitions
├── skills/ lsf_skills/ donau_skills/  # Curated bioinformatics & HPC scheduler skill libraries
├── deploy/                            # Linux Docker & web deployment configs
├── scripts/                           # Packaging, smoke verification & release automation
└── docs/                              # Architecture docs, figures/, releases/ & archive/
```

- [Project Overview](docs/PROJECT_OVERVIEW.md)
- [Development Guide](docs/DEVELOPMENT_GUIDE.md)
- [Workflow Automation Conventions](docs/FLOW_AUTOMATION.md)
- [macOS Installation & Private Web Deployment](docs/MAC_WEB_DEPLOYMENT.md)
- [Public Web Deployment](docs/PUBLIC_WEB_DEPLOYMENT.md)
- [File Transfer & Remote Editing Workspace](docs/XFTP_WORKSPACE.md)
- [Historical Release Notes](docs/releases/)

</details>

---

<p align="center">
  <b>MIT License</b> © 2026 <a href="https://github.com/peacezha">peacezha</a> · Built with Electron, React 19, TypeScript &amp; Express
</p>
