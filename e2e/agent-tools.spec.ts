// C8b's agent tools end to end (C8b execution document, acceptance item 3), run by `pnpm e2e:agents` over the harness
// build: the `#panel` page under the harness scenario (main knows sessions A and B, so `layout.set` takes their panel
// keys), with C8b's block installed: the real Subagents, Background tasks and Log tools, the fake agent-work client whose
// wire half `agents.feed` binds to the loaded fixture's player, and the column's transcript with the real hand-offs.
// Every frame a case reacts to is in a fixture file (a recorded journal, or a derived one with a recorded pass-3 tail)
// and released through `panel.transcript('A').release(n)` with counts the fixture measures, never guessed. Every case
// that loads a fixture does it through `load` (C8a's `loadTranscript`, then `agents.feed`); `releaseTo` is C8a's, the
// seq of the first event held back.
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import type { EngineSessionStatus } from '../src/shared/engine/status';
import type { AgentsHarnessApi } from '../src/renderer/src/harness/agents/api';
import { FAKE_STOP_REFUSAL } from '../src/renderer/src/harness/agents/api';
import type { PanelHarnessApi } from '../src/renderer/src/harness/panel/api';
import { relayText } from '../src/renderer/src/tools/agents/model/relay';
import { AGENTS_CRON_TAIL, AGENTS_RELAY_TAIL, AGENTS_STOP_SHELL_TAIL, AGENTS_STOP_WORKFLOW_TAIL, E7_NESTED_AGENTS, E7_PEER_A, E7_PEER_OWNERS /* P5 O15 M2b */ } from '../test/support/agents-fixtures-tail';
import { nextCronMatch, parseCron } from '../src/shared/engine/cron'; // E7
import { formatIn } from '../src/renderer/src/tools/agents/model/elapsed'; // E7
import { PANEL_CHILD_TAIL } from '../test/support/panel-child-tail';
import { addressed } from './support/address';
import { launchMaws, REPO_ROOT, test, type MawsLaunch } from './support/launch';
import { invoke, value } from './support/c7-replay';
import { sidebarRow } from './support/sidebar';
import { stubLaunchReady, writeStubEngine } from './support/stub-engine';
import { latencyBudgets } from './support/latency';
import { otherThemeColours } from './support/panel-support';
import { cardFold, cardHeading, cardTitles, expectCardsStand, hideSideColumn, hideSurfaces, openSurface, sessionCard, sessionCards, showSessionCards, sideColumn, surface } from './support/shell';
import { FINISHED_TURN_LINE } from './support/turn-line'; // the word cut (T1)

const DIR_A = '/tmp/maws-harness/a'; // session A's directory in the harness scenario
const HARNESS_ENV = { MAWS_HARNESS: '1', MAWS_SESSION_SOURCE: 'stub:test/fixtures/panel/harness-sessions.json' };
const SESSION = 'Harness A'; // A's record title: `<session>` in the tools' copy
const LOG_PAGE_BYTES = 256 * 1024; // the Log's page (C8b's log-model), which the fake answers one byte short
const FIRST = { agentId: 'ad286defbc77bc090', title: 'Read and report one.txt content' }; // pass 1's two background agents
const SECOND = { agentId: 'ae75ba6ce5d866acc', title: 'Read and report two.txt content' };
const PASS1 = { firstStart: 172, secondStart: 217, firstFinish: 335, secondFinish: 365 }; // pass1/subagent's seqs
// A task as C3's status lists it while it runs (`backgroundTasks`).
type BackgroundTask = EngineSessionStatus['backgroundTasks'][number];
const listed = (taskId: string, taskType: string, description: string) => ({ taskId, taskType, description, ambient: false }) as BackgroundTask & { taskId: string };
const WORKFLOW = listed(AGENTS_STOP_WORKFLOW_TAIL.taskId, 'local_workflow', 'Two echo agents in one phase');
const SHELL = listed(AGENTS_STOP_SHELL_TAIL.taskId, 'local_bash', 'Sleep 30s then write BG_DONE to bg.txt');
const OPEN_TURN: EngineSessionStatus['turn'] = { id: 'harness-turn' as never, origin: 'human', startedAt: '2026-09-29T10:00:00.000Z', acceptedAt: '2026-09-29T10:00:00.000Z', userMessageUuids: [] };
// The UX wave's U8b start: a task a subagent started, as the engine's background list names it while it runs (its
// `parent_task_id`, which the U8 probe recorded on every shell and monitor a subagent started); the process's exit, which
// ends what still runs ("ended with the session"); pass3/stop-task's three tasks, each stopped in the recording.
const startedBy = (starter: string, taskId: string, description: string): BackgroundTask => ({ ...listed(taskId, 'local_bash', description), parentTaskId: starter as BackgroundTask['parentTaskId'] });
const exitAt = (at: string): Partial<EngineSessionStatus> => ({ process: 'exited', exit: { code: 0, signal: null, reason: 'unknown', at, release: null }, backgroundTasks: [] });
const SIBLING = listed('e2e-sibling-agent', 'local_agent', 'A sibling the main loop dispatched');
const STOP_TASK = { shell: 'ba3cr5gnx', agent: 'ac2bd8a00d8e492f4', workflow: 'wkmzd07jp' };
// The right sidebar (docs/doperpowers/specs/2026-12-23-right-sidebar-design.md, Bindings 6 and 7): what the Agents or the
// Background card says it holds, drawn at its heading's right and part of the heading's name, so it says it folded too.
async function expectHeading(card: Locator, title: 'Agents' | 'Background', says: string, open: boolean): Promise<void> {
  await expect(cardHeading(card)).toHaveText(says);
  await expect(cardFold(card)).toHaveAccessibleName(`${title} ${says}`);
  await expect(cardFold(card)).toHaveAttribute('aria-expanded', String(open));
}
// Nothing in a card moves while the pointer is in it: a scene that waits for a card to fold takes the pointer out first.
const pointerAway = (page: Page) => page.mouse.move(1, 1);
// The UX wave's U8b end

type HarnessWindow = { __maws_harness?: { page?: string; panel?: PanelHarnessApi; agents?: AgentsHarnessApi } };
type Fn<T> = { [M in keyof T]: T[M] extends (...args: never[]) => unknown ? M : never }[keyof T];

class Harness {
  constructor(readonly maws: MawsLaunch) {}
  get page(): Page {
    return this.maws.page;
  }
  get region(): Locator {
    return this.page.locator('[data-region="panel"]');
  }

  static async open(maws: MawsLaunch): Promise<Harness> {
    const h = new Harness(maws);
    await h.page.waitForFunction(() => (window as unknown as HarnessWindow).__maws_harness !== undefined, null, { timeout: 15_000 });
    await h.page.evaluate(() => (location.hash = '#panel'));
    await h.page.waitForFunction(() => (window as unknown as HarnessWindow).__maws_harness?.page === 'panel', null, { timeout: 15_000 });
    await h.panel('ready');
    await h.panel('hydrated');
    return h;
  }

  panel<M extends Fn<PanelHarnessApi>>(method: M, ...args: Parameters<PanelHarnessApi[M]>): Promise<Awaited<ReturnType<PanelHarnessApi[M]>>> {
    return this.page.evaluate(([m, a]) => ((window as unknown as HarnessWindow).__maws_harness!.panel![m] as (...x: unknown[]) => unknown)(...a), [method, args] as const) as never;
  }
  agents<M extends Fn<AgentsHarnessApi>>(method: M, ...args: Parameters<AgentsHarnessApi[M]>): Promise<Awaited<ReturnType<AgentsHarnessApi[M]>>> {
    return this.page.evaluate(([m, a]) => ((window as unknown as HarnessWindow).__maws_harness!.agents![m] as (...x: unknown[]) => unknown)(...a), [method, args] as const) as never;
  }
  release = (n: number) => this.page.evaluate((n) => (window as unknown as HarnessWindow).__maws_harness!.panel!.transcript('A').release(n), n);

  // The spec's helper: the transcript loaded (history below `releaseTo` released), then the fake client's wire bound to it.
  async load(id: 'A' | 'B', name: string, opts: { releaseTo?: number } = {}): Promise<void> {
    await this.panel('loadTranscript', id, name, opts);
    await this.agents('feed', id, name);
  }

  subagents = () => this.agents('subagents');
  background = () => this.agents('background');
  log = () => this.agents('log');
  drillIn = async () => (await this.subagents())?.drillIn ?? null;
  // A panel's section unfolded (once it is listed) unless it is open already: Done (E7, and the UX wave's U8b for
  // Background tasks) and On disk (U8b) are folded at first.
  async unfold(tool: 'subagents' | 'background', section: string): Promise<void> {
    const toggle = surface(this.page, tool).locator(`section[data-section="${section}"] h3 > button`);
    if ((await toggle.getAttribute('aria-expanded')) !== 'true') await this.agents('toggleSection', tool, section);
  }
  expandDone = () => this.unfold('subagents', 'done');
  // The UX wave's U8b: what is under a Subagents row shown (its disclosure, `(+N)` and the arrow) unless it is already.
  async openUnder(agentId: string): Promise<void> {
    const disclosure = surface(this.page, 'subagents').locator(`[data-agent-row="${agentId}"] > [data-part="under"]`);
    if ((await disclosure.getAttribute('aria-expanded')) !== 'true') await this.agents('toggleUnder', agentId);
  }
  // Show the real surface, returning from a drill-in through its own Back control when needed.
  async open(toolId: 'subagents' | 'background'): Promise<void> {
    const name = toolId === 'subagents' ? 'Agents' : 'Background'; // the word cut (T152, T153): the tools' titles
    await hideSurfaces(this.page);
    await openSurface(this.page, name);
    const back = surface(this.page, toolId).getByRole('button', { name: `‹ ${name}`, exact: true });
    if (await back.isVisible()) await back.click();
  }
  tabs = () => this.panel('tabs');
  // What layout.json holds of a session's right sidebar, in its space.
  layoutOf = async (id: 'A' | 'B') =>
    this.page.evaluate(async (key) => {
      const result = await window.maws.invoke('layout.get', { key: key as 'regions' });
      return result.ok ? ((result.value.value as { side: { tabs: { id: string; toolId: string }[] } } | null)?.side ?? null) : null;
    }, `space.${await addressed(this.page, id)}`);

  expectQuietConsole(): void {
    expect(this.maws.consoleErrors(), 'the console stays free of errors').toEqual([]);
  }
}

const titles = (rows: { title: string }[] | undefined) => rows?.map((row) => row.title) ?? [];

