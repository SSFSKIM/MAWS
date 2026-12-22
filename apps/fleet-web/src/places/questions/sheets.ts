// Questions' sheets (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M7b; the hosted store's H7, Z7, "The
// sheet", S18): each machine's question records as H7's `sheetOfRecord` reads them under the presses its copy holds,
// the overview's parts from them, and the record an address opens. A session's title is the one Fleet View's `session`
// record gives, which no machine stores yet (FV2), so every row is "Session ‹id›" until it does.
import { STORE_KINDS, type StoreIndexKind } from 'org-protocol';
import { sheetOfRecord, sheetsAt, summaryOf, type CopiedSheet } from '@shared/sheet/store';
import type { SheetLine } from '@shared/sheet/model';
import type { StorePress } from '@shared/store-host/host';
import type { SheetPart } from '../../../../../src/renderer/src/sheet';
import type { MachineCopy, StoreCopy } from '@shared/store-client/copy';
import { sheetPresses } from '../hosts/surface';
import { partsOf } from '@shared/store-client/parts';

const QUESTION = STORE_KINDS.question;

/** A machine's sheets, each record the copy holds read as the components read it; one that reads as neither a sheet nor
 * a stub is left out. */
export function copiedSheets(copy: Pick<StoreCopy, 'records' | 'presses'>, machine: string): { sheets: CopiedSheet[]; presses: StorePress<SheetLine>[] } {
  const presses = sheetPresses(copy, machine);
  const sheets = copy.records(machine, QUESTION).flatMap((read) => sheetOfRecord(read, presses) ?? []);
  return { sheets, presses };
}

/** The overview's parts: one a machine that serves the store, its sheets' rows and its stubs. */
export function sheetParts(copy: Pick<StoreCopy, 'records' | 'presses'>, machines: readonly MachineCopy[]): SheetPart[] {
  return partsOf(machines, QUESTION).map(({ machine, copy: part }) => {
    const { sheets } = copiedSheets(copy, machine.ref);
    return {
      machine,
      sessions: sheets.flatMap((sheet) => (sheet.is === 'too-large' ? [] : [summaryOf(sheet, null)])),
      stubs: sheets.flatMap((sheet) => (sheet.is === 'too-large' ? [{ session: sheet.session, title: sheet.title }] : [])),
      copy: part,
    };
  });
}

/**
 * What `/machines/<ref>/s/<id>` opens on a machine that serves the store (S18, the composite's writer's ruling of
 * 2026-12-06): the record stored under the id, else the one the id keeps now, else one it formerly kept. `held`: the ids
 * of the question records the copy holds now. `reading` while the index lists a record stored under the id that the copy
 * does not hold yet, so the address is not opened on a sheet it only keeps before its own has arrived, and while no
 * sheet answers and the copy has not yet read every record the index lists, so an address that will open is not said to
 * name nothing; `none` once every record is read and none answers.
 */
export function sheetAt(sheets: readonly CopiedSheet[], machine: MachineCopy, held: ReadonlySet<string>, id: string): { is: 'reading' } | { is: 'none' } | { is: 'sheet'; sheet: CopiedSheet } {
  if (!machine.indexed) return { is: 'reading' };
  const kind = machine.kinds.find((entry) => entry.kind === QUESTION);
  if (kind?.form === 'whole' && kind.records.some((record) => record.id === id) && !held.has(id)) return { is: 'reading' };
  const roles = sheetsAt(sheets, id);
  const chosen = roles.own ?? roles.keeps[0] ?? roles.kept[0] ?? null;
  const sheet = chosen === null ? undefined : sheets.find((entry) => entry.session === chosen);
  if (sheet !== undefined) return { is: 'sheet', sheet };
  return unread(kind, held) ? { is: 'reading' } : { is: 'none' };
}

/** Whether the index lists a question record the copy does not hold yet: by id where the kind is whole, by count where
 * it comes in streams. */
function unread(kind: StoreIndexKind | undefined, held: ReadonlySet<string>): boolean {
  if (kind === undefined) return false;
  if (kind.form === 'whole') return kind.records.some((record) => !held.has(record.id));
  return held.size < kind.streams.reduce((sum, stream) => sum + (stream.to - stream.from + 1), 0);
}

/** The id's other records, the conversation's sheets besides the one shown (C8's "Other sheets of this conversation"):
 * the one stored under it, those it keeps, those it formerly kept, in S18's order. */
export function otherSheets(sheets: readonly CopiedSheet[], id: string, shown: string): CopiedSheet[] {
  const roles = sheetsAt(sheets, id);
  const ids = new Set([...(roles.own === null ? [] : [roles.own]), ...roles.keeps, ...roles.kept]);
  ids.delete(shown);
  return [...ids].flatMap((session) => sheets.find((sheet) => sheet.session === session) ?? []);
}
