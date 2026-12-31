// One machine's sheet host over the store (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M7), as the
// hosted store's H7 writes it (Z7, the table "on a store's sheet host": docs/doperpowers/plans/2026-12-06-hosted-store-
// h7-components.md). An adapter, and nothing more: each member does what that table says from the store layer and holds
// no rule of its own. A Send is one press whose every bound is read from what the sheet drew (S16, `pressLinesOf`); a
// reference's bytes are decoded by the reference's own kind (`bodyOfBytes`); an option's HTML preview runs on the frame
// host (C9). What differs between surfaces (Fleet Web's page, the app) is handed in: whose lines they are, how a link
// opens, whether a diagram draws, and how a file is had at an address.
//
// A surface that copies the closed questions' kind (@shared/sheet/closed-store) gives their history too (`closedHistory`):
// each is read from the hub when the person asks for it, since a sheet can have hundreds.
import { STORE_KINDS, type Hex64, type StoreRead } from 'org-protocol';
import type { AttachedFileLoad } from '@shared/attached-files/host';
import type { AttachedKind } from '@shared/attached-files/kinds';
import { CLOSED_KIND, closedAt, closedId, closedOf } from '@shared/sheet/closed-store';
import { SheetLineSchema, type SheetLine, type SheetReference } from '@shared/sheet/model';
import { bodyOfBytes, imageBody, type pressBy, pressLinesOf, pressUploadHash, pressUploadName, QuestionBodySchema, type QuestionPressBound, type QuestionPressLine } from '@shared/sheet/store';
import type { SheetShown } from '@shared/sheet/store-host';
import type { SealedFrameHost } from '@shared/sealed-frame/host';
import type { StorePress } from '@shared/store-host/host';
import type { SheetHistory, StoreSheetHost } from '../../../renderer/src/sheet/host';
import { StoreRefused, type StoreClient } from '../client';
import type { MachineCopy, StoreCopy } from '../copy';
import { refusalWords, type PressAct, type Pressing } from '../press';
import { unitPresses } from '../parts';

const QUESTION = STORE_KINDS.question;

/** What the machine stamps a line of this surface's press with, by its device's class (`pressBy`). */
export type SheetBy = ReturnType<typeof pressBy>;

export type SheetHostDeps = {
  machine: string; // the machine's ref
  copy: Pick<StoreCopy, 'records' | 'presses'>;
  acts: Pick<Pressing, 'press' | 'again' | 'upload'> & { cancelPress(machine: string, key: string): Promise<unknown> };
  client: Pick<StoreClient, 'fileBytes'>;
  frames: Pick<SealedFrameHost, 'frame'>; // C9: an option's HTML preview runs on the frame host, as a task's block does
  by: SheetBy;
  openLink: (url: string, options?: { external?: boolean }) => void;
  /** Whether a closed `mermaid` fence of an agent's text draws as a diagram on this surface (S19). */
  diagrams: boolean;
  /** The bytes a record's envelope names, at an address of the surface's own making. Absent: this surface draws no file. */
  file?: (kind: string, record: string, sha256: Hex64) => AttachedFileLoad;
  log: (line: string, error?: unknown) => void;
};

/** A store's sheet host for one machine. */
export function storeSheetHost(deps: SheetHostDeps): StoreSheetHost {
  const { machine, copy, acts } = deps;
  return {
    by: deps.by,
    newKey: () => crypto.randomUUID(),
    openLink: deps.openLink,
    sessionHeld: false,
    markdown: { diagrams: deps.diagrams },
    frame: (document) => deps.frames.frame(document),
    async body(session, of) {
      // An answer's pictures and a long answer's text are not copied up (H4's fifth proposal).
      if (!('ref' in of)) return { kind: 'gone' };
      const at = referenceAt(copy.records(machine, QUESTION), session, of.ref);
      if (at === null) return { kind: 'gone' };
      let bytes: Uint8Array;
      try {
        bytes = await deps.client.fileBytes(machine, of.ref, { kind: QUESTION, record: session });
      } catch (error) {
        if (error instanceof StoreRefused && error.error === 'not-found') return { kind: 'gone' };
        throw error;
      }
      return bodyOfBytes(at, bytes);
    },
    ...(deps.file !== undefined && { file: async (session, file) => fileOf(deps.file!, QUESTION, copy.records(machine, QUESTION).find((r) => r.envelope.id === session), file) }),
    async saveImage(_session, image) {
      try {
        return { ok: true, path: pressUploadName(await acts.upload(machine, image.bytes), image.mediaType) };
      } catch (error) {
        return { ok: false, why: refusalWords(error) };
      }
    },
    async press(session, lines, shown, tried) {
      const signed = pressLinesOf(lines, shown);
      if (signed === null) return { sent: 'no', message: 'A question this answers is no longer as it was shown. Nothing was sent.' };
      return acts.press({ ...questionPress(machine, session, signed, shown), ...(tried && { tried: true as const }) });
    },
    again: (press) => acts.again(press),
    cancel: (press) => void acts.cancelPress(machine, press).catch((error: unknown) => deps.log(`cancelling ${press}`, error)),
  };
}