test.describe('the #panel harness: the agent tools', () => {
  test.use({ mawsEnv: HARNESS_ENV });
  test.beforeAll(() => mkdirSync(DIR_A, { recursive: true }));

  test('two agents show under Running and move to Done', async ({ maws }) => {
    test.setTimeout(120_000); // one wait of up to a minute: replayed starts are hours old, so the count moves by the minute
    const h = await Harness.open(maws);
    await h.load('A', 'pass1/subagent', { releaseTo: PASS1.firstStart });
    await h.open('subagents');
    // The engine's snapshot naming the first agent comes a frame before its start: a running node whose start is unknown,
    // which draws no elapsed (the word cut, T168).
    await expect.poll(async () => (await h.subagents())?.agents).toEqual([expect.objectContaining({ agentId: FIRST.agentId, elapsed: '' })]);

    await h.agents('releaseThrough', 'A', PASS1.secondStart);
    await expect.poll(async () => (await h.subagents())?.headings).toEqual(['Running 2']);
    const active = (await h.subagents())!.agents;
    expect(titles(active)).toEqual([FIRST.title, SECOND.title]);
    for (const row of active) expect(row.elapsed, `${row.title}: a live count`).toMatch(/^(\d+h \d{2}m|\d+m \d{2}s|\d+s)$/);
    // The elapsed ticks: the shown count moves on its own (by the minute here, the replayed start being hours old).
    const before = active[0].elapsed;
    await expect.poll(async () => (await h.subagents())?.agents[0]?.elapsed, { timeout: 65_000, intervals: [1_000] }).not.toBe(before);

    await h.agents('releaseThrough', 'A', PASS1.firstFinish);
    await expect.poll(async () => (await h.subagents())?.headings).toEqual(['Running 1', 'Done 1']);
    expect((await h.subagents())!.done, 'Done is folded at first').toEqual([]);
    await h.expandDone();
    // the word cut (T162): a finished agent's line is its age, then its summary
    expect((await h.subagents())!.done).toEqual([expect.objectContaining({ title: FIRST.title, status: 'completed', line: expect.stringMatching(/^(?!finished)\S.* · ONE$/) })]);
    await h.agents('releaseThrough', 'A', PASS1.secondFinish);
    await expect.poll(async () => (await h.subagents())?.headings).toEqual(['Done 2']);
    const done = (await h.subagents())!.done;
    expect(done.map((row) => row.line)).toEqual([expect.stringMatching(/^(?!finished)\S.* · TWO$/), expect.stringMatching(/^(?!finished)\S.* · ONE$/)]); // newest end first
    h.expectQuietConsole();
  });

  test('feed after history keeps the history', async ({ maws }) => {
    const h = await Harness.open(maws);
    await h.panel('loadTranscript', 'A', 'pass1/subagent'); // everything released at load
    await h.agents('feed', 'A', 'pass1/subagent');
    await h.open('subagents');
    await expect.poll(async () => (await h.subagents())?.headings).toEqual(['Done 2']);
    await h.expandDone();
    expect(titles((await h.subagents())!.done)).toEqual([SECOND.title, FIRST.title]);
    h.expectQuietConsole();
  });

  test('a subagent row in the transcript opens the drill-in over the child source', async ({ maws }) => {
    const h = await Harness.open(maws);
    await h.load('A', 'pass1/subagent');
    await h.agents('clickTranscriptSubagent', 1);
    await expect(surface(h.page, 'subagents')).toBeVisible();
    await expect.poll(async () => (await h.drillIn())?.header).toBe(FIRST.title);
    const drillIn = (await h.drillIn())!;
    expect(drillIn).toMatchObject({ agentId: FIRST.agentId, dispatchedBy: '' }); // the word cut (T184): the tab names the session already
    const body = h.region.locator('[data-view="agent"]');
    await expect(body.getByText('ONE', { exact: true }), 'its answer').toBeVisible();
    // The child's finished turn folds its work, as C6's transcript does anywhere: opened, its Read cell.
    await body.getByRole('button', { name: FINISHED_TURN_LINE }).click(); // the word cut (T1): the turn's line reads its duration first
    await body.getByRole('button', { name: 'Read one.txt', exact: true }).click(); // board ticket 852: its one call, a run of one, opened onto its detail
    await expect(body.locator('.transcript-cell[data-run-of-one] .transcript-cell-detail').first(), 'the child’s Read cell').toBeVisible();
    await expect.poll(async () => (await h.agents('childTranscript', FIRST.agentId)).keys, 'one store key for the child').toHaveLength(1);
    h.expectQuietConsole();
  });

  test('the drill-in and an agent tab share one attachment', async ({ maws }) => {
    const h = await Harness.open(maws);
    await h.load('A', 'pass1/subagent');
    await h.open('subagents');
    await h.expandDone(); // E7: the finished agent's row is under the collapsed Done section
    await h.agents('clickRow', FIRST.agentId);
    await expect.poll(async () => (await h.drillIn())?.rows ?? 0).toBeGreaterThan(0);
    await h.agents('agentTab', FIRST.agentId); // C5's agent tab, standing in: a second child transcript over the same source
    await expect.poll(() => h.agents('childTranscript', FIRST.agentId)).toMatchObject({ keys: [expect.any(String)], sources: 1, attaches: 2 });
    // C6's Transcript renders a tick after it mounts (its lazy chunk): both views catch up to the store's rows.
    await expect
      .poll(async () => {
        const child = await h.agents('childTranscript', FIRST.agentId);
        return { drillIn: child.drillInRows === child.rows, agentTab: child.agentTabRows === child.rows, rows: child.rows > 0 };
      }, 'the drill-in and the agent tab show the store’s rows')
      .toEqual({ drillIn: true, agentTab: true, rows: true });
    h.expectQuietConsole();
  });

  // UX wave U1b: a request makes no row; the child's prompt is the card at its own transcript's end (the drill-in lists
  // the requests that carry its agent's id), and its call's row, or its run's line, says it waits.
  test("a child's permission renders at its transcript's end", async ({ maws }) => {
    const h = await Harness.open(maws);
    await h.load('A', 'events/panel-child', { releaseTo: PANEL_CHILD_TAIL.first });
    for (const count of PANEL_CHILD_TAIL.batches) await h.release(count);
    await h.open('subagents');
    await expect.poll(async () => (await h.subagents())?.agents.find((row) => row.agentId === FIRST.agentId)?.waiting, 'the row waits on its approval').toBe(true);
    // the word cut (T166): the row keeps its line; its mark beside the glyph says it waits, and its open button carries
    // "Approval needed" as its tooltip and description
    expect((await h.subagents())!.agents.find((row) => row.agentId === FIRST.agentId)!.line, 'the row keeps its own line').not.toBe('Approval needed');
    const waitingRow = surface(h.page, 'subagents').locator(`[data-agent-row="${FIRST.agentId}"]`);
    await expect(waitingRow.locator('[data-part="waiting"]'), 'the waiting mark').toBeVisible();
    await expect(waitingRow.locator('[data-part="open"]')).toHaveAccessibleDescription('Approval needed');
    await h.agents('clickRow', FIRST.agentId);
    await expect.poll(async () => (await h.drillIn())?.requestCards).toBe(1);
    const card = h.region.locator('[data-view="agent"] [data-request-end] [data-request-card]');
    await expect(card, 'at the child transcript’s end, a group named for its kind').toHaveAttribute('aria-label', 'Approval needed');
    await expect(card.getByRole('button', { name: 'Deny', exact: true })).toBeVisible();
    await expect(card.getByRole('button', { name: 'Allow once', exact: true })).toBeVisible();
    await expect(h.region.locator('[data-view="agent"]').getByText('Waiting for approval: pnpm test').first(), 'the call’s row, or its run’s line, says it waits').toBeVisible();
    h.expectQuietConsole();
  });

  test('the relay shows its three observables', async ({ maws }) => {
    const h = await Harness.open(maws);
    await h.load('A', 'events/agents-relay', { releaseTo: AGENTS_RELAY_TAIL.first });
    await h.agents('patchStatus', 'A', { turn: null });
    await h.open('subagents');
    await h.agents('clickRow', AGENTS_RELAY_TAIL.agentId);
    await expect.poll(async () => (await h.drillIn())?.relay).toEqual({ label: `Relay via ${SESSION}`, disabled: null, tooltip: null, pending: null });

    await test.step('asked, with the parent idle', async () => {
      await h.agents('typeRelay', AGENTS_RELAY_TAIL.text);
      await h.agents('sendRelay');
      expect((await h.agents('calls')).steer).toEqual([{ appSessionId: 'A', content: relayText({ agentId: AGENTS_RELAY_TAIL.agentId as never, name: null }, AGENTS_RELAY_TAIL.text), priority: 'next' }]);
      await expect.poll(async () => (await h.drillIn())?.relay.pending).toMatch(new RegExp(`^Asked ${SESSION} to relay · (\\d+s|\\d+m \\d{2}s)$`));
      expect((await h.drillIn())!.relay.disabled).toBe('Waiting for the last relay');
    });
    const forwarded = `Sent · ${FIRST.title} reads it at its next step`; // the word cut (T200)
    await test.step('forwarded on the parent’s SendMessage, and resting there with no receipt (O3)', async () => {
      await h.release(AGENTS_RELAY_TAIL.batches[0]);
      await expect.poll(async () => (await h.drillIn())?.relay.pending).toBe(forwarded);
      await h.release(AGENTS_RELAY_TAIL.batches[1]); // the parent's later frames: nothing clears the line
      await expect.poll(async () => (await h.drillIn())?.relay).toEqual({ label: `Relay via ${SESSION}`, disabled: null, tooltip: null, pending: forwarded });
    });
    await test.step('with the parent’s turn open, the asked line says what happened and how long it has waited', async () => {
      await h.agents('patchStatus', 'A', { turn: OPEN_TURN });
      expect((await h.drillIn())!.relay.disabled).toBeNull();
      await h.agents('typeRelay', 'And say PONG after it');
      await h.agents('sendRelay');
      expect((await h.agents('calls')).steer).toHaveLength(2);
      // the word cut (T199): not how the engine forwards it
      await expect.poll(async () => (await h.drillIn())?.relay.pending).toMatch(new RegExp(`^Asked ${SESSION} to relay · (\\d+s|\\d+m \\d{2}s)$`));
    });
    await test.step('with no status the composer is disabled and says why', async () => {
      await h.panel('setStatus', 'A', null);
      await expect.poll(async () => (await h.drillIn())?.relay.disabled).toBe('Relay needs the session running here');
    });
    h.expectQuietConsole();
  });

  test("a foreground agent's composer is disabled with the reason", async ({ maws }) => {
    const h = await Harness.open(maws);
    await h.load('A', 'events/agents-relay', { releaseTo: AGENTS_RELAY_TAIL.first });
    await h.release(AGENTS_RELAY_TAIL.batches[0]);
    await h.release(AGENTS_RELAY_TAIL.batches[1]); // R1's recorded foreground start, re-keyed
    await h.open('subagents');
    await expect.poll(async () => (await h.subagents())?.agents.map((row) => row.agentId)).toContain(AGENTS_RELAY_TAIL.foregroundAgentId);
    await h.agents('clickRow', AGENTS_RELAY_TAIL.foregroundAgentId);
    await expect.poll(async () => (await h.drillIn())?.relay).toMatchObject({
      disabled: `${SESSION} is waiting on this agent`, // the word cut (T195)
      tooltip: 'A message sent now would resume the finished agent instead of reaching this one',
    });
    h.expectQuietConsole();
  });

  test('a nested agent renders under its parent', async ({ maws }) => {
    const h = await Harness.open(maws);
    const rows = async () => {
      const view = await h.subagents();
      return [...(view?.agents ?? []), ...(view?.done ?? []), ...(view?.disk ?? [])].map((row) => ({ agentId: row.agentId, depth: row.depth, orphan: row.orphan }));
    };
    // The recorded run: the outer agent dispatches the inner one (spawn depths 1 and 2); both finished.
    const nested = [
      { agentId: 'a38d4aebfaea9f6b1', depth: 0, orphan: false },
      { agentId: 'a425e926e506edeb1', depth: 1, orphan: false },
    ];
    await h.load('A', 'pass3/nested-agents');
    await h.open('subagents');
    await h.expandDone(); // both finished: the tree lists them under Done (E7)
    // The UX wave's U8b: Done lists the first-level agent; its row's disclosure shows the inner one beneath it.
    await expect.poll(rows, 'the first level alone until its row is opened').toEqual(nested.slice(0, 1));
    await h.openUnder(nested[0].agentId);
    // R5 promoted live nesting: from the wire alone (the inner start's issuing Agent call), before any sidecar is read.
    await expect.poll(rows, 'nested from the wire').toEqual(nested);
    await h.agents('fixtureFs', 'nested-agents-sidecars');
    // The sidecars' parentAgentId confirms the same nesting.
    await expect.poll(rows, 'nested with the sidecars read').toEqual(nested);
    h.expectQuietConsole();
  });

  test('a workflow shows its phases and table updating per frame and stops', async ({ maws }) => {
    const within = latencyBudgets();
    const h = await Harness.open(maws);
    const { progress } = AGENTS_STOP_WORKFLOW_TAIL;
    await h.load('A', 'events/agents-stop-workflow', { releaseTo: progress.releaseTo });
    await h.open('background');
    const card = async () => (await h.background())?.workflows.find((w) => w.taskId === WORKFLOW.taskId);
    await expect.poll(async () => (await card())?.title).toBe(WORKFLOW.description);
    // the word cut (T212): before the first progress the summary is a quiet spinner, its words its name
    expect((await card())!.summary).toBe('');
    await expect(surface(h.page, 'background').locator(`[data-workflow="${WORKFLOW.taskId}"]`).getByRole('progressbar', { name: 'Phases arrive with the first progress frame' })).toBeVisible();
    // E7: the card is compact; its phases and agents live in the run's widget.
    await surface(h.page, 'background').locator(`[data-workflow="${WORKFLOW.taskId}"] h4 button`).click();
    const widget = () => h.agents('widget');
    await expect.poll(async () => (await widget())?.header).toBe(WORKFLOW.description);
    expect((await widget())!).toMatchObject({ phases: [], note: '' });
    await expect(surface(h.page, 'background').locator('[data-view="run"]').getByRole('progressbar', { name: 'Phases arrive with the first progress frame' })).toBeVisible();

    // Per frame (the recorded run's workflow_agent rows): alpha starts, alpha is done (8,861 tokens, 1.4 s) while beta
    // runs, beta is done (8,857 tokens, 1.5 s). A running agent's time counts from its start; a done one's is its own.
    const frames = [
      { count: '0/2', table: [{ label: 'alpha', tokens: '', time: /^\d+(s|m \d{2}s|h \d{2}m)$/ }, { label: 'beta', tokens: '', time: /^$/ }] },
      { count: '1/2', table: [{ label: 'alpha', tokens: '8.9k', time: /^1s$/ }, { label: 'beta', tokens: '', time: /^\d+(s|m \d{2}s|h \d{2}m)$/ }] },
      { count: '2/2', table: [{ label: 'alpha', tokens: '8.9k', time: /^1s$/ }, { label: 'beta', tokens: '8.9k', time: /^1s$/ }] },
    ];
    for (const [i, n] of progress.frames.entries()) {
      await h.release(n);
      const expected = frames[i];
      await expect
        .poll(async () => (await widget())?.phases, `frame ${i + 1}`)
        .toEqual([expect.objectContaining({ title: 'All phases' }), expect.objectContaining({ title: 'Echo', count: expected.count, selected: true })]);
      const table = (await widget())!.agents;
      expect(table.map((row) => ({ label: row.label, tokens: row.tokens })), `frame ${i + 1}: tokens`).toEqual(expected.table.map(({ label, tokens }) => ({ label, tokens })));
      for (const [j, row] of table.entries()) expect(row.time, `frame ${i + 1}: ${row.label}'s time`).toMatch(expected.table[j].time);
    }
    expect((await widget())!.line).toMatch(/^maws-probe · .+ · 2 agents$/); // the word cut (T210): no kind word, no tokens

    // As C3's status reads while the run runs, then Stop from the widget: the id is still listed when the call resolves.
    await h.agents('patchStatus', 'A', { backgroundTasks: [WORKFLOW] });
    await h.agents('answerStop', WORKFLOW.taskId, 'ok');
    await h.agents('stop', WORKFLOW.taskId);
    expect((await h.agents('calls')).stopTask).toEqual([{ appSessionId: 'A', taskId: WORKFLOW.taskId }]);
    expect((await widget())?.stopping).toBe(true);
    // The engine's first frame, the snapshot without it, with the status C3 writes from the same frame: still stopping.
    await h.release(AGENTS_STOP_WORKFLOW_TAIL.batches[0]);
    await h.agents('patchStatus', 'A', { backgroundTasks: [] });
    await expect.poll(async () => (await h.agents('graph', 'A'))?.lastSeq, 'the snapshot batch applied').toBe(AGENTS_STOP_WORKFLOW_TAIL.first);
    expect(await widget()).toMatchObject({ stopping: true, status: '' });
    const started = Date.now();
    await h.release(AGENTS_STOP_WORKFLOW_TAIL.batches[1]);
    await h.release(AGENTS_STOP_WORKFLOW_TAIL.batches[2]);
    await expect.poll(async () => widget()).toMatchObject({ stopping: false, status: 'stopped', error: null });
    within('stopped from the frames after', Date.now() - started, await h.agents('stopSettleMs'), 'stopped from the frames, well inside STOP_SETTLE_MS');
    h.expectQuietConsole();
  });

  test('a refused stop says why', async ({ maws }) => {
    const h = await Harness.open(maws);
    const { progress } = AGENTS_STOP_WORKFLOW_TAIL;
    await h.load('A', 'events/agents-stop-workflow', { releaseTo: progress.releaseTo });
    for (const n of progress.frames) await h.release(n);
    await h.agents('patchStatus', 'A', { backgroundTasks: [WORKFLOW] });
    await h.open('background');
    await h.agents('answerStop', WORKFLOW.taskId, 'error');
    await h.agents('stop', WORKFLOW.taskId);
    await expect.poll(async () => (await h.background())?.workflows[0]).toMatchObject({ stopping: false, status: '', error: `Couldn't stop it: ${FAKE_STOP_REFUSAL}` });
    h.expectQuietConsole();
  });

  test('a stop for a task the engine no longer knows leaves quietly', async ({ maws }) => {
    const h = await Harness.open(maws);
    await h.load('A', 'events/agents-stop-workflow', { releaseTo: AGENTS_STOP_WORKFLOW_TAIL.progress.releaseTo });
    const ghost = listed('no-such', 'local_bash', 'a shell the engine forgot');
    await h.agents('answerStop', ghost.taskId, 'ok');
    await h.agents('patchStatus', 'A', { backgroundTasks: [ghost] }); // a snapshot-born node
    await h.open('background');
    await expect.poll(async () => (await h.background())?.shells.map((s) => s.taskId)).toEqual([ghost.taskId]);
    // The UX wave's U8b (the branch review's finding 7): at the column's 280 px minimum the untimed shell's line stays
    // clear of the Output and Stop buttons. The word cut (T216, T217): a running shell with no time has no state text.
    await h.panel('setWidth', 280);
    await expect.poll(async () => Math.round((await h.region.boundingBox())?.width ?? 0), 'the column at 280 px').toBe(280);
    const row = surface(h.page, 'background').locator(`[data-shell="${ghost.taskId}"]`);
    await expect(row.locator('[data-part="state"]')).toHaveText('');
    const line = (await row.locator('[data-part="line"]').boundingBox())!;
    for (const name of ['Output', 'Stop']) {
      const button = (await row.getByRole('button', { name, exact: true }).boundingBox())!;
      expect(line.x + line.width <= button.x || button.x + button.width <= line.x, `the line clear of ${name}`).toBe(true);
    }
    await h.agents('patchStatus', 'A', { backgroundTasks: [] });
    // A snapshot's silence never removes a node: the ghost stays until the stop resolves.
    await expect.poll(async () => (await h.background())?.shells.map((s) => s.taskId), 'kept after the status drops it').toEqual([ghost.taskId]);
    const settle = await h.agents('stopSettleMs');
    const stopped = Date.now();
    await h.agents('stop', ghost.taskId);
    await expect.poll(async () => (await h.background())?.shells, { timeout: 2 * settle, message: 'gone after STOP_SETTLE_MS' }).toEqual([]);
    expect(Date.now() - stopped, 'removed by the settle window, not at once').toBeGreaterThanOrEqual(settle);
    expect((await h.agents('calls')).stopTask).toEqual([{ appSessionId: 'A', taskId: ghost.taskId }]);
    h.expectQuietConsole();
  });

  test("a shell's Output opens the Log tool on its output file", async ({ maws }) => {
    const h = await Harness.open(maws);
    const { outputFile, taskId } = AGENTS_STOP_SHELL_TAIL;
    await h.load('A', 'events/agents-stop-shell', { releaseTo: AGENTS_STOP_SHELL_TAIL.first });
    const lines = Array.from({ length: 130_000 }, (_, i) => `line ${String(i + 1).padStart(7, '0')}\n`).join('');
    const spill = lines.slice(0, 1.5 * 1024 * 1024); // 1.5 MiB of numbered lines: six pages
    await h.agents('fakeFs', { spills: { [outputFile]: spill } });
    await h.open('background');
    await expect.poll(async () => (await h.background())?.shells).toEqual([expect.objectContaining({ taskId, output: 'enabled' })]);

    await h.agents('output', taskId);
    await expect.poll(async () => (await h.log())?.pages).toBe(1);
    expect(await h.log()).toMatchObject({ title: `Log · ${taskId}.output`, heading: SHELL.description, path: outputFile, size: '1.5 MB' });
    for (let i = 0; i < 3; i += 1) await h.agents('loadMore');
    expect((await h.log())!.pages).toBe(4);
    await h.agents('loadMore'); // the fifth page: the first leaves the window
    const shown = (await h.log())!;
    expect(shown.pages).toBe(4);
    const answered = (await h.agents('calls')).readSpill.map((input) => input.offset ?? 0);
    expect(answered).toEqual([0, 1, 2, 3, 4].map((i) => i * (LOG_PAGE_BYTES - 1))); // offset + the answered length, a byte short each
    expect(shown.offsets).toEqual(answered.slice(1));
    expect(shown.offsets.some((offset) => offset % LOG_PAGE_BYTES === 0)).toBe(false);
    await h.agents('showEarlier');
    expect((await h.log())!.offsets).toEqual(answered.slice(0, 4));
    expect((await h.log())!.text.startsWith('line 0000001\n')).toBe(true);

    // Stop, as the workflow's: listed while it runs, the absent list beside the tail's snapshot.
    await h.open('background');
    await h.agents('patchStatus', 'A', { backgroundTasks: [SHELL] });
    await h.agents('stop', taskId);
    await h.release(AGENTS_STOP_SHELL_TAIL.batches[0]);
    await h.agents('patchStatus', 'A', { backgroundTasks: [] });
    await h.release(AGENTS_STOP_SHELL_TAIL.batches[1]);
    await h.release(AGENTS_STOP_SHELL_TAIL.batches[2]);
    // The UX wave's U8b: an ended task is under Done, folded at first.
    await expect.poll(async () => (await h.background())?.headings).toEqual(['Done 1 · 1 shell']);
    await h.unfold('background', 'done');
    await expect.poll(async () => (await h.background())?.shells[0]?.line).toMatch(new RegExp(`^${SHELL.description} · stopped `));
    h.expectQuietConsole();
  });

  test('Open full log opens one Log per path', async ({ maws }) => {
    const h = await Harness.open(maws);
    const spillPath = /"spillPath":"([^"]+)"/.exec(readFileSync(join(REPO_ROOT, 'test/fixtures/transcript/events/spill.events.jsonl'), 'utf8'))![1];
    await h.load('A', 'events/spill');
    await h.agents('fakeFs', { spills: { [spillPath]: '[1/1200] compiling src/app.ts\n'.repeat(40) } });
    await h.agents('clickTranscriptFullLog', 1);
    await expect.poll(async () => (await h.log())?.path).toBe(spillPath);
    const logs = async () => (await h.tabs()).filter((tab) => tab.toolId === 'log');
    const [first] = await logs();
    await hideSideColumn(h.page);
    await h.agents('clickTranscriptFullLog', 1);
    await expect(surface(h.page, 'log'), 'the Log in view').toBeVisible();
    await expect(sideColumn(h.page).locator(`[data-side-strip] [data-tab-id="${first.id}"]`).getByRole('tab'), 'the same tab, selected').toHaveAttribute('aria-selected', 'true');
    expect(await logs()).toHaveLength(1);

    const reads = (await h.agents('calls')).readSpill.length;
    await h.load('A', 'transcript/long-output'); // its first Bash cell: 116,891 characters kept in the transcript, no spill
    await h.agents('clickTranscriptFullLog', 1);
    await expect.poll(async () => (await h.log())?.noFile).toBe('No output file for this cell'); // the word cut (T246)
    expect(await logs()).toHaveLength(2);
    expect((await h.agents('calls')).readSpill, 'nothing read for a cell with no file').toHaveLength(reads);
    h.expectQuietConsole();
  });

  test('two Log tabs are gone after a reload and a new one stays', async ({ maws }) => {
    let h = await Harness.open(maws);
    const other = '/private/tmp/claude-501/-tmp-maws-harness-a/other/tasks/other.output';
    await h.load('A', 'events/agents-stop-shell', { releaseTo: AGENTS_STOP_SHELL_TAIL.first });
    await h.agents('fakeFs', { spills: { [AGENTS_STOP_SHELL_TAIL.outputFile]: 'shell output\n', [other]: 'other output\n' } });
    await h.open('background');
    await expect.poll(async () => (await h.background())?.shells[0]?.output).toBe('enabled');
    await h.agents('output', AGENTS_STOP_SHELL_TAIL.taskId);
    await h.panel('addTool', 'log', { params: { path: other, title: 'Other shell' } });
    const logIds = (await h.tabs()).filter((tab) => tab.toolId === 'log').map((tab) => tab.id);
    expect(logIds).toHaveLength(2);
    await expect.poll(async () => (await h.layoutOf('A'))?.tabs.filter((tab) => tab.toolId === 'log').map((tab) => tab.id), 'written before the reload').toEqual(logIds);

    await h.page.reload();
    h = await Harness.open(maws);
    expect((await h.tabs()).filter((tab) => tab.toolId === 'log'), 'neither Log in the strip').toEqual([]);
    await expect.poll(async () => (await h.layoutOf('A'))?.tabs.filter((tab) => tab.toolId === 'log') ?? [], 'nor in layout.json').toEqual([]);

    // Log is intentionally absent from the launcher: a fresh output target creates it, and opening that output
    // again must reveal the same transient instance rather than manufacture a generic Log surface.
    await h.load('A', 'events/agents-stop-shell', { releaseTo: AGENTS_STOP_SHELL_TAIL.first });
    await h.agents('fakeFs', { spills: { [AGENTS_STOP_SHELL_TAIL.outputFile]: 'fresh shell output\n' } });
    await h.open('background');
    await expect.poll(async () => (await h.background())?.shells[0]?.output).toBe('enabled');
    await h.agents('output', AGENTS_STOP_SHELL_TAIL.taskId);
    const freshLogs = (await h.tabs()).filter((tab) => tab.toolId === 'log');
    expect(freshLogs).toHaveLength(1);
    const fresh = freshLogs[0].id;
    expect(logIds).not.toContain(fresh);
    await expect.poll(async () => (await h.log())?.path).toBe(AGENTS_STOP_SHELL_TAIL.outputFile);
    await hideSideColumn(h.page);
    await h.open('background');
    await h.agents('output', AGENTS_STOP_SHELL_TAIL.taskId);
    await expect(surface(h.page, 'log'), 'the Log in view').toBeVisible();
    await expect(sideColumn(h.page).locator(`[data-side-strip] [data-tab-id="${fresh}"]`).getByRole('tab')).toHaveAttribute('aria-selected', 'true');
    await h.panel('switchSession', 'B');
    await h.panel('switchSession', 'A');
    expect((await h.tabs()).map((tab) => tab.id)).toContain(fresh);
    expect(await h.agents('instances', 'log')).toEqual([fresh]);
    h.expectQuietConsole();
  });

  test("the checklist reads the client's tasks for the status list id, the override, null and the disk-only session", async ({ maws }) => {
    const h = await Harness.open(maws);
    const task = (id: number, status: 'pending' | 'in_progress' | 'completed') => ({
      id: String(id), subject: `Task ${id}`, description: '', status, blocks: [], blockedBy: [], ...(status === 'in_progress' ? { activeForm: `Working on task ${id}` } : {}),
    });
    const statuses = ['completed', 'completed', 'completed', 'completed', 'in_progress', 'pending', 'pending'] as const;
    await h.agents('fakeFs', { tasks: { 'sess-1': statuses.map((s, i) => task(i + 1, s)), 'team-list': [task(1, 'completed'), task(2, 'pending')] } });
    await h.open('background');
    const tasks = async () => (await h.background())?.tasks;

    // The UX wave's U8b (M7 decision 3): headed `Tasks`, drawn only while the list holds a task; the sentences for a list
    // not known yet are the Tasks panel's alone.
    await h.agents('patchStatus', 'A', { taskListId: 'sess-1' });
    await expect.poll(tasks).toEqual({ heading: 'Tasks', label: null, rows: ['Working on task 5', 'Task 6', 'Task 7'], earlier: 4, unavailable: null });
    await h.agents('patchStatus', 'A', { taskListId: 'team-list' });
    await expect.poll(tasks).toMatchObject({ heading: 'Tasks', rows: ['Task 2'], earlier: 1 });
    await h.agents('patchStatus', 'A', { taskListId: null });
    await expect.poll(tasks, 'no list known: no Tasks section').toEqual({ heading: '', label: null, rows: [], earlier: 0, unavailable: null });
    expect((await h.background())!.notes, 'and no line about it').not.toContain('No list yet'); // the word cut (T233): the panel's words
    await h.panel('setStatus', 'A', null);
    await h.panel('setSession', 'A', { engineSessionId: 'sess-1' as never });
    // the word cut (T230): the disk-only session's list is no longer labelled `session list`
    await expect.poll(tasks).toMatchObject({ heading: 'Tasks', label: null, rows: ['Working on task 5', 'Task 6', 'Task 7'] });
    expect(existsSync(join(homedir(), '.claude', 'tasks', 'sess-1')), 'the real task store is never read or written').toBe(false);
    h.expectQuietConsole();
  });

  test('a disk-only session shows the same agents with wire facts unavailable', async ({ maws }) => {
    const h = await Harness.open(maws);
    await h.panel('setStatus', 'A', null);
    await h.agents('reset', 'A'); // the summary watched A while the page's seeded status was live: those nodes go
    await h.agents('fixtureFs', 'subagent-sidecars');
    await h.agents('fixtureFs', 'workflow-disk');
    await h.open('subagents');
    await expect.poll(async () => (await h.subagents())?.headings).toEqual(['Earlier 2']); // the word cut (T158): was On disk
    const lists = (await h.subagents())!;
    expect(lists.notes).toContain('Status is known only while the session runs here');
    expect(lists.disk, 'Earlier is folded at first (the UX wave\'s U8b)').toEqual([]);
    await h.unfold('subagents', 'disk');
    // the word cut (T167): a row of unknown status has no second line
    await expect.poll(async () => (await h.subagents())?.disk.map((row) => [row.agentId, row.line])).toEqual([
      [FIRST.agentId, ''],
      [SECOND.agentId, ''],
    ]);
    await h.agents('clickRow', FIRST.agentId);
    await expect.poll(async () => (await h.drillIn())?.relay.disabled).toBe('Known only from disk');

    // The UX wave's U8b (M7 decision 2): the past run is under Done, the shells' note at the top, nothing running.
    await h.open('background');
    await expect.poll(async () => (await h.background())?.headings).toEqual(['Done 1 · 1 workflow']);
    expect((await h.background())!.notes).toEqual(['Shells and monitors are known only while the session runs here', 'Nothing running']);
    await h.unfold('background', 'done');
    await expect.poll(async () => (await h.background())?.workflows).toEqual([expect.objectContaining({ status: 'completed', summary: 'Done' })]);
    const view = (await h.background())!;
    // E7: the run's widget lists the agents the card's table did, each opening its sidecar transcript.
    await surface(h.page, 'background').locator(`[data-workflow="${view.workflows[0].taskId}"] h4 button`).click();
    await expect.poll(async () => (await h.agents('widget'))?.agents.map((row) => [row.label, row.openable])).toEqual([
      ['alpha', true],
      ['beta', true],
    ]);
    h.expectQuietConsole();
  });

  test('the agent surfaces show live counts and open workflow runs', async ({ maws }) => {
    const h = await Harness.open(maws);
    await h.load('A', 'pass1/subagent', { releaseTo: PASS1.firstStart });
    await h.open('subagents');
    await h.agents('releaseThrough', 'A', PASS1.secondStart);
    await expect.poll(async () => (await h.subagents())?.headings).toEqual(['Running 2']);
    await expect.poll(async () => (await h.subagents())?.agents).toHaveLength(2);
    await h.agents('releaseThrough', 'A', PASS1.secondFinish);
    await expect.poll(async () => (await h.subagents())?.headings).toEqual(['Done 2']);
    await h.expandDone();
    expect((await h.subagents())!.agents).toEqual([]);
    expect((await h.subagents())!.done).toHaveLength(2);

    await h.load('A', 'events/agents-stop-workflow', { releaseTo: AGENTS_STOP_WORKFLOW_TAIL.progress.releaseTo });
    await h.release(AGENTS_STOP_WORKFLOW_TAIL.progress.frames[0]);
    await h.open('background');
    await expect.poll(async () => (await h.background())?.workflows.map((card) => card.taskId)).toEqual([WORKFLOW.taskId]);
    await surface(h.page, 'background').locator(`[data-workflow="${WORKFLOW.taskId}"] h4 button`).click();
    await expect.poll(async () => (await h.agents('widget'))?.taskId).toBe(WORKFLOW.taskId);
    h.expectQuietConsole();
  });

  // The UX wave's U8b start (its execution document, M7 and M8; the child's A2, A4 and A7): the two panels by state and the
  // card column's two cards for running work, over the harness.

  // A4. pass3/stop-task's recorded session stopped a background shell, an agent and a workflow; the engine's background
  // list then names a shell and a monitor while they run, which the process's exit ends, and a shell that still runs.
  test('A4: Background reads Running with the running shell on top and one folded Done counted by kind, then Nothing running', async ({ maws }) => {
    const h = await Harness.open(maws);
    await h.load('A', 'pass3/stop-task');
    await test.step('the Agents panel: the stopped agent under a folded Done that names its outcome', async () => {
      await h.open('subagents');
      await expect.poll(async () => (await h.subagents())?.headings).toEqual(['Done 1 · 1 stopped']);
      expect((await h.subagents())!.done, 'Done is folded at first').toEqual([]);
      await h.expandDone();
      await expect.poll(async () => (await h.subagents())?.done.map((row) => [row.agentId, row.line])).toEqual([[STOP_TASK.agent, expect.stringMatching(/^stopped · /)]]);
    });
    const ended = [listed('e2e-shell-ended', 'local_bash', 'A shell the exit ends'), listed('e2e-monitor-ended', 'monitor', 'A monitor the exit ends')];
    const running = listed('e2e-shell-running', 'local_bash', 'A shell still running');
    await h.agents('patchStatus', 'A', { backgroundTasks: ended });
    await h.agents('patchStatus', 'A', exitAt('2026-10-01T10:00:00.000Z'));
    await h.agents('patchStatus', 'A', { process: 'ready', exit: null, backgroundTasks: [running] });
    await h.open('background');
    const view = () => h.background();
    const aboutLists = (notes: string[]) => notes.filter((note) => /task lists|Tasks unavailable|Nothing running/.test(note));
    await expect.poll(async () => (await view())?.headings, 'no heading reads 0 running').toEqual(['Running 1', 'Done 4 · 1 workflow · 2 shells · 1 monitor']);
    let shown = (await view())!;
    // the word cut (T216, T217): a running shell's line is its description and its time, with no running word
    expect(shown.shells.map((row) => [row.taskId, row.line])).toEqual([[running.taskId, expect.stringMatching(/^A shell still running(?: · \d.*)?$/)]]);
    expect(await surface(h.page, 'background').locator('section[data-section] [data-task-id]').evaluateAll((rows) => rows.map((row) => row.getAttribute('data-task-id'))), 'the running shell on top, Done folded').toEqual([running.taskId]);
    expect([shown.workflows, shown.monitors], 'nothing else is drawn while Done is folded').toEqual([[], []]);
    expect(shown.tasks.heading, 'the session has no task list: no Tasks section').toBe('');
    expect(aboutLists(shown.notes), 'no line about task lists').toEqual([]);

    await h.agents('patchStatus', 'A', exitAt('2026-10-01T10:05:00.000Z')); // the last one ends with the process
    await expect.poll(async () => (await view())?.headings).toEqual(['Done 5 · 1 workflow · 3 shells · 1 monitor']);
    shown = (await view())!;
    expect(aboutLists(shown.notes)).toEqual(['Nothing running']);
    expect(shown.shells, 'Done is still folded').toEqual([]);
    await h.unfold('background', 'done');
    await expect.poll(async () => (await view())?.shells.map((row) => row.taskId), 'newest end first').toEqual([running.taskId, ended[0].taskId, STOP_TASK.shell]);
    shown = (await view())!;
    expect(shown.shells.map((row) => row.line)).toEqual([`${running.description} · ended with the session`, `${ended[0].description} · ended with the session`, expect.stringMatching(/^Sleep then write DONE to bg\.txt · stopped /)]);
    expect(shown.monitors).toEqual([{ taskId: ended[1].taskId, line: `${ended[1].description} · ended with the session` }]);
    expect(shown.workflows.map((card) => [card.taskId, card.status])).toEqual([[STOP_TASK.workflow, 'stopped']]);
    h.expectQuietConsole();
  });

  // A7 (item 359): an agent whose own run has ended while shells it started still run stays under Running with its
  // outcome word and how many run, and is under Done once the last of them ends. No agent runs, so the Agents card is
  // folded to its count; the shells are rows of the Background card. The word cut (T169): "N tasks running".
  test('A7: an ended agent kept under Running by its shells reads finished · N tasks running, then moves to Done', async ({ maws }) => {
    const h = await Harness.open(maws);
    await h.load('A', 'pass1/subagent'); // both agents finished
    await h.open('subagents');
    const lists = () => h.subagents();
    await expect.poll(async () => (await lists())?.headings).toEqual(['Done 2']);
    const shells = [startedBy(FIRST.agentId, 'e2e-under-first-1', 'A shell the first agent started'), startedBy(FIRST.agentId, 'e2e-under-first-2', 'A second shell it started')];
    await h.agents('patchStatus', 'A', { backgroundTasks: shells.slice(0, 1) });
    await expect.poll(async () => (await lists())?.headings, 'no agent runs: Running with no number').toEqual(['Running', 'Done 1']);
    expect((await lists())!.agents).toEqual([expect.objectContaining({ agentId: FIRST.agentId, line: 'finished · 1 task running', elapsed: '', under: null })]);
    await h.agents('patchStatus', 'A', { backgroundTasks: shells });
    await expect.poll(async () => (await lists())?.agents.map((row) => row.line)).toEqual(['finished · 2 tasks running']);

    await test.step('the column: the Background card lists the two shells, and the Agents card is folded to its count', async () => {
      await showSessionCards(h.page);
      await pointerAway(h.page);
      const card = sessionCard(h.page, 'Background');
      await expectHeading(card, 'Background', '2 running', true);
      await expect(card.locator('[data-background-row]')).toHaveCount(2);
      await expectHeading(sessionCard(h.page, 'Agents'), 'Agents', '2 done', false);
      await h.agents('patchStatus', 'A', exitAt('2026-10-01T10:00:00.000Z')); // the shells end with the process
      await expectHeading(card, 'Background', '2 finished', false);
      await expect(card.locator('[data-background-row]'), 'folded with the last running task').toHaveCount(0);
    });
    await h.open('subagents');
    await expect.poll(async () => (await lists())?.headings).toEqual(['Done 2']);
    await h.expandDone();
    await expect.poll(async () => (await lists())?.done.find((row) => row.agentId === FIRST.agentId)?.line).toMatch(/^(?!finished)\S.* · ONE$/); // its age (T162)
    h.expectQuietConsole();
  });

  // A2, the Background card: a command's row opens its last output in place, and the panel's Log for the whole of it; once
  // the last command ends the card keeps its place and folds to its count.
  test('A2: a running shell draws the Background card; its row opens its last output in place, and once it ends the card folds to a count where it stands', async ({ maws }) => {
    const h = await Harness.open(maws);
    const { taskId } = AGENTS_STOP_SHELL_TAIL;
    await h.load('A', 'events/agents-stop-shell', { releaseTo: AGENTS_STOP_SHELL_TAIL.first }); // the shell runs
    await h.agents('fakeFs', { spills: { [AGENTS_STOP_SHELL_TAIL.outputFile]: 'first line\nlast line\n' } });
    await showSessionCards(h.page);
    const card = sessionCard(h.page, 'Background');
    const row = card.locator(`[data-background-row="${taskId}"]`);
    const output = card.locator('[data-part="output"]');
    const ORDER = ['Now', 'Background', 'Environment'];
    await expectHeading(card, 'Background', '1 running', true);
    await expect(card.locator('[data-background-row]')).toHaveCount(1);
    await expect(row).toContainText(SHELL.description);
    await expect(sessionCard(h.page, 'Agents'), 'no agent ran').toHaveCount(0);
    expect(await cardTitles(sessionCards(h.page)), 'what runs, above where it runs').toEqual(ORDER);

    await test.step('a press on its row opens its last output in place, "Open all of it" its Log, and a second press closes it', async () => {
      const press = row.getByRole('button').first();
      await expect(press).toHaveAttribute('aria-expanded', 'false');
      await press.click();
      await expect(press).toHaveAttribute('aria-expanded', 'true');
      await expect(output.locator('pre')).toHaveText('first line\nlast line');
      await expect(sideColumn(h.page), 'no panel opens for it').toHaveCount(0);
      await output.getByRole('button', { name: 'Open all of it', exact: true }).click();
      await expect.poll(async () => (await h.log())?.path).toBe(AGENTS_STOP_SHELL_TAIL.outputFile);
      await expectCardsStand(h.page, 'the cards stay beside the Log, or behind the line over it');
      await showSessionCards(h.page);
      if (await press.getAttribute('aria-expanded') === 'true') await press.click(); // still open where the column stayed
      await expect(output).toHaveCount(0);
    });

    await pointerAway(h.page);
    const nodes = await Promise.all((['Now', 'Background', 'Environment'] as const).map((name) => sessionCard(h.page, name).elementHandle()));
    for (const n of AGENTS_STOP_SHELL_TAIL.batches) await h.release(n); // the recorded stop's frames: the shell ends
    await expectHeading(card, 'Background', '1 finished', false);
    await expect(row, 'folded').toHaveCount(0);
    expect(await cardTitles(sessionCards(h.page)), 'every card where it was').toEqual(ORDER);
    expect(await Promise.all(nodes.map((node) => node!.evaluate((el) => el.isConnected))), 'the same nodes').toEqual([true, true, true]);
    await cardFold(card).click();
    await card.getByRole('button', { name: '1 finished', exact: true }).click();
    await expect(row, 'what ended opens in place').toContainText(SHELL.description);
    h.expectQuietConsole();
  });

  // A2, the Agents card: two first-level agents, the outer one running the inner one, and a sibling the status lists.
  test('A2: the Agents card opens the agent under a row from its arrow, its sibling keeping its place, a press on a row opens that agent in the panel, and one that ends keeps its row', async ({ maws }) => {
    const h = await Harness.open(maws);
    const { outer, inner } = E7_NESTED_AGENTS;
    await h.load('A', 'pass3/nested-agents', { releaseTo: E7_NESTED_AGENTS.innerStart + 1 });
    await h.agents('patchStatus', 'A', { backgroundTasks: [SIBLING] }); // a second first-level agent, running
    await showSessionCards(h.page);
    const card = sessionCard(h.page, 'Agents');
    const rowsOf = () => card.locator('[data-agent-row]').evaluateAll((rows) => rows.map((row) => `${(row as HTMLElement).dataset.level}:${(row as HTMLElement).dataset.agentRow}`));
    await expectHeading(card, 'Agents', '3 running', true); // every running agent, the nested one too
    await expect(card.locator('[data-agent-row]'), 'first-level agents only').toHaveCount(2);
    const firstLevel = await rowsOf();
    expect([...firstLevel].sort(), 'the two roots, each at the first level').toEqual([`0:${outer}`, `0:${SIBLING.taskId}`].sort());
    await expect(card.locator(`[data-agent-row="${SIBLING.taskId}"] [data-part="under"]`), 'nothing runs under the sibling').toHaveCount(0);
    await expect(sessionCard(h.page, 'Background'), 'no background task runs').toHaveCount(0);
    const outerRow = card.locator(`[data-agent-row="${outer}"]`);
    const title = await outerRow.locator('[data-part="title"]').innerText();
    const disclosure = outerRow.locator('[data-part="under"]');
    const underCount = outerRow.locator('[data-part="under-count"]');
    await expect(underCount).toHaveText('+1');
    await expect(disclosure).toHaveAttribute('aria-expanded', 'false');
    await expect(disclosure).toHaveAccessibleName(`1 agent running under ${title}`);
    await outerRow.locator('[data-part="open"]').focus();
    await h.page.keyboard.press('Tab');
    await expect(disclosure, 'two keyboard stops, the row first').toBeFocused();
    await disclosure.click();
    await expect(card.locator(`[data-agent-row="${inner}"]`), 'the inner agent beneath the row').toHaveAttribute('data-level', '1');
    await expect(disclosure).toHaveAttribute('aria-expanded', 'true');
    await expect(underCount, 'opened: the arrow turned and no count').toHaveCount(0);
    await expect(disclosure).toHaveAccessibleName(`Agents under ${title}`);
    expect(await rowsOf(), 'the inner agent comes in under its row; the sibling keeps its place').toEqual(firstLevel.flatMap((row) => (row === `0:${outer}` ? [row, `1:${inner}`] : [row])));

    await test.step('a press on the nested row opens that agent; the panel shows the same row opened', async () => {
      await card.locator(`[data-agent-row="${inner}"] > [data-part="open"]`).click();
      await expect.poll(async () => (await h.drillIn())?.agentId).toBe(inner);
      await expectCardsStand(h.page, 'the cards stay beside the panel, or behind the line over it');
      await h.agents('back');
      await expect.poll(async () => (await h.agents('tree'))?.filter(({ agentId }) => agentId !== SIBLING.taskId).map(({ agentId, depth, under }) => ({ agentId, depth, under }))).toEqual([
        { agentId: outer, depth: 0, under: { count: '', expanded: true } },
        { agentId: inner, depth: 1, under: null },
      ]);
      expect((await h.subagents())!.headings, 'the card\'s number').toEqual(['Running 3']);
    });

    await showSessionCards(h.page);
    await pointerAway(h.page);
    const whole = await rowsOf();
    expect([...whole].sort(), 'the branch is open still').toEqual([...firstLevel, `1:${inner}`].sort());
    const stateOf = (agentId: string) => card.locator(`[data-agent-row="${agentId}"]`).getAttribute('data-state');
    await h.agents('releaseThrough', 'A', E7_NESTED_AGENTS.innerFinish);
    await expectHeading(card, 'Agents', '2 running · 1 done', true);
    expect([await stateOf(outer), await stateOf(inner), await rowsOf()], 'one that ends keeps its row, its mark alone changed').toEqual(['running', 'done', whole]);
    await h.agents('releaseThrough', 'A', E7_NESTED_AGENTS.outerFinish);
    await expectHeading(card, 'Agents', '1 running · 2 done', true);
    expect([await stateOf(outer), await rowsOf()]).toEqual(['done', whole]);
    await h.agents('patchStatus', 'A', exitAt('2026-10-01T10:00:00.000Z')); // the sibling ends with the process
    await expectHeading(card, 'Agents', '3 done', false);
    await expect(card.locator('[data-agent-row]'), 'folded after the last agent').toHaveCount(0);
    h.expectQuietConsole();
  });
  // The UX wave's U8b end

  test('both themes use tokens only', async ({ maws }) => {
    test.setTimeout(120_000);
    const h = await Harness.open(maws);
    const views: [string, () => Promise<void>][] = [
      [
        'the lists with an agent whose approval is needed', // the UX wave's U8b: on its row, where the badge was
        async () => {
          await h.load('A', 'events/panel-child', { releaseTo: PANEL_CHILD_TAIL.first });
          for (const count of PANEL_CHILD_TAIL.batches) await h.release(count);
          await h.open('subagents'); // `open` with no params shows the lists
          await expect.poll(async () => (await h.subagents())?.agents.some((row) => row.waiting)).toBe(true);
        },
      ],
      [
        'the lists with a nested row',
        async () => {
          await h.load('A', 'pass3/nested-agents');
          await h.agents('fixtureFs', 'nested-agents-sidecars');
          await h.open('subagents');
          await h.expandDone(); // E7: both finished, under Done
          await h.openUnder(E7_NESTED_AGENTS.outer); // the UX wave's U8b: the inner one beneath its row
          await expect.poll(async () => {
            const view = await h.subagents();
            return [...(view?.agents ?? []), ...(view?.done ?? [])].some((row) => row.depth === 1);
          }).toBe(true);
        },
      ],
      [
        'the drill-in with the pending line',
        async () => {
          await h.load('A', 'events/agents-relay', { releaseTo: AGENTS_RELAY_TAIL.first });
          await h.agents('patchStatus', 'A', { turn: null });
          await h.open('subagents');
          await h.agents('clickRow', AGENTS_RELAY_TAIL.agentId);
          await h.agents('typeRelay', AGENTS_RELAY_TAIL.text);
          await h.agents('sendRelay');
          await expect.poll(async () => (await h.drillIn())?.relay.pending).toMatch(/^Asked /);
        },
      ],
      [
        'a workflow card mid-run with stopping… and the checklist',
        async () => {
          await h.load('A', 'events/agents-stop-workflow', { releaseTo: AGENTS_STOP_WORKFLOW_TAIL.progress.releaseTo });
          for (const n of AGENTS_STOP_WORKFLOW_TAIL.progress.frames.slice(0, 2)) await h.release(n);
          await h.agents('fakeFs', { tasks: { 'theme-list': [{ id: '1', subject: 'Scan the themes', description: '', status: 'in_progress', activeForm: 'Scanning the themes', blocks: [], blockedBy: [] }] } });
          await h.agents('patchStatus', 'A', { backgroundTasks: [WORKFLOW], taskListId: 'theme-list' });
          await h.open('background');
          await h.agents('stop', WORKFLOW.taskId);
          await expect.poll(async () => (await h.background())?.workflows[0]?.stopping).toBe(true);
          await expect.poll(async () => (await h.background())?.tasks.rows).toEqual(['Scanning the themes']);
        },
      ],
      [
        'the workflow widget mid-run', // E7
        async () => {
          await h.load('A', 'events/agents-stop-workflow', { releaseTo: AGENTS_STOP_WORKFLOW_TAIL.progress.releaseTo });
          for (const n of AGENTS_STOP_WORKFLOW_TAIL.progress.frames.slice(0, 2)) await h.release(n);
          await h.open('background');
          await surface(h.page, 'background').locator(`[data-workflow="${WORKFLOW.taskId}"] h4 button`).click();
          await expect.poll(async () => (await h.agents('widget'))?.agents.map((row) => row.label)).toEqual(['alpha', 'beta']);
        },
      ],
      [
        'the drill-in with its composer disabled',
        async () => {
          await h.load('A', 'events/agents-relay', { releaseTo: AGENTS_RELAY_TAIL.first });
          for (const n of AGENTS_RELAY_TAIL.batches) await h.release(n);
          await h.open('subagents');
          await h.agents('clickRow', AGENTS_RELAY_TAIL.foregroundAgentId);
          await expect.poll(async () => (await h.drillIn())?.relay.disabled).toMatch(/is waiting on this agent/);
        },
      ],
      [
        'a shell row',
        async () => {
          await h.load('A', 'events/agents-stop-shell', { releaseTo: AGENTS_STOP_SHELL_TAIL.first });
          await h.open('background');
          await expect.poll(async () => (await h.background())?.shells.map((s) => s.output)).toEqual(['enabled']);
        },
      ],
      [
        'a Log tab',
        async () => {
          await h.agents('fakeFs', { spills: { '/private/tmp/claude-501/theme/tasks/theme.output': 'themed output\n'.repeat(200) } });
          await h.panel('addTool', 'log', { params: { path: '/private/tmp/claude-501/theme/tasks/theme.output', title: 'Theme' } });
          await expect.poll(async () => (await h.log())?.pages).toBe(1);
        },
      ],
      // The UX wave's U8b (A2): the card column's two cards for running work.
      [
        'the Agents card with a row opened',
        async () => {
          await h.load('A', 'pass3/nested-agents', { releaseTo: E7_NESTED_AGENTS.innerStart + 1 });
          await showSessionCards(h.page);
          const card = sessionCard(h.page, 'Agents');
          const disclosure = card.locator(`[data-agent-row="${E7_NESTED_AGENTS.outer}"] > [data-part="under"]`);
          if ((await disclosure.getAttribute('aria-expanded')) !== 'true') await disclosure.click();
          await expect(card.locator(`[data-agent-row="${E7_NESTED_AGENTS.inner}"]`)).toBeVisible();
        },
      ],
      [
        'the Background card',
        async () => {
          await h.load('A', 'events/agents-stop-shell', { releaseTo: AGENTS_STOP_SHELL_TAIL.first });
          await showSessionCards(h.page);
          await expect(sessionCard(h.page, 'Background').locator('[data-background-row]')).toHaveCount(1);
        },
      ],
    ];
    for (const theme of ['dark', 'light'] as const) {
      await h.panel('setTheme', theme);
      await expect(h.page.locator('html')).toHaveAttribute('data-theme', theme);
      for (const [name, show] of views) {
        await show();
        expect(await otherThemeColours(h.page), `${theme}: ${name}`).toEqual([]);
      }
    }
    h.expectQuietConsole();
  });
});

