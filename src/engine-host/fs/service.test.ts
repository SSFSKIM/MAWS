import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { chmod, cp, mkdir, realpath, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import type { AgentId, AppSessionId, SessionId } from '@shared/graph/ids';
import type { EventName, EventPayload } from '@shared/ipc/schema';
import type { JobState } from '@shared/wire/store';
import { validateEventPayload } from '@shared/ipc/validate';
import { FIXTURE_DIR } from '../../../test/support/fixtures';
import { StoreFixture } from '../../../test/support/store-fixture';
import { Discovery, type ListedTranscript } from './discovery';
import { AGENT_SETTLE_MS, FsService, READ_LISTS_CAP, START_SCAN_FALLBACK_MS, type InterestSource } from './service';
import { SubagentReader } from './subagents';
import { WorkflowReader } from './workflows';
import { DEBOUNCE_MS, SETTLE_MS, type WatchFn } from './watcher';
import { TRANSCRIPT_MISSING } from '@shared/ipc/schema/fs'; // board 940

const S1 = '11111111-1111-4111-8111-111111111111' as SessionId;
const S2 = '22222222-2222-4222-8222-222222222222' as SessionId;
const S3 = '33333333-3333-4333-8333-333333333333' as SessionId;
const A1 = 'app-1' as AppSessionId;
const NO_SUCH_PID = 2 ** 22 - 1;

// A watch that never reports anything: whatever the service knows, it read for itself.
const deafWatch: WatchFn = () => Object.assign(new EventEmitter(), { close: vi.fn() });

type Emitted = { [N in EventName]: { name: N; payload: EventPayload<N> } }[EventName];

const user = (uuid: string, parentUuid: string | null, cwd: string, content: string) =>
  JSON.stringify({ type: 'user', uuid, parentUuid, cwd, timestamp: '2026-09-28T10:00:00.000Z', message: { role: 'user', content } });
const titleLine = (sessionId: string, customTitle: string) => JSON.stringify({ type: 'custom-title', customTitle, sessionId });

describe('filesystem state service: discovery, sidecars and holders', () => {
  let fixture: StoreFixture;
  let emitted: Emitted[];
  let service: FsService | null;

  beforeEach(async () => {
    fixture = await StoreFixture.create();
    emitted = [];
    service = null;
  });
  afterEach(async () => {
    service?.stop();
    await fixture.dispose();
  });

  // Every payload is checked against its X2 schema, as the host runtime would before posting it.
  const start = async (watch?: WatchFn, startScanFallbackMs?: number, reconcileMs?: number, agentRetryMs?: number) => {
    service = new FsService({
      paths: fixture.paths,
      emit: (name, payload) => {
        const checked = validateEventPayload(name, payload);
        if (!checked.ok) throw new Error(`invalid ${name}: ${JSON.stringify(checked.issues)}`);
        emitted.push({ name, payload } as Emitted);
        return true;
      },
      watch,
      startScanFallbackMs,
      reconcileMs,
      agentRetryMs,
    });
    await service.start();
    return service;
  };
  const events = <N extends EventName>(name: N) => emitted.filter((e) => e.name === name).map((e) => e.payload as EventPayload<N>);
  const clear = () => emitted.splice(0);
  // The timed pins measure steady-state latency: FSEvents starts its stream asynchronously and a write in its first
  // milliseconds is only caught by the settle rescan (watcher.ts), so their clocks start once that has run.
  const settled = () => new Promise((resolve) => setTimeout(resolve, SETTLE_MS + DEBOUNCE_MS + 50));

  // P5 Decision Log 273: a change the watcher hears starts the host's work (its reads and scans), so it is activity to the
  // idle collection's quiet entry
  it('tells activity at each change its watcher hears', async () => {
    const listeners = new Map<string, (event: string, filename: string | null) => void>();
    const watch: WatchFn = (path, _options, listener) => {
      listeners.set(path, listener);
      return Object.assign(new EventEmitter(), { close: vi.fn() });
    };
    let activity = 0;
    service = new FsService({ paths: fixture.paths, emit: () => true, watch, activity: () => void (activity += 1) });
    await service.start();
    const before = activity;
    listeners.get(fixture.paths.projects)!('rename', null);
    await expect.poll(() => activity, { timeout: 2_000 }).toBeGreaterThan(before);
  });

  it.each(['rescan', 'timer'] as const)('reconciles missed agent and workflow sidecars on %s, including removed workflows', async (trigger) => {
    await fixture.addTranscript('/work/a', S1, [user('u1', null, '/work/a', 'first')]);
    const listeners = new Map<string, (event: string, filename: string | null) => void>();
    const watch: WatchFn = (path, _options, listener) => {
      listeners.set(path, listener);
      return Object.assign(new EventEmitter(), { close: vi.fn() });
    };
    const fs = await start(watch, undefined, trigger === 'timer' ? 100 : 30_000);
    await fs.bind([{ sessionId: S1, appSessionId: A1 }]);
    await fs.eventsSnapshot(A1, null);
    await fs.workflows(A1); // empty view that needs invalidation
    await settled();
    clear();
    await fixture.addSidecar(S1, 'subagents/agent-child.jsonl', user('child', null, '/work/a', 'child'));
    await fixture.addSidecar(S1, 'subagents/agent-child.meta.json', { agentType: 'general-purpose', description: 'missed', toolUseId: 'tool-1', spawnDepth: 1 });
    const workflow = await fixture.addSidecar(S1, 'workflows/wf-missed.json', { runId: 'wf-missed', status: 'running', workflowProgress: [] });
    const fire = () => { if (trigger === 'rescan') listeners.get(fixture.paths.projects)!('rename', null); };
    fire();
    await expect.poll(() => events('fs.subagentsChanged').at(-1)?.agents[0]?.meta?.description, { timeout: 2_000 }).toBe('missed');
    await expect.poll(() => events('fs.workflowChanged').some((e) => e.runId === 'wf-missed'), { timeout: 2_000 }).toBe(true);
    await expect.poll(() => events('session.eventBatch').flatMap((b) => b.events).filter((e) => e.kind === 'workflow.progress').length, { timeout: 2_000 }).toBe(1);
    clear();
    await rm(workflow);
    fire();
    await expect.poll(() => events('fs.workflowChanged').some((e) => e.runId === 'wf-missed'), { timeout: 2_000 }).toBe(true);
    expect((await fs.workflows(A1)).runs).toEqual([]);
  });

  // #1132: the reconcile (each timer tick, and the rescan each nameless or dropped watch event starts) told every run of
  // every session it had read, changed or not: about two notices a second through every layer on a real day. Its watch
  // reports nothing itself, so each write in these is a missed event that only a pass can find.
  describe('the sidecar reconcile tells a workflow run only when it changed (#1132)', () => {
    const [A2, A3] = ['app-2', 'app-3'] as AppSessionId[];
    const snapshot = (runId: string, status: string, progress: unknown[] = []) => ({ runId, status, workflowProgress: progress });
    const row = (type: string) => `${JSON.stringify({ type, agentId: 'a1' })}\n`;
    const folder = (sessionId: SessionId) => fixture.transcriptPath(sessionId).slice(0, -'.jsonl'.length);
    let listeners: Map<string, (event: string, filename: string | null) => void>;
    const reconcilable = FsService.prototype as unknown as { reconcileSidecars(): Promise<void> };
    let reconciles: MockInstance<() => Promise<void>>;
    beforeEach(() => {
      listeners = new Map();
      reconciles = vi.spyOn(reconcilable, 'reconcileSidecars');
    });
    afterEach(() => {
      service?.stop();
      vi.restoreAllMocks();
    });
    const watch: WatchFn = (path, _options, listener) => {
      listeners.set(path, listener);
      return Object.assign(new EventEmitter(), { close: vi.fn() });
    };
    const passes = () => new Set(reconciles.mock.results.map((result) => result.value));
    // One whole pass begun after this call: the rescan a nameless event starts, or (`timer`) the timer's next tick.
    const pass = async (trigger: 'rescan' | 'timer' = 'rescan') => {
      const before = passes().size;
      if (trigger === 'rescan') listeners.get(fixture.paths.projects)!('rename', null);
      await expect.poll(() => passes().size, { timeout: 2_000 }).toBeGreaterThan(before);
      await Promise.all(passes());
    };
    const told = () => events('fs.workflowChanged').map(({ appSessionId, runId }) => `${appSessionId} ${runId}`).sort();
    const progress = (appSessionId: AppSessionId) =>
      events('session.eventBatch').flatMap((b) => (b.appSessionId === appSessionId ? b.events.flatMap((e) => (e.kind === 'workflow.progress' ? [JSON.stringify(e.progress)] : [])) : []));

    it.each(['rescan', 'timer'] as const)('a %s pass tells only the runs that changed, appeared or went since they were read', async (trigger) => {
      for (const sessionId of [S1, S2, S3]) {
        await fixture.addTranscript('/work/a', sessionId, [user('u1', null, '/work/a', 'first')]);
        await fixture.addSidecar(sessionId, 'workflows/wf-done.json', snapshot('wf-done', 'completed'));
        await fixture.addSidecar(sessionId, 'subagents/workflows/wf-done/journal.jsonl', row('started'));
        await fixture.addSidecar(sessionId, 'workflows/wf-live.json', snapshot('wf-live', 'running'));
      }
      const fs = await start(watch, undefined, trigger === 'timer' ? 50 : 30_000);
      await fs.bind([S1, S2, S3].map((sessionId, i) => ({ sessionId, appSessionId: [A1, A2, A3][i] })));
      expect((await fs.workflows(A1)).runs.map((run) => run.runId)).toEqual(['wf-done', 'wf-live']); // read, not followed
      await fs.eventsSnapshot(A2, null); // followed: the follow reads its runs
      await fs.subagents(A3); // its agents read, its runs never
      await settled();
      await pass(trigger);
      clear();

      for (let n = 0; n < 3; n += 1) await pass(trigger);
      expect(told()).toEqual([]); // before #1132, six a pass: every run of A1, A2 and A3

      // a snapshot rewritten, a run added, a journal appended to and a run removed
      await fixture.addSidecar(S1, 'workflows/wf-live.json', snapshot('wf-live', 'running', [{ type: 'agent', index: 0 }]));
      await fixture.addSidecar(S1, 'workflows/wf-new.json', snapshot('wf-new', 'running'));
      await fixture.addSidecar(S2, 'subagents/workflows/wf-done/journal.jsonl', row('started') + row('result'));
      await rm(join(folder(S2), 'workflows', 'wf-live.json'));
      await fixture.addSidecar(S3, 'workflows/wf-new.json', snapshot('wf-new', 'running')); // a session no one read the runs of
      await pass(trigger);
      expect(told()).toEqual([`${A1} wf-live`, `${A1} wf-new`, `${A2} wf-done`, `${A2} wf-live`]);
      clear();
      await pass(trigger);
      expect(told()).toEqual([]); // each told once
      expect((await fs.workflows(A1)).runs.map((run) => run.runId)).toEqual(['wf-done', 'wf-live', 'wf-new']);
    });

    it('a run a read returned between two passes and removed before the second is told gone, though neither pass saw it', async () => {
      await fixture.addTranscript('/work/a', S1, [user('u1', null, '/work/a', 'first')]);
      await fixture.addSidecar(S1, 'workflows/wf-kept.json', snapshot('wf-kept', 'completed'));
      const fs = await start(watch);
      await fs.bind([{ sessionId: S1, appSessionId: A1 }]);
      await fs.workflows(A1);
      await settled();
      await pass();
      clear();
      const brief = await fixture.addSidecar(S1, 'workflows/wf-brief.json', snapshot('wf-brief', 'running'));
      expect((await fs.workflows(A1)).runs.map((run) => run.runId)).toEqual(['wf-brief', 'wf-kept']); // a reader shows it now
      await rm(brief);
      await pass();
      expect(told()).toEqual([`${A1} wf-brief`]);
      clear();
      await pass();
      expect(told()).toEqual([]);
    });

    it('a run a follow delivered between two passes, on a named event, and removed unheard before the second is told gone', async () => {
      await fixture.addTranscript('/work/a', S1, [user('u1', null, '/work/a', 'first')]);
      await fixture.addSidecar(S1, 'workflows/wf-kept.json', snapshot('wf-kept', 'completed', ['k']));
      const fs = await start(watch);
      await fs.bind([{ sessionId: S1, appSessionId: A1 }]);
      await fs.eventsSnapshot(A1, null); // followed; no client reads its runs
      await expect.poll(() => progress(A1), { timeout: 2_000 }).toEqual(['["k"]']);
      await settled();
      await pass();
      clear();
      const brief = await fixture.addSidecar(S1, 'workflows/wf-brief.json', snapshot('wf-brief', 'running', ['b']));
      listeners.get(fixture.paths.projects)!('rename', relative(fixture.paths.projects, brief)); // heard: the follow delivers it
      await expect.poll(() => progress(A1), { timeout: 2_000 }).toEqual(['["b"]']);
      await rm(brief); // unheard
      clear();
      await pass();
      expect(told()).toEqual([`${A1} wf-brief`]);
      clear();
      await pass();
      expect(told()).toEqual([]);
    });

    it('a follow whose read of a moved run failed reads it again on the next pass, though nothing moved since', async () => {
      await fixture.addTranscript('/work/a', S1, [user('u1', null, '/work/a', 'first')]);
      await fixture.addSidecar(S1, 'workflows/wf-live.json', snapshot('wf-live', 'running', ['p1']));
      const fs = await start(watch);
      await fs.bind([{ sessionId: S1, appSessionId: A1 }]);
      await fs.eventsSnapshot(A1, null);
      await expect.poll(() => progress(A1), { timeout: 2_000 }).toEqual(['["p1"]']);
      await settled();
      await pass();
      await fixture.addSidecar(S1, 'workflows/wf-live.json', snapshot('wf-live', 'running', ['p2']));
      vi.spyOn(WorkflowReader.prototype, 'read').mockRejectedValueOnce(Object.assign(new Error('EIO: i/o error'), { code: 'EIO' }));
      vi.spyOn(console, 'error').mockImplementation(() => {});
      await pass();
      expect(told()).toContain(`${A1} wf-live`);
      expect(progress(A1)).toEqual(['["p1"]']); // the follow's read failed
      await pass();
      await expect.poll(() => progress(A1), { timeout: 2_000 }).toEqual(['["p1"]', '["p2"]']);
    });

    it('a follow that could not read before its transcript was listed reads its chain\'s runs once it is, though a read took the baseline first', async () => {
      await fixture.addTranscript('/work/a', S1, [user('u1', null, '/work/a', 'first')]);
      await fixture.addSidecar(S1, 'workflows/wf-old.json', snapshot('wf-old', 'running', ['inherited']));
      const fs = await start(watch);
      await fs.bind([{ sessionId: S2, appSessionId: A1, earlier: [S1] }]); // S2's transcript not written yet
      expect((await fs.workflows(A1)).runs.map((run) => run.runId)).toEqual(['wf-old']);
      void fs.eventsSnapshot(A1, null).catch(() => {});
      await expect.poll(() => fs.state().followed.some((f) => f.appSessionId === A1 && f.agentId === null), { timeout: 2_000 }).toBe(true);
      await settled();
      expect(progress(A1)).toEqual([]);
      await fixture.addTranscript('/work/a', S2, [user('u2', null, '/work/a', 'next')]);
      await pass(); // its rescan lists S2's transcript
      await pass();
      await expect.poll(() => progress(A1), { timeout: 2_000 }).toEqual(['["inherited"]']);
      expect(told()).toEqual([]);
    });

    it('a run whose snapshot cannot be stat\'ed is still read and compared by its journal, and does not churn', async () => {
      await fixture.addTranscript('/work/a', S1, [user('u1', null, '/work/a', 'first')]);
      const journal = await fixture.addSidecar(S1, 'subagents/workflows/wf-loop/journal.jsonl', row('started'));
      const loop = join(folder(S1), 'workflows', 'wf-loop.json');
      await mkdir(join(folder(S1), 'workflows'), { recursive: true });
      await symlink(loop, loop); // ELOOP on every stat and read
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const fs = await start(watch);
      await fs.bind([{ sessionId: S1, appSessionId: A1 }]);
      expect((await fs.workflows(A1)).runs).toEqual([{ runId: 'wf-loop', snapshot: null, journal: [{ type: 'started', agentId: 'a1' }] }]);
      await settled();
      await pass();
      clear();
      await pass();
      expect(told()).toEqual([]);
      await writeFile(journal, row('started') + row('result'));
      await pass();
      expect(told()).toEqual([`${A1} wf-loop`]);
    });
  });

  it.each(['rescan', 'timer'] as const)('keeps bound but unopened history lazy during %s sidecar reconciliation', async (trigger) => {
    const bindings = [S1, S2, S3].map((sessionId, i) => ({ sessionId, appSessionId: `app-${i + 1}` as AppSessionId }));
    for (const { sessionId } of bindings) await fixture.addTranscript('/work/a', sessionId, [user('u1', null, '/work/a', 'first')]);
    const listeners = new Map<string, (event: string, filename: string | null) => void>();
    const watch: WatchFn = (path, _options, listener) => {
      listeners.set(path, listener);
      return Object.assign(new EventEmitter(), { close: vi.fn() });
    };
    // Pass through to the real readers: these calls enumerate/parse sidecars and populate their caches.
    const agents = vi.spyOn(SubagentReader.prototype, 'list');
    const workflows = vi.spyOn(WorkflowReader.prototype, 'list');
    const runs = vi.spyOn(WorkflowReader.prototype, 'read');
    const stamps = vi.spyOn(WorkflowReader.prototype, 'stamps'); // #1132: the reconcile's stat of the runs
    try {
      const fs = await start(watch, undefined, trigger === 'timer' ? 100 : 30_000);
      await fs.bind(bindings);
      await fs.workflows(A1); // requested but not followed, initially empty
      await fs.eventsSnapshot(bindings[1].appSessionId, null); // followed without an explicit sidecar request
      await settled(); // includes the startup settle rescan with the whole index bound
      const historyDir = fixture.transcriptPath(S3).slice(0, -'.jsonl'.length);
      expect(agents.mock.calls.flat()).not.toContain(historyDir);
      expect(workflows.mock.calls.flat()).not.toContain(historyDir);
      expect(stamps.mock.calls.flat()).not.toContain(historyDir);

      clear();
      agents.mockClear();
      workflows.mockClear();
      runs.mockClear();
      stamps.mockClear();
      for (const { sessionId } of bindings) {
        await fixture.addSidecar(sessionId, 'subagents/agent-child.jsonl', user('child', null, '/work/a', 'child'));
        await fixture.addSidecar(sessionId, 'workflows/wf-missed.json', { runId: 'wf-missed', status: 'running', workflowProgress: [] });
        await fixture.addSidecar(sessionId, 'subagents/workflows/wf-missed/journal.jsonl', '');
      }
      if (trigger === 'rescan') listeners.get(fixture.paths.projects)!('rename', null);
      for (const { appSessionId } of bindings.slice(0, 2)) {
        await expect.poll(() => events('fs.subagentsChanged').some((e) => e.appSessionId === appSessionId && e.agents.length === 1)).toBe(true);
        await expect.poll(() => events('fs.workflowChanged').some((e) => e.appSessionId === appSessionId && e.runId === 'wf-missed')).toBe(true);
      }
      await expect.poll(() => events('session.eventBatch').some((b) => b.appSessionId === bindings[1].appSessionId && b.events.some((e) => e.kind === 'workflow.progress'))).toBe(true);
      await settled(); // let the complete rescan/timer pass finish, including any historical work
      expect(agents.mock.calls.flat()).not.toContain(historyDir);
      expect(workflows.mock.calls.flat()).not.toContain(historyDir);
      expect(runs.mock.calls.map(([dir]) => dir)).not.toContain(historyDir);
      expect(stamps.mock.calls.flat()).not.toContain(historyDir);
    } finally {
      service?.stop();
      agents.mockRestore();
      workflows.mockRestore();
      runs.mockRestore();
      stamps.mockRestore();
    }
  });

  describe('the agent listing under change: one pass at a time, the changed files read alone, only while read', () => {
    const A2 = 'app-2' as AppSessionId;
    const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    const meta = (description: string) => ({ agentType: 'general-purpose', description, toolUseId: `toolu_${description}`, spawnDepth: 1 });
    let walks: string[]; // the session directory of each walk, as it began
    let updates: number;
    let held: Promise<void> | null; // while set, a walk that begins reads the tree then, and answers once it settles
    let fire: (sessionId: SessionId, rel: string) => void;
    let projectsChanged: (path: string) => void;
    let restore: () => void;
    const list = SubagentReader.prototype.list;

    beforeEach(() => {
      walks = [];
      updates = 0;
      held = null;
      const listSpy = vi.spyOn(SubagentReader.prototype, 'list').mockImplementation(async function (this: SubagentReader, dir: string) {
        walks.push(dir);
        const gate = held;
        const agents = await list.call(this, dir);
        await gate;
        return agents;
      });
      const update = SubagentReader.prototype.update;
      const updateSpy = vi.spyOn(SubagentReader.prototype, 'update').mockImplementation(function (this: SubagentReader, ...args: Parameters<SubagentReader['update']>) {
        updates += 1;
        return update.apply(this, args);
      });
      restore = () => {
        listSpy.mockRestore();
        updateSpy.mockRestore();
      };
    });
    afterEach(() => restore());

    // A service whose projects watch reports what `fire` names (a path under a session's directory), as FSEvents would.
    const startReporting = async (reconcileMs?: number, agentRetryMs?: number) => {
      let projects: ((event: string, filename: string | null) => void) | null = null;
      const watch: WatchFn = (path, _options, listener) => {
        if (path === fixture.paths.projects) projects = listener;
        return Object.assign(new EventEmitter(), { close: vi.fn() });
      };
      const fs = await start(watch, undefined, reconcileMs, agentRetryMs);
      fire = (sessionId, rel) => projects!('change', relative(fixture.paths.projects, join(sessionDirOf(sessionId), rel)));
      projectsChanged = (path) => projects!('change', relative(fixture.paths.projects, path));
      return fs;
    };
    const sessionDirOf = (sessionId: SessionId) => fixture.transcriptPath(sessionId).slice(0, -'.jsonl'.length);
    const addAgent = async (sessionId: SessionId, id: string, report = true) => {
      for (const [rel, content] of [[`subagents/agent-${id}.jsonl`, user(`u-${id}`, null, '/work/a', `do ${id}`)], [`subagents/agent-${id}.meta.json`, meta(id)]] as const) {
        await fixture.addSidecar(sessionId, rel, content);
        if (report) fire(sessionId, rel);
      }
    };
    const lastAgents = (appSessionId: AppSessionId) => events('fs.subagentsChanged').filter((e) => e.appSessionId === appSessionId).at(-1)?.agents;
    const walked = (sessionId: SessionId) => list.call(new SubagentReader(), sessionDirOf(sessionId)); // the test's own walk, uncounted
    const hold = () => {
      let release!: () => void;
      held = new Promise((resolve) => (release = resolve));
      return () => {
        held = null;
        release();
      };
    };
    const interestIn = (fs: FsService) => {
      const set = new Set<AppSessionId>();
      let changed = () => {};
      const source: InterestSource = { set: () => set, onChange: (listener) => ((changed = listener), () => {}) };
      fs.watchInterest(source);
      return {
        add: (id: AppSessionId) => (set.add(id), changed()),
        remove: (id: AppSessionId) => (set.delete(id), changed()),
      };
    };

    it('a burst of agent changes during a walk costs that walk alone; what changed meanwhile is read from those files', async () => {
      await fixture.addTranscript('/work/a', S1, [user('u1', null, '/work/a', 'first')]);
      const fs = await startReporting();
      await fs.bind([{ sessionId: S1, appSessionId: A1 }]);
      await settled();
      clear();
      const release = hold();
      await addAgent(S1, 'a00'); // no listing yet: its pass is a walk, held here
      await expect.poll(() => walks.length).toBe(1);
      for (let i = 1; i < 40; i += 1) await addAgent(S1, `a${String(i).padStart(2, '0')}`);
      await sleep(AGENT_SETTLE_MS * 3); // every change delivered and its pass due while the walk is held
      expect(walks).toHaveLength(1);
      release();
      await expect.poll(() => lastAgents(A1)?.length, { timeout: 2_000 }).toBe(40);
      await sleep(AGENT_SETTLE_MS * 3);
      expect(walks).toHaveLength(1); // 80 changes, one walk
      expect(updates).toBeGreaterThanOrEqual(1);
      expect(updates).toBeLessThanOrEqual(2);
      expect(lastAgents(A1)).toEqual(await walked(S1));
    });

    it('callers that ask during a walk share the one walk after it, which reads the changes made meanwhile', async () => {
      await fixture.addTranscript('/work/a', S1, [user('u1', null, '/work/a', 'first')]);
      const fs = await startReporting();
      await fs.bind([{ sessionId: S1, appSessionId: A1 }]);
      await settled();
      const release = hold();
      const first = fs.subagents(A1);
      await expect.poll(() => walks.length).toBe(1);
      for (let i = 0; i < 10; i += 1) await addAgent(S1, `a${i}`);
      const later = [fs.subagents(A1), fs.subagents(A1), fs.subagents(A1)];
      await sleep(AGENT_SETTLE_MS * 3);
      release();
      expect((await first).agents).toEqual([]);
      const answers = await Promise.all(later);
      expect(answers[0].agents).toHaveLength(10);
      for (const answer of answers) expect(answer).toEqual(answers[0]);
      await sleep(AGENT_SETTLE_MS * 3);
      expect(walks).toHaveLength(2);
      expect(updates).toBe(0); // the second walk began after every change
    });

    it('a change read alone emits what a walk would: a new agent, its meta, a meta patched, an agent deleted, an append', async () => {
      await fixture.addTranscript('/work/a', S1, [user('u1', null, '/work/a', 'first')]);
      const fs = await startReporting();
      await fs.bind([{ sessionId: S1, appSessionId: A1 }]);
      await addAgent(S1, 'a1', false);
      await fs.subagents(A1);
      await settled(); // its rescan walks the session again (the sidecar reconcile)
      clear();
      walks = [];
      const step = async (change: () => Promise<unknown>, rels: string[], emits: boolean) => {
        const before = events('fs.subagentsChanged').length;
        await change();
        for (const rel of rels) fire(S1, rel);
        if (emits) await expect.poll(() => events('fs.subagentsChanged').length, { timeout: 2_000 }).toBe(before + 1);
        else await sleep(DEBOUNCE_MS + AGENT_SETTLE_MS * 3);
        expect(events('fs.subagentsChanged')).toHaveLength(before + (emits ? 1 : 0));
        if (emits) expect(lastAgents(A1)).toEqual(await walked(S1));
      };
      await step(() => fixture.addSidecar(S1, 'subagents/agent-a2.jsonl', user('u-a2', null, '/work/a', 'do a2')), ['subagents/agent-a2.jsonl'], true);
      await step(() => fixture.addSidecar(S1, 'subagents/agent-a2.meta.json', meta('a2')), ['subagents/agent-a2.meta.json'], true);
      await step(() => fixture.addSidecar(S1, 'subagents/agent-a1.meta.json', { ...meta('a1'), stoppedByUser: true }), ['subagents/agent-a1.meta.json'], true);
      await step(() => rm(join(sessionDirOf(S1), 'subagents/agent-a1.jsonl')), ['subagents/agent-a1.jsonl'], true);
      await step(() => fixture.appendLines(join(sessionDirOf(S1), 'subagents/agent-a2.jsonl'), [user('u-more', null, '/work/a', 'more')]), ['subagents/agent-a2.jsonl'], false); // size and time alone
      expect(walks).toEqual([]);
      expect(updates).toBe(5);
    });

    it('a session no client holds open, and nothing follows, is not listed on change; its changes are read once one does', async () => {
      for (const sessionId of [S1, S2]) await fixture.addTranscript('/work/a', sessionId, [user('u1', null, '/work/a', 'first')]);
      const fs = await startReporting();
      const interest = interestIn(fs);
      await fs.bind([{ sessionId: S1, appSessionId: A1 }, { sessionId: S2, appSessionId: A2 }]);
      await addAgent(S1, 'a1', false);
      await fs.subagents(A1); // a client read it once, then let it go
      await settled();
      clear();
      walks = [];
      for (const sessionId of [S1, S2]) for (const id of ['b1', 'b2']) await addAgent(sessionId, id);
      await fixture.addSidecar(S1, 'subagents/agent-a1.meta.json', { ...meta('a1'), stoppedByUser: true });
      fire(S1, 'subagents/agent-a1.meta.json');
      await sleep(DEBOUNCE_MS + AGENT_SETTLE_MS * 3);
      expect(walks).toEqual([]);
      expect(updates).toBe(0);
      expect(events('fs.subagentsChanged')).toEqual([]);

      interest.add(A1); // the changes gathered meanwhile are read, from those files alone
      interest.add(A2); // never listed: nothing to bring up to date, and nothing to tell until a client asks
      await expect.poll(() => lastAgents(A1)?.map((a) => a.agentId), { timeout: 2_000 }).toEqual(['a1', 'b1', 'b2']);
      expect(lastAgents(A1)?.[0].meta).toMatchObject({ stoppedByUser: true });
      await sleep(AGENT_SETTLE_MS * 3);
      expect(walks).toEqual([]);
      expect(updates).toBe(1);
      expect(lastAgents(A2)).toBeUndefined();

      interest.remove(A1);
      await addAgent(S1, 'c1');
      await sleep(DEBOUNCE_MS + AGENT_SETTLE_MS * 3);
      expect(walks).toEqual([]);
      expect(updates).toBe(1);
    });

    it('the reconcile tick walks the sessions some client holds open, and no other', async () => {
      for (const sessionId of [S1, S2]) await fixture.addTranscript('/work/a', sessionId, [user('u1', null, '/work/a', 'first')]);
      const fs = await startReporting(100);
      const interest = interestIn(fs);
      await fs.bind([{ sessionId: S1, appSessionId: A1 }, { sessionId: S2, appSessionId: A2 }]);
      interest.add(A1);
      await Promise.all([fs.subagents(A1), fs.subagents(A2)]); // both read once
      await settled();
      walks = [];
      await sleep(500);
      expect(walks.length).toBeGreaterThan(0);
      expect(new Set(walks)).toEqual(new Set([sessionDirOf(S1)]));
    });

    it('a followed session is listed on change though no client holds it open', async () => {
      await fixture.addTranscript('/work/a', S1, [user('u1', null, '/work/a', 'first')]);
      const fs = await startReporting();
      interestIn(fs);
      await fs.bind([{ sessionId: S1, appSessionId: A1 }]);
      await fs.eventsSnapshot(A1, null); // the follow lists the agents first
      await settled();
      clear();
      walks = [];
      await addAgent(S1, 'a1');
      await expect.poll(() => lastAgents(A1)?.map((a) => a.agentId), { timeout: 2_000 }).toEqual(['a1']);
      expect(walks).toEqual([]);
      expect(updates).toBeGreaterThanOrEqual(1);
    });

    // The parent's `Agent` tool use and its result, chained after the transcript's first record `u1`.
    const agentCall = (toolUseId: string) => [
      JSON.stringify({ type: 'assistant', uuid: `a-${toolUseId}`, parentUuid: 'u1', timestamp: '2026-09-28T10:00:01.000Z', message: { id: `msg-${toolUseId}`, role: 'assistant', content: [{ type: 'tool_use', id: toolUseId, name: 'Agent', input: { description: 'child', prompt: 'do it', subagent_type: 'general-purpose' } }] } }),
      JSON.stringify({ type: 'user', uuid: `r-${toolUseId}`, parentUuid: `a-${toolUseId}`, timestamp: '2026-09-28T10:00:02.000Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolUseId, content: 'done' }] } }),
    ];
    const lifecycle = (appSessionId: AppSessionId) =>
      events('session.eventBatch').filter((b) => b.appSessionId === appSessionId).flatMap((b) => b.events).flatMap((e) => (e.kind === 'subagent.started' || e.kind === 'subagent.finished' ? [`${e.kind} ${e.taskId}`] : []));

    it('a followed transcript folds an Agent tool result only once the child\'s meta reported before it is read', async () => {
      const parent = await fixture.addTranscript('/work/a', S1, [user('u1', null, '/work/a', 'first')]);
      const fs = await startReporting();
      await fs.bind([{ sessionId: S1, appSessionId: A1 }]);
      await fs.eventsSnapshot(A1, null); // followed, its agents listed
      await settled();
      await addAgent(S1, 'x0'); // a pass now, so the child's files below land within AGENT_SETTLE_MS of its end
      await addAgent(S1, 'c1'); // the engine writes the child's meta (toolu_c1) before the parent's tool result
      await fixture.appendLines(parent, agentCall('toolu_c1'));
      projectsChanged(parent);
      await expect.poll(() => lifecycle(A1), { timeout: 2_000 }).toEqual(['subagent.started c1', 'subagent.finished c1']);
    });

    it('a quiet history follow reads the agent changes its session gathered while nothing read it', async () => {
      await fixture.addTranscript('/work/a', S1, [user('u1', null, '/work/a', 'first'), ...agentCall('toolu_c1')]);
      const fs = await startReporting();
      interestIn(fs); // nobody holds the session open
      await fs.bind([{ sessionId: S1, appSessionId: A1 }]);
      await fs.subagents(A1); // listed once, before the child existed
      await settled();
      await addAgent(S1, 'c1');
      await sleep(DEBOUNCE_MS + AGENT_SETTLE_MS * 2); // gathered, not read
      expect(updates).toBe(0);
      const page = await fs.eventsSnapshot(A1, null, {}, true);
      expect(page.events.flatMap((e) => (e.kind === 'subagent.started' || e.kind === 'subagent.finished' ? [`${e.kind} ${e.taskId}`] : []))).toEqual(['subagent.started c1', 'subagent.finished c1']);
    });

    it('the reconcile tick\'s poke of a follow waits for the agent changes gathered before it too', async () => {
      const parent = await fixture.addTranscript('/work/a', S1, [user('u1', null, '/work/a', 'first')]);
      const fs = await startReporting(200);
      await fs.bind([{ sessionId: S1, appSessionId: A1 }]);
      await fs.eventsSnapshot(A1, null);
      await settled();
      walks = [];
      const release = hold();
      const asked = fs.subagents(A1); // a walk read the tree before the child, and is held
      await expect.poll(() => walks.length).toBeGreaterThan(0);
      await addAgent(S1, 'c1');
      await sleep(DEBOUNCE_MS * 2); // reported, and gathered behind the held walk, before the parent's result is written
      await fixture.appendLines(parent, agentCall('toolu_c1')); // never reported: only the tick's poke reads it
      await sleep(DEBOUNCE_MS + 400); // the tick has poked the follow at least once meanwhile
      release();
      await asked;
      await expect.poll(() => lifecycle(A1), { timeout: 2_000 }).toEqual(['subagent.started c1', 'subagent.finished c1']);
    });

    it('a listing whose pass failed is read again before a follow trusts it, once its retry wait has passed', async () => {
      await fixture.addTranscript('/work/a', S1, [user('u1', null, '/work/a', 'first'), ...agentCall('toolu_c1')]);
      const fs = await startReporting(undefined, 200);
      await fs.bind([{ sessionId: S1, appSessionId: A1 }]);
      await fs.subagents(A1); // listed before the child existed
      await settled();
      const failing = vi.spyOn(SubagentReader.prototype, 'update').mockRejectedValueOnce(new Error('EIO: a read failed'));
      const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        await addAgent(S1, 'c1', false);
        fire(S1, 'subagents/agent-c1.meta.json'); // its one pass fails, and no later change asks again
        await expect.poll(() => logged.mock.calls.some(([message]) => String(message).includes('cannot list subagents'))).toBe(true);
        await sleep(300); // past the retry wait
        const page = await fs.eventsSnapshot(A1, null, {}, true);
        expect(page.events.flatMap((e) => (e.kind === 'subagent.started' || e.kind === 'subagent.finished' ? [`${e.kind} ${e.taskId}`] : []))).toEqual(['subagent.started c1', 'subagent.finished c1']);
      } finally {
        failing.mockRestore();
        logged.mockRestore();
      }
    });

    it('a pass that fails is not tried again on every write', async () => {
      await fixture.addTranscript('/work/a', S1, [user('u1', null, '/work/a', 'first')]);
      const fs = await startReporting();
      await fs.bind([{ sessionId: S1, appSessionId: A1 }]);
      await settled();
      restore();
      let failures = 0;
      const failing = vi.spyOn(SubagentReader.prototype, 'list').mockImplementation(async () => {
        failures += 1;
        throw new Error('EIO: the tree cannot be read');
      });
      const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        for (let i = 0; i < 12; i += 1) {
          await addAgent(S1, `a${i}`);
          await sleep(50);
        }
        await sleep(AGENT_SETTLE_MS * 3);
        expect(failures).toBe(1);
        expect(logged.mock.calls.filter(([message]) => String(message).includes('cannot list subagents'))).toHaveLength(1);
      } finally {
        failing.mockRestore();
        logged.mockRestore();
      }
    });
  });

  async function threeSessions() {
    await fixture.addTranscript('/work/a', S1, [user('u1', null, '/work/a', 'first')]);
    await fixture.addSidecar(S1, 'custom-title.json', { customTitle: 'From the sidecar' });
    await fixture.addTranscript('/work/a', S2, [user('u1', null, '/work/a', 'second'), titleLine(S2, 'From the tail')]);
    await fixture.addTranscript('/work/b', S3, [JSON.stringify({ type: 'queue-operation', operation: 'enqueue', sessionId: S3 })]);
  }

  it('fs.scan lists every session with its head and tail facts, and skips what main already knows', async () => {
    await threeSessions();
    const fs = await start();
    clear();

    const result = await fs.scan([]);
    expect(result).toMatchObject({ projects: 2, sessions: 3, changed: 3 });
    const changed = events('fs.sessionChanged');
    expect(changed).toHaveLength(3);
    const by = (id: SessionId) => changed.find((e) => e.summary.sessionId === id)!;
    expect(by(S1).summary).toMatchObject({ directory: '/work/a', customTitle: 'From the sidecar', hasMessages: true });
    expect(by(S2).summary).toMatchObject({ directory: '/work/a', customTitle: 'From the tail', hasMessages: true });
    expect(by(S3).summary).toMatchObject({ directory: null, customTitle: null, hasMessages: false });
    expect(changed.every((e) => e.appSessionId === null)).toBe(true);
    expect(events('fs.scanProgress').at(-1)).toEqual({ scanned: 3, total: 3 });

    clear();
    const known = changed.map((e) => ({ sessionId: e.summary.sessionId, appSessionId: `app-${e.summary.sessionId.slice(0, 1)}` as AppSessionId, size: e.summary.size, mtimeMs: e.summary.mtimeMs }));
    expect(await fs.scan(known)).toMatchObject({ projects: 2, sessions: 3, changed: 0 });
    expect(events('fs.sessionChanged')).toEqual([]);

    await fixture.appendLines(fixture.transcriptPath(S1), [user('u2', 'u1', '/work/a', 'more')]);
    await expect.poll(() => events('fs.sessionChanged').map((e) => [e.summary.sessionId, e.appSessionId]), { timeout: 1_000 }).toContainEqual([S1, 'app-1']);
    expect(fs.state()).toMatchObject({ configHome: fixture.configHome, watching: true, projects: 2, sessions: 3, bound: 3, followed: [], holders: [] });
    expect(fs.state().lastScanAt).not.toBeNull();
  });

  // Debt wave 5 (the cold first paint): a scan announces its size before its first read, then reads the transcripts a
  // live process holds before any other, so their cards need no wait for the store's history (the rest follow most
  // recent first, up to the reads in flight completing out of order).
  it('a scan announces its total first, then summarises the live-held transcripts before any other', async () => {
    const S4 = '44444444-4444-4444-8444-444444444444' as SessionId;
    const ids = [S1, S2, S3, S4];
    for (const [i, sessionId] of ids.entries()) {
      const path = await fixture.addTranscript('/work/a', sessionId, [user(`u${i}`, null, '/work/a', `prompt ${i}`)]);
      const at = new Date(Date.parse('2026-09-01T00:00:00Z') + i * 60_000); // S4 newest, S1 oldest
      await utimes(path, at, at);
    }
    await fixture.addRegistryRecord(process.pid, { sessionId: S1, kind: 'interactive', cwd: '/work/a' });
    const fs = await start();
    clear();

    await fs.scan([]);
    const order = emitted.filter((e) => e.name === 'fs.sessionChanged' || e.name === 'fs.scanProgress');
    expect(order[0]).toEqual({ name: 'fs.scanProgress', payload: { scanned: 0, total: 4 } });
    const changed = events('fs.sessionChanged').map((e) => e.summary.sessionId);
    expect(changed[0]).toBe(S1); // the oldest, but live in a terminal
    expect(changed.slice(1).sort()).toEqual([S2, S3, S4]);
    expect(events('fs.scanProgress').at(-1)).toEqual({ scanned: 4, total: 4 });
  });

  describe('the start-up pass waits for main\'s known map (M4 fix wave)', () => {
    afterEach(() => vi.restoreAllMocks());

    it('start lists and watches but reads no transcript; a scan whose known map covers every file reads no head or tail and emits nothing', async () => {
      await threeSessions();
      const reads = vi.spyOn(Discovery.prototype, 'summarizeOne');
      const listeners = new Map<string, (event: string, filename: string | null) => void>();
      const manual = {
        watch: ((path, _options, listener) => {
          listeners.set(path, listener);
          return Object.assign(new EventEmitter(), { close: vi.fn() });
        }) as WatchFn,
        fire: (path: string, filename: string | null) => listeners.get(path)!('rename', filename),
      };
      const fs = await start(manual.watch);
      await settled(); // past the watcher's settle rescan
      expect(fs.state()).toMatchObject({ sessions: 3, projects: 2, lastScanAt: null, lastScan: null });
      expect(reads).not.toHaveBeenCalled();
      expect(events('fs.sessionChanged')).toEqual([]);

      const known = await Promise.all(
        [S1, S2, S3].map(async (sessionId, i) => {
          const { size, mtimeMs } = await stat(fixture.transcriptPath(sessionId));
          return { sessionId, appSessionId: `app-${i}` as AppSessionId, size, mtimeMs };
        }),
      );
      expect(await fs.scan(known)).toMatchObject({ projects: 2, sessions: 3, changed: 0 });
      await settled();
      expect(reads).not.toHaveBeenCalled();
      expect(events('fs.sessionChanged')).toEqual([]);
      expect(fs.state()).toMatchObject({ bound: 3, lastScan: { projects: 2, sessions: 3, changed: 0 } });

      // A rescan of the root afterwards (a dropped FSEvents name) still reads nothing main already holds.
      manual.fire(fixture.paths.projects, null);
      await settled();
      expect(reads).not.toHaveBeenCalled();
      expect(events('fs.sessionChanged')).toEqual([]);
    });

    // Debt wave 6: at a cold start the host emitted every fs.sessionChanged twice, once from this pass and once from
    // main's scan queued behind it.
    it.each(['before the start-up listing begins', 'while the start-up listing is in flight'])('main\'s fs.scan arriving %s summarises and emits each transcript once', async (when) => {
      await threeSessions();
      const listing = await new Discovery(fixture.paths).list();
      let release!: (files: ListedTranscript[]) => void;
      const list = vi.spyOn(Discovery.prototype, 'list').mockReturnValueOnce(new Promise((resolve) => (release = resolve)));
      const reads = vi.spyOn(Discovery.prototype, 'summarizeOne');
      service = new FsService({ paths: fixture.paths, emit: (name, payload) => {
        emitted.push({ name, payload } as Emitted);
        return true;
      }, watch: deafWatch });
      const starting = service.start();
      if (when.startsWith('while')) await expect.poll(() => list.mock.calls.length).toBe(1);
      const scanning = service.scan([]); // a cold index: main knows nothing
      release(listing);
      await starting;
      expect(await scanning).toMatchObject({ sessions: 3, changed: 3 });
      expect(events('fs.sessionChanged').map((e) => e.summary.sessionId).sort()).toEqual([S1, S2, S3].sort());
      expect(reads).toHaveBeenCalledTimes(3);
    });

    it('without any fs.scan from main, the fallback pass summarises and emits everything once the fallback delay has passed', async () => {
      expect(START_SCAN_FALLBACK_MS).toBe(3_000);
      await threeSessions();
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      try {
        await start(deafWatch);
        await vi.advanceTimersByTimeAsync(START_SCAN_FALLBACK_MS - 1);
        expect(events('fs.sessionChanged')).toEqual([]);
        await vi.advanceTimersByTimeAsync(1);
      } finally {
        vi.useRealTimers();
      }
      await expect.poll(() => events('fs.sessionChanged').map((e) => e.summary.sessionId).sort(), { timeout: 2_000 }).toEqual([S1, S2, S3].sort());
      expect(service!.state().lastScan).toMatchObject({ sessions: 3, changed: 3 });
    });
  });

  it('a custom-title line appended in the terminal reaches fs.sessionChanged within 200 ms, once', async () => {
    await fixture.addTranscript('/work/a', S1, [user('u1', null, '/work/a', 'first')]);
    const fs = await start();
    fs.bind([{ sessionId: S1, appSessionId: A1 }]);
    await settled();
    clear();
    const appended = Date.now();
    await fixture.appendLines(fixture.transcriptPath(S1), [titleLine(S1, 'Renamed')]);
    await expect.poll(() => events('fs.sessionChanged').filter((e) => e.summary.customTitle === 'Renamed').length, { timeout: 200, interval: 5 }).toBe(1);
    expect(Date.now() - appended).toBeLessThan(200);
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(events('fs.sessionChanged')).toHaveLength(1);
    expect(events('fs.sessionChanged')[0].appSessionId).toBe(A1);
  });

  // MAWS #1047: the summary's `attention` is an object, compared by what it says, so a transcript read again unchanged is
  // not told again for it (a summary compared field by field by identity would be told at every read)
  it('a transcript read again unchanged is not told again, what its window says needs the person included', async () => {
    await fixture.addTranscript('/work/a', S1, [user('u1', null, '/work/a', 'first')]);
    let projects: ((event: string, filename: string | null) => void) | null = null;
    const watch: WatchFn = (path, _options, listener) => {
      if (path === fixture.paths.projects) projects = listener;
      return Object.assign(new EventEmitter(), { close: vi.fn() });
    };
    await start(watch);
    const changed = () => projects!('change', relative(fixture.paths.projects, fixture.transcriptPath(S1)));
    changed();
    await expect.poll(() => events('fs.sessionChanged').length, { timeout: 2_000 }).toBe(1);
    expect(events('fs.sessionChanged')[0].summary.attention).toEqual({ promptAt: '2026-09-28T10:00:00.000Z', turnError: null, marks: [] });
    changed();
    await new Promise((resolve) => setTimeout(resolve, DEBOUNCE_MS + 150));
    expect(events('fs.sessionChanged')).toHaveLength(1);
  });

  it('a transcript that vanishes is reported removed', async () => {
    await fixture.addTranscript('/work/a', S1, [user('u1', null, '/work/a', 'first')]);
    const fs = await start();
    fs.bind([{ sessionId: S1, appSessionId: A1 }]);
    await rm(fixture.transcriptPath(S1));
    await expect.poll(() => events('fs.sessionRemoved'), { timeout: 1_000 }).toEqual([{ sessionId: S1, appSessionId: A1 }]);
    expect(fs.state().sessions).toBe(0);
  });

  it('a registry record for a live pid flips the holder within 500 ms; its removal flips it back; a dead pid emits nothing', async () => {
    await fixture.addTranscript('/work/a', S1, [user('u1', null, '/work/a', 'first')]);
    const fs = await start();
    fs.bind([{ sessionId: S1, appSessionId: A1 }]);
    clear();

    await fixture.addRegistryRecord(NO_SUCH_PID, { sessionId: S2, kind: 'interactive' });
    await settled();
    const written = Date.now();
    await fixture.addRegistryRecord(process.pid, { sessionId: S1, kind: 'interactive', cwd: '/work/a' });
    await expect.poll(() => events('fs.holderChanged').length, { timeout: 500, interval: 5 }).toBe(1);
    expect(Date.now() - written).toBeLessThan(500);
    expect(events('fs.holderChanged')[0]).toMatchObject({ sessionId: S1, appSessionId: A1, holder: { kind: 'terminal', pid: process.pid }, job: null });
    expect(fs.state().holders).toEqual([{ sessionId: S1, appSessionId: A1, holder: { kind: 'terminal', pid: process.pid }, held: { state: 'unknown', since: null, what: null } }]);

    await fixture.removeRegistryRecord(process.pid);
    await expect.poll(() => events('fs.holderChanged').length, { timeout: 500 }).toBe(2);
    expect(events('fs.holderChanged')[1]).toMatchObject({ sessionId: S1, holder: { kind: 'none' }, registry: null });
    expect(events('fs.holderChanged').some((e) => e.sessionId === S2)).toBe(false);
  });

  // Board 940 (docs/doperpowers/specs/2026-12-01-continued-session-design.md, M1): the engine host's facts of a move,
  // from M0's baseline fixture staged under a scratch config home.
  describe('a session continued in the background host', () => {
    const X = '4bdcf0aa-38c7-44c1-b663-ae13640302dd' as SessionId;
    const Y = '37b56526-de2c-47fe-8a32-250a2a2166a2' as SessionId;
    const J = '37b56526';
    const BASELINE = join(FIXTURE_DIR, 'uxwave/bg-move/plain/config');
    const children: ReturnType<typeof spawn>[] = [];
    const live = () => {
      const child = spawn('/bin/sleep', ['60'], { stdio: 'ignore' });
      children.push(child);
      return child.pid!;
    };
    afterEach(() => {
      for (const child of children.splice(0)) child.kill('SIGKILL');
    });
    const stage = () => cp(join(BASELINE, 'projects'), fixture.paths.projects, { recursive: true });
    const seam = () => {
      const bytes = readFileSync(join(BASELINE, 'projects/-scratch-work', `${X}.jsonl`));
      return { at: bytes.indexOf('\n', bytes.lastIndexOf('"type":"continued-in"')) + 1, size: bytes.length };
    };

    it('fs.sessionChanged for the old session carries its successor and seam; the successor’s carries none', async () => {
      await stage();
      const fs = await start(deafWatch);
      await fs.scan([]);
      const summaries = new Map(events('fs.sessionChanged').map((e) => [e.summary.sessionId, e.summary]));
      expect(summaries.get(X)).toMatchObject({ continuedIn: Y, continuedAt: seam().at, continuedThenWrote: false });
      expect(summaries.get(Y)).toBeDefined();
      expect('continuedIn' in summaries.get(Y)!).toBe(false);
    });

    it('answers the two exact reads, refuses a transcript it cannot find as missing, and one that lies outside the store', async () => {
      await stage();
      const fs = await start(deafWatch);
      await fs.scan([]);
      expect(await fs.continuation(X)).toEqual({ successor: Y, at: seam().at });
      expect(await fs.continuation(Y)).toBeNull();
      expect(await fs.conversationPast(X, seam().at)).toEqual({ rows: false, size: seam().size });
      expect(await fs.conversationPast(X, 0)).toMatchObject({ rows: true });
      // board 940, M2's review: absence is refused in its own words, apart from a read that fails
      await expect(fs.continuation(S1)).rejects.toThrow(TRANSCRIPT_MISSING);
      await expect(fs.conversationPast(S1, 0)).rejects.toThrow(TRANSCRIPT_MISSING);
      // a transcript whose file is a link to one outside projects/
      const outside = join(fixture.configHome, 'outside.jsonl');
      await writeFile(outside, '');
      await symlink(outside, join(fixture.paths.projects, '-scratch-work', `${S2}.jsonl`));
      await fs.scan([]);
      await expect(fs.continuation(S2)).rejects.toThrow(/outside/);
      await expect(fs.conversationPast(S2, 0)).rejects.toThrow(/outside/);
    });

    it('the registry’s park sends fs.holderChanged for the successor, fs.continued, then the old session’s none', async () => {
      await stage();
      const terminal = live();
      await fixture.addRegistryRecord(terminal, { sessionId: X, kind: 'interactive', entrypoint: 'cli', cwd: '/scratch/work' });
      const fs = await start(deafWatch);
      await fs.bind([{ sessionId: X, appSessionId: A1 }]);
      clear();
      await fixture.addJob(J, JSON.parse(readFileSync(join(BASELINE, 'jobs', J, 'state.json'), 'utf8')) as Partial<JobState>);
      await fixture.addRegistryRecord(terminal, { sessionId: X, kind: 'interactive', entrypoint: 'cli', cwd: '/scratch/work', parkedJobId: J });
      await fs.holdersNow({ sessionIds: null, directories: null }); // a fresh read: the registry reads the park now
      const moves = emitted.filter((e) => e.name === 'fs.holderChanged' || e.name === 'fs.continued').map((e) => [e.name, e.payload]);
      expect(moves).toEqual([
        ['fs.holderChanged', expect.objectContaining({ sessionId: Y, appSessionId: null, holder: { kind: 'background_job', pid: null, jobId: J }, registry: null })],
        ['fs.continued', { sessionId: X, successor: Y, jobId: J }],
        ['fs.holderChanged', expect.objectContaining({ sessionId: X, appSessionId: A1, holder: { kind: 'none' } })],
      ]);
      expect(await fs.holdersNow({ sessionIds: [Y], directories: null })).toMatchObject({ holders: [{ sessionId: Y, holder: { kind: 'background_job', pid: null, jobId: J }, cwd: '/scratch/work', entrypoint: 'cli' }] });
    });
  });

  it('a terminal\'s record whose sessions/ event never comes is still found, by the idle poll, within its period', async () => {
    await fixture.addTranscript('/work/a', S1, [user('u1', null, '/work/a', 'first')]);
    service = new FsService({ paths: fixture.paths, emit: (name, payload) => {
      emitted.push({ name, payload } as Emitted);
      return true;
    }, watch: deafWatch, holders: { pollMs: 100 } });
    await service.start();
    service.bind([{ sessionId: S1, appSessionId: A1 }]);
    await settled(); // the settle rescan, which is not the watch, has run and found nothing
    expect(events('fs.holderChanged')).toEqual([]);
    await fixture.addRegistryRecord(process.pid, { sessionId: S1, kind: 'interactive', cwd: '/work/a' });
    await expect.poll(() => events('fs.holderChanged').length, { timeout: 1_000, interval: 10 }).toBe(1);
    expect(events('fs.holderChanged')[0]).toMatchObject({ sessionId: S1, appSessionId: A1, holder: { kind: 'terminal', pid: process.pid } });
  });

  // #891: a followed file's lost FSEvent costs one follow-stat period, not the 30 s reconcile's.
  describe('a followed file whose events never come', () => {
    const deafService = async () => {
      service = new FsService({ paths: fixture.paths, emit: (name, payload) => {
        const checked = validateEventPayload(name, payload);
        if (!checked.ok) throw new Error(`invalid ${name}: ${JSON.stringify(checked.issues)}`);
        emitted.push({ name, payload } as Emitted);
        return true;
      }, watch: deafWatch, followStatMs: 100 });
      await service.start();
      service.bind([{ sessionId: S1, appSessionId: A1 }]);
      return service;
    };
    const said = (agentId: string | null) => events('session.eventBatch').filter((b) => b.appSessionId === A1).flatMap((b) => b.events)
      .flatMap((e) => (e.kind === 'user.message' && e.agentId === agentId && typeof e.content === 'string' ? [e.content] : []));

    it('a session\'s transcript, appended to or replaced under its name, is read within the period, and its summary follows', async () => {
      const path = await fixture.addTranscript('/work/a', S1, [user('u1', null, '/work/a', 'first')]);
      const fs = await deafService();
      await fs.eventsSnapshot(A1, null);
      await settled();
      expect(said(null)).toEqual(['first']);
      await fixture.appendLines(path, [user('u2', 'u1', '/work/a', 'second')]);
      await expect.poll(() => said(null), { timeout: 1_000, interval: 10 }).toEqual(['first', 'second']);
      await expect.poll(() => events('fs.sessionChanged').at(-1)?.summary.size, { timeout: 1_000, interval: 10 }).toBe((await stat(path)).size);
      // the engine's rewrite shape: a new inode under the same name, holding another chain
      await fixture.rewriteFile(path, [user('r1', null, '/work/a', 'rewritten')]);
      await expect.poll(() => said(null), { timeout: 1_000, interval: 10 }).toContain('rewritten');
    });

    it('a session\'s transcript that goes and comes back under its name is read again within the period', async () => {
      const path = await fixture.addTranscript('/work/a', S1, [user('u1', null, '/work/a', 'first')]);
      const fs = await deafService();
      await fs.eventsSnapshot(A1, null);
      await settled();
      await rm(path);
      await new Promise((resolve) => setTimeout(resolve, 500)); // several periods: its going is noticed, and acted on
      await writeFile(path, `${[user('u1', null, '/work/a', 'first'), user('u2', 'u1', '/work/a', 'back')].join('\n')}\n`);
      await expect.poll(() => said(null), { timeout: 1_000, interval: 10 }).toContain('back');
    });

    it('an agent\'s transcript, appended to, is read within the period', async () => {
      await fixture.addTranscript('/work/a', S1, [user('u1', null, '/work/a', 'first')]);
      const child = (uuid: string, parentUuid: string | null, content: string) =>
        JSON.stringify({ type: 'user', uuid, parentUuid, isSidechain: true, agentId: 'c1', cwd: '/work/a', message: { role: 'user', content } });
      const agentPath = await fixture.addSidecar(S1, 'subagents/agent-c1.jsonl', `${child('c1', null, 'child first')}\n`);
      await fixture.addSidecar(S1, 'subagents/agent-c1.meta.json', { agentType: 'general-purpose', description: 'c1', toolUseId: 'toolu_c1', spawnDepth: 1 });
      const fs = await deafService();
      const page = await fs.agentEvents(A1, 'c1' as AgentId);
      expect(page.events.some((e) => e.kind === 'user.message' && e.content === 'child first')).toBe(true);
      await settled();
      expect(said('c1')).not.toContain('child second');
      await fixture.appendLines(agentPath, [child('c2', 'c1', 'child second')]);
      await expect.poll(() => said('c1'), { timeout: 1_000, interval: 10 }).toContain('child second');
    });
  });

  it('a registry record written in two steps (sessionId arriving 60 ms later) emits exactly one fs.holderChanged', async () => {
    const fs = await start();
    await fixture.addRegistryRecord(process.pid, { kind: 'interactive', cwd: '/work/a' });
    await new Promise((resolve) => setTimeout(resolve, 60));
    await fixture.addRegistryRecord(process.pid, { kind: 'interactive', cwd: '/work/a', sessionId: S1 });
    await expect.poll(() => events('fs.holderChanged').length, { timeout: 1_000 }).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 600)); // past every retry and debounce
    expect(events('fs.holderChanged')).toHaveLength(1);
    expect(fs.state().holders).toHaveLength(1);
  });

  it('a live bg record with its job is a background job holder; a job state alone holds nothing', async () => {
    await fixture.addJob('22222222', { sessionId: S2, state: 'working' });
    await fixture.addJob('11111111', { sessionId: S1, state: 'working', name: 'nightly' });
    await fixture.addRegistryRecord(process.pid, { sessionId: S1, kind: 'bg', jobId: '11111111' });
    const fs = await start();
    expect(events('fs.holderChanged')).toEqual([
      expect.objectContaining({ sessionId: S1, holder: { kind: 'background_job', pid: process.pid, jobId: '11111111' }, job: expect.objectContaining({ name: 'nightly' }) }),
    ]);
    expect(fs.state().holders.map((h) => h.sessionId)).toEqual([S1]);
  });

  it('a watch event without a filename rescans projects/ and discovers a transcript created meanwhile', async () => {
    const listeners = new Map<string, (event: string, filename: string | null) => void>();
    const watch: WatchFn = (path, _options, listener) => {
      listeners.set(path, listener);
      return Object.assign(new EventEmitter(), { close: vi.fn() });
    };
    const fs = await start(watch);
    await fs.scan([]); // main's first scan: from here on the host summarises what it finds
    expect(fs.state().sessions).toBe(0);
    await fixture.addTranscript('/work/a', S1, [user('u1', null, '/work/a', 'made while the stream dropped its names')]);
    listeners.get(fixture.paths.projects)!('rename', null);
    await expect.poll(() => events('fs.sessionChanged').map((e) => e.summary.sessionId), { timeout: 1_000 }).toEqual([S1]);
    expect(fs.state().sessions).toBe(1);
  });

  // C8b start (M4 task 6, the live acceptance's finding): a fresh config home has no tasks/, so its watch opens up to
  // MISSING_RETRY_MS after the engine first writes a list there; the writes before it are covered only by the root's
  // settle rescan, which must announce the lists a reader asked for, or a checklist keeps its empty first answer.
  it('a rescan of tasks/ announces fs.tasksChanged for every list read so far, by its sanitised id', async () => {
    const listeners = new Map<string, (event: string, filename: string | null) => void>();
    const watch: WatchFn = (path, _options, listener) => {
      listeners.set(path, listener);
      return Object.assign(new EventEmitter(), { close: vi.fn() });
    };
    const fs = await start(watch);
    await settled();
    await fs.tasks('team list');
    await fs.tasks(S1);
    clear();
    listeners.get(fixture.paths.tasks)!('rename', null);
    await expect.poll(() => events('fs.tasksChanged').map((e) => e.listId).sort(), { timeout: 1_000 }).toEqual([S1, 'team-list'].sort());
  });
  // C8b end

  // Debt wave 4: the lists a rescan announces are bounded to the most recently read READ_LISTS_CAP; a re-read refreshes
  // a list's place, so the least recently read is the one dropped.
  it('a rescan of tasks/ announces at most READ_LISTS_CAP lists, the most recently read', async () => {
    const listeners = new Map<string, (event: string, filename: string | null) => void>();
    const watch: WatchFn = (path, _options, listener) => {
      listeners.set(path, listener);
      return Object.assign(new EventEmitter(), { close: vi.fn() });
    };
    const fs = await start(watch);
    await settled();
    const ids = Array.from({ length: READ_LISTS_CAP + 2 }, (_, i) => `list-${i}`);
    for (const id of ids.slice(0, READ_LISTS_CAP)) await fs.tasks(id);
    await fs.tasks('list-0'); // list-0 is now the most recent, list-1 the least
    for (const id of ids.slice(READ_LISTS_CAP)) await fs.tasks(id); // two more: list-1 and list-2 drop out
    clear();
    listeners.get(fixture.paths.tasks)!('rename', null);
    await expect.poll(() => events('fs.tasksChanged').length, { timeout: 1_000 }).toBe(READ_LISTS_CAP);
    const announced = new Set(events('fs.tasksChanged').map((e) => e.listId));
    expect(announced.has('list-0')).toBe(true);
    expect(announced.has('list-1') || announced.has('list-2')).toBe(false);
    expect(ids.slice(3).every((id) => announced.has(id))).toBe(true);
  });

  describe('a scan whose listing is overtaken by the watcher', () => {
    // A fake watch the test fires by hand, and a listing the test releases by hand: the scan's `list()` is taken before
    // the watcher's news and resolves after it, which is the interleaving a slow readdir pass over the real store has.
    const manualWatch = () => {
      const listeners = new Map<string, (event: string, filename: string | null) => void>();
      const watch: WatchFn = (path, _options, listener) => {
        listeners.set(path, listener);
        return Object.assign(new EventEmitter(), { close: vi.fn() });
      };
      return { watch, fire: (path: string, filename: string) => listeners.get(path)!('rename', filename) };
    };
    const deferredListing = () => {
      let release!: (files: ListedTranscript[]) => void;
      const listing = new Promise<ListedTranscript[]>((resolve) => (release = resolve));
      vi.spyOn(Discovery.prototype, 'list').mockReturnValueOnce(listing);
      return release;
    };
    afterEach(() => vi.restoreAllMocks());

    it('never forgets a transcript the watcher discovered while the listing was in flight', async () => {
      const manual = manualWatch();
      const fs = await start(manual.watch);
      const release = deferredListing();
      const scanning = fs.scan([]);

      const path = await fixture.addTranscript('/work/a', S1, [user('u1', null, '/work/a', 'new while listing')]);
      manual.fire(fixture.paths.projects, `-work-a/${S1}.jsonl`);
      await expect.poll(() => events('fs.sessionChanged').map((e) => e.summary.sessionId), { timeout: 1_000 }).toEqual([S1]);

      release([]); // the stale snapshot, taken before the file existed
      expect(await scanning).toMatchObject({ sessions: 1 });
      expect(events('fs.sessionRemoved')).toEqual([]);
      expect(fs.state().sessions).toBe(1);
      expect(path).toBe(fixture.transcriptPath(S1));
    });

    it('never resurrects a transcript the watcher saw vanish while the listing was in flight', async () => {
      const path = await fixture.addTranscript('/work/a', S1, [user('u1', null, '/work/a', 'soon gone')]);
      const manual = manualWatch();
      const fs = await start(manual.watch);
      const stale = await new Discovery(fixture.paths).list();
      const release = deferredListing();
      const scanning = fs.scan([]);

      await rm(path);
      manual.fire(fixture.paths.projects, `-work-a/${S1}.jsonl`);
      await expect.poll(() => events('fs.sessionRemoved').length, { timeout: 1_000 }).toBe(1);
      clear();

      release(stale); // still lists the file
      expect(await scanning).toMatchObject({ sessions: 0 });
      expect(emitted.filter((e) => e.name !== 'fs.scanProgress')).toEqual([]); // nothing re-listed, nothing removed twice
      expect(fs.state().sessions).toBe(0);
    });
  });

  describe('fs.holders answers the registry as it is now (C10 exclusive-writer guards)', () => {

    it('answers a live record by session id, refreshing the registry first, with the bound app id', async () => {
      const fs = await start(deafWatch);
      fs.bind([{ sessionId: S1, appSessionId: A1 }]);
      await fixture.addRegistryRecord(process.pid, { sessionId: S1, kind: 'interactive', cwd: '/work/a' });
      await fixture.addRegistryRecord(NO_SUCH_PID, { sessionId: S2, kind: 'interactive', cwd: '/work/a' });

      const before = Date.now();
      const answer = await fs.holdersNow({ sessionIds: [S1, S2], directories: null });
      expect(answer.holders).toEqual([{ sessionId: S1, appSessionId: A1, holder: { kind: 'terminal', pid: process.pid }, cwd: '/work/a' }]);
      expect(answer.refreshedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
      expect(Date.parse(answer.refreshedAt)).toBeGreaterThanOrEqual(before);
      expect((await fs.holdersNow({ sessionIds: [S3], directories: null })).holders).toEqual([]);
    });

    it('answers by directory, comparing NFC-normalised realpaths (a symlinked path finds the record)', async () => {
      const real = join(fixture.configHome, 'work-real');
      const link = join(fixture.configHome, 'work-link');
      await mkdir(real);
      await symlink(real, link);
      await fixture.addRegistryRecord(process.pid, { sessionId: S1, kind: 'interactive', cwd: link });
      const fs = await start(deafWatch);

      const byReal = await fs.holdersNow({ sessionIds: null, directories: [real] });
      expect(byReal.holders).toEqual([{ sessionId: S1, appSessionId: null, holder: { kind: 'terminal', pid: process.pid }, cwd: await realpath(real) }]);
      expect((await fs.holdersNow({ sessionIds: null, directories: [link] })).holders.map((h) => h.sessionId)).toEqual([S1]);
      expect((await fs.holdersNow({ sessionIds: null, directories: [join(fixture.configHome, 'elsewhere')] })).holders).toEqual([]);
      expect((await fs.holdersNow({ sessionIds: null, directories: null })).holders.map((h) => h.sessionId)).toEqual([S1]);
    });

    it('answers one row per live pid: two processes on one session with different directories are two rows, each found by its own directory', async () => {
      const older = spawn('/bin/sleep', ['30'], { stdio: 'ignore' });
      const newer = spawn('/bin/sleep', ['30'], { stdio: 'ignore' });
      try {
        const dirA = join(fixture.configHome, 'dir-a');
        const dirB = join(fixture.configHome, 'dir-b');
        await mkdir(dirA);
        await mkdir(dirB);
        await fixture.addRegistryRecord(older.pid!, { sessionId: S1, kind: 'interactive', cwd: dirA, startedAt: 1_000 });
        await fixture.addRegistryRecord(newer.pid!, { sessionId: S1, kind: 'interactive', cwd: dirB, startedAt: 2_000 });
        const fs = await start(deafWatch);

        const row = (pid: number, dir: string) => ({ sessionId: S1, appSessionId: null, holder: { kind: 'terminal', pid }, cwd: dir });
        const bySession = await fs.holdersNow({ sessionIds: [S1], directories: null });
        expect(bySession.holders).toHaveLength(2);
        expect(bySession.holders).toEqual(expect.arrayContaining([row(older.pid!, await realpath(dirA)), row(newer.pid!, await realpath(dirB))]));
        expect((await fs.holdersNow({ sessionIds: null, directories: [dirA] })).holders).toEqual([row(older.pid!, await realpath(dirA))]);
        expect((await fs.holdersNow({ sessionIds: null, directories: [dirB] })).holders).toEqual([row(newer.pid!, await realpath(dirB))]);
        expect(fs.state().holders).toEqual([{ sessionId: S1, appSessionId: null, holder: { kind: 'terminal', pid: newer.pid }, held: { state: 'unknown', since: null, what: null } }]); // the badge stays one per session
      } finally {
        older.kill('SIGKILL');
        newer.kill('SIGKILL');
      }
    });

    it('compares and answers directories NFC-normalised, composed and decomposed names alike', async () => {
      // fs.promises.realpath returns an existing directory's name as stored on disk (here decomposed), so the answered
      // cwd is NFC only by normalisation; a directory that no longer exists is compared as written, NFC-normalised.
      const decomposed = join(fixture.configHome, 'cafe\u0301');
      const composed = join(fixture.configHome, 'caf\u00e9');
      expect(composed).not.toBe(decomposed);
      await mkdir(decomposed);
      await fixture.addRegistryRecord(process.pid, { sessionId: S1, kind: 'interactive', cwd: decomposed });
      const fs = await start(deafWatch);

      const answer = await fs.holdersNow({ sessionIds: null, directories: [composed] });
      expect(answer.holders.map((h) => h.sessionId)).toEqual([S1]);
      expect(answer.holders[0].cwd?.endsWith('/caf\u00e9')).toBe(true);

      const gone = '/nonexistent-maws-c4/proje\u0301t'; // a project directory since removed
      await fixture.addRegistryRecord(process.pid, { sessionId: S1, kind: 'interactive', cwd: gone });
      const byGone = await fs.holdersNow({ sessionIds: null, directories: ['/nonexistent-maws-c4/proj\u00e9t'] });
      expect(byGone.holders.map((h) => [h.sessionId, h.cwd])).toEqual([[S1, '/nonexistent-maws-c4/proj\u00e9t']]);
    });

    it('fails with "holder registry unreadable: <errno>" when the registry cannot be read, rather than answering a stale table', async () => {
      await fixture.addRegistryRecord(process.pid, { sessionId: S1, kind: 'interactive', cwd: '/work/a' });
      const fs = await start(deafWatch);
      expect((await fs.holdersNow({ sessionIds: [S1], directories: null })).holders).toHaveLength(1);
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      await chmod(fixture.paths.sessions, 0o000); // the fixture's own temp directory, never the owner's store
      try {
        await expect(fs.holdersNow({ sessionIds: [S1], directories: null })).rejects.toThrow('holder registry unreadable: EACCES');
      } finally {
        await chmod(fixture.paths.sessions, 0o755);
        errors.mockRestore();
      }
    });

    it('fails when one registry record is unreadable, while the poll keeps the holder it last read', async () => {
      const record = await fixture.addRegistryRecord(process.pid, { sessionId: S1, kind: 'interactive', cwd: '/work/a' });
      const fs = await start(deafWatch);
      expect((await fs.holdersNow({ sessionIds: [S1], directories: null })).holders).toHaveLength(1);
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      await chmod(record, 0o000); // the fixture's own temp file, never the owner's store
      try {
        await expect(fs.holdersNow({ sessionIds: [S1], directories: null })).rejects.toThrow('holder registry unreadable: EACCES');
        expect(fs.state().holders).toEqual([{ sessionId: S1, appSessionId: null, holder: { kind: 'terminal', pid: process.pid }, held: { state: 'unknown', since: null, what: null } }]);
      } finally {
        await chmod(record, 0o644);
        errors.mockRestore();
      }
      expect((await fs.holdersNow({ sessionIds: [S1], directories: null })).holders).toHaveLength(1);
    });

    it('answers from the record last read whole when one registry record is torn, without failing', async () => {
      const record = await fixture.addRegistryRecord(process.pid, { sessionId: S1, kind: 'interactive', cwd: '/work/a' });
      const fs = await start(deafWatch);
      await writeFile(record, '{"pid":'); // torn, never repaired within the retry schedule
      const answer = await fs.holdersNow({ sessionIds: [S1], directories: null });
      expect(answer.holders).toEqual([{ sessionId: S1, appSessionId: null, holder: { kind: 'terminal', pid: process.pid }, cwd: '/work/a' }]);
    });

    it('does not answer a record whose process has died, even with the file left behind', async () => {
      const child = spawn('/bin/sleep', ['30'], { stdio: 'ignore' });
      await fixture.addRegistryRecord(child.pid!, { sessionId: S1, kind: 'interactive', cwd: '/work/a' });
      const fs = await start(deafWatch);
      expect((await fs.holdersNow({ sessionIds: [S1], directories: null })).holders).toHaveLength(1);
      const exited = new Promise((resolve) => child.once('exit', resolve));
      child.kill('SIGKILL');
      await exited;
      expect((await fs.holdersNow({ sessionIds: [S1], directories: ['/work/a'] })).holders).toEqual([]);
    });
  });

  it('works against a config home whose roots do not exist yet: a missing root is empty, not a failure', async () => {
    await rm(fixture.paths.projects, { recursive: true });
    await rm(fixture.paths.jobs, { recursive: true });
    await fixture.addRegistryRecord(process.pid, { sessionId: S1, kind: 'bg', jobId: '11111111' });
    const errors = vi.spyOn(console, 'error');
    const fs = await start();
    expect(await fs.scan([])).toMatchObject({ projects: 0, sessions: 0, changed: 0 });
    expect(fs.state()).toMatchObject({ watching: false, sessions: 0 });
    expect((await fs.holdersNow({ sessionIds: null, directories: null })).holders.map((h) => h.holder)).toEqual([
      { kind: 'background_job', pid: process.pid, jobId: '11111111' },
    ]);
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it('a sessions path that is a regular file fails fs.holders with ENOTDIR, while the service and the poll carry on', async () => {
    await rm(fixture.paths.sessions, { recursive: true });
    await writeFile(fixture.paths.sessions, 'not a directory'); // the fixture's own temp tree
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const fs = await start(deafWatch);
      await expect(fs.holdersNow({ sessionIds: null, directories: null })).rejects.toThrow('holder registry unreadable: ENOTDIR');
      expect(fs.state()).toMatchObject({ configHome: fixture.configHome, holders: [] });

      await rm(fixture.paths.sessions);
      await mkdir(fixture.paths.sessions);
      await fixture.addRegistryRecord(process.pid, { sessionId: S1, kind: 'interactive' });
      expect((await fs.holdersNow({ sessionIds: [S1], directories: null })).holders.map((h) => h.sessionId)).toEqual([S1]);
      expect(fs.state().holders.map((h) => h.sessionId)).toEqual([S1]);
    } finally {
      errors.mockRestore();
    }
  });
});

// W7 (charter §4.3 as amended 2026-10-01; pass3/w7-collision): a terminal resumes a session MAWS's own process holds.
describe('filesystem state service: a contested session (W7)', () => {
  let fixture: StoreFixture;
  let emitted: Emitted[];
  let service: FsService | null;
  let child: ReturnType<typeof spawn> | null;

  beforeEach(async () => {
    fixture = await StoreFixture.create();
    emitted = [];
    service = null;
    child = null;
  });
  afterEach(async () => {
    service?.stop();
    child?.kill('SIGKILL');
    await fixture.dispose();
  });

  const events = <N extends EventName>(name: N) => emitted.filter((e) => e.name === name).map((e) => e.payload as EventPayload<N>);
  const batches = () => events('session.eventBatch').flatMap((b) => b.events);
  const settled = () => new Promise((resolve) => setTimeout(resolve, SETTLE_MS + DEBOUNCE_MS + 50));
  const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const record = (type: 'user' | 'assistant', uuid: string, parentUuid: string | null, entrypoint: 'sdk-ts' | 'cli', timestamp: string, pid?: number) =>
    JSON.stringify({ type, uuid, parentUuid, cwd: '/work/a', entrypoint, timestamp, pid, message: { role: type, content: type === 'user' ? `${uuid} asks` : [{ type: 'text', text: `${uuid} says` }] } });

  it.each(['cli', 'sdk-ts'] as const)("reports the foreign %s process's first write once, keeps MAWS's branch in view, and re-folds when it exits", async (foreignEntrypoint) => {
    const old = '2026-09-28T10:00:00.000Z';
    const path = await fixture.addTranscript('/work/a', S1, [record('user', 'u1', null, 'sdk-ts', old), record('assistant', 'a1', 'u1', 'sdk-ts', old), record('user', 'h1', 'a1', 'cli', old), record('assistant', 'h2', 'h1', 'cli', old)]);
    service = new FsService({
      paths: fixture.paths,
      emit: (name, payload) => {
        const checked = validateEventPayload(name, payload);
        if (!checked.ok) throw new Error(`invalid ${name}: ${JSON.stringify(checked.issues)}`);
        emitted.push({ name, payload } as Emitted);
        return true;
      },
      holders: { ownPids: () => new Set([process.pid]) },
    });
    await service.start();
    await service.scan([]);
    await service.bind([{ sessionId: S1, appSessionId: A1 }]);
    await service.eventsSnapshot(A1, null); // a pane tailing the transcript
    await settled();

    // MAWS's own record: no holder, no contest, nothing to read elsewhere
    await fixture.addRegistryRecord(process.pid, { sessionId: S1, kind: 'interactive', entrypoint: 'sdk-ts', cwd: '/work/a', startedAt: 1 });
    await service.holdersNow({ sessionIds: [S1], directories: null });
    expect(events('fs.holderChanged')).toEqual([]);
    expect(service.heldElsewhere(A1)).toBe(false);

    // the terminal resumes the id: a holder, a contest; the history it once wrote (h1, h2) is not a write now
    child = spawn('/bin/sleep', ['30'], { stdio: 'ignore' });
    const pid = child.pid!;
    await fixture.addRegistryRecord(pid, { sessionId: S1, kind: 'interactive', entrypoint: foreignEntrypoint, cwd: '/work/a', startedAt: Date.now() });
    await expect.poll(() => events('fs.holderChanged').length, { timeout: 1_000, interval: 10 }).toBe(1);
    expect(events('fs.holderChanged')[0]).toMatchObject({ sessionId: S1, appSessionId: A1, holder: { kind: 'terminal', pid } });
    expect(service.heldElsewhere(A1)).toBe(true);
    await pause(50); // the contest's baseline

    const now = () => new Date().toISOString();
    await fixture.appendLines(path, [record('user', 'm1', 'h2', 'sdk-ts', now(), foreignEntrypoint === 'sdk-ts' ? process.pid : undefined)]); // MAWS writes: not foreign
    await pause(300);
    expect(events('fs.foreignWrite')).toEqual([]);
    await fixture.appendLines(path, [record('user', 't1', 'h2', foreignEntrypoint, now())]); // the terminal's sibling of m1
    await expect.poll(() => events('fs.foreignWrite').length, { timeout: 1_000, interval: 10 }).toBe(1);
    expect(events('fs.foreignWrite')[0]).toEqual({ sessionId: S1, appSessionId: A1, holder: { kind: 'terminal', pid } });
    // MAWS's branch stays in view: one held-back notice, no retraction of m1
    await expect.poll(() => batches().filter((e) => e.kind === 'notice.posted' && e.key === 'transcript_branch_held').length, { timeout: 1_000, interval: 10 }).toBe(1);
    expect(batches().filter((e) => e.kind === 'boundary.retraction')).toEqual([]);
    await fixture.appendLines(path, [record('assistant', 't2', 't1', foreignEntrypoint, now())]);
    await pause(300);
    expect(events('fs.foreignWrite')).toHaveLength(1); // once per contest

    // the terminal exits: the holder goes, and the follower re-folds onto the branch the file ends on
    child.kill('SIGKILL');
    await fixture.removeRegistryRecord(pid);
    await expect.poll(() => batches().filter((e) => e.kind === 'notice.posted' && e.key === 'transcript_refold').length, { timeout: 3_000, interval: 10 }).toBe(1);
    expect(batches().find((e) => e.kind === 'boundary.retraction')).toMatchObject({ reason: 'transcript_branch', retractedMessageUuids: ['m1'] });
    expect(service.heldElsewhere(A1)).toBe(false);
    // X-168: MAWS's own process still runs it, so the terminal's going supplies no exit (the one there is the backfill's,
    // made before MAWS's record was read)
    expect(batches().filter((e) => e.kind === 'process.exited')).toHaveLength(1);
  });

  const serviceWithOwnPid = async () => {
    service = new FsService({
      paths: fixture.paths,
      emit: (name, payload) => {
        const checked = validateEventPayload(name, payload);
        if (!checked.ok) throw new Error(`invalid ${name}: ${JSON.stringify(checked.issues)}`);
        emitted.push({ name, payload } as Emitted);
        return true;
      },
      holders: { ownPids: () => new Set([process.pid]) },
    });
    await service.start();
    await service.scan([]);
    await service.bind([{ sessionId: S1, appSessionId: A1 }]);
    await settled();
    await fixture.addRegistryRecord(process.pid, { sessionId: S1, kind: 'interactive', entrypoint: 'sdk-ts', cwd: '/work/a', startedAt: 1 });
    await service.holdersNow({ sessionIds: [S1], directories: null });
    return service;
  };

  // review finding: a write that lands before the registry shows the foreign process (or before a baseline could be
  // taken) is that process's all the same; what tells it from history is its time, against the process's start
  it('reports a foreign write that landed before its process was seen in the registry, and none for older history', async () => {
    const path = await fixture.addTranscript('/work/a', S1, [record('user', 'u1', null, 'sdk-ts', '2026-09-28T10:00:00.000Z'), record('user', 'h1', 'u1', 'cli', '2026-09-28T10:00:01.000Z')]);
    const fs = await serviceWithOwnPid();
    child = spawn('/bin/sleep', ['30'], { stdio: 'ignore' });
    const pid = child.pid!;
    const startedAt = Date.now() - 1_000;
    await fixture.appendLines(path, [record('user', 't1', 'u1', 'cli', new Date().toISOString())]); // before its record is read
    await fixture.addRegistryRecord(pid, { sessionId: S1, kind: 'interactive', entrypoint: 'cli', cwd: '/work/a', startedAt });
    await fs.holdersNow({ sessionIds: [S1], directories: null });
    await expect.poll(() => events('fs.foreignWrite').length, { timeout: 1_000, interval: 10 }).toBe(1);
    expect(events('fs.foreignWrite')[0]).toMatchObject({ sessionId: S1, holder: { kind: 'terminal', pid } });
  });

  it('counts no history: a contest over a transcript the terminal once wrote reports nothing until it writes again', async () => {
    const path = await fixture.addTranscript('/work/a', S1, [record('user', 'u1', null, 'sdk-ts', '2026-09-28T10:00:00.000Z'), record('user', 'h1', 'u1', 'cli', '2026-09-28T10:00:01.000Z')]);
    const fs = await serviceWithOwnPid();
    child = spawn('/bin/sleep', ['30'], { stdio: 'ignore' });
    await fixture.addRegistryRecord(child.pid!, { sessionId: S1, kind: 'interactive', entrypoint: 'cli', cwd: '/work/a', startedAt: Date.now() });
    await fs.holdersNow({ sessionIds: [S1], directories: null });
    await pause(300);
    expect(events('fs.foreignWrite')).toEqual([]);
    await fixture.appendLines(path, [record('user', 't1', 'h1', 'cli', new Date(Date.now() + 5).toISOString())]);
    await expect.poll(() => events('fs.foreignWrite').length, { timeout: 1_000, interval: 10 }).toBe(1);
  });

  // review finding: once a foreign process held the session after MAWS's process exited, the transcript stays its
  // history when that process goes too (a reload must not bring back the old stream)
  it('remembers that a foreign holder held the session after a given time, past its exit', async () => {
    await fixture.addTranscript('/work/a', S1, [record('user', 'u1', null, 'sdk-ts', '2026-09-28T10:00:00.000Z')]);
    const fs = await serviceWithOwnPid();
    const exitAt = new Date(Date.now() - 1_000).toISOString(); // MAWS's process exited a second ago
    expect(fs.heldElsewhere(A1, exitAt)).toBe(false);
    child = spawn('/bin/sleep', ['30'], { stdio: 'ignore' });
    const pid = child.pid!;
    await fixture.addRegistryRecord(pid, { sessionId: S1, kind: 'interactive', entrypoint: 'cli', cwd: '/work/a', startedAt: Date.now() });
    await fs.holdersNow({ sessionIds: [S1], directories: null });
    expect(fs.heldElsewhere(A1, exitAt)).toBe(true);
    child.kill('SIGKILL');
    await fixture.removeRegistryRecord(pid);
    await fs.holdersNow({ sessionIds: [S1], directories: null });
    expect(fs.heldElsewhere(A1, null)).toBe(false);
    expect(fs.heldElsewhere(A1, exitAt)).toBe(true); // it held the session after that exit
    expect(fs.heldElsewhere(A1, new Date(Date.now() + 60_000).toISOString())).toBe(false); // an exit after it left
  });

  // X-168: a terminal session whose turn ended, its process then gone, and no exit in its transcript.
  it("a terminal session's follow supplies one process.exited when its process goes, and another when a resumed one goes", async () => {
    const at = (s: number) => `2026-09-28T10:00:0${s}.000Z`;
    const ended = (uuid: string, parentUuid: string, s: number) => JSON.stringify({ type: 'system', subtype: 'turn_duration', uuid, parentUuid, durationMs: 5, cwd: '/work/a', entrypoint: 'cli', timestamp: at(s) });
    const path = await fixture.addTranscript('/work/a', S1, [record('user', 'u1', null, 'cli', at(0)), record('assistant', 'a1', 'u1', 'cli', at(1)), ended('d1', 'a1', 2)]);
    service = new FsService({
      paths: fixture.paths,
      emit: (name, payload) => {
        const checked = validateEventPayload(name, payload);
        if (!checked.ok) throw new Error(`invalid ${name}: ${JSON.stringify(checked.issues)}`);
        emitted.push({ name, payload } as Emitted);
        return true;
      },
    });
    await service.start();
    await service.scan([]);
    await service.bind([{ sessionId: S1, appSessionId: A1 }]);
    const exits = () => batches().filter((e) => e.kind === 'process.exited');
    const terminal = async () => {
      child = spawn('/bin/sleep', ['30'], { stdio: 'ignore' });
      await fixture.addRegistryRecord(child.pid!, { sessionId: S1, kind: 'interactive', entrypoint: 'cli', cwd: '/work/a', startedAt: Date.now() });
      await service!.holdersNow({ sessionIds: [S1], directories: null });
      return child.pid!;
    };
    const first = await terminal();
    await service.eventsSnapshot(A1, null); // a pane follows the session while its terminal runs
    await settled();
    expect(exits()).toEqual([]);

    child!.kill('SIGKILL');
    await fixture.removeRegistryRecord(first);
    await expect.poll(() => exits().length, { timeout: 3_000, interval: 10 }).toBe(1);
    expect(exits()[0]).toMatchObject({ id: `session:${S1}:exited`, at: at(2), reason: 'unknown', seq: null, agentId: null });

    const second = await terminal(); // resumed in a terminal, it works again
    await fixture.appendLines(path, [record('user', 'u2', 'd1', 'cli', at(5)), record('assistant', 'a2', 'u2', 'cli', at(6)), ended('d2', 'a2', 7)]);
    await expect.poll(() => batches().some((e) => e.kind === 'turn.ended' && e.at === at(7)), { timeout: 3_000, interval: 10 }).toBe(true);
    expect(exits()).toHaveLength(1);
    child!.kill('SIGKILL');
    await fixture.removeRegistryRecord(second);
    await expect.poll(() => exits().length, { timeout: 3_000, interval: 10 }).toBe(2);
    expect(exits()[1]).toMatchObject({ id: `session:${S1}:exited@2`, at: at(7), reason: 'unknown', seq: null });
  });
});
