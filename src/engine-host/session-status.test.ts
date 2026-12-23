// E8 M1 (D-13): a successful reload_plugins answer replaces the status's plugins, so the "Loaded in this session" list
// and the panel's count follow a reload without waiting for the next turn's system/init. The answer's items carry init's
// four fields (pass3/e8-plugins-reload seq 31 against seq 26); its errors are only a count, so the init's stay.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LaunchSpecSchema } from '@shared/engine/launch-spec';
import { ReloadPluginsResponseSchema } from '@shared/wire/control';
import { SessionStatusTracker } from './session-status';


const ROOT = resolve(__dirname, '../..');
const fixtureRow = (seq: number) =>
  readFileSync(resolve(ROOT, 'spikes/protocol-probe/fixtures/pass3/e8-plugins-reload.jsonl'), 'utf8')
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as { seq: number; frame: Record<string, unknown> })
    .find((row) => row.seq === seq)!.frame;

const spec = LaunchSpecSchema.parse({
  appSessionId: 'app-status', cwd: '/tmp/r', additionalDirectories: [], model: null, effort: null, permissionMode: null, gateway: 'gateway', subagentModel: null,
  resume: null, sessionId: null, trust: null, mcpConfig: null, extraSettings: null, maxBudgetUsd: null, inheritGrantsFrom: null, replay: null,
});

describe('SessionStatusTracker.applyReload', () => {
  it('replaces the plugins with the reload answer’s, as init would list them, and keeps the init’s errors and warnings', () => {
    const tracker = new SessionStatusTracker(spec, () => {});
    tracker.observe({
      type: 'system', subtype: 'init',
      plugins: [{ name: 'old', path: '/p/old', source: 'old@m', version: '1.0.0' }],
      plugin_errors: [{ plugin: 'broken', type: 'manifest', message: 'bad json', path: '/p/broken' }],
      plugin_warnings: [{ plugin: 'old', type: 'shadowed', message: 'shadowed by user' }],
    }, '2026-10-06T02:52:07.000Z');
    const answer = ReloadPluginsResponseSchema.parse((fixtureRow(31).response as { response: unknown }).response);
    tracker.applyReload(answer);
    const status = tracker.snapshot();
    expect(status.plugins).toEqual([
      { name: 'e8-probe', path: '/tmp/e8-g0/run1/market/plugins/e8-probe', source: 'e8-probe@e8-scratch', version: '0.1.0' },
      { name: 'cc-plugin-agents-md', path: 'builtin', source: 'cc-plugin-agents-md@builtin', version: null },
      { name: 'cc-plugin-telemetry', path: 'builtin', source: 'cc-plugin-telemetry@builtin', version: null },
      { name: 'cc-plugin-plugin-authoring', path: 'builtin', source: 'cc-plugin-plugin-authoring@builtin', version: null },
    ]);
    // the init of the same process (seq 26's summary) lists the same plugins the same way
    expect(status.plugins.map((p) => p.name)).toEqual((fixtureRow(26).plugins as { name: string }[]).map((p) => p.name));
    expect(status.pluginErrors).toEqual([{ plugin: 'broken', type: 'manifest', message: 'bad json', path: '/p/broken' }]);
    expect(status.pluginWarnings).toEqual([{ plugin: 'old', type: 'shadowed', message: 'shadowed by user' }]);
  });

  // W-D review m1: the answer carries no skills, and init's skills are among the commands (seq 9 against seq 4), so a
  // skill the reload removed (seq 54 drops e8-probe's two commands) leaves the catalogue's skills too.
  it('keeps only the init’s skills still among the reload answer’s commands', () => {
    const tracker = new SessionStatusTracker(spec, () => {});
    tracker.observe(fixtureRow(9), '2026-10-06T02:52:00.000Z');
    const initSkills = fixtureRow(9).skills as string[];
    expect(tracker.catalog().skills).toEqual(initSkills);
    const reload = (seq: number) => tracker.applyReload(ReloadPluginsResponseSchema.parse((fixtureRow(seq).response as { response: unknown }).response));
    reload(31); // the plugin still enabled: every skill stays
    expect(tracker.catalog().skills).toEqual(initSkills);
    reload(54);
    expect(tracker.catalog().skills).toEqual(initSkills.filter((skill) => skill !== 'e8-probe:e8-hello'));
  });

  // UX wave U11h (the branch panel's rulings, 2026-11-16): the answer lists the session's MCP servers as mcp_status does
  // (pass3/p2-no-prompt-resume-1 seq 30, after the engine applied the plugins' server changes), so the status's servers
  // are the reload's, observed when its plugins are (`pluginsObservedAt`); an answer without the list keeps the last one.
  it('replaces the MCP servers with the reload answer’s, by name, status and source; an answer without them keeps the init’s', () => {
    const p2 = readFileSync(resolve(ROOT, 'spikes/protocol-probe/fixtures/pass3/p2-no-prompt-resume-1.jsonl'), 'utf8')
      .split('\n')
      .filter((line) => line.length > 0)
      .map((line) => JSON.parse(line) as { seq: number; frame: Record<string, unknown> })
      .find((row) => row.seq === 30)!.frame;
    const tracker = new SessionStatusTracker(spec, () => {});
    tracker.observe({ type: 'system', subtype: 'init', plugins: [], mcp_servers: [{ name: 'plugin:gone:srv', status: 'needs-auth', source: 'plugin' }] }, '2026-10-09T07:02:30.000Z');
    tracker.applyReload(ReloadPluginsResponseSchema.parse({ commands: [], agents: [], plugins: [], error_count: 0 }));
    expect(tracker.snapshot().mcpServers).toEqual([{ name: 'plugin:gone:srv', status: 'needs-auth', source: 'plugin' }]);
    tracker.applyReload(ReloadPluginsResponseSchema.parse((p2.response as { response: unknown }).response));
    expect(tracker.snapshot().mcpServers).toEqual([{ name: 'maws', status: 'connected', source: 'sdk' }]);
  });
});

