// Which road a session's sheet of another Mac is drawn from, and what it is drawn from at the hub (the hosted store's H8,
// docs/doperpowers/plans/2026-12-22-hosted-store-h8-app.md, section 6): the Mac's link while it is awake, exactly as
// before, and its copy while main names the record as the store's (`remote.attention`'s `stored`), which is while the app
// shows that Mac offline and until a Send of this device's has settled. Main judges it once for every window; nothing here
// decides it. The sheet's memory is one for both roads (../../stores/sheet.ts), under the record's address.
//
// Read from the window's one copy of the store (../../task-board-app/other-macs.ts). What is given is the same object while
// nothing it was made from moved, since the sheet's components read by identity.
import { useMemo, useSyncExternalStore } from 'react';
import type { StoreRead } from 'org-protocol';
import type { AppSessionId } from '@shared/graph/ids';
import { questionOfItem } from '@shared/attention/sheet-item';
import { addressOf, bareOf, isAddress, machineOf } from '@shared/machine/address';
import { phaseOf, showsOffline } from '@shared/machine/link-phase';
import { SheetLineSchema, type SheetLine, type SheetModel, type SheetSummary } from '@shared/sheet/model';
import { sheetOfRecord, summaryOf, type CopiedSheet } from '@shared/sheet/store';
import { sheetPresses } from '@shared/store-client/hosts/sheet';
import { partCopyOf } from '@shared/store-client/parts';
import type { StoreConnection, StoreUntold } from '@shared/store-client/window';
import { SHEET_WORDS, type PartCopy, type SheetMemory, type StorePress, type StoreSessionSheetProps } from '../../sheet';
import { useAttention, storedKey, type AttentionState, type StoredRecord } from '../../stores/attention';
import { useMachines } from '../../stores/machines';
import { usePhaseClock } from '../../app/machine-mark';
import { otherMacs } from '../../task-board-app/other-macs';
import { otherMacSheetHost } from './store-host';

/** The store's kind a sheet is read from (`STORE_KINDS.question`). */
export const QUESTION = 'question';

type Sheet = Extract<CopiedSheet, { is: 'sheet' }>;
/** A record as the hub's copy has it now, with this member's presses of it. */
export interface Copied {
  sheet: Sheet;
  name: string; // the Mac's
  copy: PartCopy;
  presses: readonly StorePress<SheetLine>[];
}

/** The Sends told as not applied in this window's life, by press: the hub lets go of an answered press's lines, and never
 * had some at all, so the sheet reads them from here (./not-applied.ts keeps them). */
const refused = new Map<string, StoreUntold>();
export function keepRefused(act: StoreUntold): void {
  refused.set(act.press, act);
}
export const isKept = (press: string): boolean => refused.has(press);
export function forgetRefused(): void {
  refused.clear();
}
const linesOf = (act: StoreUntold): SheetLine[] => act.lines.flatMap((line) => {
  const read = SheetLineSchema.safeParse({ ...Object.fromEntries(Object.entries(line).filter(([field]) => field !== 'bound')), by: 'maws' });
  return read.success ? [read.data] : [];
});
/** A told Send as a press its sheet folds: with its lines, and `lost` where the hub has no such press. */
export const refusedPress = (act: StoreUntold): StorePress<SheetLine> => ({ key: act.press, record: act.record, recorded: null, lines: linesOf(act), standing: act.fate ?? { state: 'lost' } });

/** The record's presses, less those its Mac's link ended, those told as not applied among them with their lines. */
function pressesOf(all: readonly StorePress<SheetLine>[], machine: string, record: string): StorePress<SheetLine>[] {
  // One answered that this window did not tell was told by another window or in an earlier run, is another device's, or
  // waits to be told, with its words, by ./not-applied.ts: its verdicts say what the copy lags by, and make no note here.
  const mine = all.flatMap((press) => {
    if (press.record !== record || press.over === true) return [];
    return [press.standing.state === 'answered' && !refused.has(press.key) ? { ...press, quiet: true as const } : press];
  });
  const kept = [...refused.values()].filter((act) => act.machine === machine && act.record === record);
  if (kept.length === 0) return mine;
  const lines = new Map(kept.map((act) => [act.press, act]));
  const held = new Set(mine.map((press) => press.key));
  return [...mine.map((press) => (press.lines === null && lines.has(press.key) ? { ...press, lines: linesOf(lines.get(press.key)!) } : press)), ...kept.filter((act) => !held.has(act.press)).map(refusedPress)];
}

