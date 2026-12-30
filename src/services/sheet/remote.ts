// The sheet service's remote side (the question sheet's C6.1, docs/doperpowers/plans/2026-11-28-question-sheet-c6-1-endpoint.md
// §P3; the composite's §2 to §4): what the spine answers a caller on another machine, through the endpoint. No remote
// caller is sent the model: it reads a page of the view (`sheet.view`), and what became of named keys and how named
// questions closed (`sheet.lookup`), each read through `SheetService.read`, so there is no second reader of a record. A
// remote line's `by` is the requester's device class, as the endpoint verified it, and a put is admitted for a native
// device, and for the phone's class only as its binding holds (`admitPut`, before the door). `sheet.session` is the
// endpoint's read of the index's binding of an engine session, the input of its one resolver.
//
// The question sheet's C6.3 (docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md §Q2, V4 and V8): the phone's
// cut of a page (`sheet.cards`: each pending outcome its receipt), a reference's body only where its hash is a
// reference of a question open now (`sheet.cardsBody`), and a phone's put admitted line by line against a model that
// act's own read verified (`checkBound`, Y4), each before anything of the record is served or the door is called.
//
// The question sheet's C8 (docs/doperpowers/plans/2026-12-02-question-sheet-c8-moved-conversation.md, N21, §T7): each
// answer here names the keeper and generation of the record as it was read for that answer (`keptOf`), so the endpoint
// hands it over only on that keeper's standing; and `sheet.session` answers the binding of the keeper of the record the
// session has a role on, naming that keeper where it is another session.
//
// M4's fix round: an answer's provenance is the record's as that answer read it, a fallback included (`fellBack`); a
// record that cannot be read and names no keeper names none, so the endpoint hands nothing of it over. The C6
// recomposition (A-F1): one whose state still names its keeper names that keeper, and its answers hold nothing of it but
// that it cannot be read (the phone's page says `unreadable`; a summary says so). `sheet.session` with `verify` names the
// record's provenance as the disk holds it then (`SheetService.current`), which the endpoint checks an answer against at
// its hand-over; a phone's body comes of the one verified read that admitted it.
import { createHash } from 'node:crypto';
import type { AppSessionId } from '@shared/graph/ids';
import { HostCommandError } from '@shared/host/runtime';
import { ipcError } from '@shared/ipc/errors';
import type { ServiceHandler } from '@shared/spine/bus';
import { BOUND_REFUSED, checkBound, type SheetBound } from '@shared/sheet/bind';
import { cardsItems, cardsReferences } from '@shared/sheet/cards';
import { SHEET_BINDING_UNREAD, isVideoHash, keeperOf, type SheetBody, type SheetLine, type SheetModel, type SheetPutResult } from '@shared/sheet/model';
import { isWireSent } from '@shared/sheet/read';
import { NEUTRAL_DOOR, SHEET_LOOKUP_ENTRY_BYTES, cutPages, viewItems, withdrawnOf, type SheetLookup, type SheetViewItem, type SheetViewPage } from '@shared/sheet/view';
import type { SheetProvenance, SheetService, VerifiedRead } from './service';

/** C8: the provenance an answer names: the record's as it was read, all of it, or none (a record that cannot be read and names no keeper). */
export type SheetKeptAnswer = Partial<SheetProvenance>;

type ClientClass = 'native-mac' | 'web-cards';

/** The `by` a remote line is stamped with: the phone's class is `desk`, a native device's `maws` (N10). */
export const byOf = (clientClass: ClientClass): 'maws' | 'desk' => (clientClass === 'web-cards' ? 'desk' : 'maws');

const BUSY: SheetPutResult = { ok: false, why: 'busy', message: 'The sheet is being written. Try again.' };

/**
 * Whether a remote put is admitted before the door (N10; C6.3's V8 and V9): null for a native device's claim, with
 * nothing read; for the phone's class, the binding's check (`checkBound`) on the model `read` verifies for this act, a
 * read that cannot verify the record now answering `busy` (the components hold the lines to be sent again) and a line
 * that does not match refusing the act whole with one sentence; for a claim with no class, a refusal.
 */
export async function admitPut(
  clientClass: ClientClass | undefined,
  read: () => Promise<VerifiedRead>,
  lines: readonly SheetLine[],
  bound: readonly SheetBound[] | undefined,
): Promise<SheetPutResult | null> {
  if (clientClass === 'native-mac') return null;
  if (clientClass === undefined) return { ok: false, why: 'refused', message: 'This device cannot write to a sheet.' };
  const verified = await read();
  if (!verified.fresh) return BUSY;
  return (await checkBound(verified.model, lines, bound ?? [])) === null ? null : { ok: false, why: 'refused', message: BOUND_REFUSED };
}

const encoder = new TextEncoder();
const sizeOf = (value: unknown): number => encoder.encode(JSON.stringify(value)).length;
const cutOf = (pages: readonly (readonly SheetViewItem[])[]): string => createHash('sha256').update(JSON.stringify(pages)).digest('hex').slice(0, 32);

