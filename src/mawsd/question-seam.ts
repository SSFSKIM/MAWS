// The `question` kind's seam (docs/doperpowers/plans/2026-12-06-hosted-store-h4-questions.md, QS2, QS3, QS9 and M3's
// "The seam"): the `QuestionSource` the endpoint's kind reads the machine's sheets through, in `fleet-seam.ts`'s shape.
// Outside the spine it lists the sheet's root and stamps each record with the sheet's own reader functions, reading no
// record (`stamps`, `ref`, `watch`). Its `read` loads the spine as an event (`spine.ensure('event')`, which wakes no engine
// host) and reads every record through the spine's sheet service, the one reader of a record: the model a read of this
// call verified, or the service's last verified one where its files have not moved since. A failure is an answer, never
// a throw.
//
// The root is listed here, not taken from the service's inventory: that is its last scan, and a record made on disk a
// moment ago can be in the stamp's listing and not yet in it, so a list made without it would be held under a stamp that
// already counts it. A root that is not there under a home that is lists nothing; anything else that is no listing (a
// root or a parent that is no directory among it) is not an empty one, and `listRecords` answers both alike, so this asks
// more strictly first.
//
// QS2's switch is read here too, once, where the daemon builds the endpoint's extras (`questionExtras`).
//
// Types alone from the endpoint module and the protocol package: an unenrolled daemon loads none of that chunk
// (endpoint-seam.ts's header). The sminos home is the one the daemon finds once for the sheet's watch.
import { lstat, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { QuestionOptions } from '../endpoint/index';
import type { SheetModel } from '@shared/sheet/model';
import { sheetCalm, type QuestionSheetRead, type QuestionSource } from '@shared/sheet/store-source';
import { listRecords, pruneSheetDirectory, recordStamp, sheetRoot } from '../services/sheet/reader';
import type { SheetService } from '../services/sheet/service';
import type { SpineRoot } from '../services/spine-root';
import type { LazySpine } from './spine-seam';
import { watchStore } from './store-watch';

const SHA256 = /^[0-9a-f]{64}$/;
const codeOf = (error: unknown): unknown => (error as NodeJS.ErrnoException | null)?.code;

/** The records the sheet's root lists, by storage session; null: the root, or the home above it, is no directory that could be listed. */
export async function listSheets(home: string): Promise<string[] | null> {
  const root = sheetRoot(home);
  try {
    if (!(await stat(root)).isDirectory()) return null;
  } catch (error) {
    if (codeOf(error) !== 'ENOENT') return null;
    // no root: a home that is there has no record yet; a home that is not, or is no directory, says nothing
    return (await stat(home).catch(() => null))?.isDirectory() === true ? [] : null;
  }
  return listRecords(home).catch(() => null);
}

/** Each record listed with its files' stamp (`recordStamp`, the service's); null as `listSheets`. */
export async function sheetStamps(home: string): Promise<Array<[string, string]> | null> {
  const listed = await listSheets(home);
  if (listed === null) return null;
  const out: Array<[string, string]> = [];
  for (const storage of listed) out.push([storage, await recordStamp(home, storage)]);
  return out;
}

/** The path of `refs/<sha256>` in a record listed that holds it as a regular file, its `refs` a real directory; null: none. */
export async function refIn(home: string, sha256: string): Promise<string | null> {
  if (!SHA256.test(sha256)) return null;
  for (const storage of (await listSheets(home)) ?? []) {
    const refs = join(sheetRoot(home), storage, 'refs');
    if ((await lstat(refs).catch(() => null))?.isDirectory() !== true) continue;
    const path = join(refs, sha256);
    if ((await lstat(path).catch(() => null))?.isFile() === true) return path;
  }
  return null;
}

/** What `readSheets` asks of the spine's sheet service: its holdings, read with no await, and one verified read. */
export type SheetReads = Pick<SheetService, 'ready' | 'resolve' | 'summary' | 'stale' | 'held' | 'verified' | 'readVerified'>;

/**
 * QS9's read: every record the root lists that is not calm, each the model the service last verified where it holds the
 * record and its files have not moved since, else the model a read of this call verifies. Null: the root could not be
 * listed, or a record could not be paired now. A record this build cannot read is answered with the keeper its state
 * names (null where it names none); one gone between the listing and its read is in no answer.
 */
export async function readSheets(home: string, service: SheetReads): Promise<QuestionSheetRead[] | null> {
  await service.ready;
  const listed = await listSheets(home);
  if (listed === null) return null;
  const out: QuestionSheetRead[] = [];
  for (const storage of listed) {
    // a record whose storage session another record names as its keeper is reached by that one's: its own files are
    // compared with the stamp the service holds for it, and a moved one waits for the service's own poll
    const own = (service.resolve(storage)?.storage ?? storage) === storage;
    const held = service.summary(storage) !== null && (own ? !service.stale(storage) : service.held()?.records.get(storage) === (await recordStamp(home, storage)));
    let model: SheetModel | null;
    if (held) model = service.verified(storage);
    else if (!own) return null;
    else {
      const read = await service.readVerified(storage);
      if (!read.fresh) return null;
      model = read.model;
    }
    if (model !== null) {
      if (!sheetCalm(model)) out.push({ storage, is: 'model', model });
      continue;
    }
    if (service.summary(storage)?.unreadable !== true) continue; // gone since the listing
    const resolved = service.resolve(storage);
    const keeper = resolved !== null && resolved.storage === storage && resolved.unreadable !== true ? resolved.keeper : null;
    out.push({ storage, is: 'unreadable', keeper, keeperGen: resolved?.keeperGen ?? 0 });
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
