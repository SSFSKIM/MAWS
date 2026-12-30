// The window's store of the question sheets (docs/doperpowers/plans/2026-11-23-question-sheet-c3-maws-app.md §F; S6,
// S7): the summary of every record this machine's sheet service follows, keyed by the engine's session id; the model of
// each session something on screen shows; and what is known of the door. A change is announced small (`sheet.changed`)
// and a model read on demand (`sheet.read`), only for a session some view watches.
//
// Its client is a parameter, as `stores/attention.ts`'s is: a transcript row may read this store and desk-web bundles the
// rows, so the store imports no IPC client of its own. `connectSheets` is given the app's; `watchSheet` uses that one
// unless given another.
//
// The connection follows lane A's order (`stores/lane-a.ts`): subscribe to `sheet.changed` first, hold what arrives while
// `sheet.list` is out, apply the list and then what was held. Unlike lane A it lists again at every new connection to
// the machine's host, not only until one list is answered, and then reads every watched session again: a `mawsd` that
// restarted knows nothing of what went while it was down. A record that appears between a snapshot and a subscription
// made after it would otherwise never show, since the service speaks only on change. Each read of a session carries a
// count that only grows, and an answer is applied only when no later read of that session was: `seq` cannot stand for
// it, since an inbox line changes a model without moving it.
//
// M4 (§F; S13): each session's memory of its sheet (drafts, what the person saw, the acts this window sent, a Send in
// flight), held here, outside the components, so it survives a tab's unmount and is shared by every mount of the
// session's sheet in this window (the side sheet, a session's status, the channel's card). The components change it only
// through an update applied to the memory as it stands (`updateSheetMemory`, X5's `onMemory`); it goes with the record.
//
// The question sheet's C6.2 (docs/doperpowers/plans/2026-11-30-question-sheet-c6-2-app-remote.md §Q4, Z12 to Z14):
// another machine's sheets beside this Mac's. `summaries` stays this Mac's alone; another machine's are held per machine
// (`remote`), said by main from that machine's `sheet` feed as that machine's `sheet.changed` and listed by `listSheets`
// when `ipc/events.ts` sees the machine serve the sheet. Models, views and memories are keyed by sheet key (`sheetKey`):
// the engine session id for this Mac, its address on the machine for another, so one engine session id on two machines
// is two sheets. Another machine's sheet is read as pages of its view and one lookup (Z14), never as its model; what
// the view sent as stubs (`views`) reaches the components as `tooLarge`. A machine that stops serving the sheet, or
// leaves, takes its partition with it (`forgetSheets`), and every read of it in flight lands nowhere (a count per machine
// beside the count per session). A watched sheet's read or lookup that fails in transport is tried again on a backoff
// (`SHEET_RETRY_MS`) while the sheet is watched and its machine serves: nothing else may tell the window to read it
// again (a reconnect within the link's grace says nothing, and a sheet with no summary hears no change).
import { create } from 'zustand';
import type { AppSessionId } from '@shared/graph/ids';
import type { CommandResult, MawsBridge } from '@shared/ipc/schema';
import type { DoorState } from '@shared/ipc/schema/sheet';
import { addressOf, bareOf, isAddress, machineOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import type { SheetClosed, SheetModel, SheetSent, SheetSummary } from '@shared/sheet/model';
import { modelOfView, SHEET_LOOKUP_MAX, SheetLookupIdsSchema, takePage, type HeldPages, type SheetTooLarge, type SheetViewWhole } from '@shared/sheet/view';
import { accessGone } from '../lane-b/access'; // RW4
import { EMPTY_MEMORY, type SheetMemory } from '../sheet/memory';

/** What another machine's watched sheet holds beside its model (Z14): its stubs, its door, and the closings a lookup answered too large. */
export interface SheetViewState {
  tooLarge: SheetTooLarge; // the view's stubs, which the components draw as too large and Send leaves out
  door: DoorState; // the view's word on the machine's door
  closedTooLarge: ReadonlySet<string>; // question ids whose closing a lookup answered too large: a row draws the sentence in their place
}

export interface SheetsState {
  summaries: ReadonlyMap<string, SheetSummary>; // this Mac's, by the engine's session id
  models: ReadonlyMap<string, SheetModel | null>; // by sheet key, the sessions watched; null: read, and no record (or not one this build reads, or not one this window may read)
  door: DoorState; // this Mac's, from the last list or read; the service announces every record it holds when the door moves, so a watched one is read again
  memories: ReadonlyMap<string, SheetMemory>; // M4: by sheet key, while its record lives
  remote: ReadonlyMap<MachineRef, ReadonlyMap<string, SheetSummary>>; // C6.2: another machine's summaries, by engine session id
  views: ReadonlyMap<string, SheetViewState>; // C6.2: by sheet key, another machine's watched sessions
  local: MachineRef | null; // C6.2: this Mac, once connected: which addresses name another machine
}

/**
 * What a caller knows of an app session beside the store, for Z13: whether it is a terminal session, and the engine
 * session its record names; board 940, the engine sessions it had before that one, oldest first (`continuedFrom`).
 */
export interface SheetSessionKnown {
  terminal: boolean;
  engineSession: string | null;
  chain?: readonly string[];
}

const NONE_TOO_LARGE: SheetTooLarge = { questions: new Set(), outcomes: new Set() };

const empty = (): SheetsState => ({ summaries: new Map(), models: new Map(), door: { known: false }, memories: new Map(), remote: new Map(), views: new Map(), local: null });

export const useSheets = create<SheetsState>(() => empty());

/** Z12: a session's sheet key, the engine session id for this Mac and its address on another machine. */
export const sheetKey = (machine: MachineRef, session: string, local: MachineRef): string => (machine === local ? session : addressOf(machine, session));

// A sheet key's machine where it is another machine's; null for this Mac's.
const remoteOf = (key: string): MachineRef | null => (isAddress(key) ? machineOf(key) : null);

let connected: MawsBridge | null = null;
const watchers = new Map<string, number>(); // how many views watch each sheet key
const issued = new Map<string, number>(); // the last read asked of each sheet key
const applied = new Map<string, number>(); // the last read applied, or the count a read must pass (a dropped sheet's)

// C6.2: another machine's part.
const serving = new Set<MachineRef>(); // the machines `listSheets` was told serve the sheet, until `forgetSheets`
const epochs = new Map<MachineRef, number>(); // bumped by `forgetSheets`: a read begun before lands nowhere
const listings = new Map<MachineRef, { held: [string, SheetSummary | null][]; again: boolean }>(); // a list out, and what raced it
const named = new Map<string, Map<symbol, readonly string[]>>(); // the question ids each watcher of a remote key reads the closing of

// What the lookups of a remote key answered, kept while it is watched: the closings are final, the keys' fates the last
// word on each, the names answered too large final and not asked again (Z14).
interface Lookups {
  whole: SheetViewWhole | null; // the last whole view applied
  sent: Map<string, SheetSent>;
  closed: Map<string, SheetClosed>;
  largeKeys: Set<string>;
  largeIds: Set<string>;
  answered: Set<string>; // ids a lookup that landed asked: not asked again while the key is watched
  asking: Set<string>; // ids a lookup has out; one that fails in transport is asked again by the next
}
const lookups = new Map<string, Lookups>();
const lookupsOf = (key: string): Lookups => {
  let held = lookups.get(key);
  if (held === undefined) lookups.set(key, (held = { whole: null, sent: new Map(), closed: new Map(), largeKeys: new Set(), largeIds: new Set(), answered: new Set(), asking: new Set() }));
  return held;
};

/** A view read restarts from page 0 at most this many times when its pages name another cut (Z14). */
export const SHEET_READ_RESTARTS = 3;

/** A watched remote read that fails in transport is tried again after `first`, the wait doubling up to `max`. */
export const SHEET_RETRY_MS = { first: 2_000, max: 60_000 } as const;

// The tries of each remote key whose read failed in transport: the wait before the next and its timer, while one waits.
const retries = new Map<string, { wait: number; timer: ReturnType<typeof setTimeout> | null }>();

// A read of `key` again after the backoff, unless one already waits: a new read under the same counts, asked only if the
// key is still watched and its machine still serves when it is due.
function retryLater(client: MawsBridge, key: string): void {
  const held = retries.get(key);
  if (held?.timer != null) return;
  const wait = held === undefined ? SHEET_RETRY_MS.first : Math.min(held.wait * 2, SHEET_RETRY_MS.max);
  const next: { wait: number; timer: ReturnType<typeof setTimeout> | null } = { wait, timer: null };
  next.timer = setTimeout(() => {
    next.timer = null;
    if (connected === client && watchers.has(key) && serving.has(machineOf(key))) read(client, key);
  }, wait);
  retries.set(key, next);
}

// No more tries of `key`: a read landed, or the machine refused it, said its session null, was forgotten, or nothing watches it.
function stopRetry(key: string): void {
  const held = retries.get(key);
  if (held?.timer != null) clearTimeout(held.timer);
  retries.delete(key);
}

function applySummary(session: string, summary: SheetSummary | null): void {
  const summaries = new Map(useSheets.getState().summaries);
  if (summary === null) summaries.delete(session);
  else summaries.set(session, summary);
  useSheets.setState({ summaries, ...(summary === null && { memories: without(useSheets.getState().memories, (held) => held === session) }) });
}

// The memories but those `gone` holds for; the same map when none goes.
function without<T>(map: ReadonlyMap<string, T>, gone: (key: string) => boolean): ReadonlyMap<string, T> {
  if (![...map.keys()].some(gone)) return map;
  return new Map([...map].filter(([key]) => !gone(key)));
}

// One read of a session's model, applied unless a later read of it already was, or nothing watches it any more.
function read(client: MawsBridge, key: string): void {
  if (remoteOf(key) !== null) return readRemote(client, key);
  const n = (issued.get(key) ?? 0) + 1;
  issued.set(key, n);
  void client.invoke('sheet.read', { session: key }).then((result) => {
    if (!result.ok) return console.warn(`[sheet] sheet.read of ${key} failed`, result.error.message);
    if (!watchers.has(key) || n <= (applied.get(key) ?? 0)) return;
    applied.set(key, n);
    const models = new Map(useSheets.getState().models);
    models.set(key, result.value.model);
    useSheets.setState({ models, door: result.value.door });
  });
}

// ---- another machine's sheets (C6.2) ------------------------------------------------------------------------------------

// A failure the machine said (M2's as built: its code in `issues.refusal`) is a refusal; any other is a failure to reach it.
const refused = (error: { issues?: unknown } | undefined): string | null => {
  const refusal = (error?.issues as { refusal?: unknown } | undefined)?.refusal;
  return typeof refusal === 'string' ? refusal : null;
};
// A failure to reach the machine, tried again (`retryLater`): the link's lost channel or its timeout (main's
// `refusalError`), or an invoke that threw. Any other failure (`invalid_input`, `internal` without a refusal) is final
// for the read that met it: what is shown stays, and nothing is tried again until something reads the sheet again.
const unreached = (error: { code?: string }): boolean => error.code === undefined || error.code === 'host_unavailable' || error.code === 'timeout';
type Failure = { ok: false; error: { code?: string; message: string; issues?: unknown } };
const thrown = (error: unknown): Failure => ({ ok: false, error: { message: error instanceof Error ? error.message : String(error) } });

// RW4: whether another machine's sheet is closed to this person, by the sessions its last summary names.
function closedToPerson(machine: MachineRef, session: string): boolean {
  const summary = useSheets.getState().remote.get(machine)?.get(session);
  const names = [summary?.keeper ?? session, summary?.appSessionId];
  return names.some((name) => name != null && accessGone((isAddress(name) ? name : addressOf(machine, name)) as AppSessionId) !== null);
}
// RW4: a memory with what the person wrote and has not sent alone.
// Bytes follow the same drafts across the two roads. Discard them once neither a draft nor a held Send can need them.
function trimPictures(memory: SheetMemory): SheetMemory {
  if (!memory.pictures?.size) return memory;
  const used = new Set([...memory.drafts.values()].flatMap((draft) => draft.images));
  for (const act of memory.acts) if (act.state !== 'failed') for (const path of act.draft?.images ?? []) used.add(path);
  for (const send of [memory.sending, memory.parked]) for (const line of send?.lines ?? []) for (const path of line.images ?? []) used.add(path);
  const pictures = new Map([...memory.pictures].filter(([path]) => used.has(path)));
  return pictures.size === memory.pictures.size ? memory : { ...memory, pictures };
}
const draftsOf = (memory: SheetMemory): SheetMemory => trimPictures({ ...EMPTY_MEMORY, drafts: memory.drafts, ...(memory.pictures && { pictures: memory.pictures }) });

// A remote key's model, view and lookups gone, and every read of it in flight outdated; its memory too where `memory`.
function dropKey(key: string, memory: boolean): void {
  applied.set(key, Math.max(issued.get(key) ?? 0, applied.get(key) ?? 0));
  lookups.delete(key);
  stopRetry(key);
  const state = useSheets.getState();
  const gone = (held: string) => held === key;
  useSheets.setState({ models: without(state.models, gone), views: without(state.views, gone), ...(memory && { memories: without(state.memories, gone) }) });
}

function setRemoteSummary(machine: MachineRef, session: string, summary: SheetSummary | null): void {
  const remote = new Map(useSheets.getState().remote);
  const held = new Map(remote.get(machine) ?? []);
  if (summary === null) held.delete(session);
  else held.set(session, summary);
  remote.set(machine, held);
  useSheets.setState({ remote });
}

// Another machine's word on one session: a summary replaces that machine's; a null (a share removed, a record removed, a
// drained sheet at the next snapshot) drops the session's summary, model, view, lookups and memory, and outdates its
// reads. A watched session is read again either way.
function remoteChanged(client: MawsBridge, machine: MachineRef, session: string, summary: SheetSummary | null): void {
  if (!serving.has(machine)) return;
  const key = addressOf(machine, session);
  const listing = listings.get(machine);
  const memory = summary === null && closedToPerson(machine, session) ? useSheets.getState().memories.get(key) : undefined; // RW4: not a record that went
  if (listing !== undefined) listing.held.push([session, summary]);
  else setRemoteSummary(machine, session, summary);
  if (summary === null) dropKey(key, true);
  if (memory !== undefined && memory.drafts.size > 0) useSheets.setState((s) => ({ memories: new Map(s.memories).set(key, draftsOf(memory)) }));
  if (watchers.has(key)) read(client, key);
}

/** Lists another machine's sheets (at a new generation of its link, or when its entry starts to list `rl2.sheet`), then reads its watched sessions again. */
export function listSheets(machine: MachineRef): void {
  serving.add(machine);
  const client = connected;
  if (client === null) return;
  const out = listings.get(machine);
  if (out !== undefined) return void (out.again = true);
  const listing: { held: [string, SheetSummary | null][]; again: boolean } = { held: [], again: false };
  listings.set(machine, listing);
  const epoch = epochs.get(machine) ?? 0;
  const settle = (result: CommandResult<'sheet.list'> | Failure) => {
    if (listings.get(machine) !== listing) return;
    listings.delete(machine);
    if (connected !== client || !serving.has(machine) || (epochs.get(machine) ?? 0) !== epoch) return;
    if (result.ok) {
      const remote = new Map(useSheets.getState().remote);
      remote.set(machine, new Map(result.value.sessions.map((summary) => [summary.session, summary])));
      useSheets.setState({ remote });
    } else console.warn(`[sheet] sheet.list at ${machine} unavailable; keeping what the store holds`, result.error.message);
    for (const [session, summary] of listing.held) setRemoteSummary(machine, session, summary);
    if (result.ok) for (const key of watchers.keys()) if (remoteOf(key) === machine) read(client, key);
    if (listing.again) listSheets(machine);
  };
  void client.invoke('sheet.list', {}, { machine }).then(settle, (error: unknown) => settle(thrown(error)));
}

/**
 * Drops another machine's sheets (it left the roster, or stopped serving the sheet): what is shown of it is no sheet, and
 * nothing is asked of it until `listSheets`. RW4: `closed`, this person's access to it was taken away: what they wrote stays.
 */
export function forgetSheets(machine: MachineRef, closed = false): void {
  serving.delete(machine);
  listings.delete(machine);
  epochs.set(machine, (epochs.get(machine) ?? 0) + 1);
  const of = (key: string) => remoteOf(key) === machine;
  for (const key of new Set([...issued.keys(), ...lookups.keys(), ...retries.keys()])) if (of(key)) dropKey(key, false);
  const state = useSheets.getState();
  const remote = new Map(state.remote);
  remote.delete(machine);
  const models = new Map(without(state.models, of));
  for (const key of watchers.keys()) if (of(key)) models.set(key, null); // drawn as no sheet
  useSheets.setState({ remote, models, views: without(state.views, of), memories: closed ? new Map([...state.memories].map(([key, memory]) => [key, of(key) ? draftsOf(memory) : memory])) : without(state.memories, of) });
}

// The pages of one cut, from page 0, or why there is none: 'refused' when the machine refused the read, 'failed' when it
// could not be reached (no channel, a timeout, the link down), null when it failed otherwise, was outdated or never held a
// whole cut. Neither of the last two changes what is shown.
async function readWhole(client: MawsBridge, machine: MachineRef, session: string, current: () => boolean): Promise<SheetViewWhole | 'refused' | 'failed' | null> {
  let held: HeldPages = null;
  let restarts = 0;
  let page = 0;
  for (;;) {
    const result: CommandResult<'sheet.view'> | Failure = await client.invoke('sheet.view', { session, page }, { machine }).catch(thrown);
    if (!current()) return null;
    if (!result.ok) {
      console.warn(`[sheet] sheet.view of ${session} at ${machine} failed`, result.error.message);
      if (refused(result.error) !== null) return 'refused';
      return unreached(result.error) ? 'failed' : null;
    }
    if (held !== null && result.value.cut !== held.cut && result.value.page !== 0) {
      if (restarts === SHEET_READ_RESTARTS) return null; // the sheet moves faster than it is read: the next change reads again
      restarts += 1;
      held = null;
      page = 0;
      continue;
    }
    const taken = takePage(held, result.value);
    held = taken.held;
    if (taken.whole !== null) return taken.whole;
    if (held === null) return null;
    let next = 0;
    while (held.got.has(next)) next += 1;
    page = next;
  }
}

// What a whole view lists, by question id: the ids a lookup need not be asked for.
function listedIds(whole: SheetViewWhole): Set<string> {
  const ids = new Set<string>();
  for (const item of whole.items) {
    if (item.part === 'open') ids.add(item.question.id);
    else if (item.part === 'pending') ids.add(item.outcome.id);
    else if (item.part === 'hidden') ids.add(item.hidden.id);
    else if (item.part === 'stub') ids.add(item.id);
  }
  return ids;
}

// The question ids the watchers of a key name that a lookup may ask: one the lookup's schema rejects (a transcript's
// parser takes ids such as `q0`) is never asked, since it would fail its whole chunk; its line draws with no outcome.
const askable = (id: string): boolean => SheetLookupIdsSchema.element.safeParse(id).success;
const namedIds = (key: string): Set<string> => new Set([...(named.get(key)?.values() ?? [])].flat().filter(askable));

type Answered = { sent: SheetSent[]; closed: Record<string, SheetClosed>; largeKeys: string[]; largeIds: string[] };

// One lookup of the named keys and ids, in chunks of the wire's bound, each asked only while `current` holds: 'refused'
// when the machine refused a chunk (as a refused view, the session is no longer this caller's to read); 'failed' when a
// chunk could not reach the machine, null when it failed otherwise or the read was outdated meanwhile (what was known
// stands either way).
async function lookup(client: MawsBridge, machine: MachineRef, session: string, keys: readonly string[], ids: readonly string[], current: () => boolean): Promise<Answered | 'refused' | 'failed' | null> {
  const answered: Answered = { sent: [], closed: {}, largeKeys: [], largeIds: [] };
  for (let at = 0; at < Math.max(keys.length, ids.length); at += SHEET_LOOKUP_MAX) {
    if (!current()) return null;
    const someKeys = keys.slice(at, at + SHEET_LOOKUP_MAX);
    const someIds = ids.slice(at, at + SHEET_LOOKUP_MAX);
    const result: CommandResult<'sheet.lookup'> | Failure = await client
      .invoke('sheet.lookup', { session, ...(someKeys.length > 0 && { keys: someKeys }), ...(someIds.length > 0 && { ids: someIds }) }, { machine })
      .catch(thrown);
    if (!result.ok) {
      console.warn(`[sheet] sheet.lookup of ${session} at ${machine} failed`, result.error.message);
      if (refused(result.error) !== null) return 'refused';
      return unreached(result.error) ? 'failed' : null;
    }
    answered.sent.push(...result.value.sent);
    Object.assign(answered.closed, result.value.closed);
    answered.largeKeys.push(...result.value.tooLarge.keys);
    answered.largeIds.push(...result.value.tooLarge.ids);
  }
  return answered;
}

// What a lookup answered, into the key's lookups.
function remember(held: Lookups, answered: Answered | 'refused' | 'failed' | null): void {
  if (answered === 'refused' || answered === 'failed' || answered === null) return;
  for (const entry of answered.sent) held.sent.set(entry.key, entry);
  for (const [id, closed] of Object.entries(answered.closed)) held.closed.set(id, closed);
  for (const key of answered.largeKeys) held.largeKeys.add(key);
  for (const id of answered.largeIds) held.largeIds.add(id);
}

// The keys a lookup asks the fate of: the memory's acts' and its held Send's, less those answered too large.
function keysToAsk(key: string, held: Lookups): string[] {
  const memory = useSheets.getState().memories.get(key) ?? EMPTY_MEMORY;
  const keys = new Set([...memory.acts.map((act) => act.key), ...(memory.sending?.lines.map((line) => line.key) ?? [])]);
  return [...keys].filter((name) => !held.largeKeys.has(name));
}

// The model a whole view and the key's lookups make, written with its view.
function applyWhole(key: string, held: Lookups, whole: SheetViewWhole, keys: readonly string[]): void {
  held.whole = whole;
  const sent = keys.flatMap((name) => held.sent.get(name) ?? []);
  const built = modelOfView(whole, { sent, closed: Object.fromEntries(held.closed) });
  const state = useSheets.getState();
  const view: SheetViewState = { tooLarge: built?.tooLarge ?? NONE_TOO_LARGE, door: whole.door, closedTooLarge: new Set(held.largeIds) };
  useSheets.setState({ models: new Map(state.models).set(key, built?.model ?? null), views: new Map(state.views).set(key, view) });
}

// A watched sheet of a machine not known to serve the sheet: asked nothing, and drawn as no sheet (today's behaviour).
function noSheet(key: string): void {
  if (watchers.has(key) && useSheets.getState().models.get(key) !== null) useSheets.setState({ models: new Map(useSheets.getState().models).set(key, null) });
}

// A read the machine refused, of the view or of a lookup (§Q4): the session is drawn as no sheet, what was held of it goes,
// and every read of it asked before lands nowhere.
function refusedRead(key: string): void {
  applied.set(key, Math.max(issued.get(key) ?? 0, applied.get(key) ?? 0)); // fenced as a null is: no read asked before lands after
  lookups.delete(key);
  stopRetry(key);
  const state = useSheets.getState();
  useSheets.setState({ models: new Map(state.models).set(key, null), views: without(state.views, (shown) => shown === key) });
}

// Z14: one read of another machine's watched session: its pages, then one lookup, applied only while no later read of
// it was, nothing dropped it, its machine still serves and nothing forgot that machine meanwhile.
function readRemote(client: MawsBridge, key: string): void {
  const machine = machineOf(key);
  const session = bareOf(key);
  if (!serving.has(machine)) return noSheet(key);
  const n = (issued.get(key) ?? 0) + 1;
  issued.set(key, n);
  const epoch = epochs.get(machine) ?? 0;
  const current = () => connected === client && serving.has(machine) && (epochs.get(machine) ?? 0) === epoch && watchers.has(key) && n > (applied.get(key) ?? 0);
  const held = lookupsOf(key);
  void (async () => {
    const whole = await readWhole(client, machine, session, current);
    if (whole === null || !current()) return;
    if (whole === 'failed') return retryLater(client, key);
    if (whole === 'refused') {
      applied.set(key, n);
      return refusedRead(key);
    }
    const listed = listedIds(whole);
    const keys = keysToAsk(key, held);
    const ids = [...namedIds(key)].filter((id) => !listed.has(id) && !held.closed.has(id) && !held.largeIds.has(id));
    for (const id of ids) held.asking.add(id);
    const answered = keys.length + ids.length === 0 ? null : await lookup(client, machine, session, keys, ids, current);
    for (const id of ids) held.asking.delete(id);
    if (!current()) return;
    applied.set(key, n);
    if (answered === 'refused') return refusedRead(key);
    const into = lookupsOf(key); // the one asked from, unless the key was let go and watched again meanwhile
    if (answered !== 'failed') for (const id of ids) into.answered.add(id);
    remember(into, answered);
    applyWhole(key, into, whole, keys); // a failed lookup keeps what the lookups held, under the fresh view
    if (answered === 'failed') return retryLater(client, key); // the next try asks them all again
    stopRetry(key);
    // a watcher that came while this read was out (a row mounted during its lookup) named ids it did not ask
    lookupAlone(client, key, [...namedIds(key)]);
  })();
}

// A watcher named ids no lookup of the key asked yet: one lookup of those alone, laid over the view held, no view read.
function lookupAlone(client: MawsBridge, key: string, ids: readonly string[]): void {
  const held = lookups.get(key);
  if (held === undefined || held.whole === null) return; // the read under way asks them
  const listed = listedIds(held.whole);
  const fresh = ids.filter((id) => askable(id) && !held.answered.has(id) && !held.asking.has(id) && !listed.has(id) && !held.closed.has(id) && !held.largeIds.has(id));
  if (fresh.length === 0) return;
  for (const id of fresh) held.asking.add(id);
  const machine = machineOf(key);
  const epoch = epochs.get(machine) ?? 0;
  const current = () => connected === client && lookups.get(key) === held && (epochs.get(machine) ?? 0) === epoch && watchers.has(key);
  void lookup(client, machine, bareOf(key), [], fresh, current).then((answered) => {
    for (const id of fresh) held.asking.delete(id);
    // a closing is final, so it is laid over the latest view held, whatever read applied meanwhile
    if (answered === null || !current() || held.whole === null) return;
    if (answered === 'refused') return refusedRead(key);
    if (answered === 'failed') return retryLater(client, key); // asked again by the read the backoff makes, or by a watcher before it
    for (const id of fresh) held.answered.add(id);
    remember(held, answered);
    applyWhole(key, held, held.whole, keysToAsk(key, held));
  });
}

// ---- the connection -----------------------------------------------------------------------------------------------------

export function connectSheets(client: MawsBridge): () => void {
  connected = client;
  useSheets.setState({ local: client.localMachine });
  let held: [string, SheetSummary | null][] | null = null; // what arrived while a list is out
  let live = true;
  let listing = false;
  let heard = false; // the host was heard while a list was out, whose answer may be older than its return
  // C6.2: another machine's word goes to that machine's partition; the same engine session id there is another sheet
  const off = client.on('sheet.changed', ({ session, summary }, { machine }) => {
    if (!live) return;
    if (machine !== client.localMachine) return remoteChanged(client, machine, session, summary);
    if (held !== null) held.push([session, summary]);
    else applySummary(session, summary);
    if (watchers.has(session)) read(client, session);
  });
  const settle = (result: CommandResult<'sheet.list'> | null) => {
    const raced = held ?? [];
    held = null;
    listing = false;
    if (!live) return;
    if (result?.ok) {
      const summaries = new Map(result.value.sessions.map((summary) => [summary.session, summary]));
      useSheets.setState({ summaries, door: result.value.door, memories: without(useSheets.getState().memories, (key) => remoteOf(key) === null && !summaries.has(key)) });
    }
    else console.warn('[sheet] sheet.list unavailable; keeping what the store holds', result?.error.message ?? 'rejected');
    for (const [session, summary] of raced) applySummary(session, summary);
    if (result?.ok) for (const key of watchers.keys()) if (remoteOf(key) === null) read(client, key);
    if (heard) list();
  };
  const list = () => {
    listing = true;
    heard = false;
    held = [];
    void client.invoke('sheet.list', {}).then(settle, () => settle(null));
  };
  // Main emits `host.status` at each ready of the machine's host and each change of the spine's availability: a `mawsd`
  // that restarted knows nothing of what went while it was down, so every one lists again.
  const offHost = client.on('host.status', (_status, { machine }) => {
    if (!live || machine !== client.localMachine) return;
    if (listing) heard = true;
    else list();
  });
  list();
  for (const machine of serving) listSheets(machine); // machines seen serving before this connection
  return () => {
    live = false;
    off();
    offHost();
    if (connected !== client) return;
    connected = null;
    listings.clear(); // a list this connection had out is answered to nobody
    for (const key of [...retries.keys()]) stopRetry(key); // its tries were this connection's
  };
}

/**
 * Keeps a sheet's model read while something shows it; counted, so the last of several views to stop forgets it. `ids`:
 * for another machine's sheet, the questions whose closing this watcher reads (a transcript's row), asked by lookup where
 * the view lists them nowhere; a watcher that names one no lookup asked yet makes a lookup alone. This Mac's model holds
 * every closing, so its watchers' ids ask nothing.
 */
export function watchSheet(key: string, ids: readonly string[] = [], client: MawsBridge | null = connected): () => void {
  const count = (watchers.get(key) ?? 0) + 1;
  watchers.set(key, count);
  const remote = remoteOf(key) !== null;
  const token = Symbol(key);
  if (remote && ids.length > 0) named.set(key, new Map(named.get(key) ?? []).set(token, ids));
  if (count === 1 && remote && !serving.has(machineOf(key))) noSheet(key);
  else if (count === 1 && client !== null) read(client, key);
  else if (remote && client !== null && ids.length > 0) lookupAlone(client, key, ids);
  let done = false;
  return () => {
    if (done) return;
    done = true;
    const mine = named.get(key);
    if (mine?.delete(token) && mine.size === 0) named.delete(key);
    const left = (watchers.get(key) ?? 1) - 1;
    if (left > 0) return void watchers.set(key, left);
    watchers.delete(key);
    lookups.delete(key);
    stopRetry(key);
    const state = useSheets.getState();
    const gone = (held: string) => held === key;
    useSheets.setState({ models: without(state.models, gone), views: without(state.views, gone) });
  };
}

/** H8: another machine's watched sheet read once more: its memory names lines no read of it has asked the fate of. */
export function readSheetAgain(key: string): void {
  if (connected !== null && remoteOf(key) !== null && watchers.has(key)) read(connected, key);
}

/** A sheet's summary by its key: this Mac's or another machine's; null where none is held (a sheet with nothing on it has none there). */
export const selectSheetSummary = (state: Pick<SheetsState, 'summaries' | 'remote'>, key: string | null): SheetSummary | null => {
  if (key === null) return null;
  const machine = remoteOf(key);
  return (machine === null ? state.summaries.get(key) : state.remote.get(machine)?.get(bareOf(key))) ?? null;
};

// This Mac's records of an app session, by their summaries. Board 940 (docs/doperpowers/specs/2026-12-01-continued-session-design.md,
// §6): a session the engine continued in its background host can join two, the old session's and its successor's; the
// record's current engine session's comes first, then each earlier one's, newest first, then any other. The question
// sheet's C8 (N20): first of all the record the current engine session keeps, which a moved conversation's record names
// as its keeper under its storage session's key; two records stay two (a record that fell back, or a sminos before C8).
function localSheets(state: Pick<SheetsState, 'summaries'>, appSessionId: AppSessionId, known?: SheetSessionKnown): string[] {
  const joined: SheetSummary[] = [];
  for (const summary of state.summaries.values()) if (summary.appSessionId === appSessionId) joined.push(summary);
  return ranked(joined, known?.engineSession ?? null, known);
}

// The engine sessions of a session's records in the order they are shown: the record the current engine session keeps
// first, then the current engine session's own, then each earlier one's, newest first, then any other in the order given.
function ranked(joined: readonly SheetSummary[], engineSession: string | null, known?: SheetSessionKnown): string[] {
  if (joined.length < 2 || known === undefined) return joined.map((summary) => summary.session);
  const order = [engineSession, ...[...(known.chain ?? [])].reverse()];
  const rank = (summary: SheetSummary) => {
    if (engineSession !== null && summary.keeper === engineSession) return -1;
    const at = order.indexOf(summary.session);
    return at === -1 ? order.length : at;
  };
  return joined.map((summary, at) => ({ summary, at })).sort((a, b) => rank(a.summary) - rank(b.summary) || a.at - b.at).map(({ summary }) => summary.session);
}

// Another machine's records of an app session, by that machine's summaries (the question sheet's C8, the branch review):
// each summary that names the app session, ranked as this Mac's are, so a conversation that fell back keeps both its
// records; and each record kept by the session's engine session (a terminal row's is its id's bare part), which the
// machine lists under its index's app session, never the row's. Each is named by its storage session's address, the key
// the machine's changes of that record name.
function remoteSheets(state: Pick<SheetsState, 'remote'>, machine: MachineRef, appSessionId: AppSessionId, known?: SheetSessionKnown): string[] {
  const engineSession = known?.terminal ? bareOf(appSessionId) : (known?.engineSession ?? null);
  const joined: SheetSummary[] = [];
  for (const summary of state.remote.get(machine)?.values() ?? []) {
    if (summary.appSessionId === appSessionId || (engineSession !== null && summary.keeper === engineSession)) joined.push(summary);
  }
  return ranked(joined, engineSession, known).map((session) => addressOf(machine, session));
}
const localSheet = (state: Pick<SheetsState, 'summaries'>, appSessionId: AppSessionId, known?: SheetSessionKnown): string | null => localSheets(state, appSessionId, known)[0] ?? null;

/**
 * The sheet key of an app session, null when it has none here. This Mac's: by its summary, as C3 built it. Another
 * machine's (Z13), in this order: that machine's summaries whose `appSessionId` is the id, or that the session's engine
 * session keeps (C8), ranked as this Mac's are (`remoteSheets`); the id's bare part, where the
 * session is a terminal session (its row is its engine session id); the engine session its record names; else none.
 * The last two need no summary, and must not: a machine lists only sheets with something on them.
 */
export const selectSheetSession = (state: Pick<SheetsState, 'summaries' | 'remote' | 'local'>, appSessionId: AppSessionId, known?: SheetSessionKnown): string | null => {
  const here = localSheet(state, appSessionId, known);
  if (here !== null) return here;
  if (state.local === null || !isAddress(appSessionId)) return null;
  const machine = machineOf(appSessionId);
  if (machine === state.local) return null;
  const there = remoteSheets(state, machine, appSessionId, known)[0];
  if (there !== undefined) return there;
  if (known?.terminal) return addressOf(machine, bareOf(appSessionId));
  if (known?.engineSession) return addressOf(machine, known.engineSession);
  return null;
};

/** Board 940: every sheet key of an app session, `selectSheetSession`'s first; there can be more than one (a continued session's, a moved one's). */
export const selectSheetSessions = (state: Pick<SheetsState, 'summaries' | 'remote' | 'local'>, appSessionId: AppSessionId, known?: SheetSessionKnown): string[] => {
  const here = localSheets(state, appSessionId, known);
  if (here.length > 0) return here;
  if (state.local !== null && isAddress(appSessionId) && machineOf(appSessionId) !== state.local) {
    const all = remoteSheets(state, machineOf(appSessionId), appSessionId, known);
    if (all.length > 0) return all;
  }
  const there = selectSheetSession(state, appSessionId, known);
  return there === null ? [] : [there];
};

/**
 * Board 940: the sheet a drawing shows: `chosen` (the record an item named) while it is still one of the session's sheet
 * keys, else the session's own. A `/clear` rebind or a split can hand the chosen record to another app session while a
 * panel opened at it is still mounted here; it then shows, counts and sends to the session's own.
 */
export const selectShownSheet = (state: Pick<SheetsState, 'summaries' | 'remote' | 'local'>, appSessionId: AppSessionId, known: SheetSessionKnown | undefined, chosen: string | null): string | null => {
  const own = selectSheetSessions(state, appSessionId, known);
  return chosen !== null && own.includes(chosen) ? chosen : (own[0] ?? null);
};

export const selectSheetModel = (state: Pick<SheetsState, 'models'>, session: string | null): SheetModel | null => (session === null ? null : (state.models.get(session) ?? null));

/** A session's memory of its sheet; the empty one for a session this window has not touched. */
export const selectSheetMemory = (state: Pick<SheetsState, 'memories'>, session: string): SheetMemory => state.memories.get(session) ?? EMPTY_MEMORY;

/**
 * Whether an app session's sheet holds something the person acted on, which a compact sheet keeps showing once its
 * questions no longer wait (M4's review): a queued answer or a queued dismissal (neither is an attention item), or an
 * act of this window still sending, accepted and not yet delivered (the model's `pending` holds its outcome), or carrying
 * a note. It waits on nobody: nothing counts it.
 *
 * `holds: 'unsettled'` is the channel's "Waiting on you", which says what waits on the person (the composite's writer,
 * 2026-11-27): there only a Send still in the air (held, sending or failed) or an act whose note waits holds the sheet;
 * a queued answer, a queued dismissal and an accepted outcome leave with the question, as an answered permission does.
 */
export function selectSheetHeld(state: Pick<SheetsState, 'summaries' | 'memories'>, appSessionId: AppSessionId, holds: 'acted' | 'unsettled' = 'acted'): boolean {
  return selectSheetHeldKey(state, appSessionId, holds) !== null;
}

/** The sheet key of the record `selectSheetHeld` finds held, so a receipt is drawn and taken back on its own record; null where none is. */
export function selectSheetHeldKey(state: Pick<SheetsState, 'summaries' | 'memories'>, appSessionId: AppSessionId, holds: 'acted' | 'unsettled' = 'acted'): string | null {
  // Z21: this Mac's held sets alone; board 940, any of a continued session's records
  return localSheets(state, appSessionId).find((session) => summaryHeld(state, state.summaries.get(session)!, holds)) ?? null;
}

function summaryHeld(state: Pick<SheetsState, 'memories'>, summary: SheetSummary, holds: 'acted' | 'unsettled'): boolean {
  const acted = holds === 'acted';
  if (acted && (summary.queued > 0 || summary.hidden > 0)) return true;
  const memory = state.memories.get(summary.session);
  return memory !== undefined && (memory.sending !== null || memory.acts.some((act) => act.state === 'sending' || (acted && act.state === 'accepted') || act.note !== null));
}

/** Applies an update to a session's memory as it stands now (X5's `onMemory`); callable after the sheet that asked is gone. */
export function updateSheetMemory(session: string, update: (current: SheetMemory) => SheetMemory): void {
  const { memories } = useSheets.getState();
  const current = memories.get(session) ?? EMPTY_MEMORY;
  const next = trimPictures(update(current));
  if (next === current) return;
  useSheets.setState({ memories: new Map(memories).set(session, next) });
}

// Tests: the store and its reads back to empty.
export function resetSheetStore(): void {
  connected = null;
  watchers.clear();
  issued.clear();
  applied.clear();
  serving.clear();
  epochs.clear();
  listings.clear();
  named.clear();
  lookups.clear();
  for (const key of [...retries.keys()]) stopRetry(key);
  useSheets.setState(empty());
}
