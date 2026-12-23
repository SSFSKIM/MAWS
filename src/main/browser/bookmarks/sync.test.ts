// The bookmarks mirror's sync (cua board #90's spec, "Mirror"): a profile's `Bookmarks` re-read when its partition is
// prepared and on `browser.bookmarks.sync`; the rows replaced and the record's state written; a failed read keeping the
// rows and setting `error`/`errorAt`; refused while an import or a removal runs; and a removal finishing
// mid-read leaving neither rows nor record.
import type { Session } from 'electron';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyBookmarkTree, type BookmarkTree } from '@shared/browser/bookmarks';
import type { ImportedBookmarks, ImportedProfile } from '@shared/browser/profiles';
import { profilePartition } from '@shared/browser/tab';
import { BOOKMARKS_REPORT } from '../../../../test/support/import-reports';
import { browserDataIn } from '../../../../test/support/browser-data';
import { tempDir } from '../../../../test/support/index-fixture';
import type { BrowserData } from '../data';
import type { BookmarksRead } from '../import/chrome/bookmarks';
import { ImportedProfiles } from '../import/profiles';
import { BookmarkSync, type BookmarkSyncDeps } from './sync';

const PARTITION = profilePartition('Default');
const CONSENTED: ImportedBookmarks = { consentedAt: '2026-10-08T09:00:00.000Z', syncedAt: '2026-10-08T09:00:01.000Z', count: 1, error: null, errorAt: null };
const NOW = Date.parse('2026-10-08T12:00:00.000Z');

const record = (bookmarks: ImportedBookmarks | null = CONSENTED, profileDir = 'Default'): ImportedProfile => ({
  profileDir,
  name: 'Person 1',
  partition: profilePartition(profileDir),
  importedAt: '2026-10-08T09:00:01.000Z',
  storageDirName: `maws-chrome-${profileDir.toLowerCase().replace(' ', '%20')}`,
  userDataDir: '/chrome',
  extensions: [],
  report: { ...BOOKMARKS_REPORT, profileDir, partition: profilePartition(profileDir) },
  bookmarks,
  gaiaName: null,
  userName: null,
  avatar: { kind: 'initials' },
});
const treeOf = (...names: string[]): BookmarkTree => ({
  ...emptyBookmarkTree(),
  bar: { kind: 'folder', id: 1, name: 'Bookmarks bar', children: names.map((name, k) => ({ kind: 'url' as const, id: k + 2, name, url: `https://${name.toLowerCase()}.example/`, addedAt: null })) },
});
const ok = (...names: string[]): BookmarksRead => ({ ok: true, tree: treeOf(...names), urls: names.length, skipped: 0 });
const barNames = (data: BrowserData) => data.bookmarks.tree(PARTITION).bar.children.map((node) => node.name);

// A read the test answers when it chooses.
function deferredRead() {
  let answer!: (read: BookmarksRead) => void;
  const read = vi.fn(() => new Promise<BookmarksRead>((resolve) => (answer = resolve)));
  return { read, answer: (value: BookmarksRead) => answer(value) };
}

