// The import service over fakes (E4b Design §4 to §14; Acceptance G1's service list): the inspection over the synthetic
// Chrome profile, the run's phase order, the counts and the report's shape (parsed with the M1 schema), the partitioned
// row through the import view's debugger only and verified, a denied Keychain, cancel and failure rolling back whole with
// no record, the staging deleted on every exit, and the refusals at start.
// The Electron session, the import view, the Keychain and the extensions phase are fakes; the browser's data (its own
// database since P5 O3-A) is a real one.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CookiesSetDetails, Session } from 'electron';
import { afterEach, beforeAll, afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ImportedExtension, ImportPhase, ImportReport } from '@shared/browser/import';
import { ImportReportSchema } from '@shared/browser/import';
import { summaryWords } from '@shared/browser/import-summary';
import { buildChromeUserData, type ChromeUserData } from '../../../../test/support/chrome-profile';
import { browserDataIn } from '../../../../test/support/browser-data';
import type { BrowserData } from '../data';
import type { AvatarImage } from './avatar';
import { deriveKey } from './chrome/crypto';
import type { NetworkSetCookieParams } from './chrome/cookies';
import type { ImportView } from './chips-import';
import type { KeychainResult } from './keychain';
import { ImportedProfiles } from './profiles';
import { BrowserImportService, ImportRefused, type ImportExtensions } from './service';

vi.mock('electron', () => ({ WebContentsView: class {} }));

const PARTITION = 'persist:maws-chrome-Default';
let root: string;
let fixture: ChromeUserData;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'maws-e4b-service-'));
  fixture = buildChromeUserData(join(root, 'Chrome'));
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

interface Emitted {
  name: string;
  payload: { phase?: ImportPhase; done?: number; total?: number; report?: ImportReport };
}

function fakeSession(userData: string, storageDirName = 'maws-chrome-default') {
  const jar: CookiesSetDetails[] = [];
  const loaded = new Map<string, { id: string; path: string }>();
  const ses = {
    storagePath: join(userData, 'Partitions', storageDirName),
    cookies: {
      set: vi.fn(async (details: CookiesSetDetails) => void jar.push(details)),
      flushStore: vi.fn(async () => {}),
    },
    clearStorageData: vi.fn(async () => void (jar.length = 0)),
    extensions: {
      getAllExtensions: vi.fn(() => [...loaded.values()]),
      removeExtension: vi.fn((id: string) => void loaded.delete(id)),
    },
  };
  return { ses, session: ses as unknown as Session, jar, loaded };
}

// The import view's debugger: Page.getFrameTree for the attach, Network.setCookie recorded, Network.getAllCookies
// listing what was set.
function fakeView() {
  const setCookie: NetworkSetCookieParams[] = [];
  const sent: string[] = [];
  let destroyed = false;
  let attached = false;
  const webContents = {
    debugger: {
      attach: () => void (attached = true),
      isAttached: () => attached,
      detach: () => void (attached = false),
      on: () => {},
      sendCommand: vi.fn(async (method: string, params?: unknown) => {
        sent.push(method);
        if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'f' } } };
        if (method === 'Network.setCookie') return void setCookie.push(params as NetworkSetCookieParams);
        if (method === 'Network.getAllCookies') {
          return { cookies: setCookie.map((c) => ({ name: c.name, domain: c.domain ?? new URL(c.url).hostname, path: c.path, partitionKey: c.partitionKey })) };
        }
        throw new Error(method);
      }),
    } as unknown as Electron.Debugger,
    isDestroyed: () => destroyed,
    loadURL: vi.fn(async () => {}),
    close: vi.fn(() => void (destroyed = true)),
  };
  const view: ImportView = { webContents };
  return { createImportView: vi.fn(() => view), webContents, setCookie, sent };
}

// The extensions phase Task 2.4 implements: here each chosen extension is "copied" into the partition folder and, unless
// a wallet, "loaded" into the fake session.
function fakeExtensions(loaded: Map<string, { id: string; path: string }>, { waitForAbortAfter }: { waitForAbortAfter?: number } = {}) {
  return vi.fn<ImportExtensions>(async ({ extensions, partitionFolder, signal, progress }) => {
    const records: ImportedExtension[] = [];
    for (const [i, { candidate }] of extensions.entries()) {
      if (signal.aborted) break;
      mkdirSync(join(partitionFolder, 'extensions', candidate.id), { recursive: true });
      if (!candidate.wallet) loaded.set(candidate.id, { id: candidate.id, path: join(partitionFolder, 'extensions', candidate.id) });
      records.push({
        id: candidate.id, chromeId: null, name: candidate.name, version: candidate.version, enabled: !candidate.wallet, wallet: candidate.wallet,
        unsupportedPermissions: candidate.unsupportedPermissions, status: candidate.wallet ? 'off' : 'loaded', error: null,
        background: 'none', backgroundError: null, checkedAt: new Date().toISOString(),
      });
      progress(i + 1, extensions.length);
      if (waitForAbortAfter === i + 1 && !signal.aborted) await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
    }
    return records;
  });
}

