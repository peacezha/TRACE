// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { migrateLegacyBrowserStorage, migrateLegacyPreferenceRecord } from './legacyBrandStorage';

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

it('leaves legacy paths, credentials and unrelated data untouched without importing browser preferences', () => {
  const original = {
    hpclaw_theme: 'light',
    hpclaw_ai_profile: 'enc:v1:unchanged',
    'hpclaw_workflow_run_config_v1:wf': '{"path":"/home/u/hpclaw_flows/old"}',
    trace_ai_profile: 'enc:v1:trace',
    unrelated: 'untouched',
  };
  for (const [key, value] of Object.entries(original)) localStorage.setItem(key, value);
  const read = vi.spyOn(Storage.prototype, 'getItem');
  const write = vi.spyOn(Storage.prototype, 'setItem');
  const remove = vi.spyOn(Storage.prototype, 'removeItem');
  migrateLegacyBrowserStorage(localStorage);
  expect(read).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();
  expect(remove).not.toHaveBeenCalled();
  expect({ ...localStorage }).toEqual(original);
  expect(migrateLegacyPreferenceRecord({ ...original })).toEqual(original);
});

it('preserves distinct Lab and legacy values on repeated initialization', () => {
  localStorage.setItem('hpclaw_language', 'zh-CN');
  localStorage.setItem('trace_lab_language', 'en-US');
  migrateLegacyBrowserStorage(localStorage);
  migrateLegacyBrowserStorage(localStorage);
  expect(localStorage.getItem('trace_lab_language')).toBe('en-US');
  expect(localStorage.getItem('hpclaw_language')).toBe('zh-CN');
});
