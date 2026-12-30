// The owner channel's two tables (the P2-C document, §10; index migration 8). `owner_channel_sessions`: per session the
// lane's override (`mods.setSessionOverride`; a fork and a side thread inherit their parent's), the watermark
// (`enabled_at`, Design §5), the last decided launch (Design §2: desired, recorded, the flags passed, applied, the
// resolved style) and the style the engine reported at that launch's first `session.init` (the mismatch check).
// `owner_channel_marks`: per question and essential its state, answer and times (Design §5, §6). Both go with the
// session's record. The attention items of the two owner kinds are a projection of the marks, never the truth.
// The UX wave, U2b (docs/doperpowers/plans/2026-11-15-ux-wave-U2b-to-human-view.md, Interfaces §A, §F and §M): the session
// row's added column `advertised`, the launch's reservation (JSON), and the summaries' switch, one key of the index's own
// facts (`index_meta`, `toHuman.foldSummaries`: `off`, or absent for on). An earlier build reads the row with `SELECT *`
// by column name and updates only the columns it names, so it leaves both as they are.
import * as z from 'zod';
import type { AppSessionId, SessionId } from '@shared/graph/ids';
import type { Reservation } from '@shared/owner/draws';
import type { AnswerMember, ContractSource, LaneOverride } from '@shared/owner/state';
import type { Db, Value } from '../index/db';
import type { StoredAnswer } from './answers';
import type { RecordedState } from './prompt-state';

export interface OwnerSessionRow {
  appSessionId: AppSessionId;
  override: LaneOverride;
  enabledAt: string | null; // the watermark: set at the first lane-on decided launch, cleared at a lane-off one
  launchId: string | null; // the last decided launch
  launchedAt: string | null;
  desired: ContractSource | null;
  recorded: RecordedState | null;
  appended: boolean; // --append-system-prompt passed
  snapshotOff: boolean; // --system-prompt-snapshot off passed
  offUnavailable: boolean; // "off" was wanted and the binary did not declare it: the change waits for a compaction
  applied: ContractSource | null; // the instructions in effect after that launch
  style: string | null; // the resolver's style name for it (read from the settings, whatever a mismatch decided by)
  observedStyle: string | null; // the engine's, at its first session.init
  styleMismatch: boolean;
  advertised: Reservation | null; // U2b: the reservation's two slots: the last bound, or the one not yet bound with the bound one as its `prior`
}

// What a decided launch writes when the host answers `launching`.
export interface LaunchRecord {
  launchId: string;
  at: string;
  laneOn: boolean;
  desired: ContractSource;
  recorded: RecordedState;
  appended: boolean;
  snapshotOff: boolean;
  offUnavailable: boolean;
  applied: ContractSource;
  style: string;
  reserved?: boolean; // U2b: this launch's reservation was written before the send, so the record binds it to the launch
}

export type OwnerMarkState = 'unanswered' | 'queued' | 'unconfirmed' | 'delivered' | 'unread' | 'read' | 'retired';

export interface OwnerMarkRow {
  id: string; // markIdOf's
  appSessionId: AppSessionId;
  conversation: SessionId | null; // the marked block's engine session, unknown on older marks
  kind: 'need-input' | 'essential';
  messageUuid: string;
  blockIndex: number;
  span: number;
  grammar: number;
  head: string;
  at: string;
  item: boolean; // item-eligible: at or after the watermark when derived
  live: boolean; // from a MAWS process while the lane was on and the session not foreign-held
  state: OwnerMarkState;
  // a question's delivered answer: the newest the engine took (its text, origin, members and time), or null
  answerText: string | null;
  answerOrigin: 'answer' | 'reply' | 'legacy' | null;
  answerMembers: AnswerMember[];
  answeredAt: string | null;
  // its answers, oldest first (Design §6, ./answers.ts `settleAnswers`): the delivered one, older ones still on their way
  // or taken (each kept for its own members), and those on their way after it, the newest of which decides `queued` or
  // `unconfirmed`
  answerAttempts: StoredAnswer[];
  readAt: string | null;
  stateChangedAt: string;
}

