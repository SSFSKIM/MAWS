// The question sheet's C5, M4 (docs/doperpowers/plans/2026-11-27-question-sheet-c5-maws-run.md §W, the start's step c;
// regression row A12): a session with no process that MAWS ran last, answered from outside, on a spine loaded by events
// alone, where the engine host's build does not list `engine.questionSheet`. `mawsd` runs in this process with the
// product's options (src/mawsd/index.ts), its spine the services entry over a scratch profile, its engine host a stand-in
// on the real socket layer whose welcome lists every capability but that one (test/support/mawsd-scene.ts), parked once
// asked to exit when idle. The session and its sheet are test/support/sheet-session.ts's. process-spine.test.ts holds the
// same scene's other cases over the built engine host, which lists the capability.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, onTestFailed, vi } from 'vitest';
import { OWN_ENTRYPOINT } from '@shared/engine/entrypoint';
import { ENGINE_QUESTION_SHEET_CAPABILITY, PEER_CAPABILITIES } from '@shared/host/socket-protocol';
import { MawsdScene, sleep, until } from '../../test/support/mawsd-scene';
import { answerFromOutside, seedSheetSession } from '../../test/support/sheet-session';

// The login shell, as the spine captures it at each load: the scratch one, so no test reads this machine's home
let loginShell: Record<string, string> = {};
vi.mock('@shared/host/shell-env', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@shared/host/shell-env')>();
  return { ...actual, captureShellEnvironment: async () => ({ ...loginShell }) };
});

const IDLE_MS = 1_500; // the park clock's idle time, as the spine's host.configure sets it (MAWS_E2E_SUPERVISOR_IDLE_MS)
const SETTLE_MS = 3_000; // past the sheet service's notice of an answer and the teller's pass over it
const OLDER_HOST = `[sheet teller] the engine host does not list ${ENGINE_QUESTION_SHEET_CAPABILITY}; nothing is launched for the sheet, and it is not woken for it again`;
const WANTS = /^\[spine\] the sheet wants the engine host, which is /;

let scene: MawsdScene;
let lines: string[]; // the spine's own lines (its console, in this process)

beforeEach(() => {
  scene = new MawsdScene('maws-so-');
  // a build without the capability; it holds no row, so asked to exit when idle it exits
  scene.engineSpawn = { capabilities: PEER_CAPABILITIES.engineHost.filter((capability) => capability !== ENGINE_QUESTION_SHEET_CAPABILITY), onExitIdle: (host) => void host.die(), answers: { 'engine.ping': () => ({ pid: 1, uptimeMs: 1, hostVersion: 'stand-in' }) } };
  lines = [];
  onTestFailed(() => void process.stdout.write(`--- mawsd's log\n${scene.logs.join('\n')}\n--- the spine's lines\n${lines.join('\n')}\n`));
  for (const method of ['log', 'info', 'warn', 'error'] as const) vi.spyOn(console, method).mockImplementation((...args: unknown[]) => void lines.push(args.map(String).join(' ')));
});

afterEach(async () => {
  await scene.dispose();
  vi.restoreAllMocks();
});

describe('a parked engine host of a build without engine.questionSheet (§W, the start’s step c; A12)', () => {
  it('is started once for an answer, launches nothing, and a second answer does not start it again', async () => {
    const config = join(scene.root, 'claude-config');
    const { appSessionId, home } = seedSheetSession({ scratch: scene.root, profile: scene.root, config }, OWN_ENTRYPOINT);
    mkdirSync(join(scene.root, 'home'), { recursive: true });
    loginShell = { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: join(scene.root, 'home'), SMINOS_HOME: home, CLAUDE_CONFIG_DIR: config };
    const daemon = await scene.start({
      permanentClient: true,
      claimSpine: true,
      spine: { load: () => import('../services/entry'), wakeOnEvents: true },
      env: { MAWS_USER_DATA: scene.root, ...loginShell, MAWS_E2E: '1', MAWS_E2E_SUPERVISOR_IDLE_MS: String(IDLE_MS), MAWS_SPINE_QUIET_MS: '600000' /* the spine stays loaded */ },
    });
    await scene.app('machine', { capabilities: [] }); // a client that stays (a CLI's), so the private daemon does not exit with both hosts parked

    // the spine loaded by a session's events alone, then the host parked: no reason of the spine's own to wake it
    daemon.hosts.wake('engine-host');
    await until(() => scene.engines.length === 1 && scene.lastEngine().emitRaw('session.eventBatch', { appSessionId: 'app-elsewhere', events: [] }), 5_000, 'a session’s events to the daemon');
    await until(() => scene.logs.some((line) => /^\[spine\] loaded in \d+ ms$/.test(line)), 10_000, 'the spine loaded by the events');
    await until(() => daemon.hosts.parked('engine-host'), IDLE_MS + 10_000, 'the engine host parked');
    expect(scene.spawn).toHaveBeenCalledTimes(1);

    // the answer: the load becomes wanted and the host is started, once; its welcome lacks the capability, so the
    // start stops there: no table, no acquisition
    answerFromOutside(home, 'page-c5m4older01');
    await until(() => lines.includes(OLDER_HOST), 15_000, 'the teller’s word of the older host');
    expect(scene.spawn).toHaveBeenCalledTimes(2);
    expect(scene.logs.filter((line) => WANTS.test(line))).toHaveLength(1);
    const woken = scene.lastEngine();
    expect(woken.supervisor.peer()).not.toBeNull(); // welcomed
    await until(() => daemon.hosts.parked('engine-host'), IDLE_MS + 10_000, 'the woken host parked again');

    // a second answer, queued in the inbox: a change of the record, and a key no start was spent for
    answerFromOutside(home, 'page-c5m4older02');
    await sleep(SETTLE_MS);
    expect(scene.spawn).toHaveBeenCalledTimes(2);
    expect(daemon.hosts.parked('engine-host')).toBe(true);
    expect(scene.logs.filter((line) => WANTS.test(line))).toHaveLength(1);
    expect(lines.filter((line) => line === OLDER_HOST)).toHaveLength(1);
    expect(scene.engines.flatMap((engine) => engine.named('engine.sheetOwed'))).toEqual([]); // no host was told a table
    expect(lines.filter((line) => line.startsWith('[sessions] acquire'))).toEqual([]); // nothing launched
    expect(lines.filter((line) => line.startsWith(`[sheet teller] ${appSessionId}`))).toEqual([]);
    expect(scene.logs.filter((line) => line.startsWith('[spine] loading'))).toEqual(['[spine] loading (event)']);
  }, 60_000);
});