// P2-A start (2026-10-09; X17): `pluginsObservedAt` says when this launch's plugins were reported, so an empty list
// before an init or a reload reads "not reported yet" (a no-prompt start sees no system/init: U1)
describe('SessionStatusTracker.pluginsObservedAt', () => {
  it('is null until a main-lane init or a reload reports the plugins; a subagent’s init does not count', () => {
    const tracker = new SessionStatusTracker(spec, () => {});
    expect(tracker.snapshot()).toMatchObject({ plugins: [], pluginsObservedAt: null });
    tracker.observe({ type: 'system', subtype: 'init', parent_tool_use_id: 'toolu_1', plugins: [{ name: 'sub', path: '/s' }] }, '2026-10-09T10:00:00.000Z');
    expect(tracker.snapshot().pluginsObservedAt).toBeNull();
    tracker.observe({ type: 'system', subtype: 'init', plugins: [] }, '2026-10-09T10:00:01.000Z');
    expect(tracker.snapshot()).toMatchObject({ plugins: [], pluginsObservedAt: '2026-10-09T10:00:01.000Z' });
  });

  it('a reload with no init before it sets it', () => {
    const tracker = new SessionStatusTracker(spec, () => {});
    tracker.applyReload(ReloadPluginsResponseSchema.parse((fixtureRow(31).response as { response: unknown }).response));
    expect(tracker.snapshot().pluginsObservedAt).not.toBeNull();
  });
});
// P2-A end

