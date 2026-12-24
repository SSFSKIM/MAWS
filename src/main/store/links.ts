// What each other Mac says over its link of the kinds it sends to the hub (docs/doperpowers/plans/2026-12-22-hosted-
// store-h8-app.md, section 5, "A copy left behind is not shown"): its daemon lists one capability a kind among its
// others, `rl2.store-<kind>` (`rl2.store-task`), exactly while its settings have it send that kind. A daemon of before
// lists none, and sends none as far as the app reads.
//
// And whether each of them can read its tasks at all. A Mac's tasks are its sminos's: while that is down its daemon goes
// on calling the hub and its link stands, so neither says that the copy no longer moves. `record.policy` does: the daemon
// answers it itself, waking nothing, and answers `unavailable` exactly while no sminos is connected (src/endpoint/
// record-policy.ts), so each Mac that sends its tasks is asked it now and then, of a session that does not exist. sminos
// is away some seconds at every update of it, so an absence is said only once it has stood half a minute; its end, at once.
import type { MachineRef } from '@shared/machine/ref';
import type { RemoteLink } from '../machines/remote/link';
import type { StoreDeps } from './store';

const PREFIX = 'rl2.store-';
/** The kind whose records are sminos's to give. */
const TASK = 'task';
/** A session no Mac has: what is asked is whether there is an answer. */
const NOBODY = { session: 'no-session' };

export type LinksTiming = {
  /** Between two questions while sminos is there; and from the first that says it is away until one that says it is back. */
  askMs: number;
  againMs: number;
  /** How long sminos must have been away, heard at each question, before that is said. */
  sayMs: number;
  timeoutMs: number;
};
const TIMING: LinksTiming = { askMs: 20_000, againMs: 5_000, sayMs: 30_000, timeoutMs: 10_000 };

type Links = {
  remote(machine: MachineRef): Pick<RemoteLink, 'peerCapabilities' | 'onChannel' | 'call'> | null;
  /** The machines there are links to moved: links were made or closed. */
  onRemote(listener: (machines: readonly MachineRef[]) => void): () => void;
};

/** One link as it is followed. `asking`: the number of its latest question, an answer to an earlier one saying nothing. */
type Heard = { link: object; off: () => void; timer: ReturnType<typeof setTimeout> | null; asking: number };
/** What a Mac's sminos was last heard of: when it last answered (null: not since the app began), since when its daemon has
 * answered that it is away (null: it is there), and whether that has stood long enough to be said. */
type Sminos = { last: number | null; away: number | null; said: boolean };

export function storeLinks(links: Links, now: readonly MachineRef[], timing: LinksTiming = TIMING, clock: () => number = Date.now): StoreDeps['links'] & { close(): void } {
  const listeners = new Set<() => void>();
  const heard = new Map<MachineRef, Heard>();
  /** Kept past a link's end: a Mac that goes offline with its sminos away has tasks of no later than that. */
  const sminos = new Map<MachineRef, Sminos>();
  const tell = () => {
    for (const listener of [...listeners]) listener();
  };
  const kinds = (machine: MachineRef) => links.remote(machine)?.peerCapabilities()?.filter((name) => name.startsWith(PREFIX)).map((name) => name.slice(PREFIX.length)) ?? null;
  const take = (machine: MachineRef, is: 'there' | 'away') => {
    const at = clock();
    const was = sminos.get(machine) ?? { last: null, away: null, said: false };
    const away = is === 'there' ? null : (was.away ?? at);
    const said = away !== null && (was.said || at - away >= timing.sayMs);
    sminos.set(machine, { last: is === 'there' ? at : was.last, away, said });
    if (said !== was.said) tell();
  };
  /** Asks now, and again while its link stands and it sends tasks. */
  const ask = async (machine: MachineRef, entry: Heard): Promise<void> => {
    if (entry.timer !== null) clearTimeout(entry.timer);
    entry.timer = null;
    const asking = ++entry.asking;
    const link = links.remote(machine);
    const sends = kinds(machine);
    if (link === null || sends === null) return; // asked again when its link moves
    if (!sends.includes(TASK)) return void sminos.delete(machine);
    const answer = await link.call('record.policy', NOBODY, { timeoutMs: timing.timeoutMs, oneChannel: true });
    if (heard.get(machine) !== entry || entry.asking !== asking) return;
    // Any other end (the link lost, no answer in time, a refusal) says nothing of its sminos
    if (answer.ok) take(machine, 'there');
    else if (answer.error.code === 'unavailable') take(machine, 'away');
    entry.timer = setTimeout(() => void ask(machine, entry), (sminos.get(machine)?.away ?? null) === null ? timing.askMs : timing.againMs);
  };
  const unfollow = (machine: MachineRef, entry: Heard) => {
    entry.off();
    if (entry.timer !== null) clearTimeout(entry.timer);
    heard.delete(machine);
  };
  const follow = (machines: readonly MachineRef[]) => {
    for (const [machine, entry] of [...heard]) if (!machines.includes(machine) || links.remote(machine) !== entry.link) unfollow(machine, entry);
    for (const machine of [...sminos.keys()]) if (!machines.includes(machine)) sminos.delete(machine);
    for (const machine of machines) {
      const link = links.remote(machine);
      if (link === null || heard.has(machine)) continue;
      const entry: Heard = { link, off: () => {}, timer: null, asking: 0 };
      heard.set(machine, entry);
      entry.off = link.onChannel((event) => {
        // An absence that was not said yet counts from the Mac's own return: at its wake sminos is some seconds behind
        const of = sminos.get(machine);
        if (event === 'current' && of?.said === false) of.away = null;
        tell();
        void ask(machine, entry);
      });
      void ask(machine, entry);
    }
    tell();
  };
  const offRemote = links.onRemote(follow);
  follow(now);
  return {
    kinds: (machine) => kinds(machine as MachineRef),
    linked: () => [...heard.keys()],
    unread(machine) {
      const of = sminos.get(machine as MachineRef);
      return of?.said === true ? { since: of.last === null ? null : new Date(of.last).toISOString() } : null;
    },
    onChanged(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    close() {
      offRemote();
      for (const [machine, entry] of [...heard]) unfollow(machine, entry);
    },
  };
}
