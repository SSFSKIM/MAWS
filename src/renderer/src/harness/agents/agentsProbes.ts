// `window.__maws_harness.agents` (C8b execution document, Interfaces *Harness API*): the agent tools read as the panel
// renders them (the selected tab's DOM, so a case asserts what the owner sees) and driven through the controls a click
// reaches; the fake client's disk half; and the column's transcript hand-off.
import type { AgentId } from '@shared/graph/ids';
import type { SubagentEntry } from '@shared/ipc/schema/fs';
import { SubagentMetaSchema, WorkflowSnapshotSchema } from '@shared/wire/store';
import { shownSession, usePanelHost } from '../../panel/host';
import { useLayout } from '../../stores/layout';
import { BACKGROUND_COPY, LOG_COPY, SCHEDULED_COPY, SUBAGENTS_COPY } from '../../tools/agents/copy';
import { setAgentsClock } from '../../tools/agents/subagents/shared'; // E7
import { useTranscriptStore } from '../../transcript';
import { summaryProbes } from '../panel/summaryProbes'; // E7
import { columnHandle, columnSession, columnSource, fake, feed, patchStatus, releaseThrough, reset } from './AgentsHarnessBlock';
import type { AgentsFakeId, AgentsHarnessApi, BackgroundView, LogView, RunWidgetView, ScheduledView, SubagentsView } from './api';

// The fixture directory, raw, as C4's `fs.subagents` and `fs.workflows` would answer it (sizes and times are nominal;
// the lists read neither).
const SIDECARS = import.meta.glob<string>('../../../../../spikes/protocol-probe/fixtures/pass2/workflow-disk/agent-*.meta.json', { query: '?raw', import: 'default' });
const RUNS = import.meta.glob<string>('../../../../../spikes/protocol-probe/fixtures/pass2/workflow-disk/wf_*.json', { query: '?raw', import: 'default' });

const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
const frames = async (n = 2) => {
  for (let i = 0; i < n; i += 1) await frame();
};
const text = (el: Element | null | undefined) => el?.textContent?.trim() ?? '';
// What an element shows: its text without its hidden parts' (a tip's description is a hidden span beside its owner,
// ui/tip.tsx, so a row whose part carries a tip reads it as drawn).
const shownText = (el: Element | null | undefined) => {
  if (!el) return '';
  const copy = el.cloneNode(true) as Element;
  for (const hidden of copy.querySelectorAll('[hidden]')) hidden.remove();
  return text(copy);
};
// A run's ended state (`RunBadge`): its word, or the word naming its mark (the word cut, T213: completed is a check named
// "completed")
const runStatus = (el: Element | null) => (el?.getAttribute('role') === 'img' ? (el.getAttribute('aria-label') ?? '') : text(el));

// ---- where things are ------------------------------------------------------------------------------------------------------

const region = () => document.querySelector<HTMLElement>('[data-region="panel"]');

// The selected panel tab of the shown session (or the no-session selection), by its id.
function selectedTab(): string | null {
  const layout = useLayout.getState();
  const shown = shownSession();
  const active = shown ? (layout.panelBySession.get(shown)?.activeTabId ?? null) : layout.panelActiveNoSession;
  return layout.effectivePanelTabs(shown).find((t) => t.id === active)?.id ?? null;
}
const bodyOf = (toolId: string) => region()?.querySelector<HTMLElement>(`[data-surface="${CSS.escape(toolId)}"] [role="tabpanel"]`) ?? null;

// A greyed button: disabled, or `aria-disabled`, which keeps Tab for its reason's tip and swallows its press (board ticket 815)
const unavailable = (button: HTMLButtonElement) => button.disabled || button.getAttribute('aria-disabled') === 'true';
const enabled = (button: HTMLButtonElement | null) => button !== null && !unavailable(button);

function click(el: Element | null | undefined, what: string): void {
  if (!(el instanceof HTMLElement)) throw new Error(`agents: no ${what}`);
  if (el instanceof HTMLButtonElement && unavailable(el)) throw new Error(`agents: ${what} is disabled`);
  el.click();
}
// by its text, or by its accessible name where the word cut made its word a glyph (Open creating turn, T222)
const buttonNamed = (root: ParentNode | null | undefined, name: string) => [...(root?.querySelectorAll('button') ?? [])].find((b) => text(b) === name || b.getAttribute('aria-label') === name) ?? null;

