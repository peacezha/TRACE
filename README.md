<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/Language-English-0969da?style=for-the-badge" alt="English"></a>
  <a href="./README.zh-CN.md"><img src="https://img.shields.io/badge/%E8%AF%AD%E8%A8%80-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-6e7781?style=for-the-badge" alt="简体中文"></a>
</p>

<div align="center">

# TRACE

### An AI-Native, Human-Supervised HPC & Bioinformatics Research Workbench

Bring conversational AI agents, reproducible omics workflows, HPC job schedulers, resilient file transfers, multi-species biological databases, and publication-grade figure design into one unified desktop & web workspace.

[![TRACE Lab Latest](https://img.shields.io/badge/TRACE_Lab-v2.4.6-8250df?style=flat-square)](https://github.com/peacezha/TRACE/releases/tag/v2.4.6)
[![TRACE Classic](https://img.shields.io/badge/TRACE_Classic-v0.5.18-0969da?style=flat-square)](https://github.com/peacezha/TRACE/releases/tag/v0.5.18)
[![Platforms](https://img.shields.io/badge/Windows%20%C2%B7%20macOS%20%C2%B7%20Linux%20%C2%B7%20Web-supported-2ea44f?style=flat-square)](https://github.com/peacezha/TRACE/releases)
[![Workflows](https://img.shields.io/badge/Built--in_Workflows-53-1f883d?style=flat-square)](#workflows)
[![BioHub APIs](https://img.shields.io/badge/Public_Bio_APIs-95-0a7ea4?style=flat-square)](#biohub)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg?style=flat-square)](LICENSE)
[![Windows CI](https://github.com/peacezha/TRACE/actions/workflows/package-windows.yml/badge.svg)](https://github.com/peacezha/TRACE/actions/workflows/package-windows.yml)

<br />

**Ready-to-install desktop applications for Windows and macOS — bundled with Python 3.12, R, and DSH runtimes. No local development environment required.**

[![Download Windows x64](https://img.shields.io/badge/Windows_x64-TRACE_Lab_v2.4.6-0078D4?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/peacezha/TRACE/releases/download/v2.4.6/TRACE-Lab-Setup-2.4.6-x64.exe)
[![Download macOS Apple Silicon](https://img.shields.io/badge/macOS_Apple_Silicon-TRACE_Lab_v2.4.6-24292F?style=for-the-badge&logo=apple&logoColor=white)](https://github.com/peacezha/TRACE/releases/download/v2.4.6/TRACE-Lab-2.4.6-mac-arm64.dmg)
[![Download macOS Intel](https://img.shields.io/badge/macOS_Intel-TRACE_Lab_v2.4.6-57606a?style=for-the-badge&logo=apple&logoColor=white)](https://github.com/peacezha/TRACE/releases/download/v2.4.6/TRACE-Lab-2.4.6-mac-x64.dmg)

[Downloads](#downloads) · [Architecture](#architecture) · [Feature Tour](#feature-tour) · [Quick Start](#quick-start) · [Security Boundaries](#security) · [Documentation](#documentation)

</div>

<p align="center">
  <img src="docs/figures/trace-lab-workspace.png" alt="TRACE Lab unified research workbench" width="960">
  <br />
  <em>TRACE Lab project-and-task research workspace: unified AI chat, live task checklist, cluster compute selector, result browser, and Markdown lab notebook.</em>
</p>

---

## ✨ Highlights

| Pillar | What TRACE Delivers |
| --- | --- |
| **🤖 Dual-Engine AI Research Assistant** | Combines the embedded **DSH 0.3.0** agent harness (real-time session cancel, `/plan`, `/goal`, `/compact`, subagents, multimodal image input) with TRACE's native multi-provider engine (DeepSeek, OpenAI, Gemini, Grok, Moonshot/Kimi, Kimi Code OAuth, custom OpenAI-compatible APIs). |
| **🧬 53+ Supervised Bioinformatics Workflows** | Built-in ENCODE-aligned & BioSkills workflows covering RNA-seq, ATAC-seq, ChIP-seq, DAP-seq, Hi-C, WGS/WES, GWAS, CNV, genome assembly, and custom natural-language/DOI/PDF workflow authoring — each run isolated in its own directory with editable `step-NN.sh` scripts and mandatory QC gates. |
| **🖥️ Academic HPC Scheduler Integration** | Native SSH + SFTP with host-fingerprint verification, auto-reconnect after sleep/VPN drops, 2FA/TOTP support, job submission/monitoring across **LSF, Slurm, PBS, and Donau**, and automatic agent wake-up upon job completion. |
| **📊 Scientific Figures Studio (`scientific-figures V4`)** | Bundled Python 3.12 + R scientific plotting environments with curated Nature/Science/Cell palettes, editable multi-layer vector canvas, multi-panel assembly, and one-click **SVG / PNG / PPTX / draw.io** export. |
| **🌐 TRACE BioHub (95+ Public Databases)** | Federated multi-species query across **Wheat, Rice, Maize/Soybean, Arabidopsis, Human/Clinical, Model Animals, Livestock, and Microbes** (NCBI, Ensembl, UniProt, KEGG, Reactome, STRING, RCSB PDB, ChEMBL, PubChem, Europe PMC, OpenAlex, WheatOmics, etc.) plus custom MCP extensions. |
| **📁 Resilient Transfers & In-App Preview** | Dual-pane local/cluster file browser with resumable SFTP transfers, inline remote text/code editing, and direct in-app preview of cluster Markdown reports, TSV/CSV tables, PDFs, HTML reports, and plots from chat links. |

---

<a id="architecture"></a>
## 🏗️ Architecture & Supervised Execution

TRACE is designed around **human-in-the-loop scientific accountability**: the AI plans, prepares scripts, runs preflight checks, submits scheduler jobs, and collects real metrics — while **destructive actions, biological parameters, and failed QC gates always require explicit researcher review**.

```mermaid
flowchart LR
    User["Researcher Workbench\n(Projects · Tasks · Notes)"] --> Agent["AI Agent Layer\n(DSH 0.3.0 + Native Multi-LLM)"]
    Agent --> Gate{"Human Approval\n& QC Gate"}
    Gate -->|Approved| Exec["Isolated Run Engine\n(run.json · step-NN.sh · Logs)"]
    Exec --> HPC["HPC Schedulers\n(LSF · Slurm · PBS · Donau)"]
    Exec --> SFTP["Resilient SFTP &\nIn-App File Preview"]
    Agent --> Studio["Scientific Figures Studio\n(Python 3.12 · R · SVG/PPTX)"]
    Agent --> BioHub["TRACE BioHub\n(95+ Multi-Species APIs & MCP)"]
    HPC -->|Job Completion Event| Watch["Background Job Monitor\n& Auto-Resume"]
    Watch --> Agent
```

<p align="center">
  <img src="docs/figures/hpclaw_workflow_execution_integrated_en.png" alt="Workflow-driven HPC execution architecture" width="940">
  <br />
  <em>End-to-end controlled HPC execution: validated inputs, preflight checks, isolated run directories, scheduler monitoring, and auditable QC evidence stored in <code>run.json</code>.</em>
</p>

---

<a id="feature-tour"></a>
## 🖼️ Feature Tour

<a id="workflows"></a>
### 1. Reusable Supervised Workflows

Browse **53 curated & BioSkills workflows** by domain, inspect isolated workspace paths (`~/trace_lab_flows/...`), verify cluster software & reference genomes on demand, and edit every generated shell script before submission.

<p align="center">
  <img src="docs/figures/trace-lab-workflows.png" alt="TRACE Lab Workflow Runner with 53 built-in bioinformatics workflows" width="940">
</p>

<details>
<summary><b>View workflow authoring & human-supervised ATAC-seq review diagrams</b></summary>
<br />
<p align="center">
  <img src="docs/figures/preset_and_custom_workflows_en.png" alt="Preset and custom workflow definition and shared execution engine" width="920">
  <br />
  <em>Built-in templates, BioSkills, and custom workflows drafted from natural language, DOIs, PDFs, or existing code all share one auditable execution engine.</em>
</p>
<p align="center">
  <img src="docs/figures/figure1c_human_review_atacseq_combined_en.png" alt="Human-supervised ATAC-seq workflow and pre-execution review" width="920">
  <br />
  <em>Pre-execution scientific review: researchers inspect biological parameters, reference genomes, compute estimates, and QC thresholds before jobs run.</em>
</p>
</details>

<a id="biohub"></a>
### 2. Multi-Species Biological Databases (`TRACE BioHub`)

Search **95 integrated public biological data services** filtered by species group or topic (genes, proteins & 3D structures, pathways, compounds, variants, literature, and crop/plant/microbe resources), inspect interactive charts, and send filtered datasets straight to the Figure Studio.

<p align="center">
  <img src="docs/figures/trace-lab-databases.png" alt="TRACE BioHub multi-species bioinformatics databases" width="940">
</p>

### 3. Publication-Grade Scientific Figures Studio

Built on **`scientific-figures` V4** with bundled Python 3.12 (`matplotlib`, `seaborn`, `pymupdf`, `lxml`, `reportlab`) and R runtimes. Generate data-driven plots, graphical abstracts, and multi-panel plates where individual axes, points, labels, and vector shapes remain editable on an interactive canvas, then export to **SVG, 300-DPI PNG, PPTX, or draw.io**.

<p align="center">
  <img src="docs/figures/trace-lab-figures.png" alt="TRACE Lab Scientific Figures Studio" width="940">
</p>

---

<a id="downloads"></a>
## 📦 Downloads

### TRACE Lab v2.4.6 Desktop Installers (Latest, Recommended)

Built from the [`feat/trace-lab-sync`](https://github.com/peacezha/TRACE/tree/feat/trace-lab-sync) branch with an independent app identifier and data directory — **installs side-by-side cleanly without affecting TRACE Classic `v0.5.18`**.

| Platform | Target Devices | Direct Download |
| --- | --- | --- |
| **Windows 10/11 x64** | Standard Windows PCs (`.exe` NSIS installer with in-app delta auto-updates) | [TRACE-Lab-Setup-2.4.6-x64.exe](https://github.com/peacezha/TRACE/releases/download/v2.4.6/TRACE-Lab-Setup-2.4.6-x64.exe) |
| **macOS Apple Silicon** | M1 / M2 / M3 / M4 ARM Macs (`.dmg`) | [TRACE-Lab-2.4.6-mac-arm64.dmg](https://github.com/peacezha/TRACE/releases/download/v2.4.6/TRACE-Lab-2.4.6-mac-arm64.dmg) |
| **macOS Intel** | x86_64 Intel Macs (`.dmg`) | [TRACE-Lab-2.4.6-mac-x64.dmg](https://github.com/peacezha/TRACE/releases/download/v2.4.6/TRACE-Lab-2.4.6-mac-x64.dmg) |

> **What's new in `v2.4.6`:**
> - **Real-time DSH session cancellation**: Token-authenticated bridge SSE control stream (`GET /api/bridge/control/events`) invokes `agent.cancel(...)` directly inside the embedded DSH 0.3.0 plugin for main and child agents, eliminating ghost background turns on stop/timeout; includes a one-click **"Stop old task"** recovery button in chat without touching SSH or cluster jobs.
> - **Extended active-run limits**: Active execution deadline raised from 15 min → 60 min (120 min total wall safety ceiling) so long active multi-step analyses finish smoothly.
> - **In-app cluster file previews & full-stack performance**: Clicking POSIX cluster paths (`/public/home/.../ANALYSIS_REPORT.md`) in chat opens TRACE's built-in `FilePreview` modal directly; includes smart Windows GPU acceleration, DSH idle sleep, durable DSH context & `/plan` planning, cluster conversation sync, auto-reconnect, and `scientific-figures` V4 plotting.

> **macOS note:** macOS packages are not Apple Developer ID signed or notarized; confirm the system prompt on first launch. See the [macOS & Private Web Guide](docs/MAC_WEB_DEPLOYMENT.md).

<details>
<summary><b>TRACE Classic v0.5.18 (Stable) & Linux Web Deployment Packages</b></summary>
<br />

| Edition | Platform / Runtime | Download |
| --- | --- | --- |
| TRACE Classic Windows | Windows 10/11 x64 (`.exe`) | [TRACE-Setup-0.5.18-x64.exe](https://github.com/peacezha/TRACE/releases/download/v0.5.18/TRACE-Setup-0.5.18-x64.exe) |
| TRACE Classic macOS ARM64 | Apple Silicon Macs (`.dmg`) | [TRACE-0.5.18-mac-arm64.dmg](https://github.com/peacezha/TRACE/releases/download/v0.5.18/TRACE-0.5.18-mac-arm64.dmg) |
| TRACE Classic macOS Intel | Intel Macs (`.dmg`) | [TRACE-0.5.18-mac-x64.dmg](https://github.com/peacezha/TRACE/releases/download/v0.5.18/TRACE-0.5.18-mac-x64.dmg) |
| Private Web | Linux x64 · Docker Compose (single trusted user) | [TRACE-0.5.18-web-linux-x64.tar.gz](https://github.com/peacezha/TRACE/releases/download/v0.5.18/TRACE-0.5.18-web-linux-x64.tar.gz) |
| Public Web | Linux x64 · Node.js 20.19.5+ / npm (multi-visitor isolated) | [TRACE-0.5.18-public-web-linux-x64-node20.tar.gz](https://github.com/peacezha/TRACE/releases/download/v0.5.18/TRACE-0.5.18-public-web-linux-x64-node20.tar.gz) |

Read the [Private Web](docs/MAC_WEB_DEPLOYMENT.md) and [Public Web](docs/PUBLIC_WEB_DEPLOYMENT.md) deployment guides before hosting. Checksums (`SHA256SUMS.txt`) and all historical releases are available on [GitHub Releases](https://github.com/peacezha/TRACE/releases).

</details>

---

<a id="quick-start"></a>
## 🚀 Quick Start

1. **Install** the Windows or macOS desktop package above (or deploy a web package on Linux).
2. **Connect Compute**: Open **Compute → Add Cluster**, enter your institutional SSH credentials, verify and trust the host fingerprint, and save credentials locally (OS keychain / encrypted storage) for one-click auto-reconnect.
3. **Configure AI**: Open **Settings → AI Settings**, select your preferred model provider (DeepSeek / DSH 0.3.0, OpenAI, Gemini, Grok, Kimi, or OpenAI-compatible gateway) and enter your API key.
4. **Run & Supervise**: Describe an analysis task in chat or pick one of the **53 built-in workflows** — review inputs, reference data, scripts, and QC thresholds, approve execution, and inspect live jobs, logs, and interactive previews in one workspace.

---

<a id="security"></a>
## 🛡️ Support Matrix & Security Boundaries

| Deployment Form | Platform & Runtime | Operating Boundary |
| --- | --- | --- |
| **Windows Desktop** | Windows 10/11 x64 | Runs as current OS user; local files/commands inherit desktop app permissions; supports delta auto-updates |
| **macOS Desktop** | Apple Silicon / Intel | Unsigned/unnotarized `.dmg` & `.zip`; manual updates via Releases |
| **Private Web** | Linux x64 · Docker Engine + Compose | **Single trusted user, single instance** inside container |
| **Public Web** | Linux x64 · Node.js 20.19.5+ | Multi-visitor; users provide own SSH accounts & API keys; host local files, local commands, and DSH are disabled |

TRACE is a **supervised research assistant**, not an unattended scientific oracle. Researchers must review commands, workflow provenance, reference genomes, QC metrics, and final biological conclusions (`DONE` is not a substitute for scientific validation).

- Cluster privileges come strictly from each user's own SSH account; TRACE never bypasses institutional cluster authorization.
- Public web deployments must run behind HTTPS with restricted backend ports and regular backups.

---

## 🗂️ Repository Structure

```text
TRACE/
├── README.md                  # English overview (this file)
├── README.zh-CN.md            # 简体中文说明
├── electron/                  # Electron main process, preload, encrypted secret store & updater
├── server/                    # Express backend: SSH/SFTP, schedulers, AI engines, DSH bridge, BioHub APIs
├── src/                       # React + TypeScript frontend workbench, Figure Studio & workflow UI
├── shared/                    # Shared types, workflow schemas, QC logic & turn clock
├── pipelines/ & workflows/    # Built-in ENCODE-aligned & multi-omics workflow definitions
├── skills/ lsf_skills/ donau_skills/  # Curated bioinformatics & HPC scheduler skills
├── deploy/                    # Docker & web deployment templates
├── scripts/                   # Build, packaging, smoke verification & release scripts
└── docs/                      # Architecture, deployment guides, figures/, releases/ & archive/
```

---

<a id="documentation"></a>
## 💻 Development & Documentation

```bash
npm ci
npm run dev      # Start local development server + frontend
npm run lint     # TypeScript type-check (tsc --noEmit)
npm test         # Run unit & integration test suite
```

Built with **Electron, React 19, TypeScript, Express, Vite, and Vitest**.

- [Project Overview](docs/PROJECT_OVERVIEW.md)
- [Development Guide](docs/DEVELOPMENT_GUIDE.md)
- [Workflow Automation Conventions](docs/FLOW_AUTOMATION.md)
- [macOS Installation & Private Web Docker Deployment](docs/MAC_WEB_DEPLOYMENT.md)
- [Public Web npm Deployment](docs/PUBLIC_WEB_DEPLOYMENT.md)
- [File Transfer & Remote Editing Workspace](docs/XFTP_WORKSPACE.md)
- [Historical Release Notes](docs/releases/)

---

## 📄 License

[MIT](LICENSE) © 2026 peacezha
