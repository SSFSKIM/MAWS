// A session's sheet under its request cards (the question sheet's C6.3, docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md
// §Q6, V24; the composite's §6, "The sheet on the cards screen"): the app's own `SessionSheet`, at the cards column's
// width, given the part's model (sheet-part.ts), the session's stored memory (sheet-memory.ts) and the phone's host
// (sheet-host.ts). Nothing is drawn of a sheet until a whole view of it is held; an unreadable record draws the
// components' sentence; while the part says this Mac cannot show its sheets, or the door says it cannot take answers,
// V24's sentence stands in Send's place and the last model's drafts stay; a sheet with nothing on it draws nothing (the
// cards' own "Nothing waits in this session." stands). Each whole view is told to the memory, so an
// act it no longer holds queued is settled (§Q6's second table). A Send stored by an earlier load and still in the air
// is prepared with its act's query as its call before the sheet is drawn, so the components see it in the air and not
// lost, and offer "Send again" only once its fate says so.
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { DeviceIdentity } from 'org-protocol';
import type { SheetSent } from '@shared/sheet/model';
import { modelOfView, type SheetViewWhole } from '@shared/sheet/view';
import { EMPTY_MEMORY, SessionSheet, SHEET_WORDS, type SheetMemory } from '../../../../../src/renderer/src/sheet';
import { isKnown, prepare } from '../../../../../src/renderer/src/sheet/attempts';
import { settle } from '../../../../../src/renderer/src/sheet/memory';
import type { Assert } from '../../cards/cards-passkey';
import { deskSheetHost, type DeskSheetHost } from '../../cards/sheet-host';
import { knownSent, noteView, onSheetMemory, queuedIn, readMemory, readSend, scopePrefix, updateMemory, type SheetScope } from '../../cards/sheet-memory';
import { viewOf, type SheetPart, type SheetPartState } from '../../cards/sheet-part';
import { SHEET_CARDS_WORDS } from '../../cards/sheet-words';

type Snapshot = { memory: SheetMemory; known: SheetSent[] };
const snapshots = new Map<string, Snapshot>();
const NOTHING: Snapshot = { memory: EMPTY_MEMORY, known: [] };

function snapshotOf(scope: SheetScope | null): Snapshot {
  if (scope === null) return NOTHING;
  const key = scopePrefix(scope);
  let held = snapshots.get(key);
  if (held === undefined) snapshots.set(key, (held = { memory: readMemory(scope), known: knownSent(scope) }));
  return held;
}

/** A session's stored memory and the verdicts kept for its keys, read again whenever this tab or another changes them. */
function useSheetMemory(scope: SheetScope | null): Snapshot {
  const subscribe = useMemo(
    () => (notify: () => void) => {
      if (scope === null) return () => {};
      snapshots.delete(scopePrefix(scope));
      return onSheetMemory(scope, () => {
        snapshots.delete(scopePrefix(scope));
        notify();
      });
    },
    [scope],
  );
  return useSyncExternalStore(subscribe, () => snapshotOf(scope));
}

/** The settling of Sends a reload left in the air, by attempt: prepared once. */
const settling = new Set<string>();

/**
 * A Send an earlier load left in the air (held, its attempt unknown to this window, its act stored): prepared with its
 * act's query as its call, so the components see it in the air, and its answer settles it as a Send's answer does.
 */
function settleLeftover(scope: SheetScope, memory: SheetMemory, host: DeskSheetHost): void {
  const held = memory.sending;
  if (held?.state !== 'sending' || isKnown(held.attempt) || settling.has(held.attempt) || readSend(scope)?.opId == null) return;
  const attempt = held.attempt;
  settling.add(attempt);
  prepare(attempt, scope.session, () => host.settleStored(scope.session), (result) => {
    settling.delete(attempt);
    updateMemory(scope, (now) => settle(now, attempt, result));
  });
}

export type ChannelSheetProps = {
  /** The part, read when the host is asked (its channel, what it holds then). */
  part: SheetPart;
  /** What the part holds, as the last render was given it. */
  state: SheetPartState;
  member: string;
  device: string;
  machine: string;
  identity: DeviceIdentity;
  assert: Assert;
  /** Whether a process holds the session: false where its listing says it is stopped, else not known. */
  live: boolean | null;
};

export function ChannelSheet({ part, state, member, device, machine, identity, assert, live }: ChannelSheetProps) {
  const whole: SheetViewWhole | null = state.whole;
  const session = whole?.session ?? null;
  const scope = useMemo<SheetScope | null>(() => (session === null ? null : { member, device, machine, session }), [member, device, machine, session]);
  const { memory, known } = useSheetMemory(scope);
  const view = useMemo(() => viewOf(state, known), [state, known]);

  // The host reads the part's channel and what it holds as they are when it is asked
  const [host] = useState<DeskSheetHost>(() =>
    deskSheetHost({
      identity,
      machine,
      assert,
      channel: () => part.channel,
      scope: (id) => ({ member, device, machine, session: id }),
      held: () => {
        const now = part.state;
        const held = now.whole === null ? [] : knownSent({ member, device, machine, session: now.whole.session });
        const { model, tooLarge } = viewOf(now, held);
        return { model, tooLarge, cut: now.whole?.cut ?? null };
      },
    }),
  );

  // Each whole view settles what it no longer holds queued of this surface's acts
  useEffect(() => {
    if (scope === null || whole === null) return;
    const made = modelOfView(whole);
    if (made !== null) noteView(scope, made.model, queuedIn(whole.items), whole.cut);
  }, [scope, whole]);

  if (scope === null) {
    return view.unavailable ? (
      <p className="m-0 text-ui-sm text-fg-muted" role="status" data-testid="channel-sheet-unavailable">
        {SHEET_CARDS_WORDS.unavailable}
      </p>
    ) : null;
  }
  if (view.unreadable) {
    return (
      <p className="m-0 text-ui-sm text-fg-muted" data-testid="channel-sheet-unreadable">
        {SHEET_WORDS.unreadable}
      </p>
    );
  }
  if (view.model === null) return null;

  // A Send an earlier load left in the air: its fate asked before the sheet offers it again
  settleLeftover(scope, memory, host);
  // A sheet with nothing on it and nothing of this person's in the air draws nothing: the cards say "Nothing waits"
  const model = view.model;
  if (model.open.length + model.pending.length + model.hidden.length + model.sent.length === 0 && memory.acts.length === 0 && memory.sending === null) return null;

  const door = whole?.door;
  const unavailable = view.unavailable || (door?.known === true && !door.available) ? SHEET_CARDS_WORDS.unavailable : null;
  return (
    <div className="flex min-w-0 flex-col" data-testid="channel-sheet" data-session={scope.session}>
      <SessionSheet model={model} memory={memory} onMemory={(update) => updateMemory(scope, update)} host={host} unavailable={unavailable} live={live} tooLarge={view.tooLarge} />
    </div>
  );
}
