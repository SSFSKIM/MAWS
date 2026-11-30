// The question sheet's C6.1 live run (docs/doperpowers/plans/2026-11-28-question-sheet-c6-1-endpoint.md, M4, its Concrete
// Steps 1 to 10 and A17): on one Mac, a scratch native device reads a real terminal session's sheet through a scratch
// endpoint, fetches a reference's body, sends an answer the session's agent receives, and sends it again under a new
// operation id without a second delivery; the sizes and times go to the "As run" table.
//
// One daemon, launched once over C4's scratch (apps/sheet-page/e2e/live.ts: one root holding the home, the sminos home,
// the configuration home, the project and the profile, which the terminal's environment names too), so the record the
// session writes is the one this daemon's sheet service reads and the door it runs is the real `sminos`. What makes it
// an enrolled endpoint is added to that one launch: the direct listener on loopback behind a fake tailnet table (the
// preload, through NODE_OPTIONS) and an org on desk-hub's Worker in Miniflare in this process (test/endpoint/
// miniflare-hub.ts, as src/mawsd/process-endpoint.test.ts runs the built mawsd against it). The org has one member, its
// admin; the device is the admin's own device, a native-mac TestDevice that lists `rl2.sheet`, dialled directly. sminos's
// record of the session is stated by the endpoint harness's fake on the daemon's RL10 socket: no sminos daemon runs in the
// scratch. The doperpowers checkout must publish the pinned set (test/fixtures/sheet/PROVENANCE.md) and have the sheet's
// surfaces: the pin's own merge commit has only `sheet put` and `sheet show`, so a later revision with the same set is
// named. It spends model calls (a few short turns of a small model), so it runs by hand, on a Mac, under the load rule:
//
//   pnpm install && pnpm build
//   SHEET_LIVE_DOPERPOWERS=<a doperpowers checkout with `sminos sheet surfaces`> SHEET_LIVE_OUT=/tmp/<a new directory> \
//   SHEET_LIVE_PORT=47592 [SHEET_LIVE_CLAUDE=<the terminal's claude>] [SHEET_LIVE_MODEL=haiku] [SHEET_LIVE_BUDGET=0.30] \
//   ANTHROPIC_BASE_URL=… ANTHROPIC_AUTH_TOKEN=… TMPDIR=/tmp/<a directory> \
//     MAWS_LIVE=1 pnpm vitest run --project live test/live/sheet-remote.live.test.ts
//
// Each step asserts what Concrete Steps names and writes a line of steps.jsonl under SHEET_LIVE_OUT with its evidence and
// the spend so far; `as-run.json` there holds the table's sizes and times. The run stops before a model step once the
// spend has passed 85% of SHEET_LIVE_BUDGET (the terminal is interactive, so the engine's own --max-budget-usd, which
// works only with --print, cannot hold it). Everything it started is stopped at its end, whatever happened, and step 10
// is read after that: no process names the scratch.
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { loadavg } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { base64urlEncode, generateSigningKey, keyId, memoryOrgView, type Action, type Channel, type ChannelMessage, type SignedOrgState } from 'org-protocol';
import { encodeEnrollmentCodeV2, type EnrollmentIssued, type EnrollmentKey } from 'desk-hub/protocol';
import { describe, expect, it } from 'vitest';
import type { SheetLine } from '@shared/sheet/model';
import type { SheetViewPage } from '@shared/sheet/view';
import { TestDevice } from '../../apps/org-protocol/test-support/test-device.ts';
import {
  Daemon, envelopes, idle, inboxLines, liveConfig, MAWSD, messagesAfter, presences, README, recordState, removeScratch, ROOT, sheetCalls, sminos, surfaces, Terminals, transcriptRows, until, usageOf,
  writeScratch, type LiveConfig, type Scratch,
} from '../../apps/sheet-page/e2e/live';
import { dialDirect } from '../endpoint/carriers';
import { ADMIN, ORG, startMiniflareHub } from '../endpoint/miniflare-hub';
import { genesis, memberId, newDevice, successor } from '../endpoint/org-fixtures';
import { FakeSminos } from '../endpoint/rl10/fake-sminos';
import { readLock } from '../../src/engine-host/supervisor-files';
import { SheetDevice } from '../support/sheet-device';
import { helloFrame, projectFrames, restatedFrame } from '../support/sminos-frames';

