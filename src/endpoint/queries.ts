// RL4's query (O10 M7; RL §4.7; Interfaces §B): what became of an action whose acknowledgement a device lost. A query
// names the executor its act went to, so it routes without the endpoint remembering anything, and the executor answers
// from its ledger with the operation's stored binding: member, device, fingerprint, target. The endpoint answers the
// asker only when the asker's member is the stored member and still holds `view` on the stored target (the stored
// member's `spawn` right for a spawn's machine target): M5's `authorize` of kind `query`, over the binding, never the
// asker's own word about the target. Otherwise `refused {reason}`, saying nothing of the operation.
//
// What a state reveals decides whether it needs the binding: `done`, `refused` (the op's own refusal) and `in-progress`
// say an operation under this id exists, so they go only through the check, and one with no binding (an entry from
// before RL10, which can't be checked against the asker) is `refused {reason: 'grade'}`; `not-received`, `expired` and
// `unavailable` say nothing of anyone's operation. sminos's binding names no operation, so a web-cards asker of a lane A
// session's op is refused `grade` too (`sminosBinding`).
//
// `not-received` is said only once the executing side has tombstoned the id, so the original, released late, is refused
// and never runs: the engine host and the endpoint's own ledger look and tombstone under one turn (`host.opQuery
// {tombstoneIfAbsent: true}`); sminos is asked `query`, then `tombstone`, whose claim check is atomic under its
// `op_lock`. A tombstone that fails because the original claimed the id meanwhile answers the claim's state instead,
// after the same check. RW6: a `not-received` names the ledger that says it, to a device that reads names
// (ledger-names.ts). An `opCreated` past OP_HORIZON is `expired` whether or not a ledger still holds the op. An
// outcome reads as `done`'s does (actions.ts's `outcomeOf`).
//
// P5 O7 M5a: an artifact act's stored target is `artifact:<id>` (`artifact:` for the orphan form), which the binding
// carries to authorization as the artifact, placed again there through the `artifact` rule (`view` on it still, the orphan
// form the machine's owners'); an artifact the rule can't place now (the store or the spine away) answers `unavailable`, as
// an unplaceable session does. An outcome's `result` goes to a device that listed `rl2.bytes` tagged (bytes.ts).
//
// P5 O8 M6b: a record act goes to sminos on either lane, so sminos's binding names a session that may be a lane B one,
// which is checked as the lane B session RL10's members join holds it (`placeSminos`).
//
// The question sheet's C6.1 (docs/doperpowers/plans/2026-11-28-question-sheet-c6-1-endpoint.md §P5; N8, N22): a sheet
// act's stored target is `sheet:<engine session id>`, placed again through the sheet's resolver (`sheet.session`, then
// `sheetPlacement`): an index that cannot answer is `unavailable`, an id no record names now is no binding (`grade`).
// The reply is a publication of the sheet: once authorized, the standing check is prepared and the reply made in the step
// it is sent, its state and outcome only while the asker views the session then, else `refused {reason: 'grade'}`.
//
// The question sheet's C6.3 (docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md V5): the phone's class may
// query its member's put. Its query is placed by the same reads in the same order whatever it names (another member's
// operation, an id no record names now, a session it owns), and every answer but a reply to an owner, at the decision
// and at the hand-over, is `refused {reason: 'class'}`; a native asker's stay C6.1's.
//
// The question sheet's C8 (docs/doperpowers/plans/2026-12-02-question-sheet-c8-moved-conversation.md, N21, N28): a sheet
// act's stored session is placed as the keeper of the record it has a role on (`sheet.session` names it), and judged so
// at the hand-over; its outcome is told without a put's `moved`, which no caller hears.
// M4's fix round: a put sent again after `moved` (as `movedOpId`) is recovered under the act's own id, its outcome the
// second send's where it ended, judged on the latest keeper the door named.
import { OP_HORIZON_S, type DeviceClass, type QueriedMessage, type QueryMessage } from 'org-protocol';
import { ARTIFACT_TARGET, movedOf, movedOpId, outcomeOf, SHEET_TARGET, withoutMoved } from './actions';
import type { ArtifactTarget, AuthorizeRequest, Decision, QueryBinding, Who } from './authorize';
import { writeOutcome } from './bytes';
import type { RemoteChannel } from './channels';
import type { EndpointActions } from './endpoint-actions';
import type { QueryAnswer, Rl10 } from './rl10/link';
import { dispatchAs, type EndpointServices } from './services';
import { sendArtifactAnswer, type SessionSafe } from './session-safe';
import { outcomeAsSeen } from './sheet-handover';
import { judgedOnce } from './judged-once';
import { LEDGER_NAMES, ledgerName } from './ledger-names';
import { classFloor, prepareSheetStanding, refusedAs, UNREAD, type SheetKept, type SheetStanding, type SheetStandingContext } from './sheet-standing';
import type { SessionTarget } from './sources';
import { TERMINAL_ROWS } from './offers';
import { isTerminal } from './whose-session';
import { askSheetSession, NO_SHEET_BINDINGS, resolveTarget, sheetPlacement, SheetUnavailable, verifiedSheet, type SheetIndexed, type Spawner } from './targets';

