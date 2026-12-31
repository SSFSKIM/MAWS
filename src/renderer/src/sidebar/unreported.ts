// Which machines nothing can be said for (docs/doperpowers/specs/2026-12-20-remote-workstation-design.md: "nothing
// waiting" is not "two machines haven't reported"), for every place that would say that nothing waits for the person. A
// machine has reported while what waits there is its own word (stores/attention.ts's `reported`), which main takes back
// as soon as its feed no longer speaks. Silence says nothing of why, so neither do the words. Left out: a machine that
// took this Mac's access away, and another person's with no session of this person's listed on it, where nobody knows
// whether anything there is theirs to see.
import { useEffect, useMemo, useState } from 'react';
import { create } from 'zustand';
import type { MachineState } from '@shared/ipc/schema/machines';
import { machineOf } from '@shared/machine/address';
import { lastWord } from '@shared/machine/link-phase';
import type { MachineRef } from '@shared/machine/ref';
import { TERMINAL_REQUESTS_CAPABILITY } from '@shared/ipc/remote-unavailable';
import { REMOTE_ACT_PENDING_MS } from '@shared/machine/remote-pending';
import { readable, useWhileShown } from '../app/shown';
import { ipc } from '../ipc/client';
import { useAttention, type AttentionState } from '../stores/attention';
import { useMachines, type MachinesStore } from '../stores/machines';
import { useSessions, type SessionsState } from '../stores/sessions';
import { sinceWords } from '../transcript/model/time';
import { SIDEBAR } from './copy';

/** How long an empty list says nothing at all before it names the machine: most starts and short losses end within it. */
export const NAMED_AFTER_MS = 1_500;
/** Under what is listed, where the line only adds to it: the time a start may take, */
export const FIRST_WORD_MS = 10_000;
/** and a link that was lost, after which the machine is shown offline too. */
export const LOST_MS = REMOTE_ACT_PENDING_MS;

export interface Unreported {
  ref: MachineRef;
  name: string;
  older?: true; // it has reported, but runs an older MAWS, which can't say what its terminals ask, and one is listed there
  since: number | null; // when it last reported, where that is known and longer ago than LOST_MS: no longer something that loads
}
export interface Coverage {
  all: boolean; // every machine that counts has reported: only then may a place say that nothing waits
  silent: readonly Unreported[]; // those to name now; with none silent, and nothing listed, those with an older MAWS
}

// Each other machine's silence, counted in one place, so that no view's mount starts it anew: from when its word stopped
// standing, or, where this page has not had its word, from when the roster first named it. Null: it has reported.
type Silence = { from: number; stopped: boolean };
const useSilences = create<{ of: ReadonlyMap<MachineRef, Silence | null> }>()(() => ({ of: new Map() }));
let read: { machines: unknown; reported: unknown } | null = null;
function follow(): void {
  const { machines, named } = useMachines.getState();
  const { reported } = useAttention.getState();
  if (read?.machines === machines && read.reported === reported) return;
  read = { machines, reported };
  const was = useSilences.getState().of;
  const of = new Map<MachineRef, Silence | null>();
  for (const [ref, { local, state }] of machines) {
    if (local) continue;
    const before = was.get(ref);
    // the link's state too: a machine of another profile's socket is read once, and nothing takes that word back
    if (reported.has(ref) && state === 'up') of.set(ref, null);
    else of.set(ref, before ?? (before === null ? { from: Date.now(), stopped: true } : { from: named.get(ref) ?? Date.now(), stopped: false }));
  }
  useSilences.setState({ of });
}
useMachines.subscribe(follow);
useAttention.subscribe(follow);
follow();

const sessionsStore = readable(useSessions);
/** Whether what waits on this Mac was read: a read that failed says nothing of it either. */
const hereRead = ({ reported }: Pick<AttentionState, 'reported'>): boolean => reported.has(ipc.localMachine);

/** Whether what a terminal session asks there can't have been heard: its endpoint is older than that, and one of the person's runs. */
const tooOld = ({ ref, capabilities }: MachineState, listed: SessionsState['listed']) =>
  capabilities !== undefined && !capabilities.includes(TERMINAL_REQUESTS_CAPABILITY) && [...listed].some(([id, { lane, state, mine }]) => mine && lane === 'A' && state !== 'stopped' && machineOf(id) === ref);

type Read = Pick<MachinesStore, 'whole' | 'machines'> & { here: boolean } & Pick<SessionsState, 'listed'> & { silences: ReadonlyMap<MachineRef, Silence | null>; seen: SessionsState['registry']['seen'] };

