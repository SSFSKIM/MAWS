// A port of sminos's `sminos_jobs.py` `Ledger`, `fold` and `derive`, pinned by test/fixtures/lane-a/dx4-jobs.json.
//
// P5 O9 M5 (docs/doperpowers/plans/2026-10-28-p5-o9-lane-a.md, the Decision Log's derived-jobs entry): a local terminal
// session's background shells and monitors, derived from its transcript rows by the rules sminos's plane derives them by
// (DX4 "Jobs and agent status"), so a session here lists the jobs a remote one lists. UX wave U8d M1
// (docs/doperpowers/plans/2026-11-15-ux-wave-U8d-terminal-subagents.md): its subagents too, each with its status and what
// that rests on, from the rows, the metas, the bridge's agents, the parents' rows and whether the process runs. Pure:
// rows in, in file order, in any batches; the body out. Not ported: `mcp` (answered empty: the MCP widget reads its own
// source), an entry's `file` (the agent file's facts, which nothing here reads), `jobs_body`'s `also`, `view`, `copy` and
// the `output` answer. Beside the rules stand `callAt`, `calledInBackground`, `launched` and `facts`, which change
// nothing derived on their own. Three rules are ahead of sminos's, by ruling (doperpowers issue 504 asks sminos to
// follow): every <task-id> of a notification block is read (R9), the parent rule spares a background agent (N1), and a
// nested agent's end is also read from the main transcript (N7). A fourth is MAWS's own, an agent that waits (below).
// Keep it in step with sminos otherwise (the PROVENANCE note).
//
// An agent that waits. A background agent whose turn is over while a command, a monitor or an agent it started goes on
// has not ended: the engine starts it again when that work ends. The engine tells its parent of the pause with the word
// of an end, `completed`, and says which it is only in the notice's note and summary; or it tells nobody. An ended agent
// also works again when it is sent a message, and what ended it before then says nothing any more. So a word is `alive`
// where it says that the agent waits or was started again, and it replaces an end said before it; and an agent whose own
// transcript stands at a turn's end with work of its own still running waits, though no word says so. It reads
// `running` with `waiting` beside it, which DX4 does not have.
import { createHash } from 'node:crypto';
import type { Job, JobStatus, SubagentOutcome, SubagentSpawn, SubagentStatus } from 'desk-hub/protocol';
import { unescaped } from '@shared/engine/task-notification';
import type { AgentJob, AgentMeta, AgentWaits, BridgeAgent, DerivedAgent } from '@shared/lane-a/agents';

type Row = Record<string, unknown>;

// DX4's one normalization table: raw word → [status, terminal]. A word not in it changes no status and is kept in `raw`.
const TABLE: Record<string, [JobStatus, boolean]> = {
  completed: ['completed', true],
  failed: ['failed', true],
  error: ['failed', true],
  stopped: ['stopped', true],
  killed: ['stopped', true],
  cancelled: ['stopped', true],
  interrupted: ['stopped', true],
  running: ['running', false],
  pending: ['running', false],
};
const LAUNCHED = 'async_launched'; // a background agent's launch: running evidence, never terminal
// The engine's launch texts, which name a launch on a result row with no toolUseResult: the background agent's first
// line (with or without the later parenthetical) then its agentId line, or a fork's whole text.
const LAUNCH_TEXT = /^Async agent launched successfully\.(?: \([^\n]*\))?\nagentId: /;
const FORK_STARTED = 'Fork started — processing in background';
// A monitor's expiry notice: a notification with no <status> whose <event> is the engine's expiry line ends it.
// The engine's notices of an agent that is not over (2.1.296 on; the wording is all there is in a transcript): it stopped
// with work of its own running, by the note (an older engine's summary says `finished` beside it) or by the summary; and
// one that works again after its end, which has no <status>.
const WAITS_NOTE = 'This agent stopped with background work of its own still running.';
const WAITS_SUMMARY = /^Agent "[\s\S]*" is waiting on its own background work$/;
const RESUMED_SUMMARY = /^Agent "[\s\S]*" (?:is working again\b|was resumed by )/;
const WAITS_RESULT = /^This agent has not reported yet: it is waiting on its own background work\b/m; // a waited-for agent's
const HANDBACK = 'SubagentHandback'; // an agent's last call: its turn ends at the call's result, with no text after it
const EXPIRED = 'expired';
const EXPIRY_EVENTS = ['[Monitor expired after ', '[Monitor timed out'];
const NOTIFICATION_PREAMBLE = '[SYSTEM NOTIFICATION - NOT USER INPUT]\n';
const NOTIFICATION = /<task-notification>[\s\S]*?<\/task-notification>/g;
// The engine's queue record (2.1.319), no uuid, in the main loop's transcript: every notification it queues, whichever
// loop it is for, is enqueued there before it is handed over; one for an agent that handed back never is. Only an
// enqueue is read: a `remove` repeats its text.
const QUEUE_RECORD = 'queue-operation';
// The bridge's notes of tasks it stopped (a plugin's TaskStop writes no row), known by their row's whole text.
const TASK_ID = '([A-Za-z0-9_-]{1,64})';
const STOP_NOTE = new RegExp(`^Task ${TASK_ID}, a background task, was stopped from (?:the desk|outside the terminal): it is not running\\.$`);
const INTERRUPT_ORIGINS = ['The interrupt came from the desk.', 'The interrupt came from outside the terminal.'];
const INTERRUPT_STOPPED = new RegExp(`^Task ${TASK_ID}, the Bash command the interrupt moved to the background, was then stopped: it is not running, and no notification will come for it\\.$`);
const INTERRUPT_RUNNING = new RegExp(`^Task ${TASK_ID}, the Bash command the interrupt moved to the background, could not be stopped: it may still be running\\.$`);
const AGENT_CALLS = ['Agent', 'Task'];
const CALLS = [...AGENT_CALLS, 'Bash', 'Monitor', 'TaskStop'];
const ENDED: readonly SubagentStatus[] = ['completed', 'failed', 'stopped', 'exited'];
const SPAWN_FIELDS = ['parentAgentId', 'subagentType', 'description', 'name', 'background', 'model', 'toolUseId'];
const OUTPUT_PATH = /Output is being written to: (\S+)/;

