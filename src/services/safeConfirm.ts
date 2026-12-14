// Safe wrappers for synchronous native confirm/alert dialogs.
// On Windows Electron, closing a native Win32 modal can desync Chromium renderer focus
// from the HWND so inputs stop receiving keystrokes. Triggering desktop refocus right
// after dismissal prevents keyboard lockouts while keeping browser/test semantics identical.

export function safeConfirm(message: string): boolean {
  const accepted = window.confirm(message);
  try {
    void window.traceDesktop?.window?.refocus?.();
  } catch {
    // Non-desktop browser environment
  }
  return accepted;
}

export function safeAlert(message: string): void {
  window.alert(message);
  try {
    void window.traceDesktop?.window?.refocus?.();
  } catch {
    // Non-desktop browser environment
  }
}