interface SessionRow {
  app_session_id: string;
  override: LaneOverride;
  enabled_at: string | null;
  launch_id: string | null;
  launched_at: string | null;
  desired: ContractSource | null;
  recorded: string | null;
  appended: number;
  snapshot_off: number;
  off_unavailable: number;
  applied: ContractSource | null;
  style: string | null;
  observed_style: string | null;
  style_mismatch: number;
  advertised: string | null;
}

interface MarkRow {
  id: string;
  engine_session_id: string | null;
  app_session_id: string;
  kind: OwnerMarkRow['kind'];
  message_uuid: string;
  block_index: number;
  span: number;
  grammar: number;
  head: string;
  at: string;
  item: number;
  live: number;
  state: OwnerMarkState;
  answer_text: string | null;
  answer_origin: OwnerMarkRow['answerOrigin'];
  answer_members: string;
  answered_at: string | null;
  answer_attempts: string;
  read_at: string | null;
  state_changed_at: string;
}

const toSession = (row: SessionRow): OwnerSessionRow => ({
  appSessionId: row.app_session_id as AppSessionId,
  override: row.override,
  enabledAt: row.enabled_at,
  launchId: row.launch_id,
  launchedAt: row.launched_at,
  desired: row.desired,
  recorded: row.recorded as RecordedState | null,
  appended: row.appended === 1,
  snapshotOff: row.snapshot_off === 1,
  offUnavailable: row.off_unavailable === 1,
  applied: row.applied,
  style: row.style,
  observedStyle: row.observed_style,
  styleMismatch: row.style_mismatch === 1,
  advertised: reservationOf(row.advertised),
});

// The stored reservation; a value that does not parse is no reservation. A prior is a bound slot, kept only beside an
// unbound reservation (§A, "Two slots").
const NumberSchema = z.union([z.literal(9), z.literal(8), z.null()]);
const ReservationSchema = z
  .strictObject({ launchId: z.string().min(1).nullable(), number: NumberSchema, plugin: z.boolean(), at: z.string(), prior: z.strictObject({ launchId: z.string().min(1), number: NumberSchema, plugin: z.boolean() }).optional() })
  .refine((reservation) => reservation.launchId === null || reservation.prior === undefined);
