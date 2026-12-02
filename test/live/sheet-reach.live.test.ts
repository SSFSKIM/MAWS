// The question sheet's C6.4 live run (docs/doperpowers/plans/2026-12-01-question-sheet-c6-4-reach.md, M3, its Concrete
// Steps 0 to 10): on one Mac, terminal sessions started over a real SSH connection take the question tool the cards
// registration says, each for its reason; the session the phone reaches prints its sheet's address, a browser driven as
// the paired phone opens that address and answers, and the agent receives the answer; the older plugin beside the new
// file has today's tool; the file is gone when the hub link is. The times go to the "As run" table.
//
// C6.3's rig (sheet-phone.live.test.ts) is the model, and its pieces are shared (test/live/support/cards-phone.ts; C4's
// scratch, daemon and terminals in apps/sheet-page/e2e/live.ts): one scratch root under /tmp, a scratch `mawsd` with the
// page on, enrolled to desk-hub in Miniflare in this process, which serves built desk-web; a fake sminos on the daemon's
// RL10 socket that says the log-plane hello for project R, by the id the real `sminos` gives it (R16), and states the
// sessions; Chromium with a virtual passkey paired as a `web-cards` device. Two scratch projects, R (relayed) and U (not).
// The hop (R14, test/live/support/ssh-hop.ts) is the rig's own `sshd` on loopback over keys made in the scratch; a
// session "under SSH" is a tmux pane whose command is the `ssh` client to it. Each session's choice is read from its
// engine's debug file. `<new>` is a doperpowers checkout at M1's merge commit (the one the pin names), `<old>` one at its
// first parent.
//
// Steps 4 to 7 spend model calls (short turns of a small model, through the gateway on the Mac's loopback), so it runs by
// hand, on a Mac, under the load rule, the tree built first:
//
//   pnpm install && pnpm build && pnpm --filter desk-web build
//   SHEET_LIVE_DOPERPOWERS=<new> SHEET_LIVE_DOPERPOWERS_OLD=<old> SHEET_LIVE_OUT=/tmp/<a new directory> \
//   SHEET_LIVE_PORT=<a free port> [SHEET_LIVE_SSH_PORT=<a free port>] [SHEET_LIVE_CLAUDE=<claude>] [SHEET_LIVE_MODEL=haiku] \
//   SHEET_LIVE_BUDGET=<US$ left of the cap, at most 0.25> [SHEET_LIVE_UNTIL=<the last step>] \
//   ANTHROPIC_BASE_URL=… ANTHROPIC_AUTH_TOKEN=… TMPDIR=/tmp/<a directory> \
//     MAWS_LIVE=1 pnpm vitest run --project live test/live/sheet-reach.live.test.ts
//
// Each step asserts what Concrete Steps names and writes a line of steps.jsonl under SHEET_LIVE_OUT with its evidence and
// the spend so far; `as-run.json` there holds the table's times. It refuses a model other than Haiku, a gateway off this
// Mac's loopback and a SHEET_LIVE_UNTIL that is not a step before anything starts, and stops before any step that spends
// once the spend has passed 85% of SHEET_LIVE_BUDGET. Every directory a run touches is under /tmp and outside the account's home,
// asserted before anything starts. The teardown ends each engine's whole process tree, the panes, the hop's `sshd`, the
// daemon and the hub, and step 10 asserts that nothing runs under the scratch root after it.
import { randomUUID } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { loadavg, tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser, type BrowserContext } from '@playwright/test';
import { describe, expect, it } from 'vitest';
import {
  envelopes, hasRecord, idle, inboxLines, liveConfig, messagesAfter, presences, processIdentity, removeScratch, ROOT, settle, sheetCalls, sminos, spendOf, Terminals, textOf, transcriptRows, until, writeScratch, Daemon,
  type LiveConfig, type Scratch, type TranscriptRow,
} from '../../apps/sheet-page/e2e/live';
import { FakeSminos } from '../endpoint/rl10/fake-sminos';
import { helloFrame, projectFrames, restatedFrame } from '../support/sminos-frames';
import { pinnedCommit } from '../support/board-live';
import { ACK_MS, actAfter, assertScratch, cardIds, cardOf, enrolMachine, FAKE_TAILNET, footOf, freePort, INSTRUMENT, pairPhone, Phone, PHONE, round, SHEET_DONE_MS, sleep, startOrg, type Org } from './support/cards-phone';
import { endTrees, processesUnder, processTable, selfOf, treeOf } from './support/process-tree';
import { SshHop } from './support/ssh-hop';

const TURN_MS = 300_000; // one model turn under a loaded machine
const MACHINE = 'reach-live'; // the enrolled name, and the machine sminos's frames name
const SHEET_TOOL = 'mcp__sminos__AskUserQuestion';
const REACH_BEAT_MS = 10_000; // src/endpoint/sheet-reach.ts's SHEET_REACH_BEAT_MS
const LINK_BOUND_MS = 30_000; // X4's liveness bound: the As run table's
const SAME_SECOND_MS = 1_000; // Concrete Step 9: the list reads the file absent within the second of the link's end
const R14_FALLBACK = 'R14’s fallback is the system sshd with an agent forwarded by whoever starts the rig (ssh -A); where that cannot be had, the run is blocked on the owner';
// the dialog's own option rows as the engine draws them (`❯ 1. Red`, `2. Blue`), not the echoed prompt
const OPTION_RED = /^\s*(?:❯\s*)?1\.\s+Red\b/m;
const OPTION_BLUE = /^\s*(?:❯\s*)?2\.\s+Blue\b/m;
const CANCELLED = /doesn't want to proceed with this tool use|tool use was rejected/;
const REPEAT = 'When answers from the human’s question sheet reach you later, reply by repeating each one: its question id and the human’s text word for word. Do not read any file an answer points to. ';
const ASK_ONE = `Call the tool ${SHEET_TOOL} exactly once, with exactly this JSON as its input: ${JSON.stringify({ ask: [{ question: 'Should the importer skip a route whose CSV is empty?', options: [{ label: 'Skip it' }, { label: 'Fail loudly' }] }] })} . Then reply with only the first line of the tool's result.`;
const ASK_TODAY = 'Ask me with your question tool, with async set to false so that you wait for my answer, which colour I prefer, Red or Blue.';
const SAY_OK = 'Reply with only: ok.';
const ANSWER = 'Keep the North Quay stop, answered from the phone.';
// the choice's debug line (sheet.tsx: `sheet: <choice>[ (<runner>)]: <why>`), and the engine's raise of today's dialog
const CHOICE = /sheet: (?:sheet|today|none)(?: \([a-z]+\))?: .*$/;
const TODAY_RAISED = '$.tool.call (sminos): AskUserQuestion (questions)';

