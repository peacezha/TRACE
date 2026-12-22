/** Exact interface text for cluster access, jobs and transfers. */
export const computeCopy: Record<string, string> = {

  // ClusterConsole
  "集群连接已断开": "Cluster disconnected",
  "正在自动重连…": "Reconnecting automatically…",
  "连接已断开": "Disconnected",
  "正在重连…": "Reconnecting…",
  "输入验证码重连": "Reconnect with code",
  "立即重连": "Reconnect now",
  "计算视图": "Compute view",
  "终端": "Terminal",
  "退出并断开当前集群连接": "Sign out and disconnect from this cluster",
  "退出集群": "Disconnect",
  "实时运行概览：": "Live activity",
  "暂无进行中的分析任务": "No analyses in progress",
  "排队": "Queued",
  "合计": "Total",
  "运行 /": "running /",
  "当前本地运行中的任务 (": "Local tasks in progress (",

  // ClusterFileTree
  "目录读取失败": "Could not read directory",
  "目标路径不在当前根目录（家目录）下": "The path is outside your home directory",
  "路径不存在或不可访问": "Path not found or inaccessible",
  "粘贴失败": "Paste failed",
  "重命名失败": "Rename failed",
  "删除失败": "Deletion failed",
  "下载失败": "Download failed",
  "刷新文件树": "Refresh file tree",
  "输入路径，回车跳转": "Enter a path and press Enter",
  "跳转到输入的路径": "Go to this path",
  "跳转": "Go",
  "远程文件树": "Remote file tree",

  // ClusterJobConfigEditor
  "默认分区 (Partition)": "Default partition",
  "默认队列 (Queue)": "Default queue",
  "默认队列 / 分区": "Default queue / partition",
  "如 compute、cpu、gpu": "e.g. compute, cpu, gpu",
  "如 normal、bio、fat": "e.g. normal, bio, fat",
  "如 arm、x86、npu": "e.g. arm, x86, npu",
  "如 batch、workq": "e.g. batch, workq",
  "留空则按集群探测结果自动选择": "Leave blank to use the detected cluster settings",
  "计费账号 (--account)": "Billing account (--account)",
  "项目组 (-P)": "Project group (-P)",
  "计费账号 (-A)": "Billing account (-A)",
  "如 gpu:1 或 gpu:a100:1": "e.g. gpu:1 or gpu:a100:1",
  "如 npu=1 或 gpu=1": "e.g. npu=1 or gpu=1",
  "如 num=1:mode=exclusive_process": "e.g. num=1:mode=exclusive_process",
  "如 ngpus=1": "e.g. ngpus=1",
  "如 gpu:1（无加速卡可留空）": "e.g. gpu:1 (leave blank for CPU only)",
  "如 24:00 (HH:MM)": "e.g. 24:00 (HH:MM)",
  "如 24:00:00": "e.g. 24:00:00",
  "集群场景优化预设": "Cluster presets",
  "恢复为智能自动适配": "Restore automatic detection",
  "重置默认": "Reset to defaults",
  "集群实时探测画像": "Detected cluster resources",
  "登录节点": "Login node",
  "核": "cores",
  "检测到 GPU/NPU": "GPU/NPU detected",
  "支持 module load": "Supports module load",
  "无 module（走直装）": "No modules (direct install)",
  "包管理：": "Package manager:",
  "分区": "partition",
  "作业调度系统": "Job scheduler",
  "集群任务调度系统": "Cluster job scheduler",
  "默认并发线程数（OMP / 生信工具线程上限）": "Default thread limit for OpenMP and bioinformatics tools",
  "如 8": "e.g. 8",
  "无调度器服务器将使用": "Servers without a scheduler use",
  "后台运行长任务，并按上述线程数约束并发。": "to run long jobs in the background with the thread limit above.",
  "选填，部分超算必填": "Optional, required by some clusters",
  "默认核数": "Default cores",
  "如 8 / 16": "e.g. 8 / 16",
  "默认内存": "Default memory",
  "如 32G / 64G": "e.g. 32G / 64G",
  "默认限时": "Default time limit",
  "选填，如 normal / high": "Optional, e.g. normal / high",
  "加速卡资源 (GPU / NPU)": "Accelerators (GPU / NPU)",
  "单节点约束": "Use a single node",
  "（防多线程跨节点降速）": " (avoids slowdowns across nodes)",
  "指定队列时自动附加": "When a queue is specified, append",
  "（多瑙必需，防作业挂起）": " (required by Donau to prevent stalled jobs)",
  "高级设置（环境初始化 / 工作目录 / 自定义指令）": "Advanced settings (environment, working directory and directives)",
  "作业环境初始化命令（每行一条，自动注入作业脚本开头）": "Environment commands (one per line, added to the start of the job script)",
  "如:\nmodule load bwa samtools\nsource ~/miniconda3/etc/profile.d/conda.sh && conda activate bio": "Example:\nmodule load bwa samtools\nsource ~/miniconda3/etc/profile.d/conda.sh && conda activate bio",
  "默认项目工作目录（选填）": "Default project working directory (optional)",
  "如 /scratch/username/workspace": "e.g. /scratch/username/workspace",
  "额外自定义调度指令（每行一条）": "Extra scheduler directives (one per line)",
  "如 #SBATCH --exclusive": "e.g. #SBATCH --exclusive",
  "如 #BSUB -R \"select[avx512]\"": "e.g. #BSUB -R \"select[avx512]\"",
  "如 #PBS -V": "e.g. #PBS -V",
  "收起作业脚本头预览": "Hide script header preview",
  "预览生成的作业脚本头": "Preview generated script header",

  // ClusterJobStatusBar
  "后台进程": "Background processes",
  "调度器未知": "Unknown scheduler",
  "获取集群任务失败": "Could not load cluster jobs",
  "集群任务": "Cluster jobs",
  "未连接计算资源": "No compute resource connected",
  "配置计算资源": "Configure compute resources",
  "集群监控": "Cluster monitor",
  "当前集群": "Current cluster",
  "作业结束后将自动验证输出并续跑原对话": "When the job finishes, verify the output and resume the original conversation automatically",
  "自动续跑监控": "Auto-resume monitor",
  "刷新失败：": "Refresh failed: ",
  "当前没有运行或排队任务": "No running or queued jobs",
  "· 完成后自动续跑": "· Resume automatically when finished",
  "立即触发一次后台作业完成检测": "Check now for completed background jobs",
  "立即检测": "Check now",
  "刷新集群任务": "Refresh cluster jobs",
  "详情": "Details",
  "正在自动续跑…": "Resuming automatically…",
  "本对话 · 完成后自动续跑": "This conversation · Auto-resume enabled",
  "监控中 · 完成后自动续跑": "Monitoring · Auto-resume enabled",
  "定位对话": "Go to conversation",
  "若作业已结束，手动立即触发 AI 验收并继续后续步骤": "If the job is complete, ask AI to verify the results and continue now",
  "立即续跑": "Resume now",
  "取消该作业的自动续跑监控": "Stop monitoring this job for automatic resumption",
  "个监控作业": "monitored jobs",

  // ComputeBackendDrawer
  "关闭算力后台": "Close compute resources",
  "算力后台": "Compute resources",
  "当前目标：": "Current target: ",
  "尚未连接集群": "No cluster connected",
  "本地执行": "Local execution",
  "执行目标": "Execution target",
  "切换目标不会切换或清空当前对话": "Switching targets keeps your current conversation",
  "输入动态验证码以恢复连接": "Enter a verification code to reconnect",
  "立即手动重连该集群": "Reconnect this cluster now",
  "验证码重连": "Use code",
  "重连": "Reconnect",
  "退出并移除该计算资源连接": "Disconnect and remove this compute resource",
  "退出": "Sign out",
  "打开终端": "Open terminal",

  // DetectedFilesStrip
  "点击在软件内预览文件": "Preview this file in the app",
  "预览文件": "Preview file",

  // JobsPanel
  "无调度器": "No scheduler",
  "Server酱（微信推送）": "ServerChan (WeChat)",
  "PushPlus（微信推送）": "PushPlus (WeChat)",
  "企业微信群机器人": "WeCom group bot",
  "飞书群机器人": "Feishu group bot",
  "邮件（SMTP）": "Email (SMTP)",
  "获取作业失败": "Could not load jobs",
  "调度器切换失败，请重试": "Could not switch schedulers. Please try again.",
  "已保存并同步到 AI 引擎与正式流程": "Saved and synced with AI and saved workflows",
  "保存失败": "Save failed",
  "探测失败，请确认集群连接正常": "Detection failed. Check your cluster connection.",
  "发送失败": "Could not send message",
  "当前作业": "Active jobs",
  "完成记录": "Completed jobs",
  "任务配置": "Job settings",
  "刷新作业监控": "Refresh job monitor",
  "关闭作业监控": "Close job monitor",
  "返回终端": "Back to terminal",
  "监控类别": "Monitor views",
  "运行中 ·": "running ·",
  "排队中": "queued",
  "筛选监控列表": "Filter list",
  "搜索命令或 PID": "Search by command or PID",
  "搜索作业名、编号或队列": "Search by job name, ID or queue",
  "当前集群任务优化配置": "Job settings for this cluster",
  "按当前集群独立保存，AI 提交作业与正式流程均默认遵循此配置": "Settings are saved per cluster and apply to jobs submitted by AI and saved workflows.",
  "实时探测当前集群的可用队列/分区、账号与硬件能力": "Check available queues, partitions, accounts and hardware on this cluster",
  "一键探测队列与环境": "Detect queues and environment",
  "正在读取通知设置…": "Loading notification settings…",
  "无法读取通知设置，请刷新。": "Could not load notification settings. Refresh to try again.",
  "SendKey（sct.ftqq.com 登录后获取）": "SendKey (sign in at sct.ftqq.com)",
  "SCU 或 sctp 开头": "Starts with SCU or sctp",
  "Token（pushplus.plus 获取）": "Token (from pushplus.plus)",
  "群机器人 Webhook 地址": "Group bot webhook URL",
  "飞书机器人 Webhook 地址": "Feishu bot webhook URL",
  "SMTP 服务器": "SMTP server",
  "立即检测完成": "Check for completed jobs",
  "正在自动验收并续跑…": "Verifying and resuming automatically…",
  "完成后自动续跑原对话": "Resume the original conversation when finished",
  "取消监控": "Stop monitoring",
  "状态": "Status",
  "· 自动续跑监控中": "· Auto-resume enabled",
  "正在读取作业…": "Loading jobs…",
  "作业数据暂不可用": "Job data temporarily unavailable",
  "没有匹配的作业": "No matching jobs",
  "进程 / PID": "Process / PID",
  "用时": "Elapsed",
  "CPU / 内存": "CPU / Memory",
  "正在读取进程…": "Loading processes…",
  "进程数据暂不可用": "Process data temporarily unavailable",
  "没有匹配的进程": "No matching processes",
  "正在读取完成记录…": "Loading completed jobs…",
  "没有匹配的完成记录": "No matching completed jobs",

  // LoginForm
  "连接集群存储": "Connect cluster storage",
  "仅挂载远程文件目录，不切换当前计算目标": "Mount remote storage and keep the current compute target",
  "关闭集群存储登录": "Close cluster storage sign-in",
  "轻量竞赛版 · 不含 DSH": "Competition edition · DSH excluded",
  "集群任务配置": "Cluster job settings",
  "按当前集群（主机 + 账号）独立保存，登录后自动注入 AI 作业提交、流程脚本与调度器监控。": "Settings are saved separately for each host and account. After sign-in they apply to AI job submissions, workflow scripts and scheduler monitoring.",
  "公共网页不保存集群密码或 TOTP 秘钥": "The public web app does not save cluster passwords or TOTP secrets",

  // PublicClusterFiles
  "集群文件": "Cluster files",
  "文件读写直接连接你的集群，不经过服务器本地工作区": "Files are read and written directly on your cluster, bypassing the server’s local workspace.",
  "正在上传…": "Uploading…",
  "上传文件": "Upload files",
  "上传失败": "Upload failed",

  // Terminal
  "[错误]: WebSocket 未连接": "[Error] WebSocket disconnected",
  "[安全拦截]: 禁止执行 rm 命令": "[Blocked] The rm command is disabled",
  "[系统提示：命令执行超时，可能程序尚未结束。]": "[System] The command timed out. It may still be running.",
  "远程 Shell 重建失败": "Could not restart the remote shell",
  "SSH 主连接已断开，请点击重连或等待自动恢复": "SSH disconnected. Click to reconnect or wait for automatic recovery.",
  "WebSocket 未初始化": "WebSocket has not been initialized",
  "终端短暂中断，正在自动恢复…": "Terminal interrupted. Reconnecting…",
  "终端连接已断开，点击重连": "Terminal disconnected. Click to reconnect.",

  // ConflictDialog
  "目标存在同名目录": "A folder with this name already exists",
  "目标已存在同名文件": "A file with this name already exists",
  "目标路径已存在同名目录，无法直接覆盖。建议选择“自动重命名”或“跳过”。": "A folder with the same name already exists and cannot be overwritten. Choose “Auto-rename” or “Skip”.",
  "源文件大小:": "Source file size:",
  "目标路径:": "Destination path:",
  "已有目标类型:": "Existing item type:",
  "目录": "Directory",
  "已有修改时间:": "Last modified:",
  "自动重命名": "Auto-rename",
  "断点续传": "Resume transfer",
  "取消本次传输": "Cancel this transfer",

  // editSessionController
  "传输失败": "Transfer failed",

  // FilePane
  "请先复制文件或文件夹": "Copy a file or folder first",

  // FilePreview
  "暂不支持此文件类型": "Preview unavailable for this file type",
  "远程预览需要活动的 SSH 会话": "Remote preview requires an active SSH session",
  "预览失败": "Preview failed",
  "远程保存需要活动的 SSH 会话": "Saving remotely requires an active SSH session",
  "本地文件保存仅在桌面应用中可用": "Saving local files requires the desktop app",
  "保存中...": "Saving…",
  "使用系统默认关联软件打开": "Open with the default application",
  "用本机软件打开": "Open in desktop app",
  "可点击右上角“用本机软件打开”": "Use “Open in desktop app” at the top right",
  "未保存的修改": "Unsaved changes",
  "当前文件有未保存的修改。保存后继续，还是放弃修改？": "This file has unsaved changes. Save before continuing or discard them?",
  "继续编辑": "Keep editing",
  "放弃修改": "Discard changes",

  // FileTransferDrawer
  "最小化": "Minimize",
  "最大化": "Maximize",

  // FileTransferWorkspace
  "部分集群的传输队列加载失败，请检查连接后重试。": "Could not load transfer queues for some clusters. Check your connections and try again.",
  "请先在目标窗格打开接收文件的目录。": "Open the destination folder in the receiving pane first.",
  "无法创建目录": "Could not create folder",
  "文件夹条目超过 5000 项上限，本次仅传输了前 5000 项，其余未传——请拆分成多个子文件夹分批传输": "Only the first 5,000 items were transferred. Split this folder into smaller subfolders and transfer them in batches.",
  "已取消本次传输": "Transfer canceled",
  "文件传输准备失败": "Could not prepare transfer",
  "请先连接来源集群": "Connect to the source cluster first",
  "请稍后重试": "Try again later",
  "本地文件": "Local files",
  "关闭传输提示": "Dismiss transfer notification",
  "关闭错误": "Dismiss error",
  "互换左右两侧窗格的标签端点": "Swap the tabs between the two panes",
  "互换左右": "Swap panes",
  "请在两个不同的存储端点打开目录": "Open folders on two different storage systems",
  "比较目录": "Compare folders",
  "刷新队列": "Refresh queue",
  "移除会话": "Remove session",
  "全部清除": "Clear all",
  "发送至右侧": "Send right",
  "左侧暂无标签": "No tabs on the left",
  "可将右侧标签拖至此处，或连接新的集群存储": "Drag a tab here from the right or connect cluster storage",
  "发送至左侧": "Send left",
  "尚未连接集群存储": "No cluster storage connected",
  "连接集群后标签将自动出现在右侧；支持拖拽标签在左右窗格间自由移动": "Connected clusters appear on the right. Drag tabs between panes to move them.",
  "左侧 · 本地/源": "Left · Local / Source",
  "右侧 · 集群/目标": "Right · Cluster / Destination",
  "暂无集群（拖入标签或连接集群）": "Drag a tab here or connect a cluster",
  "暂无标签（可将右侧标签拖入）": "Drag a tab here from the right",

  // previewRenderers
  "当前系统内核无法显示该图片，可使用右上角的本机软件打开": "This system cannot display the image. Open it in a desktop app using the button at the top right.",
  "当前系统缺少播放“": "The codec for “",
  "”所需的解码器，可使用右上角的本机软件打开": "” is unavailable. Use the desktop app button at the top right.",
  "仅预览 head -": "Preview limited to head -",
  "DOCX 解析失败：": "Could not read DOCX: ",
  "PDF 解析失败：": "Could not read PDF: ",

  // SearchPanel
  "搜索失败": "Search failed",

  // SyncPlannerDialog
  "添加到队列失败": "Could not add to queue",
  "关闭比较目录": "Close folder comparison",
  "复制方向": "Copy direction",
  "左侧 → 右侧": "Left → Right",
  "右侧 → 左侧": "Right → Left",
  "来源": "Source",
  "目标": "Destination",
  "补传目标中缺少的普通文件。目标已有文件会保留，子目录和链接跳过。": "Copy only regular files missing from the destination. Existing files are kept. Subfolders and links are skipped.",
  "可补传": "Missing",
  "目标已有": "Already present",
  "当前没有需要补传的文件。": "No missing files to copy.",
  "正在加入队列…": "Adding to queue…",

  // TransferQueue
  "互传": "Cluster transfer",
  "传输中": "Transferring",
  "已暂停": "Paused",
  "重试中": "Retrying",
  "· 续传": "· Resuming",
  "暂停（保留断点）": "Pause and keep progress",
  "从断点继续传输": "Resume from the last checkpoint",
  "停止此任务": "Stop this task",
  "重试（从断点续传）": "Retry from the last checkpoint",
  "停止并删除此任务": "Stop and remove this task",
  "删除此记录": "Remove this record",
  "暂无传输任务": "No transfers",
  "传输已暂停": "Transfers paused",
  "传输进行中": "Transfer in progress",
  "传输完成": "Transfer complete",
  "拖动调整传输队列高度": "Drag to resize the transfer queue",
  "任务传输完成后自动从队列消失": "Remove completed transfers from the queue automatically",
  "自动清理已完成": "Auto-clear completed",
  "重试失败项": "Retry failed",
  "暂停全部进行中和排队中的任务": "Pause all active and queued transfers",
  "全部暂停": "Pause all",
  "继续全部已暂停任务（断点续传）": "Resume all paused transfers from their last checkpoints",
  "全部继续": "Resume all",
  "停止全部未完成任务": "Stop all unfinished transfers",
  "全部停止": "Stop all",

  // clusterJobConfig
  "读取集群任务配置失败": "Could not load cluster job settings",
  "保存集群任务配置失败": "Could not save cluster job settings",
  "探测集群队列与环境失败": "Could not detect cluster queues and environment",
  "智能自动适配（推荐）": "Automatic detection (recommended)",
  "自动探测": "Auto-detect",
  "登录后自动探测调度器、真实队列/分区、模块系统与包管理器，按集群特性自动优化提交命令。": "After sign-in, detect the scheduler, queues, partitions, module system and package manager to adapt job submissions to this cluster.",
  "LSF 生信计算集群": "LSF bioinformatics cluster",
  "LSF 集群": "LSF cluster",
  "适配高校/农科院常见 LSF 集群，默认开启 span[hosts=1] 单节点约束防止多线程跨节点卡顿。": "For LSF clusters at universities and agricultural research centers. Uses span[hosts=1] by default to keep threads on one node.",
  "Slurm 通用超算（CPU）": "General Slurm cluster (CPU)",
  "适配标准 Slurm 分区/计费账号/QOS 体系，适合大规模组学比对与并行任务。": "Uses Slurm partitions, billing accounts and QoS for large-scale sequence alignment and parallel jobs.",
  "Slurm GPU / AI 集群": "Slurm GPU / AI cluster",
  "适配 GPU 计算分区，预设 --gres=gpu:1 加速卡申请，适合蛋白结构预测与深度学习任务。": "Requests --gres=gpu:1 on GPU partitions for protein structure prediction and deep learning.",
  "多瑙 (Donau) 集群": "Donau cluster",
  "Donau 多瑙": "Donau",
  "适配华为多瑙调度器（dsub/djob），自动配对 -q 与 -aa 避免排队挂起，支持 cpu/npu/gpu 资源申请。": "Pairs -q with -aa for Huawei Donau (dsub/djob) to prevent stalled jobs. Supports CPU, NPU and GPU requests.",
  "PBS / Torque 集群": "PBS / Torque cluster",
  "适配 PBS Pro / Torque 队列与 nodes:ppn 资源申请规范。": "Uses PBS Pro / Torque queues and nodes:ppn resource requests.",
  "单机 / GPU 服务器（无调度器）": "Standalone / GPU server (no scheduler)",
  "直连服务器": "Direct connection",
  "未装作业调度系统的 Linux 计算服务器，采用 nohup 后台运行并按线程数限流避免占满整机。": "Runs jobs in the background with nohup on Linux servers without a scheduler. Thread limits prevent jobs from using the entire machine.",
  "多瑙 Donau (dsub/djob)": "Donau (dsub/djob)",
  "无调度器 (nohup 后台)": "No scheduler (nohup in background)",

  // terminalAssist
  "多瑙": "Donau",
  "无调度": "No scheduler",

  // displayError
  "操作失败": "Operation failed",

  // SSH sign-in, reconnect and transfer errors displayed by the renderer
  "缺少登录信息": "Missing sign-in details",
  "缺少连接信息": "Missing connection details",
  "该隔离服务只能连接分配的集群；新连接请从网页登录入口建立": "This service can connect only to its assigned cluster. Use the web sign-in page for new connections.",
  "首次连接需要确认主机指纹": "Confirm the host fingerprint before connecting for the first time.",
  "主机指纹与已信任的不符": "The host fingerprint does not match the trusted fingerprint.",
  "SSH 认证已通过，但未能读取集群主目录。请稍后重试；如持续出现，请检查登录节点及主目录存储是否响应。": "SSH authentication succeeded, but the home directory could not be read. Try again later. If the issue persists, check the login node and home directory storage.",
  "SSH 认证超时（15秒），请检查主机和端口": "SSH authentication timed out after 15 seconds. Check the host and port.",
  "认证失败，请检查密码和验证码": "Authentication failed. Check your password and verification code.",
  "连接超时，请检查主机地址和端口是否正确": "Connection timed out. Check the host and port.",
  "连接被拒绝，请检查端口是否正确": "Connection refused. Check the port.",
  "无法解析主机名，请检查主机地址": "Cannot resolve the hostname. Check the host address.",
  "SSH 握手超时，请检查主机和端口": "SSH handshake timed out. Check the host and port.",
  "需要活跃的集群会话": "An active cluster session is required.",
  "需要活跃的 SSH 会话": "An active SSH session is required.",
  "当前环境禁止查询其他集群配置": "This environment does not allow access to other clusters’ settings.",
  "当前环境禁止修改其他集群配置": "This environment does not allow changes to other clusters’ settings.",
  "缺少集群主机或用户名，且当前无活跃集群会话": "No active cluster session. Provide the cluster host and username.",
  "SSH 主连接已断开。网络恢复后可点击重连。": "SSH disconnected. Click Reconnect when the network is available.",
  "检测到网络恢复，正在尝试重新连接…": "Network restored. Reconnecting…",
  "多次自动重连未成功，请检查网络后点击手动重连": "Could not reconnect automatically. Check your network and click Reconnect.",
  "等待下一动态验证码时间窗口自动重连…": "Waiting for the next verification code to reconnect…",
  "该集群需要动态验证码（未保存 TOTP 秘钥），请输入最新验证码手动恢复连接": "This cluster requires a verification code. No TOTP secret is saved. Enter the latest code to reconnect.",
  "连接信息已失效，请重新登录该集群": "Connection details expired. Sign in to this cluster again.",
  "集群互传权限预检失败：SSH 会话已失效": "Could not check transfer permissions. The SSH session has expired.",
  "源集群 SSH 会话已失效": "The source cluster’s SSH session has expired.",
  "SFTP 临时文件写入长度校验失败": "The temporary SFTP file failed the size check.",
  "目标路径不是普通文件": "The destination is not a regular file.",
  "传输进程启动失败": "Could not start the transfer process.",
  "目标存储不支持安全创建新文件": "The target storage does not support safe file creation.",
  "无法联系 TRACE Lab 后台。桌面版请重新打开应用后再连接，网页版请检查服务是否在线。": "Cannot reach the TRACE Lab service. Restart the desktop app or check that the web service is online.",

  // File browser and job settings
  "本地文件面板": "Local files pane",
  "此格式更适合使用本机已安装的软件打开": "Open this file type in a desktop app.",
  "文件较大，建议使用本机已安装的软件打开": "This file is large. Open it in a desktop app.",
  "远程文件面板": "Remote files pane",
  "调整名称列宽": "Resize name column",
  "调整大小列宽": "Resize size column",
  "调整修改日期列宽": "Resize date modified column",
  "调整权限列宽": "Resize permissions column",
  "加入队列": "Add to queue",
  "自动续跑监控中": "Auto-resume monitoring",
  "点击快速填入计费账号：": "Select a billing account:",
};

