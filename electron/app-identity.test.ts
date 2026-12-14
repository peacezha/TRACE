import path from 'node:path';
import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';

const { resolveDesktopIdentity } = createRequire(import.meta.url)('./app-identity.cjs');

describe('TRACE Lab desktop identity', () => {
  it.each(['win32', 'darwin', 'linux'])('uses the dedicated Lab name and profile on %s', platform => {
    const appData = path.resolve('example-profiles');
    expect(resolveDesktopIdentity({ appData, platform })).toEqual({
      displayName: 'TRACE Lab',
      runtimeName: 'TRACE Lab',
      userData: path.join(appData, 'TRACE Lab'),
      legacy: false,
      migrated: false,
    });
  });

  it.each([false, true])('never probes old application directories (legacy competition flag %s)', competition => {
    const appData = path.resolve('example-profiles');
    const exists = vi.fn(() => true);
    const identity = resolveDesktopIdentity({ appData, platform: 'win32', exists, competition });
    expect(exists).not.toHaveBeenCalled();
    expect(identity.userData).toBe(path.join(appData, 'TRACE Lab'));
    expect(identity.runtimeName).toBe('TRACE Lab');
    expect(identity.legacy).toBe(false);
  });
});