export interface Evidence {
  raw: string;
  at: unknown; // the row's `timestamp`
  summary?: string;
  outputFile?: string;
  expiry?: true;
  alive?: 'waiting' | 'resumed'; // the agent is not over: it waits on work of its own, or was started again
  listed?: true; // the engine's list of tasks after a compaction, where an agent that waits is `completed`
}
// A word as the ledger keeps it: an Agent or Task call's result row is marked `result`, and `background` when its call
// asked for the background (agentOutcome reads both; fold reads neither).
interface Said extends Evidence {
  result?: true;
  background?: true;
  notice?: string; // the digest of the notice that says it
  delivered?: true; // from the row that hands a notice over, not from the queue's record of it
}
export interface Outcome {
  status: JobStatus;
  raw: string;
  at: unknown;
  summary?: string;
  outputFile?: string;
  alive?: Evidence['alive']; // the word it rests on, of an agent that is not over
}

const record = (value: unknown): Row | null => (value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Row) : null);
const str = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);
const word = (raw: string): [JobStatus, boolean] | null => (raw === LAUNCHED ? ['running', false] : Object.hasOwn(TABLE, raw) ? TABLE[raw] : null);

function text(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((b) => record(b)).filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => b!.text as string).join('');
}

function outputPath(content: unknown): string | null {
  const m = OUTPUT_PATH.exec(text(content));
  return m ? str(m[1].endsWith('.') ? m[1].slice(0, -1) : m[1]) : null;
}

function element(prompt: string, name: string): string | null {
  const m = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(prompt);
  return m ? unescaped(m[1].trim()) : null;
}

// Every non-empty element of that name, in order: the engine names several tasks in one block at a resume (R9).
const elements = (prompt: string, name: string): string[] =>
  [...prompt.matchAll(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, 'g'))].map((m) => m[1].trim()).filter((v) => v !== '');

const launchText = (body: string): boolean => body === FORK_STARTED || LAUNCH_TEXT.test(body);

// Each notification a notification's text carries, in order: every whole block, its elements read within it. The
// engine joins the notifications it delivers at once into one row, each block after a blank line (2.1.257 on).
const notifications = (text: string): string[] => text.match(NOTIFICATION) ?? [];

// The notifications' text of an engine queue record that enqueues them, or null: its content, which must start with
// `<task-notification>` (the queue holds a person's prompts and peers' messages too).
function queuedNotice(row: Row): string | null {
  if (row.type !== QUEUE_RECORD || row.operation !== 'enqueue' || typeof row.content !== 'string') return null;
  return row.content.startsWith('<task-notification>') ? row.content : null;
}

// The notification text of a plain user row the engine wrote for its notifications (origin.kind task-notification),
// or null.
function plainNotification(row: Row, content: unknown): string | null {
  if (row.type !== 'user' || record(row.origin)?.kind !== 'task-notification') return null;
  let body = text(content);
  if (body.startsWith(NOTIFICATION_PREAMBLE)) {
    const cut = body.indexOf('\n\n<task-notification>');
    body = cut >= 0 ? body.slice(cut + 2) : '';
  }
  return body.startsWith('<task-notification>') ? body : null;
}

