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
import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { STORE_FILE_MAX_BYTES } from 'org-protocol';
import type { QuestionOptions } from '../endpoint/index';
import { sheetCalm, type QuestionIndexed, type QuestionSheetRead, type QuestionSource } from '@shared/sheet/store-source';
import { filesOf, keeperOf, type SheetModel } from '@shared/sheet/model';
import { sheetRoot } from '../services/sheet/reader';
import type { SheetStoreCalls } from '../services/sheet/service';
import type { SpineRoot } from '../services/spine-root';
import type { LazySpine } from './spine-seam';
import { closedQuestionSource } from './closed-question-seam';
import { hashOf, isRealDirectory, listSheets, sheetStamps, watchSheets } from './sheet-root';

const SHA256 = /^[0-9a-f]{64}$/;

/**
 * The path of `refs/<sha256>`, or of `videos/<sha256>`, in a record listed that holds it as a regular file whose bytes are
 * that hash, under a root, a record and a `refs` or `videos` that are each a real directory, never a link; null: none. A file under the name with other bytes
 * is passed over for the next record's: any record is searched, one the kind does not send among them, and the engine checks only the
 * length of what it sends. The engine opens the path again to send it: a file replaced between this check and that
 * read is sent as it is then. A candidate past `max` bytes (the store's file bound) is passed over unread, and none is
 * read past it.
 */
export async function refIn(home: string, sha256: string, max: number = STORE_FILE_MAX_BYTES): Promise<string | null> {
  if (!SHA256.test(sha256) || !(await isRealDirectory(sheetRoot(home)))) return null;
  for (const storage of (await listSheets(home)) ?? []) {
    const record = join(sheetRoot(home), storage);
    if (!(await isRealDirectory(record))) continue;
    for (const kept of ['refs', 'videos']) {
      if (!(await isRealDirectory(join(record, kept)))) continue;
      const path = join(record, kept, sha256);
      if ((await hashOf(path, max))?.sha256 === sha256) return path;
    }
  }
  return null;
}

/** What `readSheets` asks of the spine's sheet service: a record read by its storage session exactly. */
export type SheetReads = Pick<SheetStoreCalls, 'readStored'>;
/** The spine's index as `readSheets` asks it (H8): `SpineRoot.sheetBindings`, absent where the spine has none. */
export type SheetIndex = Pick<NonNullable<SpineRoot['sheetBindings']>, 'ready' | 'of'>;

/** H8: what the index holds of a record's session, its keeper's, else its storage session's, as the service joins a summary; null where it cannot be read. */
function indexedOf(index: SheetIndex | undefined, keeper: string, storage: string): QuestionIndexed | null {
  try {
    if (index?.ready() !== true) return null;
    for (const session of [keeper, storage]) {
      const bound = index.of(session);
      if (bound !== null) return { session, archived: bound.archived === true };
    }
    return { session: null, archived: false };
  } catch {
    return null;
  }
}

/** The videos of a model's open questions its record holds now at their length: one that is gone would keep its whole record from ever being shown. */
async function videosHeld(home: string, storage: string, model: SheetModel): Promise<string[]> {
  const named = model.open.flatMap((question) => filesOf(question)).filter((file) => file.kind === 'video');
  const videos = join(sheetRoot(home), storage, 'videos');
  if (named.length === 0 || !(await isRealDirectory(videos))) return [];
  const there = await Promise.all(named.map(async ({ sha256, bytes }) => {
    const st = await lstat(join(videos, sha256)).catch(() => null);
    return st?.isFile() === true && st.size === bytes ? [sha256] : [];
  }));
  return there.flat();
}

/**
 * QS9's read: every record the root lists that is not calm, each by its storage session (`readStored`: the service's
 * last verified model where its files have not moved since, else what a read of this call verifies). Null: the root
 * could not be listed, or a record could not be paired now. A record this build cannot read is answered with the keeper
 * its own state names (null where it names none); one gone between the listing and its read is in no answer (the kind
 * finds the root moved since its stamp, and gives nothing of this read). H8: with each model, its read's mark and what
 * `index` holds of its session.
 */
export async function readSheets(home: string, service: SheetReads, index?: SheetIndex): Promise<QuestionSheetRead[] | null> {
  const listed = await listSheets(home);
  if (listed === null) return null;
  const out: QuestionSheetRead[] = [];
  for (const storage of listed) {
    const read = await service.readStored(storage);
    if (!read.fresh) return null;
    if (read.is === 'model') {
      if (!sheetCalm(read.model)) out.push({ storage, is: 'model', model: read.model, mark: read.mark, indexed: indexedOf(index, keeperOf(read.model), storage), videos: await videosHeld(home, storage, read.model) });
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
    watch: (changed) => watchSheets(home, changed),
    async ref(sha256) {
      const found = await home();
      return found === null ? null : refIn(found, sha256);
    },
    async read() {
      const root = await load();
      const found = await home();
      if (root?.sheet === undefined || found === null) return null;
      return readSheets(found, root.sheet, root.sheetBindings).catch(() => null);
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
 * QS2's switch, from the daemon's own environment: `0`, the kind is built and off, so the hub drops what it held and a
 * press is `switched-off`; `1`, unset, or any other value (said once), it is on.
 */
export function questionExtras(spine: Pick<LazySpine, 'ensure'>, own: { home(): Promise<string | null> }, env: Readonly<Record<string, string | undefined>>, log: (line: string) => void): { question: QuestionOptions } {
  const value = env.MAWS_QUESTION_STORE;
  if (value !== undefined && value !== '1' && value !== '0') log('MAWS_QUESTION_STORE is neither 1 nor 0; taken as unset');
  return { question: { source: questionSource(spine, () => own.home()), closed: closedQuestionSource(() => own.home()), on: value !== '0' } };
}