// The Keychain dialog left open until the owner cancels (as readSafeStorageKey answers an abort, before or during).
const untilCancelled = (signal: AbortSignal) =>
  new Promise<KeychainResult>((resolve) => {
    if (signal.aborted) resolve({ outcome: 'cancelled' });
    signal.addEventListener('abort', () => resolve({ outcome: 'cancelled' }), { once: true });
  });

describe('BrowserImportService', () => {
  let userData: string;
  let data: BrowserData;
  let profiles: ImportedProfiles;
  let emitted: Emitted[];
  let session: ReturnType<typeof fakeSession>;
  let view: ReturnType<typeof fakeView>;
  let keys: Buffer[];
  let keychain: ReturnType<typeof vi.fn<(signal: AbortSignal) => Promise<KeychainResult>>>;
  let extensions: ReturnType<typeof fakeExtensions>;
  let onEmit: (event: Emitted) => void;

  const allowed = (password: string) => async (): Promise<KeychainResult> => {
    const key = deriveKey(password);
    keys.push(key);
    return { outcome: 'allowed', key };
  };

  function service(over: Partial<ConstructorParameters<typeof BrowserImportService>[0]> = {}) {
    return new BrowserImportService({
      userData,
      env: {},
      partitions: { session: vi.fn(() => session.session) },
      history: data.history,
      bookmarks: data.bookmarks, // cua #90
      profiles,
      emit: (name, payload) => {
        const event = { name, payload } as Emitted;
        emitted.push(event);
        onEmit(event);
        return true;
      },
      keychain,
      createImportView: view.createImportView,
      extensions,
      ...over,
    });
  }

  const extensionIds = () => [fixture.extensions.probe.id, fixture.extensions.fails.id, fixture.extensions.wallet.id];
  const ALL = { history: true, cookies: true, extensions: true, bookmarks: true };

  async function importAll(svc: BrowserImportService, over: { categories?: typeof ALL; extensionIds?: string[]; profileDir?: string } = {}) {
    const inspection = await svc.inspect({ userDataDir: fixture.dir, profileDir: over.profileDir ?? 'Default' });
    const { importId, finished } = svc.start({ inspectionId: inspection.inspectionId, categories: over.categories ?? ALL, extensionIds: over.extensionIds ?? extensionIds(), allowUnverifiedExtensions: true });
    return { inspection, importId, report: await finished };
  }

  const phases = () => [...new Set(emitted.filter((e) => e.name === 'browser.import.progress').map((e) => e.payload.phase))];
  const stagingLeft = () => (existsSync(join(userData, 'browser', 'import')) ? readdirSync(join(userData, 'browser', 'import')) : []);
  const historyOf = (partition = PARTITION) => data.history.suggest(partition, '', 100);

  beforeEach(() => {
    userData = mkdtempSync(join(root, 'userData-'));
    data = browserDataIn(userData);
    profiles = ImportedProfiles.open(userData);
    emitted = [];
    onEmit = () => {};
    session = fakeSession(userData);
    view = fakeView();
    keys = [];
    keychain = vi.fn(allowed(fixture.password));
    extensions = fakeExtensions(session.loaded);
    vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    data.close();
  });

  describe('inspect', () => {
    it('discards the standing inspection when a second one starts, and on discard', async () => {
      const svc = service();
      const first = await svc.inspect({ userDataDir: fixture.dir, profileDir: 'Default' });
      const second = await svc.inspect({ userDataDir: fixture.dir, profileDir: 'Profile 1' });
      expect(stagingLeft()).toEqual([second.inspectionId]);
      expect(() => svc.start({ inspectionId: first.inspectionId, categories: ALL, extensionIds: [], allowUnverifiedExtensions: true })).toThrow(ImportRefused);
      await svc.discard(second.inspectionId);
      expect(stagingLeft()).toEqual([]);
    });

    it('refuses a profile Local State does not name, and one already imported, touching nothing', async () => {
      const svc = service();
      await expect(svc.inspect({ userDataDir: fixture.dir, profileDir: 'Profile 9' })).rejects.toMatchObject({ reason: 'unknownProfile' });
      await importAll(svc);
      await expect(svc.inspect({ userDataDir: fixture.dir, profileDir: 'Default' })).rejects.toMatchObject({ reason: 'imported' });
      expect(stagingLeft()).toEqual([]);
    });
  });

  it('imports every category with the probe’s counts, in phase order, and writes the record once', async () => {
    const svc = service();
    const { importId, report } = await importAll(svc);

    expect(phases()).toEqual(['copying', 'history', 'keychain', 'cookies', 'verifying', 'bookmarks', 'extensions', 'cleaning']);
    expect(ImportReportSchema.parse(report)).toEqual(report);
    expect(report).toMatchObject({
      profileDir: 'Default', name: 'Person 1', partition: PARTITION, outcome: 'done', failure: null,
      history: { imported: 4, skipped: { hidden: 1, unsupportedScheme: 1, invalid: 0 }, hosts: { hidden: ['example.test'], unsupportedScheme: ['settings'] }, error: null },
      cookies: { imported: 3, partitioned: { imported: 1, verified: 1 }, keychain: 'allowed', error: null, hosts: { sameSiteNoneInsecure: [fixture.host] } },
    });
    expect(report.cookies!.skipped).toEqual({ wrongKey: 0, corruptRow: 0, expired: 0, sameSiteNoneInsecure: 1, rejected: 0, notVerified: 0, cancelled: 0 });
    expect(report.extensions!.map((e) => [e.name, e.status])).toEqual(expect.arrayContaining([['Probe Wallet', 'off']]));
    expect(summaryWords(report)).toBe(
      "4 cookies, 4 history entries, 46 bookmarks, 3 extensions · 4 skipped: 1 rejected by Chromium (SameSite=None without Secure), 1 hidden page, 1 page MAWS's browser can't open, 1 bookmark not imported",
    );
    expect(new Date(report.finishedAt).toISOString()).toBe(report.finishedAt);

    // Plain rows through cookies.set, never with a partition key; the partitioned row through the view's debugger only.
    expect(session.jar.map((c) => c.name).sort()).toEqual(['probe_pref', 'probe_session', 'sid']);
    expect(session.jar.some((c) => 'partitionKey' in c)).toBe(false);
    expect(view.createImportView).toHaveBeenCalledWith(PARTITION);
    expect(view.setCookie.map((c) => c.name)).toEqual(['__Host-part']);
    expect(view.webContents.close).toHaveBeenCalled();
    expect(session.ses.cookies.flushStore).toHaveBeenCalledTimes(2);

    // The key zeroed; the history in the index; the staging gone; the record written and announced before `finished`.
    expect(keys).toHaveLength(1);
    expect(keys[0]!.every((byte) => byte === 0)).toBe(true);
    expect(historyOf()).toHaveLength(4);
    expect(stagingLeft()).toEqual([]);
    expect(profiles.get('Default')).toMatchObject({ profileDir: 'Default', name: 'Person 1', partition: PARTITION, storageDirName: 'maws-chrome-default', userDataDir: fixture.dir, report });
    expect(profiles.get('Default')!.extensions).toEqual(report.extensions);
    expect(emitted.filter((e) => e.name !== 'browser.import.progress').map((e) => e.name)).toEqual(['browser.bookmarks.changed', 'browser.import.changed', 'browser.import.finished']);
    expect(emitted.at(-1)!.payload).toEqual({ importId, report });
    expect(svc.running()).toBeNull();
  });

  it('when the Keychain denies the key: cookies skipped with the outcome, history and extensions imported', async () => {
    keychain = vi.fn(async (): Promise<KeychainResult> => ({ outcome: 'denied', exitCode: 51, error: 'User interaction is not allowed.' }));
    const { report } = await importAll(service());
    expect(report).toMatchObject({ outcome: 'done', history: { imported: 4 }, cookies: { imported: 0, keychain: 'denied', error: 'User interaction is not allowed.' } });
    expect(report.extensions).toHaveLength(3);
    expect(session.jar).toEqual([]);
    expect(profiles.get('Default')).not.toBeNull();
  });

  it('cancelled after the history phase: history and storage rolled back, no record, no staging', async () => {
    keychain = vi.fn(untilCancelled);
    const svc = service();
    onEmit = (event) => {
      if (event.payload.phase === 'keychain' && event.payload.done === 0) svc.cancel(svc.running()!.importId);
    };
    const removePartition = vi.spyOn(data.history, 'removePartition');
    const { report } = await importAll(svc);

    expect(report.outcome).toBe('cancelled');
    expect(ImportReportSchema.parse(report)).toEqual(report);
    expect(report.history!.imported).toBe(4); // the counts reached
    expect(report.cookies).toMatchObject({ imported: 0, keychain: 'skipped', skipped: { cancelled: 5 } });
    expect(report.extensions).toEqual([]);
    expect(removePartition).toHaveBeenCalledWith(PARTITION);
    expect(historyOf()).toEqual([]);
    expect(session.ses.clearStorageData).toHaveBeenCalled();
    expect(extensions).not.toHaveBeenCalled();
    expect(profiles.get('Default')).toBeNull();
    expect(existsSync(join(userData, 'browser', 'profiles.json'))).toBe(false);
    expect(stagingLeft()).toEqual([]);
    expect(phases().at(-1)).toBe('cleaning');
    expect(emitted.some((e) => e.name === 'browser.import.changed')).toBe(false);
  });

  it('cancelled in the extensions phase: the loaded extensions removed and the partition folder deleted', async () => {
    extensions = fakeExtensions(session.loaded, { waitForAbortAfter: 1 });
    const svc = service();
    onEmit = (event) => {
      if (event.payload.phase === 'extensions' && event.payload.done === 1) svc.cancel(svc.running()!.importId);
    };
    const { report } = await importAll(svc, { extensionIds: [fixture.extensions.probe.id, fixture.extensions.fails.id] });
    expect(report.outcome).toBe('cancelled');
    expect(session.ses.extensions.removeExtension).toHaveBeenCalledWith(fixture.extensions.probe.id);
    expect(session.loaded.size).toBe(0);
    expect(existsSync(join(userData, 'browser', 'maws-chrome-Default'))).toBe(false);
    expect(session.jar).toEqual([]);
    expect(historyOf()).toEqual([]);
    expect(profiles.get('Default')).toBeNull();
    expect(stagingLeft()).toEqual([]);
  });

  it('fails the history category alone when the index is unavailable', async () => {
    const history = { importRows: () => { throw Object.assign(new Error('the index is unavailable'), { code: 'indexUnavailable' }); }, removePartition: () => {} };
    const { report } = await importAll(service({ history }));
    expect(report).toMatchObject({ outcome: 'done', history: { imported: 0, error: 'indexUnavailable' }, cookies: { imported: 3 } });
  });

  it('fails a partition whose storage directory is not an imported profile’s without touching that session', async () => {
    session = fakeSession(userData, 'maws-browser');
    const { report } = await importAll(service());
    expect(report).toMatchObject({ outcome: 'failed', failure: 'partitionUnavailable' });
    expect(session.ses.clearStorageData).not.toHaveBeenCalled();
    expect(session.ses.extensions.getAllExtensions).not.toHaveBeenCalled();
  });

  it('zeroes the key when the Keychain answers allowed after the owner cancelled', async () => {
    const svc: BrowserImportService = service({
      keychain: async () => {
        svc.cancel(svc.running()!.importId);
        const key = deriveKey(fixture.password);
        keys.push(key);
        return { outcome: 'allowed', key };
      },
    });
    const { report } = await importAll(svc);
    expect(report.outcome).toBe('cancelled');
    expect(keys[0]!.every((byte) => byte === 0)).toBe(true);
    expect(session.jar).toEqual([]);
  });

  it('fails the run and rolls back when the record cannot be written, announcing no change', async () => {
    const put = vi.fn(() => Promise.reject(Object.assign(new Error('no space'), { code: 'ENOSPC' })));
    const { report } = await importAll(service({ profiles: { get: (dir) => profiles.get(dir), list: () => profiles.list(), put, readOnly: false } }));
    expect(put).toHaveBeenCalledTimes(1);
    expect(report).toMatchObject({ outcome: 'failed', failure: 'recordUnwritable' });
    expect(ImportReportSchema.safeParse(report).success).toBe(true);
    expect(historyOf()).toEqual([]);
    expect(session.ses.clearStorageData).toHaveBeenCalled();
    expect(emitted.some((e) => e.name === 'browser.import.changed')).toBe(false);
    expect(stagingLeft()).toEqual([]);
  });

  // cua #90 start: the fourth category
  describe('bookmarks', () => {
    const barNames = () => data.bookmarks.tree(PARTITION).bar.children.map((node) => node.name);

    it('the phase writes the rows and the report, and the record carries the mirror’s state and the account names', async () => {
      const { report } = await importAll(service());
      expect(report.bookmarks).toEqual({ imported: 46, skipped: 1, error: null });
      expect(barNames().slice(0, 4)).toEqual(['A', 'B', 'F', 'N01']);
      expect(data.bookmarks.tree(PARTITION).other.children.map((node) => node.name)).toEqual(['O1']);
      const record = profiles.get('Default')!;
      expect(record.bookmarks).toEqual({ consentedAt: report.startedAt, syncedAt: expect.any(String), count: 46, error: null, errorAt: null });
      expect(record).toMatchObject({ gaiaName: 'Probe Owner', userName: 'probe@example.test', avatar: { kind: 'initials' } });
      expect(emitted.find((e) => e.name === 'browser.bookmarks.changed')!.payload).toEqual({ partition: PARTITION });
    });

    it('unchecked: no phase, no rows, and the record’s bookmarks null', async () => {
      const { report } = await importAll(service(), { categories: { ...ALL, bookmarks: false } });
      expect(report.bookmarks).toBeNull();
      expect(phases()).not.toContain('bookmarks');
      expect(barNames()).toEqual([]);
      expect(profiles.get('Default')!.bookmarks).toBeNull();
    });

    it('a run cancelled after the phase rolls the rows back with the history', async () => {
      extensions = fakeExtensions(session.loaded, { waitForAbortAfter: 1 });
      const svc = service();
      onEmit = (event) => {
        if (event.payload.phase === 'extensions' && event.payload.done === 1) svc.cancel(svc.running()!.importId);
      };
      const { report } = await importAll(svc, { extensionIds: [fixture.extensions.probe.id] });
      expect(report).toMatchObject({ outcome: 'cancelled', bookmarks: { imported: 46 } });
      expect(barNames()).toEqual([]);
      expect(data.bookmarks.tree(PARTITION).other.children).toEqual([]);
      expect(profiles.get('Default')).toBeNull();
    });

    // the profile's avatar: the Google picture as a 64 px PNG beside the partition, else the initial; never a failure
    describe('avatar', () => {
      const avatarFile = () => join(userData, 'browser', 'maws-chrome-Default', 'avatar.png');
      const decoded: Buffer[] = [];
      const image = (side: number): AvatarImage => ({
        isEmpty: () => side === 0,
        getSize: () => ({ width: side, height: side }),
        crop: () => image(side),
        resize: ({ width }) => image(width),
        toPNG: () => Buffer.from(`avatar ${side}`),
      });
      const decodeImage = (bytes: Buffer) => {
        decoded.push(bytes);
        return image(bytes.subarray(1, 4).toString('ascii') === 'PNG' ? 64 : 0);
      };
      beforeEach(() => void (decoded.length = 0));
      // every line the import logs, through the logger's own e2e mirror
      const logFile = () => join(userData, 'import-log.txt');
      const env = () => ({ MAWS_E2E: '1', MAWS_E2E_IMPORT_LOG: logFile() });
      const logged = () => (existsSync(logFile()) ? readFileSync(logFile(), 'utf8').split('\n').filter(Boolean) : []);

      it('writes the picture Local State names as avatar.png in the partition folder, and the record says picture', async () => {
        const { report } = await importAll(service({ decodeImage, env: env() }), { categories: { ...ALL, extensions: false }, extensionIds: [] });
        expect(report.outcome).toBe('done');
        expect(decoded.map((bytes) => bytes.equals(readFileSync(fixture.profiles.Default.picture!)))).toEqual([true]);
        expect(readFileSync(avatarFile(), 'utf8')).toBe('avatar 64');
        expect(profiles.get('Default')!.avatar).toEqual({ kind: 'picture' });
      });

      it('a picture whose bytes are no image leaves the initial, the import done', async () => {
        const { report } = await importAll(service({ decodeImage, readPicture: async () => ({ ok: true, bytes: Buffer.from('not an image') }) }), { categories: { ...ALL, extensions: false }, extensionIds: [] });
        expect(report.outcome).toBe('done');
        expect(profiles.get('Default')!.avatar).toEqual({ kind: 'initials' });
        expect(existsSync(avatarFile())).toBe(false);
      });

      it('the Chrome account’s names reach the record only: never the report, its summary or a log line', async () => {
        const { report } = await importAll(service({ decodeImage, env: env() }));
        expect(profiles.get('Default')).toMatchObject({ gaiaName: 'Probe Owner', userName: 'probe@example.test' });
        const surfaces = [JSON.stringify(report), summaryWords(report), ...logged(), ...emitted.filter((e) => e.name !== 'browser.import.changed').map((e) => JSON.stringify(e.payload))];
        for (const text of surfaces) expect(text).not.toMatch(/Probe Owner|probe@example\.test/);
      });
    });
  });
  // cua #90 end

  describe('start refuses', () => {
    it.each([
      ['extensions without the unverified-files acknowledgement', { allowUnverifiedExtensions: false }, 'unverified'],
      ['an extension the inspection did not find', { extensionIds: ['aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'] }, 'unknownExtension'],
    ] as const)('%s', async (_, over, reason) => {
      const svc = service();
      const inspection = await svc.inspect({ userDataDir: fixture.dir, profileDir: 'Default' });
      const input = { inspectionId: inspection.inspectionId, categories: ALL, extensionIds: extensionIds(), allowUnverifiedExtensions: true, ...over };
      expect(() => svc.start(input)).toThrow(expect.objectContaining({ reason }));
      expect(svc.running()).toBeNull();
      await svc.discard(inspection.inspectionId);
    });

    it('a second start while an import runs', async () => {
      keychain = vi.fn(untilCancelled);
      const svc = service();
      const first = await svc.inspect({ userDataDir: fixture.dir, profileDir: 'Default' });
      const running = svc.start({ inspectionId: first.inspectionId, categories: ALL, extensionIds: [], allowUnverifiedExtensions: true });
      const second = await svc.inspect({ userDataDir: fixture.dir, profileDir: 'Profile 1' });
      expect(() => svc.start({ inspectionId: second.inspectionId, categories: ALL, extensionIds: [], allowUnverifiedExtensions: true })).toThrow(expect.objectContaining({ reason: 'running' }));
      await vi.waitFor(() => expect(svc.running()).toEqual({ importId: running.importId, profileDir: 'Default', phase: 'keychain' })); // the step a reloaded window reads
      svc.cancel(running.importId);
      expect((await running.finished).outcome).toBe('cancelled');
      await svc.discard(second.inspectionId);
    });

    // W-B review M8: a profiles.json a newer MAWS wrote is read-only this boot, so the run's record could never be put;
    // refused before anything is staged or the Keychain asked, rather than failing at the end
    it('an inspection or a start while the profile list is read-only', async () => {
      let readOnly = false;
      const svc = service({ profiles: { get: (dir) => profiles.get(dir), list: () => profiles.list(), put: (record) => profiles.put(record), get readOnly() { return readOnly; } } });
      const inspection = await svc.inspect({ userDataDir: fixture.dir, profileDir: 'Default' });
      readOnly = true;
      expect(() => svc.start({ inspectionId: inspection.inspectionId, categories: ALL, extensionIds: [], allowUnverifiedExtensions: true })).toThrow(expect.objectContaining({ reason: 'profilesReadOnly' }));
      expect(svc.running()).toBeNull();
      await expect(svc.inspect({ userDataDir: fixture.dir, profileDir: 'Default' })).rejects.toThrow(expect.objectContaining({ reason: 'profilesReadOnly' }));
      expect(stagingLeft()).toEqual([]); // the refused inspection dropped the standing one and staged nothing
      expect(keychain).not.toHaveBeenCalled();
    });
  });

  it('stop() at quit cancels the run and deletes every staging directory synchronously', async () => {
    let asked!: () => void;
    const keychainAsked = new Promise<void>((resolve) => (asked = resolve));
    keychain = vi.fn((signal: AbortSignal) => {
      asked();
      return untilCancelled(signal);
    });
    const svc = service();
    const first = await svc.inspect({ userDataDir: fixture.dir, profileDir: 'Default' });
    const running = svc.start({ inspectionId: first.inspectionId, categories: ALL, extensionIds: [], allowUnverifiedExtensions: true });
    await keychainAsked;
    await svc.inspect({ userDataDir: fixture.dir, profileDir: 'Profile 1' });
    svc.stop();
    expect(stagingLeft()).toEqual([]);
    expect((await running.finished).outcome).toBe('cancelled');
  });
});
