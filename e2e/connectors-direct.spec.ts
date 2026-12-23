// P3-HD's direct-route group (`pnpm e2e:connectors-direct`, MAWS_CONNECTORS_DIRECT_E2E=1; the spec skips itself
// otherwise, so `pnpm e2e` is unchanged). docs/doperpowers/plans/2026-10-17-p3-hd-direct-route.md, M1; P3 co-work
// Decision Log 98 (1)-(3) and (9), with P3-HD's settings ruling (branch B, literal entries only) and local-scope key, both
// from run 39007800364 (e2e/fixtures/connectors-direct/run-39007800364). M1's cases are the no-model scratch-source probe: the
// installed engine launched as MAWS launches it under a scratch HOME and config home (support/connector-direct-probe.ts),
// its real mcp_status answers observed by route D's cache (src/engine-host/connectors/provenance.ts), and what that cache
// would hand MAWS's own instance compared with the instance the engine actually started from the same file (the
// fixture's start log). No owner configuration is read, no model is called, no tool is called. Every listener is
// 127.0.0.1. Each expectation below is what the 2.1.300 readable bundle says the engine does; a different observation
// fails the case, and the wire and the sources summary it printed are the evidence.
//   sources: user and local (outside a repository) entries from a CLAUDE_CONFIG_DIR admitted as the engine ran them
//          (PATH, cwd, argv, env, the SDK-minimal keys, H's fingerprint, an HTTP header as sent); a referencing entry
//          unattested; project and dynamic entries never direct. No engine here is ever configured with a resource that
//          advertises authorization (Decision Log 23): the needs-auth bootstrap is proven on the retained real reports
//          of runs 39007800364 and 39011899461 (src/engine-host/connectors/retained-needs-auth.test.ts).
//   git root: the `projects` key the engine reads in a repository's child directory (the root's), and route D's local
//          source from it, run as the engine ran it.
// Reference, settings, worktree, contradiction and home-file rules are provenance.test.ts's, source-entry.test.ts's and
// local-key.test.ts's.
// P3-HD M4's disconnect scene is the built app (support/connector-scene.ts), with no host or route double:
//   disconnect: the owner starts a session (no message, no model), allows a page's read, the page reads through the
//          engine; the engine is stopped and the page's next refresh reads through MAWS's own stdio instance (route D,
//          via direct, no session, no engine started) and, with no call left, the idle bound ends that instance; a second
//          instance is held with a call pending (the fixture answers nothing), and killing
//          that scratch main ends every member (wrapper, EOF-ignoring grandchild, server) within 5 s while the detached
//          host stays up: only the host's client-gone cleanup can, as the pending call's lease forbids the idle close.
//          P5 O4 M2 (D10): the host's connector client is the connectors' process, main on the embedded shape and the
//          profile's `mawsd` on the daemon shape (it lists `host.connectors`), so it is that process which is killed.
// P3-HD M2's transport scene, with no engine and no artifact grant (the connections themselves are direct-client.test.ts's
// and direct-stdio.test.ts's):
//   transport host death: a stand-in host starts the same plan and is SIGKILLed; the lifeline alone ends the group.
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'; // P3-F (scalpel-4#2): ChildProcess
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path'; // P3-F W-PKG: resolve
import { test, expect, type TestInfo } from '@playwright/test';
import type { LaunchSpec } from '@shared/engine/launch-spec';
import type { McpStatusResponse } from '@shared/wire/control';
import { ConnectorStatusCache } from '../src/engine-host/connectors/provenance';
import { connectorToolState } from '../src/engine-host/connectors/status';
import { stdioSpawnPlan } from '../src/engine-host/connectors/direct-stdio';
import { SERVERS_COPY as S } from '../src/renderer/src/tools/artifacts/viewers/connectors/copy';
import { PROBE_ARG, PROBE_VALUE, probeLayout, readLog, startHttpFixture, startProbeEngine, stdioEntry, type ProbeEngine, type ProbeLayout } from './support/connector-direct-probe';
import { alive, DIRECT_HOST, until, wrappedLaunch, wrapperPids, writeWrapper } from './support/connector-direct-transport';
import { invoke as appInvoke, SERVER, TOOL, TOOL_NAME, value as appValue, WATCH_MS, withScene, type ConnectorScene } from './support/connector-scene';
import { expectNoForbiddenFrames, expectQuietJournals, holdFileOf, newMembers, Refreshes, serverConnected, serverRow, sessionJournals, sessionMeta, wrappedServer } from './support/connector-direct-scene';
import { connectorsPid } from './support/connector-direct-oauth'; // P5 O4 M2
import { blankResumeStartupRejection, boundedAcquire, isBlankResume, journalFrameShapes } from './support/connector-direct-checks';
import { allow, evidence, grantsOf, printEvidence, shot, stopEngine } from './support/connector-direct-acceptance';
import { ps } from './support/processes';
// P3-F W-PKG start
import { REPO_ROOT } from './support/launch';
import { packagedResolution, productionPin, resolutionProblems, resourcesOf } from './support/packaged-resolution';
// P3-F W-PKG end

