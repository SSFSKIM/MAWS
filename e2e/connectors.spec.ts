// P3-H's connector runs against the installed engine (`pnpm e2e:connectors`, MAWS_CONNECTORS_E2E=1; the spec skips
// itself otherwise, so `pnpm e2e` is unchanged). Each case starts a scratch engine (support/connector-engine.ts: fresh
// HOME and config home, control requests only, no model turn) whose MCP servers are the fixture server, and attaches
// the recorded wire and the servers' call log to the test's output (and prints them to the log between markers): they are
// the route E fixtures D-1 asks for.
//   names: the qualified name MAWS forms from mcp_status's names (qualifiedMcpToolName) reaches the right server and
//          tool for a claude.ai-shaped server name (one only the engine's claude.ai collapse and trim turns into what is
//          sent), a punctuated server name and punctuated tool names.
//   probe: the compatibility probe reaches no configured tool, the old fixed sentinel `maws-compat-probe` and a server
//          holding the probe's first candidate name both configured, while a direct call to the sentinel does run.
//   product (P3-H H4): the built app on a scratch profile (support/connector-scene.ts), the fixture server in its
//          scratch config, an owner's HTML page in a Space linked to an indexed project's directory: the page declares
//          and watches the tool and reads `paused: noRoute`, acquiring nothing, until the owner's Start in the
//          header's Connectors sheet starts a session there (no message); then `revoked: notGranted`, calling nothing,
//          until the owner allows it; then it reads through route E; revoked from the sheet, it stops at once; one
//          launch throughout; the grant outlives an ordinary quit and relaunch (nothing acquired until the owner's
//          Start again) and serves the next session without a new grant. The silence of a hidden, revoked or deleted
//          page past its interval is src/services/connectors/broker.test.ts's (fake timers), a duplicate without the grant
//          src/engine-host/documents/connector-grants.test.ts's.
//   hot relaunch (P3-H H4): main killed with the owner's session live in the detached host and relaunched at once on the
//          same profile: the same supervisor and launch, and the restored page reads exactly once, through that engine
//          and its server.
//   daemon restart (P5 O4 M2, docs/doperpowers/plans/2026-10-31-p5-o4-services.md acceptance 4, D28): on the daemon
//          shape the page's lease lives in the profile's `mawsd`; the daemon asked to restart under the open, watching
//          page (as `mawsd restart` asks), the same engine host and launch serve on, main tells the window, the renderer
//          rebuilds the lease, and the page reads again through that engine without being reopened.
// P5 O4 M2 (D10): on the daemon shape an app's quit no longer ends the connectors' state, which is the machine's (the
// host's verified sources among it), so the product case ends the machine after its quit for the relaunch's fresh start.
import { createHash, randomUUID } from 'node:crypto';
import { test, expect, type Locator, type TestInfo } from '@playwright/test';
import { daemonPaths } from '@shared/daemon/files';
import type { AppSessionId } from '@shared/graph/ids';
import { callMcpTool, probeMcpCall, qualifiedMcpToolName } from '../src/engine-host/mcp-call';
import { reachMachine } from '../src/mawsd/machine-client';
import { startScratchEngine, type FixtureServer, type ScratchEngine } from './support/connector-engine';
import { invoke, pageState, TOOL, TOOL_NAME, value, wait, WATCH_MS, withScene } from './support/connector-scene';

test.skip(process.env.MAWS_CONNECTORS_E2E !== '1', 'the connector e2e runs under pnpm e2e:connectors (MAWS_CONNECTORS_E2E=1)');
test.describe.configure({ timeout: 120_000 });

// Until the gate keeps a passing job's artifacts, each file is also printed to the job's log between markers, as
// base64 lines with its digest: scrubbed control frames and fixture values only (support/connector-engine.ts).
function printEvidence(label: string, body: string): void {
  const bytes = Buffer.from(body, 'utf8');
  const lines = bytes.toString('base64').match(/.{1,1000}/g) ?? [];
  process.stdout.write(`MAWS-CONNECTORS-EVIDENCE BEGIN ${label} bytes=${bytes.length} sha256=${createHash('sha256').update(bytes).digest('hex')}\n${lines.join('\n')}\nMAWS-CONNECTORS-EVIDENCE END ${label}\n`);
}

