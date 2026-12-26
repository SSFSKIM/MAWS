// C8b's live acceptance (C8b execution document, acceptance item 4; the steps the live group runs), through Playwright
// against the built app with the window hidden: two background agents (i), a workflow run and a stopped one (v), a
// message to a running agent (vi) and the session read back from disk (x). One session, created with the pinned binary
// through ClaudeUsage's relay in a scratch clone of this repository, lives in a scratch CLAUDE_CONFIG_DIR that the app
// runs over; MAWS resumes it and drives each step's turn through `session.send`, while the panel's tools are read and
// clicked as the owner would. The event log each step reads is `session.events` filtered to the task kinds; a message's
// delivery evidence is the child's inbox file and the `queued_command` attachment in its disk transcript (O3). A second
// app launch over the same home reads the session from disk. Children run on haiku (`subagentModel`), the parent on Haiku
// too (E11 S2(a): the standing rule's Haiku only). What the run measured is printed as `[c8b-live]` lines and written to
// `<scratch>/observations.json`, the journal copied beside it. The owner's ~/.claude and ~/.claude.json are only read,
// after the run, to check that nothing names it. Run on purpose only; it spends money:
//   MAWS_HARNESS=0 pnpm exec electron-vite build
//   MAWS_C8B_LIVE=1 pnpm exec playwright test e2e/agent-tools-live.spec.ts
// The direct tell (docs/charter.md, Decision Log 2026-11-24): where the engine runs mods, MAWS's built-in mod is loaded
// and the drill-in's box tells the agent itself, so step vi sends directly and reads Sent, and asserts the relay through
// the parent only in plan mode (where the box falls back to it). Where the engine runs no mods (its function-hooks
// rollout off), the session's status has no `tell` and the step reads the relay.
// MAWS_C8B_LIVE_STEPS=i,v,… runs a subset (setup always runs); MAWS_C8B_LIVE_KEEP=1 keeps the scratch clone and home.
// MAWS_C8B_LIVE_MAX_USD (default 3) is the run's cap: every launch carries what the run has left of it as its
// `--max-budget-usd` (the seed at most US$0.5), so no session can spend past it unseen.
// In the gate it is the live group e2e:agents-live (`ci-gate.sh --live`), its cap and the installed engine in its script.
import { isolatedGitEnv } from '../test/support/git-env';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { GATEWAY_AUTH_TOKEN, RELAY_URL } from '../src/engine-host/launch';
import type { JournalRow } from '@shared/wire/journal';
import { ENGINE_BIN, ENGINE_VERSION } from '../test/support/engine-pin'; // FX4: the resolved live engine
import { scratchConfigHome } from '../test/live/support/live';
import { launchMaws, REPO_ROOT, test, type MawsLaunch } from './support/launch';
import { latencyBudgets } from './support/latency';
import { chargeOf } from './support/p1-live';
import { sidebarRow } from './support/sidebar';
import { openSurface } from './support/shell';

test.skip(process.env.MAWS_C8B_LIVE !== '1', 'the C8b live acceptance runs only under MAWS_C8B_LIVE=1');
// Under the flag only: the engine and the relay the run needs.
function skipReason(): string | null {
  if (!existsSync(ENGINE_BIN)) return `engine binary missing at ${ENGINE_BIN}`;
  if (!ENGINE_VERSION) return `engine did not report a version at ${ENGINE_BIN}`;
  console.info(`[live engine] ${ENGINE_BIN} (${ENGINE_VERSION})`);
  const code = execFileSync('/usr/bin/curl', ['-s', '-o', '/dev/null', '-w', '%{http_code}', `${RELAY_URL}/api/hello`], { encoding: 'utf8' }).trim();
  if (code !== '200') return `relay at ${RELAY_URL} answered ${code}: start ClaudeUsage`;
  return null;
}
const skip = process.env.MAWS_C8B_LIVE === '1' ? skipReason() : null;
test.skip(skip !== null, skip ?? '');
test.describe.configure({ timeout: 75 * 60_000 });

// E11 S2(a): the run's cap in US$, read before anything spends; each launch's budget is what is left of it.
const CAP_USD = Number(process.env.MAWS_C8B_LIVE_MAX_USD ?? '3');
if (!Number.isFinite(CAP_USD) || CAP_USD <= 0) throw new Error(`MAWS_C8B_LIVE_MAX_USD must be a positive amount in US$, not ${JSON.stringify(process.env.MAWS_C8B_LIVE_MAX_USD)}`);
const left = (spentUsd: number, most = Infinity) => Number(Math.min(most, CAP_USD - spentUsd).toFixed(4));
const STEPS = new Set((process.env.MAWS_C8B_LIVE_STEPS ?? 'i,v,vi,x').split(',').map((s) => s.trim()));
const RUN = Date.now().toString(36);
// Distinct /tmp paths per run (the dispatch's rule), each named in the step's prompt.
const TMP = {
  stop: `/tmp/maws-c8b-${RUN}-relay-stop`,
  inbox: `/tmp/maws-c8b-${RUN}-inbox.txt`,
};
const TASK_KINDS = new Set(['subagent.started', 'subagent.progress', 'subagent.finished', 'task.started', 'task.updated', 'task.notification', 'tasks.snapshot', 'workflow.progress', 'process.exited']);
// The pass-2 script (scenarios/pass2/workflow.mjs) and the pass-3 slow one (scenarios/pass3/stop-task.mjs). The slow agent's
// command, like the parent's in vi, is a `node` timer rather than a `sleep`: the engine's
// Bash tool refuses a foreground command that starts with `sleep N`, N ≥ 25, on for every session since 2.1.310
// (spikes/protocol-probe/findings-p5-e312-engine.txt).
const WORKFLOW_SCRIPT = `export const meta = { name: 'maws-probe', description: 'Two echo agents in one phase', phases: [{ title: 'Echo' }] }
phase('Echo')
const out = await parallel([() => agent('Reply with exactly ALPHA and nothing else.', {label: 'alpha', effort: 'low'}), () => agent('Reply with exactly BETA and nothing else.', {label: 'beta', effort: 'low'})])
return out`;
const SLOW_WORKFLOW_SCRIPT = `export const meta = { name: 'maws-stop-task', description: 'One slow agent', phases: [{ title: 'Wait' }] }
phase('Wait')
return await agent('Run \`node -e "setTimeout(() => {}, 90000)"\` with Bash in the foreground, a 90-second job, then reply SLOW.', { label: 'slow', effort: 'low' })`;

