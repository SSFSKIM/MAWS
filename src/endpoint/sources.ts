// What authorization reads about the machine's sessions and checkouts (O10 M5; Interfaces §G), through two injected
// sources: M5 defines them and decides over them, M6 fills them from RL10 (the records from sminos's `member` frames, the
// checkouts from each project's `machine` presence), and O3 adds MAWS's projects to the checkouts. Until a source is
// filled it holds nothing, so every session is one the caller holds no rank on, and no checkout is known: closed.

/**
 * A session as authorization addresses it: lane A by the engine's session id, which sminos keys its records by; lane B
 * by the engine's session id too (the record's key), reached from MAWS's `appSessionId` through `session.status`.
 * Lane A's `appSessionId`: the session was named by the record the machine's index keeps of it, not by its engine session
 * id (docs/doperpowers/specs/2026-12-23-remote-terminal-records-design.md); its rank is read on `session` either way.
 */
export type SessionTarget = { lane: 'A'; session: string; appSessionId?: string } | { lane: 'B'; session: string; appSessionId: string };

/** RL §6.2's general access level; absent means `listed`. */
export type Access = 'private' | 'listed' | 'org-view' | 'org-converse';
/**
 * An individual share (RL §6.2): a member at `list` (shown as "Can message": the member's agents see and message the
 * session, and the member reads nothing of it; P5 O18 D1), `view`, `converse` or `approve`.
 */
export type Share = { member: string; grade: 'list' | 'view' | 'converse' | 'approve' };

/**
 * A session's machine-held record (RL6), as far as authorization reads it. `owners` are member ids and `@machine`, which
 * stands for the machine's owners in the head at the time of asking (RL §5.8). M6's `member` frame carries more
 * (provenance, project, state, title); this is the part every decision here rests on.
 */
export interface SessionRecord {
  session: string;
  lane: 'A' | 'B';
  owners: readonly string[];
  access?: Access;
  shares?: readonly Share[];
  /** Lane A: the bridge's per-process id, opaque; absent with no bridge (M7 refuses a lane A act without one). */
  launch?: string;
  /** RW6: sminos's count of its access, share and owner changes; absent from one that keeps none. */
  policyRev?: number;
}

export interface RecordSource {
  /** The app session a lane B member was joined to, if known. */
  appSessionId?(session: string): string | null;
  /** During a restatement the records left by the last link do not establish current ownership. */
  linked?(): boolean;
  /**
   * RW8: sminos has not said yet whose the sessions are, and is about to: this process just started, or their link was
   * just lost. Nobody's standing on a session can be told, their own included. Over at SETTLING_MS, sminos there or not.
   */
  settling?(): boolean;
  /**
   * RW10 X8: whether what this source says of an engine session, its record or none, is sminos's word now. False while the
   * link's restatement is out, and while a frame of the session is being taken in: then no record is no answer.
   */
  knows?(engineSession: string): boolean;
  /** RW8: told as that ends, at each link, and maybe again after. */
  onSettled?(listener: () => void): () => void;
  /** The session's record, or null when this machine holds none for it (then nobody holds a rank on it). */
  record(target: SessionTarget): SessionRecord | null;
  /** A record changed or left (M8 re-evaluates subscriptions on it). */
  onChange(listener: (target: SessionTarget) => void): () => void;
  /**
   * P5 O12 M11: whether a record was seen for any engine session of the lane B session `target`'s app session (the
   * handed-off mark, rl10/members.ts), after which a missing record is never bridged from the spine's `launchedBy`.
   * A source that doesn't say is taken as having seen one: no bridge.
   */
  handedOff?(target: SessionTarget): boolean;
  /**
   * The question sheet's C6.3 (the branch review): `record` and `handedOff` as a decision reads them, writing nothing.
   * Each answers as its namesake does where the hand-off it rests on is on disk already, and fails closed where it is
   * not (`peek` none, `peekHandedOff` true), so a request below the floor causes no durable write and costs no write's
   * time. The hand-off is made at the source's own transitions (a member's sight, its join), never at a read. Absent (a
   * source that writes nothing at a read): `record` and `handedOff`.
   */
  peek?(target: SessionTarget): SessionRecord | null;
  peekHandedOff?(target: SessionTarget): boolean;
}

export interface CheckoutSource {
  /** Whether `path` is a checkout this machine knows (a remote spawn runs only in one). */
  known(path: string): boolean;
}

export const NO_RECORDS: RecordSource = { record: () => null, onChange: () => () => {} };
export const NO_CHECKOUTS: CheckoutSource = { known: () => false };

/** The checkouts any of `sources` knows (RL10's presences and MAWS's own projects, P5 O3-D M4). */
export function anyCheckout(...sources: readonly CheckoutSource[]): CheckoutSource {
  return { known: (path) => sources.some((source) => source.known(path)) };
}

/** The machine's own owners, as `@machine` resolves (RL §5.8). */
export const MACHINE_OWNERS = '@machine';
