// The `#panel` harness's agent-tool surface, `window.__maws_harness.agents` (C8b execution document, Interfaces
// *Harness API*). Types only, so the e2e project can import them. Every read is of what the panel renders (the DOM of
// the selected tool), so a case asserts what the owner would see; the calls go through the same controls a click does.
// Beyond the document's list: `patchStatus` (the e2e cannot build a whole status), `releaseThrough` (a recorded journal's
// release counts measured from the fixture rather than guessed) and fields the views carry besides the document's
// (`line`, `heading`, `noFile`, `end`).
import type { EngineSessionStatus } from '@shared/engine/status';
import type { SubagentEntry, WorkflowRun } from '@shared/ipc/schema/fs';
import type { PersistedTask } from '@shared/wire/store';

export type AgentsFakeId = 'A' | 'B';

// The Subagents drill-in as shown, null while the lists are.
export interface SubagentsView {
  agents: { agentId: string; waiting: boolean }[]; // the Running section's agent rows
  drillIn: {
    header: string; // the agent's title
    relay: { disabled: string | null };
  } | null;
}

export interface BackgroundView {
  // E7: a card is compact (its per-phase tables live in the widget); `summary` is its one line under the run's line
  workflows: { taskId: string; title: string; line: string; status: string; summary: string; stopping: boolean; error: string | null }[];
  shells: { taskId: string; line: string; output: 'enabled' | 'disabled'; stopping: boolean; error: string | null }[];
  monitors: { taskId: string; line: string }[];
  others: { taskId: string; line: string }[]; // the UX wave's U8b: tasks of another kind
  tasks: { heading: string; label: string | null; rows: string[]; earlier: number; unavailable: string | null };
  notes: string[]; // the disk-only sentence, `Nothing running`, an unavailable read
  headings: string[]; // the UX wave's U8b: `Running N`, `Scheduled N`, `Tasks`, `Done N · …`; a row of a folded section is not read
}

// E7 start: the workflow widget as shown (E7 execution document, Interfaces *Harness and e2e*): the run's header, its
// phase options (`All phases` first, its count and state empty) and the selected phase's agent rows.
export interface RunWidgetView {
  taskId: string;
  header: string;
  line: string;
  status: string;
  phases: { title: string; count: string; state: string; selected: boolean }[];
  agents: { label: string; model: string; state: string; time: string; tokens: string; openable: boolean }[];
  note: string | null; // `Phases arrive with the first progress frame`, `Run not found yet`
  stopping: boolean;
  error: string | null;
}

// M7: Background work's Scheduled rows as shown, in order (durable first).
export interface ScheduledRowView {
  id: string;
  store: string; // `durable-this` | `durable-other` | `session`
  schedule: string; // the schedule in words, or the cron
  kind: string; // `recurring · session-only`, `one-shot · durable · this session`
  prompt: string;
  when: string; // `Next ≈ <time> (<relative>)` with any expiry and last run, or `Resumes with the session`
  dormant: boolean; // greyed: a session-only job of a session not running here
  link: boolean; // `Open creating turn` offered
}
export interface ScheduledView {
  heading: string | null; // `Scheduled N`, null when the section is not shown
  rows: ScheduledRowView[];
  error: string | null; // `Scheduled jobs unavailable: <message>`
}

// E7 end

export interface LogView {
  title: string; // the tab's title as the strip shows it (`Log · <basename>`)
  heading: string | null; // the header's title (the row's description or the cell's label)
  path: string | null;
  size: string | null;
  pages: number;
  offsets: number[]; // the rendered pages' read offsets
  text: string;
  end: boolean; // `End of file` shown
  noFile: string | null; // the "no file reported" (or "not restored") note
  refused: string | null;
}

export interface AgentsHarnessApi {
  // Binds the fake client's wire half to the transcript `panel.loadTranscript(id, fixture)` loaded (call it right after,
  // with the same fixture; the e2e's `load` helper does both), sets the session's status launch to the replayed ids'
  // `journal` (and its background list empty: the fixture's frames are the facts), starts the task graph over, and
  // watches the session. The block's column shows the fed transcript from then on.
  feed(id: AgentsFakeId, fixture: string): Promise<void>;
  // E7: `files` the session's project files by path, `refusals` a `files.read` refusal's message by path (M7)
  fakeFs(data: { sidecars?: SubagentEntry[]; runs?: WorkflowRun[]; tasks?: Record<string, PersistedTask[]>; spills?: Record<string, string>; files?: Record<string, string>; refusals?: Record<string, string> }): void;
  fixtureFs(name: 'workflow-disk'): Promise<void>;
  patchStatus(id: AgentsFakeId, patch: Partial<EngineSessionStatus>): void; // the current status (or A's live one) with the patch
  releaseThrough(id: AgentsFakeId, seq: number): Promise<number>; // the fed fixture's unreleased events through `seq`, as panel.transcript(id).release(n) would; resolves with n
  answerStop(taskId: string, outcome: 'ok' | 'error'): void; // 'error' rejects with FAKE_STOP_REFUSAL's message

  subagents(): SubagentsView | null; // the selected tab's Subagents body, else null
  background(): BackgroundView | null;
  widget(): RunWidgetView | null; // E7: the selected Background work tab's run widget, else null
  log(): LogView | null;
  // E7 start (M7)
  scheduled(): ScheduledView | null; // the selected Background work tab's Scheduled section, else null
  setClock(iso: string | null): void; // the agent tools' clock fixed at `iso` (null: the wall clock again)
  clearStatus(id: AgentsFakeId): void; // a disk-only session: no status, its task graph started over on disk
  toggleSection(tool: 'subagents' | 'background', section: string): void; // the UX wave's U8b: a section's heading, folding or unfolding it
  openCreatingTurn(id: string): void; // the Scheduled row's `Open creating turn`
  // E7 end

  clickRow(agentId: string): void;
  stop(taskId: string): Promise<void>; // a Background row's Stop, or the drill-in's `Stop agent` confirmed; resolves once answered
  output(taskId: string): void;

  clickTranscriptSubagent(n: number): Promise<void>; // the n-th (1-based) agent control of the column's transcript, its turns expanded
}

// The message a stop answered 'error' rejects with (the card reads `Couldn't stop it: <message>`).
export const FAKE_STOP_REFUSAL = 'the harness refused this stop';
