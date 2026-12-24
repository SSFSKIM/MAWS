// The library's side of main as started (index.ts): the reads registered over the index, the sync reading the host
// through the dispatch adapter (source.ts), and `library.changed` told once per tick.
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CommandName, CommandResult, EventName } from '@shared/ipc/schema';
import type { LibraryEntry } from '@shared/ipc/schema/library';
import { tempDir } from '../../../test/support/index-fixture';
import { Index } from '../index/index';
import { startLibrary } from './index';

const uuid = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const entry = (n: number, over: Partial<LibraryEntry> = {}): LibraryEntry => ({
  id: uuid(n), kind: 'html', title: `Page ${n}`, createdBy: { kind: 'human' }, createdAt: 1, updatedAt: 2, lastViewedAt: null, pinned: false,
  agentEditsAsSuggestions: false, revision: 1, lastEditor: { kind: 'human' }, lastEditedAt: 2, ...over,
});

type Handler = (input: unknown) => unknown;

// A host as main's supervisor shows it.
function fakeHost(answers: Partial<Record<CommandName, Handler>>) {
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  return {
    dispatch: async (_owner: string, name: CommandName, input: unknown): Promise<CommandResult<CommandName>> => ({ ok: true, value: answers[name]!(input) as never }),
    onEvent: (name: EventName, listener: (payload: never) => void) => {
      let set = listeners.get(name);
      if (!set) listeners.set(name, (set = new Set()));
      set.add(listener as (payload: unknown) => void);
      return () => set.delete(listener as (payload: unknown) => void);
    },
    onStreaming: () => () => {},
    streaming: () => true,
    tell: (name: EventName, payload: unknown) => listeners.get(name)?.forEach((listener) => listener(payload)),
  };
}

describe('startLibrary', () => {
  let dir: ReturnType<typeof tempDir>;
  let index: Index;
  let handlers: Map<string, Handler>;
  let emitted: { name: string; payload: unknown }[];
  let stop: () => void;
  beforeEach(() => {
    dir = tempDir();
    index = new Index(join(dir.path, 'index.sqlite'));
    handlers = new Map();
    emitted = [];
    stop = () => {};
  });
  afterEach(() => {
    vi.useRealTimers();
    stop();
    index.close();
    dir.dispose();
  });
  const start = (host: ReturnType<typeof fakeHost>, tickMs: number) => {
    ({ stop } = startLibrary({
      e2e: false,
      index,
      hosts: host as never,
      register: ((name: string, handler: Handler) => handlers.set(name, handler)) as never,
      emit: ((name: string, payload: unknown) => emitted.push({ name, payload }) > 0) as never,
      tickMs,
      settleMs: 0,
    }));
  };
  const call = (name: string, input?: unknown) => handlers.get(name)!(input);

  it('reconciles from the host’s snapshot, answers the reads from the index, and tells library.changed once per tick', async () => {
    const host = fakeHost({
      'library.snapshot': () => ({ artifacts: [entry(1, { updatedAt: 5 }), entry(2, { updatedAt: 9 })], links: [], spaces: [] }),
      'library.text': (input) => ({ revision: 1, text: `text of ${(input as { artifactId: string }).artifactId.slice(-1)}` }),
    });
    // The clock is the test's, so a tick is a tick whatever the machine's load: the host's answers and the texts' settles
    // (0 ms) all run inside the first 16 ms tick, and the tick then tells the whole of it once.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const TICK = 16;
    start(host, TICK);
    await vi.advanceTimersByTimeAsync(TICK - 1);
    expect(call('library.list', {})).toMatchObject({ rows: [{ id: uuid(2) }, { id: uuid(1) }], counts: { html: 2, document: 0 } });
    expect(call('library.get', { artifactId: uuid(1) })).toMatchObject({ row: { id: uuid(1), title: 'Page 1' } });
    expect(call('library.spaces')).toEqual({ spaces: [] });
    expect(call('library.list', { filter: { query: 'text of 2' } })).toMatchObject({ rows: [{ id: uuid(2), snippet: 'text of 2' }] });
    // the reconciliation and the two texts committed three times within the tick, and nothing was told before it ended
    const committed = index.library.revision;
    expect(committed).toBe(3);
    expect(emitted).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(emitted).toEqual([{ name: 'library.changed', payload: { revision: committed } }]);

    emitted.length = 0;
    host.tell('artifacts.changed', { artifactId: uuid(1), kind: 'html', revision: 2, change: 'deleted' });
    host.tell('artifacts.changed', { artifactId: uuid(2), kind: 'html', revision: 2, change: 'deleted' });
    await vi.advanceTimersByTimeAsync(TICK - 1);
    expect(call('library.list', {})).toMatchObject({ rows: [] });
    expect(emitted).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(emitted).toEqual([{ name: 'library.changed', payload: { revision: index.library.revision } }]);
  });
});