/** This member's presses of a record, as the window holds them, with its Mac's name. */
type Presses = { name: string; presses: readonly StorePress<SheetLine>[] };
/** What `make` gives, made anew only where one of `of` moved. */
function kept<T>(of: readonly unknown[], cache: Map<string, { of: readonly unknown[]; value: T }>, key: string, make: () => T): T {
  const held = cache.get(key);
  if (held !== undefined && held.of.length === of.length && held.of.every((part, i) => part === of[i])) return held.value;
  const value = make();
  cache.set(key, { of, value });
  return value;
}
const pressed = new Map<string, { of: readonly unknown[]; value: Presses }>();
const made = new Map<string, { of: readonly unknown[]; value: Copied | null }>();

/** The presses of a sheet key's record, whether the copy still has the record or not; null for a Mac the hub knows not. */
function pressesNow(key: string | null): Presses | null {
  if (key === null || !isAddress(key)) return null;
  const machine = machineOf(key);
  const entry = otherMacs.machines().find((m) => m.ref === machine);
  if (entry === undefined) return null;
  const all = sheetPresses(otherMacs, machine, 'maws');
  const told = [...refused.values()].filter((act) => act.machine === machine && act.record === bareOf(key));
  return kept([entry.name, all, ...told], pressed, key, () => ({ name: entry.name, presses: pressesOf(all, machine, bareOf(key)) }));
}

/** The record of a sheet key at the hub; null where the copy has none this build reads whole. */
export function copiedOf(key: string | null): Copied | null {
  const mine = pressesNow(key);
  if (key === null || mine === null) return null;
  const machine = machineOf(key);
  const entry = otherMacs.machines().find((m) => m.ref === machine)!;
  const read = otherMacs.records(machine, QUESTION).find((record: StoreRead) => record.envelope.id === bareOf(key));
  if (read === undefined) return null;
  return kept([entry, read, mine], made, key, () => {
    const sheet = sheetOfRecord(read, mine.presses);
    return sheet?.is === 'sheet' ? { sheet, name: entry.name, copy: partCopyOf(entry, QUESTION), presses: mine.presses } : null;
  });
}

/** Whether a press of the record's is still under way: on its way to its Mac, of unknown arrival, or (`queued`) in the
 * record with no verdict for one of its lines yet. */
export const underWay = (key: string, queued: boolean): boolean =>
  (pressesNow(key)?.presses ?? []).some(({ standing, lines }) => {
    if (standing.state === 'waiting' || standing.state === 'handed' || standing.state === 'unknown') return true;
    return queued && standing.state === 'answered' && 'receipt' in standing && standing.receipt.sheet === 'appended' && lines?.some((line) => !Object.hasOwn(standing.verdicts, line.key)) === true;
  });

export const useCopied = (key: string | null): Copied | null => useSyncExternalStore(otherMacs.subscribe, () => copiedOf(key));

/** The store's records on a row, as main last named them, by sheet key. */
export function storedOn(state: Pick<AttentionState, 'stored'>, appSessionId: AppSessionId): string[] {
  if (state.stored.size === 0) return [];
  return [...state.stored.values()].flatMap((record) => (record.row === appSessionId ? [addressOf(record.machine, record.session)] : []));
}

/** Main's word that the store draws this sheet now, or null. */
export const storedRecord = (state: Pick<AttentionState, 'stored'>, key: string | null): StoredRecord | null =>
  key === null || !isAddress(key) ? null : (state.stored.get(storedKey(machineOf(key), bareOf(key))) ?? null);

/** How many of a record's questions wait, by the row's items: what the sheet's tab counts while the store draws it. */
export const waitingOn = (state: Pick<AttentionState, 'bySession'>, appSessionId: AppSessionId, key: string): number =>
  (state.bySession.get(appSessionId) ?? []).filter((item) => questionOfItem(item.id)?.session === bareOf(key)).length;

/** A stored record's summary for the list of a session's other sheets, where its Mac's link has none. */
export function storedSummary(key: string): SheetSummary | null {
  const copied = copiedOf(key);
  return copied === null ? null : summaryOf(copied.sheet, null);
}

/** Why nothing can be sent through the hub now, or null. */
export function hubUnavailable(connection: StoreConnection): string | null {
  if (connection.state === 'up') return null;
  return SHEET_WORDS.store.hubDown[connection.state === 'down' ? connection.cause : 'unreachable'];
}