function reservationOf(stored: string | null): Reservation | null {
  if (stored === null) return null;
  try {
    const parsed = ReservationSchema.safeParse(JSON.parse(stored));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
const FOLD_SUMMARIES_KEY = 'toHuman.foldSummaries';

const toMark = (row: MarkRow): OwnerMarkRow => ({
  id: row.id,
  conversation: row.engine_session_id as SessionId | null,
  appSessionId: row.app_session_id as AppSessionId,
  kind: row.kind,
  messageUuid: row.message_uuid,
  blockIndex: row.block_index,
  span: row.span,
  grammar: row.grammar,
  head: row.head,
  at: row.at,
  item: row.item === 1,
  live: row.live === 1,
  state: row.state,
  answerText: row.answer_text,
  answerOrigin: row.answer_origin,
  answerMembers: JSON.parse(row.answer_members) as AnswerMember[],
  answeredAt: row.answered_at,
  answerAttempts: JSON.parse(row.answer_attempts) as StoredAnswer[],
  readAt: row.read_at,
  stateChangedAt: row.state_changed_at,
});

// The mark fields a caller may change after the mark is stored; its identity, kind and derivation facts never change.
export type MarkUpdate = Partial<Pick<OwnerMarkRow, 'state' | 'answerText' | 'answerOrigin' | 'answerMembers' | 'answeredAt' | 'answerAttempts' | 'readAt' | 'stateChangedAt' | 'item' | 'live'>>;
const MARK_COLUMNS: Record<keyof MarkUpdate, string> = {
  state: 'state', answerText: 'answer_text', answerOrigin: 'answer_origin', answerMembers: 'answer_members', answeredAt: 'answered_at',
  answerAttempts: 'answer_attempts', readAt: 'read_at', stateChangedAt: 'state_changed_at', item: 'item', live: 'live',
};
const JSON_COLUMNS = new Set<keyof MarkUpdate>(['answerMembers', 'answerAttempts']);

export class OwnerChannelStore {
  constructor(private readonly db: Db) {}

  session(appSessionId: AppSessionId): OwnerSessionRow | null {
    const row = this.db.get<SessionRow>('SELECT * FROM owner_channel_sessions WHERE app_session_id = ?', appSessionId);
    return row === null ? null : toSession(row);
  }

  override(appSessionId: AppSessionId): LaneOverride {
    return this.session(appSessionId)?.override ?? 'inherit';
  }

  setOverride(appSessionId: AppSessionId, value: LaneOverride): void {
    this.db.transaction(() => {
      this.known(appSessionId);
      this.db.run(
        'INSERT INTO owner_channel_sessions (app_session_id, override) VALUES (?, ?) ON CONFLICT (app_session_id) DO UPDATE SET override = excluded.override',
        appSessionId, value,
      );
    });
  }

  // A fork or a side thread takes its parent's override when its record is created (Design §9); a parent that never
  // set one leaves the child without a row.
  inheritOverride(child: AppSessionId, parent: AppSessionId): void {
    const value = this.override(parent);
    if (value !== 'inherit') this.setOverride(child, value);
  }

  // A decided launch the host answered `launching` for. The watermark is set at a lane-on launch when it is unset, and
  // cleared at a lane-off one (Design §5); the override and the observed style are kept. U2b: a launch whose reservation
  // was written binds it to its id, moving it into the bound slot (a resume's second attempt binds it again); one whose
  // reservation could not be written binds nothing, so both slots stay as they were and the advertisement is read from
  // `desired` (§A, A3).
  recordLaunch(appSessionId: AppSessionId, launch: LaunchRecord): void {
    this.db.transaction(() => {
      this.known(appSessionId);
      this.db.run('INSERT INTO owner_channel_sessions (app_session_id) VALUES (?) ON CONFLICT (app_session_id) DO NOTHING', appSessionId);
      const row = this.session(appSessionId);
      const values: Record<string, Value> = {
        launch_id: launch.launchId, launched_at: launch.at, desired: launch.desired, recorded: launch.recorded, appended: launch.appended,
        snapshot_off: launch.snapshotOff, off_unavailable: launch.offUnavailable, applied: launch.applied, style: launch.style,
      };
      if (!launch.laneOn) values.enabled_at = null;
      else if ((row?.enabledAt ?? null) === null) values.enabled_at = launch.at;
      const reserved = row?.advertised;
      if (launch.reserved === true && reserved) values.advertised = JSON.stringify({ launchId: launch.launchId, number: reserved.number, plugin: reserved.plugin, at: reserved.at }); // bound: no prior
      this.db.update('owner_channel_sessions', 'app_session_id', appSessionId, values);
    });
  }

  // U2b: a launch's advertisement, written before the launch is sent, unbound (§A, "Two slots"). It replaces only the
  // reservation not yet bound (one that never ran, or whose bind was lost), never the bound one, which it carries as its
  // `prior`. Throws when it cannot be written, which the launch reads as "advertise 8".
  reserveLaunch(appSessionId: AppSessionId, reservation: Reservation): void {
    this.db.transaction(() => {
      this.known(appSessionId);
      this.db.run('INSERT INTO owner_channel_sessions (app_session_id) VALUES (?) ON CONFLICT (app_session_id) DO NOTHING', appSessionId);
      const stored = this.session(appSessionId)?.advertised ?? null;
      const prior = stored === null ? undefined : stored.launchId !== null ? { launchId: stored.launchId, number: stored.number, plugin: stored.plugin } : stored.prior;
      const unbound = { launchId: null, number: reservation.number, plugin: reservation.plugin, at: reservation.at, ...(prior && { prior }) };
      this.db.update('owner_channel_sessions', 'app_session_id', appSessionId, { advertised: JSON.stringify(unbound) });
    });
  }

  // U2b (§M, "The switch"): whether new fold summaries are made in the launches MAWS decides. On unless `off` is stored.
  foldSummaries(): boolean {
    return this.db.get<{ value: string }>('SELECT value FROM index_meta WHERE key = ?', FOLD_SUMMARIES_KEY)?.value !== 'off';
  }

  setFoldSummaries(on: boolean): void {
    if (on) this.db.run('DELETE FROM index_meta WHERE key = ?', FOLD_SUMMARIES_KEY);
    else this.db.run("INSERT INTO index_meta (key, value) VALUES (?, 'off') ON CONFLICT (key) DO UPDATE SET value = excluded.value", FOLD_SUMMARIES_KEY);
  }

  // The style the engine reported at a decided launch's first `session.init`, and whether it differs from the resolver's.
  recordObserved(appSessionId: AppSessionId, observed: string, mismatch: boolean): void {
    this.db.update('owner_channel_sessions', 'app_session_id', appSessionId, { observed_style: observed, style_mismatch: mismatch });
  }

  marks(appSessionId: AppSessionId): OwnerMarkRow[] {
    return this.db.all<MarkRow>('SELECT * FROM owner_channel_marks WHERE app_session_id = ? ORDER BY at, rowid', appSessionId).map(toMark);
  }

  // M4 start (2026-10-09): what main's owner channel reads at start and per command
  mark(id: string): OwnerMarkRow | null {
    const row = this.db.get<MarkRow>('SELECT * FROM owner_channel_marks WHERE id = ?', id);
    return row === null ? null : toMark(row);
  }

  // Every question with an answer still on its way, across sessions: one the engine has not taken (no `deliveredAt`),
  // whether the card reads it (queued, unconfirmed) or a newer answer was taken first (a delivered question).
  openAnswers(): OwnerMarkRow[] {
    return this.db
      .all<MarkRow>(
        "SELECT * FROM owner_channel_marks WHERE state <> 'retired' AND EXISTS (SELECT 1 FROM json_each(answer_attempts) WHERE json_extract(value, '$.deliveredAt') IS NULL) ORDER BY at, rowid",
      )
      .map(toMark);
  }

  // The sessions holding any mark.
  markedSessions(): AppSessionId[] {
    return this.db.all<{ app_session_id: string }>('SELECT DISTINCT app_session_id FROM owner_channel_marks ORDER BY app_session_id').map((row) => row.app_session_id as AppSessionId);
  }
  // M4 end

  // Idempotent on the mark's id: a replay, a resync burst or a backfill re-delivering a mark changes nothing. True when
  // the mark is new. Only the id's conflict is skipped (not `OR IGNORE`, which would also drop a row failing a CHECK).
  putMark(mark: OwnerMarkRow): boolean {
    return (
      this.db.run(
        `INSERT INTO owner_channel_marks (id, app_session_id, engine_session_id, kind, message_uuid, block_index, span, grammar, head, at, item, live, state,
          answer_text, answer_origin, answer_members, answered_at, answer_attempts, read_at, state_changed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (id) DO NOTHING`,
        mark.id, mark.appSessionId, mark.conversation, mark.kind, mark.messageUuid, mark.blockIndex, mark.span, mark.grammar, mark.head, mark.at, mark.item ? 1 : 0, mark.live ? 1 : 0,
        mark.state, mark.answerText, mark.answerOrigin, JSON.stringify(mark.answerMembers), mark.answeredAt, JSON.stringify(mark.answerAttempts), mark.readAt, mark.stateChangedAt,
      ) === 1
    );
  }

  updateMark(id: string, update: MarkUpdate): void {
    const values: Record<string, Value> = {};
    for (const [key, value] of Object.entries(update) as [keyof MarkUpdate, MarkUpdate[keyof MarkUpdate]][]) {
      if (value === undefined) continue;
      values[MARK_COLUMNS[key]] = JSON_COLUMNS.has(key) ? JSON.stringify(value) : (value as Value);
    }
    this.db.update('owner_channel_marks', 'id', id, values);
  }

  private known(appSessionId: AppSessionId): void {
    if (this.db.get('SELECT 1 FROM sessions WHERE app_id = ?', appSessionId) === null) throw new Error(`unknown app session: ${appSessionId}`);
  }
}