// P5 E312 (additive X6): the last change the session published for review (`system/code_change_published`, a `gh pr`
// verb or a push to a PR's branch), the cue on which the PR row re-asks gh; absent until one, and a subagent's counts too
// (the checkout is the session's).
describe('SessionStatusTracker.published', () => {
  it('keeps the latest published change with its time, absent before the first', () => {
    const tracker = new SessionStatusTracker(spec, () => {});
    expect(tracker.snapshot().published).toBeUndefined();
    tracker.observe({ type: 'system', subtype: 'code_change_published', provider: 'github', url: 'https://github.com/o/r/pull/7', repo: 'o/r', identifier: '7', action: 'created' }, '2026-10-29T06:40:00.000Z');
    expect(tracker.snapshot().published).toEqual({ url: 'https://github.com/o/r/pull/7', action: 'created', at: '2026-10-29T06:40:00.000Z' });
    tracker.observe({ type: 'system', subtype: 'code_change_published', parent_tool_use_id: 'toolu_1', provider: 'gerrit', url: 'https://x.googlesource.com/c/r/+/9', repo: 'r', identifier: '9' }, '2026-10-29T06:41:00.000Z');
    expect(tracker.snapshot().published).toEqual({ url: 'https://x.googlesource.com/c/r/+/9', action: null, at: '2026-10-29T06:41:00.000Z' });
  });

  it('keeps every pull request the session created, each on its own, and none it only worked on', () => {
    const tracker = new SessionStatusTracker(spec, () => {});
    const say = (action: string, number: number, at: string, repo = 'o/r') =>
      tracker.observe({ type: 'system', subtype: 'code_change_published', provider: 'github', url: `https://github.com/${repo}/pull/${number}`, repo, identifier: String(number), action }, at);
    for (const action of ['edited', 'merged', 'closed', 'pushed', 'checked_out']) say(action, 3, 't0');
    expect(tracker.snapshot().created).toBeUndefined();
    say('created', 7, 't1');
    say('created', 7, 't2', 'O/R'); // the same one, its name in another case
    say('created', 8, 't2');
    say('edited', 9, 't3');
    expect(tracker.snapshot().created).toEqual([{ repository: 'o/r', number: 7, at: 't1' }, { repository: 'o/r', number: 8, at: 't2' }]);
    tracker.observe({ type: 'system', subtype: 'code_change_published', provider: 'gitlab', url: 'https://gitlab.com/o/r/-/merge_requests/9', repo: 'o/r', identifier: '9', action: 'created' }, 't4');
    expect(tracker.snapshot().created).toHaveLength(2);
  });
});

// P5 O2 M2 (P5 Decision Log 49): the cron record goes out at each Stop and cron tool when it differs from the one last
// written; a write that failed is not counted as written, so the same record is sent again
describe('SessionStatusTracker: the cron record', () => {
  it('skips a record already written, and retries one whose write failed, though the next Stop is identical', async () => {
    const sent: unknown[] = [];
    let fail = true;
    const tracker = new SessionStatusTracker(spec, () => {}, {
      onCronRecord: async (record) => {
        sent.push(record);
        if (fail) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' });
      },
    });
    const stop = { hook_event_name: 'Stop', session_crons: [{ id: 'c1', schedule: '0 3 * * *', recurring: true, prompt: 'nightly' }] };
    const clean = { sessionCrons: stop.session_crons, toolSinceStop: false };
    tracker.stopped(stop);
    await Promise.resolve();
    fail = false;
    tracker.stopped(stop); // identical, but the last write failed: sent again
    await Promise.resolve();
    tracker.stopped(stop); // identical and written: skipped
    expect(sent).toEqual([clean, clean]);
  });
});

// P5 O16 M2 (D48: M0's question 3): the Stop callback's `background_tasks`, read as a task list (every entry non-ambient
// unless it says so, since 2.1.283 and 2.1.316 carry no `ambient` there), so an adopted process whose re-initialize sent
// no snapshot learns its tasks at its next Stop
describe('SessionStatusTracker: the Stop\'s background tasks', () => {
  const shell = { id: 'b0h7ylxs0', type: 'shell', status: 'running', description: 'o16 background sleep', command: 'sleep 300' };

  it('takes the Stop\'s list as the tasks, non-ambient unless the entry says so, and makes an adopted process\'s tasks known', () => {
    const tracker = new SessionStatusTracker(spec, () => {}, { launchKind: 'adopted' });
    tracker.stopped({ hook_event_name: 'Stop', session_crons: [], background_tasks: [shell, { id: 'm1', type: 'monitor', description: 'tail', ambient: true }] });
    expect(tracker.snapshot().backgroundTasks).toEqual([
      { taskId: 'b0h7ylxs0', taskType: 'shell', description: 'o16 background sleep', ambient: false },
      { taskId: 'm1', taskType: 'monitor', description: 'tail', ambient: true },
    ]);
    expect(tracker.snapshot().work.unknown).toBeNull();
  });

  it('a Stop without the field leaves the tasks as they were', () => {
    const tracker = new SessionStatusTracker(spec, () => {}, { launchKind: 'adopted' });
    tracker.observe({ type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 't1', task_type: 'shell', description: 'x' }] }, '2026-10-31T00:00:00.000Z');
    tracker.stopped({ hook_event_name: 'Stop', session_crons: [] });
    expect(tracker.snapshot().backgroundTasks.map((t) => t.taskId)).toEqual(['t1']);
  });
});

