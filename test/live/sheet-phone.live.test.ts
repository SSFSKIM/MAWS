// The question sheet's C6.3 live run (docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md, M7, its Concrete
// Steps 1 to 11, B18): on one Mac, a browser driven as a paired phone reads a real terminal session's sheet through a
// scratch endpoint and the hub in process, answers it under a virtual passkey, and the session's agent receives the
// answer; a question asked while the Mac's spine was released pushes once; and the same for a MAWS-run session, stopped
// and resumed. The times go to the "As run" table.
//
// C6.1's rig (test/live/sheet-remote.live.test.ts) is the model: one daemon launched over C4's scratch (apps/sheet-page/
// e2e/live.ts: one root under /tmp holding the home, the sminos home, the configuration home, the project and the
// profile, which the terminal's environment names too), the real door (the checkout's `sminos`), a fake sminos stating the
// sessions' records on the daemon's RL10 socket, and desk-hub's Worker in Miniflare in this process, which serves the
// built web app (apps/desk-web/dist, wrangler.jsonc's assets) and carries the phone's channel over its relay. The phone
// is Playwright's Chromium at a phone's viewport with a CDP virtual authenticator, signed in through the stand-in for
// Access as the org's admin and paired as a `web-cards` device through the Device panel, the Mac's approval made here as
// `deployment admin pair` makes it. The hub's pushes are read as the admin's phone decrypts them (a stand-in push
// subscription). The MAWS-run session is launched by the daemon's own engine host through machine.sock (`session.spawn`,
// as a New chat), its engine the terminal's `claude` behind a wrapper in the scratch home that loads the checkout's
// plugin and the model gateway, its question tool the engine's so it takes the sheet (C5's sheet launch).
//
// It spends model calls (short turns of a small model, through the gateway on the Mac's loopback), so it runs by hand,
// on a Mac, under the load rule, the tree built first:
//
//   pnpm install && pnpm build && pnpm --filter desk-web build
//   SHEET_LIVE_DOPERPOWERS=<a doperpowers checkout whose sminos has the sheet, `sheet surfaces` and C5's form> \
//   SHEET_LIVE_OUT=/tmp/<a new directory> SHEET_LIVE_PORT=47593 [SHEET_LIVE_CLAUDE=<claude>] [SHEET_LIVE_MODEL=haiku] \
//   SHEET_LIVE_BUDGET=<US$, at most 0.50> [SHEET_LIVE_UNTIL=<the last step>] [SHEET_LIVE_SKIP_TERMINAL=1] \
//   ANTHROPIC_BASE_URL=… ANTHROPIC_AUTH_TOKEN=… TMPDIR=/tmp/<a directory> \
//     MAWS_LIVE=1 pnpm vitest run --project live test/live/sheet-phone.live.test.ts
//
// Each step asserts what Concrete Steps names and writes a line of steps.jsonl under SHEET_LIVE_OUT with its evidence and
// the spend so far; `as-run.json` there holds the table's times. The run stops before any step or act that spends once
// the spend has passed 85% of SHEET_LIVE_BUDGET (the engine's own flag holds only for a printed run). Every directory a
// run touches is under /tmp and outside the account's home, asserted before anything starts. The teardown ends each
// engine's whole process tree and group (test/live/support/process-tree.ts), and step 10 asserts that nothing runs under
// the scratch root after it.
import { randomUUID } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { loadavg, tmpdir, userInfo } from 'node:os';
import { join, sep } from 'node:path';
import { chromium, type Browser, type BrowserContext, type CDPSession, type Locator, type Page } from '@playwright/test';
import { base64urlEncode, encodePairingCode, endorseDevice, generateSigningKey, judgeEntry, keyId, type Device, type SignedOrgState } from 'org-protocol';
import { encodeEnrollmentCodeV2, PENDING_DEVICES_PATH, type EnrollmentIssued, type EnrollmentKey, type PendingDevice } from 'desk-hub/protocol';
import { describe, expect, it } from 'vitest';
import { daemonPaths } from '@shared/daemon/files';
import { FULL_MAWS_TOOL_SET } from '@shared/maws/tool-set';
import {
  Daemon, envelopes, idle, inboxLines, liveConfig, MAWSD, messagesAfter, presences, quote, recordDir, recordState, removeScratch, ROOT, settle, sheetCalls, spendOf, Terminals, transcriptRows, until,
  writeScratch, type LiveConfig, type Scratch,
} from '../../apps/sheet-page/e2e/live';
import { decrypt, userAgent, type UserAgent } from '../../apps/desk-hub/test/support/push';
import { ADMIN, ORG, startMiniflareHub } from '../endpoint/miniflare-hub';
import { genesis, newDevice, successor, type TestDevice } from '../endpoint/org-fixtures';
import { FakeSminos } from '../endpoint/rl10/fake-sminos';
import { reachMachine, type MachineLink } from '../../src/mawsd/machine-client';
import { readLock } from '../../src/engine-host/supervisor-files';
import { helloFrame, projectFrames, restatedFrame } from '../support/sminos-frames';
import { endTrees, processesUnder } from './support/process-tree';

const TURN_MS = 300_000; // one model turn under a loaded machine
const MACHINE = 'phone-live'; // the enrolled name, and the machine sminos's frames name
const SHEET_TOOL = 'mcp__sminos__AskUserQuestion';
const REPEAT = 'When answers from the human’s question sheet reach you later, reply by repeating each one: its question id and the human’s text word for word. Do not read any file an answer points to. ';
const ASK_THREE =
  'Put three questions to me on your sheet in one call, about this project: one that references README.md (README.md in its references), and two more of your own, each with two options. Then stop and wait for my answers.';
const ASK_ONE = `Call the tool ${SHEET_TOOL} exactly once, with exactly this JSON as its input: ${JSON.stringify({ ask: [{ question: 'Should the importer skip a route whose CSV is empty?', options: [{ label: 'Skip it' }, { label: 'Fail loudly' }] }] })} . Then reply with only the first line of the tool's result.`;
const ANSWER = 'Keep the North Quay stop, answered from the phone.';
const QUEUED = 'Start with route R1, queued from the phone.';
const RUN_ANSWER = 'Use the summer timetable, answered from the phone.';
const RUN_QUEUED = 'Print Sundays too, queued from the phone while stopped.';
const ACK_MS = 10_000; // desk-web's answers.ts
const SHEET_DONE_MS = 40_000; // §Q6's SHEET_DONE_MS
const SHEET_WATCH_POLL_MS = 60_000; // src/mawsd/sheet-watch.ts
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3, colorScheme: 'light' } as const;

// What the page itself saw, kept in the page by an init script: each call of the passkey (the gesture's moment) and
// every message the page parsed that the rig times or counts (the channel's `ack`, `done`, a call's `result`, a query's
// `queried`, the endpoint's `h2`), each with performance.now(). The channel's frames are sealed end to end, so the
// page's own parse of them is where they are seen as they arrive; nothing of the app is changed.
const INSTRUMENT = `(() => {
  const marks = (window.__c63 = { gestures: [], messages: [] });
  const parse = JSON.parse;
  JSON.parse = function (text, reviver) {
    const value = parse.call(this, text, reviver);
    try {
      if (value && typeof value === 'object' && !Array.isArray(value) && typeof value.t === 'string' && ['ack', 'done', 'result', 'queried', 'h2'].includes(value.t)) {
        const results = value.t === 'done' && value.outcome && value.outcome.result && Array.isArray(value.outcome.result.results) ? value.outcome.result.results.map((r) => ({ key: r.key, state: r.state })) : undefined;
        marks.messages.push({ t: value.t, at: performance.now(), opId: value.opId ?? null, id: value.id ?? null, state: value.state ?? null, reason: value.reason ?? null,
          outcome: value.t === 'done' && value.outcome ? { state: value.outcome.state ?? null, ok: value.outcome.result ? value.outcome.result.ok ?? null : null, results } : undefined,
          kind: value.t === 'result' && value.output && typeof value.output === 'object' ? value.output.kind ?? null : undefined,
          capabilities: value.t === 'h2' && Array.isArray(value.capabilities) ? value.capabilities : undefined });
      }
    } catch {}
    return value;
  };
  if (navigator.credentials && navigator.credentials.get) {
    const get = navigator.credentials.get.bind(navigator.credentials);
    navigator.credentials.get = (options) => { marks.gestures.push(performance.now()); return get(options); };
  }
})();`;
type Mark = { t: string; at: number; opId: string | null; id: string | null; state: string | null; reason: string | null; outcome?: { state: string | null; ok: boolean | null; results?: { key: string; state: string }[] }; kind?: string | null; capabilities?: string[] };
type Marks = { gestures: number[]; messages: Mark[] };

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
const round = (ms: number) => Number(ms.toFixed(1));
const sleep = (ms: number) => new Promise((wake) => setTimeout(wake, ms));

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

