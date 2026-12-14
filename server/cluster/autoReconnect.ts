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
  2_000,
  4_000,
  8_000,
  15_000,
  25_000,
  30_000,
  45_000,
  60_000,
];

const DEFAULT_STEADY_RETRY_MS = 60_000;
const MAX_CONSECUTIVE_NON_OTP_AUTH_FAILURES = 3;

/**
 * 明确包含 2FA / OTP / 验证码字样的错误（即使此前未记录过 OTP 提示，也应视作需要验证码）。
 */
export function isExplicitOtpError(message: string): boolean {
  const lower = (message || '').toLowerCase();
  if (!lower) return false;
  if (/econnrefused|econnreset|etimedout|enetunreach|ehostunreach|enotfound|timed out|socket|network|transport closed/i.test(lower)) {
    return false;
  }
  return (
    lower.includes('verification code')
    || lower.includes('totp')
    || lower.includes('otp')
    || lower.includes('two-factor')
    || lower.includes('2fa')
    || lower.includes('动态验证码')
    || lower.includes('验证码')
  );
}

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
    isExplicitOtpError(lower)
    || lower.includes('keyboard-interactive')
    || lower.includes('all configured authentication methods failed')
  );
}

export interface AutoReconnectorDeps {
  /** 会话是否仍在注册表中且未已连接 */
  canReconnect: (sessionId: string) => boolean;
  /** 会话是否具备自动生成的 TOTP 种子（无种子时遇到 OTP 错误应立即停止自动重试） */
  hasSavedTotp: (sessionId: string) => boolean;
  /**
   * 该会话是否已知采用 OTP/2FA 认证（如握手过程中出现验证码提示，或初始登录提供了验证码）。
   * 缺省为 true（保守策略）；当显式返回 false 时，纯密码集群遇到瞬时 PAM/MaxSessions 认证失败
   * 不会立刻误报“需要动态验证码”，而是允许有限次数（最多 3 次）退避重试以等待旧会话释放。
   */
  isLikelyOtpSession?: (sessionId: string) => boolean;
  /**
   * 若账号配置了 TOTP 秘钥且本次重试仍处于上次已用过的 30 秒时间窗口内，
   * 返回应等待至下一 TOTP 窗口的毫秒数，避免触发 PAM 防重放拒绝。
   */
  getTotpCooldownMs?: (sessionId: string) => number;
  /** 执行一次底层重连（与 /api/reconnect 共享去重逻辑） */
  reconnect: (sessionId: string) => Promise<void>;
  /** 每次状态变化时回调，供服务端广播 cluster:status */
  onStatusChange?: (sessionId: string, meta: ClusterReconnectMeta) => void;
  /** 可选自定义退避序列（单测用） */
  retryDelaysMs?: number[];
  /**
   * 初始指数退避结束后是否进入低频持续恢复心跳（默认生产 60s，传 0 关闭）。
   * 避免电脑休眠/VPN 断开超过 2.6 分钟后永久放弃自动恢复。
   */
  steadyRetryIntervalMs?: number;
}

interface PendingEntry {
  timer: ReturnType<typeof setTimeout> | null;
  running: boolean;
  consecutiveAuthFailures: number;
  meta: ClusterReconnectMeta;
}

/**
 * 集群断线自动重连调度器：
 * - 仅在非主动关闭（reason !== 'local-close'）时启动指数退避重试，并在超时后转入 60s 低频持久恢复
 * - 任何时刻支持 cancel（注销/淘汰）与 triggerOnNetworkOnline（网络恢复/休眠唤醒/窗口回焦）
 * - 检测到缺少手动 OTP 时立即停止自动重试，并标记 otpRequired 提示用户输入验证码
 * - 具备 TOTP 种子时自动对齐下一 30 秒窗口，避免同码重放被 PAM 拒绝
 */
export class ClusterAutoReconnector {
  private readonly entries = new Map<string, PendingEntry>();
  private readonly delays: number[];
  private readonly steadyRetryMs: number;