async function withEngine(info: TestInfo, label: string, servers: FixtureServer[], run: (engine: ScratchEngine) => Promise<void>): Promise<void> {
  const engine = await startScratchEngine(servers);
  try {
    await run(engine);
  } finally {
    await engine.close();
    const wire = engine.wire();
    const calls = engine.calls().map((entry) => JSON.stringify(entry)).join('\n') + '\n';
    await info.attach('engine-wire.jsonl', { body: wire, contentType: 'application/x-ndjson' });
    await info.attach('fixture-calls.jsonl', { body: calls, contentType: 'application/x-ndjson' });
    printEvidence(`${label}/engine-wire.jsonl`, wire);
    printEvidence(`${label}/fixture-calls.jsonl`, calls);
    info.annotations.push({ type: 'engine', description: engine.version });
  }
}

const NAMES: FixtureServer[] = [
  // adjacent separators and a trailing one: only the engine's claude.ai rule (collapse runs of `_`, trim the ends) turns
  // this into `claude_ai_Fixture_Drive`; a plain punctuation replacement gives `claude_ai__Fixture__Drive_`
  { name: 'claude.ai  Fixture (Drive)', id: 'claudeai-shaped', tools: ['rows.snapshot', 'rows-v2'] },
  { name: 'fixture.dots', id: 'dots', tools: ['rows.snapshot'] },
  { name: 'plain', id: 'plain', tools: ['rows_snapshot'] },
];

test('names: the qualified name formed from mcp_status reaches the server and tool it names', async () => {
  const info = test.info();
  await withEngine(info, 'names', NAMES, async (engine) => {
    const status = await engine.waitSettled();
    const reported = new Map(status.mcpServers.map((s) => [s.name, s]));
    for (const server of NAMES) {
      const entry = reported.get(server.name);
      expect(entry, `mcp_status names ${server.name} as configured`).toBeDefined();
      expect(entry!.status, server.name).toBe('connected');
      const listed = ((entry!.tools as { name: string }[] | undefined) ?? []).map((t) => t.name);
      expect(listed.sort(), `${server.name}'s tools as the server named them`).toEqual([...server.tools].sort());
      for (const tool of listed) {
        const before = engine.toolCalls().length;
        const outcome = await callMcpTool(engine.client, { server: entry!.name, tool, arguments: { case: 'names' } });
        expect(outcome, `${qualifiedMcpToolName(entry!.name, tool)}`).toMatchObject({ ok: true, result: { structuredContent: { server: server.id, tool, arguments: { case: 'names' } } } });
        expect(engine.toolCalls().slice(before)).toMatchObject([{ server: server.id, tool }]);
      }
    }
    // what was sent for the claude.ai-shaped server: the collapsed and trimmed name, literally
    const sent = engine.rows.flatMap((row) => (row.direction === 'out' && (row.frame as { request?: { subtype?: string } }).request?.subtype === 'mcp_call' ? [(row.frame as { request: { tool: string } }).request.tool] : []));
    expect(sent).toEqual(expect.arrayContaining(['mcp__claude_ai_Fixture_Drive__rows_snapshot', 'mcp__claude_ai_Fixture_Drive__rows-v2']));
  });
});

test('probe: the compatibility probe reaches no configured tool; the old sentinel is a real, callable server', async () => {
  const info = test.info();
  const servers: FixtureServer[] = [
    { name: 'maws-compat-probe', id: 'sentinel', tools: ['probe'] }, // H1's first probe called exactly this
    { name: 'maws_probe_deadbeef', id: 'first-candidate', tools: ['probe'] }, // the probe's first candidate below
  ];
  await withEngine(info, 'probe', servers, async (engine) => {
    const status = await engine.waitSettled();
    expect(status.mcpServers.map((s) => [s.name, s.status]).sort()).toEqual([['maws-compat-probe', 'connected'], ['maws_probe_deadbeef', 'connected']]);
    const nonces = ['deadbeef'];
    expect(await probeMcpCall(engine.client, { nonce: () => nonces.shift() ?? 'f00d' })).toBe('supported');
    expect(await probeMcpCall(engine.client)).toBe('supported');
    expect(engine.toolCalls()).toEqual([]);
    const probed = engine.rows.flatMap((row) => (row.direction === 'out' && (row.frame as { request?: { subtype?: string } }).request?.subtype === 'mcp_call' ? [(row.frame as { request: { tool: string } }).request.tool] : []));
    expect(probed).toHaveLength(2);
    expect(probed[0]).toBe('mcp__maws_probe_f00d__probe');
    expect(probed[1]).toMatch(/^mcp__maws_probe_[0-9a-f]{32}__probe$/);
    // what the fixed sentinel would have done
    expect(await callMcpTool(engine.client, { server: 'maws-compat-probe', tool: 'probe' })).toMatchObject({ ok: true, result: { structuredContent: { server: 'sentinel', tool: 'probe' } } });
    expect(engine.toolCalls()).toMatchObject([{ server: 'sentinel', tool: 'probe' }]);
  });
});

