// Where a New chat tab is to start its session, when that isn't this Mac: the machine and the place there, by tab
// (./remote-spawn.ts for the menu's rules and the start itself; ../ipc/place.ts for what a tool does with it).
//
// RW9 F1 (contract X7, docs/doperpowers/specs/2026-12-30-rw9-f1-binding-design.md): the choice is the chat's and not this
// window's alone. `choose` writes it to the chat's setup intent (`intent.elsewhere`), so a reload, another window and the
// daemon hold it, and `connectElsewhere` takes from the intents what stands there. A daemon that knows no such field
// refuses the write, and the choice is then this window's, as it was before. What a person accepted of that machine's
// trust card is for the next Send alone and is never written.
import { create } from 'zustand';
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionSpawnInput } from '@shared/ipc/schema/session';
import { ElsewhereSchema, type Elsewhere } from '@shared/machine/folder-binding';
import type { SetupIntent } from '@shared/sessions/intent';
import { ipc } from '../ipc/client';
import { chatVisible, chooseForReader } from './chat-member';
import { holdIntentWrite } from './intent-writes';
import { useSetup } from './store';

/**
 * A machine a New chat tab can start its session on, with the place there it starts in once one is chosen. `trust` (P5 O7
 * M9, "Remote setup"): the person accepted that machine's trust card for the checkout, so the spawn carries
 * `trust: 'accepted'` and the machine runs the attested bootstrap (MAWS never writes trust).
 */
export type SpawnTarget = Elsewhere & { trust?: 'accepted' };

export interface RemoteSpawnStore {
  chosen: ReadonlyMap<AppSessionId, SpawnTarget>; // by New chat tab; absent: this Mac
  spawning: ReadonlyMap<AppSessionId, string>; // the tabs whose spawn is on its way, with the words that say so
  choose(tab: AppSessionId, target: SpawnTarget | null): void;
}

// A New chat tab's spawn attempt, in the window's session storage (it outlives a reload of the page, as main's attempt
// does), written before the spawn is asked: the machine it starts on (restored on a reload, so the tab's next Send goes
// there, never to this Mac), the input sent, and the attempt key's number (0: the tab's own id; n: `<tab>~n`, after the
// person chose "Start a new session"), kept until the tab moves to its new session or the person chooses another machine,
// never because a request failed. `open`: main may hold the attempt (out, or answered `timeout` or `unknown`), so the
// tab's next ask is a check on it under the same key, with the input first sent; a definitive refusal closes it, and the
// next Send is a new start under the same key. `unknown`: its last answer was unknown (main keeps it unresolved).
const UNCONFIRMED = 'maws.spawn.unconfirmed:';
// `left` (the final review): the person chose another place (or machine) while it was held: the attempt is theirs no more
// (no reload restores its place, no Send asks after it), but its number is kept, so the next start takes the next key and
// main, which answers a key it still holds with that key's own attempt, never takes it for the old one.
// A success delivered while the writer was away stays open for their next Send, even if the machine has since
// upgraded to folder starts. That check uses `spawned` here: main already let go of its answer.
export type Unconfirmed = { target: SpawnTarget; input: SessionSpawnInput; attempt: number; open: boolean; unknown: boolean; left?: true; spawned?: AppSessionId };
export const unconfirmed = {
  get(tab: AppSessionId): Unconfirmed | null {
    const kept = sessionStorage.getItem(UNCONFIRMED + tab);
    return kept === null || !chatVisible(tab, true) ? null : (JSON.parse(kept) as Unconfirmed);
  },
  set: (tab: AppSessionId, value: Unconfirmed) => sessionStorage.setItem(UNCONFIRMED + tab, JSON.stringify(value)),
  keepSuccess(tab: AppSessionId, asked: Unconfirmed, spawned: AppSessionId): void {
    // No read as the new member, and never bring back an attempt the writer left or replaced.
    if (sessionStorage.getItem(UNCONFIRMED + tab) === JSON.stringify(asked)) unconfirmed.set(tab, { ...asked, spawned });
  },
  delete: (tab: AppSessionId) => sessionStorage.removeItem(UNCONFIRMED + tab),
  clear() {
    for (const key of Object.keys(sessionStorage)) if (key.startsWith(UNCONFIRMED)) sessionStorage.removeItem(key);
  },
};

