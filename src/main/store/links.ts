// What each other Mac says over its link of the kinds it sends to the hub (docs/doperpowers/plans/2026-12-22-hosted-
// store-h8-app.md, section 5, "A copy left behind is not shown"): its daemon lists one capability a kind among its
// others, `rl2.store-<kind>` (`rl2.store-task`), exactly while its settings have it send that kind. A daemon of before
// lists none, and sends none as far as the app reads.
import type { MachineRef } from '@shared/machine/ref';
import type { RemoteLink } from '../machines/remote/link';
import type { StoreDeps } from './store';

const PREFIX = 'rl2.store-';

type Links = {
  remote(machine: MachineRef): Pick<RemoteLink, 'peerCapabilities' | 'onChannel'> | null;
  /** The machines there are links to moved: links were made or closed. */
  onRemote(listener: (machines: readonly MachineRef[]) => void): () => void;
};

export function storeLinks(links: Links, now: readonly MachineRef[]): StoreDeps['links'] & { close(): void } {
  const listeners = new Set<() => void>();
  const heard = new Map<MachineRef, { link: object; off: () => void }>();
  const tell = () => {
    for (const listener of [...listeners]) listener();
  };
  const follow = (machines: readonly MachineRef[]) => {
    for (const [machine, { link, off }] of [...heard]) {
      if (machines.includes(machine) && links.remote(machine) === link) continue;
      off();
      heard.delete(machine);
    }
    for (const machine of machines) {
      const link = links.remote(machine);
      if (link !== null && !heard.has(machine)) heard.set(machine, { link, off: link.onChannel(tell) });
    }
    tell();
  };
  const offRemote = links.onRemote(follow);
  follow(now);
  return {
    kinds: (machine) => links.remote(machine as MachineRef)?.peerCapabilities()?.filter((name) => name.startsWith(PREFIX)).map((name) => name.slice(PREFIX.length)) ?? null,
    linked: () => [...heard.keys()],
    onChanged(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    close() {
      offRemote();
      for (const { off } of heard.values()) off();
      heard.clear();
    },
  };
}