// The daemon's preload: its interface table is one tailnet-shaped address, which it listens on through loopback (C6.1's)
const TAILNET = '100.101.102.110';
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

/** Every directory the run touches lies under /tmp and outside the account's home, or the run does not start. */
function assertScratch(paths: Record<string, string>): void {
  const home = realpathSync(userInfo().homedir);
  for (const [name, path] of Object.entries(paths)) {
    const real = existsSync(path) ? realpathSync(path) : path;
    if (!/^\/(private\/)?tmp\//.test(real) || real === home || real.startsWith(home + sep)) throw new Error(`the run refuses ${name} at ${real}: every home it touches is under /tmp, outside the account's home`);
  }
}

/** The scratch profile's `mawsd` command under the daemon's own environment, `input` on its standard input (C6.1's). */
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

/**
 * The MAWS-run session's engine, where the daemon's engine host looks for the installed one (the scratch home's
 * `.local/bin/claude`): a session's launch (on the stream-json wire) runs the terminal's `claude` with the checkout's
 * plugin, function hooks on and the gateway's variables (from a file of the scratch, mode 600), by `exec`, so the
 * engine's parent is still the host (sminos's membership check). It refuses a launch whose work folder is not under
 * /tmp. Any other run (a version probe) is the binary as it is. C5's wrapper (e2e/support/sheet-live.ts), reduced.
 */
function writeEngine(cfg: LiveConfig, s: Scratch): void {
  const env = join(s.root, 'engine-env');
  const vars = { ...cfg.gateway, CLAUDE_CODE_ENABLE_FUNCTION_HOOKS: '1', DISABLE_AUTOUPDATER: '1' };
  writeFileSync(env, Object.entries(vars).map(([k, v]) => `export ${k}=${quote(v)}\n`).join(''), { mode: 0o600 });
  mkdirSync(join(s.home, '.local', 'bin'), { recursive: true });
  writeFileSync(
    join(s.home, '.local', 'bin', 'claude'),
    `#!/bin/sh
engine=${quote(cfg.claude)}
case " $* " in
  *" --input-format "*) ;;
  *) exec "$engine" "$@" ;;
esac
case "$PWD/" in
  /tmp/*|/private/tmp/*) ;;
  *) echo "the live run's engine refuses a work folder outside /tmp: $PWD" >&2; exit 64 ;;
esac
. ${quote(env)}
exec "$engine" --plugin-dir ${quote(s.plugin!)} "$@"
`,
    { mode: 0o755 },
  );
  // the profile's machine route (the engine's own environment decides its inference, as in the terminal) and every new
  // chat's question tool the engine's, so a launch takes the sheet (C5's sheet launch)
  writeFileSync(join(s.profile, 'machine-route.json'), JSON.stringify({ version: 1, defaultRoute: 'machine' }));
  writeFileSync(join(s.profile, 'machine-session-defaults.json'), JSON.stringify({ version: 1, mawsTools: { ...FULL_MAWS_TOOL_SET, question: 'engine' } }));
  // the project trusted and onboarded, as C5's scratch has it, so a launch there asks nothing
  const claudeJson = join(s.config, '.claude.json');
  const doc = JSON.parse(readFileSync(claudeJson, 'utf8')) as { projects: Record<string, Record<string, unknown>> };
  doc.projects[s.work] = { ...doc.projects[s.work], hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true };
  writeFileSync(claudeJson, JSON.stringify(doc));
}

// ---- the phone ---------------------------------------------------------------------------------------------------------
/** A credential as the virtual authenticator exports it (CDP's WebAuthn.Credential), carried whole to the next page. */
type Credential = { signCount: number };

/** One page of the phone's browser, its virtual authenticator holding the phone's passkey (carried across pages). */
class Phone {
  private constructor(
    readonly page: Page,
    private readonly cdp: CDPSession,
    private readonly authenticator: string,
  ) {}

  static async open(context: BrowserContext, credentials: readonly Credential[] = []): Promise<Phone> {
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send('WebAuthn.enable');
    const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
      options: { protocol: 'ctap2', ctap2Version: 'ctap2_1', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
    });
    for (const credential of credentials) await cdp.send('WebAuthn.addCredential', { authenticatorId, credential: credential as never });
    return new Phone(page, cdp, authenticatorId);
  }

  async credentials(): Promise<Credential[]> {
    return (await this.cdp.send('WebAuthn.getCredentials', { authenticatorId: this.authenticator })).credentials;
  }

  /** The passkey's gestures so far: the authenticator's signature counters, summed. */
  async gestures(): Promise<number> {
    return (await this.credentials()).reduce((n, c) => n + c.signCount, 0);
  }

  marks(): Promise<Marks> {
    return this.page.evaluate(() => (globalThis as unknown as { __c63: Marks }).__c63);
  }

  /** The page closed (its channel with it), its passkey kept for the next page. */
  async close(): Promise<Credential[]> {
    const kept = await this.credentials();
    await this.page.close();
    return kept;
  }
}

const sheetOf = (page: Page) => page.getByTestId('channel-sheet');
const cardOf = (page: Page, id: string) => sheetOf(page).locator(`[data-sheet-question="${id}"]`);
const footOf = (page: Page) => sheetOf(page).locator('[data-sheet-foot]');

async function visible(locator: Locator, ms = 30_000): Promise<void> {
  await locator.first().waitFor({ state: 'visible', timeout: ms });
}

/** The ids of the open cards the sheet draws, in its order. */
const cardIds = (page: Page) => sheetOf(page).locator('[data-sheet-question]').evaluateAll((nodes) => nodes.map((n) => n.getAttribute('data-sheet-question')));

