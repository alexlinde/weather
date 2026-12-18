import { describe, expect, it } from '@jest/globals';
import {
  canCheckForUpdates,
  errorMessage,
  formatUpdateTime,
  isUpdateBusy,
  updateActionLabel,
  updateLine,
  environmentLine,
  updateStatusText,
  versionLine,
  type AppVersionInfo,
} from './appVersion.utils';

const base: AppVersionInfo = {
  version: '1.3.0',
  build: '14',
  commit: 'd9e3b57',
  web: false,
  dev: false,
  updatesEnabled: true,
  isEmbeddedLaunch: false,
  updateId: '01a2870d-1234-4abc-9def-000000000000',
  createdAt: new Date('2026-12-17T23:31:00Z'),
  channel: 'production',
};

const utc = (d: Date) => formatUpdateTime(d, 'en-US', 'UTC');

describe('versionLine', () => {
  it('shows version, build and commit', () => {
    expect(versionLine(base)).toBe('Wx 1.3.0 (build 14) · d9e3b57');
  });
  it('omits a missing build or commit', () => {
    expect(versionLine({ ...base, build: null, commit: null })).toBe('Wx 1.3.0');
    expect(versionLine({ ...base, version: null, build: null })).toBe('Wx ? · d9e3b57');
  });
});

describe('formatUpdateTime', () => {
  it('formats month, day and time with plain spaces', () => {
    expect(formatUpdateTime(new Date('2026-12-17T15:31:00Z'), 'en-US', 'UTC')).toBe('Dec 17, 3:31 PM');
  });
});

describe('environmentLine', () => {
  it('capitalizes the channel; none on web, in dev, with updates off or without a channel', () => {
    expect(environmentLine(base)).toBe('Production');
    expect(environmentLine({ ...base, web: true })).toBeNull();
    expect(environmentLine({ ...base, dev: true })).toBeNull();
    expect(environmentLine({ ...base, updatesEnabled: false })).toBeNull();
    expect(environmentLine({ ...base, channel: null })).toBeNull();
  });
});

describe('updateLine', () => {
  it('a downloaded update: short id, time and channel', () => {
    expect(updateLine(base, utc)).toBe('Update 01a2870d · Dec 17, 11:31 PM');
  });
  it('the embedded bundle', () => {
    expect(updateLine({ ...base, isEmbeddedLaunch: true }, utc)).toBe('Built-in');
    expect(updateLine({ ...base, updateId: null, channel: null }, utc)).toBe('Built-in');
  });
  it('dev, updates off and web', () => {
    expect(updateLine({ ...base, dev: true })).toBe('Development');
    expect(updateLine({ ...base, updatesEnabled: false })).toBe('Updates off');
    expect(updateLine({ ...base, web: true })).toBeNull();
  });
});

describe('canCheckForUpdates', () => {
  it('only on a release build with updates enabled', () => {
    expect(canCheckForUpdates(base)).toBe(true);
    expect(canCheckForUpdates({ ...base, dev: true })).toBe(false);
    expect(canCheckForUpdates({ ...base, web: true })).toBe(false);
    expect(canCheckForUpdates({ ...base, updatesEnabled: false })).toBe(false);
  });
});

describe('update check state', () => {
  it('labels and status per state', () => {
    expect(updateActionLabel({ kind: 'idle' })).toBe('Check for update');
    expect(updateActionLabel({ kind: 'checking' })).toBe('Checking for update…');
    expect(updateActionLabel({ kind: 'downloading' })).toBe('Downloading update…');
    expect(updateActionLabel({ kind: 'ready' })).toBe('Restart to apply update');
    expect(updateActionLabel({ kind: 'up-to-date' })).toBe('Check for update');
    expect(updateStatusText({ kind: 'up-to-date' })).toBe('Up to date');
    expect(updateStatusText({ kind: 'error', message: 'offline' })).toBe("Couldn't check: offline");
    expect(updateStatusText({ kind: 'idle' })).toBeNull();
    expect(isUpdateBusy({ kind: 'checking' })).toBe(true);
    expect(isUpdateBusy({ kind: 'ready' })).toBe(false);
  });
  it('errorMessage', () => {
    expect(errorMessage(new Error('boom'))).toBe('boom');
    expect(errorMessage('x')).toBe('x');
    expect(errorMessage(null)).toBe('unknown error');
  });
});
