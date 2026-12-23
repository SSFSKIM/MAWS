import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { watchTree } from '@shared/fs/watch-tree';
import { drain, errno, FakeWatchFs } from '../../../test/support/fake-watch-fs';
import { resolveStorePaths } from './paths';
import { classifyStoreEvent, DEBOUNCE_MS, SETTLE_MS, STORE_POLL_MS, storePrune, StoreWatcher, type StoreChange, type WatchFn } from './watcher';

const paths = resolveStorePaths({ CLAUDE_CONFIG_DIR: '/cfg' });
const SID = '0b1c2d3e-4f50-4617-8293-a4b5c6d7e8f9';

describe('store events are classified by their path under a root', () => {
  it.each([
    ['projects', `-a-b/${SID}.jsonl`, { kind: 'transcript', slug: '-a-b', sessionId: SID, path: join('/cfg/projects/-a-b', `${SID}.jsonl`) }],
    ['projects', `-a-b/${SID}/subagents/agent-a1.meta.json`, { kind: 'sidecar', slug: '-a-b', sessionId: SID, rel: 'subagents/agent-a1.meta.json' }],
    ['projects', '-a-b', { kind: 'rescan', root: 'projects' }],
    ['sessions', '4242.json', { kind: 'registry', pid: 4242, path: '/cfg/sessions/4242.json' }],
    ['jobs', 'abcd1234/state.json', { kind: 'job', jobId: 'abcd1234', path: '/cfg/jobs/abcd1234/state.json' }],
    ['tasks', `${SID}/3.json`, { kind: 'taskList', listId: SID }],
  ] as const)('%s %s', (root, rel, change) => {
    expect(classifyStoreEvent(paths, root, rel)).toEqual(change);
  });

  it.each([
    ['projects', `-a-b/${SID}.orphaned-1727500000000-abcdef12.jsonl`], // quarantined (SPEC 35.2.6)
    ['projects', `-a-b/${SID}.jsonl.tmp.123.4`],
    ['projects', `-a-b/${SID}/tool-results/b95u0622n.txt`], // spills are read on demand
    ['projects', '-a-b/memory/MEMORY.md'],
    ['sessions', '4242.json.tmp.99.1'],
    ['jobs', 'abcd1234/timeline.jsonl'],
    ['tasks', `${SID}/.lock`],
  ] as const)('ignores %s %s', (root, rel) => {
    expect(classifyStoreEvent(paths, root, rel)).toBeNull();
  });
});

// A stand-in for fs.watch: records every open and lets the test fire events and errors into it.
function fakeWatch(missing = new Set<string>()) {
  const opened: { path: string; listener: (event: string, filename: string | null) => void; handle: EventEmitter & { close: ReturnType<typeof vi.fn> } }[] = [];
  const watch: WatchFn = (path, _options, listener) => {
    if (missing.has(path)) throw Object.assign(new Error(`ENOENT: ${path}`), { code: 'ENOENT' });
    const handle = Object.assign(new EventEmitter(), { close: vi.fn() });
    opened.push({ path, listener, handle });
    return handle;
  };
  const latest = (path: string) => [...opened].reverse().find((o) => o.path === path)!;
  return { watch, missing, latest, fire: (path: string, filename: string | null, event = 'change') => latest(path).listener(event, filename) };
}