// P3-F W-PKG (the tracker's packaged-SDK row): the transition scene is route D's packaged proof too. Under a packaged
// MAWS_E2E_EXECUTABLE (`pnpm e2e:packaged`, the packaged gate's bare set) it alone runs, over the packaged app; every
// other case keeps the direct group's switch.
const DIRECT_GROUP = process.env.MAWS_CONNECTORS_DIRECT_E2E === '1';
const PACKAGED = Boolean(process.env.MAWS_E2E_EXECUTABLE);
const TRANSITION = 'transition:';
test.skip(!DIRECT_GROUP && !PACKAGED, 'the direct-route e2e runs under pnpm e2e:connectors-direct (MAWS_CONNECTORS_DIRECT_E2E=1), and its transition scene under pnpm e2e:packaged');
test.beforeEach(() => test.skip(!DIRECT_GROUP && !test.info().title.startsWith(TRANSITION), 'over the packaged app only the transition scene runs (pnpm e2e:packaged); the rest under pnpm e2e:connectors-direct'));
test.describe.configure({ timeout: 180_000 });

type Reported = { name: string; status: string; scope?: string; source?: string; config?: Record<string, unknown> };
const reported = (status: McpStatusResponse) => status.mcpServers as Reported[];
const named = (status: McpStatusResponse, name: string) => reported(status).find((server) => server.name === name);
const SDK_KEYS = ['HOME', 'LOGNAME', 'PATH', 'SHELL', 'TERM', 'USER'];

async function withEngine<T>(info: TestInfo, label: string, layout: ProbeLayout, options: Parameters<typeof startProbeEngine>[1], run: (engine: ProbeEngine) => Promise<T>): Promise<T> {
  const engine = await startProbeEngine(layout, options);
  try {
    return await run(engine);
  } finally {
    await engine.close();
    const wire = engine.wire();
    await info.attach(`${label}-engine-wire.jsonl`, { body: wire, contentType: 'application/x-ndjson' });
    printEvidence(`${label}/engine-wire.jsonl`, wire);
    info.annotations.push({ type: 'engine', description: engine.version });
  }
}

// What a run found, written before its assertions: names, statuses, scope and source labels, the reported config's field
// names (never its values) and the cache's answer.
async function summarize(info: TestInfo, label: string, cache: ConnectorStatusCache, cwd: string, status: McpStatusResponse): Promise<void> {
  const rows: Record<string, unknown>[] = [];
  for (const server of reported(status)) {
    const answer = await cache.resolveSource(cwd, server.name);
    rows.push({ name: server.name, status: server.status, scope: server.scope ?? null, source: server.source ?? null, configFields: Object.keys(server.config ?? {}).sort(), cache: answer.ok ? { ok: true, scope: answer.source.scope, transport: answer.source.transport, entryPath: answer.source.entryPath.map((part) => (part === cwd ? '<cwd>' : part)) } : answer });
  }
  info.annotations.push({ type: `${label}-sources`, description: JSON.stringify(rows) });
  await evidence(info, `${label}-sources`, rows);
}

const writeJson = (path: string, value: unknown) => writeFileSync(path, JSON.stringify(value, null, 2));
const lastStart = (layout: ProbeLayout, id: string) => readLog(layout).filter((entry) => entry.event === 'start' && entry.server === id).at(-1);

// The instance the engine started from an entry against what the cache would start: argv after the script, cwd, every
// configured env value and the SDK-minimal keys, from the same file under the same launch.
async function expectSameInstance(cache: ConnectorStatusCache, layout: ProbeLayout, engine: ProbeEngine, cwd: string, name: string): Promise<void> {
  const source = await cache.resolveSource(cwd, name);
  expect(source, name).toMatchObject({ ok: true });
  if (!source.ok) return;
  const read = await cache.readEntry(source.source);
  expect(read, name).toMatchObject({ ok: true, entry: { transport: 'stdio' } });
  if (!read.ok || read.entry.transport !== 'stdio') return;
  const entry = read.entry;
  expect(entry.executable, `${name} is found on the launch PATH`).toBe(join(layout.bin, 'probe-node'));
  expect(entry.env.PATH).toBe(engine.env.PATH);
  expect((process.env.PATH ?? '').split(':'), 'the host’s own PATH could not have found it').not.toContain(layout.bin);
  expect(Object.keys(entry.env).filter((key) => !SDK_KEYS.includes(key) && !key.startsWith('MAWS_PROBE_')), 'no inherited key beyond the SDK minimum').toEqual([]);
  expect(entry.cwd).toBe(cwd);
  const started = lastStart(layout, name);
  expect(started, `${name} was started by the engine`).toBeDefined();
  expect(started!.cwd, `${name}'s cwd`).toBe(cwd);
  expect(started!.argv, `${name}'s arguments`).toEqual(entry.args.slice(1));
  expect(Object.fromEntries(Object.entries(entry.env).filter(([key]) => key.startsWith('MAWS_PROBE_'))), `${name}'s configured env`).toEqual(started!.env);
  expect(Object.fromEntries(Object.entries(entry.env).filter(([key]) => SDK_KEYS.includes(key))), `${name}'s SDK-minimal keys`).toEqual(started!.sdk);
}

