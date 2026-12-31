// The `closed-question` kind's seam (docs/doperpowers/specs/2026-12-31-hosted-page-whole-design.md, section 3): what
// closed on this machine's sheets, read from each record's `state.json` and `closed/<id>.json` by the sheet's own reader
// (../services/sheet/closed.ts says why one read of the state is enough), with no spine.
//
// A record is read again only where its files' stamp moved, since every ask and answer on the machine asks for a read of
// them all, and a closing of it that was read whole is taken as it was: it does not change. One past its days is let go. Each closing names only files that are there: a record waits at the hub for every file it names, so one that is
// gone would keep its question from ever being shown. A file is proved by hashing it, once while its size and time stand;
// one the engine then finds gone clears what is held, so the next read leaves it out.
import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { STORE_FILE_MAX_BYTES } from 'org-protocol';
import { kindOfBytes } from '@shared/attached-files/kinds';
import { closedLines, closedQuestion } from '@shared/sheet/closed';
import { CLOSED_KEPT_MS, type ClosedQuestionSource, type ClosedSheet, type HeldClosing } from '@shared/sheet/closed-store';
import { keeperOf, SheetImageTypeSchema } from '@shared/sheet/model';
import { readClosedFile } from '../services/sheet/files';
import { recordIo, sheetRoot, stateOf } from '../services/sheet/reader';
import { hashOf, isRealDirectory, sheetStamps, watchSheets } from './sheet-root';

type Proof = { of: string; sha256: string; size: number; type: string | null };

export function closedQuestionSource(home: () => Promise<string | null>, now: () => number = Date.now): ClosedQuestionSource {
  const held = new Map<string, { stamp: string; sheet: ClosedSheet | null }>();
  const proofs = new Map<string, Proof>();
  const where = new Map<string, string>(); // by hash, where a closing's file is

  async function prove(path: string): Promise<Proof | null> {
    const st = await lstat(path, { bigint: true }).catch(() => null);
    if (st === null || !st.isFile()) return null;
    const of = `${st.size}:${st.mtimeNs}`;
    const known = proofs.get(path);
    if (known?.of === of) return known;
    const read = await hashOf(path, STORE_FILE_MAX_BYTES);
    if (read === null) return null;
    const proof = { of, sha256: read.sha256, size: read.size, type: kindOfBytes(read.head) };
    proofs.set(path, proof);
    return proof;
  }

  async function closing(record: string, dirs: { refs: boolean; uploads: boolean }, line: HeldClosing['line'], closed: NonNullable<ReturnType<typeof closedQuestion>>, short: HeldClosing['short']): Promise<HeldClosing> {
    const files = new Map<string, HeldClosing['files'][number]>();
    const pictures: HeldClosing['pictures'] = [];
    const take = (path: string, { sha256, size }: Proof, type: string) => {
      files.set(sha256, { sha256, size, type });
      where.set(sha256, path);
    };
    if (closed.kept === 'whole') {
      for (const image of dirs.uploads ? (closed.answer?.images ?? []) : []) {
        const path = join(record, image); // `uploads/<name>`, held to a pattern with no other separator (SheetQueuedSchema)
        const proof = await prove(path);
        const type = SheetImageTypeSchema.safeParse(proof?.type);
        if (proof === null || !type.success) continue;
        take(path, proof, type.data);
        pictures.push({ path: image, sha256: proof.sha256, type: type.data });
      }
      for (const reference of dirs.refs ? closed.question.references : []) {
        const type = reference.kind === 'text' ? 'text/plain' : SheetImageTypeSchema.safeParse(reference.mediaType).data;
        const path = join(record, 'refs', reference.sha256);
        const proof = type === undefined ? null : await prove(path);
        if (proof?.sha256 === reference.sha256) take(path, proof, type!);
      }
    }
    return { line, closed, short, files: [...files.values()], pictures };
  }

  /** What closed in one record since `since`; null where there is none this build reads. */
  async function sheetAt(found: string, storage: string, since: number, before: readonly HeldClosing[]): Promise<ClosedSheet | null> {
    const state = await stateOf(found, storage, recordIo);
    if (state === null) return null;
    const record = join(sheetRoot(found), storage);
    const lines = closedLines(state.closed).filter(({ at }) => Date.parse(at) > since);
    const dirs = { refs: lines.length > 0 && (await isRealDirectory(join(record, 'refs'))), uploads: lines.length > 0 && (await isRealDirectory(join(record, 'uploads'))) };
    const closings: HeldClosing[] = [];
    for (const line of lines) {
      const known = before.find((closing) => closing.closed.kept === 'whole' && closing.line.id === line.id && closing.line.at === line.at && closing.line.how === line.how);
      if (known !== undefined) {
        closings.push(known);
        continue;
      }
      const closed = closedQuestion(state.closed, line.id, await readClosedFile(record, line.id));
      const short = closedQuestion(state.closed, line.id, null);
      if (closed !== null && short !== null) closings.push(await closing(record, dirs, line, closed, short));
    }
    return { session: storage, keeper: keeperOf(state), keeperGen: state.keeperGen ?? 0, formerKeepers: state.formerKeepers ?? [], closings };
  }

  const source: ClosedQuestionSource = {
    async stamps() {
      const found = await home();
      return found === null ? null : sheetStamps(found);
    },
    watch: (changed) => watchSheets(home, changed),
    async read(since) {
      const found = await home();
      const listed = found === null ? null : await sheetStamps(found);
      if (found === null || listed === null) return null;
      const there = new Set(listed.map(([storage]) => storage));
      for (const storage of [...held.keys()]) if (!there.has(storage)) held.delete(storage);
      const sheets: ClosedSheet[] = [];
      for (const [storage, stamp] of listed) {
        let known = held.get(storage);
        if (known?.stamp !== stamp) known = { stamp, sheet: await sheetAt(found, storage, since, known?.sheet?.closings ?? []) };
        const closings = known.sheet?.closings.filter(({ line }) => Date.parse(line.at) > since) ?? [];
        const sheet = known.sheet === null ? null : { ...known.sheet, closings };
        held.set(storage, { stamp, sheet });
        if (sheet !== null && closings.length > 0) sheets.push(sheet);
      }
      const named = new Set(sheets.flatMap(({ closings }) => closings.flatMap(({ files }) => files.map(({ sha256 }) => sha256))));
      for (const sha256 of [...where.keys()]) if (!named.has(sha256)) where.delete(sha256);
      const paths = new Set(where.values());
      for (const path of [...proofs.keys()]) if (!paths.has(path)) proofs.delete(path);
      return sheets;
    },
    async file(sha256) {
      // a daemon that started again owes a file before it has read anything
      if (!where.has(sha256)) await source.read(now() - CLOSED_KEPT_MS);
      const path = where.get(sha256);
      if (path !== undefined && (await hashOf(path, STORE_FILE_MAX_BYTES))?.sha256 === sha256) return path;
      where.delete(sha256);
      held.clear();
      proofs.clear();
      return null;
    },
  };
  return source;
}