type Ev = { id: string; kind: string; seq: number | null; at: string; agentId: string | null } & Record<string, unknown>;
type Status = {
  process: string; turn: { origin: string } | null; journalPath: string; permissionMode: { effective: string }; pendingRequests: number;
  tell?: true; // the direct tell (docs/charter.md, Decision Log 2026-11-24): the engine took MAWS's built-in mod
};
type Invoke = (name: string, input: Record<string, unknown>) => Promise<unknown>;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', env: isolatedGitEnv() }).trim();

// ---- the in-page probe ---------------------------------------------------------------------------------------------------
// Installed once per page: DOM readers for the two tools (the selectors the harness's agentsProbes reads) and a
// recorder that notes, on every DOM mutation, when an agent row first showed and in which section, each row's elapsed and
// line, each run's phase progress (E7: the compact card's summary line while the list shows, the run widget's phase
// rows once it is open, both as `<phase> <done>/<total>`), a `stopping…` sighting per card or widget and the relay
// line's history.
function installProbes(): void {
  const w = window as unknown as { __c8b?: unknown };
  if (w.__c8b) return;
  const text = (el: Element | null | undefined) => el?.textContent?.trim() ?? '';
  // an ended run's badge: its word, or a completed run's check by its name (the word cut, T213)
  const badge = (el: Element | null | undefined) => text(el) || (el?.getAttribute('aria-label') ?? '');
  const all = <E extends Element = Element>(root: ParentNode | null | undefined, selector: string): E[] => Array.from(root?.querySelectorAll<E>(selector) ?? []);
  const panel = () => document.querySelector<HTMLElement>('[data-region="panel"]');
  const bodyOf = (toolId: string) => panel()?.querySelector<HTMLElement>(`[data-surface="${toolId}"] [role="tabpanel"]`) ?? null;
  type Hist = { t: number; v: string }[];
  const rec = {
    rows: {} as Record<string, { firstSeen: number; sections: { t: number; v: string }[]; elapsed: Hist; lines: Hist }>,
    cards: {} as Record<string, Hist>,
    stopping: {} as Record<string, number>,
    relay: [] as Hist,
  };
  const push = (h: Hist, v: string, cap: number) => {
    if (h.at(-1)?.v !== v && h.length < cap) h.push({ t: Date.now(), v });
  };
  const scan = () => {
    const root = panel();
    if (!root) return;
    for (const row of all<HTMLElement>(root, '[data-agent-row]')) {
      const id = row.dataset.agentRow!;
      const r = (rec.rows[id] ??= { firstSeen: Date.now(), sections: [], elapsed: [], lines: [] });
      push(r.sections, row.closest('section')?.getAttribute('data-section') ?? '', 10);
      push(r.elapsed, text(row.querySelector('[data-part="elapsed"]')), 30);
      push(r.lines, text(row.querySelector('[data-part="line"]')), 30);
    }
    // E7: a card shows one summary line (`Echo · 0/2 agents`, `Queued`, `Done`); the widget one row per phase.
    for (const card of all<HTMLElement>(root, '[data-workflow]')) {
      const summary = text(card.querySelector('[data-part="summary"]'));
      const phase = /^(.+) · (\d+\/\d+) agents$/.exec(summary);
      push((rec.cards[card.dataset.workflow!] ??= []), phase ? `${phase[1]} ${phase[2]}` : summary, 60);
    }
    for (const run of all<HTMLElement>(root, '[data-view="run"][data-run]')) {
      const phases = all(run, '[role="option"]:not([data-phase-option="all"])').map((o) => `${text(o.querySelector('[data-part="title"]'))} ${text(o.querySelector('[data-part="count"]'))}`);
      push((rec.cards[run.dataset.run!] ??= []), phases.join(' | '), 60);
    }
    for (const el of all<HTMLElement>(root, '[data-workflow], [data-view="run"][data-run]')) {
      if (all(el, 'button').some((b) => text(b) === 'stopping…')) rec.stopping[el.dataset.workflow ?? el.dataset.run!] ??= Date.now();
    }
    const line = root.querySelector('[data-part="relay-line"]');
    push(rec.relay, line ? text(line) : '', 600);
  };
  new MutationObserver(scan).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });

  const subagents = () => {
    const body = bodyOf('subagents');
    const lists = body?.querySelector('[data-view="lists"]');
    const rows = (section: string) =>
      all<HTMLElement>(body, `section[data-section="${section}"] [data-agent-row]`).map((row) => ({
        agentId: row.dataset.agentRow!,
        depth: Number(row.dataset.depth),
        title: text(row.querySelector('[data-part="title"]')),
        elapsed: text(row.querySelector('[data-part="elapsed"]')),
        line: text(row.querySelector('[data-part="line"]')),
      }));
    const agent = body?.querySelector<HTMLElement>('[data-view="agent"]');
    const box = agent?.querySelector('textarea');
    return {
      headings: all(lists, 'section[data-section] > h3').map(text),
      notes: all(lists, ':scope > p').map(text),
      agents: rows('running'), // the UX wave's U8b: the Running section's rows (Done and Earlier are folded at first)
      done: rows('done'),
      disk: rows('disk'),
      drillIn: agent
        ? {
            header: text(agent.querySelector('h2')),
            meta: text(agent.querySelector('[data-part="agent-meta"]')),
            label: text(agent.querySelector('[data-key-sink="composer"] label')),
            disabled: box?.disabled ? box.placeholder : null,
            line: agent.querySelector('[data-part="relay-line"]') ? text(agent.querySelector('[data-part="relay-line"]')) : null,
          }
        : null,
    };
  };
  const background = () => {
    const body = bodyOf('background');
    return {
      headings: all(body, 'section[data-section] h3 > button').map(text), // the UX wave's U8b: `Running N`, `Done N · …`
      notes: all(body, 'p').map(text).filter(Boolean),
      workflows: all<HTMLElement>(body, '[data-workflow]').map((card) => ({
        taskId: card.dataset.workflow!,
        title: text(card.querySelector('h4')),
        line: text(card.querySelector('[data-part="line"]')),
        status: badge(card.querySelector('[data-part="status"]')),
        summary: text(card.querySelector('[data-part="summary"]')), // E7: the compact card's one line
        buttons: all(card, 'button').map(text),
      })),
    };
  };
  // E7: the run widget Background tasks shows for one run (its phases and the selected phase's agent table).
  const widget = () => {
    const run = bodyOf('background')?.querySelector<HTMLElement>('[data-view="run"][data-run]');
    if (!run) return null;
    const cell = (tr: Element, part: string) => text(tr.querySelector(`[data-part="${part}"]`));
    return {
      taskId: run.dataset.run!,
      title: text(run.querySelector('h2')),
      line: text(run.querySelector('[data-part="line"]')),
      status: badge(run.querySelector('[data-part="status"]')),
      phases: all(run, '[role="option"]').map((o) => `${text(o.querySelector('[data-part="title"]'))} ${text(o.querySelector('[data-part="count"]'))}`.trim()),
      agents: all(run, 'tbody tr').map((tr) => ({ label: cell(tr, 'agent-label'), model: cell(tr, 'model'), state: cell(tr, 'state'), time: cell(tr, 'time'), tokens: cell(tr, 'tokens') })),
      buttons: all(run.querySelector('header'), 'button').map(text),
    };
  };
  w.__c8b = { rec, subagents, background, widget };
}