describe('BookmarkSync', () => {
  let dir: ReturnType<typeof tempDir>;
  let data: BrowserData;
  let profiles: ImportedProfiles;
  let emit: ReturnType<typeof vi.fn<(name: string, payload: unknown) => unknown>>;
  let busy: 'importing' | 'removing' | null;
  let deps: BookmarkSyncDeps;

  beforeEach(async () => {
    dir = tempDir('maws-90-sync-');
    data = browserDataIn(dir.path);
    profiles = ImportedProfiles.open(dir.path);
    await profiles.put(record());
    data.bookmarks.replace(PARTITION, treeOf('A'));
    emit = vi.fn<(name: string, payload: unknown) => unknown>();
    busy = null;
    deps = { profiles, store: data.bookmarks, busy: () => busy, read: vi.fn(async () => ok('A2', 'Z')), emit: emit as BookmarkSyncDeps['emit'], env: {}, now: () => NOW };
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'info').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    data.close();
    dir.dispose();
  });

  it('re-reads the file in place, replaces the rows, records syncedAt and the URL count, and announces both changes', async () => {
    const sync = new BookmarkSync(deps);
    expect(await sync.sync('Default')).toEqual({ syncedAt: '2026-10-08T12:00:00.000Z', count: 2 });
    expect(deps.read).toHaveBeenCalledWith('/chrome', 'Default');
    expect(barNames(data)).toEqual(['A2', 'Z']);
    expect(profiles.get('Default')!.bookmarks).toEqual({ ...CONSENTED, syncedAt: '2026-10-08T12:00:00.000Z', count: 2 });
    expect(emit).toHaveBeenCalledWith('browser.bookmarks.changed', { partition: PARTITION });
    expect(emit).toHaveBeenCalledWith('browser.import.changed', { profiles: profiles.list() });
  });

  it('a missing file keeps the rows and records the error and its time, keeping the last sync', async () => {
    const sync = new BookmarkSync({ ...deps, read: async () => ({ ok: false, error: 'missing' }) });
    expect(await sync.sync('Default')).toEqual({ error: 'missing' });
    expect(barNames(data)).toEqual(['A']);
    expect(profiles.get('Default')!.bookmarks).toEqual({ ...CONSENTED, error: 'missing', errorAt: '2026-10-08T12:00:00.000Z' });
    expect(emit).not.toHaveBeenCalledWith('browser.bookmarks.changed', expect.anything());
  });

  it('a later successful sync clears the error', async () => {
    await profiles.update('Default', (r) => ({ ...r, bookmarks: { ...CONSENTED, error: 'missing', errorAt: '2026-10-08T11:00:00.000Z' } }));
    await new BookmarkSync(deps).sync('Default');
    expect(profiles.get('Default')!.bookmarks).toMatchObject({ error: null, errorAt: null, count: 2 });
  });

  it('is refused while a profile is being removed, reading and writing nothing', async () => {
    busy = 'removing';
    const sync = new BookmarkSync(deps);
    expect(await sync.sync('Default')).toEqual({ error: 'refused', reason: 'a profile is being removed' });
    expect(deps.read).not.toHaveBeenCalled();
    expect(barNames(data)).toEqual(['A']);
    expect(profiles.get('Default')!.bookmarks).toEqual(CONSENTED);
  });

  it('is refused for a profile that is not imported, or whose bookmarks were not imported', async () => {
    await profiles.put(record(null, 'Profile 1'));
    const sync = new BookmarkSync(deps);
    expect(await sync.sync('Profile 2')).toEqual({ error: 'refused', reason: 'not an imported profile' });
    expect(await sync.sync('Profile 1')).toEqual({ error: 'refused', reason: 'this profile’s bookmarks were not imported' });
    expect(deps.read).not.toHaveBeenCalled();
  });

  it('a removal that withdrew the profile during the read leaves the rows to it and writes nothing', async () => {
    const { read, answer } = deferredRead();
    const sync = new BookmarkSync({ ...deps, read });
    const pending = sync.sync('Default');
    await vi.waitFor(() => expect(read).toHaveBeenCalled());
    const release = profiles.withdraw('Default');
    answer(ok('A2'));
    expect(await pending).toEqual({ error: 'refused', reason: 'not an imported profile' });
    expect(barNames(data)).toEqual(['A']);
    expect(profiles.get('Default')!.bookmarks).toEqual(CONSENTED);
    release();
  });

  it('a removal finishing during the read leaves no rows and no record', async () => {
    const { read, answer } = deferredRead();
    const sync = new BookmarkSync({ ...deps, read });
    const pending = sync.sync('Default');
    await vi.waitFor(() => expect(read).toHaveBeenCalled());
    // the removal: withdrawn, its rows removed, its record dropped
    const release = profiles.withdraw('Default');
    data.bookmarks.removePartition(PARTITION);
    await profiles.remove('Default');
    release();
    answer(ok('A2', 'Z'));
    expect(await pending).toEqual({ error: 'refused', reason: 'not an imported profile' });
    expect(data.bookmarks.tree(PARTITION)).toEqual(emptyBookmarkTree());
    expect(profiles.get('Default')).toBeNull();
    expect(profiles.list()).toEqual([]);
  });

  describe('when a partition is prepared', () => {
    const ses = {} as Session;

    it('syncs the record of that partition with consented bookmarks, without throwing', async () => {
      const sync = new BookmarkSync(deps);
      expect(() => sync.onPartitionPrepared(ses, PARTITION)).not.toThrow();
      await sync.idle();
      expect(barNames(data)).toEqual(['A2', 'Z']);
      expect(profiles.get('Default')!.bookmarks).toMatchObject({ count: 2, error: null });
    });
  });
});