/**
 * One page of a session's view. Its `cut` names every page's items, so two reads of one model are one cut whatever the
 * page asked; a page at or past the cut's end answers that number with no items. The door is the service's only where
 * the sheet has an open or a hidden question (what `read` locates it for); else, and for no sheet, the neutral one: the
 * door's state is the machine's, moved by a read of any answerable sheet (N23).
 */
export async function viewPage(service: Pick<SheetService, 'read' | 'door' | 'resolve'>, session: string, page: number): Promise<SheetViewPage & SheetKeptAnswer> {
  const read = await pageOf(service, session, page, viewItems);
  return { ...read.page, ...keptOf(service, session, read.model) };
}

/**
 * C8 (N21): the provenance of the record `model` is, as it was read for an answer (M4's fix round: whether it fell back
 * too); with no model, for a session no record names, the session itself at generation 0, as the endpoint's standing
 * check judges it; for one whose record cannot be read, the keeper its state still names (A-F1), else none: nothing
 * names its keeper, and nothing of it is handed over.
 */
export function keptOf(service: Pick<SheetService, 'resolve'>, session: string, model: SheetModel | null): SheetKeptAnswer {
  if (model !== null) return { keeper: keeperOf(model), keeperGen: model.keeperGen ?? 0, ...(model.fallback === undefined ? {} : { fellBack: true as const }) };
  const now = service.resolve(session);
  if (now === null) return { keeper: session, keeperGen: 0 };
  if (now.unreadable === true) return {};
  return { keeper: now.keeper, keeperGen: now.keeperGen, ...(now.fellBack === true ? { fellBack: true as const } : {}) };
}

/**
 * One page of the phone's cut of a session's view (C6.3, §Q2): `viewPage` over `cardsItems`, so its cut, its pages, its
 * stubs and its door are the view's, and a pending outcome carries its receipt. `unreadable` where the service holds
 * the record as unreadable (its summary says so); the page is then the no-sheet page. Only this session's own summary
 * is looked at, never the machine's list, so what the page costs does not depend on any other sheet. `fresh` (the
 * branch review) where this read verified the record (`readVerified`); a read that could not (`busy`) still draws, from
 * the model `read` last verified, and says so: such a cut is no proof that a line queued since is not in the record, so
 * the page settles no act by its absence.
 */
export async function cardsPage(service: Pick<SheetService, 'read' | 'readVerified' | 'door' | 'summary' | 'resolve'>, session: string, page: number): Promise<{ page: SheetViewPage; unreadable: boolean; fresh: boolean } & SheetKeptAnswer> {
  // C6.3's walk (M4): the door the page states is located first, so it is the same whichever session was read before
  const verified = await service.readVerified(session, { locate: true });
  const read = verified.fresh ? async () => verified.model : (id: string) => service.read(id, { locate: true });
  const { page: view, model } = await pageOf({ read, door: () => service.door() }, session, page, cardsItems);
  // C8: the summary is held by the record's storage session, which a session with no role on one names itself
  const storage = service.resolve(session)?.storage ?? session;
  return { page: view, unreadable: !view.exists && service.summary(storage)?.unreadable === true, fresh: verified.fresh, ...keptOf(service, session, model) };
}

/**
 * A reference's body for the phone (C6.3, V4): served only where `ref` is the hash of a reference of a question open in
 * the model this call's own read verified; anything else is not allowed, and no file of it is read. A read that cannot
 * verify the record now fails the command (the endpoint answers a failed machine read `unavailable`).
 */
export async function cardsBody(service: Pick<SheetService, 'verifiedBody' | 'resolve'>, session: string, ref: string): Promise<({ allowed: false } | { allowed: true; body: SheetBody }) & SheetKeptAnswer> {
  // M4's fix round: the hash admitted, the bytes read and the provenance named, all of one verified read of the record
  // a video's hash is admitted for no body, though a reference carries it too (E4): not allowed, which the endpoint
  // answers `class`, and never the service's `gone`
  const read = await service.verifiedBody(session, { ref }, (model) => cardsReferences(model).has(ref) && !isVideoHash(model, ref));
  if (!read.fresh) throw new Error('The sheet is being written: its references cannot be checked now.');
  const kept = keptOf(service, session, read.model);
  if (read.model === null || read.body === null) return { allowed: false, ...kept };
  return { allowed: true, body: read.body, ...kept };
}

async function pageOf(service: Pick<SheetService, 'read' | 'door'>, session: string, page: number, itemsOf: (model: SheetModel) => SheetViewItem[]): Promise<{ page: SheetViewPage; model: SheetModel | null }> {
  const model = await service.read(session);
  if (model === null) return { page: { v: 1, session, exists: false, seq: 0, cut: cutOf([[]]), page, pages: 1, items: [], door: NEUTRAL_DOOR }, model };
  const pages = cutPages(itemsOf(model));
  const answerable = model.open.length > 0 || model.hidden.length > 0;
  // C8 (the branch review): page 0 lists the questions the fallback withdrew, which no item holds; none, no field
  const withdrawn = page === 0 ? withdrawnOf(model) : [];
  return { page: { v: 1, session, exists: true, seq: model.seq, cut: cutOf(pages), page, pages: pages.length, items: pages[page] ?? [], door: answerable ? service.door() : NEUTRAL_DOOR, ...(withdrawn.length > 0 ? { withdrawn } : {}) }, model };
}