// ---- Subagents -------------------------------------------------------------------------------------------------------------

function subagents(): SubagentsView | null {
  const body = bodyOf('subagents');
  if (!body) return null;
  const agent = body.querySelector<HTMLElement>('[data-view="agent"]');
  const agents = [...body.querySelectorAll<HTMLElement>('section[data-section="running"] [data-agent-row]')].map((row) => ({ agentId: row.dataset.agentRow!, waiting: row.dataset.waiting !== undefined }));
  if (!agent) return { agents, drillIn: null };
  const box = agent.querySelector('textarea');
  return {
    agents,
    drillIn: {
      header: text(agent.querySelector('h2')),
      relay: { disabled: box?.disabled || box?.readOnly ? box.placeholder : null }, // greyed: disabled, or read-only keeping Tab for its tip (board ticket 815)
    },
  };
}

// ---- Background tasks ------------------------------------------------------------------------------------------------------

const errorOf = (root: Element) => [...root.querySelectorAll('p')].map(text).find((line) => line.startsWith("Couldn't stop it:")) ?? null;
const stoppingIn = (root: Element) => buttonNamed(root, BACKGROUND_COPY.stopping) !== null;

function background(): BackgroundView | null {
  const body = bodyOf('background');
  if (!body) return null;
  const tasks = body.querySelector('section[data-section="tasks"]');
  const earlier = [...(tasks?.querySelectorAll('button') ?? [])].map(text).find((t) => /^\d+ done$/.test(t)); // `4 done` (the word cut, T231)
  const notes = [...(tasks?.querySelectorAll(':scope > p') ?? [])].map(text);
  return {
    workflows: [...body.querySelectorAll<HTMLElement>('[data-workflow]')].map((card) => ({
      taskId: card.dataset.workflow!,
      title: text(card.querySelector('h4')),
      line: text(card.querySelector('[data-part="line"]')),
      status: runStatus(card.querySelector('[data-part="status"]')),
      summary: text(card.querySelector('[data-part="summary"]')),
      stopping: stoppingIn(card),
      error: errorOf(card),
    })),
    shells: [...body.querySelectorAll<HTMLElement>('[data-shell]')].map((row) => ({
      taskId: row.dataset.shell!,
      line: text(row.querySelector('[data-part="line"]')),
      output: enabled(buttonNamed(row, BACKGROUND_COPY.output)) ? 'enabled' : 'disabled',
      stopping: stoppingIn(row),
      error: errorOf(row),
    })),
    monitors: [...body.querySelectorAll<HTMLElement>('[data-monitor]')].map((row) => ({ taskId: row.dataset.monitor!, line: text(row.querySelector('[data-part="line"]')) })),
    others: [...body.querySelectorAll<HTMLElement>('[data-other]')].map((row) => ({ taskId: row.dataset.other!, line: text(row.querySelector('[data-part="line"]')) })), // the UX wave's U8b
    tasks: {
      heading: text(tasks?.querySelector('h3 button')),
      label: tasks?.querySelector('[data-part="label"]') ? text(tasks.querySelector('[data-part="label"]')) : null,
      rows: [...(tasks?.querySelectorAll('[data-task]') ?? [])].map(text),
      earlier: earlier ? Number(earlier.split(' ')[0]) : 0,
      unavailable: notes.find((note) => note.startsWith('Steps unavailable')) ?? null,
    },
    notes: [...body.querySelectorAll('p')].filter((p) => !body.contains(p.parentElement?.closest('section, article, [data-shell], [data-monitor], [data-view="run"]') ?? null)).map(text),
    headings: [...body.querySelectorAll('section[data-section] h3 > button')].map(text),
  };
}