/** A file a record's envelope names under the type asked, and no other. */
function fileOf(at: NonNullable<SheetHostDeps['file']>, kind: string, record: StoreRead | undefined, { sha256, kind: type }: { sha256: string; kind: AttachedKind }): AttachedFileLoad {
  return record?.envelope.bytes.some((b) => b.sha256 === sha256 && b.type === type) === true ? at(kind, record.envelope.id, sha256) : { ok: false, why: 'gone' };
}

/** How long the hub is waited for, for what the person asked to see. */
const HISTORY_WAIT_MS = 20_000;

export type HistoryDeps = Pick<SheetHostDeps, 'machine' | 'client'> & {
  copy: Pick<StoreCopy, 'machines' | 'records' | 'ask' | 'subscribe'>;
  file: NonNullable<SheetHostDeps['file']>;
};

/** A machine's previous questions as the hub keeps them; `upload`: a picture of an answer, by the name the answer has it under. */
export function closedHistory(deps: HistoryDeps): SheetHistory & { upload(session: string, path: string): ReturnType<StoreSheetHost['body']> } {
  const { machine, copy, client } = deps;
  const heldOf = (session: string) => copy.records(machine, CLOSED_KIND).filter((r) => closedAt(r.envelope.id)?.session === session);
  const heldAs = (id: string) => copy.records(machine, CLOSED_KIND).find((r) => r.envelope.id === id);
  /** Asks for records and waits until each is read, or no longer listed. False: the hub sent none of them for a while. */
  const have = (ids: readonly string[]): Promise<boolean> => {
    copy.ask(machine, CLOSED_KIND, ids);
    const lacking = () => {
      const listed = new Set(listedClosed(copy.machines().find((m) => m.ref === machine)));
      for (const { envelope } of copy.records(machine, CLOSED_KIND)) listed.delete(envelope.id);
      return ids.filter((id) => listed.has(id)).length;
    };
    let left = lacking();
    if (left === 0) return Promise.resolve(true);
    return new Promise((resolve) => {
      const end = (all: boolean) => {
        clearTimeout(timer);
        off();
        resolve(all);
      };
      let timer = setTimeout(() => end(false), HISTORY_WAIT_MS);
      const off = copy.subscribe(() => {
        const now = lacking();
        if (now === 0) return end(true);
        if (now < left) {
          clearTimeout(timer);
          timer = setTimeout(() => end(false), HISTORY_WAIT_MS);
        }
        left = now;
      });
    });
  };
  const bytesOf = async (record: StoreRead, sha256: string): Promise<Uint8Array | null> => {
    if (!record.envelope.bytes.some((b) => b.sha256 === sha256)) return null;
    try {
      return await client.fileBytes(machine, sha256, { kind: CLOSED_KIND, record: record.envelope.id });
    } catch (error) {
      if (error instanceof StoreRefused && error.error === 'not-found') return null;
      throw error;
    }
  };
  return {
    async list(session) {
      const listed = listedClosed(copy.machines().find((m) => m.ref === machine)).filter((id) => closedAt(id)!.session === session);
      if (!(await have(listed))) return null; // a list that lacks some would read as all there are
      const lines = heldOf(session).flatMap((record) => closedOf(record)?.line ?? []);
      const number = (id: string) => Number(id.slice(1));
      return lines.sort((a, b) => b.at.localeCompare(a.at) || number(b.id) - number(a.id));
    },
    async question(session, id) {
      await have([closedId(session, id)]);
      const record = heldAs(closedId(session, id));
      const body = record === undefined ? null : closedOf(record);
      return body === null ? null : { ...body.closed, ...(body.cut && { cut: true as const }) };
    },
    async body(session, id, ref) {
      const record = heldAs(closedId(session, id));
      const closed = record === undefined ? undefined : closedOf(record)?.closed;
      const reference = closed?.kept === 'whole' ? closed.question.references.find((r) => r.sha256 === ref) : undefined;
      const bytes = record === undefined || reference === undefined ? null : await bytesOf(record, ref);
      return bytes === null ? { kind: 'gone' } : bodyOfBytes(reference!, bytes);
    },
    file: async (session, id, file) => fileOf(deps.file, CLOSED_KIND, heldAs(closedId(session, id)), file),
    get mac() {
      return copy.machines().find((m) => m.ref === machine)?.name;
    },
    async upload(session, path) {
      for (const record of heldOf(session)) {
        const picture = closedOf(record)?.pictures.find((each) => each.path === path);
        const bytes = picture === undefined ? null : await bytesOf(record, picture.sha256);
        if (bytes !== null) return imageBody(picture!.type, bytes);
      }
      return { kind: 'gone' };
    },
  };
}