type Probe = {
  rec: { rows: Record<string, { firstSeen: number; sections: { t: number; v: string }[]; elapsed: { t: number; v: string }[]; lines: { t: number; v: string }[] }>; cards: Record<string, { t: number; v: string }[]>; stopping: Record<string, number>; relay: { t: number; v: string }[] };
  subagents(): {
    headings: string[]; notes: string[];
    agents: { agentId: string; depth: number; title: string; elapsed: string; line: string }[];
    done: { agentId: string; depth: number; title: string; elapsed: string; line: string }[];
    disk: { agentId: string; depth: number; title: string; elapsed: string; line: string }[];
    drillIn: { header: string; meta: string; label: string; disabled: string | null; line: string | null } | null;
  };
  background(): {
    headings: string[]; notes: string[];
    workflows: { taskId: string; title: string; line: string; status: string; summary: string; buttons: string[] }[];
  };
  widget(): {
    taskId: string; title: string; line: string; status: string; phases: string[];
    agents: { label: string; model: string; state: string; time: string; tokens: string }[];
    buttons: string[];
  } | null;
};
const probe = <T,>(page: Page, read: (p: Probe) => T): Promise<T> => page.evaluate(`(${read.toString()})(window.__c8b)`) as Promise<T>;

// ---- the session driver ----------------------------------------------------------------------------------------------------

// One engine launch of the session, seen from the app: its event log (`session.events` read incrementally), its status,
// sends, and the waits the steps need. Permission requests nobody asked for are allowed once and recorded (auto mode's
// classifier may escalate a scratch-directory write).
class Session {
  events: Ev[] = [];
  private lastSeq: number | null = null;
  readonly stray: { toolName: string; agentId: string | null; input: unknown }[] = [];
  private answered = new Set<string>();

  constructor(
    readonly page: Page,
    readonly invoke: Invoke,
    readonly appId: string,
    readonly title: string,
  ) {}

  async status(): Promise<Status> {
    return ((await this.invoke('session.status', { appSessionId: this.appId })) as { value: Status }).value;
  }

  async pull(): Promise<Ev[]> {
    const r = (await this.invoke('session.events', { appSessionId: this.appId, afterSeq: this.lastSeq, limit: null })) as { ok: boolean; value?: { events: Ev[]; lastSeq: number | null } };
    if (!r.ok || !r.value) return this.events;
    const fresh = r.value.events.filter((e) => e.seq === null || this.lastSeq === null || e.seq > this.lastSeq);
    this.events.push(...fresh);
    if (r.value.lastSeq !== null) this.lastSeq = r.value.lastSeq;
    await this.answerStray();
    return this.events;
  }

  private async answerStray(): Promise<void> {
    const resolved = new Set(this.events.filter((e) => e.kind === 'permission.resolved').map((e) => e.requestId as string));
    for (const e of this.events) {
      if (e.kind !== 'permission.requested' || resolved.has(e.requestId as string) || this.answered.has(e.requestId as string)) continue;
      this.answered.add(e.requestId as string);
      this.stray.push({ toolName: e.toolName as string, agentId: e.agentId, input: e.input });
      await this.invoke('session.answer', { appSessionId: this.appId, requestId: e.requestId, answer: { kind: 'permission', decision: 'allow', scope: 'once' } });
    }
  }

  get seq(): number {
    return this.lastSeq ?? 0;
  }

  async until<T>(what: string, find: (events: Ev[]) => T | undefined | null | false, timeout = 180_000): Promise<T> {
    const deadline = Date.now() + timeout;
    for (;;) {
      const found = find(await this.pull());
      if (found !== undefined && found !== null && found !== false) return found;
      if (Date.now() > deadline) throw new Error(`timed out after ${timeout / 1000} s waiting for ${what}`);
      await sleep(400);
    }
  }

  async send(prompt: string): Promise<number> {
    await this.pull();
    const from = this.seq;
    const r = (await this.invoke('session.send', { appSessionId: this.appId, content: prompt })) as { ok: boolean; error?: { message: string } };
    if (!r.ok) throw new Error(`session.send refused: ${r.error?.message}`);
    return from;
  }

  // The parent idle: no open turn for `quiet` ms running.
  async idle(timeout = 300_000, quiet = 4_000): Promise<void> {
    const deadline = Date.now() + timeout;
    let since: number | null = null;
    for (;;) {
      await this.pull();
      const s = await this.status();
      if (s.turn === null && s.pendingRequests === 0) {
        since ??= Date.now();
        if (Date.now() - since >= quiet) return;
      } else since = null;
      if (Date.now() > deadline) throw new Error('timed out waiting for the parent to go idle');
      await sleep(500);
    }
  }