test('product: the owner starts a session and grants a page’s tool from the header, the page reads through route E until it is revoked, and the grant outlives a restart', async () => {
  test.setTimeout(360_000);
  await withScene('product', test.info(), async (scene) => {
    let run = await scene.launch();
    expect(await run.page.evaluate(() => document.visibilityState), 'the app’s window is visible (the e2e quiet mode keeps native visibility)').toBe('visible');
    const artifactId = await scene.createPage(run.page);
    let { frame } = await scene.openPage(run.page, artifactId);
    const row = (sheet: Locator) => sheet.locator(`[data-connector-tool="${TOOL_NAME}"]`);

    // declared and watched with no live session: paused, no engine acquired; nothing opens by itself
    await expect(frame.locator('#declared')).toHaveText('declared');
    await expect(frame.locator('#watch')).toHaveText(`watching every ${WATCH_MS}`);
    await expect(frame.locator('#last')).toHaveText('paused:noRoute', { timeout: 20_000 });
    await expect(run.page.locator('[data-connectors-sheet]')).toHaveCount(0);
    expect(await scene.live(run.page), 'no engine acquired by the page').toEqual([]);
    expect(scene.toolCalls()).toEqual([]);

    // the owner's Start: one session in the artifact's directory; the page now finds a route but no grant
    const engine = await scene.ownerStart(run.page);
    await expect(frame.locator('#last')).toHaveText('revoked:notGranted', { timeout: WATCH_MS + 15_000 });
    expect(scene.toolCalls()).toEqual([]);

    // the owner allows it from the header: the watch wakes and reads through the live engine
    let sheet = await scene.openSheet(run.page);
    await expect(row(sheet).locator('[data-connector-state]')).toContainText('Not allowed');
    await row(sheet).getByRole('button', { name: `Allow ${TOOL_NAME} to read` }).click();
    await expect(row(sheet).locator('[data-connector-state]')).toContainText('Allowed to read');
    await scene.closeSheet(run.page);
    await expect(frame.locator('#last')).toHaveText('ok n=1 via=engine', { timeout: 20_000 });
    expect(scene.toolCalls()).toMatchObject([{ server: 'series', tool: TOOL, arguments: { series: 'signups' } }]);
    scene.note('read', await pageState(frame));

    // revoked from the header: the page reads it at once
    sheet = await scene.openSheet(run.page);
    await row(sheet).getByRole('button', { name: `Revoke ${TOOL_NAME}` }).click();
    await expect(frame.locator('#last')).toHaveText('revoked:revoked');
    await expect(row(sheet).locator('[data-connector-state]')).toContainText('Not allowed');
    await scene.closeSheet(run.page);

    // no timer acquired an engine: the owner's one launch, still live
    expect((await scene.live(run.page)).map((s) => s.launchId)).toEqual([engine.launchId]);
    expect(scene.launches(engine.appSessionId)).toEqual({ spawns: 1, exits: 0 });

    // allowed again, then the session ends and the app quits. On the embedded shape an ordinary quit stops the idle engine
    // with the app; on the daemon shape (Q1, D12) a quit stops nothing and the session would outlive the app, so the
    // owner stops it first, as Settings' Stop all or the session's Stop would (M5b fix round 2)
    sheet = await scene.openSheet(run.page);
    await row(sheet).getByRole('button', { name: `Allow ${TOOL_NAME} to read` }).click();
    await expect(row(sheet).locator('[data-connector-state]')).toContainText('Allowed to read');
    await scene.closeSheet(run.page);
    await expect(frame.locator('#last')).toHaveText('ok n=2 via=engine', { timeout: 20_000 });
    const daemon = value(await invoke(run.page, 'host.status', undefined)).transport === 'daemon';
    if (daemon) value(await invoke(run.page, 'session.stop', { appSessionId: engine.appSessionId as AppSessionId, reason: 'stop' }));
    await scene.quit(run);
    await expect.poll(() => scene.pidAlive(engine.pid), { timeout: 30_000, message: daemon ? 'the engine stopped before the quit' : 'the engine stopped with the app' }).toBe(false);
    // P5 O4 M2 (D10): the connectors' state is the machine's on the daemon shape and outlives the quit (the engine host's
    // verified source would serve the page through route D at once), so the machine ends here, as it ended with main
    if (daemon) await scene.endMachine();
    const quitCalls = scene.toolCalls().length;

    // relaunched on the same profile: nothing is acquired, the grant is held, the page reads paused with Start offered
    run = await scene.launch();
    ({ frame } = await scene.openPage(run.page, artifactId));
    await expect(frame.locator('#last')).toHaveText('paused:noRoute', { timeout: 20_000 });
    sheet = await scene.openSheet(run.page);
    await expect(row(sheet).locator('[data-connector-state]')).toContainText('Allowed to read');
    await expect(sheet.locator('[data-connectors-start]').getByRole('button', { name: 'Start session' })).toBeVisible();
    await scene.closeSheet(run.page);
    expect(await scene.live(run.page), 'no engine acquired after the restart').toEqual([]);
    expect(scene.launches(engine.appSessionId).spawns).toBe(1);
    expect(scene.toolCalls()).toHaveLength(quitCalls);

    // the owner's Start again: the held grant serves the watch, no new grant
    const next = await scene.ownerStart(run.page);
    await expect(frame.locator('#last')).toHaveText('ok n=1 via=engine', { timeout: WATCH_MS + 20_000 });
    expect((await scene.live(run.page)).map((s) => s.launchId)).toEqual([next.launchId]);
  });
});