test('sources: user and local entries are admitted as the engine ran them; referencing, project and dynamic entries never direct', async () => {
  const info = test.info();
  const layout = probeLayout();
  const http = await startHttpFixture(layout, 'userhttp');
  try {
    writeJson(join(layout.config, '.claude.json'), {
      hasCompletedOnboarding: true,
      mcpServers: {
        usertoy: stdioEntry(layout, 'usertoy', { args: ['--literal', 'value'] }),
        userref: stdioEntry(layout, 'userref', { args: ['--arg', '${XDG_MAWS_PROBE_ARG}'] }),
        userhttp: { type: 'http', url: http.url, headers: { 'X-Probe-Header': PROBE_VALUE } },
      },
      projects: { [layout.project]: { hasTrustDialogAccepted: true, mcpServers: { localtoy: stdioEntry(layout, 'localtoy') } } },
    });
    writeJson(join(layout.project, '.mcp.json'), { mcpServers: { projtoy: stdioEntry(layout, 'projtoy') } });
    await withEngine(info, 'sources', layout, { cwd: layout.project, configDir: true, dynamic: { mcpServers: { dyntoy: stdioEntry(layout, 'dyntoy') } } }, async (engine) => {
      const status = await engine.settled();
      const cache = new ConnectorStatusCache();
      cache.observe(cache.begin(engine.context), status);
      await summarize(info, 'sources', cache, layout.project, status);

      expect(named(status, 'usertoy'), 'usertoy').toMatchObject({ status: 'connected', scope: 'user' });
      const ready = connectorToolState(status, 'usertoy', 'rows');
      const resolved = await cache.resolve(layout.project, 'usertoy', 'rows');
      expect(resolved).toMatchObject({ ok: true, source: { scope: 'user', path: join(layout.config, '.claude.json') }, tool: { readOnly: true } });
      expect(ready.ready && resolved.ok && resolved.tool.fingerprint === ready.fingerprint, "H's fingerprint on both routes").toBe(true);
      await expectSameInstance(cache, layout, engine, layout.project, 'usertoy');

      expect(named(status, 'userhttp'), 'userhttp').toMatchObject({ status: 'connected', scope: 'user' });
      const httpSource = await cache.resolve(layout.project, 'userhttp', 'rows');
      expect(httpSource).toMatchObject({ ok: true, source: { transport: 'http', url: http.url } });
      const httpReady = connectorToolState(status, 'userhttp', 'rows');
      expect(httpReady.ready && httpSource.ok && httpSource.tool.fingerprint === httpReady.fingerprint).toBe(true);
      const sent = readLog(layout).filter((entry) => entry.server === 'userhttp' && entry.event === 'http' && entry.method === 'initialize').map((entry) => entry.probeHeader);
      expect(sent.length, 'the engine initialized the http fixture').toBeGreaterThan(0);
      expect(sent.at(-1)).toBe(PROBE_VALUE);
      if (httpSource.ok) expect(await cache.readEntry(httpSource.source)).toMatchObject({ ok: true, entry: { transport: 'http', headers: { 'X-Probe-Header': sent.at(-1) } } });

      // a reference: the engine reports its expansion; MAWS does not attest it under the literal-only policy
      expect(named(status, 'userref'), 'userref').toMatchObject({ status: 'connected', scope: 'user', config: { args: expect.arrayContaining([PROBE_ARG]) } });
      expect(await cache.resolveSource(layout.project, 'userref')).toEqual({ ok: false, why: 'unattested' });

      expect(named(status, 'localtoy'), 'localtoy').toMatchObject({ status: 'connected', scope: 'local' });
      expect(engine.context.localKey, 'outside a repository the cwd is the key').toEqual({ kind: 'directory', key: layout.project });
      expect(await cache.resolveSource(layout.project, 'localtoy')).toMatchObject({ ok: true, source: { scope: 'local', entryPath: ['projects', layout.project, 'mcpServers', 'localtoy'] } });
      await expectSameInstance(cache, layout, engine, layout.project, 'localtoy');
      expect(named(status, 'projtoy'), 'projtoy').toMatchObject({ status: 'connected', scope: 'project' });
      expect(named(status, 'dyntoy'), 'dyntoy').toMatchObject({ status: 'connected', scope: 'dynamic' });
      for (const name of ['projtoy', 'dyntoy']) expect(await cache.resolveSource(layout.project, name), name).toEqual({ ok: false, why: 'engineOnly' });
      expect(readLog(layout).filter((entry) => entry.method === 'tools/call'), 'nothing here calls a tool').toEqual([]);
    });
  } finally {
    http.close();
    layout.close();
  }
});