/**
 * What became of the named keys (of the model's `sent`, a queued one too) and how the named questions closed (of its
 * `closed`). An entry that encodes to more than `SHEET_LOOKUP_ENTRY_BYTES` is not sent: its name is in `tooLarge`, a final
 * answer for it (N24). A name the record does not know is in none of the three; no sheet answers nothing. A dismissal's
 * `stale` is answered as a key the record does not know (H4; §W10's row 9): a client of before parses `sent` with a
 * schema that refuses it, and no client of the sealed link sends a press, whose key alone reads so.
 */
export async function lookup(service: Pick<SheetService, 'read' | 'resolve'>, session: string, keys: readonly string[], ids: readonly string[]): Promise<SheetLookup & SheetKeptAnswer> {
  const model = await service.read(session);
  const answer: SheetLookup & SheetKeptAnswer = { seq: 0, sent: [], closed: {}, tooLarge: { keys: [], ids: [] }, ...keptOf(service, session, model) };
  if (model === null) return answer;
  answer.seq = model.seq;
  const named = new Set(keys);
  for (const entry of model.sent) {
    if (!named.has(entry.key) || !isWireSent(entry)) continue;
    named.delete(entry.key); // a key once
    if (sizeOf(entry) > SHEET_LOOKUP_ENTRY_BYTES) answer.tooLarge.keys.push(entry.key);
    else answer.sent.push(entry);
  }
  for (const id of new Set(ids)) {
    if (!Object.hasOwn(model.closed, id)) continue;
    const entry = model.closed[id]!;
    if (sizeOf(entry) > SHEET_LOOKUP_ENTRY_BYTES) answer.tooLarge.ids.push(id);
    else answer.closed[id] = entry;
  }
  return answer;
}

/**
 * The index's bindings, read synchronously: `ready` false while the index is unavailable; `of` asked only while ready.
 * MAWS #974: `engineSessionId`, the engine session the record names now (the endpoint's members join by it).
 */
export interface SheetBindings {
  ready(): boolean;
  conversationOf?(appSessionId: string): string | null;
  of(session: string): { appSessionId: string; continuedFrom?: readonly string[]; launchedBy: string | null; engineSessionId?: string | null; archived?: boolean } | null; // `archived`: the hosted store's H8
}

type RemoteCommand = 'sheet.view' | 'sheet.lookup' | 'sheet.session' | 'sheet.cards' | 'sheet.cardsBody';
type Register = <N extends RemoteCommand>(name: N, handler: ServiceHandler<N>) => void;

/** The remote side's handlers: the view, the lookup, the endpoint's read of a binding, and the phone's cut and body. */
export function registerSheetRemote(service: SheetService, register: Register, deps: { bindings: SheetBindings }): void {
  register('sheet.view', ({ session, page }) => viewPage(service, session, page ?? 0));
  register('sheet.lookup', ({ session, keys, ids }) => lookup(service, session, keys ?? [], ids ?? []));
  register('sheet.cards', ({ session, page }) => cardsPage(service, session, page ?? 0)); // C6.3
  register('sheet.cardsBody', ({ session, ref }) => cardsBody(service, session, ref)); // C6.3
  // The readiness first, before the input is looked at, so an outage fails alike for any session and for none (N4). A
  // binding that cannot be read once the readiness held fails marked (C6.3, V1): the one request tells the two apart.
  // C8 (N21): the binding asked is the keeper's of the record the session has a role on, which the answer names where it
  // is another session, so the endpoint places and ranks the keeper, in this one request whatever the session is
  // M4's fix round: `verify`, asked at an answer's hand-over: the record's provenance as the disk holds it now (null where
  // it cannot be verified), and the binding asked is that keeper's
  register('sheet.session', async (input) => {
    if (!deps.bindings.ready()) throw new Error('The index is unavailable: no session is placed.');
    if (input.session === undefined) return { placement: null };
    const verified = input.verify === true ? { verified: await service.current(input.session) } : {};
    const resolved = service.resolve(input.session);
    const keeper = verified.verified?.keeper ?? resolved?.keeper ?? input.session;
    const named = { ...(keeper === input.session ? {} : { keeper }), ...verified };
    let bound: ReturnType<SheetBindings['of']>;
    try {
      bound = deps.bindings.of(keeper);
    } catch (error) {
      throw new HostCommandError(ipcError('internal', `The session's binding could not be read: ${error instanceof Error ? error.message : String(error)}`, SHEET_BINDING_UNREAD));
    }
    if (bound === null) return { placement: null, ...named };
    return { placement: { appSessionId: bound.appSessionId as AppSessionId, ...(bound.launchedBy === null ? {} : { launchedBy: { member: bound.launchedBy } }) }, ...named };
  });
}