describe('StoreWatcher', () => {
  let changes: StoreChange[];
  beforeEach(() => {
    vi.useFakeTimers();
    changes = [];
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('coalesces events per key with a 50 ms trailing debounce', () => {
    const fake = fakeWatch();
    const watcher = new StoreWatcher(paths, (c) => changes.push(c), { watch: fake.watch });
    watcher.start();
    fake.fire('/cfg/projects', `-a-b/${SID}.jsonl`);
    vi.advanceTimersByTime(30);
    fake.fire('/cfg/projects', `-a-b/${SID}.jsonl`);
    fake.fire('/cfg/sessions', '4242.json', 'rename');
    vi.advanceTimersByTime(49);
    expect(changes).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(changes).toEqual([
      { kind: 'transcript', slug: '-a-b', sessionId: SID, path: join('/cfg/projects/-a-b', `${SID}.jsonl`) },
      { kind: 'registry', pid: 4242, path: '/cfg/sessions/4242.json' },
    ]);
    watcher.stop();
  });

  it('on a watcher error asks for a rescan and re-opens the watch after 1 s', () => {
    const fake = fakeWatch();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const watcher = new StoreWatcher(paths, (c) => changes.push(c), { watch: fake.watch });
    watcher.start();
    const first = fake.latest('/cfg/sessions');
    first.handle.emit('error', new Error('stream dropped'));
    expect(first.handle.close).toHaveBeenCalled();
    expect(watcher.status().sessions).toBe('reopening');
    vi.advanceTimersByTime(50);
    expect(changes).toEqual([{ kind: 'rescan', root: 'sessions' }]);
    vi.advanceTimersByTime(950);
    expect(fake.latest('/cfg/sessions')).not.toBe(first);
    expect(watcher.status().sessions).toBe('open');
    expect(errors).toHaveBeenCalled();
    watcher.stop();
  });

  it('retries a missing root every 5 s and rescans it once it exists', () => {
    const fake = fakeWatch(new Set(['/cfg/jobs']));
    const watcher = new StoreWatcher(paths, (c) => changes.push(c), { watch: fake.watch });
    watcher.start();
    expect(watcher.status().jobs).toBe('missing');
    vi.advanceTimersByTime(5_000);
    expect(watcher.status().jobs).toBe('missing');
    changes.splice(0); // the other roots' settle rescans
    fake.missing.delete('/cfg/jobs');
    vi.advanceTimersByTime(5_000);
    expect(watcher.status().jobs).toBe('open');
    vi.advanceTimersByTime(SETTLE_MS + DEBOUNCE_MS);
    expect(changes).toEqual([{ kind: 'rescan', root: 'jobs' }]);
    watcher.stop();
  });

  // FSEvents starts its stream asynchronously after fs.watch returns, and a write in the first milliseconds is not
  // reported (measured: 7 of 30 writes made 0 to 1 ms after the call were missed). One rescan per root once the stream
  // has settled covers whatever changed in between, at start and after every re-open.
  it('rescans each root once, 250 ms after its watch opens, so nothing written while the stream was starting is lost', () => {
    const fake = fakeWatch();
    const watcher = new StoreWatcher(paths, (c) => changes.push(c), { watch: fake.watch });
    watcher.start();
    vi.advanceTimersByTime(SETTLE_MS + DEBOUNCE_MS - 1);
    expect(changes).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(changes).toEqual(['projects', 'sessions', 'jobs', 'tasks'].map((root) => ({ kind: 'rescan', root })));
    vi.advanceTimersByTime(10_000);
    expect(changes).toHaveLength(4);
    watcher.stop();
  });
});

// P5 O3-E M1: on Linux the store's recursive roots are watched through the watch tree (src/shared/fs/watch-tree.ts),
// which prunes the subtrees the classifier never reads, and a root that runs out of inotify's budget is rescanned on a
// timer rather than left dark.
describe("the store's prune", () => {
  it("drops a project's directory that is no session's and a session's tool-results/, nothing else", () => {
    const prune = storePrune('projects')!;
    for (const dir of ['-a-b/memory', '-a-b/notes', `-a-b/${SID}.jsonl`, `-a-b/${SID}/tool-results`]) expect(prune(dir), dir).toBe(true);
    for (const dir of ['-a-b', '.hidden', `-a-b/${SID}`, `-a-b/${SID}/memory`, `-a-b/${SID}/subagents`, `-a-b/${SID}/workflows`, `-a-b/${SID}/tasks`, `-a-b/${SID}/subagents/tool-results`]) expect(prune(dir), dir).toBe(false);
    for (const root of ['sessions', 'jobs', 'tasks'] as const) expect(storePrune(root)).toBeUndefined();
  });
});

describe('the store watcher over the watch tree', () => {
  let changes: StoreChange[];
  let fs: FakeWatchFs;
  const treeOver = (): WatchFn => (path, options, listener) => (options.recursive ? watchTree(path, { prune: options.prune, fs: fs.options }, listener) : fs.fs.watch(path, {}, listener));
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    changes = [];
    fs = new FakeWatchFs('/cfg');
    for (const root of ['projects', 'sessions', 'jobs', 'tasks']) fs.mkdir(root);
  });
  afterEach(() => vi.useRealTimers());

  async function started(): Promise<StoreWatcher> {
    const watcher = new StoreWatcher(paths, (c) => changes.push(c), { watch: treeOver() });
    watcher.start();
    await drain();
    await vi.advanceTimersByTimeAsync(SETTLE_MS + DEBOUNCE_MS);
    changes.length = 0;
    return watcher;
  }

  it("never watches a project's pruned directories", async () => {
    fs.write(`projects/-a-b/${SID}.jsonl`);
    fs.write('projects/-a-b/memory/MEMORY.md');
    fs.write(`projects/-a-b/${SID}/tool-results/x.txt`);
    fs.write(`projects/-a-b/${SID}/memory/MEMORY.md`);
    const watcher = await started();
    expect(fs.watched().filter((dir) => dir.startsWith('projects')).sort()).toEqual(['projects', 'projects/-a-b', `projects/-a-b/${SID}`, `projects/-a-b/${SID}/memory`]);
    watcher.stop();
  });

  // `projects/` is a tree; `sessions/` is flat, on fs.watch itself, whose open throws.
  it.each(['projects', 'sessions'] as const)('on exhaustion at the open of %s/ logs once, stays failed and rescans the root every STORE_POLL_MS until stopped', async (root) => {
    fs.failWatch = (path) => (path === `/cfg/${root}` ? errno('ENOSPC', path) : null);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const watcher = new StoreWatcher(paths, (c) => changes.push(c), { watch: treeOver() });
    watcher.start();
    await drain();
    await vi.advanceTimersByTimeAsync(SETTLE_MS + DEBOUNCE_MS);
    expect(watcher.status()[root]).toBe('failed');
    expect(changes.filter((c) => c.kind === 'rescan' && c.root === root)).toHaveLength(1);
    changes.length = 0;
    await vi.advanceTimersByTimeAsync(STORE_POLL_MS * 3);
    expect(changes).toEqual([{ kind: 'rescan', root }, { kind: 'rescan', root }, { kind: 'rescan', root }]);
    expect(errors).toHaveBeenCalledTimes(1);
    expect(String(errors.mock.calls[0].join(' '))).toContain('ENOSPC');
    expect(watcher.status()[root]).toBe('failed');
    watcher.stop();
    await vi.advanceTimersByTimeAsync(STORE_POLL_MS * 3);
    expect(changes).toHaveLength(3);
  });
});