// [task, line] for each task the bridge's note in this plugin's isMeta user row says it stopped.
function stopRecords(row: Row, content: unknown): [string, string][] {
  if (row.type !== 'user' || row.isMeta !== true || record(row.origin)?.kind !== 'plugin') return [];
  const body = text(content);
  const note = STOP_NOTE.exec(body);
  if (note) return [[note[1], body]];
  const lines = body.split('\n');
  if (!INTERRUPT_ORIGINS.includes(lines[0])) return [];
  const out: [string, string][] = [];
  for (const line of lines.slice(1)) {
    const stopped = INTERRUPT_STOPPED.exec(line);
    if (stopped) out.push([stopped[1], line]);
    else if (!INTERRUPT_RUNNING.test(line)) return [];
  }
  return out;
}

// The outcome a run of evidence comes to, in row order: a recognized word replaces the outcome unless the outcome is
// terminal and the word is not; an unrecognized word replaces only `raw` of an outcome there is. An expiry notice is a
// word only for a task the folding loop holds as a monitor (`monitor`): judged here, not where it was said.
export function fold(evidence: readonly Evidence[], outcome: Outcome, monitor?: boolean): Outcome;
export function fold(evidence: readonly Evidence[], outcome?: Outcome | null, monitor?: boolean): Outcome | null;
//
// The queue's record of a notice and the row that delivers it are one word said twice, and the second can come after the
// agent was started again: a delivery changes nothing once a word later than its record stands, and one of a word that
// the agent goes on keeps the time of its record. A second record in the same words is a new event.
export function fold(evidence: readonly Evidence[], outcome: Outcome | null = null, monitor = false): Outcome | null {
  let last = -1; // the place of the word the outcome rests on
  const records = new Map<string, number>(); // a notice's digest → the place of its latest queue record
  for (const [i, ev] of (evidence as readonly Said[]).entries()) {
    if (ev.expiry && !monitor) continue;
    if (ev.notice !== undefined) {
      const first = records.get(ev.notice);
      if (!ev.delivered) records.set(ev.notice, i);
      else if (first !== undefined && (last > first || (last === first && ev.alive !== undefined))) continue;
    }
    if (ev.alive !== undefined) {
      outcome = { status: 'running', raw: ev.raw, at: ev.at, alive: ev.alive };
      last = i;
      continue;
    }
    if (ev.listed && outcome?.alive === 'waiting') continue;
    const said = ev.expiry ? (['completed', true] as [JobStatus, boolean]) : word(ev.raw);
    if (said === null) {
      if (outcome !== null) outcome = { ...outcome, raw: ev.raw };
      continue;
    }
    const [status, terminal] = said;
    if (outcome !== null && outcome.status !== 'running' && !terminal) continue;
    if (!terminal && outcome?.alive !== undefined) continue; // `running` says less than what stands
    outcome = { status, raw: ev.raw, at: ev.at };
    last = i;
    if (ev.summary !== undefined) outcome.summary = ev.summary;
    if (ev.outputFile !== undefined) outcome.outputFile = ev.outputFile;
  }
  return outcome;
}

interface Call {
  name: string;
  at: unknown;
  description?: string;
  command?: string;
  taskId?: string;
  background?: true;
}
interface Started {
  kind: Job['kind'];
  toolUseId: string;
  startedAt: unknown;
  description: string;
  command?: string;
}

// One loop's rows, reduced to what its body reads. Feed rows in file order, in any batches. Fed a parent agent's
// transcript, the same ledger gives its nested agents' outcomes.
export class Ledger {
  private readonly calls = new Map<string, Call>(); // toolUseId → an Agent, Task, Bash, Monitor or TaskStop call, until its result
  private readonly callTimes = new Map<string, string>(); // toolUseId → an Agent or Task call's row time, kept after its result
  private readonly backgroundCalls = new Set<string>(); // the Agent and Task calls whose input asked for the background
  private readonly evidence: Said[] = []; // every word a row said, in row order
  private readonly byTask = new Map<string, number[]>(); // task id → indexes into evidence
  private readonly byTool = new Map<string, number[]>(); // toolUseId → indexes into evidence
  private readonly jobs = new Map<string, Started>(); // task id → its start, in start order
  private readonly outputs = new Map<string, string>(); // task id → the latest output path a row named
  private readonly handbacks = new Set<string>(); // the hand-back calls whose result is to come
  private rested = false;
  private turned: string | null = null;
  private rowFacts = 0; // the facts the row being read added
  private count = 0;

