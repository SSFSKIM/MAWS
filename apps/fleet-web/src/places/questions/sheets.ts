// Questions' sheets (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M7b; the hosted store's H7, Z7, "The
// sheet", S18): each machine's question records as H7's `sheetOfRecord` reads them under the presses its copy holds,
// the overview's parts from them, and the record an address opens. A question's record holds no title of its session: it is
// the one the machine's Messages give (the `inbox` kind's heads, which list every question asked), and a session none of
// them names, or a machine that sends none, takes its name from its `session` record, which also says whether it runs, or has
// the row "Session ‹id›".
//
// A sheet with nothing open has no question record. Its closed questions are records of their own (@shared/sheet/
// closed-store), known here by their ids until someone asks to read them: they never count, and nothing waits on them.
import { inboxSort, INBOX_KIND } from '@shared/inbox-store/records';
import { STORE_KINDS, type StoreIndexKind, type StoreRead } from 'org-protocol';
import { SESSION_KIND, SessionBodySchema } from '@shared/fleet/records';
import { peerStateOf } from '@shared/peers/model';
import { CLOSED_KIND, closedAt, closedId, closedOf } from '@shared/sheet/closed-store';
import { sentOfVerdicts, sheetOfRecord, sheetsAt, summaryOf, type CopiedSheet } from '@shared/sheet/store';
import type { SheetLine, SheetModel } from '@shared/sheet/model';
import type { StorePress } from '@shared/store-host/host';
import { listed, SHEET_WORDS, type SheetPart } from '../../../../../src/renderer/src/sheet';
import { listedClosed } from '@shared/store-client/hosts/sheet';
import type { MachineCopy, StoreCopy } from '@shared/store-client/copy';
import { sheetPresses } from '../hosts/surface';
import { headOf } from '../messages/store';
import { partsOf } from '@shared/store-client/parts';

const QUESTION = STORE_KINDS.question;

/** A machine's sheets, each record the copy holds read as the components read it; one that reads as neither a sheet nor
 * a stub is left out. */
export function copiedSheets(copy: Pick<StoreCopy, 'records' | 'presses'>, machine: string): { sheets: CopiedSheet[]; presses: StorePress<SheetLine>[] } {
  const presses = sheetPresses(copy, machine);
  const sheets = copy.records(machine, QUESTION).flatMap((read) => sheetOfRecord(read, presses) ?? []);
  return { sheets, presses };
}

/** What a machine's Messages call its sessions, by a sheet's own session: the newest day's word. */
const named = new WeakMap<readonly StoreRead[], ReadonlyMap<string, string>>(); // by the records' list, which the copy replaces whenever it changes
export function sessionTitles(copy: Pick<StoreCopy, 'records'>, machine: string): ReadonlyMap<string, string> {
  const records = copy.records(machine, INBOX_KIND);
  const known = named.get(records);
  if (known !== undefined) return known;
  const heads = records.flatMap((read) => (inboxSort(read.envelope.id) === 'head' ? (headOf(read) ?? []) : []));
  const titles = new Map<string, string>();
  for (const { sessions, messages } of heads.sort((a, b) => a.day.localeCompare(b.day))) {
    const say = (id: string | null, title: string) => void (id !== null && title !== '' && titles.set(id, title));
    for (const { id, title } of sessions) say(id, title);
    // A sheet can outlive the conversation it was asked in, whose session is another by now
    for (const { open, session } of messages) if (open?.in === 'sheet') say(open.sheet, sessions[session]?.title ?? '');
  }
  named.set(records, titles);
  return titles;
}

/** What the machine says of a sheet's session: its name, and whether a process holds it, null where its kind is not synced. */
export function sessionOf(copy: Pick<StoreCopy, 'records'>, machine: string, session: string, keeper: string): { title: string | null; live: boolean | null } {
  const titles = sessionTitles(copy, machine);
  const record = [keeper, session].flatMap((id) => copy.records(machine, SESSION_KIND).find((read) => read.envelope.id === id) ?? [])[0];
  const row = SessionBodySchema.safeParse(record?.body).data?.row;
  const state = row === undefined ? null : peerStateOf(row.state);
  return { title: titles.get(keeper) ?? titles.get(session) ?? (row?.alias || null), live: state === null ? null : state !== 'stopped' && state !== 'ended' };
}