// E7 start (M7): the orchestration views end to end (E7 execution document, Interfaces *Harness and e2e*; G1 to G5), over
// the same harness: the run widget live and from disk, the Subagents tree, the rows between sessions (live from M0's
// recorded journal, and from its JSONL through the backfill), the read-only Tasks panel (P-20) and the Scheduled rows
// live, across a resume and disk-only. Each surface is checked in both themes against the other theme's colours, and its
// screenshots go to `MAWS_E7_SHOTS` when that names a directory (the evidence run).
const E7_SHOTS = process.env.MAWS_E7_SHOTS;
const SCHEDULED_FILE = `${DIR_A}/.claude/scheduled_tasks.json`;
const DURABLE_FIXTURE = join(REPO_ROOT, 'spikes/protocol-probe/fixtures/pass3/e7-cron-durable/scheduled_tasks.json');

// Each theme in turn: the other theme's colours absent, and the target's screenshot when shooting; light again after.
async function bothThemes(h: Harness, name: string, target: Locator): Promise<void> {
  for (const theme of ['light', 'dark'] as const) {
    await h.panel('setTheme', theme);
    await expect(h.page.locator('html')).toHaveAttribute('data-theme', theme);
    // polled: a control with a colour transition (the transcript's code-block Copy) reads the old theme's colour until it settles
    await expect.poll(() => otherThemeColours(h.page), `${theme}: ${name}`).toEqual([]);
    if (E7_SHOTS) {
      mkdirSync(E7_SHOTS, { recursive: true });
      await target.screenshot({ path: join(E7_SHOTS, `${name}-${theme}.png`) });
    }
  }
  await h.panel('setTheme', 'light');
}

