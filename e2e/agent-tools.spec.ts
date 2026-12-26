// C8b's agent tools end to end (C8b execution document, acceptance item 3), run by `pnpm e2e:agents` over the harness
// build: the `#panel` page under the harness scenario (main knows sessions A and B, so `layout.set` takes their panel
// keys), with C8b's block installed: the real Subagents, Background tasks and Log tools, the fake agent-work client whose
// wire half `agents.feed` binds to the loaded fixture's player, and the column's transcript with the real hand-offs.
// Every frame a case reacts to is in a fixture file (a recorded journal, or a derived one with a recorded pass-3 tail)
// and released through `panel.transcript('A').release(n)` with counts the fixture measures, never guessed. Every case
// that loads a fixture does it through `load` (C8a's `loadTranscript`, then `agents.feed`); `releaseTo` is C8a's, the
// seq of the first event held back. What one component or store decides is its unit suite's; a scene here follows a run,
// an agent or a task across them, and scenes share a launch, the page reloaded (`Harness.again`) between fixtures.
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import type { EngineSessionStatus } from '../src/shared/engine/status';
import type { AgentsHarnessApi } from '../src/renderer/src/harness/agents/api';
import { FAKE_STOP_REFUSAL } from '../src/renderer/src/harness/agents/api';
import type { PanelHarnessApi } from '../src/renderer/src/harness/panel/api';
import { AGENTS_CRON_TAIL, AGENTS_STOP_SHELL_TAIL, AGENTS_STOP_WORKFLOW_TAIL } from '../test/support/agents-fixtures-tail';
import { PANEL_CHILD_TAIL } from '../test/support/panel-child-tail';
import { launchMaws, REPO_ROOT, test, type MawsLaunch } from './support/launch';
import { invoke, value } from './support/c7-replay';
import { sidebarRow } from './support/sidebar';
import { stubLaunchReady, writeStubEngine } from './support/stub-engine';
import { cardHeading, hideSideColumn, hideSurfaces, openSurface, sessionCard, showSessionCards, surface } from './support/shell';
import { FINISHED_TURN_LINE } from './support/turn-line'; // the word cut (T1)

const DIR_A = '/tmp/maws-harness/a'; // session A's directory in the harness scenario
const HARNESS_ENV = { MAWS_HARNESS: '1', MAWS_SESSION_SOURCE: 'stub:test/fixtures/panel/harness-sessions.json' };
const FIRST = { agentId: 'ad286defbc77bc090', title: 'Read and report one.txt content' }; // the first of pass 1's two background agents
// A task as C3's status lists it while it runs (`backgroundTasks`).
type BackgroundTask = EngineSessionStatus['backgroundTasks'][number];
const listed = (taskId: string, taskType: string, description: string) => ({ taskId, taskType, description, ambient: false }) as BackgroundTask & { taskId: string };
const WORKFLOW = listed(AGENTS_STOP_WORKFLOW_TAIL.taskId, 'local_workflow', 'Two echo agents in one phase');
const SHELL = listed(AGENTS_STOP_SHELL_TAIL.taskId, 'local_bash', 'Sleep 30s then write BG_DONE to bg.txt');
// The process's exit, which ends what still runs ("ended with the session"); the shell and the workflow pass3/stop-task's
// recording stopped.
const exitAt = (at: string): Partial<EngineSessionStatus> => ({ process: 'exited', exit: { code: 0, signal: null, reason: 'unknown', at, release: null }, backgroundTasks: [] });
const STOP_TASK = { shell: 'ba3cr5gnx', workflow: 'wkmzd07jp' };
const SCHEDULED_FILE = `${DIR_A}/.claude/scheduled_tasks.json`;
const DURABLE_FIXTURE = join(REPO_ROOT, 'spikes/protocol-probe/fixtures/pass3/e7-cron-durable/scheduled_tasks.json');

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

  // The same launch with its page loaded afresh: no fixture, status, fake disk or clock of the scene before.
  async again(): Promise<Harness> {
    await this.page.reload();
    return Harness.open(this.maws);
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
  // Background's Done unfolded (once it is listed) unless it is open already: it is folded at first (the UX wave's U8b).
  async unfoldDone(): Promise<void> {
    const toggle = surface(this.page, 'background').locator('section[data-section="done"] h3 > button');
    if ((await toggle.getAttribute('aria-expanded')) !== 'true') await this.agents('toggleSection', 'background', 'done');
  }
  // Show the real surface, returning from a drill-in through its own Back control when needed.
  async open(toolId: 'subagents' | 'background'): Promise<void> {
    const name = toolId === 'subagents' ? 'Agents' : 'Background'; // the word cut (T152, T153): the tools' titles
    await hideSurfaces(this.page);
    await openSurface(this.page, name);
    const back = surface(this.page, toolId).getByRole('button', { name: `‹ ${name}`, exact: true });
    if (await back.isVisible()) await back.click();
  }

  expectQuietConsole(): void {
    expect(this.maws.consoleErrors(), 'the console stays free of errors').toEqual([]);
  }
}