const TURN_MS = 300_000; // one model turn under a loaded machine
const MACHINE = 'sheet-live'; // the enrolled name, and the machine sminos's frames name
const PROJECT = 'qsc61live';
const TAILNET = '100.101.102.109';
const SHEET_TOOL = 'mcp__sminos__AskUserQuestion';
// What the agent is told once, so its reply to a delivery can be matched (C4's rig's preface)
const REPEAT = 'When answers from the human’s question sheet reach you later, reply by repeating each one: its question id and the human’s text word for word. Do not read any file an answer points to. ';
const ASK_THREE =
  'Put three questions to me on your sheet in one call, about this project: one that references README.md (README.md in its references), and two more of your own, each with two options. Then stop and wait for my answers.';
const ASK_ONE = `Call the tool ${SHEET_TOOL} exactly once, with exactly this JSON as its input: ${JSON.stringify({ ask: [{ question: 'Should the importer skip a route whose CSV is empty?', options: [{ label: 'Skip it' }, { label: 'Fail loudly' }] }] })} . Then reply with only the first line of the tool's result.`;
const ANSWER = 'Keep the North Quay stop, said from the remote device.';
const QUEUED = 'Start with route R1, queued from the remote device.';

// What a small model's tokens cost, per million (input, output, cache write, cache read), by the model the transcript names
const PRICES: [RegExp, [number, number, number, number]][] = [
  [/haiku-4-5/, [1, 5, 1.25, 0.1]],
  [/haiku-5-5/, [0.1, 0.5, 0.125, 0.01]],
];
function spendOf(s: Scratch): { models: string[]; usd: number | null; usage: ReturnType<typeof usageOf>['usage'] } {
  const { models, usage } = usageOf(s);
  if (models.length === 0) return { models, usd: 0, usage };
  const price = models.length === 1 ? PRICES.find(([match]) => match.test(models[0]!))?.[1] : undefined;
  if (price === undefined) return { models, usd: null, usage };
  return { models, usd: (usage.input_tokens * price[0] + usage.output_tokens * price[1] + usage.cache_creation_input_tokens * price[2] + usage.cache_read_input_tokens * price[3]) / 1e6, usage };
}

// The daemon's preload: its interface table is one tailnet-shaped address, which it listens on through loopback
// (src/mawsd/process-endpoint.test.ts's), so nothing binds a real interface.
const FAKE_TAILNET = `const os = require('node:os');
const net = require('node:net');
const FAKE = ${JSON.stringify(TAILNET)};
os.networkInterfaces = () => ({ utun99: [{ address: FAKE, netmask: '255.255.255.255', family: 'IPv4', mac: '00:00:00:00:00:00', internal: false, cidr: FAKE + '/32' }] });
const listen = net.Server.prototype.listen;
net.Server.prototype.listen = function (...args) {
  if (args[0] && typeof args[0] === 'object' && args[0].host === FAKE) args[0] = { ...args[0], host: '127.0.0.1' };
  return listen.apply(this, args);
};
`;

function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const server = createServer();
    server.once('error', fail);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => done(port));
    });
  });
}

/** The scratch profile's `mawsd` command under the daemon's own environment, `input` on its standard input (ProfileDaemon.cli's shape). */
function cliWithInput(daemon: Daemon, args: string[], input: string): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise((done) => {
    const child = spawn(process.execPath, [MAWSD, ...args], { env: daemon.env(), stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => void (stdout += chunk.toString()));
    child.stderr.on('data', (chunk: Buffer) => void (stderr += chunk.toString()));
    const timer = setTimeout(() => child.kill('SIGKILL'), 90_000);
    child.once('exit', (status) => {
      clearTimeout(timer);
      done({ status, stdout, stderr });
    });
    child.stdin.end(input);
  });
}

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
const bytesOf = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
const keyOf = () => `maws-live-${randomUUID().slice(0, 13)}`;
const answerLine = (key: string, id: string, revision: number, text: string): SheetLine => ({ v: 1, key, kind: 'answer', id, revision, text, by: 'page' });

type Result = ChannelMessage & { id?: string; ok?: boolean; output?: unknown; error?: { code: string } };
type OpMessage = ChannelMessage & { opId?: string; state?: string; reason?: string; outcome?: { state?: string; result?: { ok?: boolean; results?: { key: string; state: string }[] } } };