/** `patience`: how long each is waited for before it is named. `next`: when the answer changes by time alone. */
function coverage({ whole, here, machines, silences, listed, seen }: Read, patience: (silence: Silence) => number, now: number, shown?: ReadonlySet<Silence>): Coverage & { next: number } {
  const matters = ({ ref, owner }: MachineState) => owner !== false || [...listed].some(([id, session]) => session.mine && machineOf(id) === ref);
  const silent: Unreported[] = [];
  const older: Unreported[] = [];
  let all = whole && here; // before the first, nobody knows which machines there are
  let next = Infinity;
  for (const machine of machines.values()) {
    const silence = silences.get(machine.ref);
    if (machine.local || machine.refusal !== undefined || silence === undefined || !matters(machine)) continue;
    if (silence === null) {
      if (!tooOld(machine, listed)) continue;
      all = false;
      older.push({ ref: machine.ref, name: machine.name, older: true, since: null });
      continue;
    }
    all = false;
    const last = lastWord(machine, silence.stopped ? silence.from : null, seen[machine.ref]);
    // The longer grace under a list delays a new warning. A request arriving
    // elsewhere must not take back a warning this view has already shown.
    const named = silence.from + (shown?.has(silence) ? 0 : patience(silence));
    const dated = last === null ? Infinity : last + LOST_MS;
    for (const at of [named, dated]) if (at > now) next = Math.min(next, at);
    if (named <= now) silent.push({ ref: machine.ref, name: machine.name, since: dated <= now ? last : null });
  }
  return { all, silent: silent.length > 0 || patience === LISTED ? silent : older, next };
}

const EMPTY = () => NAMED_AFTER_MS;
const LISTED = ({ stopped }: Silence) => (stopped ? LOST_MS : FIRST_WORD_MS);
const AT_ONCE = () => 0;

const keyOf = (silent: readonly Unreported[]) => silent.map(({ ref, name, older, since }) => `${ref}\n${name}\n${older}\n${since}`).join('\n');

/**
 * Followed in a render. `listed`: something is listed over the words, which then only add to it. `still`: no line comes or
 * goes, since it would move the rows under a pointer.
 */
export function useUnreported(listed: boolean, still = false, visible = true): Coverage {
  const whole = useMachines((s) => s.whole);
  const machines = useMachines((s) => s.machines);
  const here = useAttention(hereRead);
  const silences = useSilences((s) => s.of);
  const sessions = useWhileShown(sessionsStore, (s) => s.listed);
  const seen = useWhileShown(sessionsStore, (s) => s.registry.seen);
  const [now, setNow] = useState(Date.now);
  const [drawn, setDrawn] = useState<{ silent: readonly Unreported[]; shown: Set<Silence> } | null>(null);
  const { all, silent, next } = coverage({ whole, here, machines, silences, listed: sessions, seen }, listed ? LISTED : EMPTY, now, drawn?.shown);
  useEffect(() => {
    if (next === Infinity) return;
    const timer = setTimeout(() => setNow(Math.max(next, Date.now())), Math.max(0, next - Date.now()));
    return () => clearTimeout(timer);
  }, [next]);
  const same = drawn !== null && keyOf(silent) === keyOf(drawn.silent);
  let said = same ? drawn.silent : silent;
  if (visible && still && drawn !== null && (silent.length === 0) !== (drawn.silent.length === 0)) said = drawn.silent;
  else {
    // follow keeps a Silence object only until a report or removal. Another loss, even on the same machine, starts with
    // its own grace. A collapsed list, or the other view, has shown nobody a new name.
    const shown = new Set<Silence>();
    for (const { ref } of silent) {
      const silence = silences.get(ref);
      if (silence && (visible || drawn?.shown.has(silence))) shown.add(silence);
    }
    if (!same || shown.size !== drawn.shown.size || [...shown].some((silence) => !drawn.shown.has(silence))) setDrawn({ silent: said, shown });
  }
  // One answer while nothing changed: the sidebar draws every row anew for another object
  return useMemo(() => ({ all, silent: said }), [all, said]);
}

/** The same as it is now, for an act a person waits on: each silent machine at once. `of`: that machine alone. */
export function unreportedNow(of?: MachineRef): readonly Unreported[] {
  const { whole, machines } = useMachines.getState();
  const { listed, registry } = useSessions.getState();
  const asked = of === undefined ? machines : new Map([...machines].filter(([ref]) => ref === of));
  return coverage({ whole, here: hereRead(useAttention.getState()), machines: asked, silences: useSilences.getState().of, listed, seen: registry.seen }, AT_ONCE, Date.now()).silent;
}

export const sinceOf = ({ since }: Unreported): string | null => (since === null ? null : sinceWords(new Date(since).toISOString()));

/** In plain words, for one or more of them. */
export const unreportedWords = (silent: readonly Unreported[]): string =>
  silent[0]?.older === true ? SIDEBAR.updateToHear(silent.map(({ name }) => name)) : silent.length === 1 ? `${silent[0]!.name} ${SIDEBAR.hasNotReported}${SIDEBAR.since(sinceOf(silent[0]!))}` : SIDEBAR.haveNotReported(silent.length);
