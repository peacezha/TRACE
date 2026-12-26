---
name: hpc-disk-cleanup
description: 集群磁盘空间与配额排查清理技能。当集群目录写满、磁盘配额不足（Disk quota exceeded）或 inode 耗尽时，按「查配额 → 定位大目录 → 查找大文件 → 用户确认后安全迁移/清理」的可逆流程排查处理。
tags: [hpc, disk, quota, cleanup, storage, inode, du, find, 磁盘, 空间, 配额, 清理]
triggers: ["磁盘空间", "磁盘满了", "空间不足", "配额不足", "Disk quota exceeded", "quota", "diskquota", "清理磁盘", "大文件排查", "inode 满了"]
used_with: [ncpgr-data-manage]
solves: ["集群磁盘配额排查", "定位占用空间的大目录与大文件", "安全可逆清理临时与中间文件"]
---

# 集群磁盘空间排查与安全清理（HPC Disk Space Troubleshooting & Cleanup）

## 适用场景

当集群作业报错 `Disk quota exceeded`、`No space left on device`，或用户需要排查家目录/项目目录空间占用、清理中间产物时使用本技能。

## 安全原则

- **先只读排查，再请用户拍板**：未经用户明确确认，严禁删除任何文件或目录。
- **可逆优先**：优先把待清理目录/中间文件移入明确的临时/回收目录（如 `/tmp` 或带时间戳的 trash 目录），不要直接执行 `rm -rf`。
- **绝对禁区**：严禁删除原始输入数据目录、参考基因组/索引库、正在运行任务的 `RUN` 根目录或父目录，禁止使用未经核实的宽泛通配符。

## 标准排查与清理步骤

1. **查看配额与容量使用**
   ```bash
   quota -s 2>/dev/null || diskquota 2>/dev/null || df -h .
   ```
   同时留意块容量（space）与文件数（inode）两项配额。

2. **定位目标目录内占用最大的子目录**
   ```bash
   du -sh .[!.]* * 2>/dev/null | sort -rh | head -20
   ```

3. **查找超大单文件（可选，如 >2 GB 的未压缩 FASTQ/SAM/临时 BAM）**
   ```bash
   find . -type f -size +2G -exec ls -lh {} \; 2>/dev/null | head -20
   ```

4. **整理清理清单并向用户确认**
   - 汇总可释放空间、精确路径与风险等级（例如：已转 BAM 的 `.sam`、可重算的临时目录 `tmp/`、重复缓存）。
   - 使用 `ask_user` 让用户确认处理方式（推荐先 `mv <精确路径> /tmp/` 或压缩归档，明确授权后再执行精确删除）。
   - 操作完成后复查 `quota -s` / `du -sh` 验证实际释放量。
