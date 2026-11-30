export type ClusterConnectionState = 'connected' | 'reconnecting' | 'disconnected';

export interface ClusterReconnectMeta {
  state: ClusterConnectionState;
  error?: string;
  otpRequired?: boolean;
  attempt: number;
  maxAttempts: number;
  nextRetryAt?: number;
}

export interface ClusterStatusEvent extends ClusterReconnectMeta {
  sessionId: string;
  host?: string;
  port?: number;
  username?: string;
  home?: string;
}

const DEFAULT_RETRY_DELAYS_MS = [
  3_000,
  6_000,
  12_000,
  20_000,
  30_000,
  30_000,
  30_000,
  30_000,
];

/**
 * 判断重连失败是否大概率由动态验证码（OTP / 2FA）缺失或过期导致。
 * 当账号未保存 TOTP 种子时，遇到此类错误必须停止自动重试，避免多次失败锁死集群账号。
 */
export function isOtpRequiredError(message: string): boolean {
  const lower = (message || '').toLowerCase();
  if (!lower) return false;
  // 纯网络错误一定不是 OTP 问题
  if (/econnrefused|econnreset|etimedout|enetunreach|ehostunreach|enotfound|timed out|socket|network|transport closed/i.test(lower)) {
    return false;
  }
  return (
    lower.includes('verification code')
    || lower.includes('totp')
    || lower.includes('otp')
    || lower.includes('two-factor')
    || lower.includes('2fa')
    || lower.includes('keyboard-interactive')
    || lower.includes('all configured authentication methods failed')
    || lower.includes('动态验证码')
    || lower.includes('验证码')
  );
}

export interface AutoReconnectorDeps {
  /** 会话是否仍在注册表中且未已连接 */
  canReconnect: (sessionId: string) => boolean;
  /** 会话是否具备自动生成的 TOTP 种子（无种子时遇到 OTP 错误应立即停止自动重试） */
  hasSavedTotp: (sessionId: string) => boolean;
  /** 执行一次底层重连（与 /api/reconnect 共享去重逻辑） */
  reconnect: (sessionId: string) => Promise<void>;
  /** 每次状态变化时回调，供服务端广播 cluster:status */
  onStatusChange?: (sessionId: string, meta: ClusterReconnectMeta) => void;
  /** 可选自定义退避序列（单测用） */
  retryDelaysMs?: number[];
}

interface PendingEntry {
  timer: ReturnType<typeof setTimeout> | null;
  running: boolean;
  meta: ClusterReconnectMeta;
}

/**
 * 集群断线自动重连调度器：
 * - 仅在非主动关闭（reason !== 'local-close'）时启动指数退避重试
 * - 任何时刻支持 cancel（注销/淘汰）与 triggerNow（手动重连或网络恢复）
 * - 检测到缺少手动 OTP 时立即停止自动重试，并标记 otpRequired 提示用户输入验证码
 */
export class ClusterAutoReconnector {
  private readonly entries = new Map<string, PendingEntry>();
  private readonly delays: number[];

  constructor(private readonly deps: AutoReconnectorDeps) {
    this.delays = deps.retryDelaysMs && deps.retryDelaysMs.length > 0
      ? [...deps.retryDelaysMs]
      : DEFAULT_RETRY_DELAYS_MS;
  }

  getMeta(sessionId: string, fallbackConnected = true): ClusterReconnectMeta {
    const existing = this.entries.get(sessionId);
    if (existing) return { ...existing.meta };
    return {
      state: fallbackConnected ? 'connected' : 'disconnected',
      attempt: 0,
      maxAttempts: this.delays.length,
    };
  }

  /** 标记连接已恢复：取消挂起定时器并清空退避状态 */
  markConnected(sessionId: string): void {
    const existing = this.entries.get(sessionId);
    if (existing?.timer) clearTimeout(existing.timer);
    const nextMeta: ClusterReconnectMeta = {
      state: 'connected',
      attempt: 0,
      maxAttempts: this.delays.length,
    };
    this.entries.delete(sessionId);
    this.deps.onStatusChange?.(sessionId, nextMeta);
  }

  /** 标记断开且进入自动重试调度（主动退出 local-close 不触发） */
  schedule(sessionId: string, reason?: string, errorMessage?: string): void {
    if (reason === 'local-close') {
      this.cancel(sessionId);
      return;
    }
    if (!this.deps.canReconnect(sessionId)) {
      this.cancel(sessionId);
      return;
    }

    const existing = this.entries.get(sessionId);
    if (existing && (existing.running || existing.timer)) {
      return;
    }

    const entry: PendingEntry = existing ?? {
      timer: null,
      running: false,
      meta: {
        state: 'disconnected',
        error: errorMessage,
        attempt: 0,
        maxAttempts: this.delays.length,
      },
    };
    this.entries.set(sessionId, entry);
    this.scheduleNextAttempt(sessionId, entry, errorMessage);
  }

  /** 立即取消挂起的退避并同步进入一次尝试（例如用户点"重连"或网络恢复） */
  clearPendingTimer(sessionId: string): void {
    const existing = this.entries.get(sessionId);
    if (existing?.timer) {
      clearTimeout(existing.timer);
      existing.timer = null;
      existing.meta.nextRetryAt = undefined;
    }
  }