// The widget as the owner reads it, without its clock: what a live replay and the disk snapshot must agree on.
const widgetFacts = (view: Awaited<ReturnType<AgentsHarnessApi['widget']>>) =>
  view && { header: view.header, phases: view.phases.map(({ title, count }) => ({ title, count })), agents: view.agents.map(({ label, model, state, tokens, openable }) => ({ label, model, state, tokens, openable })) };

// A derived fixture's events, as far as the cases read them (their kind, tool use and time).
const fixtureEvents = (name: string) =>
  readFileSync(join(REPO_ROOT, `test/fixtures/transcript/events/${name}.events.jsonl`), 'utf8').trim().split('\n').map((line) => JSON.parse(line) as { kind: string; toolUseId?: string; at: string });
// A tool use's time in the derived cron fixture (a job's `createdAt` is its call's).
const callAt = (toolUseId: string): number => Date.parse(fixtureEvents('agents-cron').find((event) => event.kind === 'tool.use' && event.toolUseId === toolUseId)!.at);
// A job's next run as the row reads it relative to `now`: a recurring job's next match from now, a one-shot's single
// fire after its call (null once that is past: the row is gone).
function nextIn(job: { cron: string; toolUseId: string }, recurring: boolean, now: number): string | null {
  const next = nextCronMatch(parseCron(job.cron)!, recurring ? now : callAt(job.toolUseId));
  return next === null || next < now ? null : formatIn(next - now);
}