describe.skipIf(process.env.MAWS_LIVE !== '1')('the sheet on the phone, live (C6.3 M7, B18)', () => {
  it('a paired phone reads, answers, dismisses and takes back a real terminal session’s and a MAWS-run session’s sheet; a quiet Mac pushes once', async () => {
    // what the run started, for its teardown (a holder: what a step's closure assigns, the teardown reads as assigned)
    const rt: {
      browser: Browser | null; context: BrowserContext | null; phone: Phone | null; credentials: Credential[]; fake: FakeSminos | null; keeper: MachineLink | null;
      stopHub: (() => Promise<void>) | null; daemon: Daemon | null; terminals: Terminals | null; supervisor: () => number | undefined;
    } = { browser: null, context: null, phone: null, credentials: [], fake: null, keeper: null, stopHub: null, daemon: null, terminals: null, supervisor: () => undefined };
    const roots = new Set<number>(); // every engine, the engine host and the daemon: the teardown ends each one's whole tree
    let failure: unknown = null;
    let cfg: LiveConfig | null = null;
    let s: Scratch | null = null;
    const asRun: Record<string, number | string | null> = {};
    const head = spawnSync('git', ['rev-parse', '--short=9', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).stdout.trim();
    try {
      cfg = liveConfig();
      // what is left of C6.3's cap for all its live work (US$0.50, every attempt included), said by whoever runs it
      const budget = Number(process.env.SHEET_LIVE_BUDGET);
      if (!(budget > 0 && budget <= 0.5)) throw new Error(`SHEET_LIVE_BUDGET names what is left of the cap: above 0 and at most 0.50, not ${process.env.SHEET_LIVE_BUDGET}`);
      mkdirSync(cfg.out, { recursive: true });
      const config = cfg;
      const scratch = (s = writeScratch(config));
      assertScratch({ root: scratch.root, home: scratch.home, config: scratch.config, sminosHome: scratch.sminosHome, work: scratch.work, profile: scratch.profile, out: config.out, TMPDIR: tmpdir() });
      writeEngine(config, scratch);
      const spend = () => spendOf(scratch);
      const log = (step: string, evidence: Record<string, unknown>) =>
        appendFileSync(join(config.out, 'steps.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), step, load: loadavg().map((n) => n.toFixed(2)), spend: spend().usd, ...evidence })}\n`);
      /** Refuses to go on once the spend has passed 85% of the budget: before every step or act that spends. */
      const guard = (before: string) => {
        const { usd } = spend();
        // a spend that cannot be priced, or is not a number, stops the run as one past the cap does
        if (usd === null || !Number.isFinite(usd)) throw new Error(`the spend cannot be priced: ${JSON.stringify(spend())}`);
        if (usd > budget * 0.85) throw new Error(`stopped before ${before}: the spend, US$${usd.toFixed(4)}, is past 85% of the budget`);
      };
      const daemon = (rt.daemon = new Daemon(config, scratch));
      const terminals = new Terminals(config, scratch);
      const pane = 'main';
      const skipTerminal = process.env.SHEET_LIVE_SKIP_TERMINAL === '1';
      const step = async (n: string, name: string, body: () => Promise<Record<string, unknown>>, { model = false } = {}) => {
        if (Number(n) > config.until) return;
        if (model) guard(`step ${n}`);
        const label = `${n}-${name}`;
        try {
          log(label, { ok: true, ...(await body()) });
        } catch (error) {
          log(label, { ok: false, error: String(error).slice(0, 4_000) });
          for (const keep of [
            () => writeFileSync(join(config.out, `${label}-FAILED-pane.txt`), terminals.pane(pane)),
            () => writeFileSync(join(config.out, `${label}-FAILED-mawsd.log`), daemon.log().slice(-60_000)),
            () => writeFileSync(join(config.out, `${label}-FAILED-host.log`), readFileSync(join(scratch.profile, 'supervisor', 'host.log'), 'utf8').slice(-60_000)),
            async () => rt.phone !== null && !rt.phone.page.isClosed() && (await rt.phone.page.screenshot({ path: join(config.out, `${label}-FAILED.png`), fullPage: true })),
          ])
            await Promise.resolve().then(keep).catch(() => undefined);
          throw error;
        }
      };
      log('0-admission', { head, budget, skipTerminal, until: config.until });

      // ---- 1. the hub serving the page, the daemon enrolled and listed, the phone paired; the board empty ---------------
      const preload = join(scratch.root, 'fake-tailnet.cjs');
      writeFileSync(preload, FAKE_TAILNET);
      const { hub, stop: stopHub } = await startMiniflareHub();
      rt.stopHub = stopHub;
      // the phone's origin: WebAuthn takes `localhost` as a relying party, never an IP address, and the endpoint checks an
      // assertion's origin against the hub its enrollment named, so the machine enrolls at the same origin
      const url = hub.url.replace('127.0.0.1', 'localhost');
      const admin = ((await (await hub.fetchAs(ADMIN, '/api/me')).json()) as { member: { id: string } }).member.id;
      const a1: TestDevice = await newDevice('a1');
      const chain: SignedOrgState[] = [];
      const publish = async (state: SignedOrgState) => {
        const response = await hub.fetchAs(ADMIN, '/api/org/state', { body: state });
        if (response.status !== 201) throw new Error(`state: ${response.status} ${await response.text()}`);
        chain.push(state);
      };
      await publish(await genesis(ORG, admin, a1, await generateSigningKey()));
      // the admin's phone as the hub's pushes reach it: a stand-in push subscription, decrypted as the phone would
      const pushUa: UserAgent = await userAgent(`https://push.test/c63-phone-${randomUUID()}`);
      const subscribed = await hub.fetchAs(ADMIN, '/api/push/subscriptions', { method: 'PUT', body: { endpoint: pushUa.endpoint, keys: pushUa.keys } });
      if (subscribed.status !== 200) throw new Error(`push subscription: ${subscribed.status}`);
      const pushesFor = async (session: string): Promise<{ kind: string; machine: string; project: string }[]> => {
        const out: { kind: string; machine: string; project: string; session: string }[] = [];
        for (const push of hub.pushes) if (push.endpoint === pushUa.endpoint) out.push(JSON.parse(new TextDecoder().decode(await decrypt(pushUa, push.body))) as (typeof out)[number]);
        return out.filter((notice) => notice.session === session);
      };
      const project = randomUUID(); // sminos's project id, which the hub's project log takes
      const port = await freePort();
      let ref = '';
      const endpointDir = join(scratch.profile, 'mawsd', 'endpoint');
      const daemonEnv = { MAWS_ENDPOINT_DIRECT: '1', MAWS_ENDPOINT_PORT: String(port), NODE_OPTIONS: `--require ${preload}`, MAWS_SPINE_QUIET_MS: '5000', MAWS_MACHINE_NAME: MACHINE };
      const members = new Map<string, Record<string, unknown>>(); // the member frames sminos states, by engine session
      const member = (session: string, frame: Record<string, unknown>) => {
        members.set(session, frame);
        rt.fake?.send(frame);
      };
      /** sminos on the daemon's RL10 socket: hello, the project's presence and log-plane hello, its members, restated. */
      const sminosOn = async () => {
        const rl10Path = join(endpointDir, 'rl10.json');
        const opened = await until('sminos’s hello welcomed on the RL10 socket', 60_000, async () => {
          if (!existsSync(rl10Path)) return null;
          const rl10 = JSON.parse(readFileSync(rl10Path, 'utf8')) as { socket: string; token: string };
          try {
            const sm = await FakeSminos.open(rl10.socket);
            sm.send(helloFrame(rl10.token, 'c63-live'));
            await sm.next((frame) => frame.t === 'welcome', 'the endpoint’s welcome', 10_000);
            return sm;
          } catch {
            return null;
          }
        });
        rt.fake = opened;
        for (const frame of projectFrames(project, MACHINE, [scratch.work])) opened.send(frame);
        for (const frame of members.values()) opened.send(frame);
        opened.send(restatedFrame());
        return opened;
      };
      const supervisorPid = () => readLock(join(scratch.profile, 'supervisor'))?.pid;
      rt.supervisor = supervisorPid;
      const cardsAt = (session: string) => `${url}/cards/${encodeURIComponent(ref)}/${encodeURIComponent(session)}`;
      const reopen = async (): Promise<Phone> => (rt.phone = await Phone.open(rt.context!, rt.credentials));
      const shut = async () => {
        if (rt.phone !== null && !rt.phone.page.isClosed()) rt.credentials = await rt.phone.close();
        rt.phone = null;
      };
      const phoneNow = (): Phone => {
        if (rt.phone === null) throw new Error('the phone has no page open');
        return rt.phone;
      };
      /** The board's count for `listing`, or null where it lists no such session, once it reads `want`. */
      const board = async (listing: string, want: number | null, ms = 60_000): Promise<number | null> => {
        const p = phoneNow().page;
        await p.goto(`${url}/cards`);
        await visible(p.locator(`[data-cards-machine="${ref}"]`), 30_000);
        const row = p.locator(`[data-cards-session="${listing}"]`);
        const read = async () => ((await row.count()) === 0 ? null : Number(await row.getAttribute('data-pending')));
        await until(`the board reading ${want === null ? 'no row' : `${want} waiting`} for the session`, ms, async () => ((await read()) === want ? true : null), () => 'the board read otherwise');
        return read();
      };
      /** The page's cards of `session` drawn with `n` open cards: the time from the navigation, in ms. */
      const openCards = async (session: string, n: number): Promise<number> => {
        const p = phoneNow().page;
        const t0 = performance.now();
        await p.goto(cardsAt(session));
        await until(`the sheet drawn with ${n} cards`, 60_000, async () => ((await cardIds(p)).length === n ? true : null));
        return performance.now() - t0;
      };
      /** The act the press made: the gesture, its `ack` and its `done`, from the page's marks after `since`. */
      const actAfter = async (since: number): Promise<{ ackMs: number; doneMs: number; ack: Mark; done: Mark }> => {
        const got = await until('the act’s gesture, ack and done', 90_000, async () => {
          const marks = await phoneNow().marks();
          const gesture = marks.gestures.find((at) => at >= since);
          if (gesture === undefined) return null;
          const ack = marks.messages.find((m) => m.t === 'ack' && m.at >= gesture);
          const done = ack && marks.messages.find((m) => m.t === 'done' && m.opId === ack.opId && m.at >= gesture);
          return ack && done ? { gesture, ack, done } : null;
        });
        expect(got.ack.state, `ack ${JSON.stringify(got.ack)}`).toBe('accepted');
        return { ackMs: got.ack.at - got.gesture, doneMs: got.done.at - got.gesture, ack: got.ack, done: got.done };
      };
      const now = async () => phoneNow().page.evaluate(() => performance.now());
      const keyOfLine = (session: string, match: (line: Record<string, unknown>) => boolean) => until('the line at the door', 60_000, () => inboxLines(scratch, session).find(match) ?? null);

      await step('1', 'enrolled-paired', async () => {
        await daemon.start(daemonEnv);
        roots.add(daemon.pid!);
        const issued = (await (await hub.fetchAs(ADMIN, '/api/enrollments', { body: {} })).json()) as EnrollmentIssued;
        const code = encodeEnrollmentCodeV2({ hub: url, token: issued.token, roots: [await keyId(a1.stepUp.pub)], recoveryPub: chain[0]!.state.root.recoveryPub, k: base64urlEncode(crypto.getRandomValues(new Uint8Array(32))) });
        const enrolling = cliWithInput(daemon, ['enroll', '--name', MACHINE, '--wait', '60', '--json'], `${code}\n`);
        const key = await until('the posted key', 60_000, async () => {
          const response = await hub.fetchAs(ADMIN, `/api/enrollments/${issued.enrollment.id}/key`);
          return response.status === 200 ? ((await response.json()) as EnrollmentKey) : (await response.body?.cancel(), null);
        });
        await publish(
          await successor(chain.at(-1)!, [a1], (state) => {
            state.machines.push({ name: MACHINE, ref: key.ref, pub: key.pub, owners: [admin] });
            state.machineNames.push({ name: MACHINE, ref: key.ref });
          }),
        );
        const enrolled = await enrolling;
        expect(enrolled.status, `${enrolled.stdout}${enrolled.stderr}`).toBe(0);
        ref = key.ref;
        const endpoint = await until('the hub link connected', 60_000, async () => {
          const ran = await daemon.cli('endpoint', 'status', '--json');
          const status = ran.code === 0 ? (JSON.parse(ran.out) as { enrollment: string; hub: { connected: boolean } }) : null;
          return status !== null && status.hub.connected ? status : null;
        }, () => daemon.log().slice(-4_000));
        await sminosOn();
        // the count's baseline (V19): taken at the first start of a build that counts, before any question is asked
        const counted = join(endpointDir, 'sheet-counted.json');
        const baseline = await until('the count’s baseline written', 120_000, () => {
          if (!existsSync(counted)) return null;
          const kept = JSON.parse(readFileSync(counted, 'utf8')) as { sheets: Record<string, unknown> | null };
          return kept.sheets !== null && typeof kept.sheets === 'object' ? kept : null;
        }, () => daemon.log().slice(-4_000));

        // the phone: Chromium at a phone's viewport, signed in as the org's admin, paired through the Device panel
        rt.browser = await chromium.launch({ headless: true });
        rt.context = await rt.browser.newContext({ ...PHONE });
        await rt.context.addInitScript(INSTRUMENT);
        const p = (await reopen()).page;
        await p.goto(`${url}/standin/login?email=${encodeURIComponent(ADMIN)}&redirect=${encodeURIComponent('/cards')}`);
        const k = crypto.getRandomValues(new Uint8Array(16));
        const headState = chain.at(-1)!.state;
        const pairingCode = encodePairingCode({ hub: url, org: ORG, member: admin, roots: headState.root.keys, recoveryPub: headState.root.recoveryPub, k: base64urlEncode(k) });
        const menu = p.getByTestId('menu');
        await visible(p.getByTestId('cards-list'), 30_000);
        if ((await menu.count()) > 0 && (await menu.isVisible())) {
          await menu.click();
          await p.getByRole('dialog', { name: 'Menu' }).getByRole('button', { name: 'Device', exact: true }).click();
        } else await p.getByRole('button', { name: 'Device', exact: true }).click();
        const panel = p.getByRole('dialog', { name: 'Device' });
        await panel.getByLabel('Pairing code').fill(pairingCode);
        await panel.getByRole('button', { name: 'Pair this device' }).click();
        await until('the pairing waiting for approval', 30_000, async () => /waiting for approval/i.test((await panel.getByTestId('device-state').textContent()) ?? ''));
        // the Mac's approval, as `deployment admin pair` gives it: the one pending entry answering the code's secret,
        // judged, endorsed by the admin's Mac and signed into a successor
        const { pending } = (await (await hub.fetchAs(ADMIN, PENDING_DEVICES_PATH)).json()) as { pending: PendingDevice[] };
        const listed = new Set(chain.at(-1)!.state.members.flatMap((m) => m.devices.map((d) => d.id)));
        const answering: Device[] = [];
        for (const entry of pending) {
          const judged = await judgeEntry(entry, { org: ORG, member: admin, k, class: 'web-cards', listed });
          if (judged.ok) answering.push(judged.device);
        }
        expect(answering, 'one entry answers the pairing code').toHaveLength(1);
        const endorsement = await endorseDevice(ORG, admin, answering[0]!, a1.stepUp.privateKey, a1.stepUp.pub);
        await publish(await successor(chain.at(-1)!, [a1], (state) => void state.members.find((m) => m.id === admin)!.devices.push({ ...answering[0]!, endorsement })));
        await until('the device listed', 30_000, async () => /Listed, version \d+/.test((await panel.getByTestId('device-state').textContent()) ?? ''));
        await p.keyboard.press('Escape');
        // the board: the machine online, nothing waiting
        await p.goto(`${url}/cards`);
        const machine = p.locator(`[data-cards-machine="${ref}"]`);
        await visible(machine, 30_000);
        await until('the machine online on the board', 30_000, async () => ((await machine.getByTestId('cards-machine-state').textContent()) === 'online' ? true : null));
        expect(await machine.locator('[data-cards-session]').count(), 'the board lists no session').toBe(0);
        expect(await machine.textContent(), 'and says nothing waits').toContain('Nothing waiting');
        await p.screenshot({ path: join(config.out, '1-board-empty.png') });
        return { endpoint: { enrollment: endpoint.enrollment, connected: endpoint.hub.connected }, ref, baseline: { sheets: Object.keys(baseline.sheets ?? {}).length }, device: answering[0]!.class, gestures: await phoneNow().gestures() };
      });

      // ---- the terminal session: steps 2 to 9 -------------------------------------------------------------------------
      let sid = '';
      const terminalMember = (state: string) => ({ t: 'member', session: sid, alias: 'main', project, lane: 'A', state, title: 'Harbour timetable', cwd: scratch.work, launch: 'L1', owners: [admin], ownersProof: [], origin: { kind: 'terminal' }, access: 'listed' });
      const rows = () => transcriptRows(scratch, sid);
      const state = () => recordState(scratch, sid);
      const stateFile = (session: string) => join(recordDir(scratch, session), 'state.json');

      if (!skipTerminal) {
        // ---- 2. a terminal session asks three questions in one call: one push, `waiting`; the board reads 3 ------------
        await step('2', 'asked', async () => {
          rt.terminals = terminals;
          const opened = await terminals.open(pane);
          sid = opened.sid;
          roots.add(opened.pid);
          member(sid, terminalMember('idle'));
          const pushedBefore = (await pushesFor(sid)).length;
          await terminals.say(pane, REPEAT + ASK_THREE);
          const call = await until('the call of three', TURN_MS, () => sheetCalls(rows()).find((c) => c.result !== null && (c.input.ask?.length ?? 0) === 3), () => terminals.pane(pane));
          expect(state().questions.map((q) => q.id), 'three open questions').toEqual(['q1', 'q2', 'q3']);
          expect(state().questions.some((q) => (q.references ?? []).some((r) => r.path.endsWith('README.md'))), 'one references README.md').toBe(true);
          const writtenAt = statSync(stateFile(sid)).mtimeMs;
          const pushed = await until('the push for the session', 120_000, async () => {
            const got = await pushesFor(sid);
            return got.length > pushedBefore ? { got, at: Date.now() } : null;
          }, () => daemon.log().slice(-4_000));
          await idle(scratch, sid);
          await sleep(5_000); // nothing more pushes for the same ask
          const all = await pushesFor(sid);
          expect(all.slice(pushedBefore), 'one push, waiting, naming the machine and the session').toEqual([{ project, machine: ref, session: sid, kind: 'waiting' }]);
          expect(await board(sid, 3), 'the board: 3 waiting').toBe(3);
          await phoneNow().page.screenshot({ path: join(config.out, '2-board-three.png') });
          return { session: '<session>', result: call.result, pushes: all.length - pushedBefore, writeToPushMs: round(pushed.at - writtenAt) };
        }, { model: true });

        // ---- 3. the session's cards: three cards in the record's order; navigation to drawn, median of three --------
        await step('3', 'drawn', async () => {
          const times: number[] = [];
          for (let n = 0; n < 3; n++) {
            times.push(await openCards(sid, 3));
            expect(await cardIds(phoneNow().page), 'three cards in the record’s order').toEqual(['q1', 'q2', 'q3']);
          }
          const h2 = (await phoneNow().marks()).messages.find((m) => m.t === 'h2')?.capabilities ?? null;
          if (h2 !== null) expect(h2, 'the endpoint’s h2 lists rl2.sheet-cards').toContain('rl2.sheet-cards');
          asRun.drawn = round(median(times));
          await phoneNow().page.screenshot({ path: join(config.out, '3-cards.png'), fullPage: true });
          return { times: times.map(round), median: asRun.drawn, h2 };
        });

        // ---- 4. the README's reference opened: its text drawn; one body call, after the tap; median of three ----------
        await step('4', 'body', async () => {
          const holder = state().questions.find((q) => (q.references ?? []).some((r) => r.path.endsWith('README.md')))!.id;
          const times: number[] = [];
          const calls: { before: number; after: number }[] = [];
          const gestures = await phoneNow().gestures();
          for (let n = 0; n < 3; n++) {
            await openCards(sid, 3);
            const p = phoneNow().page;
            const bodies = async () => (await phoneNow().marks()).messages.filter((m) => m.t === 'result' && m.kind === 'text').length;
            const before = await bodies();
            const t0 = performance.now();
            await cardOf(p, holder).getByRole('button', { name: /README\.md/ }).click();
            const body = cardOf(p, holder).locator('[data-reference-body="text"]');
            await visible(body, 30_000);
            times.push(performance.now() - t0);
            expect(await body.textContent(), 'the text the file held when it was asked').toContain('Harbour timetable');
            calls.push({ before, after: (await bodies()) - before });
          }
          expect(calls.every((c) => c.before === 0 && c.after === 1), `one body call per open, none before the tap: ${JSON.stringify(calls)}`).toBe(true);
          expect(await phoneNow().gestures(), 'a body asks no gesture').toBe(gestures);
          asRun.body = round(median(times));
          return { holder, times: times.map(round), median: asRun.body, calls };
        });

        // ---- 5. the first question answered under one gesture: accepted, delivered, quoted; the board reads 2 ---------
        await step('5', 'answered', async () => {
          await idle(scratch, sid);
          await openCards(sid, 3);
          const p = phoneNow().page;
          const pushedBefore = (await pushesFor(sid)).length;
          const gestures = await phoneNow().gestures();
          await cardOf(p, 'q1').getByLabel('Your answer to q1').fill(ANSWER);
          const since = await now();
          await footOf(p).getByRole('button', { name: 'Send 1 answer' }).click();
          const act = await actAfter(since);
          expect(await phoneNow().gestures(), 'one gesture for the Send').toBe(gestures + 1);
          const line = await keyOfLine(sid, (l) => l.kind === 'answer' && l.id === 'q1');
          expect(line.by, 'the inbox’s line reads by desk').toBe('desk');
          expect(act.done.outcome?.results?.find((r) => r.key === line.key)?.state, 'the door applied it').toBe('applied');
          let sawAccepted = false;
          await until('the answer delivered', TURN_MS, async () => {
            sawAccepted ||= (await sheetOf(p).getByText('Accepted. Not delivered yet.').count()) > 0;
            return state().closed.q1?.deliveredAt !== undefined;
          }, () => terminals.pane(pane));
          await idle(scratch, sid);
          const carrying = envelopes(rows()).filter((e) => e.blocks.some((b) => b.keys.includes(String(line.key))));
          expect(carrying, 'one envelope carries the answer').toHaveLength(1);
          const quoting = messagesAfter(rows(), carrying[0]!.index).filter((m) => m.includes(ANSWER));
          expect(quoting.length, 'the agent’s next message quotes the answer').toBeGreaterThanOrEqual(1);
          await until('q1’s card closed on the phone', 30_000, async () => (!(await cardIds(p)).includes('q1') ? true : null));
          expect(await board(sid, 2), 'the board: 2 waiting').toBe(2);
          await sleep(3_000);
          expect((await pushesFor(sid)).length, 'no new push').toBe(pushedBefore);
          asRun.putAck = round(act.ackMs);
          asRun.putDone = round(act.doneMs);
          return { ackMs: asRun.putAck, doneMs: asRun.putDone, entry: act.done.outcome, by: line.by, sawAccepted, envelope: carrying[0]!.kind, reply: quoting[0]!.slice(0, 400) };
        }, { model: true });

        // ---- 6. the second question dismissed: one gesture, at the press; the dismissal stands for the agent -------------
        await step('6', 'dismissed', async () => {
          await openCards(sid, 2);
          const p = phoneNow().page;
          const gestures = await phoneNow().gestures();
          const since = await now();
          await cardOf(p, 'q2').getByRole('button', { name: 'Dismiss', exact: true }).click();
          const act = await actAfter(since);
          expect(await phoneNow().gestures(), 'one gesture, at the press').toBe(gestures + 1);
          const line = await keyOfLine(sid, (l) => l.kind === 'dismiss' && l.id === 'q2');
          expect(line.by).toBe('desk');
          // a running session's dismissal is applied at the door: the card leaves the open ones for its outcome, "Dismissed",
          // accepted and not delivered until the next prompt carries it (a hidden row, with Take back, is a queued one's)
          expect(act.done.outcome?.results?.find((r) => r.key === line.key)?.state, 'the door applied it').toBe('applied');
          await visible(sheetOf(p).locator('[data-sheet-outcome="q2"]'), 30_000);
          expect(await cardIds(p), 'q2 no longer an open card').toEqual(['q3']);
          expect(await board(sid, 1), 'the board: 1 waiting').toBe(1);
          // the agent is told at its next turn (the dismissal rides the next prompt; it wakes nothing): step 7's ask
          return { ackMs: round(act.ackMs), doneMs: round(act.doneMs), entry: act.done.outcome, by: line.by };
        });

        // ---- 7. the page closed; after the release, one more question: loaded by the event, pushed once --------------
        await step('7', 'quiet', async () => {
          await shut();
          const releasedLines = () => daemon.log().split('\n').filter((l) => l.includes('[spine] released')).length;
          const before = releasedLines();
          await until('[spine] released', 120_000, () => releasedLines() > before || null, () => daemon.log().slice(-4_000));
          const logAt = daemon.log().length; // what the log holds from here is this step's
          const pushedBefore = (await pushesFor(sid)).length;
          const calls = sheetCalls(rows()).length;
          guard('step 7’s ask');
          await terminals.say(pane, ASK_ONE);
          const asked = await until('the one more question in the record', TURN_MS, () => (state().questions.some((q) => q.id === 'q4') ? statSync(stateFile(sid)).mtimeMs : null), () => terminals.pane(pane));
          const pushedAt = await until('its push', 180_000, async () => ((await pushesFor(sid)).length > pushedBefore ? Date.now() : null), () => daemon.log().slice(logAt));
          await until('the agent’s call answered', TURN_MS, () => sheetCalls(rows()).slice(calls).find((c) => c.result !== null));
          await idle(scratch, sid);
          await sleep(10_000);
          const since = daemon.log().slice(logAt);
          expect(since, 'the spine loaded by the event').toContain('[spine] loading (event)');
          expect(since.includes('spawned a supervisor') || since.includes('connected to supervisor pid'), 'no engine host started').toBe(false);
          expect((await pushesFor(sid)).slice(pushedBefore), 'exactly one more push, waiting').toEqual([{ project, machine: ref, session: sid, kind: 'waiting' }]);
          // the dismissal of step 6 reached the agent with this prompt
          const told = envelopes(rows()).filter((e) => e.blocks.some((b) => b.dismissed.includes('q2')));
          expect(told.length, 'the agent told q2 was dismissed').toBeGreaterThanOrEqual(1);
          asRun.quietPush = round(pushedAt - asked);
          // opened again: the new question, and 2 waiting; it is answered under one gesture, 1 waiting, no new push
          await reopen();
          expect(await board(sid, 2), 'the board: 2 waiting').toBe(2);
          await openCards(sid, 2);
          const p = phoneNow().page;
          expect(await cardIds(p)).toEqual(['q3', 'q4']);
          const gestures = await phoneNow().gestures();
          const t = await now();
          guard('step 7’s answer');
          await cardOf(p, 'q4').getByRole('radio', { name: 'Skip it' }).click();
          await footOf(p).getByRole('button', { name: 'Send 1 answer' }).click();
          await actAfter(t);
          expect(await phoneNow().gestures()).toBe(gestures + 1);
          expect(await board(sid, 1), 'the board: 1 waiting').toBe(1);
          await until('q4 delivered', TURN_MS, () => state().closed.q4?.deliveredAt !== undefined, () => terminals.pane(pane));
          await idle(scratch, sid);
          expect((await pushesFor(sid)).length, 'no new push').toBe(pushedBefore + 1);
          return { writeToPushMs: asRun.quietPush, loadLines: since.split('\n').filter((l) => l.includes('[spine] load')).map((l) => l.replace(/^\S+\s+/, '')), dismissalTold: told[0]!.kind };
        }, { model: true });

        // ---- 8. the daemon stopped and started again over the same profile: no push; the board unchanged -------------
        await step('8', 'restart', async () => {
          const pushedBefore = (await pushesFor(sid)).length;
          const all = hub.pushes.length;
          rt.fake?.close();
          rt.fake = null;
          await daemon.stop();
          await daemon.start(daemonEnv);
          roots.add(daemon.pid!);
          await until('the hub link connected again', 60_000, async () => {
            const ran = await daemon.cli('endpoint', 'status', '--json');
            return ran.code === 0 && (JSON.parse(ran.out) as { hub: { connected: boolean } }).hub.connected;
          });
          await sminosOn();
          await sleep(30_000);
          expect((await pushesFor(sid)).length, 'no push after the restart').toBe(pushedBefore);
          expect(hub.pushes.length, 'nor any other').toBe(all);
          expect(await board(sid, 1), 'the board unchanged: 1 waiting').toBe(1);
          return { pushes: hub.pushes.length - all };
        });

        // ---- 9. the terminal closed: an answer queued, the board drops the session; Take back; answered again -----------
        await step('9', 'stopped', async () => {
          terminals.close(pane);
          await until('the session’s engine gone', 30_000, () => presences(scratch).every((p) => p.sid !== sid));
          member(sid, terminalMember('stopped'));
          const pushedBefore = (await pushesFor(sid)).length;
          await openCards(sid, 1);
          const p = phoneNow().page;
          const gestures = await phoneNow().gestures();
          await cardOf(p, 'q3').getByLabel('Your answer to q3').fill(QUEUED);
          let t = await now();
          await footOf(p).getByRole('button', { name: 'Send 1 answer' }).click();
          const sent = await actAfter(t);
          const answer = await keyOfLine(sid, (l) => l.kind === 'answer' && l.id === 'q3');
          expect(sent.done.outcome?.results?.find((r) => r.key === answer.key)?.state, 'the door queued it').toBe('queued');
          await visible(cardOf(p, 'q3').getByText(/^Queued\./), 30_000);
          await visible(cardOf(p, 'q3').getByRole('button', { name: 'Take back' }), 30_000);
          expect(await phoneNow().gestures()).toBe(gestures + 1);
          expect(await board(sid, null), 'the board no longer lists the session').toBeNull();
          await openCards(sid, 1);
          t = await now();
          await cardOf(p, 'q3').getByRole('button', { name: 'Take back' }).click();
          await actAfter(t);
          const retract = await keyOfLine(sid, (l) => l.kind === 'retract' && l.target === answer.key);
          expect(retract.by).toBe('desk');
          expect(await phoneNow().gestures(), 'Take back: one gesture').toBe(gestures + 2);
          await until('the card a draft again', 30_000, async () => ((await cardOf(p, 'q3').getByText(/^Queued\./).count()) === 0 && (await cardOf(p, 'q3').getByLabel('Your answer to q3').isVisible()) ? true : null));
          expect(await board(sid, 1), 'the board: 1 waiting').toBe(1);
          await sleep(5_000);
          expect((await pushesFor(sid)).length, 'no push for the take back').toBe(pushedBefore);
          await openCards(sid, 1);
          await cardOf(p, 'q3').getByLabel('Your answer to q3').fill(QUEUED);
          t = await now();
          await footOf(p).getByRole('button', { name: 'Send 1 answer' }).click();
          await actAfter(t);
          expect(await phoneNow().gestures()).toBe(gestures + 3);
          await visible(cardOf(p, 'q3').getByText(/^Queued\./), 30_000);
          expect(await board(sid, null), 'the board no longer lists the session').toBeNull();
          // the session's address still opens its sheet
          await p.goto(`${url}/cards/${encodeURIComponent(ref)}/s/${sid}`);
          await visible(cardOf(p, 'q3').getByText(/^Queued\./), 60_000);
          await p.screenshot({ path: join(config.out, '9-address-queued.png'), fullPage: true });
          expect((await pushesFor(sid)).length, 'no new push').toBe(pushedBefore);
          return { queued: sent.done.outcome, retract: retract.by, gestures: (await phoneNow().gestures()) - gestures };
        });
      }

      // ---- 11. a MAWS-run session launched by the rig: steps 2 to 6 while it runs; stopped, its host parked, an answer
      // queued from the phone; resumed, the agent receives it ----------------------------------------------------------------
      const call = async (name: string, input: unknown, ms = 30_000): Promise<unknown> => {
        if (rt.keeper === null) throw new Error('no machine.sock link');
        const answer = await rt.keeper.request(name, input, ms);
        if (!answer.ok) throw new Error(`${name}: ${answer.error.code}: ${answer.error.message}`);
        return answer.value;
      };
      await step('11', 'maws-run', async () => {
        // a client of machine.sock held for the step, as an app holds a private daemon, so a short idle parks the engine
        // host without the daemon leaving with it
        const reached = await reachMachine(daemonPaths(scratch.profile), { build: 'c63-phone-live' });
        if (!reached.ok) throw new Error(`machine.sock: ${reached.state}: ${reached.why}`);
        rt.keeper = reached.link;
        await call('session.projects.add', { directory: scratch.work });
        guard('the MAWS-run launch');
        const spawned = (await call('session.spawn', { checkout: scratch.work, brief: REPEAT + ASK_THREE, model: 'haiku', permission_mode: 'default' }, 180_000)) as { status: string; appSessionId?: string; reason?: string };
        if (spawned.status !== 'ok') throw new Error(`session.spawn refused: ${spawned.reason}`);
        const app = spawned.appSessionId!;
        type RunStatus = { pid: number | null; engineState: string; turn: unknown };
        const statusOf = async (): Promise<RunStatus> => {
          const got = (await call('session.status', { appSessionId: app })) as RunStatus | { status: RunStatus };
          return 'status' in got ? got.status : got;
        };
        const engine = await until('the MAWS-run session’s engine session', 120_000, async () => {
          const got = (await call('session.get', { appSessionId: app })) as { engineSessionId: string | null } | null;
          return got?.engineSessionId ?? null;
        });
        const pid = (await statusOf()).pid;
        if (pid !== null) roots.add(pid);
        const hostPid = supervisorPid();
        if (hostPid !== undefined) roots.add(hostPid);
        const runMember = (st: string) => ({ t: 'member', session: engine, alias: 'run', project, lane: 'B', state: st, title: 'Harbour timetable, MAWS-run', cwd: scratch.work, owners: [admin], ownersProof: [], origin: { kind: 'maws' }, access: 'listed' });
        member(engine, runMember('idle'));
        const runState = () => recordState(scratch, engine);
        const runRows = () => transcriptRows(scratch, engine);
        const runIdle = async () => {
          let calm: number | null = null;
          await until('the MAWS-run session idle', 240_000, async () => {
            const st = await statusOf();
            if (st.engineState !== 'idle' || st.turn !== null) return (calm = null);
            calm ??= Date.now();
            return Date.now() - calm >= 3_000 || null;
          });
        };
        const note: Record<string, unknown> = { app: '<app session>', engine: '<engine session>' };

        // 2: asked, one push, the board reads 3 under the app session id
        const pushedBefore = (await pushesFor(app)).length;
        await until('the MAWS-run call of three', TURN_MS, () => existsSync(stateFile(engine)) && runState().questions.length === 3, () => daemon.log().slice(-4_000));
        const writtenAt = statSync(stateFile(engine)).mtimeMs;
        expect(runState().questions.map((q) => q.id)).toEqual(['q1', 'q2', 'q3']);
        const pushedAt = await until('the push for the MAWS-run session', 120_000, async () => ((await pushesFor(app)).length > pushedBefore ? Date.now() : null), () => daemon.log().slice(-4_000));
        await runIdle();
        await sleep(5_000);
        expect((await pushesFor(app)).slice(pushedBefore), 'one push, waiting, under the app session id').toEqual([{ project, machine: ref, session: app, kind: 'waiting' }]);
        if (rt.phone === null) await reopen();
        expect(await board(app, 3), 'the board: 3 waiting').toBe(3);
        asRun.runWriteToPush = round(pushedAt - writtenAt);

        // 3: drawn, median of three
        const drawn: number[] = [];
        for (let n = 0; n < 3; n++) {
          drawn.push(await openCards(app, 3));
          expect(await cardIds(phoneNow().page)).toEqual(['q1', 'q2', 'q3']);
        }
        asRun.runDrawn = round(median(drawn));
        await phoneNow().page.screenshot({ path: join(config.out, '11-cards.png'), fullPage: true });

        // 4: the README's body, median of three (where the agent referenced it)
        const holder = runState().questions.find((q) => (q.references ?? []).some((r) => r.path.endsWith('README.md')))?.id ?? null;
        const bodies: number[] = [];
        if (holder !== null) {
          for (let n = 0; n < 3; n++) {
            await openCards(app, 3);
            const t0 = performance.now();
            await cardOf(phoneNow().page, holder).getByRole('button', { name: /README\.md/ }).click();
            await visible(cardOf(phoneNow().page, holder).locator('[data-reference-body="text"]'), 30_000);
            bodies.push(performance.now() - t0);
          }
          asRun.runBody = round(median(bodies));
        } else asRun.runBody = null;

        // 5: the first question answered: accepted, delivered (MAWS rings the running session), quoted; 2 waiting
        let p = phoneNow().page;
        await openCards(app, 3);
        let gestures = await phoneNow().gestures();
        await cardOf(p, 'q1').getByLabel('Your answer to q1').fill(RUN_ANSWER);
        let t = await now();
        guard('the MAWS-run answer');
        await footOf(p).getByRole('button', { name: 'Send 1 answer' }).click();
        const put = await actAfter(t);
        expect(await phoneNow().gestures()).toBe(gestures + 1);
        const line = await keyOfLine(engine, (l) => l.kind === 'answer' && l.id === 'q1');
        expect(line.by).toBe('desk');
        expect(put.done.outcome?.results?.find((r) => r.key === line.key)?.state, 'the door applied it').toBe('applied');
        await until('the MAWS-run answer delivered', TURN_MS, () => runState().closed.q1?.deliveredAt !== undefined);
        await runIdle();
        const carrying = envelopes(runRows()).filter((e) => e.blocks.some((b) => b.keys.includes(String(line.key))));
        expect(carrying, 'one envelope carries the answer').toHaveLength(1);
        expect(messagesAfter(runRows(), carrying[0]!.index).some((m) => m.includes(RUN_ANSWER)), 'the agent quotes the answer').toBe(true);
        expect(await board(app, 2), 'the board: 2 waiting').toBe(2);
        asRun.runPutAck = round(put.ackMs);
        asRun.runPutDone = round(put.doneMs);

        // 6: the second dismissed, one gesture at the press; 1 waiting
        await openCards(app, 2);
        p = phoneNow().page;
        gestures = await phoneNow().gestures();
        t = await now();
        await cardOf(p, 'q2').getByRole('button', { name: 'Dismiss', exact: true }).click();
        await actAfter(t);
        expect(await phoneNow().gestures()).toBe(gestures + 1);
        expect((await keyOfLine(engine, (l) => l.kind === 'dismiss' && l.id === 'q2')).by).toBe('desk');
        expect(await board(app, 1), 'the board: 1 waiting').toBe(1);

        // stopped, the page closed, its engine host parked (a short idle asked as the app asks it)
        await call('session.stop', { appSessionId: app, reason: 'stop' }, 60_000);
        member(engine, runMember('stopped'));
        await until('the MAWS-run session without a process', 60_000, async () => ((await call('session.get', { appSessionId: app })) as { holder: { kind: string } } | null)?.holder.kind === 'none' || null);
        await shut();
        const parkFrom = daemon.log().length;
        // the app's own setting of its idle (a short one, so the park comes in seconds); where machine.sock does not take
        // it from this client, the default ten minutes stand and the wait covers them
        note.idle = await call('host.configure', { idleExitMs: 15_000 }).then(() => '15 s', (error: unknown) => `default (${String(error).slice(0, 200)})`);
        // parked: the daemon asks the host to exit when idle once no app and no interest held it for the idle time (the
        // phone's cards subscription holds 120 s past its close), and the host leaves once no row is live. What the host
        // says of itself is sampled while the wait runs, for the record where it does not leave.
        let hostSaid: unknown = null;
        let sampled = 0;
        const parked = await until('the engine host parked', note.idle === '15 s' ? 6 * 60_000 : 14 * 60_000, async () => {
          const since = daemon.log().slice(parkFrom);
          const exited = /supervisor pid (\d+) exited/.exec(since);
          if (exited !== null && !(supervisorPid() !== undefined && isAlive(supervisorPid()!))) return exited[0];
          if (Date.now() - sampled >= 15_000) {
            sampled = Date.now();
            hostSaid = await call('host.status', undefined).catch((error: unknown) => String(error).slice(0, 300));
          }
          return null;
        }, () => [`the host said: ${JSON.stringify(hostSaid)}`, `the host's pid ${supervisorPid()} alive: ${supervisorPid() !== undefined && isAlive(supervisorPid()!)}`, `under the scratch: ${processesUnder(scratch.root).map((q) => q.command.replaceAll(scratch.root, '<scratch>').slice(0, 200)).join(' | ')}`, daemon.log().slice(parkFrom).slice(-4_000)].join('\n'));
        note.parked = parked.replace(/\d+/, '<pid>');

        // the open question answered from the phone: queued; then resumed, the agent receives it. The answer itself
        // resumes it: C5's sheet teller starts a session MAWS ran last that has no process once an answer is owed to it,
        // with nothing sent (src/services/sheet/owed.ts), so the Send is the act that spends
        await reopen();
        await openCards(app, 1);
        p = phoneNow().page;
        gestures = await phoneNow().gestures();
        await cardOf(p, 'q3').getByLabel('Your answer to q3').fill(RUN_QUEUED);
        t = await now();
        guard('the queued answer, which resumes the session');
        const resumeFrom = daemon.log().length;
        await footOf(p).getByRole('button', { name: 'Send 1 answer' }).click();
        const queued = await actAfter(t);
        expect(await phoneNow().gestures()).toBe(gestures + 1);
        const queuedLine = await keyOfLine(engine, (l) => l.kind === 'answer' && l.id === 'q3');
        expect(queued.done.outcome?.results?.find((r) => r.key === queuedLine.key)?.state, 'the door queued it').toBe('queued');
        // the card reads queued until the resumed session takes the answer, which may come first: the door's `queued` is the
        // act's evidence, the card's words M5's
        note.cardReadQueued = await visible(cardOf(p, 'q3').getByText(/^Queued\./), 30_000).then(() => true, () => false);
        await p.screenshot({ path: join(config.out, '11-queued.png'), fullPage: true });
        // what woke the parked host (the phone's cards subscription placed: C5's interest), and what resumed the session
        note.woken = daemon.log().slice(parkFrom).split('\n').find((l) => l.includes('wakes the parked engine host'))?.replace(/^\S+\s+/, '') ?? null;
        const byTeller = await until('the session resumed for its sheet', 60_000, () => daemon.log().slice(resumeFrom).includes(`${app}: started for its sheet`) || null).then(() => true, () => false);
        if (byTeller) note.resumed = 'by the sheet teller, for its owed answer';
        else {
          // where the teller has not started it within a minute, it is resumed as the person resumes one from the app
          guard('the resume');
          const started = (await call('session.start', { appSessionId: app, message: { content: 'Go on.', display: 'Go on.' }, options: {} }, 180_000)) as { status: string };
          if (started.status !== 'starting' && started.status !== 'already_live') throw new Error(`the resume answered ${JSON.stringify(started)}`);
          note.resumed = `by session.start (${started.status})`;
        }
        const resumedPid = (await statusOf()).pid;
        if (resumedPid !== null) roots.add(resumedPid);
        const host = supervisorPid();
        if (host !== undefined) roots.add(host);
        await until('the queued answer delivered after the resume', TURN_MS, () => runState().closed.q3?.deliveredAt !== undefined, () => daemon.log().slice(-4_000));
        await runIdle();
        const resumed = envelopes(runRows()).filter((e) => e.blocks.some((b) => b.keys.includes(String(queuedLine.key))));
        expect(resumed, 'one envelope carries the queued answer').toHaveLength(1);
        expect(messagesAfter(runRows(), resumed[0]!.index).some((m) => m.includes(RUN_QUEUED)), 'the agent quotes it').toBe(true);
        note.dismissalTold = envelopes(runRows()).some((e) => e.blocks.some((b) => b.dismissed.includes('q2')));
        return { ...note, drawn: drawn.map(round), bodies: bodies.map(round), put: { ackMs: asRun.runPutAck, doneMs: asRun.runPutDone }, writeToPushMs: asRun.runWriteToPush };
      }, { model: true });
    } catch (error) {
      failure = error;
    } finally {
      const failed: string[] = [];
      if (cfg && s) {
        try {
          const final = spendOf(s);
          appendFileSync(join(cfg.out, 'steps.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), step: 'spend', ...final })}\n`);
          writeFileSync(join(cfg.out, 'as-run.json'), JSON.stringify({ head, bounds: { ACK_MS, SHEET_DONE_MS, SHEET_WATCH_POLL_MS }, ...asRun }, null, 2));
          console.log(`[sheet-phone-live] head ${head}; as run ${JSON.stringify(asRun)}; spend ${JSON.stringify(final)}`);
        } catch (error) {
          console.error('[sheet-phone-live] spend', error);
        }
      }
      // The teardown. Each step is tried whatever the one before did; the scratch goes last, since what still runs under it
      // after everything else stopped is step 10's evidence.
      const attempt = async (what: string, run: () => unknown) => {
        try {
          await run();
        } catch (error) {
          failed.push(`${what}: ${String(error)}`);
        }
      };
      const ended: { pid: number; command: string }[] = [];
      await attempt('the browser', () => rt.browser?.close());
      await attempt('the machine.sock link', () => rt.keeper?.close());
      await attempt('the fake sminos', () => rt.fake?.close());
      // every engine's whole tree and group, the engine host's (every MAWS-run engine under it) and the daemon's, read in
      // one table before anything is signalled: a parent ended first (the terminal's by its tmux server, an engine by
      // its host) would orphan its children out of the walk
      await attempt('the process trees', async () => {
        const host = rt.supervisor();
        if (host !== undefined) roots.add(host);
        const daemonPid = rt.daemon?.pid;
        if (typeof daemonPid === 'number') roots.add(daemonPid);
        ended.push(...(await endTrees([...roots])));
      });
      await attempt('the terminals', () => rt.terminals?.closeAll());
      await attempt('the daemon', () => rt.daemon?.stop());
      await attempt('the hub', () => rt.stopHub?.());
      // ---- 10. everything stopped: nothing runs under the scratch root --------------------------------------------------
      if (cfg && s) {
        const root = s.root;
        let left: { pid: number; command: string }[] = [];
        try {
          await settle('nothing running under the scratch', 20_000, () => (processesUnder(root).length === 0 ? true : null));
        } catch {
          left = processesUnder(root);
          for (const { pid } of left) {
            try {
              process.kill(pid, 'SIGKILL');
            } catch {
              // gone
            }
          }
          failed.push(`step 10: ${left.length} process(es) still ran under the scratch after the teardown: ${left.map((p) => p.command.replaceAll(root, '<scratch>')).join(' | ')}`);
        }
        appendFileSync(join(cfg.out, 'steps.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), step: '10-stopped', ok: left.length === 0, left: left.length, ended: ended.map((p) => p.command.replaceAll(root, '<scratch>').slice(0, 160)) })}\n`);
      }
      if (s) {
        const scratch = s;
        await attempt('the scratch', () => removeScratch(scratch));
      }
      if (cfg) appendFileSync(join(cfg.out, 'steps.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), step: 'teardown', ok: failed.length === 0, failed })}\n`);
      if (failure === null && failed.length > 0) failure = new Error(`the teardown failed: ${failed.join('; ')}`);
    }
    if (failure !== null) throw failure;
  }, 3 * 60 * 60_000);
});

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}