export type QueriesContext = {
  authorize(request: AuthorizeRequest, who: Who, now: number): Promise<Decision>;
  own: Pick<EndpointActions, 'query' | 'ledgerName'>;
  rl10: Pick<Rl10, 'query' | 'tombstone'> & { members?: Pick<Rl10['members'], 'knows'> };
  dispatch: EndpointServices['dispatch'];
  /** As actions.ts's: each answer of the engine host's to a query, for what it says of its ledger. */
  engineHostLedger?(answer: unknown): void;
  /** RW6: the name an executing side's ledger gave with an answer (ledger-names.ts). */
  ledgerNamed?(executor: QueryMessage['executor'], name: string | null): void;
  now(): number;
  log(line: string): void;
  /** P5 O7 M5a2 fix wave 1: what an artifact op's result says of sessions (session-safe.ts). */
  sessionSafe?: SessionSafe;
  /**
   * P5 O8 M6b: the session sminos's binding names, as authorization reads it: a lane B member joined to its app session
   * as that lane B session, anything else as lane A's. Absent, lane A's.
   */
  placeSminos?(session: string): SessionTarget;
  /**
   * The question sheet's C6.1: what a sheet act's query reads for its placement and its standing check (sheet-standing.ts),
   * beside the dispatch. Absent (a suite that gives none), a sheet act's query is `unavailable`.
   */
  ranks?: SheetStandingContext['ranks'];
  bindings?: SheetStandingContext['bindings'];
  records?: SheetStandingContext['records'];
  /** C6.3 (V5, V10): the endpoint serves the phone's sheet (`Endpoint.sheetCardsOffered`); absent, it does not. */
  sheetCards?: boolean;
  /**
   * C8 (the branch review): whether `member`'s put `opId` is still running here (`Actions.retrying`), so a second send
   * after its `moved` may still come. Absent, none is.
   */
  waking?(member: string, opId: string): boolean;
  neverCame?(member: string, opId: string): void; // RW10 G2: told so just now
  putRunning?(member: string, opId: string): boolean;
};

/**
 * An executor's answer, as read here: its state, the op's outcome, and the binding it stored (absent: none). `sheet`: the
 * engine session a sheet act's stored target names.
 */
// C8 (M4's fix round): `kept`, a sheet put's latest evidence of the record's keeper (the door's `moved`), judged as an answer's
type Answer = { state: string; ledger?: string | null; outcome?: unknown; fateUnknown?: true; binding: { member: string; target: SessionTarget | null; launchedBy?: Spawner; artifact?: ArtifactTarget; sheet?: string; kept?: SheetKept; name: string } | null | 'unplaceable' | 'class' };
/** A reply, or (a sheet act's) the step that makes it as it is sent, which may hand back a later step. */
type Reply = QueriedMessage | { message: QueriedMessage; stands: () => boolean } | (() => QueriedMessage | Promise<Reply>);

const REVEALING: ReadonlySet<string> = new Set(['done', 'refused', 'in-progress']);
const SILENT: ReadonlySet<string> = new Set(['not-received', 'expired', 'unavailable']);
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === 'string' && value !== '';

export class Queries {
  constructor(private readonly ctx: QueriesContext) {}