  constructor(private readonly deps: AutoReconnectorDeps) {
    const customDelays = deps.retryDelaysMs && deps.retryDelaysMs.length > 0;
    this.delays = customDelays ? [...deps.retryDelaysMs!] : DEFAULT_RETRY_DELAYS_MS;
    this.steadyRetryMs = deps.steadyRetryIntervalMs !== undefined
      ? Math.max(0, deps.steadyRetryIntervalMs)
      : (customDelays ? 0 : DEFAULT_STEADY_RETRY_MS);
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
      consecutiveAuthFailures: 0,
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
      consecutiveAuthFailures: existing?.consecutiveAuthFailures ?? 0,
      meta,
    });
    this.deps.onStatusChange?.(sessionId, { ...meta });
  }

  /** 外部（手动重连）失败后更新状态；若为非 OTP 的瞬时网络故障且启用了持续恢复，则保留低频后台自动恢复。 */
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
    const entry: PendingEntry = {
      timer: null,
      running: false,
      consecutiveAuthFailures: otpRequired ? MAX_CONSECUTIVE_NON_OTP_AUTH_FAILURES : (existing?.consecutiveAuthFailures ?? 0),
      meta,
    };
    this.entries.set(sessionId, entry);
    this.deps.onStatusChange?.(sessionId, { ...meta });

    // 网络尚未恢复导致的手动重连失败，不永久放弃：在低频间隔后继续后台静默尝试恢复
    if (!otpRequired && this.steadyRetryMs > 0 && !isOtpRequiredError(errorMessage) && this.deps.canReconnect(sessionId)) {
      const delayMs = this.steadyRetryMs;
      entry.meta.nextRetryAt = Date.now() + delayMs;
      entry.timer = setTimeout(() => {
        entry.timer = null;
        void this.runAttempt(sessionId, entry);
      }, delayMs);
      entry.timer.unref?.();
    }
  }

  /** 网络恢复 / 系统唤醒 / 窗口回到前台触发：重置退避计数并立刻重连（等待手动 OTP 的会话跳过） */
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
      consecutiveAuthFailures: 0,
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

  private scheduleNextAttempt(sessionId: string, entry: PendingEntry, lastError?: string, minDelayMs = 0): void {
    if (!this.deps.canReconnect(sessionId)) {
      this.cancel(sessionId);
      return;
    }
    const exceededFastRetries = entry.meta.attempt >= this.delays.length;
    if (exceededFastRetries && this.steadyRetryMs <= 0) {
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

    const baseDelay = exceededFastRetries
      ? this.steadyRetryMs
      : (this.delays[entry.meta.attempt] ?? this.delays[this.delays.length - 1]);
    const totpCooldown = this.deps.hasSavedTotp(sessionId)
      ? Math.max(0, this.deps.getTotpCooldownMs?.(sessionId) ?? 0)
      : 0;
    const delayMs = Math.max(baseDelay, minDelayMs, totpCooldown);
    const nextRetryAt = Date.now() + delayMs;
    entry.meta = {
      state: exceededFastRetries ? 'disconnected' : 'reconnecting',
      error: exceededFastRetries
        ? `${lastError ? `${lastError}；` : ''}后台将每 ${Math.round(this.steadyRetryMs / 1000)} 秒继续自动重连，也可点击手动重连`
        : lastError,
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

    // 若配置了 TOTP 且当前 30 秒时间片的验证码刚被使用过，先延后到下一个时间窗口再握手，避免 PAM 防重放拒绝
    const totpCooldown = this.deps.hasSavedTotp(sessionId)
      ? Math.max(0, this.deps.getTotpCooldownMs?.(sessionId) ?? 0)
      : 0;
    if (totpCooldown > 0) {
      this.scheduleNextAttempt(sessionId, entry, '等待下一动态验证码时间窗口自动重连…', totpCooldown);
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
      const authLikeError = isOtpRequiredError(rawMessage);
      const explicitOtp = isExplicitOtpError(rawMessage);
      const hasTotp = this.deps.hasSavedTotp(sessionId);
      const likelyOtpSession = this.deps.isLikelyOtpSession ? this.deps.isLikelyOtpSession(sessionId) : true;

      if (authLikeError && !hasTotp) {
        if (explicitOtp || likelyOtpSession) {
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
        // 纯密码集群（未出现过 OTP 提示）偶尔因旧会话尚未释放/PAM 限流短暂报认证失败：允许有限次退避重试
        entry.consecutiveAuthFailures += 1;
        if (entry.consecutiveAuthFailures >= MAX_CONSECUTIVE_NON_OTP_AUTH_FAILURES) {
          entry.meta = {
            state: 'disconnected',
            error: `集群认证连续失败（${rawMessage}），已暂停自动重试；请检查密码或点击手动重连`,
            otpRequired: false,
            attempt: entry.meta.attempt,
            maxAttempts: this.delays.length,
          };
          this.deps.onStatusChange?.(sessionId, { ...entry.meta });
          return;
        }
        this.scheduleNextAttempt(sessionId, entry, rawMessage, 10_000);
        return;
      }

      entry.consecutiveAuthFailures = 0;
      // 已保存 TOTP 秘钥时若遇认证失败（通常是 30 秒同码防重放），至少等到下一 30 秒窗口再试
      const minDelay = authLikeError && hasTotp
        ? Math.max(this.deps.getTotpCooldownMs?.(sessionId) ?? 0, 15_000)
        : 0;
      this.scheduleNextAttempt(sessionId, entry, rawMessage, minDelay);
    }
  }
}
