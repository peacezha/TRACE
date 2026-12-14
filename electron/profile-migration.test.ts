import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const { migrateDesktopProfile } = createRequire(import.meta.url)('./app-identity.cjs');
const oldProfiles = ['TRACE', 'HPClaw', 'TRACE Competition', 'HPClaw Competition'];
const files = ['server-key.json', 'profiles.json', 'Local Storage/history', 'runtime/transfers.json', 'SingletonLock'];

describe('TRACE Lab profile isolation', () => {
  let appData: string;

  beforeEach(() => {
    appData = fs.mkdtempSync(path.join(os.tmpdir(), 'trace-lab-identity-'));
    for (const profile of oldProfiles) {
      for (const file of files) {
        const destination = path.join(appData, profile, file);
        fs.mkdirSync(path.dirname(destination), { recursive: true });
        fs.writeFileSync(destination, `${profile}/${file}`);
      }
    }
  });

  afterEach(() => {
    fs.rmSync(appData, { recursive: true, force: true });
  });

  it('keeps previous product data out of a fresh Lab profile and leaves the original data intact', () => {
    const result = migrateDesktopProfile({ appData, platform: 'win32' });
    expect(result).toMatchObject({
      runtimeName: 'TRACE Lab', userData: path.join(appData, 'TRACE Lab'), legacy: false, migrated: false,
    });
    expect(fs.existsSync(result.userData)).toBe(false);
    for (const profile of oldProfiles) {
      for (const file of files) {
        expect(fs.readFileSync(path.join(appData, profile, file), 'utf8')).toBe(`${profile}/${file}`);
      }
    }
  });

  it('keeps Lab settings on repeated starts without merging missing files from older products', () => {
    const lab = path.join(appData, 'TRACE Lab');
    fs.mkdirSync(lab);
    fs.writeFileSync(path.join(lab, 'profiles.json'), 'lab-only');
    for (const platform of ['win32', 'darwin', 'linux']) {
      const result = migrateDesktopProfile({ appData, platform });
      expect(result).toMatchObject({ userData: lab, migrated: false, legacy: false });
      expect(fs.readdirSync(lab)).toEqual(['profiles.json']);
      expect(fs.readFileSync(path.join(lab, 'profiles.json'), 'utf8')).toBe('lab-only');
    }
  });
});
