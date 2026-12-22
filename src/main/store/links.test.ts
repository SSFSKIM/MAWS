// What each Mac says over its link of the kinds it sends (docs/doperpowers/plans/2026-12-22-hosted-store-h8-app.md,
// section 5): its capabilities, while a link to it stands, and every moment they may have moved.
import { describe, expect, it } from 'vitest';
import type { MachineRef } from '@shared/machine/ref';
import { storeLinks } from './links';

const A = 'm-000000000000000a' as MachineRef;

function linkOf(capabilities: string[] | null) {
  const listeners = new Set<() => void>();
  return {
    capabilities,
    listeners,
    peerCapabilities() {
      return this.capabilities;
    },
    onChannel: (listener: () => void) => (listeners.add(listener), () => void listeners.delete(listener)),
    moved: () => listeners.forEach((listener) => listener()),
  };
}

describe('the kinds a Mac says it sends', () => {
  it('are its `rl2.store-` capabilities while its link stands, none from a daemon of before, and unknown with no link', () => {
    const link = linkOf(['rl2.attach', 'rl2.store-task']);
    const links = storeLinks({ remote: (m) => (m === A ? (link as never) : null), onRemote: () => () => {} }, [A]);
    expect(links.kinds(A)).toEqual(['task']);
    expect(links.linked()).toEqual([A]);
    link.capabilities = ['rl2.attach'];
    expect(links.kinds(A)).toEqual([]);
    link.capabilities = null;
    expect(links.kinds(A)).toBeNull();
    expect(links.kinds('m-000000000000000b')).toBeNull();
  });

  it('are told again when a link moves, when links are made or closed, and by a link made anew in another’s place', () => {
    let link = linkOf(['rl2.store-task']);
    let remote!: (machines: readonly MachineRef[]) => void;
    const links = storeLinks({ remote: () => link as never, onRemote: (listener) => ((remote = listener), () => {}) }, []);
    let told = 0;
    links.onChanged(() => void told++);
    remote([A]);
    expect(told).toBe(1);
    link.moved();
    expect(told).toBe(2);
    const before = link;
    link = linkOf([]);
    remote([A]);
    expect([told, before.listeners.size, links.kinds(A)]).toEqual([3, 0, []]);
    link.moved();
    expect(told).toBe(4);
    links.close();
    expect(link.listeners.size).toBe(0);
  });
});