  // F5: grows by one for each row that added a fact the body is made of (an Agent or Task call or its result, a job's
  // start, a task's output path, each word said about a task or a call), and for no other row. Rows that say nothing
  // of an agent or a job, nearly every row of a transcript that streams, leave it where it was.
  get facts(): number {
    return this.count;
  }

  // Whether the loop these rows are of stands at a turn's end: nothing was asked of it since. No fact of `facts`: it moves
  // twice a turn, and only an agent's own transcript is read for it.
  get atRest(): boolean {
    return this.rested;
  }

  // When the last row of its turns was written, the one that ended a turn or one within it.
  get turnedAt(): string | null {
    return this.turned;
  }

  feed(rows: Iterable<unknown>): void {
    for (const row of rows) this.add(row);
  }

  add(value: unknown): void {
    this.rowFacts = 0;
    this.read(value);
    if (this.rowFacts > 0) this.count++;
  }

  // Whether the rows hold `task` as a job that runs (sminos's `running_task`, the session's process running).
  running(task: string): boolean {
    return this.jobsBody(true).some((j) => j.taskId === task && j.status === 'running');
  }

  // The loop's jobs; `sessionRunning` false once the session's process is gone (a job no word ended is `exited`).
  jobsBody(sessionRunning: boolean): Job[] {
    return [...this.jobs].map(([taskId, job]) => {
      const o = fold(this.saidOf(this.byTask.get(taskId)), { status: 'running', raw: 'running', at: job.startedAt }, job.kind === 'monitor');
      const ended = o.status !== 'running';
      return {
        taskId, kind: job.kind, toolUseId: job.toolUseId, startedAt: job.startedAt as string, description: job.description,
        ...(job.command !== undefined && { command: job.command }),
        outputFile: this.outputs.get(taskId) ?? null,
        status: ended ? o.status : sessionRunning ? 'running' : 'exited',
        ...(ended && { endedAt: o.at as string }),
        ...(o.summary !== undefined && { summary: o.summary }),
      };
    });
  }

  // The loop's jobs that still run, as far as its own rows and `main`'s say: a job's end is queued in the main transcript
  // for whichever loop it is, and an agent that does not wake never writes it in its own.
  live(main: Ledger): Job[] {
    return this.jobsBody(true).filter((job) => job.status === 'running' && !terminal(fold(main.saidOf(main.byTask.get(job.taskId)), null, job.kind === 'monitor')));
  }

  // The outcome the rows give an agent: what names its task id (its agent id) or its call's toolUseId, in row order. A
  // background agent's result row counts only as its launch: `background` as the meta or the spawn says, or as its
  // call's input did. `main`, for a nested agent: the main transcript's ledger, whose words that the agent ended or goes
  // on are told among these by their time (N7), so that a notice handed over here is known for the one queued there.
  agentOutcome(agentId: string, toolUseId: string | null, background: boolean, main: Ledger | null = null): Outcome | null {
    const own = this.agentWords(agentId, toolUseId);
    const said = main === null ? own : interleave(main.agentWords(agentId, toolUseId).filter((ev) => ev.alive !== undefined || word(ev.raw)?.[1] === true), own);
    return fold(said.filter((ev) => !(ev.result && ev.raw !== LAUNCHED && (background || ev.background))));
  }

  private agentWords(agentId: string, toolUseId: string | null): Said[] {
    const found = new Set([...(this.byTask.get(agentId) ?? []), ...(toolUseId ? (this.byTool.get(toolUseId) ?? []) : [])]);
    return this.saidOf([...found].sort((a, b) => a - b));
  }

  // R2: when an Agent or Task call was made, the time of the row that holds it; sminos forgets a call at its result.
  callAt(toolUseId: string): string | null {
    return this.callTimes.get(toolUseId) ?? null;
  }

  // Whether an Agent or Task call's input asked for the background (`run_in_background` true or "true"), kept after
  // its result: one of the three ways derive knows a background agent (N1).
  calledInBackground(toolUseId: string): boolean {
    return this.backgroundCalls.has(toolUseId);
  }

  // Whether the rows hold an Agent or Task call's result that launched it in the background (`async_launched`): the
  // engine's own word that nobody waits for the agent, which the parent rule reads (Decision Log 8).
  launched(toolUseId: string): boolean {
    return this.saidOf(this.byTool.get(toolUseId)).some((ev) => ev.result && ev.raw === LAUNCHED);
  }