test('hot relaunch: main killed and relaunched at once keeps the owner’s session, and the restored page reads exactly once through it', async () => {
  test.setTimeout(300_000);
  await withScene('hot', test.info(), async (scene) => {
    const first = await scene.launch();
    expect(await first.page.evaluate(() => document.visibilityState), 'the app’s window is visible').toBe('visible');
    const supervisor = await scene.supervisor(first.page);
    const artifactId = await scene.createPage(first.page);
    let { frame } = await scene.openPage(first.page, artifactId);
    await expect(frame.locator('#last')).toHaveText('paused:noRoute', { timeout: 20_000 });
    const engine = await scene.ownerStart(first.page);
    await expect(frame.locator('#last')).toHaveText('revoked:notGranted', { timeout: WATCH_MS + 15_000 });
    const sheet = await scene.openSheet(first.page);
    await sheet.locator(`[data-connector-tool="${TOOL_NAME}"]`).getByRole('button', { name: `Allow ${TOOL_NAME} to read` }).click();
    await scene.closeSheet(first.page);
    await expect(frame.locator('#last')).toHaveText('ok n=1 via=engine', { timeout: 20_000 });
    const server = scene.toolCalls()[0]!.pid;

    await scene.killApp(first);
    const reopenedAt = Date.now();
    const second = await scene.launch();
    expect(await scene.supervisor(second.page), 'the same supervisor').toBe(supervisor);
    expect(await scene.live(second.page), 'the same launch, no other').toEqual([engine]);
    expect(scene.launches(engine.appSessionId), 'one launch, never exited').toEqual({ spawns: 1, exits: 0 });
    ({ frame } = await scene.restoredPage(second.page, artifactId));
    await expect(frame.locator('#last')).toHaveText('ok n=2 via=engine', { timeout: 20_000 });
    await wait(5_000);
    expect(scene.toolCallsBetween(reopenedAt, Date.now()), 'the restored page read once').toMatchObject([{ pid: server, tool: TOOL }]);
    expect(scene.toolCalls()).toHaveLength(2);
  });
});

