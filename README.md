<p align="right">
  <a href="./README.md"><img src="https://img.shields.io/badge/语言-简体中文-0969da" alt="简体中文"></a>
  <a href="./README.en.md"><img src="https://img.shields.io/badge/Language-English-lightgrey" alt="English"></a>
</p>

<div align="center">

# TRACE

**有人监督的 HPC 与生物信息科研辅助工作台**

将 AI Agent、集群作业、文件传输与可复用分析流程集中在同一个工作台。

[![TRACE Lab](https://img.shields.io/badge/TRACE_Lab-v2.4.2-8250df)](https://github.com/peacezha/TRACE/releases/tag/v2.4.2)
[![TRACE Classic](https://img.shields.io/badge/TRACE_Classic-v0.5.18-0969da)](https://github.com/peacezha/TRACE/releases/tag/v0.5.18)
[![Platforms](https://img.shields.io/badge/Windows%20%C2%B7%20macOS%20%C2%B7%20Linux%20%C2%B7%20Web-supported-2ea44f)](https://github.com/peacezha/TRACE/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![Tests](https://github.com/peacezha/TRACE/actions/workflows/package-windows.yml/badge.svg)](https://github.com/peacezha/TRACE/actions/workflows/package-windows.yml)

**Windows 和 macOS 均提供直接安装的桌面软件，无需配置开发环境。**

[![TRACE Lab Windows](https://img.shields.io/badge/TRACE_Lab_v2.4.2_Windows-下载-0078D4?logo=windows&logoColor=white)](https://github.com/peacezha/TRACE/releases/download/v2.4.2/TRACE-Lab-Setup-2.4.2-x64.exe)
[![TRACE Lab macOS ARM64](https://img.shields.io/badge/TRACE_Lab_v2.4.2_macOS_Apple_Silicon-下载-24292F?logo=apple&logoColor=white)](https://github.com/peacezha/TRACE/releases/download/v2.4.2/TRACE-Lab-2.4.2-mac-arm64.dmg)
[![TRACE Lab macOS Intel](https://img.shields.io/badge/TRACE_Lab_v2.4.2_macOS_Intel-下载-57606a?logo=apple&logoColor=white)](https://github.com/peacezha/TRACE/releases/download/v2.4.2/TRACE-Lab-2.4.2-mac-x64.dmg)

**[TRACE Lab v2.4.2 全部下载](https://github.com/peacezha/TRACE/releases/tag/v2.4.2)** · [TRACE v0.5.18 稳定版](#trace-v0518-经典稳定版) · [功能介绍](#功能介绍) · [快速开始](#快速开始) · [部署文档](#开发与文档)

</div>

<p align="center">
  <img src="docs/figures/preset_and_custom_workflows_en.png" alt="TRACE 预置流程与自定义流程工作台" width="960">
</p>

## TRACE Lab v2.4.2 桌面直装版（最新推荐）

新一代项目/任务科研工作台，源码位于 [`feat/trace-lab-sync`](https://github.com/peacezha/TRACE/tree/feat/trace-lab-sync) 分支。采用独立安装标识与数据目录，**下载即用，可与原 TRACE v0.5.18 共存且互不影响**。

| 系统 | 适用设备 | 直接下载 |
| --- | --- | --- |
| Windows 10/11 x64 | 普通 Windows 电脑，安装包为 `.exe` | [下载 TRACE Lab v2.4.2 Windows 版](https://github.com/peacezha/TRACE/releases/download/v2.4.2/TRACE-Lab-Setup-2.4.2-x64.exe) |
| macOS Apple Silicon | M1、M2、M3、M4 等 ARM 芯片 Mac，安装包为 `.dmg` | [下载 TRACE Lab v2.4.2 Apple Silicon 版](https://github.com/peacezha/TRACE/releases/download/v2.4.2/TRACE-Lab-2.4.2-mac-arm64.dmg) |
| macOS Intel | Intel 芯片 Mac，安装包为 `.dmg` | [下载 TRACE Lab v2.4.2 Intel 版](https://github.com/peacezha/TRACE/releases/download/v2.4.2/TRACE-Lab-2.4.2-mac-x64.dmg) |

- **v2.4.2 新特性**：全面修复集群断线后无法自动重连与恢复的问题（新增 60s 持续后台恢复心跳、系统休眠唤醒 `powerMonitor` 与切回前台半开连接探测、纯密码瞬时认证抖动重试、TOTP 30s 防重放窗口对齐、SFTP 自动重建与终端/AI/DSH 全链路按需透明重连）；内置 [`firefly-hefeng/scientific-figures`](https://github.com/firefly-hefeng/scientific-figures)（V4 规范 + 8 套学术色卡 + 毫米级拼版，Windows 版内置 Python 3.12 + R 离线开箱即用）；内置智能体底座 `@deepseek-ai/dsh@0.3.0-rc.1`（Node 24.24.0，支持 `/compact`、`/goal`、`/office`、多模态识图与推理深度切换）；集成 95 个多物种联邦公共数据库、交互式多面板组合图工坊与 Windows 应用内在线更新。
- 校验文件（SHA-256）与归档包见 [Release v2.4.2](https://github.com/peacezha/TRACE/releases/tag/v2.4.2)。macOS 包**未经 Apple Developer ID 签名和公证**，首次打开需按系统提示确认。

## TRACE v0.5.18 经典稳定版

对应当前 `main` 分支源码；下载后按常规桌面软件方式安装或打开，**无需另装 Node.js，也无需先配置 Git、npm 等开发环境**。

| 系统 | 适用设备 | 直接下载 |
| --- | --- | --- |
| Windows 10/11 x64 | 普通 Windows 电脑，安装包为 `.exe` | [下载 Windows 安装程序](https://github.com/peacezha/TRACE/releases/download/v0.5.18/TRACE-Setup-0.5.18-x64.exe) |
| macOS Apple silicon | M1、M2、M3、M4 等 ARM 芯片 Mac，安装包为 `.dmg` | [下载 Apple silicon 版](https://github.com/peacezha/TRACE/releases/download/v0.5.18/TRACE-0.5.18-mac-arm64.dmg) |
| macOS Intel | Intel 芯片 Mac，安装包为 `.dmg` | [下载 Intel 版](https://github.com/peacezha/TRACE/releases/download/v0.5.18/TRACE-0.5.18-mac-x64.dmg) |

macOS 包**未经 Apple Developer ID 签名和公证**，首次打开需按系统提示确认，当前通过 Releases 手动更新。安装与部署说明见 [macOS / 私有网页指南](docs/MAC_WEB_DEPLOYMENT.md)。

## 网页部署版

| 版本 | 适用场景 | 下载 |
| --- | --- | --- |
| 私有网页 | Linux x64，Docker，单用户可信环境 | [TRACE-0.5.18-web-linux-x64.tar.gz](https://github.com/peacezha/TRACE/releases/download/v0.5.18/TRACE-0.5.18-web-linux-x64.tar.gz) |
| 公共网页 | Linux x64，Node.js/npm，多访客 | [TRACE-0.5.18-public-web-linux-x64-node20.tar.gz](https://github.com/peacezha/TRACE/releases/download/v0.5.18/TRACE-0.5.18-public-web-linux-x64-node20.tar.gz) |

两种网页包的部署方式和安全边界不同，请分别阅读 [私有网页](docs/MAC_WEB_DEPLOYMENT.md) 与 [公共网页](docs/PUBLIC_WEB_DEPLOYMENT.md) 指南。SHA-256 校验文件与历史版本见 [Releases](https://github.com/peacezha/TRACE/releases)。

## 功能介绍

TRACE 面向使用学术计算集群的科研人员：用自然语言辅助准备、提交和跟踪分析任务，同时保留命令审查、人工确认、QC 和可复现记录。

- **AI 科研助手**：对话式提问、命令与工具调用、结果整理、作业监控和断点恢复；关键操作保留人工确认，不把模型回答直接当作科学结论。
- **可复用分析流程**：内置 ENCODE 参考流程和 BioSkills，支持自定义流程、参数检查、流程资产部署、步骤状态、运行代码和 QC 记录。
- **学术集群作业**：通过 SSH 连接集群，支持 LSF、Slurm、PBS、Donau 等调度环境的作业提交、状态监控和日志查看，连接时校验主机指纹。
- **文件传输与远程编辑**：浏览本地和集群文件，进行双向传输、断点续传、远程文本编辑，并在文件工作区定位流程产物。
- **科研数据与报告**：查询公共生物数据资源，集中查看流程日志、QC 指标、图表和报告，保留可追溯的执行记录。
- **桌面与网页协同**：Windows/macOS 桌面端提供原生文件和系统能力；网页端便于服务器部署，公共网页按访客隔离集群连接。

## 快速开始

1. 下载上方 Windows 或 macOS 直装版，或按部署指南启动网页服务。
2. 使用自己的集群 SSH 账号连接，核对并接受主机指纹；配置自己的模型 API 地址与 API Key。
3. 从流程库选择流程，检查输入数据、软件、参考数据和参数，再确认执行。
4. 持续监督命令、作业与资源消耗；完成后检查日志、QC 和产物，不以 `DONE` 替代科学验收。

## 支持矩阵

| 形态 | 平台与运行时 | 使用边界 |
| --- | --- | --- |
| Windows 桌面 | Windows 10/11 x64 | 当前系统用户；本地文件与命令具有桌面应用权限 |
| macOS 桌面 | Apple silicon / Intel | 未签名、未公证；手动下载更新 |
| 私有网页 | Linux x64；Docker Engine + Compose 插件 | **单用户、单实例**；不可提供给不互信用户 |
| 公共网页 | Linux x64；Node.js 20.19.5+ 与 npm | 多访客；用户自带集群账号和 API Key，无统一网站口令 |

## 安全边界

TRACE 是**有人监督的科研辅助工具**，不是无人值守的科学结论生成器。用户须审查命令、流程来源、输入、参考数据、QC 与最终结果。

- 集群权限来自用户自己的 SSH 账号；TRACE 不绕过集群授权，也不提供通用命令沙箱。
- 私有网页可执行部署容器内的本地操作，仅限可信单用户；公共网页禁用部署机本地文件/命令和 DSH。
- 网页后端执行请求时需要接触凭据。公共网页的个人状态保存在用户集群中，其文件权限不能防住集群管理员或网站运维方。
- 公网部署必须使用 HTTPS、限制后端端口并妥善备份；不要把网页服务直接暴露为明文 HTTP。

## 开发与文档

```bash
npm ci
npm run dev
npm run lint
npm test
```

CI 使用 Node.js 22.17.1 构建桌面安装包。技术栈为 Electron、React、TypeScript 与 Express。

- [开发总说明](docs/DEVELOPMENT_GUIDE.md)
- [macOS 安装与私有网页 Docker 部署](docs/MAC_WEB_DEPLOYMENT.md)
- [公共网页 npm 部署](docs/PUBLIC_WEB_DEPLOYMENT.md)
- [流程自动化约定](docs/FLOW_AUTOMATION.md)

## License

[MIT](LICENSE) © 2026 peacezha
