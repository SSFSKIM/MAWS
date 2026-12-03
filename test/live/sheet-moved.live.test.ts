// The question sheet's C8 live run (docs/doperpowers/plans/2026-12-02-question-sheet-c8-moved-conversation.md, M5, "The
// live rig, a real model", Concrete Steps 1 to 7): on one Mac, a terminal session X asks one question on its sheet; the
// conversation moves to the background, by ← and then, in a second round, by `/background`, and goes on in a session Y
// whose start adopts X's record. Through the move the app's daemon, the endpoint and a paired phone follow the record:
// the count stays the same, no second push is sent, the item keeps its id, the phone's card opened at the address the
// terminal now prints stays live for a revision, a native device granted on X alone is refused and one granted on Y
// reads and puts, and the phone's answer reaches Y's transcript once. The times go to the "As run" table.
//
// C6.3's and C6.4's rigs are the model, and their pieces are shared (test/live/support/cards-phone.ts; C4's scratch,
// daemon and terminals in apps/sheet-page/e2e/live.ts): one scratch root under /tmp, a scratch `mawsd` with the page on,
// enrolled to desk-hub in Miniflare in this process, which serves built desk-web; a fake sminos on the daemon's RL10
// socket that relays the session's project by the id the real `sminos` gives it and states the sessions, X with a share
// to member B and Y with a share to member C (as the endpoint's suite for M4 states them); Chromium with a virtual
// passkey paired as the admin's `web-cards` device; B's and C's native devices dialled directly, as C6.1's is. After ←
// the terminal returns to the moved session (Enter in the agents view), so it is a client of Y; `/background` ends the
// terminal, and Y is opened again with `claude attach`. The engine's background host that runs Y is the scratch
// configuration's own, and the teardown ends it. `<new>` is a doperpowers checkout that publishes the pinned set.
//
// It spends model calls (short turns of a small model, through the gateway on the Mac's loopback), so it runs by hand,
// on a Mac, under the load rule, the tree built first:
//
//   pnpm install && pnpm build && pnpm --filter desk-web build
//   SHEET_LIVE_DOPERPOWERS=<new> SHEET_LIVE_OUT=/tmp/<a new directory> SHEET_LIVE_PORT=<a free port> \
//   [SHEET_LIVE_CLAUDE=<claude>] [SHEET_LIVE_MODEL=haiku] SHEET_LIVE_BUDGET=<US$ left of the cap, at most 0.25> \
//   [SHEET_LIVE_UNTIL=<the last step>] ANTHROPIC_BASE_URL=… ANTHROPIC_AUTH_TOKEN=… TMPDIR=/tmp/<a directory> \
//     MAWS_LIVE=1 pnpm vitest run --project live test/live/sheet-moved.live.test.ts
//
// Each step asserts what Concrete Steps names and writes a line of steps.jsonl under SHEET_LIVE_OUT with its evidence and
// the spend so far; `as-run.json` there holds the table's times. It refuses a model other than Haiku, a gateway off this
// Mac's loopback and a checkout whose set is not the pinned one before anything starts, and stops before any step that
// spends once the spend has passed 85% of SHEET_LIVE_BUDGET. Every directory a run touches is under /tmp and outside the
// account's home, asserted before anything starts. The teardown ends each engine's whole process tree, the background
// host, the panes, the daemon and the hub, and step 7 asserts that nothing runs under the scratch root after it.
import { createHash, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { loadavg, tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser, type BrowserContext } from '@playwright/test';
import { memoryOrgView } from 'org-protocol';
import { describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { daemonPaths } from '@shared/daemon/files';
import type { SheetLine } from '@shared/sheet/model';
import { TestDevice } from '../../apps/org-protocol/test-support/test-device.ts';
import {
  Daemon, envelopes, idle, inboxLines, liveConfig, messagesAfter, processIdentity, recordDir, removeScratch, ROOT, settle, sheetCalls, sminos, spendOf, Terminals, transcriptRows, until, writeScratch,
  type LiveConfig, type Scratch, type TranscriptRow,
} from '../../apps/sheet-page/e2e/live';
import { reachMachine, type MachineLink } from '../../src/mawsd/machine-client';
import { dialDirect } from '../endpoint/carriers';
import { ADMIN, credentials, ORG } from '../endpoint/miniflare-hub';
import { memberId, newDevice, successor, type TestDevice as DeviceKeys } from '../endpoint/org-fixtures';
import { FakeSminos } from '../endpoint/rl10/fake-sminos';
import { SheetDevice } from '../support/sheet-device';
import { helloFrame, projectFrames, restatedFrame } from '../support/sminos-frames';
import { ACK_MS, actAfter, assertScratch, cardIds, cardOf, enrolMachine, FAKE_TAILNET, footOf, freePort, INSTRUMENT, pairPhone, Phone, PHONE, round, SHEET_DONE_MS, sheetOf, sleep, startOrg, visible, type Org } from './support/cards-phone';
import { endTrees, processesUnder, processTable } from './support/process-tree';

const TURN_MS = 300_000; // one model turn under a loaded machine
const MACHINE = 'moved-live'; // the enrolled name, and the machine sminos's frames name
const SHEET_TOOL = 'mcp__sminos__AskUserQuestion';
const MOVE_WAIT_MS = 3_000; // sminos's MOVE_WAIT_MS (N10): the bound the As run table puts the move's time beside
const KEEPER_GRACE_MS = 60_000; // src/endpoint/sheet-count.ts: how long the count holds a sheet whose keeper places nowhere
const REPEAT = 'When answers from the human’s question sheet reach you later, reply by repeating each one: its question id and the human’s text word for word. Do not read any file an answer points to. ';
const OPTIONS = [{ label: 'Skip it' }, { label: 'Fail loudly' }];
const callOnce = (input: unknown) => `Call the tool ${SHEET_TOOL} exactly once, with exactly this JSON as its input: ${JSON.stringify(input)} . Then reply with only the first line of the tool's result.`;
const ASK_ONE = callOnce({ ask: [{ question: 'Should the importer skip a route whose CSV is empty?', options: OPTIONS }] });
const REVISE = callOnce({ ask: [{ id: 'q1', question: 'Should the importer skip a route whose CSV is empty or holds only its header row?', options: OPTIONS }] });
const answerOf = (how: string) => `Keep the North Quay stop, answered from the phone after ${how}.`;
const STALE = 'An answer to the earlier revision, from a device granted on the continuing session.';
// the line above the prompt (sminos's band): the count and the sheet's address
const BAND = /(\d+) open questions? · (\S+)/g;

type Presence = { t: 'presence'; online: boolean; pending: Record<string, { project: string; kind: string; pending: number }> };
type Item = { id: string; appSessionId: string; sessionId: string | null };
type Kept = { session: string; keeper?: string; keeperGen?: number; questions: { id: string; revision: number }[]; closed: Record<string, { how: string; key?: string; deliveredAt?: string }>; pending?: { key: string }[] };

describe.skipIf(process.env.MAWS_LIVE !== '1')('a moved conversation’s sheet, live (C8 M5)', () => {
  it('through ← and through /background, the daemon, the endpoint and a paired phone follow the record to the session that continues', async () => {
    const rt: {
      browser: Browser | null; context: BrowserContext | null; phone: Phone | null; fake: FakeSminos | null; link: MachineLink | null; socket: WebSocket | null; org: Org | null;
      daemon: Daemon | null; terminals: Terminals | null;
    } = { browser: null, context: null, phone: null, fake: null, link: null, socket: null, org: null, daemon: null, terminals: null };
    // every engine, the engine host and the daemon, each with its identity when added (its start time and command): the
    // teardown ends the whole tree of each one whose pid still holds that process
    const roots = new Map<number, string>();
    const addRoot = (pid: number) => {
      if (roots.has(pid)) return; // the identity first seen stands: a pid freed and reused since is no one's to end
      const identity = processIdentity(pid);
      if (identity !== null) roots.set(pid, identity);
    };
    let failure: unknown = null;
    let cfg: LiveConfig | null = null;
    let s: Scratch | null = null;
    const asRun: Record<string, number | string | null> = {};
    const head = spawnSync('git', ['rev-parse', '--short=9', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).stdout.trim();
    try {
      cfg = liveConfig();
      // what is left of C8's cap for all its live work (US$0.25, N25, every attempt included), said by whoever runs it
      const budget = Number(process.env.SHEET_LIVE_BUDGET);
      if (!(budget > 0 && budget <= 0.25)) throw new Error(`SHEET_LIVE_BUDGET names what is left of the cap: above 0 and at most 0.25, not ${process.env.SHEET_LIVE_BUDGET}`);
      // before anything spends: the model the cap was priced for, the gateway on this Mac's loopback, the pinned set
      if (cfg.model !== 'haiku') throw new Error(`SHEET_LIVE_MODEL is haiku (N25), not ${cfg.model}`);
      const gatewayHost = (() => {
        try {
          return new URL(cfg.gateway.ANTHROPIC_BASE_URL ?? '').hostname;
        } catch {
          return null;
        }
      })();
      if (gatewayHost === null || !['127.0.0.1', 'localhost', '[::1]'].includes(gatewayHost)) throw new Error(`ANTHROPIC_BASE_URL names the gateway on this Mac's loopback (N25), not ${gatewayHost === null ? 'nothing parseable' : gatewayHost}`);
      const digestOf = (dir: string) => (JSON.parse(readFileSync(join(dir, 'MANIFEST.json'), 'utf8')) as { digest?: string }).digest;
      const pinned = digestOf(join(ROOT, 'test/fixtures/sheet/set'));
      if (digestOf(join(cfg.doperpowers, 'sminos/types/sheet')) !== pinned) throw new Error('SHEET_LIVE_DOPERPOWERS does not publish the pinned set (test/fixtures/sheet/PROVENANCE.md)');
      if (process.env.SHEET_LIVE_UNTIL !== undefined && !Number.isFinite(Number(process.env.SHEET_LIVE_UNTIL))) throw new Error(`SHEET_LIVE_UNTIL names the last step, not ${JSON.stringify(process.env.SHEET_LIVE_UNTIL)}`);
      mkdirSync(cfg.out, { recursive: true });
      const config = cfg;
      const scratch = (s = writeScratch(config));
      const claudeJson = join(scratch.config, '.claude.json');
      const doc = JSON.parse(readFileSync(claudeJson, 'utf8')) as { projects: Record<string, Record<string, unknown>> };
      doc.projects[scratch.work] = { ...doc.projects[scratch.work], hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true };
      writeFileSync(claudeJson, JSON.stringify(doc));
      assertScratch({ root: scratch.root, home: scratch.home, config: scratch.config, sminosHome: scratch.sminosHome, work: scratch.work, profile: scratch.profile, out: config.out, TMPDIR: tmpdir() });

      const spend = () => spendOf(scratch);
      const log = (step: string, evidence: Record<string, unknown>) =>
        appendFileSync(join(config.out, 'steps.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), step, load: loadavg().map((n) => n.toFixed(2)), spend: spend().usd, ...evidence })}\n`);
      /** Refuses to go on once the spend has passed 85% of the budget: before every step or act that spends. */
      const guard = (before: string) => {
        const { usd } = spend();
        if (usd === null || !Number.isFinite(usd)) throw new Error(`the spend cannot be priced: ${JSON.stringify(spend())}`);
        if (usd > budget * 0.85) throw new Error(`stopped before ${before}: the spend, US$${usd.toFixed(4)}, is past 85% of the budget`);
      };
      const daemon = (rt.daemon = new Daemon(config, scratch));
      const terminals = (rt.terminals = new Terminals(config, scratch));
      const panes: string[] = [];
      const debugOf = (name: string) => join(scratch.root, `debug-${name}.log`);
      const workersOf = (name: string) => join(scratch.root, `workers-${name}.log`);
      // `order` places a step for SHEET_LIVE_UNTIL: 1 is the setup alone (it spends nothing), 1.1 to 5 the first move's
      // steps, 6.1 to 6.5 the second's
      const step = async (n: string, order: number, name: string, body: () => Promise<Record<string, unknown>>, { model = false } = {}) => {
        if (order > config.until) return;
        if (model) guard(`step ${n}`);
        const label = `${n}-${name}`;
        try {
          log(label, { ok: true, ...(await body()) });
        } catch (error) {
          log(label, { ok: false, error: String(error).slice(0, 4_000) });
          for (const keep of [
            () => { for (const pane of panes) writeFileSync(join(config.out, `${label}-FAILED-pane-${pane}.txt`), terminals.pane(pane)); },
            () => writeFileSync(join(config.out, `${label}-FAILED-mawsd.log`), daemon.log().slice(-60_000)),
            // the module's own lines alone, from the terminals' and the background workers' debug files
            () => { for (const file of readdirSync(scratch.root).filter((f) => /^(debug|workers)-/.test(f))) writeFileSync(join(config.out, `${label}-FAILED-${file}`), readFileSync(join(scratch.root, file), 'utf8').split('\n').filter((l) => l.includes('sheet')).join('\n').slice(-60_000)); },
            async () => rt.phone !== null && !rt.phone.page.isClosed() && (await rt.phone.page.screenshot({ path: join(config.out, `${label}-FAILED.png`), fullPage: true })),
          ])
            await Promise.resolve().then(keep).catch(() => undefined);
          throw error;
        }
      };
      log('0-admission', { head, budget, until: config.until, model: config.model, gateway: gatewayHost, set: pinned });

      // ---- what the steps share ------------------------------------------------------------------------------------------
      const stateOf = (sid: string): Kept => JSON.parse(readFileSync(join(recordDir(scratch, sid), 'state.json'), 'utf8')) as Kept;
      const keeperOf = (x: string): string | null => {
        try {
          const kept = stateOf(x).keeper;
          return kept !== undefined && kept !== x ? kept : null;
        } catch {
          return null;
        }
      };
      const rowsOf = (sid: string) => transcriptRows(scratch, sid);
      const carrying = (sid: string, key: string) => envelopes(rowsOf(sid)).filter((e) => e.blocks.some((b) => b.keys.includes(key)));
      const endpointDir = join(scratch.profile, 'mawsd', 'endpoint');
      /** The tally's confirmed entry for the record stored under `sid` (`sheet-counted.json`), or null. */
      const counted = (sid: string): { listing: string | null; told: number; ids: string[] } | null => {
        try {
          return (JSON.parse(readFileSync(join(endpointDir, 'sheet-counted.json'), 'utf8')) as { sheets: Record<string, { listing: string | null; told: number; ids: string[] }> | null }).sheets?.[sid] ?? null;
        } catch {
          return null; // not written yet, or mid-write
        }
      };
      const call = async (name: string, input: unknown, ms = 30_000): Promise<unknown> => {
        if (rt.link === null) throw new Error('no machine.sock link');
        const answer = await rt.link.request(name, input, ms);
        if (!answer.ok) throw new Error(`${name}: ${answer.error.code}: ${answer.error.message}`);
        return answer.value;
      };
      /**
       * The sheet's attention items that concern any of `sids`: an item of a record stored under one, or one placed on one.
       * The index is asked first (a discovery read wakes the engine host).
       */
      const itemsOf = async (...sids: string[]): Promise<Item[]> => {
        await call('session.list', {}, 20_000).catch(() => undefined);
        return ((await call('attention.list', undefined)) as Item[])
          .filter((item) => item.id.startsWith('sheet:') && sids.some((sid) => item.id.startsWith(`sheet:${sid}:`) || item.sessionId === sid))
          .map(({ id, appSessionId, sessionId }) => ({ id, appSessionId, sessionId }));
      };
      /** The last address the pane's line above the prompt names, and its count. */
      const bandOf = (pane: string): { count: number; url: string } | null => {
        const all = [...terminals.pane(pane).matchAll(BAND)];
        const last = all.at(-1);
        return last === undefined ? null : { count: Number(last[1]), url: last[2]! };
      };
      const hubFrames: { at: number; pending: Presence['pending'] }[] = [];
      const members = new Map<string, Record<string, unknown>>(); // the member frames sminos states, by engine session
      const member = (sid: string, frame: Record<string, unknown>) => {
        members.set(sid, frame);
        rt.fake?.send(frame);
      };
      let ref = '';
      let project = '';
      let port = 0;
      let B = '';
      let C = '';
      let keys: { b1: DeviceKeys; c1: DeviceKeys } | null = null;
      const cardsAt = (session: string) => `${rt.org!.url}/cards/${encodeURIComponent(ref)}/s/${encodeURIComponent(session)}`;
      const phoneNow = (): Phone => {
        if (rt.phone === null) throw new Error('the phone has no page open');
        return rt.phone;
      };
      /** The board's count for `listing`, or null where it lists no such session, once it reads `want` (sheet-phone's). */
      const board = async (listing: string, want: number | null, ms = 90_000): Promise<number | null> => {
        const p = phoneNow().page;
        await p.goto(`${rt.org!.url}/cards`);
        await visible(p.locator(`[data-cards-machine="${ref}"]`), 30_000);
        const row = p.locator(`[data-cards-session="${listing}"]`);
        const read = async () => ((await row.count()) === 0 ? null : Number(await row.getAttribute('data-pending')));
        await until(`the board reading ${want === null ? 'no row' : `${want} waiting`} for ${listing.slice(0, 8)}`, ms, async () => ((await read()) === want ? true : null), () => 'the board read otherwise');
        return read();
      };
      const openCards = async (session: string, ids: string[]) => {
        const p = phoneNow().page;
        await p.goto(cardsAt(session));
        await until(`the sheet drawn with ${ids.join()}`, 60_000, async () => ((await cardIds(p)).join() === ids.join() ? true : null));
      };
      const sheetMember = (sid: string, state: string, grantee: string) => ({
        t: 'member', session: sid, alias: 'main', project, lane: 'A', state, title: 'Harbour timetable', cwd: scratch.work, launch: 'L1', owners: [rt.org!.admin], ownersProof: [], origin: { kind: 'terminal' }, access: 'listed',
        shares: [{ member: grantee, grade: 'converse' }],
      });
      /** A native device of the org's member `who` on a channel dialled directly to the endpoint. */
      const nativeDevice = async (who: string, keysOf: DeviceKeys): Promise<SheetDevice> => {
        const device = new TestDevice({ identity: { org: ORG, member: who, device: keysOf.device.id, clientClass: keysOf.device.class, channelKey: keysOf.channel, build: 'c8-live', capabilities: ['rl2.sheet'] }, org: memoryOrgView({ chain: [...rt.org!.chain] }) });
        const channel = await device.open(() => dialDirect(`ws://127.0.0.1:${port}`), ref);
        return new SheetDevice(device, channel, ref);
      };

      // ---- 1. the hub, the daemon enrolled and listed, both registrations with their markers, the phone paired -----------
      await step('1', 1, 'up', async () => {
        const preload = join(scratch.root, 'fake-tailnet.cjs');
        writeFileSync(preload, FAKE_TAILNET);
        const org = (rt.org = await startOrg('c8-moved'));
        // B and C, members of the org, each with a native device: B is granted X alone, C the session that continues
        [B, C] = [memberId(), memberId()];
        const [b1, c1] = await Promise.all([newDevice('b1'), newDevice('c1')]);
        keys = { b1, c1 };
        await org.publish(
          await successor(org.chain.at(-1)!, [org.a1], (state) => {
            state.members.push({ id: B, email: 'b@example.com', role: 'member', devices: [b1.device] });
            state.members.push({ id: C, email: 'c@example.com', role: 'member', devices: [c1.device] });
          }),
        );
        port = await freePort();
        await daemon.start({ MAWS_ENDPOINT_DIRECT: '1', MAWS_ENDPOINT_PORT: String(port), NODE_OPTIONS: `--require ${preload}`, MAWS_MACHINE_NAME: MACHINE });
        addRoot(daemon.pid!);
        const endpoint = await enrolMachine(org, daemon, MACHINE);
        ref = endpoint.ref;
        // both registrations alive, each with its marker holding the daemon's pid (N27)
        const surfacesDir = join(scratch.sminosHome, 'sheet', 'surfaces');
        const listed = () => {
          const r = sminos(scratch, ['sheet', 'surfaces', '--json']);
          return r.status === 0 ? (JSON.parse(r.stdout) as { surfaces: { v: number; name: string; reach: string; alive: boolean; projects?: string[] }[] }).surfaces : [];
        };
        const both = await until('the page and the cards registrations alive', 30_000, () => {
          const all = listed();
          const p = all.find((x) => x.v === 1 && x.reach === 'local' && x.alive);
          const c = all.find((x) => x.v === 2 && x.reach === 'remote' && x.alive);
          return p && c ? { p, c } : null;
        }, () => daemon.log().slice(-4_000));
        const markers = [both.p.name, both.c.name].map((name) => ({ name, marker: readFileSync(join(surfacesDir, `${name}.keepers`), 'utf8') }));
        for (const { name, marker } of markers) expect(marker, `${name}.keepers names the daemon's pid`).toBe(`${daemon.pid}\n`);
        // sminos on the RL10 socket: the session's project, by the id the real `sminos` gives it, relayed
        const probed = sminos(scratch, ['sheet', 'probe', '--session', randomUUID(), '--remote', '--cwd', scratch.work]);
        project = (JSON.parse(probed.stdout) as { facts?: { project?: string | null } }).facts?.project ?? '';
        expect(project, `the project's id, as sminos names it: ${probed.stderr}`).toMatch(/^[A-Za-z0-9._-]{1,64}$/);
        const rl10Path = join(endpointDir, 'rl10.json');
        rt.fake = await until('sminos’s hello welcomed on the RL10 socket', 60_000, async () => {
          if (!existsSync(rl10Path)) return null;
          const rl10 = JSON.parse(readFileSync(rl10Path, 'utf8')) as { socket: string; token: string };
          try {
            const sm = await FakeSminos.open(rl10.socket);
            sm.send(helloFrame(rl10.token, 'c8-live'));
            await sm.next((frame) => frame.t === 'welcome', 'the endpoint’s welcome', 10_000);
            return sm;
          } catch {
            return null;
          }
        });
        for (const frame of projectFrames(project, MACHINE, [scratch.work])) rt.fake.send(frame);
        rt.fake.send(restatedFrame());
        const relayed = await until('the cards registration naming the project', 30_000, () => listed().find((x) => x.name === both.c.name && x.projects?.length === 1) ?? null);
        expect(relayed.projects).toEqual([project]);
        // the hub's presence frames for the machine, as the admin's app reads them: each listing's number
        const socket = (rt.socket = new WebSocket(`${org.hub.url.replace(/^http/, 'ws')}/api/machines/${encodeURIComponent(ref)}/socket`, { headers: credentials(ADMIN) }));
        socket.on('message', (data, binary) => {
          if (binary) return;
          const frame = JSON.parse(String(data)) as { t: string };
          if (frame.t === 'presence') hubFrames.push({ at: Date.now(), pending: (frame as Presence).pending });
        });
        await new Promise((resolve, reject) => socket.once('open', resolve).once('error', reject));
        // the app's own client of machine.sock, which reads the attention items
        const reached = await reachMachine(daemonPaths(scratch.profile), { build: 'c8-moved-live' });
        if (!reached.ok) throw new Error(`machine.sock: ${reached.state}: ${reached.why}`);
        rt.link = reached.link;
        await call('session.projects.add', { directory: scratch.work });
        // the phone: Chromium at a phone's viewport, signed in as the org's admin, paired through the Device panel
        rt.browser = await chromium.launch({ headless: true });
        rt.context = await rt.browser.newContext({ ...PHONE });
        await rt.context.addInitScript(INSTRUMENT);
        rt.phone = await Phone.open(rt.context);
        const device = await pairPhone(org, rt.phone.page);
        return {
          endpoint: { enrollment: endpoint.enrollment, connected: endpoint.connected }, device, project: '<project>',
          registrations: [{ v: both.p.v, reach: both.p.reach }, { v: both.c.v, reach: both.c.reach, projects: ['<project>'] }],
          markers: markers.map(({ name, marker }) => ({ name: name.replace(both.p.name, '<page>'), holds: marker === `${daemon.pid}\n` ? 'the daemon’s pid' : marker })),
        };
      });

      /**
       * Steps 1 to 5 for one move: X asks, the conversation moves to Y (`how`), the count, the push and the item hold, the
       * phone's card at Y's address is live for a revision, the grants are judged on Y, and the phone's answer reaches Y.
       */
      const roundOf = async (how: 'left' | 'background', at: string, base: number) => {
        const pane = how;
        const label = how === 'left' ? '←' : '/background';
        let X = '';
        let Y = '';
        let yPane: string = pane; // the pane that is a client of Y once the conversation moved
        let pushedBefore = 0;
        let item: Item | null = null;
        let since = 0; // hubFrames' length at the move

        // ---- 1. X asks one question: one push, the phone's count 1, the item `sheet:<X>:q1` -----------------------------
        await step(`${at}1`, base + 0.1, 'asked', async () => {
          const opened = await terminals.open(pane, [], { debugFile: debugOf(pane), env: { CLAUDE_CODE_DEBUG_LOGS_DIR: workersOf(pane), DEBUG_SDK: '1' } });
          panes.push(pane);
          X = opened.sid;
          addRoot(opened.pid);
          member(X, sheetMember(X, 'idle', B));
          pushedBefore = (await rt.org!.pushesFor(X)).length;
          await terminals.say(pane, REPEAT + ASK_ONE);
          const asked = await until('the call of one', TURN_MS, () => sheetCalls(rowsOf(X)).find((c) => c.result !== null && (c.input.ask?.length ?? 0) === 1), () => terminals.pane(pane));
          expect(stateOf(X).questions.map((q) => q.id), 'one open question').toEqual(['q1']);
          await until('the push for X', 120_000, async () => (await rt.org!.pushesFor(X)).length > pushedBefore, () => daemon.log().slice(-4_000));
          await idle(scratch, X);
          await sleep(5_000); // nothing more pushes for the same ask
          expect((await rt.org!.pushesFor(X)).slice(pushedBefore), 'the hub holds one push, waiting, for X').toEqual([{ project, machine: ref, session: X, kind: 'waiting' }]);
          expect(await board(X, 1), 'the phone’s count: 1').toBe(1);
          const items = await until('the item of q1', 120_000, async () => {
            const got = await itemsOf(X);
            return got.length === 1 ? got : null;
          }, () => daemon.log().slice(-4_000));
          item = items[0]!;
          expect(item.id, 'the item is sheet:<X>:q1').toBe(`sheet:${X}:q1`);
          // B, granted on X, reads q1 there before the move: step 4's refusals are then a loss of access, not a device that
          // never could read
          const b = await nativeDevice(B, keys!.b1);
          let bRead: unknown;
          try {
            const whole = await b.whole(X);
            expect(whole, 'B reads q1 under X before the move').toMatchObject({ ok: true, whole: { exists: true, items: expect.arrayContaining([expect.objectContaining({ part: 'open', question: expect.objectContaining({ id: 'q1', revision: 1 }) })]) } });
            bRead = whole.ok ? { session: whole.whole.session === X ? 'X' : whole.whole.session, items: whole.whole.items.length } : whole;
          } finally {
            b.channel.close('done');
          }
          const band = bandOf(pane);
          return { result: asked.result, pushes: 1, board: 1, item: { id: 'sheet:<X>:q1', sessionId: item.sessionId === X ? '<X>' : item.sessionId }, b: bRead, band: band && { count: band.count, names: band.url.endsWith(`/s/${X}`) ? 'X' : band.url } };
        }, { model: true });

        // ---- 2. the move: within N10's wait the record names Y; the count, the push and the item as they were; the listing
        // told for the sheet is Y's, and X's was told as left ------------------------------------------------------------
        await step(`${at}2`, base + 1, 'moved', async () => {
          const witnessed = sminos(scratch, ['sheet', 'witness', '--session', X]); // the record's identity, minted as a /clear's witness mints it
          const incarnation = () => readFileSync(join(recordDir(scratch, X), '.incarnation'));
          const before = witnessed.status === 0 ? incarnation() : null;
          since = hubFrames.length;
          if (how === 'background') {
            terminals.keys(pane, '-l', '/background');
            await sleep(400);
          }
          const t0 = performance.now();
          terminals.keys(pane, how === 'left' ? 'Left' : 'Enter');
          // `sminos sheet show` under X, asked again 50 ms after each answer until one names a keeper: the As run table's time
          // is the moment that first answer came back, so it holds the show's own run
          type Shown = { session: string; keeper?: string; keeperGen?: number };
          const show = (): Shown | null => {
            const r = sminos(scratch, ['sheet', 'show', '--session', X, '--json']);
            try {
              return r.status === 0 ? (JSON.parse(r.stdout) as Shown) : null;
            } catch {
              return null;
            }
          };
          let shown: Shown | null = null;
          let shows = 0;
          for (const end = t0 + 30_000; performance.now() < end; await sleep(50)) {
            const got = show();
            shows += 1;
            if (got?.keeper !== undefined && got.keeper !== X) {
              shown = got;
              break;
            }
          }
          const ms = round(performance.now() - t0);
          if (shown === null) throw new Error(`\`sminos sheet show\` never named a keeper within 30 s of ${label}: ${terminals.pane(pane).slice(-2_000)}`);
          Y = shown.keeper!;
          appendFileSync(join(config.out, 'sessions.private.jsonl'), `${JSON.stringify({ move: how, x: X, y: Y })}\n`);
          asRun[how === 'left' ? 'leftToKeeperMs' : 'backgroundToKeeperMs'] = ms;
          expect(shown, '`sminos sheet show` under X names Y its keeper at generation 1').toMatchObject({ session: X, keeper: Y, keeperGen: 1 });
          expect(ms, `the first show naming Y within N10's wait of ${label}`).toBeLessThanOrEqual(MOVE_WAIT_MS);
          expect(keeperOf(X), 'the record names the same keeper').toBe(Y);
          expect(existsSync(recordDir(scratch, Y)), 'no directory of Y’s').toBe(false);
          if (before !== null) expect(incarnation().equals(before), 'the record’s .incarnation as before').toBe(true);
          // sminos states Y as it states a session the conversation continued in; X stays listed, as M4's suite has it
          member(Y, sheetMember(Y, 'idle', C));
          if (how === 'background') member(X, sheetMember(X, 'stopped', B));
          // the hub: X's number told as left and Y's as 1, settled, never more than one between them
          await until('the number moved from X to Y at the hub', KEEPER_GRACE_MS + 30_000, () => {
            const last = hubFrames.at(-1);
            return last !== undefined && last.pending[Y]?.pending === 1 && last.pending[X] === undefined;
          }, () => JSON.stringify(hubFrames.slice(since)).slice(-2_000));
          const after = hubFrames.slice(since);
          for (const frame of after) {
            expect((frame.pending[X]?.pending ?? 0) + (frame.pending[Y]?.pending ?? 0), JSON.stringify(frame.pending)).toBeLessThanOrEqual(1);
            expect(frame.pending[Y]?.kind ?? 'settled', 'never told as waiting again').toBe('settled');
          }
          expect(hubFrames.slice(0, since).some((frame) => frame.pending[X]?.pending === 1), 'X’s number was 1 before the move').toBe(true);
          await until('the count told under Y’s listing, confirmed', 60_000, () => counted(X)?.listing === Y || null);
          expect(counted(X), 'the tally’s entry stays the storage session’s, told under Y').toMatchObject({ listing: Y, told: 1, ids: ['q1'] });
          expect(await board(Y, 1), 'the phone’s count: 1, under Y').toBe(1);
          expect(await board(X, null), 'and none under X').toBeNull();
          await sleep(5_000);
          expect((await rt.org!.pushesFor(X)).length - pushedBefore, 'the hub still holds one push').toBe(1);
          expect(await rt.org!.pushesFor(Y), 'and none for Y').toEqual([]);
          // across both sessions, one item: it keeps its id and its app session, and is placed on Y
          let read: Item[] = [];
          const items = await until('the one item, placed on Y', 60_000, async () => {
            read = await itemsOf(X, Y);
            return read.length === 1 && read[0]!.sessionId === Y ? read : null;
          }, () => `the items read ${JSON.stringify(read).replaceAll(X, '<X>').replaceAll(Y, '<Y>')}`);
          expect(items, 'one item between X and Y: sheet:<X>:q1, under its app session, on Y').toEqual([{ id: `sheet:${X}:q1`, appSessionId: item!.appSessionId, sessionId: Y }]);
          return {
            ms, bound: MOVE_WAIT_MS, keeper: '<Y>', keeperGen: shown.keeperGen, incarnation: before === null ? 'not minted' : 'as before',
            hub: after.map((f) => ({ X: f.pending[X]?.pending ?? null, Y: f.pending[Y] === undefined ? null : `${f.pending[Y].pending} ${f.pending[Y].kind}` })),
            counted: { listing: '<Y>', told: counted(X)?.told }, pushes: 1, item: { id: 'sheet:<X>:q1', sessionId: '<Y>', appSession: 'unchanged', between: items.length }, shows,
          };
        });

        // ---- 3. the agent revises the question: the phone's card, opened at the address the terminal now prints, reads
        // "Updated" -----------------------------------------------------------------------------------------------------
        await step(`${at}3`, base + 2, 'revised', async () => {
          if (how === 'left') {
            // the agents view's return: the terminal opens the moved session, a client of Y
            terminals.keys(pane, 'Enter');
          } else {
            // /background ended the terminal; Y is opened again as a person reopens it
            yPane = `${pane}-y`;
            terminals.attach(yPane, Y);
            panes.push(yPane);
          }
          const band = await until('the line above the prompt naming Y', 60_000, () => {
            const got = bandOf(yPane);
            return got !== null && got.url.endsWith(`/s/${Y}`) ? got : null;
          }, () => terminals.pane(yPane));
          expect(band.count, 'one open question').toBe(1);
          // the phone's own form of that address: the cards of the session it names (the terminal at the Mac prints the
          // local page's; the phone reaches the same session through the hub)
          await openCards(Y, ['q1']);
          const p = phoneNow().page;
          expect(await cardOf(p, 'q1').getByText('Updated', { exact: true }).count(), 'not marked before the revision').toBe(0);
          const pushed = (await rt.org!.pushesFor(X)).length + (await rt.org!.pushesFor(Y)).length;
          const calls = sheetCalls(rowsOf(Y)).length;
          guard(`step ${at}3’s revision`);
          await terminals.say(yPane, REVISE);
          const revised = await until('the revision in Y', TURN_MS, () => sheetCalls(rowsOf(Y)).slice(calls).find((c) => c.result !== null && c.input.ask?.[0]?.id === 'q1'), () => terminals.pane(yPane));
          await until('q1 at revision 2 in the one record', 60_000, () => stateOf(X).questions.find((q) => q.id === 'q1')?.revision === 2 || null);
          await visible(cardOf(p, 'q1').getByText('Updated', { exact: true }), 60_000);
          await p.screenshot({ path: join(config.out, `${at}3-${how}-updated.png`), fullPage: true });
          await idle(scratch, Y);
          await sleep(3_000);
          expect((await rt.org!.pushesFor(X)).length + (await rt.org!.pushesFor(Y)).length, 'no push for a revision').toBe(pushed);
          expect(hubFrames.at(-1)?.pending[Y]?.pending, 'the count still 1').toBe(1);
          // the adoption's context, which rides the first route in Y (N12's late adoption): evidence, not a clause here
          const told = envelopes(rowsOf(Y)).filter((e) => e.text.includes('after this conversation moved to a new session')).length;
          return { band: { count: band.count, names: 'Y', url: band.url.replace(Y, '<Y>').replace(/:\d+\//, ':<port>/') }, phone: '/cards/<ref>/s/<Y>', result: revised.result, updated: true, pushes: 'none', contextTold: told };
        }, { model: true });

        // ---- 4. the device granted on X alone is refused a read and a put; the one granted on Y reads, and puts -----------
        await step(`${at}4`, base + 3, 'grants', async () => {
          const b = await nativeDevice(B, keys!.b1);
          const c = await nativeDevice(C, keys!.c1);
          try {
            const refused: Record<string, unknown> = {};
            for (const [name, address] of [['X', X], ['Y', Y]] as const) {
              refused[`view ${name}`] = await b.view(address);
              expect(refused[`view ${name}`], `B's read under ${name}`).toEqual({ ok: false, code: 'grade' });
            }
            const bPut = await b.put(X, [{ v: 1, key: `maws-live-${randomUUID().slice(0, 13)}`, kind: 'answer', id: 'q1', revision: 2, text: STALE, by: 'page' } as SheetLine]);
            expect(bPut.ack, 'B’s put under X').toEqual({ state: 'refused', reason: 'grade' });
            const read: Record<string, unknown> = {};
            for (const [name, address] of [['X', X], ['Y', Y]] as const) {
              const whole = await c.whole(address);
              expect(whole, `C reads under ${name}`).toMatchObject({ ok: true, whole: { exists: true, items: expect.arrayContaining([expect.objectContaining({ part: 'open', question: expect.objectContaining({ id: 'q1', revision: 2 }) })]) } });
              read[name] = whole.ok ? { session: whole.whole.session === address ? name : whole.whole.session, items: whole.whole.items.length } : whole;
            }
            // C's put under X's address, of an answer to the revision before: admitted on Y's grant and applied at the
            // door, where it is stale, so q1 stays open for the phone
            const key = `maws-live-${randomUUID().slice(0, 13)}`;
            const cPut = await c.put(X, [{ v: 1, key, kind: 'answer', id: 'q1', revision: 1, text: STALE, by: 'page' } as SheetLine]);
            expect(cPut.ack, 'C’s put under X admitted').toEqual({ state: 'accepted' });
            expect(cPut.outcome, 'and done').toMatchObject({ state: 'done', result: { ok: true } });
            const line = await until('C’s line in the one record', 30_000, () => inboxLines(scratch, X).find((l) => l.key === key) ?? null);
            expect(line.by, 'by maws').toBe('maws');
            expect(stateOf(X).questions.map((q) => `${q.id}@${q.revision}`), 'q1 still open, at revision 2').toEqual(['q1@2']);
            return { b: { ...refused, put: bPut.ack }, c: { read, put: (cPut.outcome as { result?: { results?: unknown } }).result?.results ?? cPut.outcome } };
          } finally {
            b.channel.close('done');
            c.channel.close('done');
          }
        });

        // ---- 5. the phone answers: Y's transcript holds the envelope once; the card reads accepted and then leaves;
        // nothing is pending ----------------------------------------------------------------------------------------------
        await step(`${at}5`, base + 4, 'answered', async () => {
          const p = phoneNow().page;
          if (!p.url().endsWith(`/s/${encodeURIComponent(Y)}`)) await openCards(Y, ['q1']);
          await idle(scratch, Y);
          const answer = answerOf(label);
          const pushed = (await rt.org!.pushesFor(X)).length + (await rt.org!.pushesFor(Y)).length;
          const gestures = await phoneNow().gestures();
          await cardOf(p, 'q1').getByLabel('Your answer to q1').fill(answer);
          const pressed = await p.evaluate(() => performance.now());
          guard(`step ${at}5’s answer`);
          const wall = Date.now();
          await footOf(p).getByRole('button', { name: 'Send 1 answer' }).click();
          const act = await actAfter(phoneNow(), pressed);
          expect(await phoneNow().gestures(), 'one gesture for the Send').toBe(gestures + 1);
          const line = await until('the line at the door', 60_000, () => inboxLines(scratch, X).find((l) => l.kind === 'answer' && l.id === 'q1' && l.by === 'desk') ?? null);
          const key = String(line.key);
          // applied where Y's step took it at once, queued where the door's nudge found its step busy: either is the record's
          const doorState = act.done.outcome?.results?.find((r) => r.key === key)?.state;
          expect(['applied', 'queued'], 'the door took it').toContain(doorState);
          // its line in Y's transcript: the row's own time, from the press
          const row = await until('the answer’s line in Y’s transcript', TURN_MS, () => {
            const held = carrying(Y, key);
            return held.length > 0 ? (rowsOf(Y)[held[0]!.index] as TranscriptRow & { timestamp?: string }) : null;
          }, () => terminals.pane(yPane));
          asRun[how === 'left' ? 'answerToLineLeftMs' : 'answerToLineBackgroundMs'] = row.timestamp === undefined ? null : Date.parse(row.timestamp) - wall;
          await until('the answer delivered', TURN_MS, () => stateOf(X).closed.q1?.deliveredAt !== undefined, () => terminals.pane(yPane));
          await idle(scratch, Y);
          // the card read accepted (its receipt entered the page after the press and no later than the delivery), then left
          const origin = await p.evaluate(() => performance.timeOrigin);
          const receipts = (await phoneNow().marks()).receipts.filter((at) => at >= pressed);
          expect(receipts.length, 'the card read accepted after the press').toBeGreaterThanOrEqual(1);
          const deliveredAt = Date.parse(stateOf(X).closed.q1!.deliveredAt!);
          expect(origin + receipts[0]!, 'no later than the delivery').toBeLessThanOrEqual(deliveredAt);
          // the card gone, and Y's cards view, connected, back to its normal empty state: the sheet not drawn at all
          const list = p.getByTestId('channel-cards-list');
          await until('Y’s connected cards view empty', 60_000, async () =>
            (await list.getAttribute('data-connected').catch(() => null)) === 'true' && (await list.getByText('Nothing waits in this session.', { exact: true }).count()) === 1 && (await sheetOf(p).count()) === 0 ? true : null);
          await p.screenshot({ path: join(config.out, `${at}5-${how}-answered.png`), fullPage: true });
          // delivery blocks, not envelopes: one block in Y carries the key, and it holds q1 with the text typed on the phone
          const blocksOf = (sid: string) => envelopes(rowsOf(sid)).flatMap((e) => e.blocks).filter((b) => b.keys.includes(key));
          const inYBlocks = blocksOf(Y);
          expect(inYBlocks, 'Y’s transcript holds the answer’s delivery once').toHaveLength(1);
          expect(inYBlocks[0]!.answered, 'the one block carries q1 with the phone’s text').toEqual([expect.objectContaining({ id: 'q1', text: answer })]);
          expect(blocksOf(X), 'X’s none').toEqual([]);
          const inY = carrying(Y, key);
          const kept = stateOf(X);
          expect(kept.pending ?? [], 'nothing is pending').toEqual([]);
          expect(kept.closed.q1, 'q1 closed answered, under its key').toMatchObject({ how: 'answered', key });
          await sleep(3_000);
          expect((await rt.org!.pushesFor(X)).length + (await rt.org!.pushesFor(Y)).length, 'no push for the answer').toBe(pushed);
          const reply = messagesAfter(rowsOf(Y), inY[0]!.index)[0] ?? '';
          return {
            ackMs: round(act.ackMs), doneMs: round(act.doneMs), door: doorState, by: line.by, envelope: inY[0]!.kind, answerToLineMs: asRun[how === 'left' ? 'answerToLineLeftMs' : 'answerToLineBackgroundMs'],
            receipt: { afterPressMs: round(receipts[0]! - pressed), beforeDeliveryMs: round(deliveredAt - (origin + receipts[0]!)) }, quoted: reply.includes(answer), reply: reply.slice(0, 300),
          };
        }, { model: true });
      };

      await roundOf('left', '', 1);
      // ---- 6. steps 1 to 5 again with /background typed in place of ← ----------------------------------------------------
      await roundOf('background', '6.', 6);
    } catch (error) {
      failure = error;
    } finally {
      const failed: string[] = [];
      if (cfg && s) {
        try {
          const final = spendOf(s);
          asRun.spend = final.usd;
          appendFileSync(join(cfg.out, 'steps.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), step: 'spend', ...final })}\n`);
          writeFileSync(join(cfg.out, 'as-run.json'), JSON.stringify({ head, bounds: { MOVE_WAIT_MS, KEEPER_GRACE_MS, ACK_MS, SHEET_DONE_MS }, ...asRun }, null, 2));
          console.log(`[sheet-moved-live] head ${head}; as run ${JSON.stringify(asRun)}; spend ${JSON.stringify(final)}`);
        } catch (error) {
          console.error('[sheet-moved-live] spend', error);
        }
      }
      // The teardown. Each step is tried whatever the one before did; the scratch goes last, since what still runs under it
      // after everything else stopped is step 7's evidence.
      const attempt = async (what: string, run: () => unknown) => {
        try {
          await run();
        } catch (error) {
          failed.push(`${what}: ${String(error)}`);
        }
      };
      // The engine's background host for the scratch configuration: its folder (/tmp/cc-daemon-<uid>/<the first 8 hex of
      // the configuration directory's sha256>/), named by its supervisor, its workers and its spares, which run Y
      const hosts = new Set<string>();
      if (s) hosts.add(`/cc-daemon-${process.getuid!()}/${createHash('sha256').update(s.config).digest('hex').slice(0, 8)}/`);
      const hostProcesses = () => processTable().filter((p) => p.pid !== process.pid && [...hosts].some((h) => p.command.includes(h)));
      const ended: { pid: number; command: string }[] = [];
      await attempt('the browser', () => rt.browser?.close());
      await attempt('the machine.sock link', () => rt.link?.close());
      await attempt('the hub socket', () => rt.socket?.close());
      await attempt('the fake sminos', () => rt.fake?.close());
      await attempt('the process trees', async () => {
        // Beside the roots added at their start: what runs now under the scratch (by command or working directory) or names
        // its background host, each with its identity read now. Pids the records name (the presence records, the supervisor's
        // lock) are not taken on their word, since a pid freed and reused belongs to someone else: each process they name
        // runs under the scratch (the engines' working directory, the supervisor's lock in its command), so it is among
        // these while it is still the one they named.
        const ours = new Set<number>();
        if (s) {
          for (const p of processesUnder(s.root)) {
            ours.add(p.pid);
            for (const m of p.command.matchAll(/\/cc-daemon-\d+\/[0-9a-f]{8}\//g)) hosts.add(m[0]);
          }
        }
        for (const p of hostProcesses()) ours.add(p.pid);
        for (const pid of ours) addRoot(pid);
        // only roots whose pid still holds the process added
        ended.push(...(await endTrees([...roots].filter(([pid, identity]) => processIdentity(pid) === identity).map(([pid]) => pid))));
      });
      await attempt('the terminals', () => rt.terminals?.closeAll());
      await attempt('the background host', async () => {
        ended.push(...(await endTrees(hostProcesses().map((p) => p.pid))));
        for (const h of hosts) rmSync(join('/tmp', h.replace(/^\//, '')), { recursive: true, force: true });
      });
      await attempt('the daemon', () => rt.daemon?.stop());
      await attempt('the hub', () => rt.org?.stop());
      // ---- 7. everything stopped: nothing runs under the scratch root, and nothing of its background host ---------------
      try {
        if (cfg && s) {
          const root = s.root;
          let left: { pid: number; command: string }[] = [];
          try {
            await settle('nothing running under the scratch or its background host', 20_000, () => (processesUnder(root).length === 0 && hostProcesses().length === 0 ? true : null));
          } catch {
            left = [...processesUnder(root), ...hostProcesses()];
            for (const { pid } of left) {
              try {
                process.kill(pid, 'SIGKILL');
              } catch {
                // gone
              }
            }
            failed.push(`step 7: ${left.length} process(es) still ran after the teardown: ${left.map((p) => p.command.replaceAll(root, '<scratch>').slice(0, 200)).join(' | ')}`);
          }
          appendFileSync(join(cfg.out, 'steps.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), step: '7-stopped', ok: left.length === 0, left: left.length, hosts: hosts.size, ended: ended.map((p) => p.command.replaceAll(root, '<scratch>').slice(0, 160)) })}\n`);
        }
      } catch (error) {
        failed.push(`step 7: ${String(error)}`);
      } finally {
        // the scratch, which holds the gateway's environment file, goes whatever step 7 did
        if (s) {
          const scratch = s;
          await attempt('the scratch', () => removeScratch(scratch));
        }
      }
      if (cfg && existsSync(cfg.out)) appendFileSync(join(cfg.out, 'steps.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), step: 'teardown', ok: failed.length === 0, failed })}\n`);
      if (failure === null && failed.length > 0) failure = new Error(`the teardown failed: ${failed.join('; ')}`);
    }
    if (failure !== null) throw failure;
  }, 120 * 60_000);
});
