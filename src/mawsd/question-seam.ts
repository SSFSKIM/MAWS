// The `question` kind's seam (docs/doperpowers/plans/2026-12-06-hosted-store-h4-questions.md, QS2, QS3, QS9 and M3's
// "The seam"): the `QuestionSource` the endpoint's kind reads the machine's sheets through, in `fleet-seam.ts`'s shape.
// Outside the spine it lists the sheet's root and stamps each record with the sheet's own reader functions, reading no
// record (`stamps`, `ref`, `watch`). Its `read`, and M4's calls of a press (`doorSet`, `start`, `keys`, `stage`, `put`), load the spine as an event (`spine.ensure('event')`, which wakes no engine
// host) and reads every record through the spine's sheet service, the one reader of a record, by its storage session
// exactly (`readStored`): never through the address a keeper is, which can name another directory's record. A failure
// is an answer, never a throw.
//
// The root is listed here, not taken from the service's inventory: that is its last scan, and a record made on disk a
// moment ago can be in the stamp's listing and not yet in it, so a list made without it would be held under a stamp that
// already counts it. A root that is not there under a home that is lists nothing; anything else that is no listing (a
// root that is no directory, a link to nothing, a home that is not there) is not an empty one.
//
// QS2's switch is read here too, once, where the daemon builds the endpoint's extras (`questionExtras`).
//
// Types alone from the endpoint module and the protocol package: an unenrolled daemon loads none of that chunk
// (endpoint-seam.ts's header). The sminos home is the one the daemon finds once for the sheet's watch.
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { STORE_FILE_MAX_BYTES } from 'org-protocol';
import type { QuestionOptions } from '../endpoint/index';
import { sheetCalm, type QuestionSheetRead, type QuestionSource } from '@shared/sheet/store-source';
import { pruneSheetDirectory, recordStamp, recordsListed, sheetRoot } from '../services/sheet/reader';
import type { SheetStoreCalls } from '../services/sheet/service';
import type { SpineRoot } from '../services/spine-root';
import type { LazySpine } from './spine-seam';
import { watchStore } from './store-watch';

const SHA256 = /^[0-9a-f]{64}$/;
const codeOf = (error: unknown): unknown => (error as NodeJS.ErrnoException | null)?.code;
const isRealDirectory = async (path: string): Promise<boolean> => (await lstat(path).catch(() => null))?.isDirectory() === true;

/** The records the sheet's root lists, by storage session; null: the root could not be listed, or is not there under a home that is not. */
export async function listSheets(home: string): Promise<string[] | null> {
  try {
    return await recordsListed(home);
  } catch (error) {
    if (codeOf(error) !== 'ENOENT') return null;
    // nothing at the root's name: a home that is there has no record yet. A root that is a link to nothing is no absence
    if ((await lstat(sheetRoot(home)).catch(() => null)) !== null) return null;
    return (await stat(home).catch(() => null))?.isDirectory() === true ? [] : null;
  }
}

/** Each record listed with its files' stamp (`recordStamp`, the service's); null as `listSheets`. */
export async function sheetStamps(home: string): Promise<Array<[string, string]> | null> {
  const listed = await listSheets(home);
  if (listed === null) return null;
  const out: Array<[string, string]> = [];
  for (const storage of listed) out.push([storage, await recordStamp(home, storage)]);
  return out;
}

/**
 * The path of `refs/<sha256>` in a record listed that holds it as a regular file whose bytes are that hash, under a root,
 * a record and a `refs` that are each a real directory, never a link; null: none. A file under the name with other bytes
 * is passed over for the next record's: any record is searched, one the kind does not send among them, and the engine checks only the
 * length of what it sends. The engine opens the path again to send it: a file replaced between this check and that
 * read is sent as it is then. A candidate past `max` bytes (the store's file bound) is passed over unread, and none is
 * read past it.
 */
export async function refIn(home: string, sha256: string, max: number = STORE_FILE_MAX_BYTES): Promise<string | null> {
  if (!SHA256.test(sha256) || !(await isRealDirectory(sheetRoot(home)))) return null;
  for (const storage of (await listSheets(home)) ?? []) {
    const record = join(sheetRoot(home), storage);
    const refs = join(record, 'refs');
    if (!(await isRealDirectory(record)) || !(await isRealDirectory(refs))) continue;
    const path = join(refs, sha256);
    if (await refBytesAre(path, sha256, max)) return path;
  }
  return null;
}

/**
 * Whether `path`, opened once as itself (never through a link) and a regular file of at most `max` bytes, hashes to
 * `sha256` as read through that one handle; false the moment the read passes `max` (a file growing under the read).
 */
