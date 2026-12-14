import { describe, expect, it } from 'vitest';
import { migrateLegacyEnvironment } from './legacyBrandEnvironment';

describe('TRACE Lab environment isolation', () => {
  const previous = {
    HPCLAW_ENCRYPTION_KEY: 'a'.repeat(64),
    HPCLAW_HOST: '127.0.0.1',
    HPCLAW_DATA_ROOT: '/old/runtime',
  };

  it('does not import old credentials, network settings or profile paths', () => {
    const env = { ...previous };
    migrateLegacyEnvironment(env);
    expect(env).toStrictEqual(previous);
  });

  it('preserves explicit application settings without rewriting older keys', () => {
    const original = {
      ...previous,
      TRACE_ENCRYPTION_KEY: 'b'.repeat(64),
      TRACE_HOST: '0.0.0.0',
      TRACE_LAB_DATA_ROOT: '/lab/runtime',
    };
    const env = { ...original };
    migrateLegacyEnvironment(env);
    expect(env).toStrictEqual(original);
  });
});