test.describe('E7: the orchestration views', () => {
  test.use({ mawsEnv: HARNESS_ENV });
  test.beforeAll(() => mkdirSync(DIR_A, { recursive: true }));
  // The E7 recordings name cron times in their machine's zone, America/Los_Angeles (e7-cron's `timezone`): G5's one-shot
  // "15 4 6 10 *" fires three minutes after its creation there, and a year on in UTC, never spent. This process and every
  // app it launches (launchEnvironment passes TZ on) read the recordings in that zone, whatever this machine's.
  const zone = process.env.TZ;
  test.beforeAll(() => void (process.env.TZ = 'America/Los_Angeles'));
  test.afterAll(() => {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  });

  test('G1: a workflow run opens from its surface into its widget, and the disk-only ref opens the same widget', async ({ maws }) => {
    const h = await Harness.open(maws);
    const { progress } = AGENTS_STOP_WORKFLOW_TAIL;
    await h.load('A', 'events/agents-stop-workflow', { releaseTo: progress.releaseTo });
    for (const n of progress.frames) await h.release(n); // the recorded run through its last progress frame: Echo 2/2
    await h.open('background');
    await expect.poll(async () => (await h.background())?.workflows.map((card) => card.taskId)).toEqual([WORKFLOW.taskId]);
    await surface(h.page, 'background').locator(`[data-workflow="${WORKFLOW.taskId}"] h4 button`).click(); // the card's title
    const widget = () => h.agents('widget');
    await expect.poll(async () => (await widget())?.taskId).toBe(WORKFLOW.taskId);
    const live = (await widget())!;
    expect(live.phases).toEqual([
      { title: 'All phases', count: '', state: '', selected: false },
      { title: 'Echo', count: '2/2', state: 'done', selected: true }, // no phase runs: the last one
    ]);
    expect(live.agents.map((row) => [row.label, row.tokens, row.time, row.openable])).toEqual([
      ['alpha', '8.9k', '1s', true],
      ['beta', '8.9k', '1s', true],
    ]);
    await h.agents('selectPhase', 0);
    await expect.poll(async () => (await widget())?.phases.map((phase) => phase.selected)).toEqual([true, false]);
    expect((await widget())!.agents.map((row) => row.label)).toEqual(['alpha', 'beta']);
    await h.agents('selectPhase', 1);
    // read as the run was then: the clock a moment after its last progress frame (the replay's own times are days old)
    const lastFrame = fixtureEvents('agents-stop-workflow').findLast((event) => event.kind === 'workflow.progress')!;
    await h.agents('setClock', new Date(Date.parse(lastFrame.at) + 2_000).toISOString());
    await bothThemes(h, 'g1-widget', h.region);
    const liveFacts = widgetFacts(await widget());
    // the transcript's workflow ref, on the live session, opens the same widget
    await hideSideColumn(h.page);
    await h.agents('clickTranscriptSubagent', 1);
    await expect(surface(h.page, 'background')).toBeVisible();
    await expect.poll(async () => widgetFacts(await widget()), 'the ref opens the run it names').toEqual(liveFacts);

    await test.step('the transcript’s workflow ref on a disk-only session opens the same widget, its agents their transcripts', async () => {
      await h.load('A', 'pass2/workflow'); // the same run recorded live: its Workflow call names the run's ids
      await h.agents('clearStatus', 'A');
      await h.agents('fixtureFs', 'workflow-disk');
      await hideSideColumn(h.page);
      await h.agents('clickTranscriptSubagent', 1); // the workflow ref
      await expect(surface(h.page, 'background')).toBeVisible();
      await expect.poll(async () => widgetFacts(await widget()), 'the disk snapshot reads as the live frames did').toEqual(liveFacts);
      await h.region.locator('[data-view="run"] tbody tr').filter({ hasText: 'alpha' }).getByRole('button').click();
      await expect(surface(h.page, 'subagents')).toBeVisible();
      await expect.poll(async () => (await h.drillIn())?.relay.disabled).toBe('Known only from disk');
    });
    h.expectQuietConsole();
  });

  // The UX wave's U8b (M7 decision 4): first-level rows only, a row's `(+N)` and arrow showing what is under it one level
  // at a time; under an opened parent that runs, its finished children fold into `Done · N` as E7 drew them.
  test('G2: the Subagents tree opens the inner agent from its parent\'s (+1), folds it once done, and lists the finished root under Done', async ({ maws }) => {
    const h = await Harness.open(maws);
    const { outer, inner } = E7_NESTED_AGENTS;
    const tree = async () => (await h.agents('tree'))?.map(({ kind, agentId, depth, count, expanded, section, under }) => ({ kind, agentId, depth, count, expanded, section, under }));
    const row = (agentId: string, depth: number, section: 'running' | 'done', under: { count: string; expanded: boolean } | null) => ({ kind: 'agent', agentId, depth, count: null, expanded: null, section, under });
    await h.load('A', 'pass3/nested-agents', { releaseTo: E7_NESTED_AGENTS.innerStart + 1 });
    await h.open('subagents');
    await expect.poll(tree, 'running: the outer agent alone, (+1) for the inner one under it').toEqual([row(outer, 0, 'running', { count: '(+1)', expanded: false })]);
    expect((await h.subagents())!.headings, 'every running agent, the nested one too').toEqual(['Running 2']);
    await h.agents('toggleUnder', outer);
    await expect.poll(tree, 'opened: the inner agent at depth 1, the arrow turned and no count').toEqual([
      row(outer, 0, 'running', { count: '', expanded: true }),
      row(inner, 1, 'running', null),
    ]);

    await h.agents('releaseThrough', 'A', E7_NESTED_AGENTS.innerFinish);
    await expect.poll(tree, 'the finished inner agent folds under the running outer').toEqual([
      row(outer, 0, 'running', { count: '', expanded: true }),
      { kind: 'done-fold', agentId: outer, depth: 1, count: 1, expanded: false, section: 'running', under: null },
    ]);
    expect((await h.subagents())!.headings).toEqual(['Running 1']);
    await h.agents('setClock', new Date(Date.parse(E7_NESTED_AGENTS.innerFinishAt) + 3_000).toISOString()); // the run's own time
    await h.agents('toggleFold', outer);
    await expect.poll(tree).toEqual([
      row(outer, 0, 'running', { count: '', expanded: true }),
      { kind: 'done-fold', agentId: outer, depth: 1, count: 1, expanded: true, section: 'running', under: null },
      row(inner, 1, 'running', null),
    ]);
    await bothThemes(h, 'g2-tree', h.region);

    await h.agents('releaseThrough', 'A', E7_NESTED_AGENTS.outerFinish);
    await expect.poll(async () => (await h.subagents())?.headings, 'both finished: Done counts the one first-level agent').toEqual(['Done 1']);
    expect(await tree(), 'Done is collapsed by default').toEqual([]);
    await h.expandDone();
    await expect.poll(tree, 'the root still open lists its finished child beneath it').toEqual([
      row(outer, 0, 'done', { count: '', expanded: true }),
      row(inner, 1, 'done', null),
    ]);
    await h.agents('clickRow', inner);
    await expect.poll(async () => (await h.drillIn())?.agentId).toBe(inner);
    h.expectQuietConsole();
  });

  test('G3: a message from another session draws with its sender, the listing as lists, and Reply walks to sent', async ({ maws }) => {
    const h = await Harness.open(maws);
    const { address, name, text } = E7_PEER_A;
    const peerRows = () => h.agents('peerRows');
    const expandAll = () => h.page.evaluate(() => (window as unknown as HarnessWindow).__maws_harness!.panel!.transcript('A').expandAll());
    // UX wave U3 (O-12): one line, `@<name>: <preview>`, its lead an arrow (the word cut, T73: "Message from" and "Sent to"
    // are its accessible lead alone); the sender reads `@name`
    const inbound = (preview: string) => ({ kind: 'message', direction: 'inbound', who: `@${name}`, owners: null, address, preview, result: null, resultText: null });
    const outbound = (to: string, preview: string, result: string) => ({ kind: 'message', direction: 'outbound', who: `@${name}`, address: to, preview, result });
    await h.load('A', 'pass3/e7-peer-a', { releaseTo: E7_PEER_A.replyFrom });
    await h.agents('patchStatus', 'A', { turn: null });

    // UX wave U3 (O-12): the message from another session folds with its turn, as the listing and the agent's own send do
    await test.step('closed turns fold the message from another session with the listing and the agent’s own send; opened, it has Reply', async () => {
      await expect.poll(async () => (await h.agents('columnTexts')).length, 'the closed turns drawn').toBeGreaterThan(0);
      await expect.poll(peerRows, 'folded: no message line in view').toEqual([]);
      await expandAll();
      await expect.poll(async () => (await peerRows()).length, 'the folded rows shown').toBe(3);
      // the word cut (T81, T82): the listing is one counted line with no self line, folded; opened in place, its sections
      expect((await peerRows())[0]).toEqual({ kind: 'listing', summary: 'Listed 1 agent', open: false, sections: [], notes: [] });
      expect(await h.agents('openListings'), 'one listing opened').toBe(1);
      const rows = await peerRows();
      expect(rows[0]).toMatchObject({ kind: 'listing', summary: 'Listed 1 agent', open: true, sections: [{ heading: 'Peer sessions · 1', rows: [{ name, ref: expect.stringMatching(/^[0-9a-f]+$/), extras: expect.stringMatching(/^interactive · idle · started \d+s ago$/) }] }] });
      expect(rows.slice(1)).toEqual([
        { ...inbound('E7 probe: hello from B'), reply: true, line: null, why: null },
        expect.objectContaining({ ...outbound(name, 'Hello from A — received your probe message.', 'sent'), reply: false, line: null }), // the agent's unasked reply, by B's name
      ]);
      const texts = await h.agents('columnTexts');
      expect(texts.some((line) => line.includes('<cross-session-message')), 'no raw envelope bubble').toBe(false);
    });

    // the word cut (T79): the line is the state, Sending with its time while asked, then Sending, then Sent; what it
    // waits for and how it went are its tooltip and its description
    await test.step('Reply sends the peer relay text as a next steer; the line walks sending, sending, sent, its description asked, replying, replied', async () => {
      await h.agents('reply', 1, text);
      expect((await h.agents('calls')).steer).toEqual([{ appSessionId: 'A', content: relayText({ kind: 'peer', address, name, mode: 'reply' }, text), priority: 'next' }]);
      const line = async () => (await peerRows()).flatMap((row) => (row.kind === 'message' && row.line !== null ? [{ line: row.line, why: row.why }] : []))[0];
      await expect.poll(line).toEqual({ line: expect.stringMatching(/^Sending · \d+s$/), why: `Asked ${SESSION} to reply` });
      await h.agents('releaseThrough', 'A', E7_PEER_A.replySend);
      await expect.poll(line).toEqual({ line: 'Sending', why: `${SESSION} is replying with SendMessage` });
      await h.agents('releaseThrough', 'A', E7_PEER_A.replyResult);
      await expect.poll(line).toEqual({ line: 'Sent', why: `${SESSION} replied with SendMessage` });
      // the evidence: the listing, the message with its Reply walked to replied, and the sends after it
      await expandAll();
      const width = await h.agents('setColumnWidth', 480); // the strip's widest, nearer a session column's width
      await h.agents('scrollColumnTo', 'Listed 1 agent'); // the listing's line (the word cut, T81, T82: no self line)
      await bothThemes(h, 'g3-rows', h.page.locator('[data-agents-harness-transcript]'));
      await h.agents('setColumnWidth', width);
    });

    await test.step('a mid-turn message draws as the idle one did; a send to nobody reads Not sent with the engine’s reason', async () => {
      await h.agents('releaseThrough', 'A', E7_PEER_A.failureResult);
      await expandAll();
      const rows = (await peerRows()).filter((row) => row.kind === 'message');
      expect(rows.map((row) => row.kind === 'message' && [row.direction, row.who, row.preview, row.result])).toEqual([
        ['inbound', `@${name}`, 'E7 probe: hello from B', null],
        ['outbound', `@${name}`, 'Hello from A — received your probe message.', 'sent'],
        ['outbound', `@${name}`, text, 'sent'], // the owner's reply, to the envelope's address
        ['inbound', `@${name}`, 'E7 probe: second message while you work', null],
        ['outbound', '@nobody-e7', 'E7 probe: nobody', 'failed'],
      ]);
      expect(rows.at(-1)).toMatchObject({ resultText: "No agent named 'nobody-e7' is reachable.\nUse ListAgents to see everyone you can message." });
    });

    await test.step('from its JSONL, on a session not running here: the same rows, Reply tries to start and keeps the text on refusal', async () => {
      await h.load('A', 'events/agents-peer'); // P2-A §5.6: backfilled Reply tries to start; the stub's A has no main index record, so refusal keeps the text.
      await h.agents('clearStatus', 'A');
      await expandAll();
      await h.agents('openListings'); // the word cut (T81): the listing opened in place onto its sections
      await expect.poll(async () => (await peerRows()).map((row) => (row.kind === 'message' ? [row.direction, row.preview, row.result, row.reply] : [row.kind, row.sections.map((s) => s.heading)]))).toEqual([
        ['listing', ['Peer sessions · 1']],
        ['inbound', 'E7 probe: hello from B', null, true],
        ['outbound', 'Hello from A — received your probe message.', 'sent', false],
        ['outbound', text, 'sent', false],
        ['inbound', 'E7 probe: second message while you work', null, true],
        ['outbound', 'E7 probe: nobody', 'failed', false],
      ]);
      await h.agents('reply', 1, text);
      const reply = h.page.locator('[data-agents-harness-transcript] [data-part="peer-composer"]');
      await expect(reply.locator('[data-part="peer-line"][data-failed]')).toHaveText('no session record for A');
      await expect(reply.locator('textarea')).toBeEnabled();
      await expect(reply.locator('textarea')).toHaveValue(text);
      expect((await h.agents('calls')).steer, 'the refused start asks nothing more').toHaveLength(1);
    });

    // P5 O15 M2b (docs/doperpowers/plans/2026-11-10-p5-o15-recomposition.md, §J; Decision Log 20 (b)): the built renderer
    // draws the owners a sminos frame names after the sender; signed out, as the harness is, the names as written.
    await test.step('a sminos frame that names its sender’s owners draws them after the sender; one that names none draws nothing', async () => {
      await h.load('A', 'events/agents-peer-owners');
      await h.agents('clearStatus', 'A');
      await expandAll();
      const inboundOwners = async () => (await peerRows()).flatMap((row) => (row.kind === 'message' && row.direction === 'inbound' ? [[row.who, row.owners, row.preview]] : []));
      await expect.poll(inboundOwners).toEqual([
        [`@${name}`, E7_PEER_OWNERS.label, 'E7 probe: hello from B'],
        [`@${name}`, null, 'E7 probe: second message while you work'],
      ]);
      await h.agents('scrollColumnTo', 'E7 probe: hello from B');
      await bothThemes(h, 'g3-owners', h.page.locator('[data-agents-harness-transcript]'));
    });
    h.expectQuietConsole();
  });

  test('G4: the Tasks surface opens on its target, re-targets the open instance, follows the list, and edits nothing', async ({ maws }) => {
    const h = await Harness.open(maws);
    const task = (id: number, status: 'pending' | 'in_progress' | 'completed') => ({
      id: String(id), subject: `Task ${id}`, description: '', status, blocks: [], blockedBy: [], ...(status === 'in_progress' ? { activeForm: `Working on task ${id}` } : {}),
    });
    const statuses = ['completed', 'completed', 'completed', 'completed', 'in_progress', 'pending', 'pending'] as const;
    await h.agents('fakeFs', { tasks: { 'e7-list': statuses.map((s, i) => task(i + 1, s)) } });
    await h.agents('patchStatus', 'A', { taskListId: 'e7-list' });
    const tasks = () => h.agents('tasks');
    const selected = async () => (await tasks())?.rows.filter((row) => row.selected).map((row) => row.id);

    const first = await h.panel('addTool', 'tasks', { params: { target: '6' } });
    await expect.poll(tasks).toEqual({
      progress: '4/7', label: null, completedToggle: '4 done', note: null, // the word cut (T231, T232)
      rows: [
        { id: '5', subject: 'Working on task 5', status: 'in_progress', selected: false },
        { id: '6', subject: 'Task 6', status: 'pending', selected: true },
        { id: '7', subject: 'Task 7', status: 'pending', selected: false },
      ],
    });
    await expect(h.region.locator('[data-tool="tasks"] [data-part="progress"]').getByRole('img'), 'the bare count named by its meaning').toHaveAccessibleName('4 of 7 completed');
    const second = await h.panel('addTool', 'tasks', { params: { target: '2' } }); // show_pane's second call: the same tab
    expect(second).toBe(first);
    expect(await h.agents('instances', 'tasks')).toEqual([first]);
    await expect.poll(selected, 'a completed target opens the fold').toEqual(['2']);
    expect((await tasks())!.rows.map((row) => row.id)).toEqual(['5', '6', '7', '1', '2', '3', '4']);
    await expect(h.region.locator('[data-tool="tasks"] li[aria-current="true"]')).toBeInViewport();

    const next = [...statuses.map((s, i) => task(i + 1, i === 5 ? 'completed' : s)), task(8, 'pending')];
    await h.agents('pushTasks', 'e7-list', next);
    await expect.poll(async () => (await tasks())?.progress, 'the list follows fs.tasksChanged').toBe('5/8');
    expect((await tasks())!.rows.map((row) => [row.id, row.status])).toEqual([
      ['5', 'in_progress'], ['7', 'pending'], ['8', 'pending'], ['1', 'completed'], ['2', 'completed'], ['3', 'completed'], ['4', 'completed'], ['6', 'completed'],
    ]);
    expect(await selected()).toEqual(['2']);
    const controls = h.region.locator('[data-tool="tasks"]').locator('button, input, textarea, select, [role="menu"]');
    await expect(controls, 'read-only: the fold toggle is its one control').toHaveCount(1);
    await bothThemes(h, 'g4-tasks', h.region);
    expect(existsSync(join(homedir(), '.claude', 'tasks', 'e7-list')), 'no task file is read or written for real').toBe(false);
    h.expectQuietConsole();
  });

  test('G5: scheduled jobs list with their next run and open their creating turn, live, across the resume and disk-only', async ({ maws }) => {
    const h = await Harness.open(maws);
    const { jobs } = AGENTS_CRON_TAIL;
    const scheduled = () => h.agents('scheduled');
    const cell = (toolUseId: string) => h.page.locator(`[data-agents-harness-transcript] [data-cell-id="cell:${toolUseId}"]`);
    await h.load('A', 'events/agents-cron', { releaseTo: AGENTS_CRON_TAIL.firstTurnEnd + 1 });
    await h.agents('patchStatus', 'A', { turn: null });
    const durable = readFileSync(DURABLE_FIXTURE, 'utf8'); // written by the engine at the third turn's durable CronCreate
    const owner = (JSON.parse(durable) as { tasks: { createdBySessionId: string }[] }).tasks[0].createdBySessionId;
    await h.panel('setSession', 'A', { engineSessionId: owner as never }); // the session whose durable job it is
    await h.open('background');

    await test.step('the first turn’s two session-only jobs, each with its next run', async () => {
      let now = Date.parse('2026-10-06T11:13:00.000Z');
      await h.agents('setClock', new Date(now).toISOString());
      await expect.poll(async () => (await scheduled())?.rows.map((row) => row.id)).toEqual([jobs.tick.id, jobs.oneShot.id].filter((id) => id !== jobs.oneShot.id || nextIn(jobs.oneShot, false, now) !== null));
      const view = (await scheduled())!;
      expect(view.rows[0]).toEqual({
        id: jobs.tick.id, store: 'session', schedule: 'Every 2 minutes', kind: 'recurring · session-only', prompt: 'E7 cron tick', dormant: false, link: true,
        when: expect.stringMatching(new RegExp(`^.+ · ${nextIn(jobs.tick, true, now)} · Expires .+$`)), // the word cut (T224): `14:30 · in 3m`
      });
      if (view.rows[1]) expect(view.rows[1]).toMatchObject({ kind: 'one-shot · session-only', prompt: 'E7 one-shot', when: expect.stringMatching(new RegExp(`^.+ · ${nextIn(jobs.oneShot, false, now)}$`)) });
      now = Date.parse('2026-10-06T11:20:00.000Z');
      await h.agents('setClock', new Date(now).toISOString());
      await expect.poll(async () => (await scheduled())?.rows.find((row) => row.id === jobs.tick.id)?.when).toMatch(new RegExp(`^.+ · ${nextIn(jobs.tick, true, now)} · `));
      await h.agents('openCreatingTurn', jobs.tick.id);
      await expect(cell(jobs.tick.toolUseId), 'the CronCreate cell, scrolled into view').toBeInViewport();
    });

    await test.step('CronDelete removes the job; the later turn’s durable job reads from the file, the session-only one from the transcript', async () => {
      await h.agents('releaseThrough', 'A', AGENTS_CRON_TAIL.deleteResult);
      await expect.poll(async () => (await scheduled())?.rows.map((row) => row.id)).not.toContain(jobs.tick.id);
      await h.agents('releaseThrough', 'A', AGENTS_CRON_TAIL.lastLaunchEnd);
      await h.agents('fakeFs', { files: { [SCHEDULED_FILE]: durable } });
      await expect.poll(async () => (await scheduled())?.rows.map((row) => [row.id, row.store, row.kind, row.schedule, row.link])).toEqual([
        [jobs.durable.id, 'durable-this', 'recurring · durable · this session', 'Every Monday at 9:00 AM', true],
        [jobs.nightly.id, 'session', 'recurring · session-only', 'Every day at 3:00 AM', true],
      ]);
    });

    await test.step('after the resume the session-only job is still listed and still opens its creating turn', async () => {
      await h.agents('releaseThrough', 'A', Number.MAX_SAFE_INTEGER); // e7-cron-resume's launch
      await expect.poll(async () => (await scheduled())?.heading).toBe('Scheduled 2');
      const now = Date.parse('2026-10-06T11:20:00.000Z');
      expect((await scheduled())!.rows.find((row) => row.id === jobs.nightly.id)!.when).toMatch(new RegExp(`^.+ · ${nextIn(jobs.nightly, true, now)} · Expires .+$`));
      await bothThemes(h, 'g5-scheduled', h.region);
      await h.agents('openCreatingTurn', jobs.nightly.id);
      await expect(cell(jobs.nightly.toolUseId)).toBeInViewport();
    });

    await test.step('disk-only: the session-only job resumes with the session; a refused file read says why', async () => {
      await h.agents('clearStatus', 'A');
      await expect.poll(async () => (await scheduled())?.rows.map((row) => [row.id, row.dormant, row.when])).toEqual([
        [jobs.durable.id, false, expect.stringMatching(/^\S.* · in /)], // a next run, `14:30 · in 3m` (T224)
        [jobs.nightly.id, true, expect.stringMatching(/^Resumes with the session/)],
      ]);
      await h.agents('fakeFs', { refusals: { [SCHEDULED_FILE]: 'the harness refused this read' } });
      await expect.poll(async () => (await scheduled())?.error).toBe('Scheduled jobs unavailable: the harness refused this read');
      expect((await scheduled())!.rows.map((row) => row.id), 'the transcript’s job stays').toEqual([jobs.nightly.id]);
    });
    h.expectQuietConsole();
  });
});
// E7 end