// E7: the run's widget, when the selected Background tasks tab shows one.
function widget(): RunWidgetView | null {
  const root = bodyOf('background')?.querySelector<HTMLElement>('[data-view="run"]');
  if (!root) return null;
  const header = root.querySelector('header');
  const cell = (tr: Element, part: string) => text(tr.querySelector(`[data-part="${part}"]`));
  return {
    taskId: root.dataset.run ?? '',
    header: text(root.querySelector('h2')),
    line: text(root.querySelector('[data-part="line"]')),
    status: runStatus(root.querySelector('[data-part="status"]')),
    phases: [...root.querySelectorAll<HTMLElement>('[role="option"]')].map((option) => ({
      title: text(option.querySelector('[data-part="title"]')),
      count: text(option.querySelector('[data-part="count"]')),
      state: option.dataset.state ?? '',
      selected: option.getAttribute('aria-selected') === 'true',
    })),
    agents: [...root.querySelectorAll('tbody tr')].map((tr) => ({
      label: cell(tr, 'agent-label'),
      model: cell(tr, 'model'),
      state: cell(tr, 'state'),
      time: cell(tr, 'time'),
      tokens: cell(tr, 'tokens'),
      openable: tr.querySelector('[data-part="label"] button') !== null,
    })),
    note: [...root.querySelectorAll('p')].filter((p) => !header?.contains(p)).map(text)[0] ?? null,
    stopping: header ? stoppingIn(header) : false,
    error: header ? errorOf(header) : null,
  };
}

// ---- E7 (M7): the Scheduled rows ---------------------------------------------------------------------------------------------

function scheduled(): ScheduledView | null {
  const body = bodyOf('background');
  if (!body || body.querySelector('[data-view="run"]')) return null;
  const section = body.querySelector<HTMLElement>('section[data-section="scheduled"]');
  if (!section) return { heading: null, rows: [], error: null };
  // a part read as drawn: a tip's description, a hidden node, is no part of what it shows
  const part = (row: Element, name: string) => shownText(row.querySelector(`[data-part="${name}"]`));
  return {
    heading: text(section.querySelector('h3 button')),
    rows: [...section.querySelectorAll<HTMLElement>('[data-scheduled]')].map((row) => ({
      id: row.dataset.scheduled!,
      store: row.dataset.store!,
      schedule: part(row, 'schedule'),
      kind: part(row, 'kind'),
      prompt: part(row, 'prompt'),
      when: part(row, 'when'),
      dormant: part(row, 'when').startsWith(SCHEDULED_COPY.dormant),
      link: buttonNamed(row, SCHEDULED_COPY.openTurn) !== null,
    })),
    error: [...section.querySelectorAll('p')].map(text).find((line) => line.startsWith(SCHEDULED_COPY.unavailable(''))) ?? null,
  };
}

// A disk-only session: the status gone (C3's live status is what makes a session live here), the task graph started over.
function clearStatus(id: AgentsFakeId): void {
  summaryProbes.setStatus(id, null);
  reset(id);
}

// ---- Log -------------------------------------------------------------------------------------------------------------------

function log(): LogView | null {
  const tab = selectedTab();
  const body = bodyOf('log');
  if (!tab || !body) return null;
  const suffix = usePanelHost.getState().titles[tab];
  const pages = [...body.querySelectorAll<HTMLElement>('pre[data-log-page]')];
  const shown = body.querySelector('[data-log]');
  const refused = [...body.querySelectorAll('p')].map(text).find((line) => line.startsWith('Refused:')) ?? null;
  return {
    title: suffix ? `${LOG_COPY.title} · ${suffix}` : LOG_COPY.title,
    heading: shown ? text(shown.querySelector('h2')) : null,
    path: shown ? text(shown.querySelector('[data-part="path"]')) : null,
    size: shown?.querySelector('[data-part="size"]') ? text(shown.querySelector('[data-part="size"]')) : null,
    pages: pages.length,
    offsets: pages.map((page) => Number(page.dataset.offset)),
    text: pages.map((page) => page.textContent ?? '').join(''),
    end: [...body.querySelectorAll('span')].some((span) => text(span) === LOG_COPY.endOfFile),
    noFile: shown ? null : text(body.querySelector('p')) || null,
    refused,
  };
}

// ---- actions ---------------------------------------------------------------------------------------------------------------

function agentView(): HTMLElement {
  const agent = bodyOf('subagents')?.querySelector<HTMLElement>('[data-view="agent"]');
  if (!agent) throw new Error('agents: the Subagents drill-in is not shown');
  return agent;
}

async function until(done: () => boolean, what: string, ms = 5_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!done()) {
    if (Date.now() > deadline) throw new Error(`agents: timed out waiting for ${what}`);
    await frame();
  }
}