const NO_ITEMS: readonly never[] = [];

export type StoreMount = Omit<StoreSessionSheetProps, 'memory' | 'onMemory' | 'focus' | 'density' | 'pinNotes' | 'inView'>;

/**
 * The sheet of `key` as the store draws it, or null while it is the link's. `link`: the model the Mac's link last gave, whose
 * drafts are kept. A question a later word of the link settled is not drawn; one that waits and is not in the copy has a
 * line, which says that only its Mac can take an answer.
 */
export function useStoreSheet(appSessionId: AppSessionId, key: string | null, link: SheetModel | null, live: boolean | null): StoreMount | null {
  const record = useAttention((s) => storedRecord(s, key));
  const items = useAttention((s) => (record === null ? NO_ITEMS : (s.bySession.get(appSessionId) ?? NO_ITEMS)));
  const copied = useCopied(record === null ? null : key);
  const connection = useSyncExternalStore(otherMacs.subscribe, otherMacs.connection);
  const machine = key !== null && isAddress(key) ? machineOf(key) : null;
  const now = usePhaseClock();
  const entry = useMachines((s) => (machine === null ? undefined : s.machines.get(machine)));
  return useMemo(() => {
    if (record === null || copied === null || machine === null) return null;
    const { sheet, name, presses } = copied;
    const settled = new Set(record.settled);
    const model = settled.size === 0 ? sheet.model : { ...sheet.model, open: sheet.model.open.filter((question) => !settled.has(question.id)) };
    const offline = entry !== undefined && showsOffline(phaseOf(entry, now));
    const copy: PartCopy = { ...copied.copy, ...(entry !== undefined && { reachable: offline ? { since: entry.generation > 0 ? entry.since : copied.copy.heard } : (true as const) }) };
    const lines = new Map(items.flatMap((item) => {
      const question = questionOfItem(item.id);
      return question?.session === record.session ? [[question.questionId, item.summary] as const] : [];
    }));
    return {
      model,
      host: otherMacSheetHost(machine),
      shown: sheet.shown,
      settling: sheet.settling,
      tooLarge: sheet.tooLarge,
      presses,
      copy,
      machine: { ref: machine, name },
      beside: record.beside.map((id) => ({ id, line: lines.get(id) ?? '' })),
      elsewhere: new Set([...record.beside, ...(link?.open.map((question) => question.id) ?? [])]),
      live: offline ? null : live,
      unavailable: hubUnavailable(connection),
    };
  }, [record, copied, machine, entry, now, items, link, connection, live]);
}

/** What the link's sheet of `key` is given of the store: this device's presses still under way there, whichever
 * window or run of the app made them, with those this window's memory still holds an act of; and the questions the
 * copy lists, whose drafts are kept until the link has read the sheet again. */
export function useCarried(key: string | null, memory: SheetMemory): { carried?: { presses: readonly StorePress<SheetLine>[]; mac: string }; elsewhere?: ReadonlySet<string> } {
  const copied = useCopied(key);
  const all = useSyncExternalStore(otherMacs.subscribe, () => pressesNow(key));
  return useMemo(() => {
    const lines = new Set(memory.acts.map((act) => act.key));
    const names = new Set(memory.acts.map((act) => act.press));
    const presses = all === null ? [] : all.presses.filter((press) => press.mine === true || names.has(press.key) || press.lines?.some((line) => lines.has(line.key)) === true);
    return { ...(presses.length > 0 && { carried: { presses, mac: all!.name } }), ...(copied !== null && { elsewhere: new Set(copied.sheet.model.open.map((question) => question.id)) }) };
  }, [copied, all, memory]);
}

/** Before `lines` go over the link: main notes it of each press of this device's that carries one of them, so a Take back in
 * any window or later run withdraws them there too. Null where there is none. */
export function noteTried(key: string, lines: readonly SheetLine[]): Promise<unknown> | null {
  const keys = new Set(lines.map((line) => line.key));
  const under = (pressesNow(key)?.presses ?? []).filter((press) => press.mine === true && press.tried !== true && press.lines?.some((line) => keys.has(line.key)));
  return under.length === 0 ? null : Promise.all(under.map((press) => otherMacs.note(press.key, 'tried')));
}

/** Whether the store draws a sheet of this session now, whatever its Mac's link serves. */
export const drawsStored = (appSessionId: AppSessionId): boolean => storedOn(useAttention.getState(), appSessionId).length > 0;