test('git root: below a repository’s root the engine reads the root’s projects key, and so does route D', async () => {
  const info = test.info();
  const layout = probeLayout();
  try {
    const repo = join(layout.scratch, 'repo');
    const sub = join(repo, 'sub');
    mkdirSync(sub, { recursive: true });
    execFileSync('git', ['init', '-q', repo], { env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } });
    writeJson(join(layout.config, '.claude.json'), {
      hasCompletedOnboarding: true,
      projects: {
        [repo]: { hasTrustDialogAccepted: true, mcpServers: { rootkey: stdioEntry(layout, 'rootkey') } },
        [sub]: { hasTrustDialogAccepted: true, mcpServers: { childkey: stdioEntry(layout, 'childkey') } },
      },
    });
    await withEngine(info, 'git-child', layout, { cwd: sub, configDir: true }, async (engine) => {
      const status = await engine.settled();
      const cache = new ConnectorStatusCache();
      cache.observe(cache.begin(engine.context), status);
      await summarize(info, 'git-child', cache, sub, status);
      // the bundle's rule (cli.pretty.js:959390-959396): the canonical git root's key, below it too
      expect(named(status, 'rootkey'), 'the repository’s key').toMatchObject({ status: 'connected', scope: 'local' });
      expect(named(status, 'childkey'), 'the child directory’s own key is not read').toBeUndefined();
      expect(lastStart(layout, 'rootkey')?.cwd, 'started in the launch cwd').toBe(sub);
      expect(engine.context.localKey, 'the key captured before the spawn').toEqual({ kind: 'repository', key: repo });
      expect(await cache.resolveSource(sub, 'rootkey'), 'route D’s local source').toMatchObject({ ok: true, source: { scope: 'local', entryPath: ['projects', repo, 'mcpServers', 'rootkey'] } });
      await expectSameInstance(cache, layout, engine, sub, 'rootkey');
    });
  } finally {
    layout.close();
  }
});