  after(seq: number): Ev[] {
    return this.events.filter((e) => e.seq !== null && e.seq > seq);
  }

  taskLog(fromSeq: number, taskId?: string): string[] {
    return this.after(fromSeq)
      .filter((e) => TASK_KINDS.has(e.kind) && e.kind !== 'subagent.progress' && e.kind !== 'workflow.progress')
      .filter((e) => taskId === undefined || e.kind === 'tasks.snapshot' || e.taskId === taskId)
      .map((e) => {
        if (e.kind === 'tasks.snapshot') return `${e.seq} tasks.snapshot [${(e.tasks as { taskId: string }[]).map((t) => t.taskId).join(', ')}]`;
        if (e.kind === 'task.updated') return `${e.seq} task.updated ${e.taskId} ${JSON.stringify(e.patch)}`;
        const status = (e.status as string | undefined) ?? '';
        return `${e.seq} ${e.kind} ${(e.taskId as string | undefined) ?? ''} ${status}`.trim();
      });
  }
}

// A stop's task log (`Session.taskLog` lines): `task.updated` with `killed`, then `task.notification` `stopped`, and a
// snapshot that omits the task. R6 recorded the snapshot first on 2.1.283; on 2.1.293 the engine's
// `background_tasks_changed` follows the notification (E11 S2(a), the workflow stop's journal seq 708-710), so where the
// snapshot falls is recorded, not asserted.
function expectStopOrder(order: string[], taskId: string): void {
  const kinds = order.map((l) => l.split(' ')[1]);
  const snapshot = kinds.indexOf('tasks.snapshot');
  const updated = kinds.indexOf('task.updated');
  const notification = kinds.indexOf('task.notification');
  expect(snapshot, `a tasks.snapshot in ${JSON.stringify(order)}`).toBeGreaterThanOrEqual(0);
  expect(order[snapshot], 'the snapshot omits the stopped task').not.toContain(taskId);
  expect(updated, `a task.updated in ${JSON.stringify(order)}`).toBeGreaterThanOrEqual(0);
  expect(order[updated]).toContain('"status":"killed"');
  expect(updated).toBeLessThan(notification);
  expect(order[notification]).toMatch(/ stopped$/);
}

// An Agents section unfolded, once listed, unless it is open already: Done (E7) and Earlier (U8b; the word cut, T158: was
// On disk) are folded at first.
async function unfold(page: Page, section: 'done' | 'disk'): Promise<void> {
  const toggle = page.locator(`[data-region="panel"] [data-surface="subagents"] section[data-section="${section}"] h3 > button`);
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
}

// The owner's home after the run, read only (C8c's check): nothing in ~/.claude/history.jsonl or ~/.claude.json names the
// run's session or scratch, and ~/.claude/projects has no folder for it.
function ownerHomeNames(sessionId: string, scratch: string): string[] {
  const home = join(homedir(), '.claude');
  const read = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8') : '');
  const hits: string[] = [];
  for (const path of [join(home, 'history.jsonl'), join(homedir(), '.claude.json')]) {
    const t = read(path);
    if (t.includes(sessionId) || t.includes(basename(scratch))) hits.push(path);
  }
  const projects = join(home, 'projects');
  if (existsSync(projects)) hits.push(...readdirSync(projects).filter((name) => name.includes(basename(scratch))).map((n) => join(projects, n)));
  return hits;
}

function findFile(dir: string, name: string): string | null {
  if (!existsSync(dir)) return null;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      const found = findFile(path, name);
      if (found) return found;
    } else if (entry.name === name) return path;
  }
  return null;
}

// What one launch cost: the engine's cumulative `total_cost_usd` on its main-lane results, or the launch's whole
// `--max-budget-usd` when its journal is gone, a prompt went unreceipted or a result carried no figure (p1-live.ts's
// chargeOf), since an absent receipt must never read as no spend.
function launchCost(path: string, budgetUsd: number): number {
  if (!existsSync(path)) return budgetUsd;
  const rows = readFileSync(path, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as JournalRow);
  return chargeOf(rows, budgetUsd).usd;
}

