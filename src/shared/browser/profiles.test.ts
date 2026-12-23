import { describe, expect, it } from 'vitest';
import { DONE_REPORT, FAILS_EXTENSION, PROBE_EXTENSION, WALLET_EXTENSION } from '../../../test/support/import-reports';
import { ImportedProfileSchema, partitionDirName } from './profiles';
import { DEFAULT_PARTITION, profilePartition } from './tab';

const RECORD = {
  profileDir: 'Default',
  name: 'Person 1',
  partition: 'persist:maws-chrome-Default',
  importedAt: '2026-10-06T10:00:05.000Z',
  storageDirName: 'maws-chrome-default',
  userDataDir: '/tmp/chrome-user-data',
  extensions: [PROBE_EXTENSION, FAILS_EXTENSION, WALLET_EXTENSION],
  report: DONE_REPORT,
  bookmarks: null, // cua #90: version 2's fields
  gaiaName: null,
  userName: null,
  avatar: { kind: 'initials' },
};

describe('the imported profile record (profiles.json, E4b Interfaces)', () => {
  it('refuses a record whose partition is not its profile’s own', () => {
    for (const partition of [DEFAULT_PARTITION, 'persist:maws-chrome-Profile 1', 'persist:maws-chrome-', 'maws-chrome-Default'])
      expect(ImportedProfileSchema.safeParse({ ...RECORD, partition }).success, partition).toBe(false);
    expect(ImportedProfileSchema.safeParse({ ...RECORD, profileDir: 'Profile 1', partition: profilePartition('Profile 1'), report: { ...DONE_REPORT, profileDir: 'Profile 1', partition: profilePartition('Profile 1') } }).success).toBe(true);
  });

  it('takes the storage directory as one Chromium partition directory name, never a path', () => {
    expect(ImportedProfileSchema.safeParse({ ...RECORD, storageDirName: 'maws-chrome-profile%201' }).success).toBe(true);
    for (const storageDirName of ['', 'maws-browser', '../maws-chrome-default', 'maws-chrome-a/b', 'maws-chrome-'])
      expect(ImportedProfileSchema.safeParse({ ...RECORD, storageDirName }).success, storageDirName).toBe(false);
  });

  it('takes the Chrome folder as an absolute path and the profile directory by Chrome’s rule', () => {
    expect(ImportedProfileSchema.safeParse({ ...RECORD, userDataDir: 'Library/Chrome' }).success).toBe(false);
    expect(ImportedProfileSchema.safeParse({ ...RECORD, profileDir: '../Default', partition: profilePartition('../Default') }).success).toBe(false);
  });
});

describe('partitionDirName (Decision Log 15)', () => {
  it('refuses anything but an imported profile’s partition', () => {
    for (const partition of [DEFAULT_PARTITION, 'maws-chrome-Default', 'persist:maws-chrome-', 'persist:maws-chrome-../x', 'persist:maws-capture'])
      expect(() => partitionDirName(partition), partition).toThrow();
  });
});
