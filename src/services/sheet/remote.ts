// The sheet service's remote side (the question sheet's C6.1, docs/doperpowers/plans/2026-11-28-question-sheet-c6-1-endpoint.md
// §P3; the composite's §2 to §4): what the spine answers a caller on another machine, through the endpoint. No remote
// caller is sent the model: it reads a page of the view (`sheet.view`), and what became of named keys and how named
// questions closed (`sheet.lookup`), each read through `SheetService.read`, so there is no second reader of a record. A
// remote line's `by` is the requester's device class, as the endpoint verified it, and a put is admitted for a native
// device alone (`admitPut`, before the door). `sheet.session` is the endpoint's read of the index's binding of an engine
// session, the input of its one resolver.
import { createHash } from 'node:crypto';
import type { AppSessionId } from '@shared/graph/ids';
import type { ServiceHandler } from '@shared/spine/bus';
import type { SheetLine, SheetPutResult } from '@shared/sheet/model';
import { NEUTRAL_DOOR, SHEET_LOOKUP_ENTRY_BYTES, cutPages, viewItems, type SheetLookup, type SheetViewItem, type SheetViewPage } from '@shared/sheet/view';
import type { SheetService } from './service';

type ClientClass = 'native-mac' | 'web-cards';

/** The `by` a remote line is stamped with: the phone's class is `desk`, a native device's `maws` (N10). */
export const byOf = (clientClass: ClientClass): 'maws' | 'desk' => (clientClass === 'web-cards' ? 'desk' : 'maws');

/**
 * Whether a remote put is admitted before the door: null for a native device's claim; a refusal for anything else (N10).
 * C6.3's seam: its `web-cards` branch becomes the check of the phone's binding (Y4), which reads `session` and `lines`.
 */
export function admitPut(clientClass: ClientClass | undefined, session: string, lines: readonly SheetLine[]): SheetPutResult | null {
  void session;
  void lines;
  return clientClass === 'native-mac' ? null : { ok: false, why: 'refused', message: 'This device cannot write to a sheet.' };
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
export async function viewPage(service: Pick<SheetService, 'read' | 'door'>, session: string, page: number): Promise<SheetViewPage> {
  const model = await service.read(session);
  if (model === null) return { v: 1, session, exists: false, seq: 0, cut: cutOf([[]]), page, pages: 1, items: [], door: NEUTRAL_DOOR };
  const pages = cutPages(viewItems(model));
  const answerable = model.open.length > 0 || model.hidden.length > 0;
  return { v: 1, session, exists: true, seq: model.seq, cut: cutOf(pages), page, pages: pages.length, items: pages[page] ?? [], door: answerable ? service.door() : NEUTRAL_DOOR };
}

/**
 * What became of the named keys (of the model's `sent`, a queued one too) and how the named questions closed (of its
 * `closed`). An entry that encodes to more than `SHEET_LOOKUP_ENTRY_BYTES` is not sent: its name is in `tooLarge`, a final
 * answer for it (N24). A name the record does not know is in none of the three; no sheet answers nothing.
 */
export async function lookup(service: Pick<SheetService, 'read'>, session: string, keys: readonly string[], ids: readonly string[]): Promise<SheetLookup> {
  const answer: SheetLookup = { seq: 0, sent: [], closed: {}, tooLarge: { keys: [], ids: [] } };
  const model = await service.read(session);
  if (model === null) return answer;
  answer.seq = model.seq;
  const named = new Set(keys);
  for (const entry of model.sent) {
    if (!named.has(entry.key)) continue;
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

/** The index's bindings, read synchronously: `ready` false while the index is unavailable; `of` asked only while ready. */
export interface SheetBindings {
  ready(): boolean;
  of(session: string): { appSessionId: string; launchedBy: string | null } | null;
}

type RemoteCommand = 'sheet.view' | 'sheet.lookup' | 'sheet.session';
type Register = <N extends RemoteCommand>(name: N, handler: ServiceHandler<N>) => void;

/** The remote side's handlers: the view, the lookup, and the endpoint's read of a binding. */
export function registerSheetRemote(service: SheetService, register: Register, deps: { bindings: SheetBindings }): void {
  register('sheet.view', ({ session, page }) => viewPage(service, session, page ?? 0));
  register('sheet.lookup', ({ session, keys, ids }) => lookup(service, session, keys ?? [], ids ?? []));
  // The readiness first, before the input is looked at, so an outage fails alike for any session and for none (N4).
  register('sheet.session', (input) => {
    if (!deps.bindings.ready()) throw new Error('The index is unavailable: no session is placed.');
    if (input.session === undefined) return { placement: null };
    const bound = deps.bindings.of(input.session);
    if (bound === null) return { placement: null };
    return { placement: { appSessionId: bound.appSessionId as AppSessionId, ...(bound.launchedBy === null ? {} : { launchedBy: { member: bound.launchedBy } }) } };
  });
}
