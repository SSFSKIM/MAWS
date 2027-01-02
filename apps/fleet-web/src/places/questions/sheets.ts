// Questions' sheets (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M7b; the hosted store's H7, Z7, "The
// sheet", S18): each machine's question records as H7's `sheetOfRecord` reads them under the presses its copy holds,
// the overview's parts from them, and the record an address opens. A question's record holds no title of its session: it is
// the one the machine's Messages give (the `inbox` kind's heads, which list every question asked), and a session none of
// them names, or a machine that sends none, takes its name from its `session` record, which also says whether it runs, or has
// the row "Session ‹id›".
//
// A sheet with nothing open has no question record. Its closed questions are records of their own (@shared/sheet/
// closed-store), known here by their ids until someone asks to read them: they never count, and nothing waits on them.
//
// What a sheet says of itself is `summaryOf` here, for the list, its counts and the tab alike: a question the person
// answered or dismissed waits on them no more from the moment the hub has the press, whatever the copy still shows.
import { inboxSort, INBOX_KIND } from '@shared/inbox-store/records';
import { STORE_KINDS, type StoreIndexKind, type StoreRead } from 'org-protocol';
import { SESSION_KIND, SessionBodySchema } from '@shared/fleet/records';
import { peerStateOf } from '@shared/peers/model';
import { CLOSED_KIND, closedAt, closedId, closedOf, type ClosedBody } from '@shared/sheet/closed-store';
import { sentOfVerdicts, sheetOfRecord, sheetsAt, summaryOf as copiedSummary, type CopiedSheet } from '@shared/sheet/store';
import { sheetTakes } from '@shared/sheet/store-host';
import { SEND_MAX_LINES } from '@shared/sheet/words';
import type { SheetLine, SheetModel, SheetSummary } from '@shared/sheet/model';
import type { PartCopy, StorePress } from '@shared/store-host/host';
import { listed, movedAway, needsPerson, settledOf, SHEET_WORDS, summaryUnder, type RowDismissal, type SheetPart, type StoreSheetHost } from '../../../../../src/renderer/src/sheet';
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