  /** The channel's `query` route. */
  route(channel: RemoteChannel, m: QueryMessage): void {
    const failed = (error: unknown) => {
      this.ctx.log(`endpoint: a query on channel ${channel.key} could not be answered: ${(error as Error).message}`);
      channel.send({ t: 'queried', opId: m.opId, state: 'unavailable' });
    };
    // A step is taken in the step its reply is sent; one that hands back a later step is taken again when that is ready.
    const settle = (reply: Reply): void => {
      try {
        const made = typeof reply === 'function' ? reply() : reply;
        if (made instanceof Promise) return void made.then(settle, failed);
        if ('stands' in made) sendArtifactAnswer(channel, made.message, made.stands);
        else channel.send(made);
      } catch (error) {
        failed(error);
      }
    };
    this.#answer(channel, m).then(settle, failed);
  }

  async #answer(channel: RemoteChannel, m: QueryMessage): Promise<Reply> {
    const { opId, opCreated } = m;
    const queried = (fields: Omit<QueriedMessage, 't' | 'opId'>): QueriedMessage => ({ t: 'queried', opId, ...fields });
    if (this.ctx.now() - Date.parse(opCreated) > OP_HORIZON_S * 1000) return queried({ state: 'expired' });
    const who: Who = { member: channel.member, device: channel.device, clientClass: channel.clientClass, client: channel.client };
    // P5 O7 M2: `machine` (the services' ledger) is RL2's since 1.1, behind `rl2.executor.machine`; M3: `pty-host` (the pty
    // host's, `pty.opQuery`) since 1.3, behind `rl2.executor.pty-host`
    const { executor } = m;
    // The claim follows the wake. Tombstoning it here would refuse the very operation we are waiting for.
    if (executor === 'engine-host' && this.ctx.waking?.(who.member, opId)) return queried({ state: 'in-progress' });
    const answer =
      executor === 'engine-host' ? await this.#ledger('engine-host', 'host.opQuery', opId, opCreated, who)
      : executor === 'machine' ? await this.#ledger('machine', 'machine.opQuery', opId, opCreated, who)
      : executor === 'pty-host' ? await this.#ledger('pty-host', 'pty.opQuery', opId, opCreated, who)
      : executor === 'endpoint' ? this.#own(opId, opCreated)
      : await this.#sminos(opId, opCreated, who.clientClass);
    if (answer.ledger !== undefined) this.ctx.ledgerNamed?.(executor, answer.ledger);
    const ledger = answer.state === 'not-received' && typeof answer.ledger === 'string' && channel.capabilities.includes(LEDGER_NAMES) ? { ledger: answer.ledger } : {};
    if (executor === 'engine-host' && answer.state === 'not-received') this.ctx.neverCame?.(who.member, opId); // RW10 G2
    if (SILENT.has(answer.state)) return queried({ state: answer.state as QueriedMessage['state'], ...ledger });
    if (!REVEALING.has(answer.state)) return queried({ state: 'unavailable' });
    if (answer.binding === 'unplaceable') return queried({ state: 'unavailable' });
    if (answer.binding === 'class') return queried({ state: 'refused', reason: 'class' });
    if (answer.binding === null) return queried({ state: 'refused', reason: 'grade' });
    const { member, target, launchedBy, artifact } = answer.binding;
    // P5 O12 M11: the placement's spawner; P5 O7 M5a: the artifact, placed by authorization; C6.3 (V5): the phone's sheet act
    const phoneSheet = who.clientClass === 'web-cards' && answer.binding.sheet !== undefined ? { sheet: answer.binding.sheet } : {};
    const input: QueryBinding = { member, target, ...(launchedBy === undefined ? {} : { launchedBy }), ...(artifact === undefined ? {} : { artifact }), ...phoneSheet };
    // P5 O7 M5a2 fix wave 1: an artifact op's result tells the asker nothing of a session they don't view (session-safe.ts):
    // its reads made before the decision, so the decision and the projection are taken in the step the answer goes.
    const told = artifact === undefined ? () => answer.outcome : await this.#sessionSafe(who.member, answer.binding.name, answer.outcome, dispatchAs(this.ctx.dispatch, channel.client));
    let decision: Decision;
    let outcome: unknown;
    try {
      decision = await this.ctx.authorize({ kind: 'query', name: answer.binding.name, input }, who, this.ctx.now());
    } finally {
      outcome = told(); // taken whatever the decision, or its failure
    }
    if (!decision.ok) return (artifact !== undefined || answer.binding.name === 'session.send.waited') && decision.reason === 'unavailable' ? queried({ state: 'unavailable' }) : queried({ state: 'refused', reason: decision.reason });
    // The ledger is readable as soon as sminos reconnects, before its
    // new membership. A prior grant cannot disclose even a wake refusal.
    if (executor === 'sminos' && target?.lane === 'A' && this.ctx.rl10.members?.knows(target.session) === false) return queried({ state: 'unavailable' });
    const { sheet, kept } = answer.binding;
    // C8 (the branch review): a put whose second send's fate cannot be known now is `unavailable`, told only to whom the
    // hand-over's check admits (its re-review): a keeper the caller does not stand on is refused as any reply is
    if (answer.fateUnknown === true && sheet !== undefined) return this.#sheetReply(channel, sheet, kept, () => queried({ state: 'unavailable' }), queried);
    if (outcome === null) return queried({ state: 'unavailable' });
    const reply = (shown: unknown) => queried({ state: answer.state as QueriedMessage['state'], ...(shown === undefined ? {} : { outcome: writeOutcome(channel, shown) }) });
    if (artifact && decision.stands) return { message: reply(outcome), stands: decision.stands };
    // C8 (M4's fix round): a sheet act's outcome names a successor, or any session, only as the asker may see it
    return sheet === undefined ? reply(outcome) : this.#sheetReply(channel, sheet, kept, (step) => reply(outcomeAsSeen(step, outcome, classFloor(channel.clientClass, 'view'))), queried);
  }

  /**
   * The question sheet's C6.1 (N22): a sheet act's reply, made in the step it is sent: the ledger's state and outcome
   * while the asker views the session then (its standing check, prepared after the decision: the query's second
   * `sheet.session`), `refused {reason: 'grade'}` with no outcome once they don't, `unavailable` while the bindings
   * cannot be read.
   */
  async #sheetReply(channel: RemoteChannel, session: string, kept: SheetKept | undefined, reply: (step: SheetStanding) => QueriedMessage, queried: (fields: Omit<QueriedMessage, 't' | 'opId'>) => QueriedMessage): Promise<Reply> {
    const unavailable = () => queried({ state: 'unavailable' });
    const { ranks, records } = this.ctx;
    if (ranks === undefined || records === undefined) return unavailable();
    const dispatch = dispatchAs(this.ctx.dispatch, channel.client);
    const prepare = () => prepareSheetStanding(channel.member, { ranks, dispatch, bindings: this.ctx.bindings ?? NO_SHEET_BINDINGS, records });
    let standing: SheetStanding;
    let latest = kept;
    try {
      standing = await prepare();
      // M4's fix round 2: judged on the record as the disk holds it at the hand-over too (the newer of it and `kept`); fix
      // round 3: one that cannot be verified then is `unavailable`, never judged on the inventory or older door evidence
      const now = await verifiedSheet(session, dispatch);
      if (latest === undefined || now.keeperGen >= latest.keeperGen) latest = now;
    } catch (error) {
      if (!(error instanceof SheetUnavailable)) throw error;
      return unavailable();
    }
    const judge = (step: SheetStanding): QueriedMessage | null => {
      const verdict = step(session, classFloor(channel.clientClass, 'view'), latest);
      if (verdict.is === 'moved') return null;
      if (verdict.is === 'holds') return reply(step);
      const word = refusedAs(channel.clientClass, verdict);
      return word === 'unavailable' ? unavailable() : queried({ state: 'refused', reason: word });
    };
    return judgedOnce(standing, prepare, judge, unavailable, SheetUnavailable);
  }

  /** An artifact op's outcome as the asker may be told it, made as the answer goes; null when it can't be (`unavailable`). */
  async #sessionSafe(member: string, name: string, outcome: unknown, dispatch: EndpointServices['dispatch']): Promise<() => unknown> {
    if (this.ctx.sessionSafe === undefined || !isObject(outcome) || outcome.state !== 'done') return () => outcome;
    try {
      const projected = await this.ctx.sessionSafe.prepare(member, name, outcome.result, dispatch);
      return () => {
        const result = projected();
        return result.ok ? { ...outcome, result: result.output } : null;
      };
    } catch (error) {
      this.ctx.log(`endpoint: the result of \`${name}\` could not be told: ${(error as Error).message}`);
      return () => null;
    }
  }

  /**
   * The engine host's ledger (lane B), the services' (`machine.opQuery`, P5 O3-D M4) or the pty host's (`pty.opQuery`, P5
   * O7 M3), looked up and tombstoned in one turn. Its target is an appSessionId, or none (the machine; always a pty op's).
   */
  async #ledger(owner: 'engine-host' | 'machine' | 'pty-host', name: 'host.opQuery' | 'machine.opQuery' | 'pty.opQuery', opId: string, opCreated: string, asker: Who): Promise<Answer> {
    const dispatch = dispatchAs(this.ctx.dispatch, asker.client);
    const response = await dispatch(owner, name, { opId, opCreated, tombstoneIfAbsent: true });
    if (response.ok && owner === 'engine-host') this.ctx.engineHostLedger?.(response.value);
    if (!response.ok || !isObject(response.value) || !isText(response.value.state)) return { state: 'unavailable', binding: null };
    const value = response.value;
    if (!REVEALING.has(value.state as string)) return { state: value.state as string, ...(value.state === 'not-received' ? { ledger: ledgerName(value.ledgerName) } : {}), binding: null };
    if (!isText(value.member) || !isText(value.name)) return { state: value.state as string, binding: null };
    // The stored target is the lane B session's stable id; its record is read through the engine session it has now.
    // A pty op acts on the machine (`shell`), whatever session its claim names: its standing is the machine's right.
    let target: SessionTarget | null = null;
    let launchedBy: Spawner | undefined; // P5 O12 M11
    const done = value.state === 'done' ? { outcome: outcomeOf(value.outcome) } : {};
    // Delete removes its target before the ledger gets its answer. The same member, still a machine
    // owner, can follow it through that gap. Only a path-free receipt outlives the session.
    if (owner === 'machine' && value.name === 'session.delete') {
      const binding = { member: value.member, target: null, name: value.name };
      if (value.state === 'in-progress') return { state: 'in-progress', binding };
      if (isObject(done.outcome) && done.outcome.state === 'done' && isObject(done.outcome.result) && done.outcome.result.status === 'deleted') {
        return { state: 'done', outcome: { state: 'done', result: { status: 'deleted', trashed: [] } }, binding };
      }
    }
    // A terminal draft's claim names the engine session directly. Never resolve it as a record of a successor.
    if (owner === 'machine' && value.name === 'session.terminalDraft.set' && isText(value.target)) {
      return { state: value.state as string, ...done, binding: { member: value.member, target: { lane: 'A', session: value.target }, name: value.name } };
    }
    // The question sheet's C6.1: a sheet act's target, placed again by the sheet's resolver (an id no record names now
    // places nowhere: no binding). Who may hear of it at all is judged first, from what the ledger stored and the asker's
    // own class, as authorization's `#query` would judge it: another member's op is `grade` and a web-cards asker's
    // `class` whatever the session's binding now is, so neither answer, nor its time, depends on the index. C6.3 (V5):
    // where the endpoint serves the phone's sheet, a web-cards asker's query is placed alike whosever it is and handed to
    // authorization with its placement (none, for an id placed nowhere), which reads the same for every one of them.
    if (owner === 'machine' && isText(value.target) && value.target.startsWith(SHEET_TARGET)) {
      const phone = asker.clientClass === 'web-cards' && this.ctx.sheetCards === true;
      if (!phone && value.member !== asker.member) return { state: value.state as string, binding: null };
      if (!phone && asker.clientClass === 'web-cards') return { state: value.state as string, binding: 'class' };
      const sheet = value.target.slice(SHEET_TARGET.length);
      const records = this.ctx.records;
      if (records === undefined) return { state: value.state as string, binding: 'unplaceable' };
      // C8: told without a put's `moved`; placed as the keeper of the record the session has a role on. M4's fix round: a
      // put the door answered `moved` was sent again as an operation of its own (`movedOpId`), whose fate is the act's:
      // read without a tombstone (it may still be on its way), its outcome told where it ended, and the keeper judged
      // the newer of the latest the door named and the record's as the disk holds it, through authorization's placement
      // and the step alike
      let state = value.state as string;
      let outcome = value.state === 'done' ? outcomeOf(value.outcome) : undefined;
      let kept = outcome === undefined ? null : movedOf(outcome);
      let fateUnknown = false;
      if (kept !== null) {
        const again = await dispatch('machine', 'machine.opQuery', { opId: movedOpId(opId), opCreated, tombstoneIfAbsent: false }).catch(() => null);
        // M4's fix round 2: the entry under the derived id is this act's own only where its claim is the original's (the
        // same member, device, action's fingerprint, sheet and command): a derived id has a caller's id's form, and the
        // ledger's query checks no claim, so any other entry there is another operation's and says nothing of this one
        const found = again?.ok === true && isObject(again.value) && isText(again.value.state) ? again.value : null;
        const second = found !== null && (['member', 'device', 'fingerprint', 'target', 'name'] as const).every((field) => isText(found[field]) && found[field] === value[field]) ? found : null;
        // The branch review: the first refusal is final only when the second send is known not to have run. That is so
        // when the derived id holds another operation's entry (the second send was refused for it), or holds nothing
        // and the act no longer runs here. Holding nothing while the act still runs (its standing judged again), the
        // put is in flight. A lookup that failed, or an entry its process left unfinished (`expired`), is a fate unknown.
        const foreign = second === null && (found?.state === 'done' || found?.state === 'in-progress');
        const absent = found?.state === 'not-received';
        const running = this.ctx.putRunning?.(value.member, opId) === true;
        if (second?.state === 'done') {
          outcome = outcomeOf(second.outcome);
          kept = movedOf(outcome) ?? kept;
        } else if (second?.state === 'in-progress' || (absent && running)) {
          state = 'in-progress';
          outcome = undefined;
        } else if (!foreign && !absent) {
          fateUnknown = true;
          outcome = undefined;
        }
      }
      const told = outcome === undefined ? {} : { outcome: withoutMoved(outcome) };
      const unknown = fateUnknown ? { fateUnknown: true as const } : {};
      const evidence = kept === null ? {} : { kept };
      let indexed: SheetIndexed;
      let keeper: string;
      try {
        let placed = sheet;
        if (kept !== null) {
          const now = await verifiedSheet(sheet, dispatch);
          placed = now.keeperGen > kept.keeperGen ? now.keeper : kept.keeper;
        }
        ({ indexed, keeper } = await askSheetSession(placed, dispatch));
      } catch (error) {
        if (!(error instanceof SheetUnavailable)) throw error;
        this.ctx.log(`endpoint: a sheet act's query not placed: ${error.message}`);
        // C6.3 (V1): to the class, the named session's own failure (the spine's mark, in this one request) is a session
        // whose ownership could not be established (`refusedAs`): handed to authorization as one placed nowhere, so
        // `class`, after the placement's read made as for one (its answer not used), so it costs what an absent id's does
        if (!(phone && error.named && refusedAs(asker.clientClass, UNREAD) === 'class')) return { state, binding: 'unplaceable' };
        sheetPlacement(sheet, null, records);
        return { state, ...told, ...unknown, binding: { member: value.member, target: null, sheet, ...evidence, name: value.name } };
      }
      const placed = sheetPlacement(keeper, indexed, records);
      if (phone) return { state, ...told, ...unknown, binding: { member: value.member, target: placed?.target ?? null, ...(placed?.launchedBy === undefined ? {} : { launchedBy: placed.launchedBy }), sheet, ...evidence, name: value.name } };
      if (placed === null) return { state, binding: null };
      return { state, ...told, ...unknown, binding: { member: value.member, target: placed.target, ...(placed.launchedBy === undefined ? {} : { launchedBy: placed.launchedBy }), sheet, ...evidence, name: value.name } };
    }
    // P5 O7 M5a: an artifact act's target, re-placed by authorization through the `artifact` rule.
    if (owner !== 'pty-host' && isText(value.target) && value.target.startsWith(ARTIFACT_TARGET)) {
      const artifactId = value.target.slice(ARTIFACT_TARGET.length);
      return { state: value.state as string, ...done, binding: { member: value.member, target: null, artifact: { artifactId: artifactId === '' ? null : artifactId }, name: value.name } };
    }
    if (owner !== 'pty-host' && value.target !== null && value.target !== undefined) {
      // 2026-12-23: a terminal session's act (TERMINAL_ROWS), placed as it was admitted; authorization ranks the asker on it
      const { records } = this.ctx;
      const terminal = records !== undefined && TERMINAL_ROWS.has(value.name) ? { terminal: (session: string) => Promise.resolve(isTerminal(records, session)) } : {};
      const resolved = isText(value.target) ? await resolveTarget('appSessionId', { appSessionId: value.target }, undefined, { dispatch, log: (line) => this.ctx.log(line), ...terminal }) : null;
      if ((resolved?.kind === 'refused' && resolved.reason === 'unavailable') || (resolved?.kind === 'session' && resolved.unavailable === true)) return { state: value.state as string, binding: 'unplaceable' };
      if (resolved?.kind !== 'session') return { state: value.state as string, binding: value.name === 'session.send.waited' ? 'unplaceable' : null };
      target = resolved.target;
      launchedBy = resolved.launchedBy;
    }
    return { state: value.state as string, ...done, binding: { member: value.member, target, ...(launchedBy === undefined ? {} : { launchedBy }), name: value.name } };
  }

  /** The endpoint's own ledger: its actions' target is the machine. */
  #own(opId: string, opCreated: string): Answer {
    const answer = this.ctx.own.query(opId, opCreated);
    if (answer.state !== 'done' && answer.state !== 'in-progress') return { state: answer.state, ...(answer.state === 'not-received' ? { ledger: this.ctx.own.ledgerName } : {}), binding: null };
    return { state: answer.state, ...(answer.state === 'done' ? { outcome: outcomeOf(answer.outcome) } : {}), binding: { member: answer.member, target: null, name: answer.name } };
  }

  /** sminos's ledger (lane A) over RL10: `query`, then `tombstone` for an op it holds nothing of. */
  async #sminos(opId: string, opCreated: string, clientClass: DeviceClass): Promise<Answer> {
    let answer: QueryAnswer = await this.ctx.rl10.query(opId, opCreated);
    if (answer.state === 'not-received') {
      const stone = await this.ctx.rl10.tombstone(opId, opCreated);
      if (stone.ok === true) return { state: 'not-received', ledger: ledgerName(stone.ledger), binding: null }; // the ledger the tombstone is in
      // The original claimed the id meanwhile (or the ledger can't be written): the claim's state, read whole again,
      // since a failed tombstone carries no outcome.
      answer = stone.state === 'done' || stone.state === 'refused' ? await this.ctx.rl10.query(opId, opCreated) : stone;
    }
    return { state: answer.state, ...(answer.outcome === undefined ? {} : { outcome: answer.outcome }), binding: sminosBinding(answer, clientClass, this.ctx.placeSminos) };
  }
}

/**
 * sminos's binding: `member`, and its `target`, `{kind: 'machine'}` for a spawn, else `{kind: 'session', session}`.
 * sminos names no RPC with it, so the name a query is authorized under is `sminos.spawn` for the machine, and for a
 * session one that grades it at `view`. A web-cards asker is told nothing of a session's op (`grade`, as for no
 * binding): M5 lets that class hear only of an answer or a decision, which the binding can't show this op was, and its
 * device id proves nothing, since the org may have replaced another class's device with web-cards keys under the same
 * id. Carrying the RPC's name in the binding is O12's contract to change.
 */
function sminosBinding(answer: QueryAnswer, clientClass: DeviceClass, place?: (session: string) => SessionTarget): Answer['binding'] {
  const { member, target } = answer;
  if (!isText(member) || !isObject(target)) return null;
  if (target.kind === 'machine') return { member, target: null, name: 'sminos.spawn' };
  if (target.kind !== 'session' || !isText(target.session) || clientClass === 'web-cards') return null;
  // P5 O8 M6b: a record act's session may be lane B's
  return { member, target: place?.(target.session) ?? { lane: 'A', session: target.session }, name: 'sminos.steer' };
}