type Surface = { v: number; name: string; pid: number; url: string; reach: string; heartbeatAt: string; alive: boolean; projects?: string[] };

/** The calls of any question tool (the sheet's, or today's under its own name), with their results' text. */
function askCalls(rows: TranscriptRow[]): { id: string; name: string; input: Record<string, unknown>; result: string | null }[] {
  const results = new Map<string, string>();
  const uses: { id: string; name: string; input: Record<string, unknown> }[] = [];
  for (const row of rows) {
    for (const block of Array.isArray(row.message?.content) ? (row.message.content as Record<string, unknown>[]) : []) {
      if (block.type === 'tool_use' && /AskUserQuestion$/.test(String(block.name))) uses.push({ id: String(block.id), name: String(block.name), input: block.input as Record<string, unknown> });
      else if (block.type === 'tool_result') results.set(String(block.tool_use_id), textOf(block.content));
    }
  }
  return uses.map((use) => ({ id: use.id, name: use.name, input: use.input, result: results.get(use.id) ?? null }));
}

/** A line's own time, as the daemon's log prefixes it. */
const timeOf = (line: string): number => Date.parse(line.slice(0, line.indexOf(' ')));

describe.skipIf(process.env.MAWS_LIVE !== '1')('reach, and a session under SSH, live (C6.4 M3)', () => {
  it('sessions over a real SSH connection take the tool the cards registration says; the reached one is answered from the phone; the older plugin keeps today’s; the file goes with the link', async () => {
    const rt: { browser: Browser | null; context: BrowserContext | null; phone: Phone | null; fake: FakeSminos | null; org: Org | null; daemon: Daemon | null; terminals: Terminals | null; hop: SshHop | null } = {
      browser: null, context: null, phone: null, fake: null, org: null, daemon: null, terminals: null, hop: null,
    };
    // every engine and the daemon, each with its identity (`ps`'s start time and command) when it was added: the teardown
    // ends the tree of a root only while the same process holds its pid, and a pane's engine leaves once its pane closed
    const roots = new Map<number, string>();
    const addRoot = (pid: number) => {
      const identity = processIdentity(pid);
      if (identity !== null) roots.set(pid, identity);
    };
    // the hop's sshd and its session children, read just before the teardown ends anything: its proof that none outlived it
    const hopTree = new Map<number, string>();
    // the hop's listener as it started (pid and identity): its tree is read only while that same process holds the pid
    let hopListener: { pid: number; identity: string } | null = null;
    let failure: unknown = null;
    let cfg: LiveConfig | null = null;
    let s: Scratch | null = null;
    const asRun: Record<string, number | string | null> = {};
    const head = spawnSync('git', ['rev-parse', '--short=9', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).stdout.trim();
    try {
      cfg = liveConfig();
      // what is left of C6.4's cap for all its live work (US$0.25, R15, every attempt included), said by whoever runs it
      const budget = Number(process.env.SHEET_LIVE_BUDGET);
      if (!(budget > 0 && budget <= 0.25)) throw new Error(`SHEET_LIVE_BUDGET names what is left of the cap: above 0 and at most 0.25, not ${process.env.SHEET_LIVE_BUDGET}`);
      // before anything spends: the model the cap was priced for, the gateway on this Mac's loopback, a cutoff that is a step
      if (cfg.model !== 'haiku') throw new Error(`SHEET_LIVE_MODEL is haiku (R15), not ${cfg.model}`);
      const gatewayHost = (() => {
        try {
          return new URL(cfg.gateway.ANTHROPIC_BASE_URL ?? '').hostname;
        } catch {
          return null;
        }
      })();
      if (gatewayHost === null || !['127.0.0.1', 'localhost', '[::1]'].includes(gatewayHost)) throw new Error(`ANTHROPIC_BASE_URL names the gateway on this Mac's loopback (R15), not ${gatewayHost === null ? 'nothing parseable' : gatewayHost}`);
      if (process.env.SHEET_LIVE_UNTIL !== undefined && !/^(?:[0-9]|10)$/.test(process.env.SHEET_LIVE_UNTIL)) throw new Error(`SHEET_LIVE_UNTIL names the last step, 0 to 10, not ${JSON.stringify(process.env.SHEET_LIVE_UNTIL)}`);
      const NEW = cfg.doperpowers;
      const OLD = process.env.SHEET_LIVE_DOPERPOWERS_OLD ?? '';
      if (!existsSync(join(OLD, 'sminos/bin/sminos')) || !existsSync(join(OLD, 'sminos/.claude-plugin'))) throw new Error('SHEET_LIVE_DOPERPOWERS_OLD names a doperpowers checkout at the first parent of M1’s merge commit');
      const commitOf = (dir: string, rev: string) => execFileSync('git', ['-C', dir, 'rev-parse', rev], { encoding: 'utf8' }).trim();
      // <new> is the commit the pin names (M1's merge), <old> its first parent
      const pinned = pinnedCommit(readFileSync(join(ROOT, 'test/fixtures/sheet/PROVENANCE.md'), 'utf8'));
      if (commitOf(NEW, 'HEAD') !== pinned) throw new Error(`SHEET_LIVE_DOPERPOWERS is at ${commitOf(NEW, 'HEAD')}, not the pin's ${pinned}`);
      if (commitOf(OLD, 'HEAD') !== commitOf(NEW, 'HEAD^1')) throw new Error('SHEET_LIVE_DOPERPOWERS_OLD is not at the first parent of the pin’s merge commit');
      mkdirSync(cfg.out, { recursive: true });
      const config = cfg;
      const scratch = (s = writeScratch(config));
      // U, the project no cards registration names: a directory of its own with its own .smns, trusted as R is
      const other = join(scratch.root, 'other');
      mkdirSync(other);
      execFileSync('git', ['-c', 'init.defaultBranch=main', 'init', '-q', other], { env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: scratch.home, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' } });
      const sminosIn = (bin: string, cwd: string, args: string[]) => sminos({ ...scratch, sminos: bin, work: cwd }, args);
      const initU = sminosIn(scratch.sminos, other, ['project', 'init', '--name', 'qsc64other']);
      if (initU.status !== 0) throw new Error(`sminos project init in U failed: ${initU.stderr}`);
      const claudeJson = join(scratch.config, '.claude.json');
      const doc = JSON.parse(readFileSync(claudeJson, 'utf8')) as { projects: Record<string, Record<string, unknown>> };
      for (const dir of [scratch.work, other]) doc.projects[dir] = { ...doc.projects[dir], hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true };
      writeFileSync(claudeJson, JSON.stringify(doc));
      assertScratch({ root: scratch.root, home: scratch.home, config: scratch.config, sminosHome: scratch.sminosHome, work: scratch.work, other, profile: scratch.profile, out: config.out, TMPDIR: tmpdir() });

      const newSminos = scratch.sminos;
      const oldSminos = join(OLD, 'sminos/bin/sminos');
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
      const step = async (n: string, name: string, body: () => Promise<Record<string, unknown>>, { model = false } = {}) => {
        if (Number(n) > config.until) return;
        if (model) guard(`step ${n}`);
        const label = `${n}-${name}`;
        try {
          log(label, { ok: true, ...(await body()) });
        } catch (error) {
          log(label, { ok: false, error: String(error).slice(0, 4_000) });
          for (const keep of [
            () => writeFileSync(join(config.out, `${label}-FAILED-mawsd.log`), daemon.log().slice(-60_000)),
            () => writeFileSync(join(config.out, `${label}-FAILED-sshd.log`), rt.hop?.log().slice(-20_000) ?? ''),
            () => { for (const file of readdirSync(scratch.root).filter((f) => f.startsWith('debug-'))) writeFileSync(join(config.out, `${label}-FAILED-${file}`), readFileSync(join(scratch.root, file), 'utf8').slice(-60_000)); },
            async () => rt.phone !== null && !rt.phone.page.isClosed() && (await rt.phone.page.screenshot({ path: join(config.out, `${label}-FAILED.png`), fullPage: true })),
          ])
            await Promise.resolve().then(keep).catch(() => undefined);
          throw error;
        }
      };
      log('0-admission', { head, budget, until: config.until, model: config.model, gateway: gatewayHost, doperpowers: { new: commitOf(NEW, 'HEAD'), old: commitOf(OLD, 'HEAD') } });

      // ---- what the steps share ------------------------------------------------------------------------------------------
      const surfacesBy = (bin: string): Surface[] => {
        const r = sminosIn(bin, scratch.work, ['sheet', 'surfaces', '--json']);
        if (r.status !== 0) throw new Error(`sheet surfaces exited ${r.status}: ${r.stderr}`);
        return (JSON.parse(r.stdout) as { surfaces: Surface[] }).surfaces;
      };
      const probeBy = (bin: string, args: string[]): Record<string, unknown> => {
        const r = sminosIn(bin, scratch.work, ['sheet', 'probe', ...args]);
        if (r.status !== 0) throw new Error(`sheet probe exited ${r.status}: ${r.stderr}`);
        return JSON.parse(r.stdout) as Record<string, unknown>;
      };
      const debugOf = (name: string) => join(scratch.root, `debug-${name}.log`);
      /** The pane's choice, as its engine's debug file says it: `sheet: <choice>[ (<runner>)]: <why>`. */
      const choiceOf = (name: string): Promise<string> =>
        until(`${name}'s choice in its debug file`, 90_000, () => {
          const file = debugOf(name);
          if (!existsSync(file)) return null;
          for (const line of readFileSync(file, 'utf8').split('\n')) {
            const m = CHOICE.exec(line);
            if (m) return m[0];
          }
          return null;
        }, () => terminals.pane(name));
      /** The pane closed (its engine's session ended) and the engine seen gone. */
      const closePane = async (name: string, pid: number) => {
        terminals.close(name);
        await until(`${name}'s engine gone`, 30_000, () => !presences(scratch).some((p) => p.pid === pid));
        // its tree ended now, while its identity is the engine's: a pid kept past this is no longer a root
        const identity = roots.get(pid);
        if (identity !== undefined && processIdentity(pid) === identity) await endTrees([pid]);
        roots.delete(pid);
      };
      /** `name` started in `cwd`, through the hop when `ssh`: its session, its pid and its choice. */
      const session = async (name: string, { cwd = scratch.work, ssh, args = [], env, plugin }: { cwd?: string; ssh: boolean; args?: string[]; env?: Record<string, string>; plugin?: string }) => {
        const opened = await terminals.open(name, args, { cwd, debugFile: debugOf(name), ...(env && { env }), ...(plugin && { plugin }), ...(ssh && { hop: rt.hop!.pane }) });
        addRoot(opened.pid);
        return { ...opened, choice: await choiceOf(name) };
      };
      const lineOf = (pattern: RegExp, from = 0) => daemon.log().slice(from).split('\n').find((l) => pattern.test(l)) ?? null;
      const rowsOf = (sid: string) => transcriptRows(scratch, sid);
      const recordOf = (sid: string) => JSON.parse(readFileSync(join(scratch.sminosHome, 'sheet', sid, 'state.json'), 'utf8')) as { questions: { id: string }[]; closed: Record<string, { deliveredAt?: string }> };

      let page: Surface | null = null; // the page registration, as `<new>` lists it at step 1
      let cards: Surface | null = null; // the cards registration, likewise
      let ref = '';
      let projectR = '';
      let projectU = '';
      const members = new Map<string, Record<string, unknown>>(); // the member frames sminos states, by engine session
      const member = (sid: string, frame: Record<string, unknown>) => {
        members.set(sid, frame);
        rt.fake?.send(frame);
      };

      // ---- 0. the hop alone: a pane through it sees SSH_CONNECTION and a terminal on its standard input ----------------
      await step('0', 'hop', async () => {
        const port = Number(process.env.SHEET_LIVE_SSH_PORT ?? (await freePort()));
        // a hop that does not start, or does not log in, or gives no terminal: each names R14's fallback
        try {
          const hop = (rt.hop = await SshHop.start(join(scratch.root, 'hop'), port, userInfo().username, scratch.home));
          const listenerIdentity = hop.pid === null ? null : processIdentity(hop.pid);
          if (hop.pid === null || listenerIdentity === null) throw new Error('the hop’s sshd has no process to name');
          hopListener = { pid: hop.pid, identity: listenerIdentity };
          const seen = await terminals.openInert('hop', join(scratch.root, 'hop-inert.txt'), { hop: hop.pane });
          const sshConnection = new RegExp(`^127\\.0\\.0\\.1 [0-9]+ 127\\.0\\.0\\.1 ${port}$`);
          expect(seen.ssh_connection, 'SSH_CONNECTION as the hop’s sshd set it').toMatch(sshConnection);
          expect(seen.stdin_tty, 'the standard input is a terminal').toBe('yes');
          expect(seen.ssh_tty, 'SSH_TTY names it').toMatch(/^\/dev\/tty/);
          expect(seen.home, 'the env file’s HOME').toBe(scratch.home);
          expect(seen.pwd, 'in the project').toBe(scratch.work);
          terminals.close('hop');
          const accepted = hop.log().split('\n').filter((l) => l.startsWith('Accepted publickey for ')).length;
          expect(accepted, 'one login, by the scratch key').toBe(1);
          return { sshConnection: '127.0.0.1 <port> 127.0.0.1 <hop port>', stdinTty: seen.stdin_tty, sshTty: (seen.ssh_tty ?? '').replace(/[0-9]+$/, '<n>'), logins: accepted };
        } catch (error) {
          throw new Error(`the rig's sshd cannot give a terminal here: ${R14_FALLBACK}. ${String(error)}`, { cause: error });
        }
      });

      // ---- 1. the hub, the daemon enrolled and listed: both registrations alive within a beat of the welcome ------------
      await step('1', 'registered', async () => {
        const preload = join(scratch.root, 'fake-tailnet.cjs');
        writeFileSync(preload, FAKE_TAILNET);
        const org = (rt.org = await startOrg('c64-reach'));
        const daemonEnv = { MAWS_ENDPOINT_DIRECT: '1', MAWS_ENDPOINT_PORT: String(await freePort()), NODE_OPTIONS: `--require ${preload}`, MAWS_SPINE_QUIET_MS: '5000', MAWS_MACHINE_NAME: MACHINE };
        await daemon.start(daemonEnv);
        addRoot(daemon.pid!);
        const endpoint = await enrolMachine(org, daemon, MACHINE);
        ref = endpoint.ref;
        const both = await until('the page and the cards registrations alive', 30_000, () => {
          const all = surfacesBy(newSminos);
          const p = all.find((x) => x.v === 1 && x.reach === 'local' && x.alive);
          const c = all.find((x) => x.v === 2 && x.reach === 'remote' && x.alive);
          return p && c ? { p, c, all } : null;
        }, () => daemon.log().slice(-4_000));
        page = both.p;
        cards = both.c;
        expect(cards.name, 'the cards registration is the page registration’s name with -cards (R7)').toBe(`${page.name}-cards`);
        expect(cards.url, 'its url is the hub’s origin with /cards/<machine ref>').toBe(`${org.url}/cards/${ref}`);
        expect(cards.projects, 'no project while none is relayed').toEqual([]);
        expect(cards.pid, 'written by the daemon').toBe(daemon.pid);
        const welcome = lineOf(/ \[endpoint\] endpoint: connected to the hub \(generation \d+\)$/);
        const written = lineOf(new RegExp(` \\[sheet reach\\] the cards registration: written as ${cards.name}, at each judgment$`));
        expect(welcome && written, 'the welcome and the first write in the daemon’s log').toBeTruthy();
        asRun.welcomeToFile = timeOf(written!) - timeOf(welcome!);
        expect(asRun.welcomeToFile, 'within a beat of the welcome').toBeLessThanOrEqual(REACH_BEAT_MS);
        const surfacesDir = join(scratch.sminosHome, 'sheet', 'surfaces');
        return {
          endpoint: { enrollment: endpoint.enrollment, connected: endpoint.connected },
          surfaces: both.all.map((x) => ({ v: x.v, name: x.name.replace(page!.name, '<page>'), reach: x.reach, alive: x.alive, url: x.url.replace(org.url, '<hub>').replace(ref, '<ref>'), projects: x.projects })),
          files: readdirSync(surfacesDir).map((f) => f.replace(page!.name, '<page>')).sort(),
          welcomeToFileMs: asRun.welcomeToFile,
        };
      });

      // ---- 2. the log-plane hello for R: the cards registration names R's id, well inside a beat -------------------------
      await step('2', 'relayed', async () => {
        // R's and U's ids as <new>'s sminos names them: the probe's facts for a session in each (a cards registration is
        // alive and names nothing, so the probe reads them)
        const factsOf = (cwd: string) => (probeBy(newSminos, ['--session', randomUUID(), '--remote', '--cwd', cwd]).facts ?? null) as { project: string | null; private: boolean } | null;
        projectR = factsOf(scratch.work)?.project ?? '';
        projectU = factsOf(other)?.project ?? '';
        expect(projectR, 'R’s id, read from the scratch').toMatch(/^[A-Za-z0-9._-]{1,64}$/);
        expect(projectU, 'U’s id').toMatch(/^[A-Za-z0-9._-]{1,64}$/);
        expect(projectU).not.toBe(projectR);
        const rl10Path = join(scratch.profile, 'mawsd', 'endpoint', 'rl10.json');
        const { sm: fake, welcome } = await until('sminos’s hello welcomed on the RL10 socket', 60_000, async () => {
          if (!existsSync(rl10Path)) return null;
          const rl10 = JSON.parse(readFileSync(rl10Path, 'utf8')) as { socket: string; token: string };
          try {
            const sm = await FakeSminos.open(rl10.socket);
            sm.send(helloFrame(rl10.token, 'c64-live'));
            return { sm, welcome: await sm.next((frame) => frame.t === 'welcome', 'the endpoint’s welcome', 10_000) };
          } catch {
            return null;
          }
        });
        rt.fake = fake;
        // what sminos's uplink does with the welcome (sminos_uplink.py: audience.keep_capabilities), done by sminos's own
        // function with the welcome's own words: the stand-in is the uplink (R16), and without `access` kept sminos
        // refuses to make a session private (step 6)
        const capabilities = Array.isArray(welcome.capabilities) ? (welcome.capabilities as string[]) : [];
        const kept = spawnSync('python3', ['-I', '-c', 'import sys; sys.path.insert(0, sys.argv[1]); import sminos_audience; sminos_audience.keep_capabilities(sys.argv[2:])', join(NEW, 'sminos/skills/sminos/scripts'), ...capabilities], {
          cwd: scratch.work, encoding: 'utf8', timeout: 60_000, env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: scratch.home, CLAUDE_CONFIG_DIR: scratch.config, SMINOS_HOME: scratch.sminosHome, LANG: process.env.LANG ?? 'en_US.UTF-8' },
        });
        if (kept.status !== 0) throw new Error(`keeping the welcome's capabilities failed: ${kept.stderr}`);
        const logFrom = daemon.log().length;
        const sentAt = Date.now();
        for (const frame of projectFrames(projectR, MACHINE, [scratch.work])) fake.send(frame);
        fake.send(restatedFrame());
        // the file is written at the hello; the daemon logs the count once it has settled (SHEET_REACH_COUNT_SETTLE_MS), so the log is read after
        const listed = await until('the cards registration naming R', REACH_BEAT_MS, () => surfacesBy(newSminos).find((x) => x.name === cards!.name && x.projects?.length === 1) ?? null, () => daemon.log().slice(logFrom));
        asRun.helloToFile = Date.now() - sentAt;
        const naming = new RegExp(` \\[sheet reach\\] the cards registration: naming 1 project\\(s\\)$`);
        await until('the settled count in the daemon’s log', REACH_BEAT_MS, () => lineOf(naming, logFrom), () => daemon.log().slice(logFrom));
        expect(listed?.projects, 'R’s id, and no other').toEqual([projectR]);
        expect(listed?.alive).toBe(true);
        expect(asRun.helloToFile, 'well inside one beat').toBeLessThan(REACH_BEAT_MS);
        return { welcome: capabilities, projects: ['<R>'], helloToFileMs: asRun.helloToFile };
      });

      // ---- 3. the older plugin: its probe and its list pass the file over; its session under SSH has today's tool --------
      await step('3', 'older', async () => {
        const probe = probeBy(oldSminos, ['--session', randomUUID(), '--remote']);
        expect(probe.surface, '<old>’s probe under --remote').toBeNull();
        const listed = sminosIn(oldSminos, scratch.work, ['sheet', 'surfaces']).stdout.split('\n').filter((l) => l.trim() !== '');
        expect(listed.length, `<old> lists the page alone: ${JSON.stringify(listed)}`).toBe(1);
        expect(listed[0]!.startsWith(`${page!.name} `)).toBe(true);
        const older = await session('older', { ssh: true, plugin: join(OLD, 'sminos') });
        expect(older.choice).toBe('sheet: today: no remote surface is alive');
        await closePane('older', older.pid);
        return { probe: { surface: probe.surface, surfaces: probe.surfaces }, listed: listed.map((l) => l.replace(page!.name, '<page>').replace(/http\S+/, '<url>')), choice: older.choice };
      });

      // ---- 4. the session the phone reaches: its sheet, its line's address opened on the phone and answered -------------
      await step('4', 'reached', async () => {
        const org = rt.org!;
        rt.browser = await chromium.launch({ headless: true });
        rt.context = await rt.browser.newContext({ ...PHONE });
        await rt.context.addInitScript(INSTRUMENT);
        const phone = (rt.phone = await Phone.open(rt.context));
        const device = await pairPhone(org, phone.page);
        const reached = await session('reached', { ssh: true });
        const sid = reached.sid;
        expect(reached.choice).toBe(`sheet: sheet (terminal): the surface ${cards!.name} is alive and suits`);
        // sminos states it: a lane A member in R, owned by the paired member
        member(sid, { t: 'member', session: sid, alias: 'main', project: projectR, lane: 'A', state: 'idle', title: 'Harbour timetable', cwd: scratch.work, launch: 'L1', owners: [org.admin], ownersProof: [], origin: { kind: 'terminal' }, access: 'listed' });
        const pushedBefore = (await org.pushesFor(sid)).length;
        guard('step 4’s ask');
        await terminals.say('reached', REPEAT + ASK_ONE);
        const call = await until('the call of one', TURN_MS, () => sheetCalls(rowsOf(sid)).find((c) => c.result !== null && (c.input.ask?.length ?? 0) === 1), () => terminals.pane('reached'));
        expect(recordOf(sid).questions.map((q) => q.id), 'one open question').toEqual(['q1']);
        const want = `1 open question · ${org.url}/cards/${ref}/s/${sid}`;
        const line = await until('the line above the prompt', 60_000, () => /\d+ open questions? · \S+/.exec(terminals.pane('reached'))?.[0] ?? null, () => terminals.pane('reached'));
        expect(line, 'the line links the session’s sheet in the phone’s web app').toBe(want);
        await until('the push for the session', 120_000, async () => (await org.pushesFor(sid)).length > pushedBefore, () => daemon.log().slice(-4_000));
        await idle(scratch, sid);
        await sleep(5_000); // nothing more pushes for the same ask
        expect((await org.pushesFor(sid)).slice(pushedBefore), 'the hub holds one push, waiting, for it').toEqual([{ project: projectR, machine: ref, session: sid, kind: 'waiting' }]);
        // the browser opens the address copied from the pane: the card is drawn
        const address = line.slice(line.indexOf('http'));
        const p = phone.page;
        await p.goto(address);
        await until('the question’s card drawn', 60_000, async () => ((await cardIds(p)).join() === 'q1' ? true : null));
        const h2 = (await phone.marks()).messages.find((m) => m.t === 'h2')?.capabilities ?? null;
        expect(h2, 'the endpoint’s h2 lists rl2.sheet-cards').toContain('rl2.sheet-cards');
        await p.screenshot({ path: join(config.out, '4-card.png'), fullPage: true });
        // answered and sent under one gesture
        const gestures = await phone.gestures();
        await cardOf(p, 'q1').getByLabel('Your answer to q1').fill(ANSWER);
        const since = await p.evaluate(() => performance.now());
        guard('step 4’s answer');
        await footOf(p).getByRole('button', { name: 'Send 1 answer' }).click();
        const act = await actAfter(phone, since);
        expect(await phone.gestures(), 'one gesture for the Send').toBe(gestures + 1);
        const inbox = await until('the line at the door', 60_000, () => inboxLines(scratch, sid).find((l) => l.kind === 'answer' && l.id === 'q1') ?? null);
        expect(inbox.by, 'the inbox’s line reads by desk').toBe('desk');
        expect(act.done.outcome?.results?.find((r) => r.key === inbox.key)?.state, 'the door applied it').toBe('applied');
        await until('the answer delivered', TURN_MS, () => recordOf(sid).closed.q1?.deliveredAt !== undefined, () => terminals.pane('reached'));
        // the card read accepted: its receipt entered the page after the press and no later than the delivery (the page's
        // own record of it, which a receipt drawn for an instant still leaves; INSTRUMENT's `receipts`)
        const origin = await p.evaluate(() => performance.timeOrigin);
        const receipts = (await phone.marks()).receipts.filter((at) => at >= since);
        expect(receipts.length, 'the card read accepted after the press').toBeGreaterThanOrEqual(1);
        const deliveredAt = Date.parse(recordOf(sid).closed.q1!.deliveredAt!);
        const receiptAt = origin + receipts[0]!;
        expect(receiptAt, 'no later than the delivery').toBeLessThanOrEqual(deliveredAt);
        await idle(scratch, sid);
        const carrying = envelopes(rowsOf(sid)).filter((e) => e.blocks.some((b) => b.keys.includes(String(inbox.key))));
        expect(carrying, 'one envelope carries the answer').toHaveLength(1);
        const next = messagesAfter(rowsOf(sid), carrying[0]!.index)[0] ?? '';
        expect(next, 'the agent’s first text after the delivery quotes the answer').toContain(ANSWER);
        asRun.putAck = round(act.ackMs);
        asRun.putDone = round(act.doneMs);
        await closePane('reached', reached.pid);
        return {
          device, choice: reached.choice.replace(cards!.name, '<cards>'), result: call.result, line: '1 open question · <hub>/cards/<ref>/s/<session>', pushes: 1, h2: h2?.includes('rl2.sheet-cards') ? 'lists rl2.sheet-cards' : h2,
          ack: act.ack.state, ackMs: asRun.putAck, doneMs: asRun.putDone, entry: act.done.outcome, by: inbox.by, receipt: { afterPressMs: round(receipts[0]! - since), beforeDeliveryMs: round(deliveredAt - receiptAt) }, envelope: carrying[0]!.kind, reply: next.slice(0, 300),
        };
      }, { model: true });

      // ---- 5. not relayed: a session in U through the hop has today's tool, whose dialog is dismissed in the pane --------
      await step('5', 'unrelayed', async () => {
        const unrelayed = await session('unrelayed', { ssh: true, cwd: other });
        expect(unrelayed.choice).toBe("sheet: today: no alive remote surface names this session's project");
        guard('step 5’s ask');
        await terminals.say('unrelayed', ASK_TODAY);
        // the dialog up: the engine's raise in the debug file and its two options drawn as options (the engine writes the
        // call to the transcript only with its result, so the pane's own question names the call)
        const up = await until('today’s dialog in the pane', TURN_MS, () => {
          const pane = terminals.pane('unrelayed');
          return readFileSync(debugOf('unrelayed'), 'utf8').includes(TODAY_RAISED) && OPTION_RED.test(pane) && OPTION_BLUE.test(pane) ? pane : null;
        }, () => terminals.pane('unrelayed'));
        const drawn = up.split('\n').filter((l) => OPTION_RED.test(l) || OPTION_BLUE.test(l)).map((l) => l.trim());
        const asking = (c: ReturnType<typeof askCalls>[number]) =>
          (Array.isArray(c.input.questions) ? (c.input.questions as { question?: unknown }[]) : []).some((q) => typeof q.question === 'string' && q.question.trim() !== '' && up.includes(q.question.trim()));
        expect(askCalls(rowsOf(unrelayed.sid)).filter((c) => asking(c) && c.result !== null), 'the dialog’s call not answered before the Escape').toEqual([]);
        terminals.keys('unrelayed', 'Escape');
        // the call whose question the dialog drew, answered once, and that answer the cancellation
        const answered = await until('the dialog’s call answered', 120_000, () => askCalls(rowsOf(unrelayed.sid)).find((c) => asking(c) && c.result !== null) ?? null, () => terminals.pane('unrelayed'));
        expect(askCalls(rowsOf(unrelayed.sid)).filter(asking), 'one call drew the dialog').toHaveLength(1);
        expect(answered.result, 'the call cancelled by the Escape').toMatch(CANCELLED);
        await idle(scratch, unrelayed.sid);
        expect(hasRecord(scratch, unrelayed.sid), 'no sheet record').toBe(false);
        await closePane('unrelayed', unrelayed.pid);
        return { choice: unrelayed.choice, dialog: drawn, tool: answered.name, question: (answered.input.questions as { question: string }[])[0]?.question ?? null, result: answered.result?.slice(0, 200) };
      }, { model: true });

      // ---- 6. private: started at the Mac with the setting off, made private by sminos, resumed through the hop ----------
      await step('6', 'private', async () => {
        const first = await session('private', { ssh: false, env: { SMINOS_QUESTION_SHEET: '0' } });
        expect(first.choice).toBe('sheet: today: the setting is off');
        guard('step 6’s turn');
        await terminals.say('private', SAY_OK);
        await until('the turn’s reply', TURN_MS, () => rowsOf(first.sid).some((r) => r.type === 'assistant'), () => terminals.pane('private'));
        await idle(scratch, first.sid);
        const made = sminosIn(newSminos, scratch.work, ['access', first.sid, 'private']);
        expect(made.status, `sminos access: ${made.stdout}${made.stderr}`).toBe(0);
        await closePane('private', first.pid);
        const resumed = await session('private-ssh', { ssh: true, args: ['--resume', first.sid] });
        expect(resumed.sid, 'the same session, resumed').toBe(first.sid);
        expect(resumed.choice).toBe('sheet: today: this session is private');
        await closePane('private-ssh', resumed.pid);
        return { first: first.choice, access: made.stdout.trim().replace(first.sid, '<session>').slice(0, 200), resumed: resumed.choice };
      }, { model: true });

      // ---- 7. a sheet to drain: asked by the local page at the Mac in U, resumed through the hop ------------------------
      await step('7', 'drain', async () => {
        const first = await session('drain', { ssh: false, cwd: other });
        expect(first.choice).toBe(`sheet: sheet (terminal): the surface ${page!.name} is alive and suits`);
        guard('step 7’s ask');
        await terminals.say('drain', ASK_ONE);
        await until('the call of one', TURN_MS, () => sheetCalls(rowsOf(first.sid)).find((c) => c.result !== null), () => terminals.pane('drain'));
        expect(recordOf(first.sid).questions.map((q) => q.id), 'one open question').toEqual(['q1']);
        await idle(scratch, first.sid);
        await closePane('drain', first.pid);
        const resumed = await session('drain-ssh', { ssh: true, cwd: other, args: ['--resume', first.sid] });
        expect(resumed.sid).toBe(first.sid);
        expect(resumed.choice).toBe('sheet: sheet (terminal): the sheet holds questions, outcomes or queued lines');
        const want = `1 open question · the page is unreachable: sminos sheet show ${first.sid.slice(0, 8)}`;
        // the line, up to the run of spaces that sets it off from what the terminal draws at its right edge
        const line = await until('the line above the prompt', 60_000, () => /(\d+ open questions? · \S.*?)(?:\s{2,}.*)?$/m.exec(terminals.pane('drain-ssh'))?.[1] ?? null, () => terminals.pane('drain-ssh'));
        expect(line).toBe(want);
        await closePane('drain-ssh', resumed.pid);
        return { first: first.choice.replace(page!.name, '<page>'), resumed: resumed.choice, line: line.replace(first.sid.slice(0, 8), '<first 8>') };
      }, { model: true });

      // ---- 8. at the Mac: a session in R without the hop takes the local page, the cards registration alive beside it ----
      await step('8', 'local', async () => {
        const local = await session('local', { ssh: false });
        expect(local.choice).toBe(`sheet: sheet (terminal): the surface ${page!.name} is alive and suits`);
        const beside = surfacesBy(newSminos).find((x) => x.name === cards!.name);
        expect(beside?.alive, 'the cards registration alive beside it').toBe(true);
        expect(beside?.projects).toEqual([projectR]);
        await closePane('local', local.pid);
        return { choice: local.choice.replace(page!.name, '<page>'), cards: { alive: beside?.alive, projects: ['<R>'] } };
      });

      // ---- 9. the link: the hub stopped, the file gone in the step the link ended; the next session under SSH, today's ----
      await step('9', 'link', async () => {
        const logFrom = daemon.log().length;
        const stoppedAt = Date.now();
        const org = rt.org!;
        rt.org = null;
        await org.stop();
        const ended = await until('the link’s end in the daemon’s log', 60_000, () => lineOf(/ \[endpoint\] endpoint: the hub connection .*; (connecting again|stopped)/, logFrom), () => daemon.log().slice(logFrom));
        const removed = await until('the removal in the daemon’s log', LINK_BOUND_MS, () => lineOf(new RegExp(` \\[sheet reach\\] the cards registration: removed \\(${cards!.name}\\)$`), logFrom), () => daemon.log().slice(logFrom));
        const goneAt = await until('the cards registration absent', LINK_BOUND_MS, () => (!surfacesBy(newSminos).some((x) => x.name === cards!.name) ? Date.now() : null)); // waited past the second only to report how late
        const left = surfacesBy(newSminos);
        expect(left.find((x) => x.name === page!.name)?.alive, 'the page registration still alive').toBe(true);
        asRun.linkEndToGone = timeOf(removed) - timeOf(ended);
        expect(Math.abs(asRun.linkEndToGone), 'removed in the step the link ended').toBeLessThan(1_000);
        expect(goneAt - timeOf(ended), 'absent from the list within the second of the link’s end').toBeLessThan(SAME_SECOND_MS);
        const after = await session('after', { ssh: true });
        expect(after.choice).toBe('sheet: today: no remote surface is alive');
        await closePane('after', after.pid);
        return {
          ended: ended.slice(ended.indexOf(' ') + 1), removed: removed.slice(removed.indexOf(' ') + 1).replace(cards!.name, '<cards>'),
          stopToEndMs: timeOf(ended) - stoppedAt, linkEndToGoneMs: asRun.linkEndToGone, listReadGoneMs: goneAt - timeOf(ended), left: left.map((x) => ({ v: x.v, reach: x.reach, alive: x.alive })), choice: after.choice,
        };
      });
    } catch (error) {
      failure = error;
    } finally {
      const failed: string[] = [];
      if (cfg && s) {
        try {
          const final = spendOf(s);
          appendFileSync(join(cfg.out, 'steps.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), step: 'spend', ...final })}\n`);
          writeFileSync(join(cfg.out, 'as-run.json'), JSON.stringify({ head, bounds: { REACH_BEAT_MS, ACK_MS, SHEET_DONE_MS, LINK_BOUND_MS }, ...asRun }, null, 2));
          console.log(`[sheet-reach-live] head ${head}; as run ${JSON.stringify(asRun)}; spend ${JSON.stringify(final)}`);
        } catch (error) {
          console.error('[sheet-reach-live] spend', error);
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
      await attempt('the fake sminos', () => rt.fake?.close());
      await attempt('the hop’s tree, read', () => {
        // the listener recorded at its start, and only while the same process holds its pid: a pid freed and reused is
        // no one's to read a tree from
        if (hopListener === null || processIdentity(hopListener.pid) !== hopListener.identity) return;
        const pid = hopListener.pid;
        for (const member of treeOf(processTable(), [pid], selfOf())) {
          const identity = processIdentity(member);
          if (identity !== null) hopTree.set(member, identity);
        }
      });
      await attempt('the process trees', async () => {
        // only roots whose pid still holds the process added: a pid freed and reused is no one's to end
        ended.push(...(await endTrees([...roots].filter(([pid, identity]) => processIdentity(pid) === identity).map(([pid]) => pid))));
      });
      await attempt('the terminals', () => rt.terminals?.closeAll());
      await attempt('the hop', () => rt.hop?.stop());
      await attempt('the daemon', () => rt.daemon?.stop());
      await attempt('the hub', () => rt.org?.stop());
      // ---- 10. everything stopped: no registration of the daemon's, nothing running under the scratch root --------------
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
        // the hop's sshd and its session children, which name no scratch path: none outlives the teardown
        const hopLeft = [...hopTree].filter(([pid, identity]) => processIdentity(pid) === identity).map(([pid]) => pid);
        for (const pid of hopLeft) {
          try {
            process.kill(pid, 'SIGKILL');
          } catch {
            // gone
          }
        }
        if (hopLeft.length > 0) failed.push(`step 10: ${hopLeft.length} process(es) of the hop’s sshd outlived the teardown`);
        const surfacesDir = join(s.sminosHome, 'sheet', 'surfaces');
        const registrations = existsSync(surfacesDir) ? readdirSync(surfacesDir).filter((f) => f.endsWith('.json')) : [];
        if (registrations.length > 0) failed.push(`step 10: the stopped daemon left ${registrations.length} registration(s)`);
        appendFileSync(join(cfg.out, 'steps.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), step: '10-stopped', ok: left.length === 0 && registrations.length === 0 && hopLeft.length === 0, left: left.length, registrations: registrations.length, hop: { read: hopTree.size, left: hopLeft.length }, ended: ended.map((p) => p.command.replaceAll(root, '<scratch>').slice(0, 160)) })}\n`);
      }
      if (s) {
        const scratch = s;
        await attempt('the scratch', () => removeScratch(scratch));
      }
      // evidence only where the run made its directory (SHEET_LIVE_OUT names one that did not exist): a refusal at the
      // admission is thrown as it is, not hidden behind a write that cannot be made
      if (cfg && existsSync(cfg.out)) appendFileSync(join(cfg.out, 'steps.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), step: 'teardown', ok: failed.length === 0, failed })}\n`);
      if (failure === null && failed.length > 0) failure = new Error(`the teardown failed: ${failed.join('; ')}`);
    }
    if (failure !== null) throw failure;
  }, 90 * 60_000);
});