// The machines the tabs were starting on when the page was loaded: a held attempt's (any other choice comes with its intent, `connectElsewhere`).
const heldTargets = (): Map<AppSessionId, SpawnTarget> => {
  const chosen = new Map<AppSessionId, SpawnTarget>();
  for (const key of Object.keys(sessionStorage)) {
    if (!key.startsWith(UNCONFIRMED)) continue;
    const tab = key.slice(UNCONFIRMED.length) as AppSessionId;
    const held = unconfirmed.get(tab);
    if (held !== null && held.left !== true) chosen.set(tab, held.target);
  }
  return chosen;
};

/** Whether two targets name one place: the same machine and the same checkout there. */
export const samePlace = (a: SpawnTarget, b: SpawnTarget | null): boolean => b !== null && a.machine === b.machine && a.checkout === b.checkout;

/** RW9 F1: whether two targets are one place and, where both know which folder their machine opened there, one folder. */
export const sameFolder = (a: SpawnTarget, b: SpawnTarget | null): boolean => b !== null && samePlace(a, b) && (a.folder === undefined || b.folder === undefined || a.folder.id === b.folder.id);

export const useRemoteSpawn = create<RemoteSpawnStore>()((set) => ({
  chosen: new Map(),
  spawning: new Map(),
  choose(tab, target) {
    if (target !== null ? !chooseForReader(tab) : !chatVisible(tab)) return;
    // another machine chosen (or this Mac), or 2026-11-06 another place there: the held attempt is the person's to leave,
    // so a reload restores, and the next Send asks after, only the place the chip names
    const held = unconfirmed.get(tab);
    if (held !== null && held.left !== true && !(target !== null && sameFolder(held.target, target))) unconfirmed.set(tab, { ...held, open: false, left: true });
    set((s) => {
      const chosen = new Map(s.chosen);
      if (target === null) chosen.delete(tab);
      else chosen.set(tab, target);
      return { chosen };
    });
    void keep(tab, target);
  },
}));

/** The tab's choice forgotten here alone: its chat runs elsewhere now, and its intent goes. */
export function dropTarget(tab: AppSessionId): void {
  heldThere.delete(tab);
  writing.delete(tab);
  useRemoteSpawn.setState((s) => {
    if (!s.chosen.has(tab)) return s;
    const chosen = new Map(s.chosen);
    chosen.delete(tab);
    return { chosen };
  });
}

/** Tests: no chat is set to another machine. */
export function resetSpawnTargets(): void {
  unconfirmed.clear();
  heldThere.clear();
  writing.clear();
  useRemoteSpawn.setState({ chosen: new Map(), spawning: new Map() });
}

// ---- on the chat's setup intent (RW9 F1) -----------------------------------------------------------------------

const elsewhereOf = ({ trust: _trust, ...elsewhere }: SpawnTarget): Elsewhere => (void _trust, elsewhere);
const same = (a: Elsewhere | undefined, b: Elsewhere | undefined): boolean =>
  a === b || (a !== undefined && b !== undefined && JSON.stringify(ElsewhereSchema.parse(a)) === JSON.stringify(ElsewhereSchema.parse(b)));
const heldThere = new Set<AppSessionId>(); // the tabs whose intent was seen to hold a choice, so one without it says it was left
const writing = new Map<AppSessionId, symbol>(); // the tabs whose choice is on its way to the intent, by the latest write

async function keep(tab: AppSessionId, target: SpawnTarget | null): Promise<void> {
  const elsewhere = target === null ? undefined : elsewhereOf(target);
  const intent = useSetup.getState().intents.get(tab);
  if (intent !== undefined && !writing.has(tab) && same(intent.elsewhere, elsewhere)) return;
  const write = Symbol();
  writing.set(tab, write);
  const asked = ipc.invoke('session.intent.patch', { appSessionId: tab, patch: { elsewhere: elsewhere ?? null } });
  // a start on this Mac waits until the intent says this Mac again; one on another machine is given the choice itself
  const written = await (elsewhere === undefined ? holdIntentWrite(tab, asked) : asked).catch(() => null);
  if (writing.get(tab) !== write) return; // chosen again meanwhile: that write's answer is the one that counts
  writing.delete(tab);
  if (written?.ok === true) useSetup.getState().setIntent(written.value);
}