  private read(value: unknown): void {
    const row = record(value);
    if (row === null) return;
    const at = row.timestamp;
    const attachment = record(row.attachment);
    if (attachment !== null) this.attachment(attachment, at);
    const queued = queuedNotice(row);
    for (const block of queued === null ? [] : notifications(queued)) this.notification(block, at, false);
    const content = record(row.message)?.content;
    this.turn(row, attachment, content);
    const plain = plainNotification(row, content);
    for (const block of plain === null ? [] : notifications(plain)) this.notification(block, at, true);
    for (const [task, line] of stopRecords(row, content)) this.say({ raw: 'stopped', at, summary: line }, [task]);
    if (!Array.isArray(content)) return;
    for (const value of content) {
      const block = record(value);
      if (block?.type === 'tool_use') this.call(block, at);
      else if (block?.type === 'tool_result') this.result(block, row.toolUseResult, at);
    }
  }

  // Where the row leaves the loop's turn: a reply that ends it, or a hand-back's result, rests it; a prompt, a tool's
  // result or a notice handed to it opens it.
  private turn(row: Row, attachment: Row | null, content: unknown): void {
    if (attachment !== null) {
      if (attachment.type !== 'queued_command') return;
      this.rested = false;
    } else if (row.type === 'assistant') {
      const stop = record(row.message)?.stop_reason;
      this.rested = typeof stop === 'string' && stop !== 'tool_use' && stop !== 'pause_turn';
    } else if (row.type === 'user') {
      const results = Array.isArray(content) ? content.map(record).filter((b) => b?.type === 'tool_result') : [];
      this.rested = results.some((b) => typeof b!.tool_use_id === 'string' && this.handbacks.delete(b!.tool_use_id) && b!.is_error !== true);
    } else return;
    this.turned = str(row.timestamp) ?? this.turned;
  }

  private call(block: Row, at: unknown): void {
    const { name, id } = block;
    if (name === HANDBACK && typeof id === 'string') this.handbacks.add(id);
    if (typeof name !== 'string' || !CALLS.includes(name) || typeof id !== 'string') return;
    const input = record(block.input) ?? {};
    const call: Call = { name, at };
    if (typeof input.description === 'string') call.description = input.description;
    if (typeof input.command === 'string') call.command = input.command;
    if (typeof input.task_id === 'string') call.taskId = input.task_id;
    if (AGENT_CALLS.includes(name)) {
      if (input.run_in_background === true || input.run_in_background === 'true') {
        call.background = true;
        this.backgroundCalls.add(id);
      }
      if (typeof at === 'string') this.callTimes.set(id, at);
      this.rowFacts++;
    }
    this.calls.set(id, call);
  }

  private result(block: Row, toolUseResult: unknown, at: unknown): void {
    const id = block.tool_use_id;
    this.resumed(toolUseResult, at);
    const call = typeof id === 'string' ? this.calls.get(id) : undefined;
    if (call === undefined) return;
    this.calls.delete(id as string);
    // A launch's text names it only on a row with no toolUseResult: where there is one, its status decides (an agent's
    // own answer may begin as a launch does).
    const byText = toolUseResult === undefined || toolUseResult === null;
    const tur = record(toolUseResult) ?? {};
    const isError = block.is_error === true;
    const shell = str(tur.backgroundTaskId);
    const monitor = str(tur.taskId);
    if (AGENT_CALLS.includes(call.name)) {
      const launch = tur.status === LAUNCHED || (byText && !isError && launchText(text(block.content)));
      const raw = launch ? LAUNCHED : isError ? 'error' : typeof tur.status === 'string' ? tur.status : 'completed';
      const ev: Said = { raw, at, result: true };
      const path = str(tur.outputFile);
      if (raw === LAUNCHED && path !== null) ev.outputFile = path;
      if (call.background) ev.background = true;
      if (raw === 'completed' && WAITS_RESULT.test(text(block.content))) ev.alive = 'waiting';
      this.say(ev, [], id as string);
    } else if (call.name === 'Bash' && shell !== null) {
      this.start(shell, 'shell', id as string, call);
      const path = outputPath(block.content);
      if (path !== null) this.output(shell, path);
    } else if (call.name === 'Monitor' && monitor !== null) {
      this.start(monitor, 'monitor', id as string, call);
    } else if (call.name === 'TaskStop' && call.taskId && !isError) {
      const message = str(tur.message);
      this.say({ raw: 'stopped', at, ...(message !== null && { summary: message }) }, [call.taskId]);
    }
  }

  // A message that started an ended or a waiting agent again, by the engine's own field on the call's result (`resumedAgentId`,
  // `revivedAgentId`; 2.1.296 on), whichever tool sent it: one a plugin gives answers the same record as JSON text.
  private resumed(toolUseResult: unknown, at: unknown): void {
    let said = record(toolUseResult);
    if (typeof toolUseResult === 'string' && toolUseResult.startsWith('{') && toolUseResult.includes('dAgentId"')) {
      try {
        said = record(JSON.parse(toolUseResult));
      } catch {
        return; // no record: some tool's text
      }
    }
    const id = str(said?.resumedAgentId) ?? str(said?.revivedAgentId);
    if (id !== null && said?.success === true) this.say({ raw: 'running', at, alive: 'resumed' }, [id]);
  }