async function refBytesAre(path: string, sha256: string, max: number): Promise<boolean> {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(() => null);
  if (handle === null) return false;
  try {
    const st = await handle.stat();
    if (!st.isFile() || st.size > max) return false;
    const hash = createHash('sha256');
    const chunk = Buffer.alloc(64 * 1024);
    let read = 0;
    for (;;) {
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, null);
      if (bytesRead === 0) break;
      read += bytesRead;
      if (read > max) return false;
      hash.update(chunk.subarray(0, bytesRead));
    }
    return hash.digest('hex') === sha256;
  } catch {
    return false;
  } finally {
    await handle.close().catch(() => {});
  }
}

/** What `readSheets` asks of the spine's sheet service: a record read by its storage session exactly. */
export type SheetReads = Pick<SheetStoreCalls, 'readStored'>;

/**
 * QS9's read: every record the root lists that is not calm, each by its storage session (`readStored`: the service's
 * last verified model where its files have not moved since, else what a read of this call verifies). Null: the root
 * could not be listed, or a record could not be paired now. A record this build cannot read is answered with the keeper
 * its own state names (null where it names none); one gone between the listing and its read is in no answer (the kind
 * finds the root moved since its stamp, and gives nothing of this read).
 */
export async function readSheets(home: string, service: SheetReads): Promise<QuestionSheetRead[] | null> {
  const listed = await listSheets(home);
  if (listed === null) return null;
  const out: QuestionSheetRead[] = [];
  for (const storage of listed) {
    const read = await service.readStored(storage);
    if (!read.fresh) return null;
    if (read.is === 'model') {
      if (!sheetCalm(read.model)) out.push({ storage, is: 'model', model: read.model });
    } else if (read.is === 'unreadable') out.push({ storage, is: 'unreadable', keeper: read.kept?.keeper ?? null, keeperGen: read.kept?.keeperGen ?? 0 });
  }
  return out;
}

/** The source over `home` (the daemon's sminos home, found once) and the spine loaded as an event. */
export function questionSource(spine: Pick<LazySpine, 'ensure'>, home: () => Promise<string | null>): QuestionSource {
  const load = (): Promise<SpineRoot | null> => spine.ensure('event').catch(() => null);
  return {
    async stamps() {
      const found = await home();
      return found === null ? null : sheetStamps(found);
    },
    watch(changed) {
      let stop: (() => void) | null = null;
      let stopped = false;
      void home().then((found) => {
        if (found !== null && !stopped) stop = watchStore({ roots: [sheetRoot(found)], prune: pruneSheetDirectory }, changed);
      });
      return () => {
        stopped = true;
        stop?.();
      };
    },
    async ref(sha256) {
      const found = await home();
      return found === null ? null : refIn(found, sha256);
    },
    async read() {
      const service = (await load())?.sheet;
      const found = await home();
      if (service === undefined || found === null) return null;
      return readSheets(found, service).catch(() => null);
    },
    // M4: a press's calls, each through the spine's sheet service, a failure answered and never thrown
    async doorSet() {
      const service = (await load())?.sheet;
      return (await service?.doorSet().catch(() => null)) ?? { is: 'unknown' };
    },
    async start(storage) {
      const service = (await load())?.sheet;
      return (await service?.start(storage).catch(() => null)) ?? null;
    },
    async keys(storage, keys) {
      const service = (await load())?.sheet;
      return (await service?.keys(storage, keys).catch(() => null)) ?? { is: 'busy' };
    },
    async stage(storage, name, from, judged) {
      const service = (await load())?.sheet;
      return (await service?.stage(storage, name, from, judged).catch(() => null)) ?? 'failed';
    },
    async put(storage, lines, judged, token, stands) {
      const service = (await load())?.sheet;
      return (await service?.pressPut(storage, lines, judged, token, stands).catch(() => null)) ?? { started: false };
    },
  };
}

/**
 * QS2: what `MAWS_QUESTION_STORE` decides where it is not set. False at landing: the hub's deploys of the guard that takes
 * a question's id come first (QS1), and nothing reads the copy until Fleet Web mounts the sheet. It turns true in the
 * change that follows Fleet Web's M7 sitting.
 */
export const QUESTION_STORE_DEFAULT_ON = false;

/**
 * QS2's switch, from the daemon's own environment: `1`, the kind is on; `0`, it is built and off, so the hub drops what
 * it held and a press is `switched-off`; unset (or any other value, said once), `QUESTION_STORE_DEFAULT_ON` decides, and
 * while it is false nothing is handed to the endpoint.
 */
export function questionExtras(spine: Pick<LazySpine, 'ensure'>, home: () => Promise<string | null>, env: Readonly<Record<string, string | undefined>>, log: (line: string) => void): { question?: QuestionOptions } {
  const value = env.MAWS_QUESTION_STORE;
  if (value !== undefined && value !== '1' && value !== '0') log(`MAWS_QUESTION_STORE is neither 1 nor 0; ${QUESTION_STORE_DEFAULT_ON ? 'the question kind is on' : 'no question kind is given'}, as when it is unset`);
  const on = value === '1' || value === '0' ? value === '1' : QUESTION_STORE_DEFAULT_ON;
  if (value !== '0' && !on) return {};
  return { question: { source: questionSource(spine, home), on } };
}
