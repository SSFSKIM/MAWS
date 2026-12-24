// What each Mac says over its link of the kinds it sends (docs/doperpowers/plans/2026-12-22-hosted-store-h8-app.md,
// section 5): its capabilities, while a link to it stands, and every moment they may have moved.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MachineRef } from '@shared/machine/ref';
import { storeLinks } from './links';

const A = 'm-000000000000000a' as MachineRef;

type Event = 'current' | 'lost';

function linkOf(capabilities: string[] | null) {
  const listeners = new Set<(event: Event) => void>();
  return {
    capabilities,
    listeners,
    /** What the daemon answers of its sminos, and each question it was asked. */
    answer: { ok: true, output: {} } as { ok: true; output: unknown } | { ok: false; error: { code: string } },
    asked: [] as unknown[][],
    async call(...asked: unknown[]) {
      this.asked.push(asked);
      return this.answer;
    },
    peerCapabilities() {
      return this.capabilities;
    },
    onChannel: (listener: (event: Event) => void) => (listeners.add(listener), () => void listeners.delete(listener)),
    moved: (event: Event = 'current') => listeners.forEach((listener) => listener(event)),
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

describe('whether a Mac can read its tasks', () => {
  const START = Date.parse('2026-12-22T09:00:00.000Z');
  const AWAY = { ok: false as const, error: { code: 'unavailable' } };
  const HERE = { ok: true as const, output: {} };
  const at = (seconds: number) => new Date(START + seconds * 1_000).toISOString();
  const pass = (seconds: number) => vi.advanceTimersByTimeAsync(seconds * 1_000);
  beforeEach(() => void vi.useFakeTimers({ now: START }));
  afterEach(() => void vi.useRealTimers());

  function followed(capabilities: string[] | null = ['rl2.store-task'], answer: ReturnType<typeof linkOf>['answer'] = HERE) {
    const link = Object.assign(linkOf(capabilities), { answer });
    const links = storeLinks({ remote: () => link as never, onRemote: () => () => {} }, [A]);
    let told = 0;
    links.onChanged(() => void told++);
    return { link, links, told: () => told };
  }

  it('is asked of its daemon while its link stands; its sminos away for long is said as of when it last answered, and its return at once', async () => {
    const { link, links, told } = followed();
    await pass(0);
    expect(link.asked).toEqual([['record.policy', { session: 'no-session' }, { timeoutMs: 10_000, oneChannel: true }]]);
    await pass(20); // it answers again, twenty seconds on
    expect([links.unread(A), told()]).toEqual([null, 0]);
    link.answer = AWAY;
    await pass(20 + 25);
    expect(links.unread(A), 'away for less than half a minute').toBeNull();
    await pass(5);
    expect([links.unread(A), told()]).toEqual([{ since: at(20) }, 1]);
    await pass(600);
    expect([links.unread(A), told()]).toEqual([{ since: at(20) }, 1]);
    link.answer = HERE;
    await pass(5);
    expect([links.unread(A), told()]).toEqual([null, 2]);
    links.close();
    const asked = link.asked.length;
    await pass(60);
    expect(link.asked).toHaveLength(asked);
  });

  it('a restart of its sminos is never said; nor is an absence counted over the Mac’s own', async () => {
    const { link, links, told } = followed();
    await pass(0);
    link.answer = AWAY;
    await pass(20 + 15);
    link.answer = HERE;
    await pass(5);
    link.answer = AWAY;
    await pass(20 + 5);
    link.capabilities = null;
    link.moved('lost');
    await pass(3_600);
    expect(links.unread(A)).toBeNull();
    link.capabilities = ['rl2.store-task'];
    link.moved();
    await pass(25);
    link.answer = HERE;
    await pass(5);
    expect(links.unread(A)).toBeNull();
    expect(told(), 'the link’s own two moves alone').toBe(2);
  });

  it('is kept while the link is down, not known where nothing says it, and not asked of a Mac that sends no tasks', async () => {
    const { link, links } = followed(['rl2.store-task'], AWAY);
    await pass(30);
    expect(links.unread(A), 'away since before the app began').toEqual({ since: null });
    link.capabilities = null;
    link.moved('lost');
    await pass(60);
    expect(links.unread(A)).toEqual({ since: null });
    link.capabilities = ['rl2.store-task'];
    link.answer = { ok: false, error: { code: 'timeout' } };
    link.moved();
    await pass(60);
    expect(links.unread(A), 'no answer is no return').toEqual({ since: null });
    link.capabilities = ['rl2.attach'];
    link.moved();
    await pass(60);
    expect(links.unread(A)).toBeNull();

    const silent = followed(['rl2.store-task'], { ok: false, error: { code: 'refused' } });
    await pass(120);
    expect(silent.links.unread(A), 'a refusal is no absence').toBeNull();
    const none = followed(['rl2.attach']);
    await pass(120);
    expect(none.link.asked).toEqual([]);
  });
});
