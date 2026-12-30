// App session records (X1) in the index (C4 execution document, Interfaces "Index"): the `sessions` row projected to
// C1's `SessionRecord`. Discovery facts come from transcript summaries; the engine's live facts from C3's status; the
// owner's own marks (pin, archive, read state, a MAWS-side title) only from `session.update`. Every change is announced
// once per record after its transaction commits (`onChange`), and every change of the engine-id binding likewise
// (`onBinding`), which the session source forwards to the engine host as `fs.bind` / `fs.unbind`.
//
// Title rule: the engine's titles are facts (`custom_title`, `ai_title`, `first_prompt`, overwritten by every summary);
// a rename made in MAWS is an override kept apart (`title_override`), together with the engine's custom title at the
// moment it was set, and a later summary whose custom title differs from that clears the override: the later explicit
// act wins in either direction. Projection: override, else custom title (`user`), else AI title (`generated`), else first
// prompt (`none`) less the engine's slash-command wrappers (`promptTitle`) and cut to six words (`cutPrompt`), else an
// empty title.
//
// Board ticket 421 (docs/doperpowers/plans/2026-11-23-tool-choice.md, Interfaces §E): a record's set of MAWS's tools
// (`maws_tools`) is written once, when its first launch's record is made, and only when it is not the full set, or, for a
// session found on disk, at the first launch MAWS makes of it (`fixMawsTools`); nothing updates it after, but a `/clear`,
// whose record for the old transcript takes the same set.
//
// Board 940 (docs/doperpowers/specs/2026-12-01-continued-session-design.md, §3): when the engine moves a conversation to
// a new session id (the background host's successor), the record is re-pointed to it and keeps its app id. The table
// `session_continuations` holds one edge per move; `continuedFrom` is a row's joined old ids. Between the re-point and
// the successor's first summary the row's facts still describe the old transcript (`described_session_id`), and the
// binding names that transcript with the record's own id beside it (`runsAs`). Nothing here deletes a row: a
// continuation only decides where a transcript lands before a second row is made, and two rows that exist stay two.
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import * as z from 'zod';
import type { AppSessionId, MessageUuid, ProjectId, SessionId } from '@shared/graph/ids';
import { CreatedPullSchema, withCreated, type CreatedPull } from '@shared/graph/pull-request';
import { SessionRecordSchema, type LaunchedBy, type Lineage, type SessionRecord } from '@shared/graph/session';
import type { Reader } from '@shared/ipc/client';
import { inChatFolder } from '@shared/machine/chat-folder';
import { branchName } from '@shared/sessions/branch';
import { isNoContent } from '@shared/wire/transcript';
import type { Holder, TranscriptSummary } from '@shared/wire/store';
import type { Db, Value } from './db';
import { NOT_CLEARED } from './drafts';
import type { SessionRecordPatch } from '@shared/engine/status';
import { ObservedRouteSchema, RouteSchema, type Route } from '@shared/engine/route'; // P5 O7 M9
import { countLines } from '@shared/composer/pasted-framing';
import { pastedPlaceholder, replacePasted } from '@shared/composer/pasted-content';
import { planPromptOpened } from '@shared/engine/host-prompts'; // ticket 733a
import { locate, type ProjectStore } from './projects';
import { FolderReads, factsOf, folderColumns, isThere } from './folder-facts'; // UX wave U8c-2
import { MawsToolSetSchema, type MawsToolSet } from '@shared/maws/tool-set'; // board ticket 421
import { PERSON_FACTS_VERSION, PersonFactsSchema, type HeldState, type PersonFacts } from '@shared/triage/facts';

const FOLDERLESS_RESCAN_KEY = 'folderlessRescan'; // rescanFolderlessOnce
const CONTINUATION_RESCAN_KEY = 'continuationRescan'; // board 940: rescanForContinuationsOnce

// The home directory as `locate` answers it (realpathed), which discovery never makes a project of; read once.
let home: string | null | undefined;
const homeDirectory = () => (home === undefined ? (home = locate(homedir()).realpath) : home);

const READ_AHEAD_MAX = 2_000;

export type ChangeCause = 'discovered' | 'facts' | 'holder' | 'update' | 'live' | 'replay' | 'removed';

interface SessionRow {
  app_id: string;
  engine_session_id: string | null;
  project_id: string | null;
  directory: string;
  additional_directories: string;
  worktree_path: string | null;
  worktree_branch: string | null;
  branch: string | null;
  custom_title: string | null;
  ai_title: string | null;
  title_override: string | null;
  title_override_engine_title: string | null;
  pinned: number;
  archived: number;
  holder: string;
  last_seen_uuid: string | null;
  last_seen_at: string | null;
  unread: number;
  engine_version: string | null;
  gateway_routed: number | null; // null: never verified (a discovered session)
  gateway_base_url: string | null;
  gateway_auto_mode_server: string;
  model_requested: string | null;
  model_resolved: string | null;
  effort: string | null;
  pm_requested: string;
  pm_effective: string;
  pm_refusal: string | null;
  transcript_path: string | null;
  transcript_size: number | null;
  transcript_mtime_ms: number | null;
  first_record_at: string | null;
  last_record_at: string | null;
  last_assistant_text: string | null;
  first_prompt: string | null;
  summary: string | null;
  removed_at: string | null; // set when fs.sessionRemoved archived the record (not the owner); cleared when it returns
  kind: 'engine' | 'replay';
  created_at: string;
  updated_at: string;
  // E3 (migration 4): X11 lineage as JSON and where it came from; the transcript's root uuid and birth time (A-16)
  lineage: string | null;
  lineage_source: 'intent' | 'disk' | null;
  root_uuid: string | null;
  transcript_birthtime_ms: number | null;
  launched_by: string | null; // P5 O7 M4 (an added column, ADDED_COLUMNS): a remote spawn's requester and signed action, as JSON
  start_folder?: string | null; // a host-only launch word, null for no such word, '' once the start is over
  gateway_route?: string | null; // P5 O7 M9 (added columns): the gateway's route and observed (JSON); absent before the opener adds them
  gateway_observed?: string | null;
  // UX wave U8c-2 (added columns, §C): the record's two facts as JSON, each stamped with the transcript's size and mtime
  // the same write stored (src/services/index/folder-facts.ts); absent before the opener adds them
  launch_folder?: string | null;
  agent_folder?: string | null;
  maws_tools?: string | null; // board ticket 421 (an added column): the set of MAWS's tools its launch served, JSON; null at the full set
  person_facts?: string | null; // an added column: `PersonFacts` with the size and mtime it was read at, JSON
  pull_requests?: string | null; // an added column: the pull requests it created, JSON
  read_ahead?: string | null; // an added column: the record's `readAhead`, JSON
  only_session_id?: string | null; // RW10 X8 (an added column): the only engine session it ever had; '' once it had another, null where that isn't known
  described_session_id?: string | null; // board 940 (an added column): the transcript the facts describe, while not the engine id's
}

// Board 940: one edge of `session_continuations` (§3, "The store").
interface EntryRow {
  engine_session_id: string;
  successor: string;
  app_id: string | null;
  state: 'joined' | 'apart';
  seam_at: number | null;
  clear_to: number | null;
  summary: string | null;
  source: ContinuationSource;
  at: string;
}

export type ContinuationSource = 'transcript' | 'registry';

// An edge X → Y as the index holds it: `appId` is the row a joined edge is keyed to, null for a tombstone (its row was
// deleted) and for an apart edge.
export interface Continuation {
  from: SessionId;
  to: SessionId;
  appId: AppSessionId | null;
  state: 'joined' | 'apart';
  seamAt: number | null;
  clearTo: number | null;
  summary: TranscriptSummary | null;
  source: ContinuationSource;
  at: string;
}

export type Upserted = { record: SessionRecord; created: boolean; advanced: boolean };

export type ContinueOutcome = 'continued' | 'recorded' | 'apart' | 'kept-two' | 'none';

// What `continueSession` is given beside the edge: the successor's holder as the registry last reported it (written in
// the re-point's transaction), X's seam and how far X is known clear past it, and X's summary when it is at hand.
export interface ContinueOptions {
  holder?: Holder;
  seamAt?: number | null;
  clearTo?: number | null;
  summary?: TranscriptSummary | null;
}

// A fact a stored summary states that no entry has taken yet: the source's waiting facts at its start.
export interface PendingFact {
  from: SessionId;
  to: SessionId;
  seamAt: number | null;
  clearTo: number | null;
  summary: TranscriptSummary;
}

const NO_HOLDER: Holder = { kind: 'none' };
const CHAIN_LIMIT = 64; // the most edges a path is followed through, against a cycle no engine writes

export interface LaunchInit {
  appSessionId?: AppSessionId; // C10's: the id it allocated for the unstarted tab (UUID v4); allocated here when absent
  directory: string;
  additionalDirectories: string[];
  worktree: SessionRecord['worktree'];
  model: SessionRecord['model'];
  effort: SessionRecord['effort'];
  permissionMode: SessionRecord['permissionMode'];
  // W11 (I1): the first message as the composer displays it, seeding `first_prompt` so the row has a title before the
  // transcript's first summary (which overwrites it); null for a launch without one (a fork without a message)
  firstPrompt?: string | null;
  // E3 (X11): the lineage the launch's intent carries (a side thread's, C10's Fork's), kept as `intent` and never
  // recomputed by the disk rule; absent or null for a root session
  lineage?: Lineage | null;
  // P5 O7 M4: who asked for a remote spawn, from its intent (`session.spawn`); absent for every other launch
  launchedBy?: LaunchedBy;
  startFolder?: string; // RW10 G6: the host's word for this launch only, never part of the public record
  // Board ticket 421 (docs/doperpowers/plans/2026-11-23-tool-choice.md, Interfaces §E): the set of MAWS's tools the launch
  // serves, given only when it is not the full set; written once, here, and never updated
  mawsTools?: MawsToolSet;
}

// What the engine host needs to know of a record's engine id: bound (fs.scan's `known` when a transcript is on disk).
// Board 940: `sessionId` is the described transcript's id, and `runsAs` the record's engine id where it is another;
// `earlier`, the record's `continuedFrom` but the described id, whose folders hold sidecars the bound one's does not (§4).
export interface Binding {
  sessionId: SessionId;
  appSessionId: AppSessionId;
  size: number | null;
  mtimeMs: number | null;
  facts: boolean; // the row holds the person's facts, by the current rule, of the transcript as it holds it
  runsAs: SessionId | null;
  earlier: SessionId[];
}

// A committed change of a record's engine-id binding: the id it is bound to now (null: unbound, or the record removed);
// board 940: the described transcript's id, with the record's engine id as `runsAs` where it is another, and the chain's
// `earlier` ids. A change of the chain alone is a change of the binding.
export interface BindingChange {
  appSessionId: AppSessionId;
  sessionId: SessionId | null;
  runsAs: SessionId | null;
  earlier: SessionId[];
}

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// A slash command's prompt is the engine's markup: `<command-name>/review</command-name>` with its `<command-message>`
// and `<command-args>`, or a local command's `<local-command-stdout>` (and siblings). A prompt that opens with that markup
// is projected as the command the person typed, `/<name> <args>`, followed by any words outside the markup; each element
// goes whole, an unclosed one (a prompt cut at the summary's cap) to the end. Any other prompt is prose and kept as it
// is, markup-looking words included. A pasted block reads as its placeholder, `[Pasted text #n +L lines]` (the composer's
// and the terminal's), or `[Pasted text #n]` when the 200-character cap cut it before its closing tag. Whitespace is
// collapsed; a prompt the stripping empties falls back to itself, whitespace collapsed (W11, I1: a title is never blank
// while the prompt has text); null only for a prompt with no text at all.
const COMMAND_TAGS = 'command-name|command-message|command-args|local-command-stdout|local-command-stderr|local-command-caveat';
const OPENS_WITH_MARKUP = new RegExp(`^\\s*<(?:${COMMAND_TAGS})>`);
const COMMAND_ELEMENT = new RegExp(`<(${COMMAND_TAGS})>([\\s\\S]*?)(?:<\\/\\1>|$)`, 'g');