/** The overview's parts: one a machine that serves the store, its sheets' rows and its stubs. */
export function sheetParts(copy: Pick<StoreCopy, 'records' | 'presses'>, machines: readonly MachineCopy[]): SheetPart[] {
  return partsOf(machines, QUESTION).map(({ machine, copy: part }) => {
    const { sheets } = copiedSheets(copy, machine.ref);
    return {
      machine,
      sessions: sheets.flatMap((sheet) => {
        if (sheet.is === 'too-large') return [];
        const { title, live } = sessionOf(copy, machine.ref, sheet.session, sheet.keeper);
        return [{ ...summaryOf(sheet, title), live }];
      }),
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

// ---- Closed questions --------------------------------------------------------------------------------------------------

const closed = new WeakMap<readonly StoreIndexKind[], ReadonlyMap<string, readonly string[]>>();
const numberOf = (question: string): number => Number(question.slice(1));

/** The closed questions a machine's hub copy lists, by their sheet, the newest asked first. */
export function closedIn(machine: Pick<MachineCopy, 'kinds'>): ReadonlyMap<string, readonly string[]> {
  const known = closed.get(machine.kinds);
  if (known !== undefined) return known;
  const sheets = new Map<string, string[]>();
  for (const id of listedClosed(machine)) {
    const { session, question } = closedAt(id)!;
    sheets.set(session, [...(sheets.get(session) ?? []), question]);
  }
  for (const questions of sheets.values()) questions.sort((a, b) => numberOf(b) - numberOf(a));
  closed.set(machine.kinds, sheets);
  return sheets;
}

/** A sheet's closed questions here, and whether its Mac has older ones: a question's number is never skipped, so one
 * missing below the newest is one the hub no longer keeps. */
export function previousIn(machine: Pick<MachineCopy, 'kinds'>, session: string, model: Pick<SheetModel, 'open' | 'hidden' | 'pending' | 'closed'>): { ids: ReadonlySet<string>; older: boolean } {
  const ids = new Set(closedIn(machine).get(session));
  const drawn = new Set([...ids, ...model.open.map(({ id }) => id), ...model.hidden.map(({ id }) => id), ...model.pending.map(({ id }) => id), ...Object.keys(model.closed)]);
  const newest = Math.max(0, ...[...(ids.size > 0 ? ids : drawn)].map(numberOf));
  return { ids, older: [...drawn].filter((id) => numberOf(id) <= newest).length < newest };
}

/** The record to read of a sheet for what each of its closed questions' says of the sheet itself: its newest one's. */
const newestOf = (machine: Pick<MachineCopy, 'kinds'>): string[] => [...closedIn(machine)].map(([session, [question]]) => closedId(session, question!));

/**
 * The sheet with nothing open that an address names, by S18's order as far as closed questions say it. `ask`: the records
 * to read before that can be said, since only a record names the conversation its sheet has moved to.
 */
export function closedSheetAt(copy: Pick<StoreCopy, 'records'>, machine: MachineCopy, id: string): { is: 'sheet'; session: string } | { is: 'none' } | { is: 'reading'; ask: string[] } {
  if (closedIn(machine).has(id)) return { is: 'sheet', session: id };
  const read = copy.records(machine.ref, CLOSED_KIND);
  const newest = newestOf(machine);
  const bodies = read.flatMap((record) => closedOf(record) ?? []);
  const session = (bodies.find(({ keeper }) => keeper === id) ?? bodies.find(({ formerKeepers }) => formerKeepers.includes(id)))?.session;
  if (session !== undefined) return { is: 'sheet', session };
  const held = new Set(read.map((record) => record.envelope.id));
  const ask = newest.filter((record) => !held.has(record));
  return ask.length > 0 ? { is: 'reading', ask } : { is: 'none' };
}

/** What a sheet with nothing open is drawn from: with the verdicts of its last presses, whose notes stand at its head. */
export function emptySheet(session: string, presses: readonly StorePress<SheetLine>[]): Extract<CopiedSheet, { is: 'sheet' }> {
  const model: SheetModel = { v: 1, session, seq: 0, open: [], hidden: [], sent: sentOfVerdicts(presses), pending: [], closed: {} };
  return { is: 'sheet', session, keeper: session, keeperGen: 0, formerKeepers: [], fellBack: false, model, tooLarge: { questions: new Set(), outcomes: new Set() }, shown: { keeper: session, keeperGen: 0, questions: {} }, settling: new Map() };
}

export interface SheetHead { title: string; stopped: boolean; open: number }
/** What the page's bar and its tab say of the sheet an address opens; null while none is known. */
export function sheetHeadAt(copy: Pick<StoreCopy, 'records' | 'presses'>, machine: MachineCopy, id: string): SheetHead | null {
  if (!machine.store) return null;
  const { sheets } = copiedSheets(copy, machine.ref);
  const at = sheetAt(sheets, machine, new Set(copy.records(machine.ref, QUESTION).map((read) => read.envelope.id)), id);
  const closed = at.is === 'none' ? closedSheetAt(copy, machine, id) : null;
  const sheet = at.is === 'sheet' ? at.sheet : null;
  const session = sheet?.session ?? (closed?.is === 'sheet' ? closed.session : null);
  if (session === null) return null;
  const { title, live } = sessionOf(copy, machine.ref, session, sheet?.keeper ?? session);
  return { title: title ?? (sheet?.is === 'too-large' ? sheet.title : SHEET_WORDS.overview.untitled(session)), stopped: live === false, open: sheet?.is === 'sheet' ? summaryOf(sheet, null).open : 0 };
}

export interface ClosedRow { machine: { ref: string; name: string }; session: string; title: string; count: number; at: string | null /* null until its newest record is read */ }

/** The sheets with nothing open and something closed, of the machines given: the one closed last first, those not read yet as listed. */
export function closedRows(copy: Pick<StoreCopy, 'records' | 'presses'>, machines: readonly MachineCopy[]): ClosedRow[] {
  const rows = machines.flatMap((machine) => {
    const { ref, name } = machine;
    if (!machine.store) return [];
    const open = new Set(copiedSheets(copy, ref).sheets.flatMap((sheet) => (sheet.is === 'too-large' || listed(summaryOf(sheet, null)) ? [sheet.session] : [])));
    const read = new Map(copy.records(ref, CLOSED_KIND).map((record) => [record.envelope.id, closedOf(record)]));
    return [...closedIn(machine)].flatMap(([session, questions]): ClosedRow[] => {
      if (open.has(session)) return [];
      const newest = read.get(closedId(session, questions[0]!));
      const title = sessionOf(copy, ref, session, newest?.keeper ?? session).title ?? SHEET_WORDS.overview.untitled(session);
      return [{ machine: { ref, name }, session, title, count: questions.length, at: newest?.line.at ?? null }];
    });
  });
  return rows.sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''));
}

/** What the rows are read from, by machine. */
export const closedAsks = (machines: readonly MachineCopy[]): [machine: string, ids: string[]][] => machines.filter(({ store }) => store).map((machine) => [machine.ref, newestOf(machine)]);

const recordings = new WeakMap<StoreRead, ReadonlySet<string>>();
const NONE: ReadonlySet<string> = new Set();
/** The recordings the hub holds of a sheet's open questions. */
export function recordingsOf(copy: Pick<StoreCopy, 'records'>, machine: string, session: string): ReadonlySet<string> {
  const record = copy.records(machine, QUESTION).find((read) => read.envelope.id === session);
  if (record === undefined) return NONE;
  let held = recordings.get(record);
  if (held === undefined) recordings.set(record, (held = new Set(record.envelope.bytes.flatMap(({ sha256, type }) => (type.startsWith('video/') ? [sha256] : [])))));
  return held;
}