  private attachment(att: Row, at: unknown): void {
    if (att.type === 'task_status') {
      const task = str(att.taskId);
      if (task === null) return;
      const path = str(att.outputFilePath);
      if (path !== null) this.output(task, path);
      if (typeof att.status !== 'string') return;
      const summary = str(att.deltaSummary);
      this.say({ raw: att.status, at, listed: true, ...(summary !== null && { summary }), ...(path !== null && { outputFile: path }) }, [task]);
    } else if (att.type === 'queued_command' && att.commandMode === 'task-notification' && typeof att.prompt === 'string') {
      for (const block of notifications(att.prompt)) this.notification(block, at, true);
    }
  }

  // One task-notification's block, from any form the engine writes it in. It names its tasks by <task-id>, its call by
  // <tool-use-id>, or both; one word said of them all. R9: every <task-id> of the block, where sminos reads the first
  // (the engine ends several orphans of a resumed session with one block, which also carries ids that name no task:
  // a word said of an id no job and no agent has is read by nobody). `delivered`: from a row that hands it over.
  private notification(prompt: string, at: unknown, delivered: boolean): void {
    const tasks = elements(prompt, 'task-id');
    const tool = element(prompt, 'tool-use-id') || null;
    const path = element(prompt, 'output-file') || null;
    const raw = element(prompt, 'status');
    if (path !== null) for (const task of tasks) this.output(task, path);
    // An agent's result is its own words, which may quote a notice: what the engine says of it stands before them.
    const own = prompt.includes('<result>') ? prompt.slice(0, prompt.indexOf('<result>')) : prompt;
    const summary = element(own, 'summary') || null;
    const word = { at, notice: createHash('sha1').update(prompt).digest('base64'), ...(delivered && { delivered: true as const }) };
    if (raw === 'completed' && tasks.length > 0 && ((element(own, 'note') ?? '').startsWith(WAITS_NOTE) || WAITS_SUMMARY.test(summary ?? ''))) {
      this.say({ ...word, raw, alive: 'waiting' }, tasks, tool);
    } else if (raw === null && tasks.length > 0 && RESUMED_SUMMARY.test(summary ?? '')) {
      this.say({ ...word, raw: 'running', alive: 'resumed' }, tasks);
    } else if (raw !== null && (tasks.length > 0 || tool !== null)) {
      this.say({ ...word, raw, ...(summary !== null && { summary }), ...(path !== null && { outputFile: path }) }, tasks, tool);
    } else if (raw === null && tasks.length > 0) {
      const event = element(prompt, 'event');
      if (event && EXPIRY_EVENTS.some((line) => event.startsWith(line))) this.say({ raw: EXPIRED, at, expiry: true, summary: event }, tasks);
    }
  }

  private start(task: string, kind: Job['kind'], toolUseId: string, call: Call): void {
    if (this.jobs.has(task)) return;
    this.jobs.set(task, { kind, toolUseId, startedAt: call.at, description: call.description ?? '', ...(call.command !== undefined && { command: call.command }) });
    this.rowFacts++;
  }

  private output(task: string, path: string): void {
    if (this.outputs.get(task) === path) return;
    this.outputs.set(task, path);
    this.rowFacts++;
  }

  // One word, said of each task named and of the call named.
  private say(ev: Said, tasks: readonly string[], tool: string | null = null): void {
    const i = this.evidence.length;
    this.evidence.push(ev);
    for (const task of tasks) index(this.byTask, task, i);
    if (tool !== null) index(this.byTool, tool, i);
    this.rowFacts++;
  }

  private saidOf(indexes: readonly number[] | undefined): Said[] {
    return (indexes ?? []).map((i) => this.evidence[i]);
  }
}

function index(by: Map<string, number[]>, key: string, i: number): void {
  const held = by.get(key);
  if (held === undefined) by.set(key, [i]);
  else if (held.at(-1) !== i) held.push(i); // a block that names one task twice says one word of it
}

const terminal = (outcome: Outcome | null): outcome is Outcome & { alive?: undefined } => outcome !== null && outcome.status !== 'running';

// Whether one row's time is later than another's: false where either is not known.
export const later = (a: unknown, b: unknown): boolean => typeof a === 'string' && typeof b === 'string' && Date.parse(a) > Date.parse(b);