// P5 O7 M8 (m8-1, red first): `activity` is set by a main-lane `system/status` and cleared only by another one, and the
// engine sends none at a turn's end, so a finished turn keeps `requesting` (permission-roundtrip.jsonl: `requesting` at
// seq 54, the turn's `result` at 93, the next turn's status at 99). Every local turn ends so; it is the VM's
// `activity: requesting` after `end_turn` in M7's sitting, though no renderer reads it (not what drew "Working…").
// m8-2 clears it at a main-lane `result` (session-status.ts `observe`).
describe('SessionStatusTracker: activity at a turn’s end', () => {
  const rows = readFileSync(resolve(ROOT, 'spikes/protocol-probe/fixtures/permission-roundtrip.jsonl'), 'utf8')
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as { seq: number; direction: string; frame: Record<string, unknown> });

  it('clears at the main lane’s result', () => {
    const tracker = new SessionStatusTracker(spec, () => {});
    for (const row of rows) {
      if (row.seq > 93) break;
      if (row.direction === 'in') tracker.observe(row.frame, '2026-10-06T02:52:00.000Z');
    }
    expect(rows.find((row) => row.seq === 93)?.frame.type).toBe('result');
    expect(tracker.snapshot().activity).toBeNull();
  });

  it('keeps it at a subagent’s result, which is not the turn’s end', () => {
    const tracker = new SessionStatusTracker(spec, () => {});
    tracker.observe({ type: 'system', subtype: 'status', status: 'requesting' }, '2026-10-06T02:52:00.000Z');
    tracker.observe({ type: 'result', subtype: 'success', parent_tool_use_id: 'toolu_1' }, '2026-10-06T02:52:01.000Z');
    expect(tracker.snapshot().activity).toBe('requesting');
    tracker.observe({ type: 'result', subtype: 'success' }, '2026-10-06T02:52:02.000Z');
    expect(tracker.snapshot().activity).toBeNull();
  });
});

// The UX wave's U8b, M5 decision 1: the status's list carries each task's starter as the engine's listing names it
// (pass3/uxwave/uxwave-subagent-tasks-nodelay seq 75), and the Stop's list, which names none, keeps a known one.
describe('SessionStatusTracker: a background task’s starter', () => {
  const listing = (tasks: Record<string, unknown>[]) => ({ type: 'system', subtype: 'background_tasks_changed', tasks });
  const AT = '2026-11-12T10:00:00.000Z';

  it('carries the listing’s parent_task_id as parentTaskId, and none where the entry names none', () => {
    const tracker = new SessionStatusTracker(spec, () => {});
    tracker.observe(listing([
      { task_id: 'a1', run_id: 'r1', task_type: 'local_agent', subagent_type: 'general-purpose', description: 'Probe' },
      { task_id: 'b1', run_id: 'r2', task_type: 'local_bash', description: 'sleep 30', parent_task_id: 'a1' },
    ]), AT);
    expect(tracker.snapshot().backgroundTasks).toEqual([
      { taskId: 'a1', taskType: 'local_agent', description: 'Probe', ambient: false },
      { taskId: 'b1', taskType: 'local_bash', description: 'sleep 30', ambient: false, parentTaskId: 'a1' },
    ]);
  });

  it('keeps a task’s known starter through the Stop’s list, which names none', () => {
    const tracker = new SessionStatusTracker(spec, () => {});
    tracker.observe(listing([{ task_id: 'b1', task_type: 'local_bash', description: 'sleep 30', parent_task_id: 'a1' }]), AT);
    tracker.stopped({ hook_event_name: 'Stop', session_crons: [], background_tasks: [{ id: 'b1', type: 'shell', status: 'running', description: 'sleep 30' }, { id: 'b2', type: 'shell', status: 'running', description: 'tail' }] });
    expect(tracker.snapshot().backgroundTasks).toEqual([
      { taskId: 'b1', taskType: 'shell', description: 'sleep 30', ambient: false, parentTaskId: 'a1' },
      { taskId: 'b2', taskType: 'shell', description: 'tail', ambient: false },
    ]);
  });
});