// The widget as a person reads it, without its clock: what a live replay and the disk snapshot must agree on.
const widgetFacts = (view: Awaited<ReturnType<AgentsHarnessApi['widget']>>) =>
  view && { header: view.header, phases: view.phases.map(({ title, count }) => ({ title, count })), agents: view.agents.map(({ label, model, state, tokens, openable }) => ({ label, model, state, tokens, openable })) };

test.describe('the #panel harness: the agent tools', () => {
  test.use({ mawsEnv: HARNESS_ENV });
  test.beforeAll(() => mkdirSync(DIR_A, { recursive: true }));

  test('an agent opens from the transcript onto its own, and its permission request waits at that transcript’s end', async ({ maws }) => {
    let h = await Harness.open(maws);
    await test.step('its row in the transcript opens the drill-in over the child source', async () => {
      await h.load('A', 'pass1/subagent');
      await h.agents('clickTranscriptSubagent', 1);
      await expect(surface(h.page, 'subagents')).toBeVisible();
      await expect.poll(async () => (await h.drillIn())?.header).toBe(FIRST.title);
      const body = h.region.locator('[data-view="agent"]');
      await expect(body.getByText('ONE', { exact: true }), 'its answer').toBeVisible();
      // The child's finished turn folds its work, as C6's transcript does anywhere: opened, its Read cell.
      await body.getByRole('button', { name: FINISHED_TURN_LINE }).click(); // the word cut (T1): the turn's line reads its duration first
      await body.getByRole('button', { name: 'Read one.txt', exact: true }).click(); // board ticket 852: its one call, a run of one, opened onto its detail
      await expect(body.locator('.transcript-cell[data-run-of-one] .transcript-cell-detail').first(), 'the child’s Read cell').toBeVisible();
    });

    // UX wave U1b: a request makes no row; the child's prompt is the card at its own transcript's end (the drill-in lists
    // the requests that carry its agent's id), and its call's row, or its run's line, says it waits.
    await test.step('a request of its own marks its row and stands, with its buttons, at its transcript’s end', async () => {
      h = await h.again();
      await h.load('A', 'events/panel-child', { releaseTo: PANEL_CHILD_TAIL.first });
      for (const count of PANEL_CHILD_TAIL.batches) await h.release(count);
      await h.open('subagents');
      await expect.poll(async () => (await h.subagents())?.agents.find((row) => row.agentId === FIRST.agentId)?.waiting, 'the row waits on its approval').toBe(true);
      await h.agents('clickRow', FIRST.agentId);
      const card = h.region.locator('[data-view="agent"] [data-request-end] [data-request-card]');
      await expect(card).toHaveCount(1);
      await expect(card.getByRole('button', { name: 'Deny', exact: true })).toBeVisible();
      await expect(card.getByRole('button', { name: 'Allow once', exact: true })).toBeVisible();
      await expect(h.region.locator('[data-view="agent"]').getByText('Waiting for your approval: run the unit tests').first(), 'the call’s row, or its run’s line, says it waits').toBeVisible();
    });
    h.expectQuietConsole();
  });

  test('a workflow’s widget follows its frames, says why a stop was refused and ends on the next, and opens again from disk', async ({ maws }) => {
    let h = await Harness.open(maws);
    const { progress } = AGENTS_STOP_WORKFLOW_TAIL;
    await h.load('A', 'events/agents-stop-workflow', { releaseTo: progress.releaseTo });
    await h.open('background');
    await expect.poll(async () => (await h.background())?.workflows.find((w) => w.taskId === WORKFLOW.taskId)?.title).toBe(WORKFLOW.description);
    // E7: the card is compact; its phases and agents live in the run's widget.
    await surface(h.page, 'background').locator(`[data-workflow="${WORKFLOW.taskId}"] h4 button`).click();
    const widget = () => h.agents('widget');
    await expect.poll(async () => (await widget())?.header).toBe(WORKFLOW.description);
    expect((await widget())!.phases).toEqual([]);
    await expect(surface(h.page, 'background').locator('[data-view="run"]').getByRole('progressbar', { name: 'Phases arrive with the first progress frame' })).toBeVisible();

    // Per frame (the recorded run's workflow_agent rows): alpha starts, alpha is done (8,861 tokens) while beta runs, beta
    // is done (8,857 tokens).
    const frames = [
      { count: '0/2', tokens: { alpha: '', beta: '' } },
      { count: '1/2', tokens: { alpha: '8.9k', beta: '' } },
      { count: '2/2', tokens: { alpha: '8.9k', beta: '8.9k' } },
    ];
    for (const [i, n] of progress.frames.entries()) {
      await h.release(n);
      await expect
        .poll(async () => (await widget())?.phases, `frame ${i + 1}`)
        .toEqual([expect.objectContaining({ title: 'All phases' }), expect.objectContaining({ title: 'Echo', count: frames[i].count, selected: true })]);
      expect(Object.fromEntries((await widget())!.agents.map((row) => [row.label, row.tokens])), `frame ${i + 1}: tokens`).toEqual(frames[i].tokens);
    }
    const liveFacts = widgetFacts(await widget());

    // As C3's status reads while the run runs, then Stop from the widget, refused once: the run goes on, its Stop with it.
    await h.agents('patchStatus', 'A', { backgroundTasks: [WORKFLOW] });
    await h.agents('answerStop', WORKFLOW.taskId, 'error');
    await h.agents('stop', WORKFLOW.taskId);
    await expect.poll(widget).toMatchObject({ stopping: false, status: '', error: `Couldn't stop it: ${FAKE_STOP_REFUSAL}` });
    await h.agents('answerStop', WORKFLOW.taskId, 'ok');
    await h.agents('stop', WORKFLOW.taskId);
    expect(await widget()).toMatchObject({ stopping: true, error: null });
    // The engine's frames: the snapshot without it, with the status C3 writes from the same frame, then the end.
    await h.release(AGENTS_STOP_WORKFLOW_TAIL.batches[0]);
    await h.agents('patchStatus', 'A', { backgroundTasks: [] });
    await h.release(AGENTS_STOP_WORKFLOW_TAIL.batches[1]);
    await h.release(AGENTS_STOP_WORKFLOW_TAIL.batches[2]);
    await expect.poll(widget).toMatchObject({ stopping: false, status: 'stopped', error: null });

    await test.step('the transcript’s workflow ref on a disk-only session opens the same widget, its agents their transcripts', async () => {
      h = await h.again();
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
      await h.open('background');
      await expect.poll(async () => (await h.background())?.headings, 'the past run is under Done').toEqual(['Done 1 · 1 workflow']);
      expect((await h.background())!.notes).toEqual(['Commands and monitors are known only while this session runs', 'Nothing running']);
    });
    h.expectQuietConsole();
  });

  test('Background: a shell’s output opens from its card and its row and it stops, what ended folds by kind, the steps and the scheduled jobs', async ({ maws }) => {
    test.setTimeout(120_000); // four scenes on one launch
    let h = await Harness.open(maws);
    await test.step('a running shell: its card shows its last output, "Open all of it" and the panel’s Output its Log, and Stop ends it', async () => {
      const { outputFile, taskId } = AGENTS_STOP_SHELL_TAIL;
      await h.load('A', 'events/agents-stop-shell', { releaseTo: AGENTS_STOP_SHELL_TAIL.first }); // the shell runs
      await h.agents('fakeFs', { spills: { [outputFile]: 'first line\nlast line\n' } });
      await showSessionCards(h.page);
      const card = sessionCard(h.page, 'Background');
      await expect(cardHeading(card)).toHaveText('1 running');
      await card.locator(`[data-background-row="${taskId}"]`).getByRole('button').first().click();
      const output = card.locator('[data-part="output"]');
      await expect(output.locator('pre')).toHaveText('first line\nlast line');
      await output.getByRole('button', { name: 'Open all of it', exact: true }).click();
      await expect.poll(async () => (await h.log())?.path).toBe(outputFile);

      await h.open('background');
      await expect.poll(async () => (await h.background())?.shells).toEqual([expect.objectContaining({ taskId, output: 'enabled' })]);
      await h.agents('output', taskId);
      await expect.poll(async () => (await h.log())?.text, 'the Log in view, on its file').toBe('first line\nlast line\n');

      // Stop, as the workflow's: listed while it runs, the absent list beside the tail's snapshot.
      await h.open('background');
      await h.agents('patchStatus', 'A', { backgroundTasks: [SHELL] });
      await h.agents('stop', taskId);
      await h.release(AGENTS_STOP_SHELL_TAIL.batches[0]);
      await h.agents('patchStatus', 'A', { backgroundTasks: [] });
      await h.release(AGENTS_STOP_SHELL_TAIL.batches[1]);
      await h.release(AGENTS_STOP_SHELL_TAIL.batches[2]);
      await expect.poll(async () => (await h.background())?.headings).toEqual(['Done 1 · 1 shell']);
      await h.unfoldDone();
      await expect.poll(async () => (await h.background())?.shells[0]?.line).toMatch(new RegExp(`^${SHELL.description} · stopped `));
    });

    // The UX wave's U8b, A4. pass3/stop-task's recorded session stopped a background shell and a workflow; the engine's
    // background list then names a shell and a monitor while they run, which the process's exit ends, and a shell that
    // still runs.
    await test.step('Running with the running shell on top and one folded Done counted by kind, then Nothing running', async () => {
      h = await h.again();
      await h.load('A', 'pass3/stop-task');
      await h.open('background');
      const view = () => h.background();
      await expect.poll(async () => (await view())?.headings).toEqual(['Done 2 · 1 workflow · 1 shell']);
      const ended = [listed('e2e-shell-ended', 'local_bash', 'A shell the exit ends'), listed('e2e-monitor-ended', 'monitor', 'A monitor the exit ends')];
      const running = listed('e2e-shell-running', 'local_bash', 'A shell still running');
      await h.agents('patchStatus', 'A', { backgroundTasks: ended });
      await h.agents('patchStatus', 'A', exitAt('2026-10-01T10:00:00.000Z'));
      await h.agents('patchStatus', 'A', { process: 'ready', exit: null, backgroundTasks: [running] });
      await expect.poll(async () => (await view())?.headings).toEqual(['Running 1', 'Done 4 · 1 workflow · 2 shells · 1 monitor']);
      expect((await view())!.shells.map((row) => row.taskId), 'Done is folded').toEqual([running.taskId]);
      // At the column's 280 px minimum a running shell's line stays clear of its Output and Stop buttons (a review's finding).
      await h.panel('setWidth', 280);
      await expect.poll(async () => Math.round((await h.region.boundingBox())?.width ?? 0), 'the column at 280 px').toBe(280);
      const row = surface(h.page, 'background').locator(`[data-shell="${running.taskId}"]`);
      const line = (await row.locator('[data-part="line"]').boundingBox())!;
      for (const name of ['Output', 'Stop']) {
        const button = (await row.getByRole('button', { name, exact: true }).boundingBox())!;
        expect(line.x + line.width <= button.x || button.x + button.width <= line.x, `the line clear of ${name}`).toBe(true);
      }
      await h.panel('setWidth', 380);

      await h.agents('patchStatus', 'A', exitAt('2026-10-01T10:05:00.000Z')); // the last one ends with the process
      await expect.poll(async () => (await view())?.headings).toEqual(['Done 5 · 1 workflow · 3 shells · 1 monitor']);
      expect((await view())!.notes).toContain('Nothing running');
      await h.unfoldDone();
      await expect.poll(async () => (await view())?.shells.map((shell) => shell.taskId), 'newest end first').toEqual([running.taskId, ended[0].taskId, STOP_TASK.shell]);
      const shown = (await view())!;
      expect(shown.shells.map((shell) => shell.line)).toEqual([`${running.description} · ended with the session`, `${ended[0].description} · ended with the session`, expect.stringMatching(/ · stopped /)]);
      expect(shown.monitors).toEqual([{ taskId: ended[1].taskId, line: `${ended[1].description} · ended with the session` }]);
      expect(shown.workflows.map((run) => [run.taskId, run.status])).toEqual([[STOP_TASK.workflow, 'stopped']]);
    });

    // The UX wave's U8b (M7 decision 3): headed `Steps`, drawn only while the list holds a task.
    await test.step('the steps: the list the status names, none while it names none, a disk-only session’s own', async () => {
      h = await h.again();
      const task = (id: number, status: 'pending' | 'in_progress' | 'completed') => ({
        id: String(id), subject: `Task ${id}`, description: '', status, blocks: [], blockedBy: [], ...(status === 'in_progress' ? { activeForm: `Working on task ${id}` } : {}),
      });
      await h.agents('fakeFs', { tasks: { 'team-list': [task(1, 'completed'), task(2, 'in_progress'), task(3, 'pending')], 'sess-1': [task(4, 'pending')] } });
      await h.open('background');
      const tasks = async () => (await h.background())?.tasks;
      await h.agents('patchStatus', 'A', { taskListId: 'team-list' });
      await expect.poll(tasks).toMatchObject({ heading: 'Steps', rows: ['Working on task 2', 'Task 3'], earlier: 1 });
      await h.agents('patchStatus', 'A', { taskListId: null });
      await expect.poll(tasks, 'no list known: no Steps section').toMatchObject({ heading: '', rows: [] });
      await h.panel('setStatus', 'A', null);
      await h.panel('setSession', 'A', { engineSessionId: 'sess-1' as never });
      await expect.poll(tasks).toMatchObject({ heading: 'Steps', rows: ['Task 4'] });
    });

    // E7 (G5). The one-shot is left out: whether its time has passed depends on the machine's zone (scheduled.test.ts's).
    await test.step('scheduled jobs: listed with their next run, a deleted one gone, their creating turn opened, live, across the resume and disk-only', async () => {
      h = await h.again();
      const { jobs } = AGENTS_CRON_TAIL;
      const scheduled = () => h.agents('scheduled');
      const rows = async () => (await scheduled())?.rows.filter((row) => row.id !== jobs.oneShot.id);
      await h.load('A', 'events/agents-cron', { releaseTo: AGENTS_CRON_TAIL.firstTurnEnd + 1 });
      await h.agents('patchStatus', 'A', { turn: null });
      const durable = readFileSync(DURABLE_FIXTURE, 'utf8'); // written by the engine at the third turn's durable CronCreate
      const owner = (JSON.parse(durable) as { tasks: { createdBySessionId: string }[] }).tasks[0].createdBySessionId;
      await h.panel('setSession', 'A', { engineSessionId: owner as never }); // the session whose durable job it is
      await h.agents('setClock', '2026-10-06T11:13:00.000Z');
      await h.open('background');
      await expect.poll(rows).toEqual([{
        id: jobs.tick.id, store: 'session', schedule: 'Every 2 minutes', kind: 'recurring · session-only', prompt: 'E7 cron tick', dormant: false, link: true,
        when: expect.stringMatching(/^\S.* · in \S.* · Expires .+$/), // the word cut (T224): `14:30 · in 3m`
      }]);

      await h.agents('releaseThrough', 'A', AGENTS_CRON_TAIL.deleteResult);
      await expect.poll(rows, 'CronDelete removes the job').toEqual([]);
      await h.agents('setClock', '2026-10-06T11:20:00.000Z'); // past the calls the rest of the journal makes
      await h.agents('releaseThrough', 'A', Number.MAX_SAFE_INTEGER); // the later turn's two jobs, then e7-cron-resume's launch
      await h.agents('fakeFs', { files: { [SCHEDULED_FILE]: durable } });
      await expect.poll(async () => (await rows())?.map((row) => [row.id, row.store, row.schedule, row.link]), 'the durable job from the file, the session-only one from the transcript').toEqual([
        [jobs.durable.id, 'durable-this', 'Every Monday at 9:00 AM', true],
        [jobs.nightly.id, 'session', 'Every day at 3:00 AM', true],
      ]);
      await h.agents('openCreatingTurn', jobs.nightly.id);
      await expect(h.page.locator(`[data-agents-harness-transcript] [data-cell-id="cell:${jobs.nightly.toolUseId}"]`), 'the CronCreate cell, scrolled into view').toBeInViewport();

      await h.agents('clearStatus', 'A');
      await expect.poll(async () => (await rows())?.map((row) => [row.id, row.dormant]), 'disk-only: the session-only job resumes with the session').toEqual([
        [jobs.durable.id, false],
        [jobs.nightly.id, true],
      ]);
      await h.agents('fakeFs', { refusals: { [SCHEDULED_FILE]: 'the harness refused this read' } });
      await expect.poll(async () => (await scheduled())?.error).toBe('Scheduled jobs unavailable: the harness refused this read');
      expect((await rows())!.map((row) => row.id), 'the transcript’s job stays').toEqual([jobs.nightly.id]);
    });
    h.expectQuietConsole();
  });
});

// The direct tell (docs/charter.md, Decision Log 2026-11-24): a live launch on the stub engine replaying the shipped mod's
// probe of a running background child, derived for a replay (spikes/protocol-probe/uxwave-tell-replay.mjs). The
// session's status says `tell` once system/init lists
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