async function stop(taskId: string): Promise<void> {
  const body = region();
  const row = body?.querySelector(`[data-task-id="${CSS.escape(taskId)}"]`);
  if (row) click(buttonNamed(row, BACKGROUND_COPY.stop), `Stop for ${taskId}`); // a workflow's too (the word cut, T215)
  else {
    click(buttonNamed(agentView(), SUBAGENTS_COPY.stopAgent), 'Stop agent');
    await frames(1);
    click(buttonNamed(document.querySelector('[data-radix-popper-content-wrapper]'), SUBAGENTS_COPY.stopConfirmYes), 'the Stop confirmation');
  }
  await frames(1);
  await fake.idle();
  await frames();
}

// ---- the column's transcript -------------------------------------------------------------------------------------------------

const column = () => document.querySelector<HTMLElement>('[data-agents-harness-transcript]');

async function clickTranscriptSubagent(n: number): Promise<void> {
  const session = columnSession();
  if (!session) throw new Error('agents: nothing fed yet');
  // C6's Transcript loads lazily (its first render is a tick after mount), and the subagent rows sit in the turns' work
  // areas: expanded, then waited for.
  await until(() => columnHandle.current !== null, 'the column’s transcript to mount');
  useTranscriptStore.getState().expandAll(columnSource(session).key!);
  // an agent opens by its name; several that have all ended are a closed list, opened first (it is its own disclosure)
  const controls = () => [...(column()?.querySelectorAll('.transcript-subagent button.transcript-name-link') ?? [])];
  await until(() => {
    for (const list of column()?.querySelectorAll<HTMLElement>('.transcript-subagent > .transcript-run-line[aria-expanded="false"]') ?? []) list.click();
    return controls().length >= n;
  }, `transcript agent control ${n}`);
  click(controls()[n - 1], `transcript agent control ${n}`);
}

// ---- disk --------------------------------------------------------------------------------------------------------------------

async function fixtureFs(): Promise<void> {
  const runs = await Promise.all(Object.values(RUNS).map(async (load) => WorkflowSnapshotSchema.parse(JSON.parse(await load()))));
  const runId = runs[0]?.runId ?? null; // its agents are that run's (C4 lists them under subagents/workflows/<runId>/)
  const sidecars: SubagentEntry[] = await Promise.all(
    Object.entries(SIDECARS).map(async ([path, load]) => {
      const agentId = path.slice(path.lastIndexOf('/agent-') + '/agent-'.length, -'.meta.json'.length) as AgentId;
      const meta = SubagentMetaSchema.parse(JSON.parse(await load()));
      return { agentId, meta, transcriptPath: path.replace(/\.meta\.json$/, '.jsonl'), size: 100, mtimeMs: 1_790_000_000_000, runId };
    }),
  );
  fake.fakeFs({ sidecars, runs: runs.map((snapshot) => ({ runId: snapshot.runId, snapshot, journal: [] })) });
  await frames();
}

// ---- the surface -------------------------------------------------------------------------------------------------------------

export const agentsProbes: AgentsHarnessApi = {
  feed,
  fakeFs: (data) => fake.fakeFs(data),
  fixtureFs,
  patchStatus,
  async releaseThrough(id, seq) {
    const n = releaseThrough(id, seq);
    await frames();
    return n;
  },
  answerStop: (taskId, outcome) => fake.answerStop(taskId, outcome),
  subagents,
  background,
  widget, // E7
  log,
  // E7 start (M7)
  scheduled,
  setClock: (iso) => setAgentsClock(iso === null ? null : Date.parse(iso)),
  clearStatus,
  // the UX wave's U8b start (M7)
  toggleSection: (tool, section) => click(bodyOf(tool)?.querySelector(`section[data-section="${CSS.escape(section)}"] h3 button`), `the ${section} heading of ${tool}`),
  // the UX wave's U8b end
  openCreatingTurn: (id) => click(buttonNamed(bodyOf('background')?.querySelector(`[data-scheduled="${CSS.escape(id)}"]`), SCHEDULED_COPY.openTurn), `Open creating turn of ${id}`),
  // E7 end
  clickRow: (agentId) => click(bodyOf('subagents')?.querySelector(`[data-agent-row="${CSS.escape(agentId)}"] > [data-part="open"]`), `the row of ${agentId}`),
  stop,
  output: (taskId) => click(buttonNamed(region()?.querySelector(`[data-shell="${CSS.escape(taskId)}"]`), BACKGROUND_COPY.output), `Output of ${taskId}`),
  clickTranscriptSubagent,
};