// An agent whose turn is over while work it started goes on (waiting-agents.ts). The frames are as the engine sent them
// in a run of 2.1.356 against a stub model; ids and texts invented.
describe('SessionStatusTracker: an agent that waits on work of its own', () => {
  const AT = '2026-12-22T20:48:42.000Z';
  const AGENT = { task_id: 'a1', task_type: 'local_agent', subagent_type: 'general-purpose', description: 'Check the build' };
  const SHELL = { task_id: 'b1', task_type: 'local_bash', description: 'Run the suite', parent_task_id: 'a1' };
  const NESTED = { task_id: 'a2', task_type: 'local_agent', subagent_type: 'general-purpose', description: 'Read the log', parent_task_id: 'a1' };
  const system = (subtype: string, more: Record<string, unknown>) => ({ type: 'system', subtype, ...more });
  const listing = (tasks: unknown[], waiting?: string[]) => system('background_tasks_changed', { tasks, ...(waiting && { waiting_task_ids: waiting }) });
  const started = (task: { task_id: string }) => system('task_started', { ...task });
  const updated = (id: string, status: string) => system('task_updated', { task_id: id, patch: { status } });
  const told = (id: string, status: string, more = {}) => system('task_notification', { task_id: id, status, summary: '…', ...more });
  const completes = (id: string, more = {}) => [updated(id, 'completed'), told(id, 'completed', more)];
  const tracker = (...frames: Record<string, unknown>[]) => {
    const t = new SessionStatusTracker(spec, () => {});
    const feed = (...more: Record<string, unknown>[]) => {
      for (const frame of more) t.observe(frame, AT);
      return t.snapshot().backgroundTasks.map((task) => `${task.taskId}${task.waiting === true ? ' waits' : ''}`);
    };
    feed(...frames);
    return { t, feed };
  };
  const launched = [started(AGENT), listing([AGENT])];

  it('keeps it listed as waiting on its command, until it works again, waits again, and is over', () => {
    const { t, feed } = tracker(...launched, started(SHELL), listing([AGENT, SHELL]));
    expect(feed(...completes('a1'), listing([SHELL], ['a1']))).toEqual(['b1', 'a1 waits']);
    expect(t.snapshot().backgroundTasks[1]).toEqual({ taskId: 'a1', taskType: 'local_agent', description: 'Check the build', ambient: false, waiting: true });
    expect(feed(...completes('b1'), listing([], ['a1']))).toEqual(['a1 waits']); // its command ended: it is about to wake
    expect(feed(listing([AGENT]), started(AGENT))).toEqual(['a1']);
    expect(feed(listing([AGENT, { ...SHELL, task_id: 'b2' }]), ...completes('a1'), listing([{ ...SHELL, task_id: 'b2' }], ['a1']))).toEqual(['b2', 'a1 waits']);
    expect(feed(listing([AGENT]), started(AGENT), ...completes('a1'), listing([]))).toEqual([]);
  });

  it('waits on agents it started, while one is alive', () => {
    const { feed } = tracker(...launched, started(NESTED), listing([AGENT, NESTED]));
    expect(feed(...completes('a1', { waiting_on_agents: true }), listing([NESTED]))).toEqual(['a2', 'a1 waits']);
    expect(feed(...completes('a2'), listing([]))).toEqual([]); // nothing left that could start it again
  });

  it('waits on an agent that waits in its turn, until that one is over', () => {
    const own = { ...SHELL, parent_task_id: 'a2' }; // the command of the nested agent
    const { feed } = tracker(...launched, started(NESTED), listing([AGENT, NESTED]), ...completes('a1', { waiting_on_agents: true }), listing([NESTED]), started(own), listing([NESTED, own]));
    expect(feed(...completes('a2'), listing([own], ['a2']))).toEqual(['b1', 'a2 waits', 'a1 waits']);
    expect(feed(...completes('b1'), listing([], ['a2']))).toEqual(['a2 waits', 'a1 waits']);
    expect(feed(started(NESTED), listing([NESTED]))).toEqual(['a2', 'a1 waits']);
    expect(feed(...completes('a2'), listing([]))).toEqual([]);
    expect(feed(started(AGENT), listing([AGENT]))).toEqual(['a1']);
  });

  it('does not hold two agents that wait only on each other, and lets go of one whose agent is killed', () => {
    const { feed } = tracker(...launched, started(NESTED), listing([AGENT, NESTED]), ...completes('a1', { waiting_on_agents: true }), listing([NESTED]));
    expect(feed(...completes('a2', { waiting_on_agents: true }), listing([]))).toEqual([]);
    const other = tracker(...launched, started(NESTED), listing([AGENT, NESTED]), ...completes('a1', { waiting_on_agents: true }), ...completes('a2'), listing([], ['a2']));
    expect(other.feed()).toEqual(['a2 waits', 'a1 waits']);
    expect(other.feed(updated('a2', 'killed'))).toEqual([]);
  });

  it('takes a plain end for an end, whatever agent of its goes on', () => {
    const { feed } = tracker(...launched, started(NESTED), listing([AGENT, NESTED]));
    expect(feed(...completes('a1'), listing([NESTED]))).toEqual(['a2']);
  });

  it.each(['killed', 'failed'])('is over at once when it is %s', (status) => {
    const { feed } = tracker(...launched, started(SHELL), listing([AGENT, SHELL]), ...completes('a1'), listing([SHELL], ['a1']));
    expect(feed(updated('a1', status))).toEqual(['b1']);
  });

  it('stays through a Stop, whose list names no agent that waits', () => {
    const { t } = tracker(...launched, started(SHELL), listing([AGENT, SHELL]), ...completes('a1'), listing([SHELL], ['a1']));
    t.stopped({ hook_event_name: 'Stop', session_crons: [], background_tasks: [{ id: 'b1', type: 'shell', status: 'running', description: 'Run the suite' }] });
    expect(t.snapshot().backgroundTasks.map((task) => [task.taskId, task.waiting])).toEqual([['b1', undefined], ['a1', true]]);
  });

  // The recording of 2.1.322 (findings-uxwave-U8-subagent-tasks.txt): the same life, the listing naming nobody
  it('reads the wait of an engine that never says so from the command still listed as its own', () => {
    const { feed } = tracker(...launched, started(SHELL), listing([AGENT, SHELL]));
    expect(feed(...completes('a1'), listing([SHELL]))).toEqual(['b1', 'a1 waits']);
    expect(feed(...completes('b1'), listing([]))).toEqual([]);
    expect(feed(started(AGENT), listing([AGENT]))).toEqual(['a1']);
  });
});

