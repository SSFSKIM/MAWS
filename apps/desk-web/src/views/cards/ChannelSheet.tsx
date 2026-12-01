// A session's sheet under its request cards (the question sheet's C6.3, docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md
// §Q6, V24; the composite's §6, "The sheet on the cards screen"): the app's own `SessionSheet`, at the cards column's
// width, given the part's model (sheet-part.ts), the session's stored memory (sheet-memory.ts) and the phone's host
// (sheet-host.ts). Nothing is drawn of a sheet until a whole view of it is held; an unreadable record draws the
// components' sentence; while the part says this Mac cannot show its sheets, or the door says it cannot take answers,
// V24's sentence stands in Send's place and the last model's drafts stay; a sheet with nothing on it draws nothing (the
// cards' own "Nothing waits in this session." stands). Each whole view is told to the memory, so an act it no longer
// holds queued is settled (§Q6's second table), where the view was cut after its line was appended, and the latest is
// judged again when the Send's hold is released; a view that cannot tell is followed by a fresh subscription's. A press
// captures the questions as the person saw them, which the Send's bound is made of. A Send stored by an earlier load and
// still in the air is prepared with its act's query as its call before the sheet is drawn, so the components see it in
// the air and not lost, and offer "Send again" only once its fate says so. A pairing forgotten in this tab or another
// ends the subscription the sheet rides on (ChannelCards.tsx, `Following`), and the memory writes nothing under it.
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { DeviceIdentity } from 'org-protocol';
import type { SheetSent } from '@shared/sheet/model';
import { modelOfView, type SheetViewWhole } from '@shared/sheet/view';
import { EMPTY_MEMORY, SessionSheet, SHEET_WORDS, type SheetMemory } from '../../../../../src/renderer/src/sheet';
import { isKnown, prepare } from '../../../../../src/renderer/src/sheet/attempts';
import { settle } from '../../../../../src/renderer/src/sheet/memory';
import type { Assert } from '../../cards/cards-passkey';
import { deskSheetHost, type DeskSheetHost } from '../../cards/sheet-host';
import { knownSent, noteView, onSheetMemory, queuedIn, readMemory, readSend, scopePrefix, undecided, updateMemory, wordsOf, type SheetScope } from '../../cards/sheet-memory';
import { viewOf, type SheetPart, type SheetPartState } from '../../cards/sheet-part';
import { SheetPresses } from '../../cards/sheet-presses';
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

/** How long a view that cannot judge a queued act yet is waited on before a fresh one is asked for. */
const UNDECIDED_MS = 2000;

export type ChannelSheetProps = {
  /** The part, read when the host is asked (its channel), and asked to subscribe again (`refresh`). */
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

  // The host reads the part's channel when it is asked, and binds a Send to what its press saw
  const [presses] = useState(() => new SheetPresses());
  const [host] = useState<DeskSheetHost>(() =>
    deskSheetHost({
      identity,
      machine,
      assert,
      channel: () => part.channel,
      scope: (id) => ({ member, device, machine, session: id }),
      shown: (_session, lines) => presses.take(lines),
    }),
  );

  // Each whole view settles what it no longer holds queued of this surface's acts, and the latest is judged again when
  // the Send's hold is released; where it cannot judge (it may have been cut before a line was appended), a fresh view
  // is asked for once the one held has had its time
  const holding = memory.sending?.state === 'sending' ? memory.sending.attempt : null;
  useEffect(() => {
    if (scope === null || whole === null) return;
    const made = modelOfView(whole);
    if (made === null) return;
    const queued = queuedIn(whole.items);
    const freshness = { since: state.since, before: state.before, fresh: state.fresh };
    noteView(scope, made.model, queued, freshness);
    if (undecided(readMemory(scope), queued, freshness, wordsOf(scope)).length === 0) return;
    const timer = setTimeout(() => part.refresh(), UNDECIDED_MS);
    return () => clearTimeout(timer);
  }, [scope, whole, state, holding, part]);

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
  // A press is the update that takes the slot for a new attempt: what it saw is captured as it is applied
  const onMemory = (update: (current: SheetMemory) => SheetMemory) =>
    updateMemory(scope, (current) => {
      const next = update(current);
      if (next.sending?.state === 'sending' && next.sending.attempt !== current.sending?.attempt) presses.press(next.sending.lines, view);
      return next;
    });
  // The sheet's cards and its Send stand on the request cards' edges (the owner's look, 2026-12-01): the column's own
  // inset is the cards'. The components keep theirs for the app's side sheet; a hidden row keeps its own inset.
  return (
    <div className="flex min-w-0 flex-col [&_[data-sheet-foot]]:px-0 [&_[data-sheet-scroll]>*]:px-0" data-testid="channel-sheet" data-session={scope.session}>
      <SessionSheet model={model} memory={memory} onMemory={onMemory} host={host} unavailable={unavailable} live={live} tooLarge={view.tooLarge} />
    </div>
  );
}