  /** 外部（手动重连）进入 reconnecting 状态 */
  markReconnecting(sessionId: string, errorMessage?: string): void {
    this.clearPendingTimer(sessionId);
    const existing = this.entries.get(sessionId);
    const attempt = (existing?.meta.attempt ?? 0) + 1;
    const meta: ClusterReconnectMeta = {
      state: 'reconnecting',
      error: errorMessage,
      otpRequired: false,
      attempt,
      maxAttempts: this.delays.length,
    };
    this.entries.set(sessionId, {
      timer: null,
      running: true,
      meta,
    });
    this.deps.onStatusChange?.(sessionId, { ...meta });
  }

  /** 外部（手动重连）失败后更新状态 */
  markFailed(sessionId: string, errorMessage: string, otpRequired: boolean): void {
    const existing = this.entries.get(sessionId);
    if (existing?.timer) clearTimeout(existing.timer);
    const meta: ClusterReconnectMeta = {
      state: 'disconnected',
      error: errorMessage,
      otpRequired,
      attempt: existing?.meta.attempt ?? 1,
      maxAttempts: this.delays.length,
    };
    this.entries.set(sessionId, {
      timer: null,
      running: false,
      meta,
    });
    this.deps.onStatusChange?.(sessionId, { ...meta });
  }

  /** 网络恢复事件触发：重置退避计数并立刻重连（等待手动 OTP 的会话跳过） */
  triggerOnNetworkOnline(sessionId: string): void {
    if (!this.deps.canReconnect(sessionId)) return;
    const existing = this.entries.get(sessionId);
    if (existing?.meta.otpRequired) return;
    if (existing?.running) return;
    if (existing?.timer) {
      clearTimeout(existing.timer);
      existing.timer = null;
    }
    const entry: PendingEntry = {
      timer: null,
      running: false,
      meta: {
        state: 'reconnecting',
        error: '检测到网络恢复，正在尝试重新连接…',
        attempt: 0,
        maxAttempts: this.delays.length,
      },
    };
    this.entries.set(sessionId, entry);
    void this.runAttempt(sessionId, entry);
  }

  /** 彻底取消该会话的自动重连并移除状态（注销/会话淘汰时调用） */
  cancel(sessionId: string): void {
    const existing = this.entries.get(sessionId);
    if (existing?.timer) clearTimeout(existing.timer);
    this.entries.delete(sessionId);
  }

  /** 服务端退出时停止所有定时器 */
  stopAll(): void {
    for (const entry of this.entries.values()) {
      if (entry.timer) clearTimeout(entry.timer);
    }
    this.entries.clear();
  }

  private scheduleNextAttempt(sessionId: string, entry: PendingEntry, lastError?: string): void {
    if (!this.deps.canReconnect(sessionId)) {
      this.cancel(sessionId);
      return;
    }
    if (entry.meta.attempt >= this.delays.length) {
      entry.timer = null;
      entry.running = false;
      entry.meta = {
        state: 'disconnected',
        error: lastError || '多次自动重连未成功，请检查网络后点击手动重连',
        otpRequired: false,
        attempt: entry.meta.attempt,
        maxAttempts: this.delays.length,
      };
      this.deps.onStatusChange?.(sessionId, { ...entry.meta });
      return;
    }

    const delayMs = this.delays[entry.meta.attempt] ?? this.delays[this.delays.length - 1];
    const nextRetryAt = Date.now() + delayMs;
    entry.meta = {
      state: 'reconnecting',
      error: lastError,
      otpRequired: false,
      attempt: entry.meta.attempt,
      maxAttempts: this.delays.length,
      nextRetryAt,
    };
    this.deps.onStatusChange?.(sessionId, { ...entry.meta });

    entry.timer = setTimeout(() => {
      entry.timer = null;
      void this.runAttempt(sessionId, entry);
    }, delayMs);
    entry.timer.unref?.();
  }

  private async runAttempt(sessionId: string, entry: PendingEntry): Promise<void> {
    if (this.entries.get(sessionId) !== entry) return;
    if (!this.deps.canReconnect(sessionId)) {
      this.cancel(sessionId);
      return;
    }

    entry.running = true;
    entry.meta = {
      state: 'reconnecting',
      error: entry.meta.error,
      otpRequired: false,
      attempt: entry.meta.attempt + 1,
      maxAttempts: this.delays.length,
    };
    this.deps.onStatusChange?.(sessionId, { ...entry.meta });

    try {
      await this.deps.reconnect(sessionId);
      // 仅当条目仍有效时标记成功
      if (this.entries.get(sessionId) === entry) {
        this.markConnected(sessionId);
      }
    } catch (error) {
      if (this.entries.get(sessionId) !== entry) return;
      entry.running = false;
      const rawMessage = error instanceof Error ? error.message : String(error);
      const needsOtp = isOtpRequiredError(rawMessage) && !this.deps.hasSavedTotp(sessionId);
      if (needsOtp) {
        entry.meta = {
          state: 'disconnected',
          error: '该集群需要动态验证码（未保存 TOTP 秘钥），请输入最新验证码手动恢复连接',
          otpRequired: true,
          attempt: entry.meta.attempt,
          maxAttempts: this.delays.length,
        };
        this.deps.onStatusChange?.(sessionId, { ...entry.meta });
        return;
      }
      this.scheduleNextAttempt(sessionId, entry, rawMessage);
    }
  }
}