/** A call timed from its send to its result's arrival on the channel: the result, its size as JSON and the milliseconds. */
async function timedCall(dev: SheetDevice, name: string, input: unknown): Promise<{ result: Result; bytes: number; ms: number }> {
  const id = randomUUID();
  const t0 = performance.now();
  const result = await dev.device.request(dev.channel, { t: 'call', id, name, input } as ChannelMessage, (m): m is Result => m.t === 'result' && (m as Result).id === id, 60_000);
  return { result, bytes: bytesOf(result), ms: performance.now() - t0 };
}

/** An act timed from its send to its `ack` and to its `done`, each the message's arrival on the channel. */
async function timedAct(dev: SheetDevice, action: Action): Promise<{ ack: OpMessage; done: OpMessage; ackMs: number; doneMs: number; ackBytes: number; doneBytes: number }> {
  let ack: { m: OpMessage; at: number } | null = null;
  let done: { m: OpMessage; at: number } | null = null;
  const off = dev.channel.onMessage((m) => {
    const op = m as OpMessage;
    if (op.opId !== action.opId) return;
    if (op.t === 'ack') ack ??= { m: op, at: performance.now() };
    if (op.t === 'done') done ??= { m: op, at: performance.now() };
  });
  const t0 = performance.now();
  try {
    await dev.channel.send({ t: 'act', action } as ChannelMessage);
    const acked = await until('the act’s ack', 60_000, () => ack);
    expect(acked.m.state, `ack ${JSON.stringify(acked.m)}`).toBe('accepted');
    const finished = await until('the act’s done', 120_000, () => done);
    return { ack: acked.m, done: finished.m, ackMs: acked.at - t0, doneMs: finished.at - t0, ackBytes: bytesOf(acked.m), doneBytes: bytesOf(finished.m) };
  } finally {
    off();
  }
}

const entryOf = (done: OpMessage, key: string) => done.outcome?.result?.results?.find((entry) => entry.key === key);