// Only match complete app-generated messages. Captured paths, names and error
// details are opaque. Never run a word-by-word replacement on a user's data.
const operations: Record<string, string> = {
  暂停: 'Pause', 继续: 'Resume', 停止: 'Stop', 重试: 'Retry', 删除: 'Delete', 清除: 'Clear',
  跳转: 'Navigation',
};

function knownMessage(value: string): string {
  return Object.prototype.hasOwnProperty.call(computeCopy, value) ? computeCopy[value] : value;
}

export function translateComputeDynamic(value: string): string | undefined {
  if (!/[\u4e00-\u9fff]/.test(value)) return undefined;
  let m = value.match(/^运行 (\d+)，排队 (\d+)$/);
  if (m) return m[1] + ' running, ' + m[2] + ' queued';
  m = value.match(/^确定要删除 (\d+) 个项目吗？（包括子目录）$/);
  if (m) return 'Delete ' + m[1] + (m[1] === '1' ? ' item' : ' items') + ', including subdirectories?';
  m = value.match(/^第 (\d+) \/ (\d+) 个重名项$/);
  if (m) return 'Conflict ' + m[1] + ' of ' + m[2];
  m = value.match(/^将此选择应用到本次剩余的全部 (\d+) 个同名项$/);
  if (m) return 'Apply to all remaining conflicts (' + m[1] + ')';
  m = value.match(/^结果超过 (\d+) 条，仅显示前 (\d+) 条$/);
  if (m) return 'More than ' + m[1] + ' results. Showing the first ' + m[2] + '.';
  m = value.match(/^取消监控作业 (.+)$/);
  if (m) return 'Stop monitoring job ' + m[1];
  m = value.match(/^续跑异常：([\s\S]*)$/);
  if (m) return 'Could not resume: ' + m[1];
  m = value.match(/^探测完成：发现 (\d+) 个队列\/分区(?:、(\d+) 个计费账号)?，可点击快捷填入$/);
  if (m) return 'Queues or partitions found: ' + m[1] + (m[2] ? '. Billing accounts: ' + m[2] : '') + '. Select one to fill it in.';
  m = value.match(/^探测完成（调度器：(.+)）$/);
  if (m) return 'Detected scheduler: ' + (m[1] === '未知' ? 'Unknown' : knownMessage(m[1]));
  m = value.match(/^(.+) · 按集群独立保存，实时生效$/);
  if (m) return m[1] + ' · Saved per cluster. Changes take effect immediately.';
  m = value.match(/^TRACE Lab 后台返回了无法识别的登录响应（HTTP (\d+)）。请检查后台服务状态。$/);
  if (m) return 'Unexpected sign-in response from TRACE Lab (HTTP ' + m[1] + '). Check the service status.';
  m = value.match(/^网络连接波动，正在自动恢复集群连接(?:（第 (\d+)\/(\d+) 次尝试）)?…$/);
  if (m) return 'Connection interrupted. Reconnecting to the cluster' + (m[1] ? ' (attempt ' + m[1] + '/' + m[2] + ')' : '') + '…';
  m = value.match(/^重连失败 \(HTTP (\d+)\)$/);
  if (m) return 'Could not reconnect (HTTP ' + m[1] + ')';
  m = value.match(/^SSH 已重新认证，但无法读取集群主目录。(.*)$/);
  if (m) return ('SSH reauthenticated, but the home directory could not be read. ' + m[1]).trimEnd();
  m = value.match(/^(.+)。该集群需要动态验证码，请输入最新验证码后重试$/);
  if (m) return knownMessage(m[1]) + ' This cluster requires a verification code. Enter the latest code and try again.';
  m = value.match(/^(.+)。如该集群要求动态验证码，请确认当前账号已保存对应的 TOTP 秘钥$/);
  if (m) return knownMessage(m[1]) + ' If this cluster requires a verification code, check the saved TOTP secret for this account.';
  m = value.match(/^(?:(.+)；)?后台将每 (\d+) 秒继续自动重连，也可点击手动重连$/);
  if (m) return (m[1] ? knownMessage(m[1]) + ' ' : '') + 'Retrying every ' + m[2] + ' seconds. Click Reconnect to try now.';
  m = value.match(/^集群认证连续失败（(.+)），已暂停自动重试；请检查密码或点击手动重连$/);
  if (m) return 'Automatic retries paused after repeated authentication failures (' + knownMessage(m[1]) + '). Check your password or click Reconnect.';
  m = value.match(/^文件（(-|[\d.]+ [KMGT]?B)）$/);
  if (m) return 'File (' + m[1] + ')';

  m = value.match(/^(\d+)\/(\d+) 个集群已连接 · (\d+) 个断开$/);
  if (m) return m[1] + '/' + m[2] + ' clusters connected · ' + m[3] + ' disconnected';
  m = value.match(/^(\d+) 个集群存储已连接$/);
  if (m) return 'Connected storage systems: ' + m[1];
  m = value.match(/^(\d+) 个进行中( · \d+%)?$/);
  if (m) return m[1] + ' active' + (m[2] || '');
  m = value.match(/^(\d+) 个失败$/);
  if (m) return m[1] + ' failed';
  m = value.match(/^已加入队列 (\d+) 项(?:，跳过 (\d+) 个同名文件)?$/);
  if (m) return 'Queued: ' + m[1] + (m[2] ? ' · Duplicates skipped: ' + m[2] : '');
  m = value.match(/^已跳过全部 (\d+) 个同名文件$/);
  if (m) return 'Skipped all duplicates (' + m[1] + ')';
  m = value.match(/^源文件已变化：([\s\S]+)$/);
  if (m) return 'Source file changed: ' + m[1];
  m = value.match(/^源文件权限不足：([\s\S]+)$/);
  if (m) return 'Insufficient source file permissions: ' + m[1];
  m = value.match(/^目标目录及上层权限不足：([\s\S]+)$/);
  if (m) return 'Insufficient permissions on the destination folder or its parents: ' + m[1];
  m = value.match(/^无法新建目标文件 ([\s\S]+)：(.+)$/);
  if (m) return 'Could not create ' + m[1] + ': ' + m[2];
  m = value.match(/^目标路径已存在同名目录，无法用文件覆盖：([\s\S]+)$/);
  if (m) return 'Cannot overwrite a directory with a file: ' + m[1];
  m = value.match(/^无法为同名文件分配新名称：([\s\S]+)$/);
  if (m) return 'Cannot assign a new name to this duplicate: ' + m[1];
  m = value.match(/^(本地)?目标路径已存在同名文件，无法创建目录：([\s\S]+)$/);
  if (m) return 'A file with this name already exists. Could not create ' + (m[1] ? 'local ' : '') + 'folder: ' + m[2];
  m = value.match(/^(暂停|继续|停止|重试|删除|清除|跳转)失败：([\s\S]+)$/);
  if (m) return operations[m[1]] + ' failed: ' + knownMessage(m[2]);
  m = value.match(/^(\d+) 项未能加入队列：([\s\S]+)$/);
  if (m) return 'Could not queue ' + m[1] + (m[1] === '1' ? ' item: ' : ' items: ') + knownMessage(m[2]);
  m = value.match(/^已加入 (\d+) 项，随后提交失败。 ([\s\S]+)$/);
  if (m) return 'Queued: ' + m[1] + '. Submission then failed. ' + (m[2].startsWith('已加入 ') ? m[2] : translateComputeDynamic(m[2]) ?? knownMessage(m[2]));
  return undefined;
}
