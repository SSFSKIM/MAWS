// Questions' sheets (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M7b; the hosted store's H7, Z7, "The
// sheet", S18): each machine's question records as H7's `sheetOfRecord` reads them under the presses its copy holds,
// the overview's parts from them, and the record an address opens. A session's title is the one Fleet View's `session`
// record gives, which no machine stores yet (FV2), so every row is "Session ‹id›" until it does.
import { STORE_KINDS, type StoreIndexKind } from 'org-protocol';
import { sheetOfRecord, sheetsAt, summaryOf, type CopiedSheet } from '@shared/sheet/store';
import type { SheetLine } from '@shared/sheet/model';
import type { StorePress } from '@shared/store-host/host';
import type { SheetPart } from '../../../../../src/renderer/src/sheet';
import type { MachineCopy, StoreCopy } from '../../store/copy';
import { sheetPresses } from '../hosts/sheet';
import { partsOf } from '../parts';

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
 * What `/machines/<ref>/s/<id>` opens (S18, the composite's writer's ruling of 2026-12-06): the record stored under the
 * id, else the one the id keeps now, else one it formerly kept. `reading` while the copy has not yet read every record
 * its index lists for the machine, so an address that will open is not said to name nothing; `none` once it has.
 */
export function sheetAt(sheets: readonly CopiedSheet[], machine: MachineCopy | undefined, held: number, id: string): { is: 'reading' } | { is: 'none' } | { is: 'sheet'; sheet: CopiedSheet } {
  const roles = sheetsAt(sheets, id);
  const chosen = roles.own ?? roles.keeps[0] ?? roles.kept[0] ?? null;
  const sheet = chosen === null ? undefined : sheets.find((entry) => entry.session === chosen);
  if (sheet !== undefined) return { is: 'sheet', sheet };
  return machine === undefined || held < listedCount(machine) ? { is: 'reading' } : { is: 'none' };
}

/** How many question records the machine's index lists: what the copy holds once it has read them all. */
function listedCount(machine: MachineCopy): number {
  if (!machine.indexed) return Number.POSITIVE_INFINITY;
  const kind: StoreIndexKind | undefined = machine.kinds.find((entry) => entry.kind === QUESTION);
  if (kind === undefined) return 0;
  return kind.form === 'whole' ? kind.records.length : kind.streams.reduce((sum, stream) => sum + (stream.to - stream.from + 1), 0);
}