const OPEN_PASTED = /<pasted_content id="[0-9a-f]{4}">[\s\S]*$/;

function pastedPlaceholders(text: string): string {
  let n = 0;
  const closed = replacePasted(text, ({ body }) => ` ${pastedPlaceholder(++n, countLines(body))} `);
  return closed.replace(OPEN_PASTED, () => ` [Pasted text #${++n}] `);
}

export function promptTitle(raw: string): string | null {
  const collapse = (text: string) => text.replace(/\s+/g, ' ').trim();
  const prompt = pastedPlaceholders(planPromptOpened(raw)); // ticket 733a: a plan prompt's segment read in place
  let name = '';
  let args = '';
  const rest = OPENS_WITH_MARKUP.test(prompt)
    ? prompt.replace(COMMAND_ELEMENT, (_element, tag: string, inner: string) => {
        if (tag === 'command-name') name = collapse(inner);
        if (tag === 'command-args') args = collapse(inner);
        return ' ';
      })
    : prompt;
  const command = name === '' ? '' : `${name.startsWith('/') ? name : `/${name}`} ${args}`;
  const text = collapse(`${command} ${rest}`) || collapse(prompt);
  return text === '' ? null : text;
}

// UX wave U7, S-11 (Interfaces §A): a session with no title yet is named by Claude Desktop's cut of its first prompt
// (`di`, readable/app-5.1231.2/web/app/v1/cef1e6037-C_l5Pvir.js:2017-2034): the file mentions at its very start taken off,
// each one's file name kept, then the first six words, or the kept names when the mentions were all; 60 code points at
// most. MAWS adds the bare form its composer writes (`@path`, its trailing sentence punctuation outside the path as the
// composer's reader leaves it), and counts a pasted block's or an attachment's placeholder as one word. An agent mention
// is a word. The cut is made at every projection, so the stored prompt, which the conversation search reads, stays whole.
const QUOTED_MENTION = /^@"([^"\n]+)"( |$)/;
const BARE_MENTION = /^@(?!agent-)([^\s"]+?)[,.;:!?)\]]*( |$)/;
const PROMPT_WORD = /\[(?:Pasted text|Image|PDF) #\d+(?: \+\d+ lines)?\]|\S+/g;
const PROMPT_TITLE_WORDS = 6;
const PROMPT_TITLE_POINTS = 60;

/** The name of a session that has no title yet: Claude Desktop's cut of its first prompt (S-11). `prompt` is `promptTitle`'s result. */
export function cutPrompt(prompt: string): string {
  const mentionAt = (text: string) => QUOTED_MENTION.exec(text) ?? BARE_MENTION.exec(text);
  const files: string[] = [];
  let rest = prompt;
  for (let mention = mentionAt(rest); mention; mention = mentionAt(rest)) {
    const path = mention[1];
    files.push(path.split('/').filter(Boolean).pop() ?? path);
    rest = rest.slice(mention[0].length);
  }
  const words = rest.match(PROMPT_WORD)?.slice(0, PROMPT_TITLE_WORDS) ?? [];
  const points = Array.from(words.length > 0 ? words.join(' ') : files.join(', '));
  return points.length > PROMPT_TITLE_POINTS ? `${points.slice(0, PROMPT_TITLE_POINTS - 1).join('')}…` : points.join('');
}

function titleOf(row: SessionRow): SessionRecord['title'] {
  if (row.title_override !== null) return JSON.parse(row.title_override) as SessionRecord['title'];
  if (row.custom_title) return { text: row.custom_title, source: 'user' };
  if (row.ai_title) return { text: row.ai_title, source: 'generated' };
  const prompt = row.first_prompt ? promptTitle(row.first_prompt) : null;
  if (prompt) return { text: cutPrompt(prompt), source: 'none' };
  return { text: '', source: 'none' };
}

function toRecord(row: SessionRow, continuedFrom: readonly SessionId[] = [], held?: HeldState): SessionRecord {
  const holder = JSON.parse(row.holder) as Holder;
  return {
    appId: row.app_id as AppSessionId,
    engineSessionId: row.engine_session_id as SessionId | null,
    projectId: row.project_id as ProjectId | null,
    directory: row.directory,
    additionalDirectories: JSON.parse(row.additional_directories) as string[],
    worktree: row.worktree_path === null ? null : { path: row.worktree_path, branch: row.worktree_branch },
    branch: row.branch,
    title: titleOf(row),
    pinned: row.pinned === 1,
    archived: row.archived === 1,
    holder,
    lastSeen: { messageUuid: row.last_seen_uuid as MessageUuid | null, at: row.last_seen_at },
    unread: row.unread === 1,
    engineVersion: row.engine_version,
    gateway: { routed: row.gateway_routed === null ? null : row.gateway_routed === 1, baseUrl: row.gateway_base_url, autoModeServer: row.gateway_auto_mode_server as SessionRecord['gateway']['autoModeServer'], ...gatewayRouteOf(row) },
    model: { requested: row.model_requested, resolved: row.model_resolved },
    effort: row.effort,
    permissionMode: {
      requested: row.pm_requested as SessionRecord['permissionMode']['requested'],
      effective: row.pm_effective as SessionRecord['permissionMode']['effective'],
      refusal: row.pm_refusal as SessionRecord['permissionMode']['refusal'],
    },
    lineage: row.lineage === null ? null : (JSON.parse(row.lineage) as Lineage), // E3 (X11)
    ...(typeof row.launched_by === 'string' && { launchedBy: JSON.parse(row.launched_by) as LaunchedBy }), // P5 O7 M4
    ...mawsToolsOfRow(row), // board ticket 421
    ...factsOf(row), // UX wave U8c-2: each fact only while its stamp is the row's size and mtime
    ...(continuedFrom.length > 0 && { continuedFrom: [...continuedFrom] }), // board 940
    ...(runsAsOf(row) !== null && { describes: row.described_session_id as SessionId }), // RW10 X8
    ...personOf(row),
    ...pullRequestsOf(row),
    ...readAheadOf(row),
    ...(held !== undefined && (holder.kind === 'terminal' || holder.kind === 'background_job') && { held }),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const ReadAheadSchema = SessionRecordSchema.shape.readAhead.unwrap();
function readAheadOf(row: Pick<SessionRow, 'read_ahead'>): { readAhead?: string[] } {
  if (typeof row.read_ahead !== 'string') return {};
  try {
    const ids = ReadAheadSchema.safeParse(JSON.parse(row.read_ahead));
    return ids.success ? { readAhead: ids.data } : {};
  } catch {
    return {};
  }
}

const CreatedPullsSchema = z.array(CreatedPullSchema).min(1);
function pullRequestsOf(row: Pick<SessionRow, 'pull_requests'>): { pullRequests?: CreatedPull[] } {
  if (typeof row.pull_requests !== 'string') return {};
  try {
    const pulls = CreatedPullsSchema.safeParse(JSON.parse(row.pull_requests));
    return pulls.success ? { pullRequests: pulls.data } : {};
  } catch {
    return {};
  }
}

// Board ticket 421: a row's set of MAWS's tools; a value that is no set (written by no build) reads as none, the full set,
// rather than making the record unreadable
function mawsToolsOfRow(row: SessionRow): { mawsTools?: MawsToolSet } {
  if (typeof row.maws_tools !== 'string') return {};
  try {
    const set = MawsToolSetSchema.safeParse(JSON.parse(row.maws_tools));
    return set.success ? { mawsTools: set.data } : {};
  } catch {
    return {};
  }
}

// P5 O8 M6a (Interfaces §P): a member's reader state, their `reader_state` row (ADDED_TABLES); none reads unpinned, read
// and never seen.
interface ReaderRow {
  pinned: number;
  last_seen_uuid: string | null;
  last_seen_at: string | null;
  unread: number;
}
const UNSEEN: ReaderRow = { pinned: 0, last_seen_uuid: null, last_seen_at: null, unread: 0 };

// The record as a member reads it: their own state in place of the session row's, which is the machine owners'.
function readAs(record: SessionRecord, state: ReaderRow = UNSEEN): SessionRecord {
  const own = { ...record, pinned: state.pinned === 1, lastSeen: { messageUuid: state.last_seen_uuid as MessageUuid | null, at: state.last_seen_at }, unread: state.unread === 1 };
  delete own.readAhead;
  return own;
}

// The facts of the person a row holds, while they are of the transcript as the row has it.
function personOf(row: Pick<SessionRow, 'person_facts' | 'transcript_size' | 'transcript_mtime_ms'>): { person?: PersonFacts } {
  if (typeof row.person_facts !== 'string') return {};
  const stored = JSON.parse(row.person_facts) as { size?: unknown; mtimeMs?: unknown; person?: unknown };
  if (stored.size !== row.transcript_size || stored.mtimeMs !== row.transcript_mtime_ms) return {};
  const parsed = PersonFactsSchema.safeParse(stored.person);
  return parsed.success ? { person: parsed.data } : {};
}

export class SessionStore {
  private readonly changeListeners = new Set<(record: SessionRecord, cause: ChangeCause, revision: number) => void>();
  private readonly bindingListeners = new Set<(change: BindingChange) => void>();
  private readonly held = new Map<SessionId, HeldState>(); // by engine id, as its process said last; the host says it again at each start
  private readonly removed = new Map<string, SessionRecord>(); // the last record of a row deleted in the open transaction

  constructor(
    private readonly db: Db,
    private readonly projects: ProjectStore,
    private readonly stamp: () => number, // the index-wide revision, taken once per committed change
  ) {}

  // P5 O8 M6a: `reader` (Interfaces §P) reads each record's pinned, lastSeen and unread as that member's; 'owner' reads
  // the session row's, the machine owners'. The same for `get`, `markSeen`, `setUnread` and `setPinned`.
  list(opts: { includeArchived?: boolean } = {}, reader: Reader = 'owner'): SessionRecord[] {
    const where = opts.includeArchived ? '' : 'WHERE archived = 0';
    const chains = this.chains(); // board 940: one read per listing
    const records = this.db.all<SessionRow>(`SELECT * FROM sessions ${where} ORDER BY last_record_at DESC, created_at DESC`).map((row) => toRecord(row, chains.get(row.app_id), this.heldOf(row)));
    if (reader === 'owner') return records;
    const states = new Map(this.db.all<ReaderRow & { app_session_id: string }>('SELECT * FROM reader_state WHERE member = ?', reader).map((row) => [row.app_session_id, row]));
    return records.map((record) => readAs(record, states.get(record.appId)));
  }

  // The last summary discovery reported for each record that has one.
  summaries(): Map<AppSessionId, TranscriptSummary> {
    const rows = this.db.all<{ app_id: string; summary: string }>('SELECT app_id, summary FROM sessions WHERE summary IS NOT NULL');
    return new Map(rows.map((row) => [row.app_id as AppSessionId, JSON.parse(row.summary) as TranscriptSummary]));
  }

  // P5 O3-A: every record's app id, archived included: the browser's snapshot of the sessions the spine knows, which its
  // activity rows are reconciled against (src/main/browser/data/).
  appIds(): AppSessionId[] {
    return this.db.all<{ app_id: AppSessionId }>('SELECT app_id FROM sessions').map((row) => row.app_id);
  }

  summaryOf(appId: AppSessionId): TranscriptSummary | null {
    const row = this.db.get<{ summary: string | null }>('SELECT summary FROM sessions WHERE app_id = ?', appId);
    return row?.summary ? (JSON.parse(row.summary) as TranscriptSummary) : null;
  }

  // A remote spawn is over once the first message is seen, even across /clear. An older build may have written
  // its summary without marking the start over. Null means no host word: the signed start may still name the folder.
  startFolderOf(appId: AppSessionId): string | null | undefined {
    const row = this.db.get<{ start_folder: string | null; messages: number | null }>("SELECT start_folder, json_extract(summary, '$.hasMessages') AS messages FROM sessions WHERE app_id = ?", appId);
    if (row?.start_folder === '' || row?.messages) return undefined;
    return row?.start_folder ?? null;
  }

  get(appId: AppSessionId, reader: Reader = 'owner'): SessionRecord | null {
    const row = this.db.get<SessionRow>('SELECT * FROM sessions WHERE app_id = ?', appId);
    if (!row) return null;
    return reader === 'owner' ? this.record(row) : readAs(this.record(row), this.readerRow(appId, reader));
  }

  // P5 O7 M4: the record a remote spawn claimed under `opId` launched (its `launchedBy.opId`), or null: how the services'
  // ledger reads back the outcome of a spawn whose process ended before it could keep it (machine-ops.ts).
  getByLaunchOp(opId: string): SessionRecord | null {
    const row = this.db.get<SessionRow>("SELECT * FROM sessions WHERE launched_by IS NOT NULL AND json_extract(launched_by, '$.opId') = ?", opId);
    return row ? this.record(row) : null;
  }

  // Board 940: the row with that engine id, else the row its joined continuation is keyed to (a superseded id resolves to
  // the session that went on). The store's own writes match the exact id or the described transcript, never through here.
  getByEngineId(sessionId: SessionId): SessionRecord | null {
    const row = this.resolveRow(sessionId);
    return row ? this.record(row) : null;
  }

  // Every engine session's record bound to an engine id, with its transcript's size and mtime while one is on disk.
  // Replay records are not among them: their ids live only as long as the host's runner. Board 940: bound by the
  // described transcript, with the record's engine id as `runsAs` where it is another.
  bindings(): Binding[] {
    this.rescanFolderlessOnce();
    const chains = this.chains();
    return this.db
      .all<{ engine_session_id: string; described_session_id: string | null; app_id: string; transcript_path: string | null; transcript_size: number | null; transcript_mtime_ms: number | null; person_facts?: string | null }>(
        "SELECT engine_session_id, described_session_id, app_id, transcript_path, transcript_size, transcript_mtime_ms, person_facts FROM sessions WHERE engine_session_id IS NOT NULL AND kind = 'engine'",
      )
      .map((row) => {
        const sessionId = (row.described_session_id ?? row.engine_session_id) as SessionId;
        return {
          sessionId,
          appSessionId: row.app_id as AppSessionId,
          size: row.transcript_path === null ? null : row.transcript_size,
          mtimeMs: row.transcript_path === null ? null : row.transcript_mtime_ms,
          facts: personOf(row).person?.v === PERSON_FACTS_VERSION,
          runsAs: runsAsOf(row),
          earlier: (chains.get(row.app_id) ?? []).filter((id) => id !== sessionId),
        };
      });
  }

  // Board 940 (§3, "One rescan"): a build before this one stored summaries without `continuedIn`, and a scan skips a
  // transcript whose size and mtime the index holds. Once per index every engine row's mtime is stored as -1, as
  // migration 4 did, so the next scan summarises each transcript again (one head-and-tail read each, once). The index
  // asks it as it opens, so only the rows a build before this one wrote are marked: a row this build writes is current.
  rescanForContinuationsOnce(): void {
    this.db.transaction(() => {
      if (this.db.get<{ value: string }>('SELECT value FROM index_meta WHERE key = ?', CONTINUATION_RESCAN_KEY)) return;
      this.db.run("UPDATE sessions SET transcript_mtime_ms = -1 WHERE transcript_path IS NOT NULL AND kind = 'engine'");
      this.db.run("INSERT INTO index_meta (key, value) VALUES (?, '1')", CONTINUATION_RESCAN_KEY);
    });
  }

  // Once per index (2026-11-23): discovery once stopped at the head window and stored no folder for a transcript whose
  // first `cwd` lay past it. Each such record's mtime is stored as -1, as migration 4 did, so the next scan summarises it
  // again and fills the folder; a record still without one after that is read again only when its transcript changes.
  private folderlessRescanned = false;
  private rescanFolderlessOnce(): void {
    if (this.folderlessRescanned) return;
    this.folderlessRescanned = true;
    this.db.transaction(() => {
      if (this.db.get<{ value: string }>('SELECT value FROM index_meta WHERE key = ?', FOLDERLESS_RESCAN_KEY)) return;
      this.db.run("UPDATE sessions SET transcript_mtime_ms = -1 WHERE directory = '' AND transcript_path IS NOT NULL AND kind = 'engine'");
      this.db.run("INSERT INTO index_meta (key, value) VALUES (?, '1')", FOLDERLESS_RESCAN_KEY);
    });
  }

  // Discovery: the record for the summary's engine id, created (with a fresh app id) when there is none. Overwrites the
  // engine-sourced columns; never pin, archive or read state; touches the title override only by the Title rule.
  // `advanced` is true when the transcript's last record moved past the one the index held (the unread rule's input);
  // a first sighting is not an advance. Board 940: the row is the one whose engine id is the summary's, else the one whose
  // facts describe that transcript (phase 1); a superseded transcript no row describes is ignored (the source has checked
  // that it did not diverge), its summary kept in its entry. The successor's first summary on a row that still describes
  // the old transcript is phase 2, once it holds a conversation row (before that it is ignored). A continued row keeps its first prompt, the engine titles the summary does not carry,
  // its root and the earliest birth time its chain has shown.
  // `upsertFromSummary` is for a summary the caller knows is no superseded transcript's (it throws for one); the source,
  // which meets every summary, asks `applySummary`, which answers `{ ignored: true }` instead.
  upsertFromSummary(summary: TranscriptSummary): Upserted {
    const result = this.applySummary(summary);
    if ('ignored' in result) throw new Error(`the summary of ${summary.sessionId} is ignored: its transcript is superseded, or a successor's with no conversation yet`);
    return result;
  }

  applySummary(summary: TranscriptSummary): Upserted | { ignored: true } {
    return this.db.transaction(() => {
      const existing = this.rowFor(summary.sessionId);
      if (existing === null) {
        const superseded = this.joinedFrom(summary.sessionId);
        if (superseded !== null) {
          this.keepSummary(superseded, summary);
          return { ignored: true as const };
        }
      }
      // Board 940, phase 2: the successor's first summary on a row whose facts are still the old transcript's
      const phase2 = existing !== null && existing.engine_session_id === summary.sessionId && existing.described_session_id != null && existing.described_session_id !== summary.sessionId;
      // A successor's transcript that holds no conversation row yet (created empty, or bookkeeping alone) has none of the
      // history phase 2 rebinds to, and phase 1's undo stands on the row still describing the old one: it is ignored, and
      // its next summary is read again, its size not stored (the panel's scalpel-4#5)
      if (phase2 && !summary.hasMessages) return { ignored: true as const };
      let split: TranscriptSummary | null = null; // the old transcript's summary, when the roots say Y does not repeat it
      let earlier: EntryRow[] = [];
      if (existing !== null && phase2) {
        const previous = existing.summary === null ? null : (JSON.parse(existing.summary) as TranscriptSummary);
        const path = this.path(existing);
        if (existing.root_uuid !== null && summary.rootUuid !== null && existing.root_uuid !== summary.rootUuid) {
          // §3, "The check": Y does not repeat X's history, so the two are kept apart, which is `/clear`'s outcome
          for (const entry of path) this.db.run("UPDATE session_continuations SET state = 'apart', app_id = NULL WHERE engine_session_id = ? AND successor = ?", entry.engine_session_id, entry.successor);
          // Earlier confirmed moves belong to the history, not to this unrelated successor. Detach them before
          // deriving either record, so neither its facts nor later hand-overs cross the split.
          earlier = this.db.all<EntryRow>("SELECT * FROM session_continuations WHERE app_id = ? AND state = 'joined'", existing.app_id);
          if (earlier.length) this.db.run("DELETE FROM session_continuations WHERE app_id = ? AND state = 'joined'", existing.app_id);
          split = previous;
        } else if (previous !== null && path.length > 0) this.keepSummary(path[0], previous);
      }
      // A summary that names no folder (a transcript read before its first row landed: writeFile creates the file empty,
      // and the watcher can hear it so) says nothing of where the session is: a record's membership and the columns
      // located from its folder stay as stored, and nothing is located for it. Locating the stored folder instead could
      // file it under another project (a project relocated off that folder, which another project then took) and could
      // run git in this transaction (a linked worktree the warm-up never saw, since it warms only the summary's folders).
      const kept = existing !== null && summary.relocatedCwd === null && summary.directory === null ? existing : null;
      const location = kept === null ? locate(summary.relocatedCwd ?? summary.directory) : null;
      // New chat (2026-10-01): the home directory is no project, so a chat that works in no project lists under Other
      // sessions (a project already made for it stays); nor is the folder such a chat gets (2026-12-22), or one inside it
      const projectId = location === null ? ((kept?.project_id ?? null) as ProjectId | null) : this.projects.projectAt(location, summary.hasMessages && location.projectDirectory !== homeDirectory() && !inChatFolder(location.projectDirectory ?? ''));
      // W9 (H2): the branch is what the transcript's latest record names, `HEAD` and empty being none. It is not kept from
      // the previous summary: a branch the engine stopped naming (a non-repository's `HEAD`, a detached checkout) must not
      // outlive it, and migration 3 cleared the `HEAD` an earlier summary stored.
      const branch = branchName(summary.gitBranch);
      // E3: a summary stored before migration 4 (re-upserted unvalidated by a rebind) has no root fields. Its mtime is
      // stored as -1, as migration 4 does, so the next scan reads it again and fills them while the row stays in `known`
      // and a removal is still seen.
      const preV4 = summary.birthtimeMs === undefined;
      const stored = { size: summary.size, mtimeMs: preV4 ? -1 : summary.mtimeMs };
      const located: Record<string, Value> =
        location === null
          ? {}
          : {
              project_id: projectId,
              directory: location.realpath ?? summary.relocatedCwd ?? summary.directory ?? existing?.directory ?? '',
              worktree_path: location.worktreePath,
              worktree_branch: location.worktreePath === null ? null : branch,
              // UX wave U8c-2 (§B): beside the columns above, which keep build F's rule, where the session was launched
              // and where its agent is, stamped with the size and mtime this write stores
              ...folderColumns(summary, location, stored, this.db.scoped('folder-reads', () => new FolderReads()), existing),
            };
      // Board 940 (§3, "The first prompt and the titles", "The family"): carried across on a continued row
      const carried = existing !== null && this.hasJoined(existing.app_id);
      // an older build could take the engine's word for a message with no content as the first prompt: it is none
      const heldPrompt = isNoContent(existing?.first_prompt) ? null : (existing?.first_prompt ?? null);
      const facts: Record<string, Value> = {
        ...located,
        branch,
        custom_title: summary.customTitle,
        ai_title: summary.aiTitle,
        // W11 (I1): a summary read before the first prompt reached the file keeps the prompt seeded at launch
        first_prompt: summary.firstPrompt ?? heldPrompt,
        engine_version: summary.engineVersion ?? existing?.engine_version ?? null,
        transcript_path: summary.transcriptPath,
        transcript_size: summary.size,
        transcript_mtime_ms: stored.mtimeMs,
        first_record_at: summary.firstRecordAt,
        last_record_at: summary.lastRecordAt,
        last_assistant_text: summary.lastAssistantText,
        summary: JSON.stringify(summary),
        ...(summary.hasMessages && existing?.launched_by && { start_folder: '' }),
        person_facts: summary.person === undefined ? null : JSON.stringify({ size: stored.size, mtimeMs: stored.mtimeMs, person: summary.person }),
        root_uuid: summary.rootUuid ?? null, // E3 (A-16)
        transcript_birthtime_ms: summary.birthtimeMs ?? null, // E3
        ...(phase2 && { described_session_id: null }), // board 940: the row describes its own engine session again
      };
      if (carried && existing !== null) {
        facts.first_prompt = heldPrompt ?? summary.firstPrompt;
        facts.custom_title = summary.customTitle ?? existing.custom_title;
        facts.ai_title = summary.aiTitle ?? existing.ai_title;
        facts.root_uuid = existing.root_uuid ?? summary.rootUuid ?? null;
        facts.transcript_birthtime_ms = earliest(existing.transcript_birthtime_ms, summary.birthtimeMs ?? null);
      }

      if (!existing) {
        const appId = randomUUID() as AppSessionId;
        const now = new Date().toISOString();
        this.db.insert('sessions', { app_id: appId, engine_session_id: summary.sessionId, only_session_id: summary.sessionId, ...facts, created_at: now, updated_at: now });
        this.changed(appId, 'discovered');
        this.bindingChanged(appId);
        if (projectId !== null) this.projects.sessionPresenceChanged();
        if (projectId !== null) this.projects.sessionJoined(projectId); // the project registry: a `.smns` folder it runs in is declared
        this.refoldFamilyOf(this.row(appId)); // E3
        return { record: this.requireRecord(appId), created: true, advanced: false };
      }

      // A transcript back after its removal (a relocation: removed, then seen at its new path) lifts the archive the
      // removal made; an archive the owner made is theirs and stays.
      if (existing.removed_at !== null) {
        facts.archived = false;
        facts.removed_at = null;
      }
      // A terminal `/rename` after a MAWS rename wins: the override yields once the engine's custom title moves.
      if (existing.title_override !== null && facts.custom_title !== existing.title_override_engine_title) {
        facts.title_override = null;
        facts.title_override_engine_title = null;
      }
      const advanced = existing.last_record_at !== null && summary.lastRecordAt !== null && summary.lastRecordAt > existing.last_record_at;
      const appId = existing.app_id as AppSessionId;
      // P5 O8 M6a: a new turn is unread for every member who has read the session here; the owners' unread is the source's
      // to set, by what this machine's windows show (source.ts)
      if (advanced) this.db.run('UPDATE reader_state SET unread = 1 WHERE app_session_id = ? AND unread = 0', appId);
      if ((projectId !== null && existing.transcript_path === null) || existing.project_id !== projectId) this.projects.sessionPresenceChanged();
      const family = familyKey(existing); // E3: the family it was in, before the write
      if (this.write(existing, facts)) this.changed(appId, 'facts');
      if (phase2) this.bindingChanged(appId); // board 940: the binding moves to the successor's transcript
      if (projectId !== null && existing.project_id !== projectId) this.projects.sessionJoined(projectId); // the project registry
      this.refoldFamilyOf(existing, family); // E3
      if (split !== null) {
        const history = this.applySummary(split);
        if ('record' in history) for (const edge of earlier) this.db.insert('session_continuations', { ...edge, app_id: history.record.appId });
      }
      return { record: this.requireRecord(appId), created: false, advanced };
    });
  }

  // `fs.sessionRemoved`: the transcript is gone (retention sweep, quarantine, the first half of a relocation). The
  // record stays, archived, with no path; `removed_at` marks the archive as the removal's, so a transcript that comes
  // back lifts it. A record the owner had archived already keeps the owner's archive, unmarked. Board 940: the row whose
  // facts describe the transcript; a tombstone of the transcript goes with its file.
  markTranscriptRemoved(sessionId: SessionId): SessionRecord | null {
    return this.db.transaction(() => {
      this.db.run("DELETE FROM session_continuations WHERE engine_session_id = ? AND state = 'joined' AND app_id IS NULL", sessionId);
      const existing = this.rowFor(sessionId);
      if (!existing) return null;
      const values: Record<string, Value> = { archived: true, transcript_path: null };
      if (existing.archived === 0) values.removed_at = new Date().toISOString();
      if (existing.project_id !== null && existing.transcript_path !== null) this.projects.sessionPresenceChanged();
      if (this.write(existing, values)) this.changed(existing.app_id as AppSessionId, 'facts');
      return this.requireRecord(existing.app_id as AppSessionId);
    });
  }

  // A foreign holder from the registry. A record MAWS itself holds (`self`, C3's) stays self: a foreign holder makes it
  // contested (W7, `contestedBy`) and its end makes it plain self again.
  setHolder(sessionId: SessionId, holder: Holder): SessionRecord | null {
    return this.db.transaction(() => {
      const existing = this.db.get<SessionRow>('SELECT * FROM sessions WHERE engine_session_id = ?', sessionId);
      if (!existing) return null;
      const appId = existing.app_id as AppSessionId;
      const next = (JSON.parse(existing.holder) as Holder).kind === 'self' ? contested(holder) : holder;
      if (this.write(existing, { holder: JSON.stringify(next) })) this.changed(appId, 'holder');
      return this.requireRecord(appId);
    });
  }

  // How a session held elsewhere stands, in its process's own word (`fs.heldChanged`); null once nothing holds it.
  setHeld(sessionId: SessionId, held: HeldState | null): void {
    if (JSON.stringify(this.held.get(sessionId) ?? null) === JSON.stringify(held)) return;
    if (held === null) this.held.delete(sessionId);
    else this.held.set(sessionId, held);
    this.db.transaction(() => {
      const existing = this.db.get<{ app_id: AppSessionId }>('SELECT app_id FROM sessions WHERE engine_session_id = ?', sessionId);
      if (existing) this.changed(existing.app_id, 'holder');
    });
  }

  // C10 start: D-16's start-time reset. C3 owns no process when the app starts, so every `self` holder a previous run
  // left is stale: each becomes `none` (a terminal or job that holds it now arrives as fs.holderChanged, which `self`
  // would have refused). Answers how many records it reset.
  resetSelfHolders(): number {
    return this.db.transaction(() => {
      const held = this.db.all<SessionRow>('SELECT * FROM sessions').filter((row) => (JSON.parse(row.holder) as Holder).kind === 'self');
      for (const row of held) if (this.write(row, { holder: JSON.stringify({ kind: 'none' }) })) this.changed(row.app_id as AppSessionId, 'holder');
      return held.length;
    });
  }
  // C10 end

  // C3 and C10: a record before the engine has a session id. A caller-supplied id that already has a row answers
  // `exists` with that row, so a restart reconciliation reuses it.
  createForLaunch(init: LaunchInit): { ok: true; record: SessionRecord } | { ok: false; reason: 'exists'; record: SessionRecord } {
    return this.db.transaction(() => {
      const appId = init.appSessionId ?? (randomUUID() as AppSessionId);
      if (!UUID_V4.test(appId)) throw new Error(`not a UUID v4: ${appId}`);
      const existing = this.get(appId);
      if (existing) return { ok: false, reason: 'exists', record: existing };
      const membership = this.projects.resolveMembership(init.directory);
      const now = new Date().toISOString();
      this.db.insert('sessions', {
        app_id: appId,
        project_id: membership.projectId,
        directory: init.directory,
        additional_directories: JSON.stringify(init.additionalDirectories),
        worktree_path: init.worktree?.path ?? null,
        worktree_branch: init.worktree?.branch ?? null,
        model_requested: init.model.requested,
        model_resolved: init.model.resolved,
        effort: init.effort,
        pm_requested: init.permissionMode.requested,
        pm_effective: init.permissionMode.effective,
        pm_refusal: init.permissionMode.refusal,
        first_prompt: init.firstPrompt ?? null,
        ...(init.lineage ? { lineage: JSON.stringify(init.lineage), lineage_source: 'intent' } : {}), // E3 (X11)
        ...(init.launchedBy ? { launched_by: JSON.stringify(init.launchedBy) } : {}), // P5 O7 M4
        ...(init.startFolder && { start_folder: init.startFolder }),
        ...(init.mawsTools ? { maws_tools: JSON.stringify(init.mawsTools) } : {}), // board ticket 421
        created_at: now,
        updated_at: now,
      });
      if (membership.projectId !== null) {
        this.projects.usedByMaws(membership.projectId);
        this.projects.sessionPresenceChanged();
        this.projects.sessionJoined(membership.projectId); // the project registry: a `.smns` folder it runs in is declared
      }
      this.changed(appId, 'live');
      return { ok: true, record: this.requireRecord(appId) };
    });
  }

  // C3: a status carrying the engine's session id, the first or a different one (the engine's `/clear` starts a new
  // transcript under the same process; C3 live acceptance, 2026-09-29). The host learns the pair through `onBinding`
  // (fs.bind), which replaces whatever pair the app id held. `bindRow` says what a rebind does to the old transcript.
  bindEngineId(appId: AppSessionId, sessionId: SessionId): SessionRecord {
    return this.db.transaction(() => {
      const existing = this.row(appId);
      this.bindRow(existing, sessionId, 'live');
      return this.requireRecord(appId);
    });
  }

  // C10: clears the engine id (and, through `onBinding`, the host's pair: fs.unbind), everything else untouched. A
  // transcript later discovered under that engine id becomes a fresh record.
  unbindEngineId(appId: AppSessionId): SessionRecord {
    return this.db.transaction(() => {
      const existing = this.row(appId);
      if (this.write(existing, { engine_session_id: null })) {
        this.changed(appId, 'update');
        this.bindingChanged(appId);
      }
      return this.requireRecord(appId);
    });
  }

  // C3's `toSessionRecordPatch(status)`, applied as it stands: the engine id binds, the holder is C3's to set. A null
  // engine id or version is one the engine has not reported yet (before its first frame): the record's value stands.
  applyEngineStatus(appId: AppSessionId, patch: SessionRecordPatch): SessionRecord {
    return this.db.transaction(() => {
      const existing = this.row(appId);
      if (patch.engineSessionId !== undefined && patch.engineSessionId !== null) this.bindRow(existing, patch.engineSessionId, 'live');
      if (patch.holder?.kind === 'self' && existing.project_id !== null) this.projects.usedByMaws(existing.project_id as ProjectId);
      const values: Record<string, Value> = {};
      if (patch.engineVersion !== undefined && patch.engineVersion !== null) values.engine_version = patch.engineVersion;
      if (patch.holder !== undefined) values.holder = JSON.stringify(patch.holder);
      if (patch.gateway !== undefined) {
        values.gateway_routed = patch.gateway.routed;
        values.gateway_base_url = patch.gateway.baseUrl;
        values.gateway_auto_mode_server = patch.gateway.autoModeServer;
        // P5 O7 M9: the route is the launch's choice (setRoute), which a status carrying none (an older host's) leaves
        // standing; what was observed is the status's alone
        if (patch.gateway.route !== undefined) values.gateway_route = patch.gateway.route;
        values.gateway_observed = patch.gateway.observed === undefined ? null : JSON.stringify(patch.gateway.observed);
      }
      if (patch.model !== undefined) {
        values.model_requested = patch.model.requested;
        values.model_resolved = patch.model.resolved;
      }
      if (patch.effort !== undefined) values.effort = patch.effort;
      if (patch.permissionMode !== undefined) {
        values.pm_requested = patch.permissionMode.requested;
        values.pm_effective = patch.permissionMode.effective;
        values.pm_refusal = patch.permissionMode.refusal;
      }
      if (this.write(this.row(appId), values)) this.changed(appId, 'live');
      return this.requireRecord(appId);
    });
  }

  // The pull requests a status says the session created: those the row lacks are added, and nothing ever takes one out.
  addPullRequests(appId: AppSessionId, created: readonly CreatedPull[]): void {
    this.db.transaction(() => {
      const existing = this.row(appId);
      const kept = pullRequestsOf(existing).pullRequests ?? [];
      const all = withCreated(kept, created);
      if (all !== kept && this.write(existing, { pull_requests: JSON.stringify(all) })) this.changed(appId, 'live');
    });
  }

  // The human has seen the session up to `cursor`: lastSeen moves and unread clears.
  markSeen(appId: AppSessionId, cursor: { messageUuid: MessageUuid | null; at: string }, reader: Reader = 'owner'): SessionRecord {
    if (reader !== 'owner') return this.setReader(appId, reader, { last_seen_uuid: cursor.messageUuid, last_seen_at: cursor.at, unread: 0 });
    return this.set(appId, { last_seen_uuid: cursor.messageUuid, last_seen_at: cursor.at, unread: false }, 'update');
  }

  // The Messages page (docs/doperpowers/specs/2026-12-24-messages-page-design.md): the person read `ids` there, and did
  // not look at the session, so the look stays where it is. A look keeps them too: a session on screen is still listed by
  // the look before it, and what they had read stays read. Of those kept before, `still` says which matter yet.
  readAhead(appId: AppSessionId, ids: readonly string[], still: (id: string) => boolean = () => true): SessionRecord {
    const all = [...new Set([...(readAheadOf(this.row(appId)).readAhead ?? []).filter(still), ...ids])].slice(-READ_AHEAD_MAX);
    return this.set(appId, { read_ahead: all.length === 0 ? null : JSON.stringify(all) }, 'update');
  }

  // When the session's transcript last moved, epoch ms; null where it has none.
  movedAt(appId: AppSessionId): number | null {
    const row = this.db.get<{ last_record_at: string | null }>('SELECT last_record_at FROM sessions WHERE app_id = ?', appId);
    return row?.last_record_at == null ? null : Date.parse(row.last_record_at);
  }

  setUnread(appId: AppSessionId, unread: boolean, reader: Reader = 'owner'): SessionRecord {
    if (reader !== 'owner') return this.setReader(appId, reader, { unread: unread ? 1 : 0 });
    return this.set(appId, { unread }, 'update');
  }

  setPinned(appId: AppSessionId, pinned: boolean, reader: Reader = 'owner'): SessionRecord {
    if (reader !== 'owner') return this.setReader(appId, reader, { pinned: pinned ? 1 : 0 });
    return this.set(appId, { pinned }, 'update');
  }

  // P5 O7 M9 (fix round, item 1): the route a launch of the session chose, recorded at the launch whatever the host it
  // runs on carries on the wire, so a later resume reads the choice and not the legacy field; null: no such record (a
  // bootstrap launch's id)
  setRoute(appId: AppSessionId, route: Route): SessionRecord | null {
    return this.get(appId) === null ? null : this.set(appId, { gateway_route: route }, 'update');
  }

  // The question sheet's C7: the set of MAWS's tools the first launch MAWS makes of a session found on disk serves, written
  // whole (the full set too, so its later launches read it as the conversation's own) and once
  fixMawsTools(appId: AppSessionId, set: MawsToolSet): void {
    this.db.transaction(() => {
      if (this.write(this.row(appId), { maws_tools: this.row(appId).maws_tools ?? JSON.stringify(set) })) this.changed(appId, 'update');
    });
  }

  // C10's rename with provenance (the override of the Title rule; null clears it), archive, and a launch's worktree
  // and branch.
  update(appId: AppSessionId, patch: { title?: { text: string; source: 'user' | 'tool' } | null; archived?: boolean; worktree?: SessionRecord['worktree']; branch?: string | null }): SessionRecord {
    return this.db.transaction(() => {
      const existing = this.row(appId);
      const values: Record<string, Value> = {};
      if (patch.title !== undefined) {
        values.title_override = patch.title === null ? null : JSON.stringify({ text: patch.title.text, source: patch.title.source });
        values.title_override_engine_title = patch.title === null ? null : existing.custom_title;
      }
      if (patch.archived !== undefined) {
        values.archived = patch.archived;
        values.removed_at = null; // the owner's act owns the flag from now on
      }
      if (patch.worktree !== undefined) {
        values.worktree_path = patch.worktree?.path ?? null;
        values.worktree_branch = patch.worktree?.branch ?? null;
      }
      if (patch.branch !== undefined) values.branch = patch.branch;
      if (this.write(existing, values)) this.changed(appId, 'update');
      return this.requireRecord(appId);
    });
  }

  // M5's replay runs: a `kind: 'replay'` record under the run's fresh ids, titled by the fixture (the override, `tool`).
  createReplay(init: { appId: AppSessionId; sessionId: SessionId; title: string }): SessionRecord {
    return this.db.transaction(() => {
      const now = new Date().toISOString();
      this.db.insert('sessions', {
        app_id: init.appId,
        engine_session_id: init.sessionId,
        only_session_id: init.sessionId,
        directory: '',
        title_override: JSON.stringify({ text: init.title, source: 'tool' }),
        kind: 'replay',
        created_at: now,
        updated_at: now,
      });
      // No binding notice: the engine host binds a replay's ids itself when it launches the run (M5).
      this.changed(init.appId, 'replay');
      return this.requireRecord(init.appId);
    });
  }

  // Board 940 start (docs/doperpowers/specs/2026-12-01-continued-session-design.md, §3)

  // The fact "`from` continues in `to`", applied (§3's first table) after the source's rule allowed it. Idempotent: an
  // edge already recorded, `from` joined to another successor (the source sets that edge apart first when `from`
  // diverged), a row MAWS itself holds, and `from` equal to `to` are each nothing. A row at `from` and none at `to`: the
  // row is re-pointed to `to`, with `to`'s holder (`opts.holder`, else none) in the same transaction, and keeps
  // describing its transcript until `to`'s first summary. No row at `from` and one `to` resolves to: the edge is recorded
  // against that row, which takes the chain's first prompt, titles, root and earliest birth time where it lacks them;
  // roots that are both known and differ set the edge apart instead and make `from`'s summary a row of its own. A row at
  // both ends: two rows stay, nothing recorded.
  continueSession(from: SessionId, to: SessionId, source: ContinuationSource, opts: ContinueOptions = {}): { outcome: ContinueOutcome; appId: AppSessionId | null } {
    return this.db.transaction(() => {
      const none = { outcome: 'none' as const, appId: null };
      if (from === to || this.entry(from, to) !== null || this.joinedFrom(from) !== null) return none;
      const rx = this.db.get<SessionRow>('SELECT * FROM sessions WHERE engine_session_id = ?', from);
      if (rx !== null && (JSON.parse(rx.holder) as Holder).kind === 'self') return none;
      const ty = this.resolveRow(to);
      if (rx !== null && ty === null) {
        const appId = rx.app_id as AppSessionId;
        const stored = rx.described_session_id == null && rx.summary !== null ? (JSON.parse(rx.summary) as TranscriptSummary) : null;
        this.insertEntry(from, to, appId, 'joined', source, evidenceOf(from, to, opts, stored), null);
        this.write(rx, { engine_session_id: to, described_session_id: rx.described_session_id ?? from, holder: JSON.stringify(opts.holder ?? NO_HOLDER) });
        this.changed(appId, 'facts');
        this.bindingChanged(appId);
        return { outcome: 'continued' as const, appId };
      }
      if (rx === null && ty !== null) {
        const appId = ty.app_id as AppSessionId;
        const old = opts.summary ?? null;
        if (old?.rootUuid != null && ty.root_uuid !== null && old.rootUuid !== ty.root_uuid) {
          this.insertEntry(from, to, null, 'apart', source, evidenceOf(from, to, opts, old), old);
          if (this.rowFor(from) === null) this.applySummary(old);
          return { outcome: 'apart' as const, appId: null };
        }
        this.insertEntry(from, to, appId, 'joined', source, evidenceOf(from, to, opts, old), old);
        const family = familyKey(ty);
        const carry: Record<string, Value> =
          old === null
            ? {}
            : {
                first_prompt: old.firstPrompt ?? ty.first_prompt,
                custom_title: ty.custom_title ?? old.customTitle,
                ai_title: ty.ai_title ?? old.aiTitle,
                root_uuid: ty.root_uuid ?? old.rootUuid ?? null,
                transcript_birthtime_ms: earliest(ty.transcript_birthtime_ms, old.birthtimeMs ?? null),
              };
        this.write(ty, carry);
        this.changed(appId, 'facts');
        this.bindingChanged(appId); // its chain names `from` now (§4, `earlier`)
        this.refoldFamilyOf(ty, family);
        return { outcome: 'recorded' as const, appId };
      }
      return rx !== null && ty !== null ? { outcome: 'kept-two' as const, appId: null } : none;
    });
  }

  // The edge `from` → `to` is apart, for good, and `from` is its own session again (§3, "A superseded session that runs
  // again"): a row in phase 1 names `from` again (holder none, for the source to put `from`'s on) and takes `summary`;
  // otherwise `from` becomes a row of its own from `summary` or the one its entry kept, unless it has a row already. An
  // edge never recorded is recorded apart, and `from`'s row, if any, is left as it is. Answers `from`'s row, or null.
  setApart(from: SessionId, to: SessionId, summary: TranscriptSummary | null): SessionRecord | null {
    return this.db.transaction(() => {
      const entry = this.entry(from, to);
      if (entry === null) {
        this.insertEntry(from, to, null, 'apart', 'registry', { seamAt: null, clearTo: null }, summary);
        return this.ownRow(from, summary);
      }
      if (entry.state === 'apart') return this.exactRecord(from);
      const owner = entry.app_id === null ? null : this.db.get<SessionRow>('SELECT * FROM sessions WHERE app_id = ?', entry.app_id);
      if (owner !== null && owner.described_session_id === from) {
        for (const edge of this.path(owner)) this.db.run('DELETE FROM session_continuations WHERE engine_session_id = ? AND successor = ?', edge.engine_session_id, edge.successor);
        this.insertEntry(from, to, null, 'apart', entry.source, { seamAt: entry.seam_at, clearTo: entry.clear_to }, summary ?? parsed(entry.summary));
        this.write(owner, { engine_session_id: from, described_session_id: null, holder: JSON.stringify(NO_HOLDER) });
        this.changed(owner.app_id as AppSessionId, 'facts');
        this.bindingChanged(owner.app_id as AppSessionId);
        if (summary !== null) this.applySummary(summary);
        return this.requireRecord(owner.app_id as AppSessionId);
      }
      const kept = summary ?? parsed(entry.summary);
      this.db.run("UPDATE session_continuations SET state = 'apart', app_id = NULL, summary = ? WHERE engine_session_id = ? AND successor = ?", kept === null ? null : JSON.stringify(kept), from, to);
      if (owner !== null) {
        this.changed(owner.app_id as AppSessionId, 'facts');
        this.bindingChanged(owner.app_id as AppSessionId); // its chain no longer names `from`
      }
      return this.ownRow(from, kept);
    });
  }

  // §3, "A phase-1 continuation whose successor stops being held is undone": a row that describes another transcript
  // than its engine session's names that transcript's session again with `holder`, and the entries between the two are
  // deleted. Null, and nothing done, for any other row.
  withdrawContinuation(appId: AppSessionId, holder: Holder = NO_HOLDER): SessionRecord | null {
    return this.db.transaction(() => {
      const row = this.db.get<SessionRow>('SELECT * FROM sessions WHERE app_id = ?', appId);
      if (row === null || row.described_session_id == null || row.described_session_id === row.engine_session_id) return null;
      for (const edge of this.path(row)) this.db.run('DELETE FROM session_continuations WHERE engine_session_id = ? AND successor = ?', edge.engine_session_id, edge.successor);
      this.write(row, { engine_session_id: row.described_session_id, described_session_id: null, holder: JSON.stringify(holder) });
      this.changed(appId, 'facts');
      this.bindingChanged(appId);
      return this.requireRecord(appId);
    });
  }

  // The id of the transcript the record's facts describe: its engine session's, but in phase 1; null with no engine session.
  describedSessionOf(appId: AppSessionId): SessionId | null {
    const row = this.db.get<{ engine_session_id: string | null; described_session_id: string | null }>('SELECT engine_session_id, described_session_id FROM sessions WHERE app_id = ?', appId);
    return ((row?.described_session_id ?? row?.engine_session_id) ?? null) as SessionId | null;
  }

  // The row whose engine id is `sessionId` (no superseded id resolves here).
  getExact(sessionId: SessionId): SessionRecord | null {
    return this.exactRecord(sessionId);
  }

  // The row whose facts describe the transcript of `sessionId`: the row with that engine id, else one in phase 1.
  describing(sessionId: SessionId): SessionRecord | null {
    const row = this.rowFor(sessionId);
    return row === null ? null : this.record(row);
  }

  // The summary the index holds of the transcript of `sessionId`, when a row describes it.
  summaryOfTranscript(sessionId: SessionId): TranscriptSummary | null {
    const row = this.rowFor(sessionId);
    const summary = parsed(row?.summary ?? null);
    return summary?.sessionId === sessionId ? summary : null;
  }

  // The transcripts of the rows that could be a transcript's predecessor (§3, "A new transcript looks for its
  // predecessor"): those the rows with this root uuid describe (a phase-1 row's is the old session's), born no later
  // than `bornBy`, while on disk.
  withRoot(rootUuid: string, bornBy: number | null): SessionId[] {
    return this.db
      .all<{ described: string }>(
        `SELECT coalesce(described_session_id, engine_session_id) AS described FROM sessions WHERE root_uuid = ? AND engine_session_id IS NOT NULL AND kind = 'engine' AND transcript_path IS NOT NULL
          AND (? IS NULL OR transcript_birthtime_ms IS NULL OR transcript_birthtime_ms <= ?)`,
        rootUuid,
        bornBy,
        bornBy,
      )
      .map((row) => row.described as SessionId);
  }

  // The edge `from` → `to`, joined or apart, or null.
  continuation(from: SessionId, to: SessionId): Continuation | null {
    const entry = this.entry(from, to);
    return entry === null ? null : continuationOf(entry);
  }

  // The question sheet's C8 (N2): an edge `from` → another the index holds, joined or set apart, the joined one first;
  // null where it holds none. A session with one went on in another at some point, whatever it wrote since.
  anyContinuationFrom(from: SessionId): Continuation | null {
    const entry = this.db.get<EntryRow>("SELECT * FROM session_continuations WHERE engine_session_id = ? ORDER BY CASE state WHEN 'joined' THEN 0 ELSE 1 END LIMIT 1", from);
    return entry === null ? null : continuationOf(entry);
  }

  // `from`'s joined edge (a tombstone included): `from` is superseded while it has one.
  continuationFrom(from: SessionId): Continuation | null {
    const entry = this.joinedFrom(from);
    return entry === null ? null : continuationOf(entry);
  }

  // The joined edges from the transcript a phase-1 row describes to its engine session, in order; empty for a row that
  // describes its own.
  pathOf(appId: AppSessionId): Continuation[] {
    const row = this.db.get<SessionRow>('SELECT * FROM sessions WHERE app_id = ?', appId);
    return row === null ? [] : this.path(row).map(continuationOf);
  }

  // What is known of `from` past its seam: the seam where it was estimated and is now read (never moved back), and how far
  // `from` is clear (never moved back).
  noteClear(from: SessionId, to: SessionId, evidence: { seamAt?: number | null; clearTo: number }): void {
    this.db.run(
      'UPDATE session_continuations SET seam_at = coalesce(?, seam_at), clear_to = max(coalesce(clear_to, 0), ?) WHERE engine_session_id = ? AND successor = ?',
      evidence.seamAt ?? null,
      evidence.clearTo,
      from,
      to,
    );
  }

  // §3, "When a fact is applied": the facts a scan will not bring again, read back at the source's start. Every row whose
  // stored summary carries a continuation with nothing written after it, and no entry for that edge.
  pendingFacts(): PendingFact[] {
    const rows = this.db.all<{ summary: string }>("SELECT summary FROM sessions WHERE summary IS NOT NULL AND json_extract(summary, '$.continuedIn') IS NOT NULL");
    return rows.flatMap(({ summary: text }) => {
      const summary = JSON.parse(text) as TranscriptSummary;
      const to = summary.continuedIn;
      if (to === undefined || summary.continuedThenWrote !== false || this.entry(summary.sessionId, to) !== null) return [];
      return [{ from: summary.sessionId, to, seamAt: summary.continuedAt ?? null, clearTo: summary.size, summary }];
    });
  }
  // Board 940 end

  // Deletes the row (its drafts and attention items go with it). Removing an id with no row does nothing.
  remove(appId: AppSessionId): void {
    this.db.transaction(() => {
      const existing = this.get(appId);
      if (existing) this.deleteRow(existing);
    });
  }

  // After commit, once per record per transaction, with the record as committed, the transaction's first cause for it,
  // and the revision stamped for this change.
  onChange(listener: (record: SessionRecord, cause: ChangeCause, revision: number) => void): () => void {
    this.changeListeners.add(listener);
    return () => void this.changeListeners.delete(listener);
  }

  // After commit, per record whose engine id changed, in commit order.
  onBinding(listener: (change: BindingChange) => void): () => void {
    this.bindingListeners.add(listener);
    return () => void this.bindingListeners.delete(listener);
  }

  // Records filed by the membership rule before it folded linked worktrees (C4 execution document, Decision Log,
  // 2026-10-01): discovery re-summarises only transcripts that changed, so a session in a linked worktree would otherwise
  // stay in that worktree's own project until its transcript moves. Each visible project whose directory now locates in
  // another project's worktree gives its sessions to that project, each keeping a worktree it already had (a managed one
  // made inside the linked worktree) and otherwise taking the linked worktree's root; a project discovery made is hidden
  // then, while one the owner added stays. Run once per start, once `warmLinkedWorktrees` has answered the visible
  // projects' directories (IndexSessionSource.start), so its `locate` calls read the cache rather than run git; answers
  // how many records moved.
  refoldLinkedWorktrees(): number {
    return this.db.transaction(() => {
      let moved = 0;
      for (const folded of this.projects.inWorktrees()) {
        const projectId = this.projects.projectAt(folded.location, true);
        for (const row of this.db.all<SessionRow>('SELECT * FROM sessions WHERE project_id = ?', folded.id)) {
          const values = { project_id: projectId, worktree_path: row.worktree_path ?? folded.location.worktreePath, worktree_branch: row.worktree_branch ?? row.branch };
          if (!this.write(row, values)) continue;
          this.projects.sessionPresenceChanged();
          this.changed(row.app_id as AppSessionId, 'facts');
          moved += 1;
        }
        if (folded.origin === 'discovered') this.projects.hide(folded.id);
      }
      return moved;
    });
  }

  // The checkouts that went or came back while nothing was written of their sessions (2026-12-23; U8c's Decision Log 26): a
  // session's folder is judged at its transcript's next row, which a finished session has none of. Once per start, beside
  // the refold, the rows whose folder is no longer there, or was gone and is there again, are judged by the same rule from
  // the summary they hold; every other row costs its folders' realpaths. Answers how many records changed.
  refreshGoneFolders(): number {
    return this.db.transaction(() => {
      const reads = this.db.scoped('folder-reads', () => new FolderReads());
      const there = (folder: string | null) => folder === null || folder === '' || isThere(folder, reads);
      let changed = 0;
      const rows = this.db.all<{ app_id: AppSessionId; directory: string; worktree_path: string | null; newest: string | null; checkout: string | null; cwd: string | null }>(
        "SELECT app_id, directory, worktree_path, json_extract(summary, '$.newestCwd') AS newest, json_extract(agent_folder, '$.checkout') AS checkout, json_extract(agent_folder, '$.cwd') AS cwd FROM sessions WHERE summary IS NOT NULL AND directory <> ''",
      );
      for (const { app_id, directory, worktree_path, newest, checkout, cwd } of rows) {
        const gone = !there(directory) || !there(worktree_path) || !there(newest) || !there(checkout);
        if (gone === (cwd === '')) continue;
        const row = this.row(app_id);
        const home = { realpath: reads.resolved(directory), worktreePath: worktree_path };
        const stamp = { size: row.transcript_size ?? 0, mtimeMs: row.transcript_mtime_ms ?? 0 };
        if (!this.write(row, { ...folderColumns(JSON.parse(row.summary!) as TranscriptSummary, home, stamp, reads, row) })) continue;
        this.changed(app_id, 'facts');
        changed += 1;
      }
      return changed;
    });
  }

  // The project registry (Interfaces §G's `relocate`): a merged row's sessions are filed under the located row.
  moveProject(from: ProjectId, to: ProjectId): void {
    for (const row of this.db.all<SessionRow>('SELECT * FROM sessions WHERE project_id = ?', from)) if (this.write(row, { project_id: to })) this.changed(row.app_id as AppSessionId, 'facts');
  }

  // Sessions without a project whose directory is `directory` or lies in one of its worktrees join a new project.
  attachOrphans(projectId: ProjectId, directory: string): void {
    const rows = this.db.all<SessionRow>(
      "SELECT * FROM sessions WHERE project_id IS NULL AND (directory = ? OR directory LIKE ? ESCAPE '\\')",
      directory,
      `${directory.replace(/[\\%_]/g, (c) => `\\${c}`)}/.claude/worktrees/%`,
    );
    for (const row of rows) if (this.write(row, { project_id: projectId })) this.changed(row.app_id as AppSessionId, 'facts');
  }

  // A member's write, to their own row (made at their first): the session row is untouched, so no change is announced and
  // no revision taken (the record every subscriber holds is the owners', unchanged). Answers the record as they read it.
  private setReader(appId: AppSessionId, member: string, values: Partial<ReaderRow>): SessionRecord {
    return this.db.transaction(() => {
      const record = this.requireRecord(appId);
      const next = { ...(this.readerRow(appId, member) ?? UNSEEN), ...values };
      this.db.run(
        'INSERT INTO reader_state (app_session_id, member, pinned, last_seen_uuid, last_seen_at, unread) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (app_session_id, member) DO UPDATE SET pinned = excluded.pinned, last_seen_uuid = excluded.last_seen_uuid, last_seen_at = excluded.last_seen_at, unread = excluded.unread',
        appId,
        member,
        next.pinned,
        next.last_seen_uuid,
        next.last_seen_at,
        next.unread,
      );
      return readAs(record, next);
    });
  }

  private readerRow(appId: AppSessionId, member: string): ReaderRow | undefined {
    return this.db.get<ReaderRow>('SELECT pinned, last_seen_uuid, last_seen_at, unread FROM reader_state WHERE app_session_id = ? AND member = ?', appId, member) ?? undefined;
  }

  // Board 940 start: the store's lookups. `rowFor`: the row whose engine id is `sessionId`, else the one whose facts
  // describe it (phase 1); the store's own writes match through it. `resolveRow`: the row with that engine id, else the
  // one its joined edge is keyed to (T(Y) in §3).
  // A row in phase 1 is found through its first edge (the transcript it describes is that edge's old id), whose key is
  // indexed; `described_session_id` has no index of its own.
  private rowFor(sessionId: SessionId): SessionRow | null {
    return (
      this.db.get<SessionRow>('SELECT * FROM sessions WHERE engine_session_id = ?', sessionId) ??
      this.db.get<SessionRow>("SELECT s.* FROM session_continuations c JOIN sessions s ON s.app_id = c.app_id WHERE c.engine_session_id = ? AND c.state = 'joined' AND s.described_session_id = ?", sessionId, sessionId)
    );
  }

  private resolveRow(sessionId: SessionId): SessionRow | null {
    return (
      this.db.get<SessionRow>('SELECT * FROM sessions WHERE engine_session_id = ?', sessionId) ??
      this.db.get<SessionRow>("SELECT s.* FROM sessions s JOIN session_continuations c ON c.app_id = s.app_id WHERE c.engine_session_id = ? AND c.state = 'joined'", sessionId)
    );
  }

  private entry(from: SessionId, to: SessionId): EntryRow | null {
    return this.db.get<EntryRow>('SELECT * FROM session_continuations WHERE engine_session_id = ? AND successor = ?', from, to);
  }

  private joinedFrom(from: SessionId): EntryRow | null {
    return this.db.get<EntryRow>("SELECT * FROM session_continuations WHERE engine_session_id = ? AND state = 'joined'", from);
  }

  private hasJoined(appId: string): boolean {
    return this.db.get("SELECT 1 AS present FROM session_continuations WHERE app_id = ? AND state = 'joined' LIMIT 1", appId) !== null;
  }

  private insertEntry(from: SessionId, to: SessionId, appId: AppSessionId | null, state: 'joined' | 'apart', source: ContinuationSource, evidence: { seamAt: number | null; clearTo: number | null }, summary: TranscriptSummary | null): void {
    this.db.insert('session_continuations', {
      engine_session_id: from,
      successor: to,
      app_id: appId,
      state,
      seam_at: evidence.seamAt,
      clear_to: evidence.clearTo,
      summary: summary === null ? null : JSON.stringify(summary),
      source,
      at: new Date().toISOString(),
    });
  }

  private keepSummary(entry: EntryRow, summary: TranscriptSummary): void {
    this.db.run('UPDATE session_continuations SET summary = ? WHERE engine_session_id = ? AND successor = ?', JSON.stringify(summary), entry.engine_session_id, entry.successor);
  }

  // The joined edges keyed to `row` from the transcript it describes to its engine session, in order.
  private path(row: SessionRow): EntryRow[] {
    const edges: EntryRow[] = [];
    if (row.described_session_id == null) return edges;
    for (let at = row.described_session_id; at !== row.engine_session_id && edges.length < CHAIN_LIMIT; ) {
      const edge = this.db.get<EntryRow>("SELECT * FROM session_continuations WHERE engine_session_id = ? AND app_id = ? AND state = 'joined'", at, row.app_id);
      if (edge === null) break;
      edges.push(edge);
      at = edge.successor;
    }
    return edges;
  }

  // `from`'s row; else one made from `summary` when `from` is not superseded by another edge; else null.
  private ownRow(from: SessionId, summary: TranscriptSummary | null): SessionRecord | null {
    const own = this.exactRecord(from);
    if (own !== null || summary === null || this.joinedFrom(from) !== null) return own;
    const made = this.applySummary(summary);
    return 'record' in made ? made.record : null;
  }

  private exactRecord(sessionId: SessionId): SessionRecord | null {
    const row = this.db.get<SessionRow>('SELECT * FROM sessions WHERE engine_session_id = ?', sessionId);
    return row === null ? null : this.record(row);
  }

  private record(row: SessionRow): SessionRecord {
    return toRecord(row, this.chains(row.app_id).get(row.app_id), this.heldOf(row));
  }

  private heldOf(row: SessionRow): HeldState | undefined {
    return row.engine_session_id === null ? undefined : this.held.get(row.engine_session_id as SessionId);
  }

  // Each row's `continuedFrom`: its joined edges' old ids, an id before its successor where both are among them, else in
  // the order the edges were made.
  private chains(appId?: string): Map<string, SessionId[]> {
    const where = appId === undefined ? 'app_id IS NOT NULL' : 'app_id = ?';
    const edges = this.db.all<{ app_id: string; engine_session_id: string; successor: string }>(
      `SELECT app_id, engine_session_id, successor FROM session_continuations WHERE ${where} AND state = 'joined' ORDER BY at, rowid`,
      ...(appId === undefined ? [] : [appId]),
    );
    const byRow = new Map<string, { from: string; to: string }[]>();
    for (const edge of edges) byRow.set(edge.app_id, [...(byRow.get(edge.app_id) ?? []), { from: edge.engine_session_id, to: edge.successor }]);
    return new Map([...byRow].map(([id, list]) => [id, chainOrder(list)]));
  }
  // Board 940 end

  private set(appId: AppSessionId, values: Record<string, Value>, cause: ChangeCause): SessionRecord {
    return this.db.transaction(() => {
      if (this.write(this.row(appId), values)) this.changed(appId, cause);
      return this.requireRecord(appId);
    });
  }

  // A live process's engine id binds its app session. Another record holding that id yields only when it is bare (the
  // record discovery made for the process's own new transcript, seen before the status naming it: removed, its
  // transcript facts moving to this record); another MAWS process's session, or a record carrying the owner's state, is
  // refused. A record already bound to a different id is rebinding (`/clear`): the transcript facts and engine titles
  // it held belong to the old transcript, which stays in the index as a record of its own, and the app session
  // describes the new one once its summary arrives. The engine's custom title noted at a MAWS rename is forgotten: a new
  // transcript's title is not a later terminal rename.
  private bindRow(existing: SessionRow, sessionId: SessionId, cause: ChangeCause): void {
    if (existing.engine_session_id === sessionId) return;
    const other = this.db.get<SessionRow>('SELECT * FROM sessions WHERE engine_session_id = ?', sessionId);
    if (other && !this.bare(other)) throw new Error(`engine session ${sessionId} is already bound to app session ${other.app_id}`);
    if (other) this.deleteRow(toRecord(other));
    const rebinding = existing.engine_session_id !== null;
    const previous = rebinding && existing.summary !== null ? (JSON.parse(existing.summary) as TranscriptSummary) : null;
    // Board 940 (§3, "A later `/clear` takes the old ids with the history"): the row's continuations go with the old
    // transcript to its history row, or are deleted when none is made
    const moving = rebinding ? this.db.all<EntryRow>("SELECT * FROM session_continuations WHERE app_id = ? AND state = 'joined'", existing.app_id) : [];
    if (moving.length > 0) this.db.run("DELETE FROM session_continuations WHERE app_id = ? AND state = 'joined'", existing.app_id);
    const forgotten = {
      ...(previous?.hasMessages && existing.launched_by && { start_folder: '' }),
      described_session_id: null, // board 940
      transcript_path: null,
      transcript_size: null,
      transcript_mtime_ms: null,
      summary: null,
      title_override_engine_title: null,
      custom_title: null,
      ai_title: null,
      first_prompt: null,
      last_assistant_text: null,
      last_record_at: null,
      // E3: the disk signal and what the disk rule read from it belong to the old transcript too; a lineage from the
      // launch's intent is the app session's and stays
      root_uuid: null,
      transcript_birthtime_ms: null,
      ...(existing.lineage_source === 'disk' ? { lineage: null, lineage_source: null } : {}),
    };
    const family = familyKey(existing); // E3
    // board 940: the conversation's facts the row carried across its continuations, which go with them
    const conversation = { first_prompt: existing.first_prompt, custom_title: existing.custom_title, ai_title: existing.ai_title, root_uuid: existing.root_uuid, transcript_birthtime_ms: existing.transcript_birthtime_ms };
    this.write(existing, { engine_session_id: sessionId, ...(rebinding ? forgotten : {}) });
    this.changed(existing.app_id as AppSessionId, cause);
    this.bindingChanged(existing.app_id as AppSessionId);
    if (rebinding && family !== null) this.refoldFamily(family); // E3: the old transcript left its family
    if (previous !== null) {
      const history = this.applySummary(previous);
      // board ticket 421 (Interfaces §E): the old conversation resumes and forks under the set it was held under
      if ('record' in history && history.created && typeof existing.maws_tools === 'string') this.db.update('sessions', 'app_id', history.record.appId, { maws_tools: existing.maws_tools });
      if ('record' in history && moving.length > 0) {
        for (const entry of moving) this.db.insert('session_continuations', { ...entry, app_id: history.record.appId });
        this.bindingChanged(history.record.appId); // the chain went with the history
        // as phase 2 carried them (applySummary): the history row is the continued conversation, born when X was
        const row = this.row(history.record.appId);
        const before = familyKey(row);
        this.write(row, {
          first_prompt: conversation.first_prompt ?? row.first_prompt,
          custom_title: row.custom_title ?? conversation.custom_title,
          ai_title: row.ai_title ?? conversation.ai_title,
          root_uuid: conversation.root_uuid ?? row.root_uuid,
          transcript_birthtime_ms: earliest(conversation.transcript_birthtime_ms, row.transcript_birthtime_ms),
        });
        this.changed(history.record.appId, 'facts');
        this.refoldFamilyOf(row, before);
      }
    }
    if (other?.summary) this.applySummary(JSON.parse(other.summary) as TranscriptSummary);
  }

  // A record discovery made and nobody has touched: no live MAWS process, and none of the owner's own state (pin,
  // archive, a MAWS title, a draft, attention items, a last-seen cursor, a remote spawn's launchedBy), so yielding it to the process that writes its transcript loses
  // nothing. Anything else is refused rather than deleted. P5 O8 M6a: nor any member's reader state or draft.
  private bare(row: SessionRow): boolean {
    if ((JSON.parse(row.holder) as Holder).kind === 'self') return false;
    if (row.pinned === 1 || row.archived === 1 || row.title_override !== null || row.last_seen_uuid !== null || row.last_seen_at !== null) return false;
    if (row.launched_by !== null) return false; // P5 O7 M4: a remote spawn's requester, written once, never yielded away
    const owned = (table: 'drafts' | 'attention_items' | 'reader_state' | 'member_drafts', where = '') => this.db.get(`SELECT 1 AS present FROM ${table} WHERE app_session_id = ?${where} LIMIT 1`, row.app_id) !== null;
    const drafted = (table: 'drafts' | 'member_drafts') => owned(table, ` AND ${NOT_CLEARED}`); // M6a's re-review, K1: a cleared draft's tombstone is none
    return !drafted('drafts') && !owned('attention_items') && !owned('reader_state') && !drafted('member_drafts'); // each would go with the row (ON DELETE CASCADE)
  }

  private deleteRow(existing: SessionRecord): void {
    const row = this.db.get<SessionRow>('SELECT * FROM sessions WHERE app_id = ?', existing.appId);
    this.db.run('DELETE FROM sessions WHERE app_id = ?', existing.appId);
    if (existing.projectId !== null) this.projects.sessionPresenceChanged();
    this.removed.set(existing.appId, existing);
    this.changed(existing.appId, 'removed');
    this.bindingChanged(existing.appId);
    const family = row === null ? null : familyKey(row); // E3: its forks are re-read against the members left
    if (family !== null) this.refoldFamily(family);
  }

  // E3 start: the disk rule (A-16; E3 execution document, Design §4). After a member's write: its family is
  // recomputed, and the one it left (a root or project that moved) too; a member in no family any more loses a lineage
  // the rule gave it.
  private refoldFamilyOf(row: SessionRow, before: FamilyKey | null = null): void {
    const now = familyKey(row);
    if (before !== null && (now === null || !sameFamily(before, now))) this.refoldFamily(before);
    if (now !== null) this.refoldFamily(now);
    else if (row.lineage_source === 'disk' && this.write(row, { lineage: null, lineage_source: null })) this.changed(row.app_id as AppSessionId, 'facts');
  }

  // A family is every session in one project (with no project: one directory) whose transcript has this root uuid.
  // Its original is the earliest-born member (ties by creation, then by insertion); every other member whose lineage is null or the
  // rule's own is a fork of the original, and the original holds no lineage of the rule's. A lineage from a launch's
  // intent is never touched. Recomputed whole each time, so the reading does not depend on discovery's order.
  private refoldFamily(family: FamilyKey): void {
    const members =
      family.projectId !== null
        ? this.db.all<FamilyRow>('SELECT rowid AS row_order, * FROM sessions WHERE project_id = ? AND root_uuid = ? AND transcript_birthtime_ms IS NOT NULL', family.projectId, family.rootUuid)
        : this.db.all<FamilyRow>('SELECT rowid AS row_order, * FROM sessions WHERE project_id IS NULL AND directory = ? AND root_uuid = ? AND transcript_birthtime_ms IS NOT NULL', family.directory, family.rootUuid);
    if (members.length === 0) return;
    const original = members.reduce((first, row) => (bornBefore(row, first) ? row : first));
    for (const row of members) {
      if (row.lineage_source === 'intent') continue;
      const lineage: Lineage | null =
        row === original ? null : { kind: 'fork', parentAppSessionId: original.app_id as AppSessionId, parentEngineSessionId: original.engine_session_id as SessionId | null, openedBy: 'fork' };
      const values: Record<string, Value> = lineage === null ? { lineage: null, lineage_source: null } : { lineage: JSON.stringify(lineage), lineage_source: 'disk' };
      if (this.write(row, values)) this.changed(row.app_id as AppSessionId, 'facts');
    }
  }
  // E3 end

  // Writes the columns that differ from the row (and `updated_at` with them); answers whether anything changed.
  // P5 O7 M4: `launched_by` is written once, at the launch's insert, and never through here, since O12 reads it as a
  // trust input: no update, discovery merge or rebind sets, changes or clears it.
  private write(existing: SessionRow, values: Record<string, Value>): boolean {
    if ('launched_by' in values) throw new Error('launched_by is written once, when the launch inserts the record');
    const changed: Record<string, Value> = {};
    for (const [key, value] of Object.entries(values)) {
      const stored = existing[key as keyof SessionRow];
      const next = typeof value === 'boolean' ? (value ? 1 : 0) : value;
      if (stored !== next) changed[key] = next;
    }
    if (Object.keys(changed).length === 0) return false;
    if (changed.engine_session_id !== undefined) changed.only_session_id = existing.engine_session_id === null && existing.only_session_id == null ? changed.engine_session_id : '';
    this.db.update('sessions', 'app_id', existing.app_id, { ...changed, updated_at: new Date().toISOString() });
    Object.assign(existing, changed);
    return true;
  }

  private row(appId: AppSessionId): SessionRow {
    const row = this.db.get<SessionRow>('SELECT * FROM sessions WHERE app_id = ?', appId);
    if (!row) throw new Error(`unknown app session: ${appId}`);
    return row;
  }

  /**
   * RW10 X8: the engine session whatever is kept under the record (a mark, a name the person gave it) is of, or null where
   * the record has had several, or was made before this was kept, so nobody can say.
   */
  onlySession(appId: AppSessionId): SessionId | null {
    return this.db.get<{ only: SessionId }>('SELECT only_session_id AS only FROM sessions WHERE app_id = ? AND only_session_id = engine_session_id', appId)?.only ?? null;
  }

  // not `require`: the services bundle guard reads every `require(` call as a module load (P5 O3-C M4)
  private requireRecord(appId: AppSessionId): SessionRecord {
    return this.record(this.row(appId));
  }

  // One notification per record per transaction, after commit, with the first cause and the record as committed.
  private changed(appId: AppSessionId, cause: ChangeCause): void {
    this.db.defer(`session:${appId}`, () => {
      const record = this.get(appId);
      const gone = this.removed.get(appId);
      this.removed.delete(appId);
      const [notified, notifiedCause] = record ? [record, cause === 'removed' ? 'update' : cause] : [gone, 'removed' as const];
      if (!notified) return;
      const revision = this.stamp();
      for (const listener of this.changeListeners) listener(notified, notifiedCause, revision);
    });
  }

  private bindingChanged(appId: AppSessionId): void {
    this.db.defer(`binding:${appId}`, () => {
      const row = this.db.get<{ engine_session_id: string | null; described_session_id: string | null }>('SELECT engine_session_id, described_session_id FROM sessions WHERE app_id = ?', appId);
      const bound = row?.engine_session_id == null ? null : ((row.described_session_id ?? row.engine_session_id) as SessionId);
      const earlier = bound === null ? [] : (this.chains(appId).get(appId) ?? []).filter((id) => id !== bound);
      const change: BindingChange = { appSessionId: appId, sessionId: bound, runsAs: row?.engine_session_id == null ? null : runsAsOf(row), earlier };
      for (const listener of this.bindingListeners) listener(change);
    });
  }
}

// E3: the disk rule's grouping of a row (null: no root uuid, so no family) and its order (A-16).
interface FamilyKey {
  projectId: string | null;
  directory: string;
  rootUuid: string;
}

function familyKey(row: SessionRow): FamilyKey | null {
  return row.root_uuid === null || row.transcript_birthtime_ms === null ? null : { projectId: row.project_id, directory: row.directory, rootUuid: row.root_uuid };
}

function sameFamily(a: FamilyKey, b: FamilyKey): boolean {
  return a.rootUuid === b.rootUuid && a.projectId === b.projectId && (a.projectId !== null || a.directory === b.directory);
}

type FamilyRow = SessionRow & { row_order: number }; // rowid: the insertion order, for creations within one millisecond

function bornBefore(a: FamilyRow, b: FamilyRow): boolean {
  const [x, y] = [a.transcript_birthtime_ms!, b.transcript_birthtime_ms!];
  return x !== y ? x < y : a.created_at !== b.created_at ? a.created_at < b.created_at : a.row_order < b.row_order;
}

// W7: MAWS's own holder with the foreign one it shares the session with, if any (charter §4.3 as amended 2026-10-01).
export function contested(foreign: Holder): Holder {
  return foreign.kind === 'terminal' || foreign.kind === 'background_job' ? { kind: 'self', contestedBy: foreign } : { kind: 'self' };
}

// P5 O7 M9: the gateway's route and observed from their added columns, each left out when unset or unreadable (a value a
// later build wrote that this one does not know)
function gatewayRouteOf(row: SessionRow): Partial<Pick<SessionRecord['gateway'], 'route' | 'observed'>> {
  const route = RouteSchema.safeParse(row.gateway_route ?? undefined);
  const observed = ObservedRouteSchema.safeParse(jsonOrNull(row.gateway_observed ?? null));
  return { ...(route.success && { route: route.data }), ...(observed.success && { observed: observed.data }) };
}

function jsonOrNull(text: string | null): unknown {
  if (text === null) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

// Board 940 start: the module's helpers for continuations.
function runsAsOf(row: { engine_session_id: string | null; described_session_id?: string | null }): SessionId | null {
  return row.described_session_id != null && row.described_session_id !== row.engine_session_id ? (row.engine_session_id as SessionId) : null;
}

function earliest(a: number | null, b: number | null): number | null {
  return a === null ? b : b === null ? a : Math.min(a, b);
}

function parsed(text: string | null): TranscriptSummary | null {
  return text === null ? null : (JSON.parse(text) as TranscriptSummary);
}

function continuationOf(entry: EntryRow): Continuation {
  return {
    from: entry.engine_session_id as SessionId,
    to: entry.successor as SessionId,
    appId: entry.app_id as AppSessionId | null,
    state: entry.state,
    seamAt: entry.seam_at,
    clearTo: entry.clear_to,
    summary: parsed(entry.summary),
    source: entry.source,
    at: entry.at,
  };
}

// The seam and how far X is clear past it: what the caller read, else what X's summary at hand shows (its
// `continued-in` row naming `to` with nothing after it: the seam and its size), else X's size when the edge is made. A
// seam so estimated is known clear nowhere (`clearTo` null, also when the caller says so) until X's row naming `to` is
// read: the rows X wrote past the estimate may be its old turn's last, which are no divergence (the panel's sweep#1).
function evidenceOf(from: SessionId, to: SessionId, opts: ContinueOptions, summary: TranscriptSummary | null): { seamAt: number | null; clearTo: number | null } {
  const own = summary !== null && summary.sessionId === from ? summary : null;
  const shown = own !== null && own.continuedIn === to && own.continuedThenWrote === false;
  const seamAt = opts.seamAt ?? (shown ? (own.continuedAt ?? null) : (own?.size ?? null));
  const clearTo = opts.clearTo !== undefined ? opts.clearTo : shown ? own.size : null;
  return { seamAt, clearTo };
}

// Old ids in the order the edges were made, moved so that an id comes before its successor where both are among them.
function chainOrder(edges: { from: string; to: string }[]): SessionId[] {
  const left = [...edges];
  const order: SessionId[] = [];
  while (left.length > 0) {
    const next = left.findIndex((edge) => !left.some((other) => other.to === edge.from));
    order.push(left.splice(next === -1 ? 0 : next, 1)[0].from as SessionId);
  }
  return order;
}
// Board 940 end