// P3-HD M2 start: the transport scene.
test('transport host death: a host killed outright leaves no member of its instance behind', async () => {
  const info = test.info();
  const layout = probeLayout();
  const wrapper = writeWrapper(layout);
  let host: ChildProcess | null = null;
  let started: { server: number; lifeline: number } | null = null;
  try {
    const plan = stdioSpawnPlan(wrappedLaunch(layout, wrapper, 'orphan'));
    const spawned = (host = spawn(process.execPath, [DIRECT_HOST, JSON.stringify({ server: plan.server, lifeline: plan.lifeline(-1) })], { stdio: ['ignore', 'pipe', 'inherit'] }));
    started = await new Promise<{ server: number; lifeline: number }>((resolve, reject) => {
      spawned.stdout!.once('data', (chunk: Buffer) => resolve(JSON.parse(chunk.toString('utf8').split('\n')[0]!) as { server: number; lifeline: number }));
      spawned.once('exit', (code) => reject(new Error(`the stand-in host exited (${code})`)));
    });
    await until(() => readLog(layout).some((entry) => entry.event === 'start') && wrapperPids(wrapper.log).sleepers.length === 1, 10_000);
    const fixture = readLog(layout).find((entry) => entry.event === 'start')!.pid;
    const pids = wrapperPids(wrapper.log);
    expect(pids.wrappers).toEqual([started.server]); // the wrapper is the spawned leader; the fixture is its child
    const members = [started.server, fixture, ...pids.sleepers];
    expect([...members, started.lifeline].every(alive)).toBe(true);
    const killed = Date.now();
    spawned.kill('SIGKILL');
    const lifeline = started.lifeline;
    await until(() => members.every((pid) => !alive(pid)) && !alive(lifeline), 5_000);
    const goneMs = Date.now() - killed;
    await evidence(info, 'transport-host-death', { goneMs, members: members.length });
    expect(goneMs).toBeLessThan(5_000);
  } finally {
    // P3-F (scalpel-4#2): the stand-in host and all it started end on every path. A failed wait or expect left the host
    // alive, and with it the wrapper's group (the wrapper, the fixture server, the bare `sleep 600` no scratch sweep can
    // match) and the lifeline, which acts only on the host's end. Each group (the wrapper and the lifeline lead their
    // own) is signalled whole; after a passing run they are gone already.
    if (host !== null && host.exitCode === null && host.signalCode === null) host.kill('SIGKILL');
    const groups = new Set([...(started ? [started.server, started.lifeline] : []), ...wrapperPids(wrapper.log).wrappers]);
    for (const group of groups) {
      try {
        process.kill(-group, 'SIGKILL');
      } catch {
        // no such group: already gone
      }
    }
    layout.close();
  }
});
// P3-HD M2 end
// P3-HD M4 start
test('disconnect: the page reads through MAWS’s own instance after the engine stops, and killing main ends every member of it within 5 s', async () => {
  test.setTimeout(300_000);
  const info = test.info();
  await withScene(
    'direct',
    info,
    async (scene) => {
      const run = await scene.launch();
      const artifactId = await scene.createPage(run.page);
      const { frame } = await scene.openPage(run.page, artifactId);
      await expect(frame.locator('#last')).toHaveText('paused:noRoute', { timeout: 20_000 });

      // the owner's one session and grant: the page reads through the engine
      const engine = await scene.ownerStart(run.page);
      await expect(frame.locator('#last')).toHaveText('revoked:notGranted', { timeout: WATCH_MS + 15_000 });
      const sheet = await scene.openSheet(run.page);
      await sheet.locator(`[data-connector-tool="${TOOL_NAME}"]`).getByRole('button', { name: `Allow ${TOOL_NAME} to read` }).click();
      await scene.closeSheet(run.page);
      await expect(frame.locator('#last')).toHaveText('ok n=1 via=engine', { timeout: 20_000 });
      const engineServer = scene.toolCalls()[0]!.pid;

      // the engine exits: its instance's members stay the engine's; the page then reads through MAWS's own
      appValue(await appInvoke(run.page, 'session.stop', { appSessionId: engine.appSessionId, reason: 'stop' }));
      await expect.poll(() => scene.pidAlive(engine.pid), { timeout: 30_000, message: 'the engine stopped' }).toBe(false);
      expect(await scene.live(run.page), 'no engine is live').toEqual([]);
      const before = { wrappers: [] as number[], sleepers: [] as number[] };
      const engineMembers = newMembers(scene, before);
      await expect(frame.locator('#last')).toHaveText('ok n=1 via=direct', { timeout: WATCH_MS + 30_000 });
      expect(await scene.live(run.page), 'route D started no engine').toEqual([]);
      expect(scene.launches(engine.appSessionId).spawns, 'the owner’s one launch, never another').toBe(1);

      // MAWS's own first instance: a new wrapper, grandchild and server, none of them the engine's; with no call left it
      // is the ordinary idle bound (5 s) that ends it, which is not what the client-gone proof below may rest on
      const first = newMembers(scene, engineMembers);
      expect(first.wrappers, 'one new wrapper').toHaveLength(1);
      expect(first.sleepers, 'one new grandchild').toHaveLength(1);
      const firstServer = scene.toolCalls().at(-1)!.pid;
      expect(firstServer, 'a server other than the engine’s').not.toBe(engineServer);
      expect(ps(firstServer, 'ppid'), 'the server is the wrapper’s child').toBe(String(first.wrappers[0]));
      const firstGroup = [...first.wrappers, ...first.sleepers, firstServer];
      writeFileSync(holdFileOf(scene), ''); // from here the fixture answers no tools/call: the next refresh's call will be held
      await expect.poll(() => firstGroup.filter(alive), { timeout: 20_000, intervals: [250], message: 'the idle bound ended the first instance with no call pending' }).toEqual([]);

      // a call held pending on a second instance (the fixture answers nothing while the hold file exists): its lease keeps
      // the instance from idling, so only the host's cleanup at main's death can end it
      const seen = new Set([engineServer, firstServer]);
      await expect
        .poll(() => scene.toolCalls().filter((entry) => !seen.has(entry.pid)).length, { timeout: WATCH_MS + 30_000, message: 'the next refresh submitted its call to a second instance of MAWS’s' })
        .toBe(1);
      const heldServer = scene.toolCalls().find((entry) => !seen.has(entry.pid))!.pid;
      const second = newMembers(scene, { wrappers: [...engineMembers.wrappers, ...first.wrappers], sleepers: [...engineMembers.sleepers, ...first.sleepers] });
      expect(second.wrappers, 'one new wrapper').toHaveLength(1);
      expect(second.sleepers, 'one new grandchild').toHaveLength(1);
      expect(ps(heldServer, 'ppid'), 'the held call’s server is that wrapper’s child').toBe(String(second.wrappers[0]));
      const members = [...second.wrappers, ...second.sleepers, heldServer];
      expect(members.every(alive), 'the second instance is running with a call pending').toBe(true);
      expect(scene.toolCalls().filter((entry) => entry.pid === heldServer), 'the held call was submitted once and never answered').toHaveLength(1);
      expect(await scene.live(run.page), 'route D started no engine').toEqual([]);
      const supervisor = await scene.supervisor(run.page);
      scene.note('direct instance', { members, supervisor });

      // the host's connector client is killed: the detached host sees its client go and ends the whole instance, call
      // pending. The bound counts from just before the kill, so the wait for the process's own exit is inside it. P5 O4
      // M2 (D10): that client is the connectors' process, main on the embedded shape, the profile's `mawsd` on the daemon
      // shape, where killing main would only end its pages' leases in `mawsd` (an idle close, not the client-gone one)
      const client = await connectorsPid(run);
      const machineClient = client !== run.child.pid;
      const killedAt = Date.now();
      if (machineClient) process.kill(client, 'SIGKILL');
      else await scene.killApp(run);
      await expect
        .poll(() => members.filter(alive), { timeout: 5_000, intervals: [100], message: `wrapper, grandchild and server are gone within 5 s of ${machineClient ? 'mawsd’s' : 'main’s'} death` })
        .toEqual([]);
      const elapsedMs = Date.now() - killedAt;
      const supervisorSurvived = scene.pidAlive(supervisor);
      if (machineClient) await scene.killApp(run); // the app would start its daemon again; the scene ends here
      await evidence(info, 'direct-main-loss', { elapsedMs, members: members.length, heldSubmissions: scene.toolCalls().filter((entry) => entry.pid === heldServer).length, supervisorSurvived, client: machineClient ? 'mawsd' : 'main' });
      expect(elapsedMs, 'from the connector client’s kill until every member is gone').toBeLessThan(5_000);
      expect(supervisorSurvived, 'the detached host outlived its client, so it was its own client-gone cleanup that ended the instance').toBe(true);
      await info.attach('direct-members.json', { body: JSON.stringify({ engineMembers, first, firstServer, second, heldServer }, null, 2), contentType: 'application/json' });
    },
    { server: wrappedServer },
  );
});
// P3-HD M4 end
// P3-HD M4b start: the integrated acceptance on the built app (support/connector-scene.ts, H's page and Connectors sheet,
// the owner's Start, no message, no model turn), docs/doperpowers/plans/2026-10-17-p3-hd-direct-route.md acceptance 1-6:
//   transition: one read grant reads through the engine, then, the engine stopped, through MAWS's own instance (route D,
//          the same grant, no engine acquired), then through the engine again once the owner's session is resumed; each
//          refresh submits exactly one call. The sheet names the verified file and scope. What a hidden page or window
//          does is broker.test.ts's and src/main/connectors/windows.test.ts's.
// Route D's own OAuth scenes are the connectors-oauth group's (e2e/connectors-oauth.spec.ts); the helpers both files use
// are support/connector-direct-acceptance.ts's.
test('transition: one grant reads through E, then D with no engine, then E again, one submission each', async () => {
  test.setTimeout(400_000);
  const info = test.info();
  await withScene('transition', info, async (scene) => {
    const run = await scene.launch();
    const artifactId = await scene.createPage(run.page);
    const { frame } = await scene.openPage(run.page, artifactId);
    await expect(frame.locator('#last')).toHaveText('paused:noRoute', { timeout: 20_000 });
    const engine = await scene.ownerStart(run.page);
    await expect(frame.locator('#last')).toHaveText('revoked:notGranted', { timeout: WATCH_MS + 15_000 });
    await allow(scene, run.page, TOOL_NAME);
    await expect(frame.locator('#last')).toHaveText('ok n=1 via=engine', { timeout: 20_000 });
    const grants = await grantsOf(run.page, artifactId);
    expect(grants).toMatchObject([{ server: SERVER, tool: TOOL, mode: 'read' }]);
    const engineServer = scene.toolCalls()[0]!.pid;
    const calls = () => scene.toolCalls().length;
    const refreshes = new Refreshes(frame, calls);
    await refreshes.mark();

    // E → D: the engine stopped, the same page's next refresh reads through MAWS's own instance, no engine started
    await stopEngine(scene, run, engine);
    const direct = await refreshes.until('direct', WATCH_MS + 30_000);
    const directServer = scene.toolCalls().at(-1)!.pid;
    const directParent = Number(ps(directServer, 'ppid'));
    expect(directServer, 'a server other than the engine’s').not.toBe(engineServer);
    expect(directParent, 'not the engine’s child').not.toBe(engine.pid);
    if (run.maws.packaged) await expectPackagedHost(info, scene, directParent); // P3-F W-PKG
    expect(await grantsOf(run.page, artifactId), 'the same grant, fingerprint and mode: no new one').toEqual(grants);
    expect(await scene.live(run.page), 'route D started no engine').toEqual([]);
    expect(scene.launches(engine.appSessionId), 'the owner’s one launch, exited').toEqual({ spawns: 1, exits: 1 });

    // the trusted sheet names the verified file and scope of the source D reads
    const sheet = await scene.openSheet(run.page);
    const row = serverRow(sheet, SERVER, 'source');
    await expect(row).toContainText(S.origin('user', join(scene.userData, 'claude-config', '.claude.json')));
    await expect(row).toContainText(S.transport('stdio'));
    await expect(row.locator('[data-connector-server-state]')).toHaveText('MAWS can reach it directly'); // copy.ts SERVERS_COPY.connection, a stdio source
    await shot(info, 'transition-servers.png', sheet);
    await scene.closeSheet(run.page);

    // D → E: back to an engine with no message. The owner's session is resumed; the engine refuses a resume of a session
    // that never wrote a transcript (the no-message Start wrote none: existing sessions debt, outside P3-HD, Decision Log 40;
    // the related blank-chat row docs/tech-debt-tracker.md:242 names its side-thread --fork-session manifestation, parent Decision Log 102 this one;
    // and docs/doperpowers/plans/2026-09-28-c3-engine-host.md's `--resume` refusals), and then the owner's fresh eligible
    // session is started. Any other acquire answer is asserted as before: ready, or a failure with its diagnostics.
    expect(scene.launches(engine.appSessionId).spawns, 'no timer acquired an engine through all of D').toBe(1);
    const acquired = appValue(await appInvoke(run.page, 'session.acquire', { appSessionId: engine.appSessionId as LaunchSpec['appSessionId'], reason: 'read', options: { requireEmptyMessage: true } }));
    // Decision Log 39: the answer and the journals' launch rows are kept before the assertion, so a failure can be diagnosed
    const launchRows = sessionMeta(scene);
    await evidence(info, 'transition-acquire', { acquire: boundedAcquire(acquired, [scene.root, scene.userData]), journals: launchRows });
    const blankResume = isBlankResume(acquired, launchRows.find((journal) => journal.appSessionId === engine.appSessionId)?.rows ?? []);
    let returnedId = engine.appSessionId;
    let fresh: { appSessionId: string; start: unknown; signals: unknown } | null = null;
    if (!blankResume) expect(acquired).toMatchObject({ status: 'ready', launched: true });
    else {
      // The owner's gesture is not offered while D serves (H hides the sheet's Start), so main's own pair, as the product
      // runs it for an artifact in a Space linked to an indexed directory: session.create with that directory and its
      // project, then session.start with no message (requireEmptyMessage), as startArtifactSession does.
      const linked = realpathSync(scene.project);
      const project = appValue(await appInvoke(run.page, 'session.projects.list', undefined)).projects.find((entry) => entry.directory === linked);
      expect(project, 'the Space’s linked directory is an indexed project').toBeDefined();
      await expect.poll(async () => (await scene.live(run.page)).map((session) => session.appSessionId), { timeout: 15_000, message: 'the refused resume’s engine is gone: no engine is live before the fresh Start' }).toEqual([]);
      const created = appValue(await appInvoke(run.page, 'session.create', { projectId: project!.id, location: { kind: 'directory', path: scene.project } }));
      expect(created.appSessionId, 'a fresh session, not the old record').not.toBe(engine.appSessionId);
      const start = appValue(await appInvoke(run.page, 'session.start', { appSessionId: created.appSessionId, message: null, options: { requireEmptyMessage: true } }));
      expect(start).toMatchObject({ status: 'starting' });
      await expect
        .poll(async () => appValue(await appInvoke(run.page, 'engine.sessions', undefined)).find((entry) => entry.appSessionId === created.appSessionId)?.process, { timeout: 90_000, message: 'the fresh session’s engine is ready' })
        .toBe('ready');
      returnedId = created.appSessionId;
      fresh = { appSessionId: created.appSessionId, start, signals: { engineProcess: 'ready' } };
    }
    const resumed = await scene.live(run.page);
    expect(resumed.map((session) => session.appSessionId), blankResume ? 'the fresh session, alone' : 'the owner’s session, alone').toEqual([returnedId]);
    await serverConnected(run.page, returnedId, SERVER);
    if (fresh !== null) fresh.signals = { engineProcess: 'ready', mcp: `${SERVER} connected` };
    const back = await refreshes.until('engine', WATCH_MS + 30_000);
    const engineAgain = scene.toolCalls().at(-1)!.pid;
    expect(engineAgain, 'not MAWS’s own instance').not.toBe(directServer);
    expect(await grantsOf(run.page, artifactId), 'still the one grant').toEqual(grants);
    if (blankResume) {
      expect(scene.launches(engine.appSessionId), 'the old record: its first launch and stop, the refused resume and its exit').toEqual({ spawns: 2, exits: 2 });
      expect(scene.launches(returnedId), 'the fresh session: one launch, running').toEqual({ spawns: 1, exits: 0 });
    } else expect(scene.launches(engine.appSessionId), 'the explicit resume is the only other launch').toEqual({ spawns: 2, exits: 1 });

    // Decision Log 42: the E-return proof and every journal’s frame shapes are kept before the quiet guard, so a red run keeps them
    const journals = sessionJournals(scene);
    await evidence(info, 'transition', {
      refreshes: refreshes.seen,
      direct,
      back,
      eReturn: blankResume ? { route: 'fresh eligible session, not a resume of the old record', debt: 'blank resume (a pinned engine session id with no transcript): the related blank-chat row at docs/tech-debt-tracker.md:242 (2026-10-17, P3-F; it names the side-thread --resume --fork-session manifestation, not this plain no-message acquire), parent Decision Log 102 and P3-HD Decision Log 40', old: engine.appSessionId, fresh } : { route: 'resume of the owner’s session', session: engine.appSessionId },
      pids: { engine: engine.pid, engineServer, directServer, directParent, directParentIsSupervisor: scene.supervisors.has(directParent), resumed: resumed[0]!.pid, engineAgain, engineAgainParentIsEngine: ps(engineAgain, 'ppid') === String(resumed[0]!.pid) },
      journals: journals.map(({ turns, dirMode, fileModes }) => ({ turns, dirMode: dirMode.toString(8), fileModes: fileModes.map((mode) => mode.toString(8)) })),
      frames: journals.slice(0, 16).map(({ appSessionId, rows }) => ({ appSessionId, ...journalFrameShapes(rows) })),
      journalsTotal: journals.length,
      startupRejection: blankResume ? (({ ok, failures }) => ({ appSessionId: engine.appSessionId, ok, failures }))(blankResumeStartupRejection(journals.find((journal) => journal.appSessionId === engine.appSessionId)?.rows ?? [])) : null,
    });
    expectNoForbiddenFrames(journals);
    expectQuietJournals(journals, blankResume ? engine.appSessionId : undefined);
  });
});