// N7: the words two files say of one nested agent, as one run: each file's in its own order, and between them by their
// time, which one process wrote. The main transcript's comes first at the same time, since a notice is queued there
// before the parent's file has it.
function interleave(main: readonly Said[], own: readonly Said[]): Said[] {
  const out: Said[] = [];
  let i = 0;
  for (const ev of own) {
    while (i < main.length && !later(main[i].at, ev.at)) out.push(main[i++]);
    out.push(ev);
  }
  return [...out, ...main.slice(i)];
}

const NO_ROWS = new Ledger(); // a loop whose transcript nobody could read

export interface DeriveInput {
  metas: readonly AgentMeta[]; // one entry out per meta, in this order
  bridge: readonly BridgeAgent[] | null; // null: no bridge state is held
  parents: ReadonlyMap<string, Ledger | null>; // agents' own transcripts, by agent id; null or absent: not readable, or nobody asked
  sessionRunning: boolean;
  unread?: ReadonlySet<string>; // agents whose own transcript is about to be read for the first time
  idle?: boolean; // the engine's record of the session says that nothing runs in it
  idleAt?: string | null; // since when it says so, or last did
}

// DX4's `subagents` body as derived here: each meta's agent with its status and what that rests on, the loop's jobs.
// `mcp` is empty: a local session's MCP servers are read from MAWS's own source. The status and its evidence, the first
// that holds (DX4, "Precedence"): the rows' outcome is terminal; the session's process is gone; the parent has ended,
// for an agent that is not a background one; the bridge holds the agent as not running; the bridge holds it as running;
// the rows say it runs (a launch); none. The bridge counts only while the process runs. Two rules are ahead of
// sminos's (doperpowers issue 504). The parent rule spares a background agent (U8d's Decision Log 6, N1): one can
// outlive its parent, so the parent's end is no evidence of its own. A background agent is one its meta
// (`requestShape`), the bridge's spawn or its call's input says runs in the background, and, for this rule alone, one
// its loop's rows launched (Decision Log 8). And a nested agent's end is read from the main transcript too (N7): when
// its parent was stopped, its end is written there and not in the parent's file.
//
// An agent that waits (the header) is decided after the ends: no notice says it ended, its loop is at rest (its own
// transcript's word, else the bridge's), and either the engine said that it waits or work of its own still runs. The
// bridge says `not running` of it, and goes on saying it of one that woke, since it hears of a start only at the spawn:
// that does not count against a turn open in the agent's own transcript, or a later word of the rows. Where nothing an
// agent could wait on is left while the engine's own record has the session idle, it is over: a wake that the engine gave
// up is written nowhere. It stays over when the session works again, at something else, until a word that it goes on or a
// row of its own is later than that idleness. `jobs` holds, after the loop's own, the ones each waiting agent waits on.
export function derive(ledger: Ledger, { metas, bridge, parents, sessionRunning, unread, idle, idleAt = null }: DeriveInput): { subagents: DerivedAgent[]; jobs: AgentJob[]; mcp: [] } {
  const held = new Map<string, BridgeAgent>();
  for (const agent of bridge ?? []) if (record(agent) !== null) held.set(agent.agentId, agent);
  const metaOf = new Map(metas.map((m) => [m.agentId, m.meta]));
  const done = new Map<string, DerivedAgent>();
  const busy = new Set<string>(); // the agents whose entry is being decided: a parent cycle stops at them
  const waitedOn: AgentJob[] = [];
  const under = new Map<string, string[]>();
  for (const { agentId, meta } of metas) {
    const parent = str(meta.parentAgentId) ?? str(held.get(agentId)?.parentAgentId);
    if (parent !== null) under.set(parent, [...(under.get(parent) ?? []), agentId]);
  }

  // What the inputs say of an agent before its status is decided. `backgroundAgent`: the parent rule's reading of it (N1).
  const facts = (agentId: string) => {
    const meta = metaOf.get(agentId)!;
    const spawn = held.get(agentId) ?? null;
    const background = meta.requestShape === 'background' || spawn?.background === true;
    const parent = str(meta.parentAgentId) ?? str(spawn?.parentAgentId);
    const tool = str(meta.toolUseId) ?? str(spawn?.toolUseId);
    const loop = parent !== null ? (parents.get(parent) ?? null) : ledger;
    const backgroundAgent = background || (tool !== null && loop !== null && (loop.calledInBackground(tool) || loop.launched(tool)));
    return { meta, spawn, background, parent, tool, loop, backgroundAgent };
  };

  // Whether the session went idle with the agent as it stands: nothing says that it goes on, and it did nothing, since.
  const stood = (outcome: Outcome | null, own: Ledger | null): boolean =>
    idle === true || (idleAt !== null && !(outcome?.alive !== undefined && later(outcome.at, idleAt)) && !later(own?.turnedAt, idleAt));

  // What an agent whose loop is at rest waits on, or null: the background work of its own that still runs, its commands
  // and its agents. An agent it waits for in its turn is none of it, and is not asked about here: that one's status
  // rests on this one's (the parent rule).
  const waits = (agentId: string, outcome: Outcome | null, live: BridgeAgent | null): AgentWaits | null => {
    const own = parents.get(agentId) ?? null;
    if (own !== null ? !own.atRest : live?.running === true) return null;
    const jobs = own?.live(ledger) ?? [];
    const agents = (under.get(agentId) ?? []).filter((id) => !busy.has(id) && facts(id).backgroundAgent && entry(id).status === 'running');
    if (jobs.length + agents.length === 0 && (outcome?.alive !== 'waiting' || (own !== null && stood(outcome, own)))) return null;
    waitedOn.push(...jobs.map((job) => ({ ...job, agentId })));
    return { on: [...jobs.map((job) => job.description || job.command || job.taskId), ...agents.map((id) => str(metaOf.get(id)?.description) ?? id)] };
  };

  const entry = (agentId: string): DerivedAgent => {
    const known = done.get(agentId);
    if (known !== undefined) return known;
    busy.add(agentId);
    const { meta, spawn, background, parent, tool, loop, backgroundAgent } = facts(agentId);
    const live = sessionRunning ? spawn : null;
    const outcome = (loop ?? NO_ROWS).agentOutcome(agentId, tool, background, parent !== null ? ledger : null);
    const running = live !== null && typeof live.running === 'boolean' ? live.running : null;
    const decided = ((): Pick<DerivedAgent, 'status' | 'evidence' | 'waiting'> => {
      if (terminal(outcome)) return { status: outcome.status, evidence: 'rows' };
      if (!sessionRunning) return { status: 'exited', evidence: 'session' };
      if (!backgroundAgent && parent !== null && metaOf.has(parent) && !busy.has(parent) && ENDED.includes(entry(parent).status)) return { status: 'exited', evidence: 'parent' };
      const waiting = waits(agentId, outcome, live);
      if (waiting !== null) return { status: 'running', evidence: 'rows', waiting };
      // The bridge's `not running` is of an earlier run where the agent's loop has a turn open, or a message started it again.
      const own = parents.get(agentId) ?? null;
      // Started again after its last row, it has yet to write the first of its new turn.
      const goesOn = outcome?.alive !== undefined && (own === null || later(outcome.at, own.turnedAt));
      const stale = unread?.has(agentId) === true || (!stood(outcome, own) && (own?.atRest === false || goesOn));
      if (running === false && !stale) return { status: 'exited', evidence: 'bridge' };
      if (running === true) return { status: 'running', evidence: 'bridge' };
      if (outcome !== null) return { status: 'running', evidence: 'rows' };
      return { status: 'unknown', evidence: 'none' };
    })();
    const e: DerivedAgent = { agentId, meta, ...decided };
    if (running !== null) e.running = running;
    if (spawn !== null) e.spawn = Object.fromEntries(SPAWN_FIELDS.filter((k) => Object.hasOwn(spawn, k)).map((k) => [k, spawn[k]])) as SubagentSpawn;
    if (outcome !== null) {
      const { alive: _alive, ...said } = outcome;
      void _alive;
      e.outcome = { ...said, at: outcome.at as SubagentOutcome['at'] };
    }
    busy.delete(agentId);
    done.set(agentId, e);
    return e;
  };

  const subagents = metas.map((m) => entry(m.agentId));
  return { subagents, jobs: [...ledger.jobsBody(sessionRunning), ...waitedOn], mcp: [] };
}

// F1: whether an entry's status is an ended one no later row can change: ended on the rows' word or on the process
// gone, or ended with a parent that is itself settled. Running, unknown, and ended on the bridge's word alone are
// provisional, and so is ended under a parent that is provisional or has no entry. `entries` is the derivation the
// entry came from, by agent id.
export function settled(entry: DerivedAgent, entries: ReadonlyMap<string, DerivedAgent>): boolean {
  const seen = new Set<string>(); // derive gives no parent cycle this evidence; this stops one all the same
  for (let e: DerivedAgent | undefined = entry; e !== undefined && !seen.has(e.agentId); ) {
    seen.add(e.agentId);
    if (!ENDED.includes(e.status)) return false;
    if (e.evidence === 'rows' || e.evidence === 'session') return true;
    if (e.evidence !== 'parent') return false;
    const parentId: string | null = str(e.meta.parentAgentId) ?? str(e.spawn?.parentAgentId);
    e = parentId === null ? undefined : entries.get(parentId);
  }
  return false;
}
