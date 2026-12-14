// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { safeAlert, safeConfirm } from './safeConfirm';

afterEach(() => {
  vi.restoreAllMocks();
  delete (window as any).traceDesktop;
});

describe('safeConfirm / safeAlert', () => {
  it('invokes desktop window.refocus() after native window.confirm closes', () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const refocus = vi.fn().mockResolvedValue(true);
    (window as any).traceDesktop = { window: { refocus } };

    expect(safeConfirm('确认执行吗？')).toBe(true);
    expect(confirmSpy).toHaveBeenCalledWith('确认执行吗？');
    expect(refocus).toHaveBeenCalledTimes(1);
  });

  it('invokes desktop window.refocus() after native window.alert closes', () => {
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {});
    const refocus = vi.fn().mockResolvedValue(true);
    (window as any).traceDesktop = { window: { refocus } };

    safeAlert('提示信息');
    expect(alertSpy).toHaveBeenCalledWith('提示信息');
    expect(refocus).toHaveBeenCalledTimes(1);
  });
});