/** A sheet's row, as the presses leave it. */
export function summaryOf(sheet: Extract<CopiedSheet, { is: 'sheet' | 'unreadable' }>, presses: readonly StorePress<SheetLine>[], title: string | null = null): SheetSummary {
  const summary = copiedSummary(sheet, title);
  return sheet.is === 'sheet' ? summaryUnder(summary, sheet, presses) : summary;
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

/** A part with the sheets its rows are of, by their sessions, and the presses they were read under. */
export type DrawnPart = SheetPart & { copy: PartCopy; sheets: ReadonlyMap<string, CopiedSheet>; presses: readonly StorePress<SheetLine>[] };

/** The overview's parts: one a machine that serves the store, its sheets' rows and its stubs. */
export function sheetParts(copy: Pick<StoreCopy, 'records' | 'presses'>, machines: readonly MachineCopy[]): DrawnPart[] {
  return partsOf(machines, QUESTION).map(({ machine, copy: part }) => {
    const { sheets, presses } = copiedSheets(copy, machine.ref);
    return {
      machine,
      sessions: sheets.flatMap((sheet) => {
        if (sheet.is === 'too-large') return [];
        const { title, live } = sessionOf(copy, machine.ref, sheet.session, sheet.keeper);
        return [{ ...summaryOf(sheet, presses, title), live }];
      }),
      stubs: sheets.flatMap((sheet) => (sheet.is === 'too-large' ? [{ session: sheet.session, title: sheet.title }] : [])),
      copy: part,
      sheets: new Map(sheets.map((sheet) => [sheet.session, sheet])),
      presses,
    };
  });
}

/**
 * A row's Dismiss: the card's own line for each open question of it, in one press bounded by what was drawn (S16). None
 * where a card would offer none, and while one of the sheet's presses may not have arrived, which its card sends again.
 */
export function dismissalOf(part: DrawnPart, summary: SheetSummary, host: Pick<StoreSheetHost, 'press' | 'newKey' | 'by'>): RowDismissal | null {
  const sheet = part.sheets.get(summary.session);
  if (sheet?.is !== 'sheet' || sheet.fellBack || !sheetTakes(part.copy).takes) return null;
  const ids = (summary.openIds ?? []).slice(0, SEND_MAX_LINES);
  const { questions } = sheet.shown;
  if (ids.length === 0 || ids.some((id) => sheet.tooLarge.questions.has(id) || !Object.hasOwn(questions, id))) return null;
  if (part.presses.some((press) => press.record === sheet.session && press.standing.state === 'unknown')) return null;
  return {
    ids,
    async send() {
      const pressed = await host.press(sheet.session, ids.map((id) => ({ v: 1, key: host.newKey(), kind: 'dismiss', id, by: host.by })), sheet.shown);
      return pressed.sent === 'recorded' ? null : pressed.sent === 'unknown' ? SHEET_WORDS.store.notKnown : SHEET_WORDS.notSentNote(pressed.message);
    },
  };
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
  const newest = Math.max(0, ...[...drawn].map(numberOf));
  return { ids, older: drawn.size < newest };
}

const NONE_CLOSED: ReadonlyMap<string, ClosedBody> = new Map();
const bodies = new WeakMap<readonly StoreRead[], ReadonlyMap<string, ClosedBody>>();
/** What the closed questions read so far say of their sheets, each by its newest one read. */
function closedSheets(copy: Pick<StoreCopy, 'records'>, machine: string): ReadonlyMap<string, ClosedBody> {
  const records = copy.records(machine, CLOSED_KIND);
  if (records.length === 0) return NONE_CLOSED;
  const known = bodies.get(records);
  if (known !== undefined) return known;
  const sheets = new Map<string, ClosedBody>();
  for (const record of records) {
    const body = closedOf(record);
    const before = body === null ? undefined : sheets.get(body.session);
    if (body !== null && (before === undefined || numberOf(before.line.id) < numberOf(body.line.id))) sheets.set(body.session, body);
  }
  bodies.set(records, sheets);
  return sheets;
}

/** What a sheet with nothing open is drawn from: with the verdicts of its last presses, whose notes stand at its head. */
function emptySheet(session: string, body: ClosedBody | undefined, presses: readonly StorePress<SheetLine>[]): Extract<CopiedSheet, { is: 'sheet' }> {
  const { keeper, keeperGen, formerKeepers } = body ?? { keeper: session, keeperGen: 0, formerKeepers: [] };
  const model: SheetModel = { v: 1, session, seq: 0, open: [], hidden: [], sent: sentOfVerdicts(presses.filter((press) => press.record === session)), pending: [], closed: {} };
  return { is: 'sheet', session, keeper, keeperGen, formerKeepers, fellBack: false, model, tooLarge: { questions: new Set(), outcomes: new Set() }, shown: { keeper, keeperGen, questions: {} }, settling: new Map() };
}

// ---- What an address opens -----------------------------------------------------------------------------------------------

export type Addressed = ({ is: 'reading' } | { is: 'none' } | { is: 'sheet'; sheet: CopiedSheet; closed: boolean /* it has nothing open: its previous questions alone */; others: CopiedSheet[] }) & {
  ask: string[]; // the closed questions to read, for what they say of their sheets
};

/**
 * What `/machines/<ref>/s/<id>` opens on a machine that serves the store (S18, the composite's writer's ruling of
 * 2026-12-06): the sheet stored under the id, else one the id keeps now, else one it formerly kept; of each, one with a
 * question record before one with closed questions alone. `others`: the id's other sheets known here, in that order (C8's
 * "Other sheets of this conversation").
 *
 * `reading` while what is not read yet could come before what is known: a record the index lists under the id, and, before
 * a sheet it only formerly kept or none at all, any other, since only a record names the conversation its sheet has moved
 * to. So an address is not opened on another sheet before its own has arrived, nor said to name nothing. `shown`: the
 * sheet the page shows at this address already, which stays through such a wait.
 */
export function addressed(copy: Pick<StoreCopy, 'records' | 'presses'>, machine: MachineCopy, id: string, shown: { session: string; closed: boolean } | null = null): Addressed {
  if (!machine.indexed) return { is: 'reading', ask: [] };
  const { sheets, presses } = copiedSheets(copy, machine.ref);
  const closings = closedIn(machine);
  const bodies = closedSheets(copy, machine.ref);
  const stored = new Set(sheets.map(({ session }) => session));
  const held = new Set(copy.records(machine.ref, QUESTION).map((read) => read.envelope.id));
  const kind = machine.kinds.find((entry) => entry.kind === QUESTION);
  const coming = new Set(kind?.form === 'whole' ? kind.records.flatMap((record) => (held.has(record.id) ? [] : [record.id])) : []);
  // One whose question record is on its way has something open, and is not drawn as if it had not: its drafts would go
  const closed = [...closings.keys()].filter((session) => !stored.has(session) && !coming.has(session));
  const roles = sheetsAt(sheets, id);
  const ways = [
    [...(roles.own === null ? [] : [roles.own]), ...closed.filter((session) => session === id)],
    roles.keeps,
    closed.filter((session) => session !== id && bodies.get(session)?.keeper === id),
    roles.kept,
    closed.filter((session) => bodies.get(session)?.formerKeepers.includes(id)),
  ];
  const sheetOf = (session: string): CopiedSheet => sheets.find((sheet) => sheet.session === session) ?? emptySheet(session, bodies.get(session), presses);
  const newestOf = (session: string) => closedId(session, closings.get(session)![0]!);
  const open = (session: string): Addressed => ({
    is: 'sheet',
    sheet: sheetOf(session),
    closed: !stored.has(session),
    others: [...new Set(ways.flat())].filter((other) => other !== session).map(sheetOf),
    ask: stored.has(session) ? [] : [newestOf(session)], // whose its conversation is now
  });
  const waiting = (ask: string[]): Addressed => (shown !== null && (stored.has(shown.session) || (shown.closed && closings.has(shown.session))) ? { ...open(shown.session), ask } : { is: 'reading', ask });

  if (coming.has(id)) return waiting([]);
  const now = ways.slice(0, unread(kind, held) ? 2 : 3).flat()[0]; // an open one that it keeps may be on its way
  if (now !== undefined) return open(now);
  if (unread(kind, held)) return waiting([]);
  const read = new Set(copy.records(machine.ref, CLOSED_KIND).map(({ envelope }) => envelope.id)); // one this build cannot read among them, which says nothing more
  const ask = closed.filter((session) => !bodies.has(session)).map(newestOf).filter((record) => !read.has(record));
  if (ask.length > 0) return waiting(ask);
  const formerly = ways.flat()[0];
  return formerly === undefined ? { is: 'none', ask: [] } : open(formerly);
}

/** Whether the index lists a question record the copy does not hold yet: by id where the kind is whole, by count where
 * it comes in streams. */
function unread(kind: StoreIndexKind | undefined, held: ReadonlySet<string>): boolean {
  if (kind === undefined) return false;
  if (kind.form === 'whole') return kind.records.some((record) => !held.has(record.id));
  return held.size < kind.streams.reduce((sum, stream) => sum + (stream.to - stream.from + 1), 0);
}

export interface SheetHead { title: string; stopped: boolean; open: number; cards: boolean /* it draws a card of a question, one whose answer waits to be sent among them */ }
/** What the page's bar and its tab say of the sheet an address opens; null while none is known. */
export function sheetHeadAt(copy: Pick<StoreCopy, 'records' | 'presses'>, machine: MachineCopy, id: string): SheetHead | null {
  const at = machine.store ? addressed(copy, machine, id) : null;
  if (at?.is !== 'sheet') return null;
  const { sheet } = at;
  const { title, live } = sessionOf(copy, machine.ref, sheet.session, sheet.keeper);
  return {
    title: title ?? (sheet.is === 'too-large' ? sheet.title : SHEET_WORDS.overview.untitled(sheet.session)),
    stopped: live === false,
    open: sheet.is === 'sheet' ? summaryOf(sheet, sheetPresses(copy, machine.ref)).open : 0,
    cards: sheet.is === 'sheet' && sheet.model.open.length > 0,
  };
}

export interface ClosedRow {
  machine: { ref: string; name: string };
  session: string;
  title: string;
  waits: string | null; // what its session has not picked up yet; null: nothing
  count: number; // the closed questions the hub keeps of it
  newest: string | null; // the record that says what the row does; null where none closed yet
  at: string | null; // null until one is read
}

/**
 * The sheets with nothing left for the person, of the machines given: first those whose session has not picked up what
 * they did, which stay for as long as it has not; then those closed in the last 14 days, the one closed last first, and
 * those not read yet as listed.
 */
export function closedRows(copy: Pick<StoreCopy, 'records' | 'presses'>, machines: readonly MachineCopy[]): ClosedRow[] {
  const rows = machines.flatMap((machine) => {
    const { ref, name } = machine;
    if (!machine.store) return [];
    const { sheets, presses } = copiedSheets(copy, ref);
    const upper = new Set<string>();
    const settled = new Map<string, { keeper: string; waits: string }>();
    for (const sheet of sheets) {
      const summary = sheet.is === 'too-large' ? null : summaryOf(sheet, presses);
      if (summary === null || needsPerson(summary)) upper.add(sheet.session);
      else if (listed(summary)) settled.set(sheet.session, { keeper: sheet.keeper, waits: settledOf(summary) });
    }
    const bodies = closedSheets(copy, ref);
    const closings = closedIn(machine);
    return [...new Set([...settled.keys(), ...closings.keys()])].flatMap((session): ClosedRow[] => {
      if (upper.has(session)) return [];
      const [body, left, closed = []] = [bodies.get(session), settled.get(session), closings.get(session)];
      const title = sessionOf(copy, ref, session, left?.keeper ?? body?.keeper ?? session).title ?? SHEET_WORDS.overview.untitled(session);
      return [{ machine: { ref, name }, session, title, waits: left?.waits ?? null, count: closed.length, newest: closed.length === 0 ? null : closedId(session, closed[0]!), at: body?.line.at ?? null }];
    });
  });
  return rows.sort((a, b) => Number(b.waits !== null) - Number(a.waits !== null) || (b.at ?? '').localeCompare(a.at ?? ''));
}

const recordings = new WeakMap<StoreRead, ReadonlySet<string>>();
const NONE: ReadonlySet<string> = new Set();
/** What a sheet is drawn with beside its model. By the machine as the copy holds it, which is another object whenever
 * anything of it changed: the page's compiler keeps a call's answer while what it is given is the same. */
export function drawnWith(copy: Pick<StoreCopy, 'records' | 'presses'>, machine: MachineCopy, sheet: Extract<CopiedSheet, { is: 'sheet' }>) {
  return {
    live: sessionOf(copy, machine.ref, sheet.session, sheet.keeper).live,
    previous: previousIn(machine, sheet.session, sheet.model),
    recordings: recordingsOf(copy, machine.ref, sheet.session),
    presses: sheetPresses(copy, machine.ref).filter((press) => press.record === sheet.session),
  };
}

/** Where the sheet of an address went with its session, as the last answer its Mac refused says; null where none does. */
export const movedFrom = (copy: Pick<StoreCopy, 'presses'>, machine: MachineCopy, id: string): string | null =>
  sheetPresses(copy, machine.ref).map((press) => (press.record === id ? movedAway(press.standing) : null)).findLast((text) => text !== null) ?? null;

/** The recordings the hub holds of a sheet's open questions. */
function recordingsOf(copy: Pick<StoreCopy, 'records'>, machine: string, session: string): ReadonlySet<string> {
  const record = copy.records(machine, QUESTION).find((read) => read.envelope.id === session);
  if (record === undefined) return NONE;
  let held = recordings.get(record);
  if (held === undefined) recordings.set(record, (held = new Set(record.envelope.bytes.flatMap(({ sha256, type }) => (type.startsWith('video/') ? [sha256] : [])))));
  return held;
}