// P5 O4 M2 (docs/doperpowers/plans/2026-10-31-p5-o4-services.md, acceptance 4, D28): a lease survives a daemon restart.
test('daemon restart: the open page’s lease is rebuilt after its mawsd restarts, and its watch reads again through the same engine without the page being reopened', async () => {
  test.setTimeout(300_000);
  await withScene('restart', test.info(), async (scene) => {
    const run = await scene.launch();
    const status = value(await invoke(run.page, 'host.status', undefined));
    test.skip(status.transport !== 'daemon' || status.daemon === null, 'the daemon shape’s case: an embedded app holds its leases itself');
    const daemon = status.daemon!.pid;
    const supervisor = await scene.supervisor(run.page);
    const artifactId = await scene.createPage(run.page);
    const { frame } = await scene.openPage(run.page, artifactId);
    await expect(frame.locator('#last')).toHaveText('paused:noRoute', { timeout: 20_000 });
    const engine = await scene.ownerStart(run.page);
    await expect(frame.locator('#last')).toHaveText('revoked:notGranted', { timeout: WATCH_MS + 15_000 });
    const sheet = await scene.openSheet(run.page);
    await sheet.locator(`[data-connector-tool="${TOOL_NAME}"]`).getByRole('button', { name: `Allow ${TOOL_NAME} to read` }).click();
    await scene.closeSheet(run.page);
    await expect(frame.locator('#last')).toHaveText('ok n=1 via=engine', { timeout: 20_000 });
    const server = scene.toolCalls()[0]!.pid;
    const before = await pageState(frame);
    // an in-memory mark on the page's document: a reload or a reopened page would not carry it
    const nonce = randomUUID();
    await frame.locator('body').evaluate((body, given) => void ((body.ownerDocument.defaultView as unknown as { __restartNonce?: string }).__restartNonce = given), nonce);
    scene.note('before the restart', { daemon, supervisor, engine, page: before });

    // the private daemon asked to restart over machine.sock, as the CLI's `mawsd restart` asks: it exits 75 and the
    // app's transports start it again; the engine host and its engine serve on
    const reached = await reachMachine(daemonPaths(scene.userData), { build: 'e2e-connectors-restart' });
    if (!reached.ok) throw new Error(`machine.sock: ${reached.state}: ${reached.why}`);
    try {
      await reached.link.request('daemon.restart', undefined);
    } finally {
      reached.link.close();
    }
    const restartedAt = Date.now();
    let restarted = 0;
    await expect
      .poll(async () => {
        const now = await invoke(run.page, 'host.status', undefined);
        restarted = now.ok && now.value.state === 'ready' && now.value.daemon !== null && now.value.daemon.pid !== daemon ? now.value.daemon.pid : 0;
        return restarted;
      }, { timeout: 60_000, message: 'another mawsd serves the app' })
      .not.toBe(0);
    expect(await scene.supervisor(run.page), 'the same engine host').toBe(supervisor);
    expect(await scene.live(run.page), 'the same launch, no other').toEqual([engine]);

    // the page reads again, its document the same one (its count of updates goes on), through the same engine's server
    let after = before;
    await expect
      .poll(async () => {
        after = await pageState(frame);
        return after.updates > before.updates && /^ok n=\d+ via=engine$/.test(after.last);
      }, { timeout: WATCH_MS + 30_000, message: 'the page read again through its rebuilt lease' })
      .toBe(true);
    scene.note('after the restart', { daemon: restarted, page: after, ms: Date.now() - restartedAt });
    expect(await frame.locator('body').evaluate((body) => (body.ownerDocument.defaultView as unknown as { __restartNonce?: string }).__restartNonce), 'the same page document, never reloaded').toBe(nonce);
    expect(Number(/^ok n=(\d+)/.exec(after.last)![1]), 'the same server’s next calls').toBeGreaterThan(1);
    const since = scene.toolCallsBetween(restartedAt, Date.now());
    expect(since.length, 'a call after the restart').toBeGreaterThan(0);
    expect(since.every((call) => call.pid === server && call.tool === TOOL), 'every call after the restart through the same engine’s server').toBe(true);
    expect(scene.launches(engine.appSessionId), 'one launch, never exited').toEqual({ spawns: 1, exits: 0 });
  });
});
