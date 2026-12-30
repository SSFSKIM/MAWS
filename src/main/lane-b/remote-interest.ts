// The tabs of RL2 machines (P5 O7 M2, docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, "Subscriptions follow
// the tabs"): main subscribes to a remote lane B session while any window's `main.tabs` holds its address, and lets it
// go UNSUBSCRIBE_LINGER_MS after its last tab closed, so a tab switched away and back keeps its one stream. The renderer
// asks for nothing: the layout is read as main's own interest reads it (src/main/layout/open-session-tabs.ts), here for
// the sessions of other machines, kept only for the machines an RL2 link reaches (a socket-linked profile's sessions
// take the manager's path, and their events come over that link).
//
// A tab of a session the org rows list as lane A is O9's adapter's: it is not held here, and one held is let go at once
// once the rows say so.
//
// RW9 F6: a chat just started there is held too, tab or none, until its first message has gone or is the person's again
// (`starting`, ../intents/starts.ts): its record is here before its pane is, and the message goes with no pane open. RW10
// G3: so is a session a reply field is in, on a row or a card (./replying.ts). RW10 G10: and a side thread a window draws
// beside its chat, as if a tab held it; in a tab too, it is still held once, until neither shows it.
//
// `open` is called for every address a tab holds at each read (opening is the adapter's to make idempotent, and a
// re-read is how a later click retries a session that could not be placed); `close` once, after the linger, or at once
// when the machine stops being reached over RL2 (`refresh`, after its link closed).
import { storedMainSchema } from '@shared/ipc/schema/layout';
import { addressOf, bareOf, isAddress, machineOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import type { LayoutFileStore } from '../layout/store';
import { REPLIES_MAX } from './replying';

/** The sessions of other machines that a session or agent tab holds, by machine, as bare ids. */
export function remoteSessionsInTabs(mainTabs: unknown, local: MachineRef): Map<MachineRef, Set<string>> {
  const parsed = storedMainSchema(local).safeParse(mainTabs);
  const held = new Map<MachineRef, Set<string>>();
  if (!parsed.success) return held;
  const main = parsed.data;
  for (const set of main.version === 3 ? Object.values(main.sets) : [main]) {
    for (const pane of set?.panes ?? []) {
      for (const tab of pane.tabs) {
        if ((tab.kind !== 'session' && tab.kind !== 'agent') || !isAddress(tab.appSessionId)) continue;
        const machine = machineOf(tab.appSessionId);
        if (machine === local) continue;
        let ids = held.get(machine);
        if (ids === undefined) held.set(machine, (ids = new Set()));
        ids.add(bareOf(tab.appSessionId));
      }
    }
  }
  return held;
}

/**
 * RW4: whether a window draws the session now, which its machine's owner asks for first (../machines/remote/owner.ts): the
 * session whose space is shown (its pane may stand behind a file, or in the floating card) and the panes' active tabs,
 * and (RW10 G10) `showing`, the side threads drawn beside their chats.
 */
export function shownSessions(layout: Pick<LayoutFileStore, 'get'>, local: MachineRef, showing: () => readonly string[] = () => []): (machine: MachineRef, session: string) => boolean {
  let read: readonly unknown[] = [];
  let shown: ReadonlySet<string> = new Set();
  return (machine, session) => {
    const now = [layout.get('main.tabs'), layout.get('spaces')];
    if (now[0] !== read[0] || now[1] !== read[1]) {
      read = now;
      shown = shownIn(now[0], now[1], local);
    }
    const address = addressOf(machine, session);
    return shown.has(address) || showing().includes(address);
  };
}

function shownIn(mainTabs: unknown, spaces: unknown, local: MachineRef): ReadonlySet<string> {
  const shown = new Set<string>();
  const space = (spaces as { shown?: unknown } | null)?.shown;
  if (typeof space === 'string') shown.add(space);
  const parsed = storedMainSchema(local).safeParse(mainTabs);
  if (!parsed.success) return shown;
  const main = parsed.data;
  for (const pane of (main.version === 3 ? main.sets[main.current] : main)?.panes ?? []) {
    const tab = pane.tabs.find((held) => held.id === pane.activeTabId);
    if (tab?.kind === 'session' || tab?.kind === 'agent') shown.add(tab.appSessionId);
  }
  return shown;
}

export interface RemoteInterestDeps {
  layout: Pick<LayoutFileStore, 'get' | 'onChange'>;
  local: MachineRef;
  /** Whether an RL2 link reaches the machine now. */
  isRemote(machine: MachineRef): boolean;
  /** Whether the org rows list the session as lane A. */
  isLaneA(machine: MachineRef, session: string): boolean;
  lingerMs: number;
  /** The chats started there whose first message is still to go. */
  starting?(): readonly string[];
  /** RW10 G10: the side threads the windows draw beside their chats. */
  showing?(): readonly string[];
  /** RW10 G3: the sessions being replied to from outside a tab. With those just let go they are never more than `REPLIES_MAX`. */
  replying?(): readonly string[];
  open(machine: MachineRef, app: string): void;
  close(machine: MachineRef, app: string): void;
  /** RW4: its last tab closed; `close` follows after the linger, unless one opens again. */
  left?(machine: MachineRef, app: string): void;
}

export interface RemoteInterest {
  /** Reads the tabs again: the roster of RL2 machines, or the org rows' lanes, changed. */
  refresh(): void;
  stop(): void;
}

export function createRemoteInterest(deps: RemoteInterestDeps): RemoteInterest {
  const held = new Map<string, { machine: MachineRef; app: string; linger: ReturnType<typeof setTimeout> | null; reply: boolean }>(); // reply: held for a reply alone
  let stopped = false;

  function read(): void {
    if (stopped) return;
    const now = new Set<string>();
    const wanted = remoteSessionsInTabs(deps.layout.get('main.tabs'), deps.local);
    const want = (addresses: readonly string[]) => {
      for (const address of addresses) {
        if (!isAddress(address) || machineOf(address) === deps.local) continue;
        wanted.set(machineOf(address), (wanted.get(machineOf(address)) ?? new Set()).add(bareOf(address)));
      }
    };
    want(deps.starting?.() ?? []);
    want(deps.showing?.() ?? []);
    const others = new Set([...wanted].flatMap(([machine, apps]) => [...apps].map((app) => `${machine}/${app}`)));
    want(deps.replying?.() ?? []);
    for (const [machine, apps] of wanted) {
      if (!deps.isRemote(machine)) continue;
      for (const app of apps) {
        if (deps.isLaneA(machine, app)) continue;
        const key = `${machine}/${app}`;
        now.add(key);
        const entry = held.get(key);
        if (entry === undefined) held.set(key, { machine, app, linger: null, reply: !others.has(key) });
        else {
          if (entry.linger !== null) clearTimeout(entry.linger);
          entry.linger = null;
          entry.reply = !others.has(key);
        }
        deps.open(machine, app);
      }
    }
    let replies = [...held.values()].filter(({ reply }) => reply).length;
    // those let go already first, in the order they were
    for (const [key, entry] of [...held].sort(([, a], [, b]) => Number(a.linger === null) - Number(b.linger === null))) {
      if (now.has(key)) continue;
      const over = entry.reply && replies > REPLIES_MAX; // the one let go first makes room
      if (over || !deps.isRemote(entry.machine) || deps.isLaneA(entry.machine, entry.app)) {
        if (entry.reply) replies -= 1;
        if (entry.linger !== null) clearTimeout(entry.linger);
        held.delete(key);
        deps.close(entry.machine, entry.app);
      } else if (entry.linger === null) {
        deps.left?.(entry.machine, entry.app);
        held.delete(key);
        held.set(key, entry);
        entry.linger = setTimeout(() => {
          if (held.get(key) !== entry) return;
          held.delete(key);
          deps.close(entry.machine, entry.app);
        }, deps.lingerMs);
      }
    }
  }

  const off = deps.layout.onChange((key) => {
    if (key === 'main.tabs') read();
  });
  read();
  return {
    refresh: read,
    stop() {
      stopped = true;
      off();
      for (const entry of held.values()) if (entry.linger !== null) clearTimeout(entry.linger);
      held.clear();
    },
  };
}