test('live: the agent tools over a real session (acceptance item 4, steps i, v, vi and x)', async () => {
  const within = latencyBudgets(); // the load the run starts under (e2e/support/latency.ts)
  const observed: Record<string, unknown> = { run: RUN, tmp: TMP };
  const failures: string[] = [];
  const scratch = realpathSync(mkdtempSync('/tmp/maws-c8b-live-'));
  const config = join(scratch, 'claude-config');
  execFileSync('/bin/mv', [scratchConfigHome(), config]);
  const clone = join(scratch, 'maws');
  git(scratch, 'clone', '--quiet', REPO_ROOT, clone);
  writeFileSync(join(clone, 'README.md'), '# MAWS (scratch clone)\n\nThe relay agent reads this file between its sleeps.\n');
  const note = (key: string, value: unknown) => {
    observed[key] = value;
    writeFileSync(join(scratch, 'observations.json'), JSON.stringify(observed, null, 2));
    console.log(`[c8b-live] ${key} ${JSON.stringify(value)}`);
  };
  const journals: { path: string; budgetUsd: number }[] = []; // the session's journal and the budget it launched with
  const kept = join(scratch, 'journals');
  mkdirSync(kept, { recursive: true });
  // C3 journals under the app's profile, which the launch's cleanup removes: copied before each cleanup.
  const keepJournals = () => {
    for (const { path } of journals) if (existsSync(path)) cpSync(path, join(kept, basename(path)));
  };
  let maws: MawsLaunch | null = null;

  const engineEnv: Record<string, string> = { TERM: 'xterm-256color', LANG: process.env.LANG ?? 'en_US.UTF-8' };
  for (const key of ['PATH', 'HOME', 'USER', 'SHELL', 'TMPDIR']) if (process.env[key]) engineEnv[key] = process.env[key]!;
  Object.assign(engineEnv, { CLAUDE_CONFIG_DIR: config, ANTHROPIC_BASE_URL: RELAY_URL, ANTHROPIC_AUTH_TOKEN: GATEWAY_AUTH_TOKEN });
  let created: { session_id: string; total_cost_usd: number };
  try {
    created = JSON.parse(
      execFileSync(ENGINE_BIN, ['-p', 'Reply with exactly: C8B LIVE READY', '--model', 'haiku', '--max-budget-usd', String(left(0, 0.5)), '--output-format', 'json'], {
        cwd: clone,
        env: engineEnv,
        encoding: 'utf8',
        timeout: 180_000,
        stdio: ['ignore', 'pipe', 'pipe'],
      }),
    ) as { session_id: string; total_cost_usd: number };
  } catch (error) {
    rmSync(scratch, { recursive: true, force: true }); // nothing was measured: the clone and the home go
    throw error;
  }
  note('created', { sessionId: created.session_id, costUsd: created.total_cost_usd });

  // Runs one lettered step; a failure is recorded and the run goes on to the next step, so one live run reports them all.
  const step = async (id: string, name: string, body: () => Promise<void>) => {
    if (!STEPS.has(id)) return;
    try {
      await test.step(`(${id}) ${name}`, body);
    } catch (error) {
      const message = error instanceof Error ? error.message.split('\n').slice(0, 6).join(' / ') : String(error);
      failures.push(`(${id}) ${message}`);
      note(`failed:${id}`, message);
    }
  };

  const open = async () => {
    const launch = await launchMaws({ defaultRoute: 'gateway', env: { MAWS_E2E_ENGINE_BIN: ENGINE_BIN, CLAUDE_CONFIG_DIR: config, MAWS_HARNESS: '0' } });
    await launch.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].hide());
    const page = launch.page;
    const invoke: Invoke = (name, input) => page.evaluate(([n, i]) => window.maws.invoke(n as never, i as never), [name, input] as const);
    let record: { appId: string; title: { text: string }; directory: string } | undefined;
    await expect
      .poll(
        async () => {
          const listed = (await invoke('session.list', {})) as { value?: { sessions: { appId: string; engineSessionId: string | null; title: { text: string }; directory: string }[] } };
          record = listed.value?.sessions.find((s) => s.engineSessionId === created.session_id);
          return record !== undefined;
        },
        { timeout: 30_000, message: 'C4’s index lists the session' },
      )
      .toBe(true);
    await page.evaluate(installProbes);
    // By the record's id: the title follows the session's latest prompt (the record's summary), so it changes as the run
    // goes. W11: the row is in its project, expanded first.
    await (await sidebarRow(page, { appSessionId: record!.appId })).click();
    return { launch, page, invoke, record: record! };
  };
  const launchSession = async (invoke: Invoke, record: { appId: string; directory: string }, maxBudgetUsd: number) => {
    const spec = {
      appSessionId: record.appId, cwd: record.directory, additionalDirectories: [], model: 'haiku', effort: null, permissionMode: 'auto',
      gateway: 'gateway', subagentModel: 'haiku', resume: { sessionId: created.session_id, fork: false }, sessionId: null, trust: null, mcpConfig: null,
      extraSettings: { enableWorkflows: true, skipWorkflowUsageWarning: true }, maxBudgetUsd, replay: null, inheritGrantsFrom: null,
    };
    const launched = (await invoke('session.launch', { spec })) as { ok: boolean };
    expect(launched, JSON.stringify(launched)).toMatchObject({ ok: true });
    await expect.poll(async () => (((await invoke('session.status', { appSessionId: record.appId })) as { value?: Status }).value?.process), { timeout: 90_000 }).toBe('ready');
  };

  try {
    // ---- launch 1: the live steps ---------------------------------------------------------------------------------------
    const first = await open();
    maws = first.launch;
    const { page, invoke, record } = first;
    const budget1 = left(created.total_cost_usd);
    await launchSession(invoke, record, budget1);
    const s = new Session(page, invoke, record.appId, record.title.text);
    const status0 = await s.status();
    journals.push({ path: status0.journalPath, budgetUsd: budget1 });
    note('session', { appId: record.appId, title: record.title.text, directory: record.directory, mode: status0.permissionMode });
    const panel = page.locator('[data-region="panel"]');
    const ids = { first: [] as string[], relayBusy: '', relayIdle: '' };

    await step('i', 'two background agents under Agents, then Done', async () => {
      await openSurface(page, 'Agents');
      const from = await s.send('Dispatch two general-purpose agents in the background, model haiku: one lists the files under docs/, the other under mockups/; report both.');
      const started = await s.until('two subagent.started', (ev) => {
        const found = ev.filter((e) => e.seq !== null && e.seq > from && e.kind === 'subagent.started');
        return found.length >= 2 ? found.slice(0, 2) : undefined;
      });
      ids.first = started.map((e) => e.taskId as string);
      await expect.poll(() => probe(page, (p) => p.subagents().headings), { timeout: 15_000 }).toContain('Running 2');
      const shownActive = await probe(page, (p) => p.subagents().agents);
      const t1 = await probe(page, (p) => p.subagents().agents.map((r) => r.elapsed));
      await sleep(2_200);
      const t2 = await probe(page, (p) => p.subagents().agents.map((r) => r.elapsed));
      const rec = await probe(page, (p) => p.rec.rows);
      const latency = started.map((e) => ({ agentId: e.taskId, description: e.description, isBackground: e.isBackground, startedAt: e.at, rowShownAfterMs: rec[e.taskId as string] ? rec[e.taskId as string].firstSeen - Date.parse(e.at) : null }));
      note('i.active', { rows: shownActive, elapsedThen: t1, elapsedLater: t2, latency });
      expect(t1).not.toEqual(t2);
      // An acceptance latency, so through the load-aware budget: a live group shares the home Mac with ci-kit's guest.
      for (const l of latency) {
        expect(l.rowShownAfterMs, `row of ${l.agentId} shown`).not.toBeNull();
        within(`row of ${l.agentId} shown`, l.rowShownAfterMs!, 1_000, `row of ${l.agentId} shown within a second of its start`);
      }
      await s.until('both agents finished', (ev) => ids.first.every((id) => ev.some((e) => e.kind === 'subagent.finished' && e.taskId === id)), 240_000);
      await expect.poll(() => probe(page, (p) => p.subagents().headings), { timeout: 15_000 }).toContain('Done 2');
      await unfold(page, 'done');
      const done = await probe(page, (p) => p.subagents().done);
      note('i.done', { rows: done, finished: s.after(from).filter((e) => e.kind === 'subagent.finished').map((e) => ({ taskId: e.taskId, status: e.status, summary: e.summary })) });
      // the word cut (T162): a finished agent's line is its age, with no `finished` word
      for (const row of done.filter((r) => ids.first.includes(r.agentId))) expect(row.line).toMatch(/^(?!finished|failed|stopped)\S/);
      await s.idle();
      note('i.log', s.taskLog(from));
    });

    // E7: the card is compact; its phases and agent table live in the run's widget, opened from the card's title. The
    // recorder reads the card's summary line until the widget opens and the widget's phase rows after, in one form.
    const openRun = async (taskId: string) => {
      const back = panel.getByRole('button', { name: '‹ Background' });
      if (await back.isVisible()) await back.click();
      await panel.locator(`[data-workflow="${taskId}"] h4 button`).click();
      await expect(panel.locator(`[data-view="run"][data-run="${taskId}"]`)).toBeVisible();
    };
    await step('v', 'a workflow shows its phases and agent table in its widget; Stop ends a re-run', async () => {
      await openSurface(page, 'Background');
      const from = await s.send(`Call the Workflow tool once with this exact script as the script parameter, then reply STARTED:\n\n${WORKFLOW_SCRIPT}`);
      const started = await s.until('the workflow’s task.started', (ev) => ev.find((e) => e.seq !== null && e.seq > from && e.kind === 'task.started' && e.taskType === 'local_workflow'));
      const taskId = started.taskId as string;
      await openRun(taskId);
      await s.until('the workflow’s notification', (ev) => ev.find((e) => e.kind === 'task.notification' && e.taskId === taskId), 300_000);
      await sleep(1_500);
      const widget = await probe(page, (p) => p.widget());
      const history = (await probe(page, (p) => p.rec.cards))[taskId] ?? [];
      note('v.run', { taskId, description: started.description, workflowName: started.workflowName, widget, phaseHistory: history.map((h) => h.v), frames: s.events.filter((e) => e.kind === 'workflow.progress' && e.taskId === taskId).length });
      // what carries phase progress: neither the card's line before the first frame (the word cut, T212: a quiet spinner
      // with no text) nor the widget's empty phase list
      const phases = history.map((h) => h.v).filter((v) => v !== '');
      expect(phases[0], 'the first phase row: Echo 0/2, or Queued before any agent started').toMatch(/^(Echo 0\/2|Echo Queued|Queued)$/);
      expect(phases.at(-1)).toBe('Echo 2/2');
      // `Echo 1/2` is recorded, not asserted: two agents finishing inside one progress frame would skip it.
      expect(widget?.taskId).toBe(taskId);
      expect(widget?.agents, 'the run’s two agents').toHaveLength(2); // E7 (M7): an empty table passed the tokens check
      expect(widget?.agents.map((row) => row.tokens), 'the agent table’s tokens').toEqual(widget?.agents.map(() => expect.stringMatching(/^\d+(\.\d)?[kM]?$/)));
      await s.idle();
      const again = await s.send(`Call the Workflow tool once with this exact script as the script parameter, then reply STARTED:\n\n${SLOW_WORKFLOW_SCRIPT}`);
      const slow = await s.until('the slow workflow’s task.started', (ev) => ev.find((e) => e.seq !== null && e.seq > again && e.kind === 'task.started' && e.taskType === 'local_workflow'));
      const slowId = slow.taskId as string;
      await s.until('the slow workflow’s first progress', (ev) => ev.find((e) => e.kind === 'workflow.progress' && e.taskId === slowId), 120_000);
      await openRun(slowId);
      const runLoc = panel.locator(`[data-view="run"][data-run="${slowId}"]`);
      await expect(runLoc.getByRole('button', { name: 'Stop', exact: true })).toBeEnabled({ timeout: 15_000 }); // the word cut (T215)
      const stopFrom = s.seq;
      await runLoc.getByRole('button', { name: 'Stop', exact: true }).click();
      await s.until('the slow workflow’s notification', (ev) => ev.find((e) => e.kind === 'task.notification' && e.taskId === slowId), 30_000);
      await sleep(1_500);
      const stopped = await probe(page, (p) => p.widget());
      const order = s.taskLog(stopFrom, slowId);
      const stoppingSeen = (await probe(page, (p) => p.rec.stopping))[slowId];
      note('v.stop', { taskId: slowId, widget: stopped, stoppingSeen: stoppingSeen ?? null, order });
      expect(stoppingSeen, 'the widget showed stopping…').toBeDefined();
      expect(stopped?.taskId).toBe(slowId);
      expect(stopped?.status).toBe('stopped');
      expectStopOrder(order, slowId);
      await panel.getByRole('button', { name: '‹ Background' }).click(); // the list again
      await s.idle();
    });

    await step('vi', 'a message to a running agent: busy parent, then idle parent (direct where the mod is loaded, else the relay)', async () => {
      rmSync(TMP.stop, { force: true });
      await openSurface(page, 'Agents');
      const direct = (await s.status()).tell === true;
      // The delivery's evidence: the child appends the message to its inbox.
      const inboxAfter = async (text: string) => {
        const deadline = Date.now() + 120_000;
        while (Date.now() < deadline) {
          if (existsSync(TMP.inbox) && readFileSync(TMP.inbox, 'utf8').includes(text)) return Date.now();
          await sleep(1_000);
        }
        return null;
      };
      // The direct tell: the box names no parent, its line reads Sent, and the parent sends nothing.
      const tell = async (agentId: string, text: string, turnOpen: boolean) => {
        const back = panel.getByRole('button', { name: '‹ Agents' });
        if (await back.isVisible()) await back.click();
        await panel.locator(`[data-agent-row="${agentId}"]`).click();
        const box = panel.locator('[data-view="agent"] textarea');
        await expect(box).toBeEnabled({ timeout: 10_000 });
        const before = await probe(page, (p) => p.subagents().drillIn);
        expect(before?.label ?? '').not.toMatch(/^Relay via /);
        await box.fill(text);
        const sentFrom = s.seq;
        const sentAt = Date.now();
        await panel.locator('[data-view="agent"]').getByRole('button', { name: 'Send', exact: true }).click();
        await expect.poll(() => probe(page, (p) => p.subagents().drillIn?.line ?? ''), { timeout: 15_000 }).toBe('Sent');
        const inboxAt = await inboxAfter(text);
        expect(inboxAt, 'the agent read the message').not.toBeNull();
        await s.pull();
        const parentSends = s.events.filter((e) => e.seq !== null && e.seq > sentFrom && e.kind === 'tool.use' && e.agentId === null && e.toolName === 'SendMessage');
        expect(parentSends, 'no relay through the parent').toEqual([]);
        return { agentId, before, turnOpen, direct: true, sentAt: new Date(sentAt).toISOString(), inboxAfterSendMs: inboxAt === null ? null : inboxAt - sentAt };
      };
      const relay = async (agentId: string, text: string, turnOpen: boolean) => {
        const back = panel.getByRole('button', { name: '‹ Agents' });
        if (await back.isVisible()) await back.click();
        await panel.locator(`[data-agent-row="${agentId}"]`).click();
        const box = panel.locator('[data-view="agent"] textarea');
        await expect(box).toBeEnabled({ timeout: 10_000 });
        const before = await probe(page, (p) => p.subagents().drillIn);
        await box.fill(text);
        const sentFrom = s.seq;
        const sentAt = Date.now();
        await panel.locator('[data-view="agent"]').getByRole('button', { name: 'Send', exact: true }).click();
        await expect.poll(() => probe(page, (p) => p.subagents().drillIn?.line ?? ''), { timeout: 10_000 }).toMatch(/^Asked .+ to relay · /);
        const asked = await probe(page, (p) => p.subagents().drillIn?.line ?? '');
        // the word cut (T199): what happened and how long it has waited, whether or not the parent's turn is open (the
        // turn's state is recorded in the note, no longer read from the line)
        expect(asked, turnOpen ? 'the parent’s turn open' : 'the parent idle').toMatch(/^Asked .+ to relay · \d+[smh][^·]*$/);
        const sendMessage = await s.until('the parent’s SendMessage to the agent', (ev) => ev.find((e) => e.seq !== null && e.seq > sentFrom && e.kind === 'tool.use' && e.agentId === null && e.toolName === 'SendMessage' && (e.input as { to?: string }).to === agentId), 240_000);
        await expect.poll(() => probe(page, (p) => p.subagents().drillIn?.line ?? ''), { timeout: 10_000 }).toMatch(/^Sent · .+ reads it at its next step$/); // the word cut (T200)
        const forwarded = await probe(page, (p) => p.subagents().drillIn?.line ?? '');
        const reply = s.events.find((e) => e.kind === 'tool.result' && e.toolUseId === sendMessage.toolUseId);
        // The delivery's evidence (O3): the child appends the message to its inbox, and its disk transcript holds the
        // queued_command attachment; neither is a row the panel shows.
        const inboxAt = await (async () => {
          const deadline = Date.now() + 120_000;
          while (Date.now() < deadline) {
            if (existsSync(TMP.inbox) && readFileSync(TMP.inbox, 'utf8').includes(text)) return Date.now();
            await sleep(1_000);
          }
          return null;
        })();
        const transcript = findFile(join(config, 'projects'), `agent-${agentId}.jsonl`);
        const attachment = transcript
          ? readFileSync(transcript, 'utf8')
              .split('\n')
              .filter((l) => l.includes(text))
              .map((l) => JSON.parse(l) as { type?: string; attachment?: { type?: string; origin?: unknown }; isMeta?: boolean })
              .map((r) => ({ type: r.type, attachment: r.attachment?.type ?? null, origin: r.attachment?.origin ?? null, isMeta: r.isMeta ?? null }))
          : null;
        const resting = await probe(page, (p) => p.subagents().drillIn?.line ?? '');
        const lines = (await probe(page, (p) => p.rec.relay)).filter((h) => h.t >= sentAt - 1_000).map((h) => ({ ms: h.t - sentAt, v: h.v.replace(/ · \d+[smh][^·]*(?= · |$)/, ' · <elapsed>') }));
        const distinct = lines.filter((l, i) => i === 0 || l.v !== lines[i - 1].v);
        return {
          agentId, before, asked, turnOpen, forwarded, resting, sentAt: new Date(sentAt).toISOString(),
          sendMessage: { input: sendMessage.input, at: sendMessage.at, seq: sendMessage.seq, afterSendMs: Date.parse(sendMessage.at) - sentAt },
          reply: reply?.content ?? null, inboxAfterSendMs: inboxAt === null ? null : inboxAt - sentAt, transcript, attachment, lineHistory: distinct,
        };
      };

      // Busy: the parent's turn is open (its own 60-second foreground job) while the agent runs.
      // The item's wording ("…; then run "sleep 60" with Bash yourself and reply DONE.") left the parent's own sleep
      // to the model, which folded it into the agent's task on the first run; the two duties are spelled out here.
      const busyFrom = await s.send(`Do two things in this turn. First, dispatch one general-purpose agent in the background, model haiku: repeat rounds of Read README.md then "sleep 2" with Bash until ${TMP.stop} exists, appending any message you receive to ${TMP.inbox}. Second, once it is dispatched, run \`node -e "setTimeout(() => {}, 60000)"\` with Bash yourself, a 60-second job, in the foreground (not in the background), and then reply DONE.`);
      const busyAgent = await s.until('the relay agent’s start', (ev) => ev.find((e) => e.seq !== null && e.seq > busyFrom && e.kind === 'subagent.started' && e.isBackground === true));
      ids.relayBusy = busyAgent.taskId as string;
      const sleepUse = await s.until('the parent’s 60-second job', (ev) => ev.find((e) => e.seq !== null && e.seq > busyFrom && e.kind === 'tool.use' && e.agentId === null && e.toolName === 'Bash' && JSON.stringify(e.input).includes('60000')), 120_000);
      const busyStatus = await s.status();
      const busy = direct ? await tell(ids.relayBusy, `RELAY-${RUN}-BUSY`, true) : await relay(ids.relayBusy, `RELAY-${RUN}-BUSY`, true);
      if (!direct && 'resting' in busy) expect(busy.resting, 'O3: the line rests at forwarded after delivery').toBe(busy.forwarded);
      const sleepReturned = s.events.find((e) => e.kind === 'tool.result' && e.toolUseId === sleepUse.toolUseId);
      note('vi.busy', { ...busy, parentTurnAtSend: busyStatus.turn, parentSleep: { startedAt: sleepUse.at, returnedAt: sleepReturned?.at ?? null } });
      await s.idle(300_000);

      // Idle: a second such agent, the parent's turn ended after the dispatch.
      const idleFrom = await s.send(`Dispatch one general-purpose agent in the background, model haiku: repeat rounds of Read README.md then "sleep 2" with Bash until ${TMP.stop} exists, appending any message you receive to ${TMP.inbox}. Then reply DISPATCHED.`);
      const idleAgent = await s.until('the second relay agent’s start', (ev) => ev.find((e) => e.seq !== null && e.seq > idleFrom && e.kind === 'subagent.started' && e.isBackground === true));
      ids.relayIdle = idleAgent.taskId as string;
      await s.idle(180_000, 3_000);
      const idle = direct ? await tell(ids.relayIdle, `RELAY-${RUN}-IDLE`, false) : await relay(ids.relayIdle, `RELAY-${RUN}-IDLE`, false);
      if (!direct && 'resting' in idle) expect(idle.resting, 'O3: the line rests at forwarded after delivery').toBe(idle.forwarded);
      note('vi.idle', idle);
      if (direct) {
        // Plan mode refuses the host's own call, so the box falls back to the relay through the parent there.
        await s.invoke('session.setPermissionMode', { appSessionId: s.appId, mode: 'plan' });
        const back = panel.getByRole('button', { name: '‹ Agents' });
        if (await back.isVisible()) await back.click();
        await panel.locator(`[data-agent-row="${ids.relayIdle}"]`).click();
        await expect.poll(() => probe(page, (p) => p.subagents().drillIn?.label ?? ''), { timeout: 10_000 }).toMatch(/^Relay via /);
        note('vi.plan', await probe(page, (p) => p.subagents().drillIn));
        await s.invoke('session.setPermissionMode', { appSessionId: s.appId, mode: 'default' });
      }
      writeFileSync(TMP.stop, '');
      await s.until('both relay agents finished', (ev) => [ids.relayBusy, ids.relayIdle].every((id) => ev.some((e) => e.kind === 'subagent.finished' && e.taskId === id)), 240_000);
      note('vi.inbox', existsSync(TMP.inbox) ? readFileSync(TMP.inbox, 'utf8') : null);
      await s.idle();
    });

    const status1 = await s.status();
    note('launch1', { cost: launchCost(status1.journalPath, budget1), stray: s.stray });
    await invoke('session.stop', { appSessionId: record.appId, reason: 'stop' });
    keepJournals();
    await maws.cleanup();
    maws = null;

    // ---- launch 2: the session from disk ------------------------------------------------------------------------------
    // the word cut: On disk is Earlier (T158)
    await step('x', 'a disk-only session: Earlier, runs from disk, the shells sentence', async () => {
      const second = await open();
      maws = second.launch;
      const p2 = second.page;
      await openSurface(p2, 'Agents');
      await expect.poll(() => probe(p2, (p) => p.subagents().headings.find((h) => h.startsWith('Earlier')) ?? null), { timeout: 20_000 }).not.toBeNull();
      await unfold(p2, 'disk'); // the UX wave's U8b: Earlier is folded at first
      const lists = await probe(p2, (p) => p.subagents());
      if (lists.disk[0]) {
        await p2.locator(`[data-region="panel"] [data-agent-row="${lists.disk[0].agentId}"]`).click();
        await expect.poll(() => probe(p2, (p) => p.subagents().drillIn?.disabled ?? null), { timeout: 10_000 }).not.toBeNull();
      }
      const drill = await probe(p2, (p) => p.subagents().drillIn);
      await openSurface(p2, 'Background');
      // The runs step (v) leaves this session's two workflow runs on disk: under Done (U8b), with nothing running.
      if (STEPS.has('v')) await expect.poll(() => probe(p2, (p) => p.background().headings.join(' | ')), { timeout: 20_000 }).toMatch(/Done 2 · 2 workflows/);
      const bg = await probe(p2, (p) => p.background());
      note('x', { headings: lists.headings, notes: lists.notes, disk: lists.disk.map((r) => ({ agentId: r.agentId, title: r.title, line: r.line, depth: r.depth })), drillIn: drill, background: bg });
      expect(lists.disk.map((r) => r.line)).toEqual(lists.disk.map(() => '')); // the word cut (T167): no second line
      expect(bg.notes).toContain('Commands and monitors are known only while this session runs');
      if (STEPS.has('v')) expect(bg.notes).toContain('Nothing running');
    });
  } finally {
    keepJournals();
    if (maws) await maws.cleanup().catch((error) => note('cleanupError', String(error)));
    const spend = created.total_cost_usd + journals.reduce((sum, { path, budgetUsd }) => sum + launchCost(join(kept, basename(path)), budgetUsd), 0);
    note('spendUsd', Number(spend.toFixed(4)));
    note('ownerHome', ownerHomeNames(created.session_id, scratch));
    note('failures', failures);
    if (process.env.MAWS_C8B_LIVE_KEEP !== '1') {
      rmSync(clone, { recursive: true, force: true });
      rmSync(config, { recursive: true, force: true });
    }
    for (const path of Object.values(TMP)) rmSync(path, { force: true });
    console.log(`[c8b-live] observations: ${join(scratch, 'observations.json')}`);
    // Read only, and here so a run that failed part-way is checked too.
    expect(ownerHomeNames(created.session_id, scratch)).toEqual([]);
  }
  expect(failures).toEqual([]);
});