// P3-F W-PKG: the read route D just served came from the packaged app's own host. Its server is the child of the
// supervisor main connected to, which runs the engine-host chunk from inside this bundle's app.asar. Since acceptance
// 14's margin fix the chunk carries the SDK and its closure itself (electron.vite.config.ts bundles them, from the
// installed tree at the repository's pin), so the packaged binary in that same Node mode has no package of the chunk's
// to resolve, from the bundle or from the repository the app was built in. Kept as evidence before the assertions.
async function expectPackagedHost(info: TestInfo, scene: ConnectorScene, directParent: number): Promise<void> {
  const executable = realpathSync(resolve(REPO_ROOT, process.env.MAWS_E2E_EXECUTABLE!));
  const resources = resourcesOf(executable);
  const asar = join(resources, 'app.asar');
  const command = ps(directParent, 'command');
  productionPin(REPO_ROOT, '@modelcontextprotocol/sdk'); // still an exact pin, which the bundled SDK is built from
  const pins = {};
  // read by the packaged binary: the test runner's Node has no asar support, so its own read of the chunk fails ENOTDIR
  const resolution = packagedResolution(executable, scene.userData, [SDK_CLIENT]);
  const problems = resolutionProblems(resolution, resources, pins);
  const local = (path: string | null) => (path === null ? null : path.replace(`${resources}/`, '<Resources>/'));
  await evidence(info, 'transition-packaged', {
    supervisor: { pid: directParent, connected: scene.supervisors.has(directParent), command: command.replaceAll(`${resources}/`, '<Resources>/').replaceAll(scene.root, '<scene>') },
    resolution: { chunk: local(resolution.chunk), required: resolution.required.map(({ specifier, file }) => ({ specifier, file: local(file) })), roots: resolution.roots.map(({ name, version }) => `${name}@${version}`), packages: resolution.packages.length, closure: resolution.packages.map(({ name, version }) => `${name}@${version}`).sort(), missing: resolution.missing, truncated: resolution.truncated, carried: resolution.carried },
    pins,
    problems,
  });
  expect(scene.supervisors.has(directParent), 'route D’s server is the child of the supervisor main connected to').toBe(true);
  expect(command, 'that supervisor runs the engine-host chunk from inside this bundle’s app.asar').toContain(`${asar}/`);
  expect(problems, 'whatever the host chunk requires resolves inside the bundle').toEqual([]);
  expect(resolution.required, 'the host chunk requires no package: the SDK is bundled into it').toEqual([]);
  expect(resolution.carried, 'the host chunk carries the SDK’s client').toEqual([SDK_CLIENT]);
}

const SDK_CLIENT = 'class StreamableHTTPClientTransport';

// P3-HD M4b end