// The direct tell (docs/charter.md, Decision Log 2026-11-24): a live launch on the stub engine replaying the shipped mod's
// probe of a running background child, derived for a replay (spikes/protocol-probe/uxwave-tell-replay.mjs; the engine
// host's own run of it is src/engine-host/tell-replay.test.ts). The session's status says `tell` once system/init lists
// the mod's server; the drill-in's box names no parent, its Send writes the host's call the replay holds for, and its
// line reads Sent.
const TELL_REPLAY = 'spikes/protocol-probe/fixtures/uxwave/uxwave-tell-builtin-replay.jsonl';
const TELL_PROMPT = 'Start the child.'; // the recorded first message (the replay plays on at the host's user frame)
const TELL_TYPED = 'Also list the folder'; // the text the replay's host call carries after the tell's line
test('the direct tell: a running background child of a stub-engine session takes a message from its box, which reads Sent', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-tell-')));
  const userData = join(root, 'ud');
  const repo = join(root, 'repo');
  mkdirSync(repo, { recursive: true });
  mkdirSync(userData, { recursive: true });
  // a session C4 files from a transcript in the engine store, so the launch has a record (as e2e/daemon-idle.spec.ts does)
  const engineId = randomUUID();
  const project = join(userData, 'claude-config', 'projects', repo.replace(/[^a-zA-Z0-9]/g, '-'));
  mkdirSync(project, { recursive: true });
  const seeded = { parentUuid: null, isSidechain: false, type: 'user', message: { role: 'user', content: 'direct tell' }, uuid: randomUUID(), timestamp: '2026-11-24T10:00:00.000Z', cwd: repo, sessionId: engineId, version: '2.1.331', userType: 'external' };
  writeFileSync(join(project, `${engineId}.jsonl`), `${JSON.stringify(seeded)}\n`);
  const stub = writeStubEngine(root);
  const agent = readFileSync(join(REPO_ROOT, TELL_REPLAY), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as { frame: { subtype?: string; task_id?: string } }).find((row) => row.frame.subtype === 'task_started')!.frame.task_id!;
  // the app's own window, not the harness page the group's MAWS_HARNESS=1 loads (whose sidebar lists no real project)
  const maws = await launchMaws({ userData, keepConfigHome: true, syntheticEngineBin: stub.bin, env: { MAWS_E2E_ENGINE_BIN: stub.bin, MAWS_HARNESS: '0' } });
  try {
    const { page } = maws;
    let id = '';
    await expect.poll(async () => (id = value(await invoke(page, 'session.list', {})).sessions.find((s) => s.engineSessionId === engineId)?.appId ?? ''), { timeout: 20_000, message: 'the seeded session has a record' }).not.toBe('');
    await stubLaunchReady(page, stub, id, TELL_REPLAY, { cwd: repo });
    value(await invoke(page, 'session.send', { appSessionId: id as never, content: TELL_PROMPT }));
    await expect.poll(async () => value(await invoke(page, 'session.status', { appSessionId: id as never })).tell === true, { timeout: 20_000, message: 'the status says the mod is there' }).toBe(true);
    await (await sidebarRow(page, { appSessionId: id })).click();
    await openSurface(page, 'Agents');
    const panel = page.locator('[data-region="panel"]');
    await panel.locator(`[data-agent-row="${agent}"]`).click();
    const drill = panel.locator('[data-view="agent"]');
    const box = drill.locator('textarea');
    await expect(box).toBeEnabled({ timeout: 15_000 });
    await expect(drill.locator('[data-key-sink="composer"] label')).toHaveText(/^Message /); // no parent named: not `Relay via …`
    await box.fill(TELL_TYPED);
    await drill.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(drill.locator('[data-part="relay-line"]')).toHaveText('Sent', { timeout: 15_000 });
    await expect(box).toHaveValue('');
  } finally {
    await maws.cleanup();
    rmSync(root, { recursive: true, force: true });
  }
});