function take(intent: SetupIntent): void {
  const tab = intent.appSessionId;
  if (writing.has(tab)) return; // the person chose here since; that write's answer brings the intent again
  const held = unconfirmed.get(tab);
  if (held !== null && held.open) return; // a start is out there: the tab stays on its machine until that is settled
  const now = useRemoteSpawn.getState().chosen.get(tab);
  if (intent.elsewhere === undefined) {
    if (heldThere.delete(tab) && now !== undefined) dropTarget(tab);
    return;
  }
  heldThere.add(tab);
  if (now !== undefined && same(elsewhereOf(now), intent.elsewhere)) return;
  const target: SpawnTarget = { ...intent.elsewhere, ...(now?.trust !== undefined && sameFolder(now, intent.elsewhere) && { trust: now.trust }) };
  useRemoteSpawn.setState((s) => ({ chosen: new Map(s.chosen).set(tab, target) }));
}

/** Takes each chat's choice from its setup intent, now and as it changes. */
export function connectElsewhere(): () => void {
  const all = (intents: ReadonlyMap<AppSessionId, SetupIntent>, before?: ReadonlyMap<AppSessionId, SetupIntent>) => {
    for (const [tab, intent] of intents) if (before?.get(tab) !== intent) take(intent);
  };
  restoreHeldAttempts();
  all(useSetup.getState().intents);
  return useSetup.subscribe((s, was) => {
    // A discard elsewhere also forgets the writer. Don't leave their attempt for the next reader to claim.
    if (s.removed !== was.removed) for (const tab of s.removed) if (!was.removed.has(tab)) unconfirmed.delete(tab);
    if (s.intents !== was.intents) all(s.intents, was.intents);
  });
}

/** The machines of the attempts still held, chosen again (what loading the page does; tests: a reload). */
export function restoreHeldAttempts(): void {
  useRemoteSpawn.setState((s) => ({ chosen: new Map([...s.chosen, ...heldTargets()]) }));
}

/** Whether a start there is out already, taken and not confirmed: the tab's next Send checks on it, and starts nothing. */
export function startIsOut(tab: AppSessionId, target: SpawnTarget): boolean {
  const held = unconfirmed.get(tab);
  return held !== null && held.open && held.left !== true && sameFolder(held.target, target);
}

/** An explicit new start after an upgrade leaves the legacy key behind. A late success already heard still wins. */
export function checksLegacyStart(tab: AppSessionId, target: SpawnTarget, fresh: boolean): boolean {
  if (!startIsOut(tab, target)) return false;
  const held = unconfirmed.get(tab)!;
  if (!fresh || held.spawned !== undefined) return true;
  unconfirmed.set(tab, { ...held, open: false, left: true });
  return false;
}

export const targetFor = (chosen: ReadonlyMap<AppSessionId, SpawnTarget>, tab: AppSessionId, key: string | null): SpawnTarget | null => {
  const target = chosen.get(tab);
  return target !== undefined && (target.key === null || target.key === key) ? target : null;
};
/** The machine the tab starts on, its local project's org project being `key`; null: this Mac. */
export const spawnTargetOf = (tab: AppSessionId, key: string | null): SpawnTarget | null => targetFor(useRemoteSpawn.getState().chosen, tab, key);
/**
 * A machine chosen for a tab as the machine menu chooses it: the machine already chosen, chosen again, keeps its place
 * there and what its setup answered (an accepted trust card). The menu and Add machine…'s picker (A4) both choose here.
 */
export function chooseSpawnTarget(tab: AppSessionId, key: string | null, target: SpawnTarget | null): void {
  const chosen = spawnTargetOf(tab, key);
  useRemoteSpawn.getState().choose(tab, target !== null && chosen?.machine === target.machine ? chosen : target);
}
export const useSpawnTarget = (tab: AppSessionId | undefined, key: string | null): SpawnTarget | null => useRemoteSpawn((s) => (tab === undefined ? null : targetFor(s.chosen, tab, key)));
