import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClusterAutoReconnector, isOtpRequiredError, type ClusterReconnectMeta } from './autoReconnect';

describe('isOtpRequiredError', () => {
  it('detects OTP/2FA authentication failures', () => {
    expect(isOtpRequiredError('All configured authentication methods failed')).toBe(true);
    expect(isOtpRequiredError('Verification code rejected')).toBe(true);
    expect(isOtpRequiredError('需要动态验证码')).toBe(true);
  });

  it('does not misclassify network errors as OTP failures', () => {
    expect(isOtpRequiredError('connect ETIMEDOUT 10.0.0.1:22')).toBe(false);
    expect(isOtpRequiredError('connect ECONNREFUSED')).toBe(false);
    expect(isOtpRequiredError('network transport closed')).toBe(false);
  });
});

describe('ClusterAutoReconnector', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('schedules backoff reconnects on unexpected disconnect and marks connected when recovered', async () => {
    const events: ClusterReconnectMeta[] = [];
    let connected = false;
    let attempts = 0;
    const reconnector = new ClusterAutoReconnector({
      canReconnect: () => !connected,
      hasSavedTotp: () => false,
      reconnect: async () => {
        attempts += 1;
        if (attempts < 2) throw new Error('connect ETIMEDOUT');
        connected = true;
      },
      onStatusChange: (_id, meta) => events.push({ ...meta }),
      retryDelaysMs: [1000, 2000, 4000],
    });

    reconnector.schedule('s1', 'remote-transport-close', 'SSH 断开');
    expect(reconnector.getMeta('s1', false).state).toBe('reconnecting');

    await vi.advanceTimersByTimeAsync(1000);
    expect(attempts).toBe(1);
    expect(reconnector.getMeta('s1', false).state).toBe('reconnecting');

    await vi.advanceTimersByTimeAsync(2000);
    expect(attempts).toBe(2);
    expect(reconnector.getMeta('s1', true).state).toBe('connected');
    expect(events[events.length - 1]?.state).toBe('connected');
    reconnector.stopAll();
  });

  it('does not auto-reconnect when disconnected intentionally (local-close)', async () => {
    const reconnect = vi.fn(async () => {});
    const reconnector = new ClusterAutoReconnector({
      canReconnect: () => true,
      hasSavedTotp: () => false,
      reconnect,
      retryDelaysMs: [100, 200],
    });

    reconnector.schedule('s1', 'local-close');
    await vi.advanceTimersByTimeAsync(1000);
    expect(reconnect).not.toHaveBeenCalled();
    reconnector.stopAll();
  });

  it('stops retrying immediately with otpRequired=true when OTP auth fails without saved TOTP secret', async () => {
    const reconnect = vi.fn(async () => {
      throw new Error('All configured authentication methods failed');
    });
    const reconnector = new ClusterAutoReconnector({
      canReconnect: () => true,
      hasSavedTotp: () => false,
      reconnect,
      retryDelaysMs: [500, 500, 500],
    });

    reconnector.schedule('s1', 'remote-transport-close');
    await vi.advanceTimersByTimeAsync(500);
    expect(reconnect).toHaveBeenCalledTimes(1);
    const meta = reconnector.getMeta('s1', false);
    expect(meta.state).toBe('disconnected');
    expect(meta.otpRequired).toBe(true);

    // 不再继续自动尝试，避免锁死账号
    await vi.advanceTimersByTimeAsync(5000);
    expect(reconnect).toHaveBeenCalledTimes(1);
    reconnector.stopAll();
  });

  it('immediately retries on network online event unless waiting for manual OTP', async () => {
    let connected = false;
    const reconnect = vi.fn(async () => {
      connected = true;
    });
    const reconnector = new ClusterAutoReconnector({
      canReconnect: () => !connected,
      hasSavedTotp: () => true,
      reconnect,
      retryDelaysMs: [60_000],
    });

    reconnector.schedule('s1', 'remote-transport-close');
    expect(reconnect).not.toHaveBeenCalled();

    reconnector.triggerOnNetworkOnline('s1');
    await vi.advanceTimersByTimeAsync(10);
    expect(reconnect).toHaveBeenCalledTimes(1);
    expect(reconnector.getMeta('s1', true).state).toBe('connected');
    reconnector.stopAll();
  });

  it('cancels pending retry timer on logout', async () => {
    const reconnect = vi.fn(async () => {});
    const reconnector = new ClusterAutoReconnector({
      canReconnect: () => true,
      hasSavedTotp: () => true,
      reconnect,
      retryDelaysMs: [1000],
    });

    reconnector.schedule('s1', 'remote-transport-close');
    reconnector.cancel('s1');
    await vi.advanceTimersByTimeAsync(5000);
    expect(reconnect).not.toHaveBeenCalled();
    reconnector.stopAll();
  });

  it('continues steady background recovery after fast retries exhaust instead of giving up forever', async () => {
    let connected = false;
    let attempts = 0;
    const reconnector = new ClusterAutoReconnector({
      canReconnect: () => !connected,
      hasSavedTotp: () => false,
      reconnect: async () => {
        attempts += 1;
        if (attempts < 4) throw new Error('connect ETIMEDOUT');
        connected = true;
      },
      retryDelaysMs: [1000, 2000],
      steadyRetryIntervalMs: 5000,
    });

    reconnector.schedule('s1', 'remote-transport-close');
    await vi.advanceTimersByTimeAsync(1000); // attempt 1 fails
    await vi.advanceTimersByTimeAsync(2000); // attempt 2 fails -> enters steady 5s loop
    expect(attempts).toBe(2);
    expect(reconnector.getMeta('s1', false).state).toBe('disconnected');

    await vi.advanceTimersByTimeAsync(5000); // steady attempt 3 fails
    expect(attempts).toBe(3);
    await vi.advanceTimersByTimeAsync(5000); // steady attempt 4 succeeds!
    expect(attempts).toBe(4);
    expect(reconnector.getMeta('s1', true).state).toBe('connected');
    reconnector.stopAll();
  });

  it('retries transient auth failures on non-OTP password clusters instead of misclassifying as otpRequired', async () => {
    let connected = false;
    let attempts = 0;
    const reconnector = new ClusterAutoReconnector({
      canReconnect: () => !connected,
      hasSavedTotp: () => false,
      isLikelyOtpSession: () => false,
      reconnect: async () => {
        attempts += 1;
        if (attempts === 1) throw new Error('All configured authentication methods failed');
        connected = true;
      },
      retryDelaysMs: [1000, 2000],
    });

    reconnector.schedule('s1', 'remote-transport-close');
    await vi.advanceTimersByTimeAsync(1000);
    expect(attempts).toBe(1);
    const mid = reconnector.getMeta('s1', false);
    expect(mid.otpRequired).toBe(false);
    expect(mid.state).toBe('reconnecting');

    await vi.advanceTimersByTimeAsync(10_000);
    expect(attempts).toBe(2);
    expect(reconnector.getMeta('s1', true).state).toBe('connected');
    reconnector.stopAll();
  });

  it('waits for the next TOTP 30s window when saved TOTP secret was just consumed', async () => {
    let connected = false;
    let cooldown = 12_000;
    const reconnect = vi.fn(async () => {
      connected = true;
    });
    const reconnector = new ClusterAutoReconnector({
      canReconnect: () => !connected,
      hasSavedTotp: () => true,
      getTotpCooldownMs: () => cooldown,
      reconnect,
      retryDelaysMs: [1000],
    });

    reconnector.schedule('s1', 'remote-transport-close');
    await vi.advanceTimersByTimeAsync(5000);
    expect(reconnect).not.toHaveBeenCalled();

    cooldown = 0;
    await vi.advanceTimersByTimeAsync(7500);
    expect(reconnect).toHaveBeenCalledTimes(1);
    expect(reconnector.getMeta('s1', true).state).toBe('connected');
    reconnector.stopAll();
  });
});