/** The closed questions a machine's index lists, by their records' ids: known before any is read. */
export function listedClosed(machine: Pick<MachineCopy, 'kinds'> | undefined): string[] {
  const kind = machine?.kinds.find((entry) => entry.kind === CLOSED_KIND);
  return kind?.form === 'whole' ? kind.records.flatMap(({ id }) => (closedAt(id) === null ? [] : [id])) : [];
}

/** A Send's press: kind `question`, the record its storage session, `bound` the keeper and its generation the sheet drew
 * (S16), the lines as signed, and the hashes of the pictures they name as its `bytes`. */
export function questionPress(machine: string, session: string, lines: QuestionPressLine[], shown: SheetShown): PressAct {
  const bound: QuestionPressBound = { keeper: shown.keeper, keeperGen: shown.keeperGen };
  const hashes = lines.flatMap((line) => (line.images ?? []).map(pressUploadHash).filter((hash): hash is string => hash !== null));
  return { machine, kind: QUESTION, record: session, bound, lines, bytes: [...new Set(hashes)] };
}

/** The reference a record's open questions name under `sha256`, where the record's envelope names those bytes too;
 * null where either does not, or the body does not read. */
export function referenceAt(records: readonly StoreRead[], session: string, sha256: string): SheetReference | null {
  const record = records.find((r) => r.envelope.id === session);
  if (record === undefined || !record.envelope.bytes.some((b) => b.sha256 === sha256)) return null;
  const body = QuestionBodySchema.safeParse(record.body);
  if (!body.success || !('items' in body.data)) return null;
  for (const item of body.data.items) {
    if (item.part !== 'open') continue;
    const reference = item.question.references.find((r) => r.sha256 === sha256);
    if (reference !== undefined) return reference;
  }
  return null;
}

/**
 * A press's lines as signed, read back into the sheet's own: each less its `bound`, stamped with `by`, this surface's.
 * Provisional: the hub's read does not say which device pressed, so a press made in the MAWS app reads `desk` on Fleet
 * Web's page until it is answered, which feeds the drawing alone (no component decides by a line's `by`; the plan's M7,
 * its Limits).
 */
const linesBy = (by: SheetBy) =>
  unitPresses<SheetLine>((lines) => {
    const read: SheetLine[] = [];
    for (const line of lines) {
      const parsed = SheetLineSchema.safeParse({ ...Object.fromEntries(Object.entries(line).filter(([field]) => field !== 'bound')), by });
      if (!parsed.success) return null;
      read.push(parsed.data);
    }
    return read;
  });
const sheetLines: Record<SheetBy, ReturnType<typeof linesBy>> = { desk: linesBy('desk'), maws: linesBy('maws') };

/** The sheet's `presses` for one machine (Z7: every press of the member's the copy shows for questions, and every one
 * this page sent from the moment its sending settled). */
export const sheetPresses = (copy: Pick<StoreCopy, 'presses'>, machine: string, by: SheetBy): StorePress<SheetLine>[] => sheetLines[by](copy.presses(machine, QUESTION));