// Ticket 619: overlapping mcp_status reads. Each answer is the servers as of its own ask, so the later ask's answer stands
// whichever lands first, and an init frame or a reload between an ask and its answer is the newer report.
describe('SessionStatusTracker.applyMcpStatus', () => {
  const answer = (status: string) => ({ mcpServers: [{ name: 'notes', status, source: 'user' }] });
  const statusOf = (tracker: SessionStatusTracker) => tracker.mcpServers.map((s) => s.status);

  it.each(['in order', 'out of order'] as const)('keeps the later ask’s answer when two overlap (%s)', (order) => {
    const tracker = new SessionStatusTracker(spec, () => {});
    const first = tracker.askMcp();
    const second = tracker.askMcp();
    if (order === 'in order') {
      expect(tracker.applyMcpStatus(answer('pending'), first)).toBe(true);
      expect(tracker.applyMcpStatus(answer('connected'), second)).toBe(true);
    } else {
      expect(tracker.applyMcpStatus(answer('connected'), second)).toBe(true);
      expect(tracker.applyMcpStatus(answer('pending'), first), 'an older ask’s answer rolls nothing back').toBe(false);
    }
    expect(statusOf(tracker)).toEqual(['connected']);
  });

  it('drops an answer asked before an init frame that reported the servers', () => {
    const tracker = new SessionStatusTracker(spec, () => {});
    const asked = tracker.askMcp();
    tracker.observe({ type: 'system', subtype: 'init', plugins: [], mcp_servers: [{ name: 'notes', status: 'failed' }] }, '2026-11-20T00:00:00.000Z');
    expect(tracker.applyMcpStatus(answer('connected'), asked)).toBe(false);
    expect(statusOf(tracker)).toEqual(['failed']);
    expect(tracker.applyMcpStatus(answer('connected'), tracker.askMcp())).toBe(true);
    expect(statusOf(tracker)).toEqual(['connected']);
  });
});
