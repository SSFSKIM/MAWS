// One machine's sheet host over the store (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M7), as the
// hosted store's H7 writes it (Z7, the table "on a store's sheet host": docs/doperpowers/plans/2026-12-06-hosted-store-
// h7-components.md). An adapter, and nothing more: each member does what that table says from the store layer and holds
// no rule of its own. A Send is one press whose every bound is read from what the sheet drew (S16, `pressLinesOf`); a
// reference's bytes are decoded by the reference's own kind (`bodyOfBytes`); an option's HTML preview runs on the frame
// host (C9). What differs between surfaces (Fleet Web's page, the app) is handed in: whose lines they are, how a link
// opens, and whether a diagram draws.
import { STORE_KINDS, type StoreRead } from 'org-protocol';
import { SheetLineSchema, type SheetLine, type SheetReference } from '@shared/sheet/model';
import { bodyOfBytes, type pressBy, pressLinesOf, pressUploadHash, pressUploadName, QuestionBodySchema, type QuestionPressBound, type QuestionPressLine } from '@shared/sheet/store';
import type { SheetShown } from '@shared/sheet/store-host';
import type { SealedFrameHost } from '@shared/sealed-frame/host';
import type { StorePress } from '@shared/store-host/host';
import type { StoreSheetHost } from '../../../renderer/src/sheet/host';
import { StoreRefused, type StoreClient } from '../client';
import type { StoreCopy } from '../copy';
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
