---
name: hpc-job-troubleshooting
description: 集群作业排障与状态诊断技能。当 HPC 作业（LSF/Slurm/PBS/Donau）失败（EXIT/FAILED）、卡住、长时间排队（PEND）或被挂起（SSUSP/USUSP）时，按「实时状态 → 作业历史 → 实时输出 → 资源核算 → 明确结论」的标准只读排查路径定位原因，并给出针对性修复或重投建议。
tags: [hpc, lsf, slurm, job, troubleshoot, bjobs, bhist, bpeek, bacct, squeue, sacct, 作业, 排查, 报错, 排障]
triggers: ["作业排查", "作业失败", "作业报错", "作业卡住", "作业挂起", "bjobs", "bhist", "bpeek", "bacct", "EXIT", "PEND", "SSUSP", "为什么失败", "作业状态"]
used_with: [lsf-ncpgr, lsf-memory-scaling]
solves: ["HPC 作业失败原因定位", "作业长时间排队诊断", "作业挂起与资源超限核查"]
---

# 集群作业排查（HPC Job Troubleshooting）

## 适用场景

当用户提供作业号（Job ID）或反馈集群任务失败（`EXIT`/`FAILED`）、长时间排队（`PEND`）、挂起（`SSUSP`/`USUSP`/`PSUSP`）或疑似卡住时，使用本技能按固定只读步骤定位真实原因。

## 排查原则

- **只读查证优先**：只针对目标 Job ID 查询调度器真实状态、历史和日志，不做全目录扫描或无关盘点。
- **以当前调度器输出为准**：历史提交回执（`Job <id> is submitted`、`*.submit.txt`）不代表作业仍在运行；查不到活动作业时必须继续核查历史记录。
- **不凭单一信号臆断**：`SSUSP`、`EXIT 137`、`Killed` 不能单独直接断定 OOM，需结合 `bjobs -l`/`bhist -l`/`bacct -l` 及 stderr 日志核实。

## 标准排查步骤

### LSF 集群

1. **查询当前作业状态**
   ```bash
   bjobs -l <JOBID> 2>&1
   ```
   若提示 `Job <JOBID> is not found`，说明作业可能已离开活动队列，继续下一步查历史。

2. **查询作业历史**
   ```bash
   bhist -l <JOBID> 2>&1 | head -160
   ```
   重点核对状态变迁（`PEND` → `RUN` → `DONE`/`EXIT`）、挂起原因（`PENDING REASONS` / `SUSPEND REASONS`）与退出信号（如 `TERM_MEMLIMIT`、`TERM_RUNLIMIT`、`Exited with exit code N`）。

3. **读取调度器实时输出（活动作业可选）**
   ```bash
   bpeek <JOBID> 2>&1 | tail -80
   ```
   仅直接从 LSF 读取当前标准输出/错误，不盲搜用户目录。

4. **读取作业资源核算（已结束作业可选）**
   ```bash
   bacct -l <JOBID> 2>&1 | head -180
   ```
   核对实际峰值内存（`MAX MEM`）、CPU 耗时、壁钟时间与退出码。

### Slurm 集群（对应命令）

1. 当前队列：`squeue -j <JOBID> -l`、`scontrol show job <JOBID>`
2. 历史与资源核算：`sacct -j <JOBID> --format=JobID,JobName,State,ExitCode,Elapsed,MaxRSS,ReqMem,AllocCPUS,NodeList`

## 输出结论规范

仅基于上述真实命令输出，明确归类当前状态：
- **运行中（RUN）** / **排队中（PEND，附具体排队原因）** / **挂起（SSUSP/USUSP，附原因）** / **正常结束（DONE/COMPLETED）** / **退出失败（EXIT/FAILED，附确切退出码、错误行与资源瓶颈）** / **作业号不存在**。
- 若确认为内存超限（`TERM_MEMLIMIT`/OOM），配合 `lsf-memory-scaling` 给出调整核数/队列的具体建议，征得用户确认后再修改脚本并重投。