describe.skipIf(process.env.MAWS_LIVE !== '1')('the sheet over the endpoint, live (C6.1 M4, A17)', () => {
  it('a scratch native device reads, fetches, answers once and resends without a second delivery, against a real record and the real door', async () => {
    const releases: { what: string; run: () => unknown }[] = [];
    const own = (what: string, run: () => unknown) => releases.push({ what, run });
    let failure: unknown = null;
    let cfg: LiveConfig | null = null;
    let s: Scratch | null = null;
    const asRun: Record<string, { bytes: number; ms: number }> = {};
    const head = spawnSync('git', ['rev-parse', '--short=9', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).stdout.trim();
    try {
      cfg = liveConfig();
      mkdirSync(cfg.out, { recursive: true });
      const config = cfg;
      const scratch = (s = writeScratch(config));
      own('the scratch', () => removeScratch(scratch));
      const budget = Number(process.env.SHEET_LIVE_BUDGET ?? 0.3);
      const spend = () => spendOf(scratch);
      const log = (step: string, evidence: Record<string, unknown>) =>
        appendFileSync(join(config.out, 'steps.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), step, load: loadavg().map((n) => n.toFixed(2)), spend: spend().usd, ...evidence })}\n`);
      const daemon = new Daemon(config, scratch);
      const terminals = new Terminals(config, scratch);
      const pane = 'main';
      let sid = ''; // the terminal session's engine session id, from step 3
      const step = async (n: string, name: string, body: () => Promise<Record<string, unknown>>, { model = false } = {}) => {
        if (model) {
          const { usd } = spend();
          if (usd === null) throw new Error(`the spend cannot be priced: ${JSON.stringify(spend())}`);
          if (usd > budget * 0.85) throw new Error(`stopped before step ${n}: the spend, US$${usd.toFixed(4)}, is past 85% of the budget`);
        }
        const label = `${n}-${name}`;
        try {
          log(label, { ok: true, ...(await body()) });
        } catch (error) {
          log(label, { ok: false, error: String(error).slice(0, 4_000) });
          for (const keep of [() => writeFileSync(join(config.out, `${label}-FAILED-pane.txt`), terminals.pane(pane)), () => writeFileSync(join(config.out, `${label}-FAILED-mawsd.log`), daemon.log().slice(-40_000))])
            await Promise.resolve().then(keep).catch(() => undefined);
          throw error;
        }
      };
      log('0-admission', { head, load: loadavg().map((n) => n.toFixed(2)) });

      // ---- 1. the org, the one daemon enrolled and listed, the device's channel with `rl2.sheet` in the h2 --------
      const preload = join(scratch.root, 'fake-tailnet.cjs');
      writeFileSync(preload, FAKE_TAILNET);
      const { hub, stop: stopHub } = await startMiniflareHub();
      own('the hub', () => stopHub());
      const admin = ((await (await hub.fetchAs(ADMIN, '/api/me')).json()) as { member: { id: string } }).member.id;
      const a1 = await newDevice('a1');
      const chain: SignedOrgState[] = [];
      const publish = async (state: SignedOrgState) => {
        const response = await hub.fetchAs(ADMIN, '/api/org/state', { body: state });
        if (response.status !== 201) throw new Error(`state: ${response.status} ${await response.text()}`);
        chain.push(state);
      };
      await publish(await genesis(ORG, admin, a1, await generateSigningKey()));
      const port = await freePort();
      let ref = '';
      let fake: FakeSminos | null = null;
      let dev: SheetDevice | null = null;
      const sends: string[] = []; // every message the device sent, by its type, in order
      await step('1', 'enrolled', async () => {
        // the engine host's supervisor the daemon spawns runs detached, as it does for an app (it outlives a daemon's
        // restart); the run ends it after the daemon, by its lock, as src/mawsd/process-endpoint.test.ts does
        own('the engine host’s supervisor', () => {
          const pid = readLock(join(scratch.profile, 'supervisor'))?.pid;
          if (pid !== undefined) process.kill(pid, 'SIGTERM');
        });
        own('the daemon', () => daemon.stop());
        await daemon.start({ MAWS_ENDPOINT_DIRECT: '1', MAWS_ENDPOINT_PORT: String(port), NODE_OPTIONS: `--require ${preload}`, MAWS_SPINE_QUIET_MS: '5000', MAWS_MACHINE_NAME: MACHINE });
        const issued = (await (await hub.fetchAs(ADMIN, '/api/enrollments', { body: {} })).json()) as EnrollmentIssued;
        const code = encodeEnrollmentCodeV2({ hub: hub.url, token: issued.token, roots: [await keyId(a1.stepUp.pub)], recoveryPub: chain[0]!.state.root.recoveryPub, k: base64urlEncode(crypto.getRandomValues(new Uint8Array(32))) });
        const enrolling = cliWithInput(daemon, ['enroll', '--name', MACHINE, '--wait', '60', '--json'], `${code}\n`);
        const key = await until('the posted key', 60_000, async () => {
          const response = await hub.fetchAs(ADMIN, `/api/enrollments/${issued.enrollment.id}/key`);
          return response.status === 200 ? ((await response.json()) as EnrollmentKey) : (await response.body?.cancel(), null);
        });
        await publish(
          await successor(chain[chain.length - 1]!, [a1], (state) => {
            state.machines.push({ name: MACHINE, ref: key.ref, pub: key.pub, owners: [admin] });
            state.machineNames.push({ name: MACHINE, ref: key.ref });
          }),
        );
        const enrolled = await enrolling;
        expect(enrolled.status, `${enrolled.stdout}${enrolled.stderr}`).toBe(0);
        expect(JSON.parse(enrolled.stdout)).toMatchObject({ enrollment: 'org-listed', name: MACHINE, ref: key.ref });
        ref = key.ref;
        const endpoint = await until('the hub link and the direct listener', 60_000, async () => {
          const ran = await daemon.cli('endpoint', 'status', '--json');
          const status = ran.code === 0 ? (JSON.parse(ran.out) as { enrollment: string; hub: { connected: boolean }; listener: { bound: boolean } }) : null;
          return status !== null && status.hub.connected && status.listener.bound ? status : null;
        }, () => daemon.log().slice(-4_000));
        const status = JSON.parse((await daemon.cli('status', '--json')).out) as { endpoint?: { detail?: { enrollment?: string } }; sheetPage?: { state: string; url: string | null } };
        expect(status.endpoint?.detail?.enrollment, 'mawsd status reads its endpoint enrolled').toBe('org-listed');
        expect(status.sheetPage, 'and its page listening').toMatchObject({ state: 'listening', url: `http://sheet.localhost:${config.port}` });
        // sminos on the RL10 socket: hello, the project's presence, restated with no session yet
        const rl10Path = join(scratch.profile, 'mawsd', 'endpoint', 'rl10.json');
        await until('the RL10 socket’s file', 30_000, () => existsSync(rl10Path));
        const rl10 = JSON.parse(readFileSync(rl10Path, 'utf8')) as { socket: string; token: string };
        const sm = (fake = await FakeSminos.open(rl10.socket));
        own('the fake sminos', () => sm.close());
        sm.send(helloFrame(rl10.token, 'c61-live'));
        await sm.next((frame) => frame.t === 'welcome', 'the endpoint’s welcome', 15_000);
        sm.send(projectFrames(PROJECT, MACHINE, [scratch.work])[0]!); // the presence alone: the log plane's hello is the hub's, and no hub listing is read here
        sm.send(restatedFrame());
        // the device: the admin's own native device, listing `rl2.sheet`, dialled on the direct listener's loopback port
        const device = new TestDevice({ identity: { org: ORG, member: admin, device: a1.device.id, clientClass: a1.device.class, channelKey: a1.channel, build: 'c61-live', capabilities: ['rl2.sheet'] }, org: memoryOrgView({ chain: [...chain] }) });
        const channel: Channel = await device.open(() => dialDirect(`ws://127.0.0.1:${port}`), ref);
        own('the device’s channel', () => channel.close('done'));
        const send = channel.send.bind(channel);
        channel.send = (message: ChannelMessage) => (sends.push(message.t), send(message));
        // a device answers the endpoint's pings, as the app's link does: a channel that lets two go unanswered is closed
        channel.onMessage((message) => {
          if (message.t === 'ping') void channel.send({ t: 'pong', at: (message as { at?: number }).at } as ChannelMessage).catch(() => undefined);
        });
        channel.onClose((reason) => log('channel-closed', { reason }));
        dev = new SheetDevice(device, channel, ref);
        expect(channel.peer.capabilities, 'the endpoint’s h2 lists rl2.sheet').toContain('rl2.sheet');
        return { endpoint, enrollment: status.endpoint?.detail?.enrollment, sheetPage: status.sheetPage, h2: channel.peer.capabilities };
      });
      const d = dev!;
      const sm = fake!;
      const member = (owners: string[]) => sm.send({ t: 'member', session: sid, alias: 'main', project: PROJECT, lane: 'A', state: 'idle', title: 'main', cwd: scratch.work, launch: 'L1', owners, ownersProof: [], origin: { kind: 'terminal' }, access: 'listed' });

      // ---- 2. the page's registration: one surface, local, alive ---------------------------------------------------
      const registration = async () => {
        const listed = await until('the page’s registration alive', 30_000, () => {
          const got = surfaces(scratch);
          return got.length === 1 && got[0]!.alive ? got : null;
        }, () => JSON.stringify(surfaces(scratch)));
        expect(listed[0], 'one surface, the daemon’s page: reach local, alive').toMatchObject({ url: `http://sheet.localhost:${config.port}`, reach: 'local', alive: true });
        return { surfaces: listed.map(({ reach, alive }) => ({ reach, alive })), text: sminos(scratch, ['sheet', 'surfaces']).stdout.replaceAll(scratch.root, '<scratch>') };
      };
      await step('2', 'surfaces', registration);

      // ---- 3. a terminal session asks three questions in one call, one referencing README.md ------------------------
      const rows = () => transcriptRows(scratch, sid);
      const state = () => recordState(scratch, sid);
      await step('3', 'asked', async () => {
        own('the terminals', () => terminals.closeAll());
        ({ sid } = await terminals.open(pane));
        await terminals.say(pane, REPEAT + ASK_THREE);
        const call = await until('the call of three', TURN_MS, () => sheetCalls(rows()).find((c) => c.result !== null && (c.input.ask?.length ?? 0) === 3), () => terminals.pane(pane));
        expect(state().questions.map((q) => q.id), 'three open questions').toEqual(['q1', 'q2', 'q3']);
        expect(state().questions.some((q) => (q.references ?? []).some((r) => r.path.endsWith('README.md'))), 'one references README.md').toBe(true);
        const line = `3 open questions · http://sheet.localhost:${config.port}/s/${sid}`;
        await until('the terminal’s line with the link', 60_000, () => terminals.pane(pane).includes(line), () => terminals.pane(pane));
        await idle(scratch, sid);
        writeFileSync(join(config.out, '3-asked-pane.txt'), terminals.pane(pane));
        return { session: sid, result: call.result, line: line.replace(sid, '<session>') };
      }, { model: true });

      // ---- 4. the session stated as the admin's; the feed's snapshot; the view, its door available, three times ------
      const view = () => timedCall(d, 'sheet.view', { session: sid, page: 0 });
      await step('4', 'view', async () => {
        member([admin]);
        await until('the session in sheet.list', 30_000, async () => {
          const listed = await d.list();
          return listed.ok && (listed.output as { sessions: { session: string }[] }).sessions.some((summary) => summary.session === sid);
        });
        expect(await d.subscribe('sheet')).toMatchObject({ t: 'subbed' });
        const snapshot = await until('the feed’s snapshot', 20_000, () => d.snapshots('sheet')[0]);
        expect(snapshot.sessions, 'one summary, three open').toEqual([expect.objectContaining({ session: sid, open: 3 })]);
        const door = await until('the door available', 30_000, async () => {
          const page = (await view()).result.output as SheetViewPage;
          return page.door.known && page.door.available ? page.door : null;
        });
        const reads = [await view(), await view(), await view()];
        for (const read of reads) {
          expect(read.result.ok, JSON.stringify(read.result.error)).toBe(true);
          const page = read.result.output as SheetViewPage;
          expect(page).toMatchObject({ session: sid, exists: true, page: 0, pages: 1 });
          expect(page.items.map((item) => (item.part === 'open' ? item.question.id : item.part)), 'three open items in the record’s order').toEqual(['q1', 'q2', 'q3']);
        }
        asRun.view = { bytes: median(reads.map((r) => r.bytes)), ms: median(reads.map((r) => r.ms)) };
        return { snapshot: snapshot.sessions.map(({ open, queued, pending }) => ({ open, queued, pending })), door, reads: reads.map((r) => ({ bytes: r.bytes, ms: Number(r.ms.toFixed(1)) })), median: asRun.view };
      });

      // ---- 5. the README's reference body, three times --------------------------------------------------------------
      await step('5', 'body', async () => {
        const reference = state().questions.flatMap((q) => (q as { references?: { path: string; sha256?: string }[] }).references ?? []).find((r) => r.path.endsWith('README.md'));
        expect(reference?.sha256, 'the README’s captured hash').toBeDefined();
        const reads = [];
        for (let n = 0; n < 3; n++) reads.push(await timedCall(d, 'sheet.body', { session: sid, of: { ref: reference!.sha256 } }));
        for (const read of reads) expect(read.result.output, 'the text the file held when it was asked').toEqual({ kind: 'text', text: README });
        asRun.body = { bytes: median(reads.map((r) => r.bytes)), ms: median(reads.map((r) => r.ms)) };
        return { reads: reads.map((r) => ({ bytes: r.bytes, ms: Number(r.ms.toFixed(1)) })), median: asRun.body };
      });

      // ---- 6. one act answering the first question: applied, stamped maws, told on the feed, quoted by the agent -----
      const first = () => state().questions.find((q) => q.id === 'q1');
      const firstKey = keyOf();
      let firstLines: SheetLine[] = [];
      await step('6', 'put', async () => {
        await idle(scratch, sid);
        const q1 = first()!;
        firstLines = [answerLine(firstKey, 'q1', q1.revision, ANSWER)];
        const changesBefore = d.changes('sheet').length;
        const put = await timedAct(d, d.putAction(sid, firstLines));
        expect(put.done.outcome, 'done').toMatchObject({ state: 'done', result: { ok: true } });
        expect(entryOf(put.done, firstKey)?.state, 'the entry for the key reads applied').toBe('applied');
        const line = inboxLines(scratch, sid).find((l) => l.key === firstKey);
        expect(line?.by, 'the inbox’s line reads by maws').toBe('maws');
        await until('the feed telling open 2', 30_000, () => d.changes('sheet').slice(changesBefore).find((c) => c.session === sid && c.summary?.open === 2));
        await until('the answer delivered', TURN_MS, () => state().closed.q1?.deliveredAt !== undefined, () => terminals.pane(pane));
        await idle(scratch, sid);
        const carrying = envelopes(rows()).filter((e) => e.blocks.some((b) => b.keys.includes(firstKey)));
        expect(carrying, 'one envelope carries the answer').toHaveLength(1);
        const quoting = messagesAfter(rows(), carrying[0]!.index).filter((m) => m.includes(ANSWER));
        expect(quoting.length, 'the agent’s next message quotes the answer').toBeGreaterThanOrEqual(1);
        const looked = await d.lookup(sid, [firstKey], ['q1']);
        if (!looked.ok) throw new Error(`the lookup was refused: ${looked.code}`);
        const lookup = looked.output as { sent: { key: string; state: string }[]; closed: Record<string, { how: string }> };
        expect(['accepted', 'delivered'], 'the key accepted or delivered').toContain(lookup.sent.find((e) => e.key === firstKey)?.state);
        expect(lookup.closed.q1?.how, 'the question closed answered').toBe('answered');
        asRun.putAck = { bytes: put.ackBytes, ms: put.ackMs };
        asRun.putDone = { bytes: put.doneBytes, ms: put.doneMs };
        writeFileSync(join(config.out, '6-put-pane.txt'), terminals.pane(pane));
        return { ack: put.ack.state, entry: entryOf(put.done, firstKey), by: line?.by, envelope: carrying[0]!.kind, reply: quoting[0]!.slice(0, 600), lookup: { sent: lookup.sent, closed: lookup.closed.q1?.how }, ackMs: put.ackMs, doneMs: put.doneMs, doneBytes: put.doneBytes };
      }, { model: true });

      // ---- 6a. the channel open and nothing asked past three quiet periods: the spine stays; the real door's change reaches the feed
      await step('6a', 'quiet', async () => {
        const spineOf = async () => (JSON.parse((await daemon.cli('status', '--json')).out) as { spine: { state: string; loadedAt: string | null } }).spine;
        const before = await spineOf();
        expect(before.state, 'the spine loaded before the wait').toBe('loaded');
        const releasedBefore = daemon.log().split('\n').filter((l) => l.includes('[spine] releas')).length;
        const requests = () => sends.filter((t) => t !== 'pong'); // what the device asked; its pongs answer the endpoint's pings
        const sentBefore = requests().length;
        const pongsBefore = sends.length - sentBefore;
        const changesBefore = d.changes('sheet').length;
        await new Promise((wake) => setTimeout(wake, 15_000));
        const after = await spineOf();
        expect(after, 'still loaded, the same load').toEqual(expect.objectContaining({ state: 'loaded', loadedAt: before.loadedAt }));
        expect(daemon.log().split('\n').filter((l) => l.includes('[spine] releas')).length, 'no release began during the wait').toBe(releasedBefore);
        const calls = sheetCalls(rows()).length;
        await terminals.say(pane, ASK_ONE);
        const call = await until('the one more question', TURN_MS, () => sheetCalls(rows()).slice(calls).find((c) => c.result !== null && (c.input.ask?.length ?? 0) === 1), () => terminals.pane(pane));
        const told = await until('the feed telling the open count moved', 60_000, () => d.changes('sheet').slice(changesBefore).find((c) => c.session === sid && c.summary !== null && c.summary.open === 3));
        expect(requests().slice(sentBefore), 'no request sent by the device meanwhile').toEqual([]);
        await idle(scratch, sid);
        return { before, after, result: call.result, told: { open: told.summary!.open, queued: told.summary!.queued }, sentMeanwhile: requests().length - sentBefore, pongsMeanwhile: sends.length - requests().length - pongsBefore };
      }, { model: true });

      // ---- 7. the same lines under the same keys, a new operation id: done with the standing verdict, no second delivery
      await step('7', 'resend', async () => {
        const closedBefore = JSON.stringify(state().closed.q1);
        const rowsBefore = rows().length;
        const resend = await timedAct(d, d.putAction(sid, firstLines));
        expect(resend.done.outcome, 'done').toMatchObject({ state: 'done', result: { ok: true } });
        const entry = entryOf(resend.done, firstKey);
        expect(entry?.state, 'the entry for the key carries its standing verdict').toBe('applied');
        await new Promise((wake) => setTimeout(wake, 15_000));
        expect(JSON.stringify(state().closed.q1), 'the record’s closed entry unchanged').toBe(closedBefore);
        expect(envelopes(rows()).filter((e) => e.blocks.some((b) => b.keys.includes(firstKey))), 'one delivery of the answer').toHaveLength(1);
        expect(rows().slice(rowsBefore).filter((row) => row.type === 'assistant' || row.type === 'user'), 'the agent told nothing more').toEqual([]);
        asRun.resendAck = { bytes: resend.ackBytes, ms: resend.ackMs };
        asRun.resendDone = { bytes: resend.doneBytes, ms: resend.doneMs };
        return { ack: resend.ack.state, entry, ackMs: resend.ackMs, doneMs: resend.doneMs, doneBytes: resend.doneBytes };
      });

      // ---- 8. restated as another member's: listed, not viewed; then the admin's again ---------------------------------
      await step('8', 'below-the-floor', async () => {
        const changesBefore = d.changes('sheet').length;
        member([memberId()]);
        await until('the feed telling the summary gone', 30_000, () => d.changes('sheet').slice(changesBefore).find((c) => c.session === sid && c.summary === null));
        expect(await d.view(sid), 'the view refused at the grade').toEqual({ ok: false, code: 'grade' });
        expect(await d.subscribe('sheet-b')).toMatchObject({ t: 'subbed' });
        const fresh = await until('the new subscription’s snapshot', 20_000, () => d.snapshots('sheet-b')[0]);
        expect(fresh.sessions, 'a new subscription’s snapshot is empty').toEqual([]);
        const back = d.changes('sheet').length;
        member([admin]);
        const told = await until('the feed telling the summary again', 30_000, () => d.changes('sheet').slice(back).find((c) => c.session === sid && c.summary !== null));
        return { fresh: fresh.sessions, again: { open: told.summary!.open } };
      });

      // ---- 9. the terminal closed: a put answering the second question queues; the view shows it queued ---------------
      await step('9', 'stopped', async () => {
        terminals.close(pane);
        await until('the session’s engine gone', 30_000, () => presences(scratch).every((p) => p.sid !== sid));
        const q2 = state().questions.find((q) => q.id === 'q2')!;
        const key = keyOf();
        const put = await timedAct(d, d.putAction(sid, [answerLine(key, 'q2', q2.revision, QUEUED)]));
        expect(entryOf(put.done, key)?.state, 'the entry reads queued').toBe('queued');
        const page = (await view()).result.output as SheetViewPage;
        const item = page.items.find((i) => i.part === 'open' && i.question.id === 'q2');
        expect(item?.part === 'open' && (item.question as { queued?: unknown }).queued, 'the view shows the answer queued on the question').toBeTruthy();
        const again = await registration();
        return { entry: entryOf(put.done, key), queued: item?.part === 'open' ? (item.question as { queued?: unknown }).queued : null, surfacesAfter: again.surfaces };
      });
    } catch (error) {
      failure = error;
    } finally {
      const failed: string[] = [];
      if (cfg && s) {
        try {
          const final = spendOf(s);
          appendFileSync(join(cfg.out, 'steps.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), step: 'spend', ...final })}\n`);
          writeFileSync(join(cfg.out, 'as-run.json'), JSON.stringify({ head, ...asRun }, null, 2));
          console.log(`[sheet-remote-live] head ${head}; as run ${JSON.stringify(asRun)}; spend ${JSON.stringify(final)}`);
        } catch (error) {
          console.error('[sheet-remote-live] spend', error);
        }
      }
      // the scratch goes last: what still names it after everything else stopped is step 10's evidence
      const scratchRelease = releases.find((r) => r.what === 'the scratch');
      for (const { what, run } of releases.filter((r) => r !== scratchRelease).reverse()) {
        try {
          await run();
        } catch (error) {
          failed.push(`${what}: ${String(error)}`);
        }
      }
      // ---- 10. everything stopped: no process names the scratch ------------------------------------------------------
      if (cfg && s) {
        const root = s.root;
        const naming = () => (spawnSync('pgrep', ['-f', root], { encoding: 'utf8' }).stdout ?? '').split('\n').filter(Boolean).map(Number).filter((pid) => pid !== process.pid);
        let left: number[];
        try {
          left = await until('no process naming the scratch', 20_000, () => (naming().length === 0 ? [] : null));
        } catch {
          left = naming();
          // what each still runs, read before it is ended (a process ended first reads as its bare name)
          const described = left.map((pid) => spawnSync('/bin/ps', ['-o', 'ppid=,command=', '-p', String(pid)], { encoding: 'utf8' }).stdout.trim().replaceAll(root, '<scratch>'));
          for (const pid of left) {
            try {
              process.kill(pid, 'SIGKILL');
            } catch {
              // gone
            }
          }
          failed.push(`step 10: ${left.length} process(es) still named the scratch after the teardown: ${described.join(' | ')}`);
        }
        appendFileSync(join(cfg.out, 'steps.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), step: '10-stopped', ok: left.length === 0, left: left.length })}\n`);
      }
      try {
        await scratchRelease?.run();
      } catch (error) {
        failed.push(`the scratch: ${String(error)}`);
      }
      if (cfg) appendFileSync(join(cfg.out, 'steps.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), step: 'teardown', ok: failed.length === 0, failed })}\n`);
      if (failure === null && failed.length > 0) failure = new Error(`the teardown failed: ${failed.join('; ')}`);
    }
    if (failure !== null) throw failure;
  }, 60 * 60_000);
});
