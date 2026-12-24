// Lane B's to-human entries for the project channel (P5 O8 M7b, docs/doperpowers/plans/2026-10-28-p5-o8-org-interface.md,
// M7b, "lane B's source"), read from the owner channel's event batches with the one extraction the transcript and the
// owner channel read (`@shared/owner/to-human-items`; the architect's condition, Decision Log "M7b's refresh at its cut",
// item 4), so the channel and this machine's own to-human view never disagree about what was a message:
// - a message tool's call of the main conversation is a `message` once its result says it was sent, at the call's time
//   (the transcript's `to_human` row);
// - each message span of a finished main-conversation text is a `message`, at the block's time;
// - each question of one the owner channel keeps a mark of (not an interrupted partial) is a `question`, as it was
//   asked, with its options; and its answer is an `answered`, at the time the engine took it, once the owner channel
//   states it delivered (`ownerChannel.changed`), the one truth of an answer. Only a question this journal recorded is
//   answered here: the journal starts empty, with no back-fill (M7b, "Back-fill");
// - each question of a MAWS ask (`mcp__maws__ask`, a subagent's too: the person answers it alike) is a `question` from
//   the ask's own record as the engine host journals it (`maws.ask.opened`: the question and its options), and each
//   answer an `answered` (`maws.ask.answered`), keyed by the ask's id; the host's ask table is its one store, held in its
//   memory (src/engine-host/tool-server/asks.ts), and these events are what it tells of it. An ask whose call (its
//   `tool.use`) left `blocking` out waits for its fate before its questions are recorded: the host refuses such a call
//   made live since board ticket 420 (an error result: nothing is recorded), and one recorded before held it (answered,
//   cancelled, or a result that is no error: recorded as it was asked);
// - board ticket 421 (docs/doperpowers/plans/2026-11-23-tool-choice.md, D13): each question the engine's own question
//   tool puts through MAWS's question path (`question.requested`, a subagent's too), for a session whose question tool is
//   the engine's, is a `question` with its options' labels, and each answer (`question.answered`, keyed by the question's
//   text, as the engine takes it) an `answered`, keyed by the request and a digest of the question's text (`digestOf`) as
//   an ask's are by its id; but not the engine's plugin join question (board ticket 1120, `joinQuestionOf`) nor its
//   answer, whoever gave it, since it never holds the session: the engine asks it only while the session is idle, and a
//   turn waits at most 10 s for it and goes on (2.1.337's `aheadOfTurn`), so leaving it out hides no stuck session.
// - the question sheet's C5 (docs/doperpowers/plans/2026-11-27-question-sheet-c5-maws-run.md, F25, §Z): each entry a
//   live call the sheet answered added (`isSheetAnswered`, in either of the tool's forms; `callEntries`: the result's first line, the grammar's sentences),
//   a subagent's too, is a `question` with its options' labels; a revise, a refused entry and a call whose first line is
//   not the sentences are none. Its outcome is the record's (`SheetService`): an `answered`, the answer pending (its picks
//   and its text), else the closed question's receipt, a dismissal or a withdrawal, handed as structure (`outcome`) for the
//   journal's boundary to word as it words lane A's (the question sheet's C7, ./register.ts), once the question's entry is
//   recorded, by either lane, looked for at each change of the record and by one read right after a question's entry is
//   recorded (`questionRecorded`, which the journal's boundary calls for either lane's). Both are keyed by the sheet's own identity
//   (`sheetSrc`), the one lane A's entry of the same question or outcome takes from sminos's `sheet:<session>:<id>`
//   (src/endpoint/rl10/link.ts), on the project the question was first recorded under (`sheetPlace`; the journal's
//   boundary moves either lane's entry there, ./register.ts), so the first arrival of each is the one kept. sminos's
//   session is the record's storage session, which after the question sheet's C8 moved a conversation is not the session
//   that asks (the record's keeper): lane B keys a question by the storage session of the record the sheet's service
//   resolves the asking session to (`storageOf`), and by the asking session while the service holds no record for it (not
//   written yet, or a keeper change not read yet), as before C8, where after a move the pair may then stand twice. An
//   outcome is recorded beside its question under each session the record names (its storage session, its keeper, its
//   former keepers) that the question stands under.
// Only what a MAWS process said is read (an event with its journal row, `seq`): history read back from disk is no entry
// (M7b, "Back-fill": none), and nor is a transcript followed while a terminal or a job holds the session, whose words are
// lane A's, sminos's to tell.
// Each entry's `src` is its anchor in the session (`<project>/lane-b/<appSessionId>/<anchor>`, each part encoded:
// `pathOf`), the same whenever the batch is replayed, so a replay records nothing new. An answer stated before its
// question is read waits for it (`await`). A session no org project joins (no checkout, or one with no
// sminos id) records nothing. One whose project's org id is not derived yet (the start's refresh, which waits on git) is
// held, CHANNEL_BOUNDS.held at most across sessions, and recorded in the order it was said once the id is
// (`placesChanged`), so nothing said early in a run is lost to the join.
import { createHash } from 'node:crypto';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId, SessionId } from '@shared/graph/ids';
import { sheetSrc, type NewHostEntry, type SheetOutcomeFacts } from '@shared/ipc/schema/channel';
import { askQuestionId, type AskAnswer } from '@shared/maws/tools';
import { answersOf } from '@shared/owner/answer';
import type { OwnerChannelState } from '@shared/owner/state';
import { relayedMessageOf, relayedWords } from '@shared/owner/relayed';
import { finishedTextOf, messageOfCall, toHumanOfText } from '@shared/owner/to-human-items';
import { callEntries } from '@shared/sheet/call';
import { isSheetAnswered, maySheetAnswer } from '@shared/sheet/form';
import { keeperOf, type SheetModel } from '@shared/sheet/model';
import type { SheetListener, SheetResolved } from '../sheet/service';
import { CHANNEL_BOUNDS } from './journal';
import { joinQuestionOf } from '@shared/engine/engine-confirm'; // board ticket 1120

export { sheetSrc };

type ToolUse = Extract<SessionEvent, { kind: 'tool.use' }>;
type ToolResult = Extract<SessionEvent, { kind: 'tool.result' }>;
type AskOpened = Extract<SessionEvent, { kind: 'maws.ask.opened' }>;
type Said = Pick<NewHostEntry, 'kind' | 'text' | 'at' | 'choices' | 'call'>;

// A MAWS ask's call, and whether its input states `blocking` (board ticket 420 made it required).
const MAWS_ASK = 'mcp__maws__ask';
const hasBlocking = (input: unknown): boolean => typeof input === 'object' && input !== null && Object.hasOwn(input, 'blocking');

// The message calls of a session waiting for their results. A call whose result never comes (its session gone mid-call)
// is let go, oldest first, past this many.
const PENDING_MAX = 256;
// The answers waiting for their question to be recorded (`await`), across sessions.
const UNMATCHED_MAX = 256;

// A `src` or an anchor from its parts, each encoded (`encodeURIComponent`), so no id holding a `/` can make one entry's
// identity another's: a question `q`'s answer (`…/q/answered`) and a question `q/answered` (`…/q%2Fanswered`) stay apart.
const pathOf = (...parts: readonly (string | number)[]): string => parts.map((part) => encodeURIComponent(String(part))).join('/');
/** The question a question or an answer of lane B's is about, by the question's `src`; null for one of lane A's. */
export function laneBQuestionOf(src: string): string | null {
  const [project, lane, session, kind, ...anchor] = src.split('/');
  if (lane !== 'lane-b') return null;
  if (kind === 'answer') return [project, lane, session, 'text', ...anchor.slice(0, -1)].join('/'); // its time is its last part
  return anchor.at(-1) === 'answered' ? src.slice(0, src.lastIndexOf('/')) : src;
}

// An engine question's identity within its request is its text, which has no bound (an entry's text is cut to
// CHANNEL_BOUNDS.textBytes, its `src` never is): its SHA-256, 43 characters of base64url, on the question and its answer.
const digestOf = (text: string): string => createHash('sha256').update(text).digest('base64url');

export interface LaneBPlace {
  project: string; // sminos's project id of the session's checkout (OX3's smnsId)
  engineSessionId: SessionId | null;
}

export interface LaneBDeps {
  // the org-project join; null: no project joins the session; 'pending': its project's org id is not derived yet
  place(appSessionId: AppSessionId): LaneBPlace | 'pending' | null;
  record(entry: NewHostEntry): void;
  recorded(src: string): boolean;
  sheetPlace(engineSessionId: string, id: string): { project: string; answered: boolean } | null; // where a sheet question is recorded, by either lane, and whether its outcome is
  log(line: string): void;
  // the question sheet's service: the record a session has a role on, from the records it holds (C8's `resolve`), a
  // record's model, read on demand, and each change of a record (§Z)
  sheet?: { resolve(session: string): Pick<SheetResolved, 'storage'> | null; read(session: string): Promise<SheetModel | null>; onChange(listener: SheetListener): () => void };
}

// What a session said, waiting for its place. `requires`: the anchor of the question an answer answers, recorded first.
interface Held {
  appSessionId: AppSessionId;
  engineSessionId: SessionId | undefined; // undefined: the session's, as the index holds it
  said: Said;
  anchor: string;
  requires: string | undefined;
  sheet?: SheetQuestion; // a sheet's question: recorded under `sheetSrc`, not under the anchor
}

// A sheet question's identity: the engine session whose record holds it, and its id there.
interface SheetQuestion {
  session: string;
  id: string;
}

export class LaneBSource {
  private readonly pending = new Map<AppSessionId, Map<string, ToolUse>>();
  private readonly unstated = new Map<string, true>(); // `<appSessionId>/<toolUseId>`: an ask call with no `blocking`
  private readonly joinQuestions = new Set<string>(); // `<appSessionId>/<requestId>`: a plugin join question, whose answer is skipped too (board ticket 1120)
  private readonly fates = new Map<string, { appSessionId: AppSessionId; event: AskOpened }>(); // the asks waiting for their fate, by the same key
  private held: Held[] = [];
  private readonly heldKeys = new Set<string>(); // `<appSessionId>/<anchor>`: a replay or a state stated again holds nothing more
  private readonly unmatched = new Map<string, Map<string, Held>>(); // by its question's src: the answers waiting for it, by their src
  private readonly unmatchedOrder = new Map<string, string>(); // each waiting answer's src to its question's, oldest first
  private letGo = 0; // held entries let go past the bound since the last flush
  private readonly sheetCalls = new Map<string, ToolUse>(); // `<appSessionId>/<toolUseId>`: a call the sheet may answer, waiting for its result
  private readonly offSheet: (() => void) | undefined;
  private stopped = false;

  constructor(private readonly deps: LaneBDeps) {
    // A record changed: the outcomes it shows of the questions recorded, for the session the index joins it to.
    this.offSheet = deps.sheet?.onChange((summary, session) => {
      if (summary !== null && summary.appSessionId !== null) this.questionRecorded(summary.appSessionId, session);
    });
  }

  /**
   * One read of a session's record, and an `answered` for each outcome it shows of a sheet question recorded (by either
   * lane) whose outcome is not, on the question's own project: at each change of the record, and right after a question's
   * entry is recorded.
   */
  questionRecorded(appSessionId: AppSessionId, session: string): void {
    const sheet = this.deps.sheet;
    if (sheet === undefined || this.stopped) return;
    sheet.read(session).then(
      (model) => {
        if (model === null || this.stopped) return;
        try {
          this.outcomes(appSessionId, model);
        } catch (error) {
          this.deps.log(`the outcomes of ${session}'s sheet could not be recorded: ${messageOf(error)}`);
        }
      },
      (error: unknown) => this.deps.log(`the sheet of ${session} could not be read: ${messageOf(error)}`),
    );
  }

  stop(): void {
    this.stopped = true;
    this.offSheet?.();
  }

  onEvents(appSessionId: AppSessionId, events: readonly SessionEvent[]): void {
    for (const event of events) {
      if (event.seq === null) continue; // read back from disk (no journal row): history, or a transcript another process holds
      if (event.kind === 'maws.ask.opened') {
        const unstated = event.toolUseId !== null && this.unstated.delete(pathOf(appSessionId, event.toolUseId));
        if (unstated) this.awaitFate(appSessionId, event);
        else this.asked(appSessionId, event);
        continue;
      }
      if (event.kind === 'maws.ask.cancelled') {
        this.settleFate(appSessionId, event.toolUseId, true); // an ask the host had held: its question was put
        continue;
      }
      if (event.kind === 'maws.ask.answered') {
        this.settleFate(appSessionId, event.toolUseId, true);
        for (const answer of event.answers) {
          this.add(appSessionId, event.sessionId, { kind: 'answered', text: askAnswerOf(answer), at: event.at }, pathOf('ask', event.askId, answer.id, 'answered'), pathOf('ask', event.askId, answer.id));
        }
        continue;
      }
      if (event.kind === 'question.requested') {
        if (joinQuestionOf(event.toolUseId, event.questions) !== null) {
          this.joinQuestions.add(pathOf(appSessionId, event.requestId)); // kept, so a replayed answer is skipped too
          if (this.joinQuestions.size > PENDING_MAX) this.joinQuestions.delete(this.joinQuestions.values().next().value!);
          continue;
        }
        for (const question of event.questions) {
          const choices = question.options.map((option) => option.label);
          this.add(appSessionId, event.sessionId, { kind: 'question', text: question.question, at: event.at, ...(choices.length > 0 ? { choices } : {}) }, pathOf('question', event.requestId, digestOf(question.question)));
        }
        continue;
      }
      if (event.kind === 'question.answered') {
        if (this.joinQuestions.has(pathOf(appSessionId, event.requestId))) continue;
        for (const [question, answer] of Object.entries(event.answers)) {
          this.add(appSessionId, event.sessionId, { kind: 'answered', text: answer, at: event.at }, pathOf('question', event.requestId, digestOf(question), 'answered'), pathOf('question', event.requestId, digestOf(question)));
        }
        continue;
      }
      if (event.kind === 'tool.use' && event.toolName === MAWS_ASK && !hasBlocking(event.input)) this.noteUnstated(appSessionId, event.toolUseId);
      if (event.kind === 'tool.result') this.settleFate(appSessionId, event.toolUseId, !event.isError);
      // a sheet call, a subagent's too: the person answers its questions on the same sheet
      if (event.kind === 'tool.use' && maySheetAnswer(event.toolName, event.input)) this.noteSheetCall(appSessionId, event);
      if (event.kind === 'tool.result') this.sheetResult(appSessionId, event);
      if (event.parentToolUseId !== null) continue; // a subagent's words: drawn in its own transcript, not its parent's
      const relayed = relayedMessageOf(event);
      if (relayed !== null) this.add(appSessionId, event.sessionId, { kind: 'message', text: relayedWords(relayed), at: event.at }, pathOf('relayed', event.id));
      if (event.kind === 'tool.use') this.called(appSessionId, event);
      else if (event.kind === 'tool.result') {
        const calls = this.pending.get(appSessionId);
        const use = calls?.get(event.toolUseId);
        if (use === undefined) continue;
        calls!.delete(event.toolUseId);
        const message = messageOfCall(use, event);
        if (message?.state === 'sent') this.add(appSessionId, use.sessionId, { kind: 'message', text: message.text, at: use.at, call: use.toolUseId }, pathOf('call', use.toolUseId));
      } else {
        const finished = finishedTextOf(event);
        if (finished === null) continue;
        for (const item of toHumanOfText(finished.text)) {
          if (item.kind === 'message') this.add(appSessionId, event.sessionId, { kind: 'message', text: item.text, at: event.at }, pathOf('text', finished.messageUuid, finished.blockIndex, `m${item.span}`));
          else if (!finished.aborted) {
            const choices = item.choices.map((choice) => choice.text);
            this.add(appSessionId, event.sessionId, { kind: 'question', text: item.text, at: event.at, ...(choices.length > 0 ? { choices } : {}) }, pathOf('text', finished.messageUuid, finished.blockIndex, `q${item.span}`));
          }
        }
      }
    }
  }

  // The owner channel's state of a session (`ownerChannel.changed`): each delivered answer of a question recorded here.
  ownerChanged(state: OwnerChannelState): void {
    for (const mark of state.marks) {
      if (mark.kind !== 'need-input' || mark.question?.state !== 'delivered') continue;
      const { messageUuid, blockIndex, span } = mark.anchor;
      const { text, at } = mark.question.answer;
      this.add(state.appSessionId, undefined, { kind: 'answered', text: answerOf(mark.head, text), at }, pathOf('answer', messageUuid, blockIndex, `q${span}`, at), pathOf('text', messageUuid, blockIndex, `q${span}`));
    }
  }

  // A project's org id may have been derived (the index's projects changed): what waited for it is recorded, in order.
  placesChanged(): void {
    if (this.held.length > 0) {
      const waiting = this.held;
      this.held = [];
      this.heldKeys.clear();
      for (const item of waiting) this.add(item.appSessionId, item.engineSessionId, item.said, item.anchor, item.requires, item.sheet);
    }
    if (this.letGo > 0) {
      this.deps.log(`${this.letGo} held entries were let go past ${CHANNEL_BOUNDS.held}`);
      this.letGo = 0;
    }
  }

  // Each question of an ask, as it was asked.
  private asked(appSessionId: AppSessionId, event: AskOpened): void {
    event.questions.forEach((question, index) => {
      const choices = question.options?.map((option) => option.label) ?? [];
      this.add(appSessionId, event.sessionId, { kind: 'question', text: question.question, at: event.at, ...(choices.length > 0 ? { choices } : {}) }, pathOf('ask', event.askId, askQuestionId(question, index)));
    });
  }

  // An ask call that left `blocking` out, by its tool use, until its ask opens.
  private noteUnstated(appSessionId: AppSessionId, toolUseId: string): void {
    this.unstated.set(pathOf(appSessionId, toolUseId), true);
    if (this.unstated.size > PENDING_MAX) this.unstated.delete(this.unstated.keys().next().value!);
  }

  // An ask whose call left `blocking` out waits for its fate: an ask recorded before board ticket 420 waited for its
  // answer, and the host since refuses one made live. Past the bound the oldest is recorded, as every ask was before.
  private awaitFate(appSessionId: AppSessionId, event: AskOpened): void {
    this.fates.set(pathOf(appSessionId, event.toolUseId!), { appSessionId, event });
    if (this.fates.size <= PENDING_MAX) return;
    const [key, oldest] = this.fates.entries().next().value!;
    this.fates.delete(key);
    this.asked(oldest.appSessionId, oldest.event);
  }

  // The fate of an ask that waits for it: held by the host (answered, cancelled, a result that is no error), its
  // questions are recorded; refused (an error result), nothing is.
  private settleFate(appSessionId: AppSessionId, toolUseId: string | null, held: boolean): void {
    if (toolUseId === null) return;
    const key = pathOf(appSessionId, toolUseId);
    const waiting = this.fates.get(key);
    if (waiting === undefined) return;
    this.fates.delete(key);
    if (held) this.asked(waiting.appSessionId, waiting.event);
  }

  private noteSheetCall(appSessionId: AppSessionId, use: ToolUse): void {
    this.sheetCalls.set(pathOf(appSessionId, use.toolUseId), use);
    if (this.sheetCalls.size > PENDING_MAX) this.sheetCalls.delete(this.sheetCalls.keys().next().value!);
  }

  // A sheet call's result: each entry its first line says was added is a question, at the result's time.
  private sheetResult(appSessionId: AppSessionId, result: ToolResult): void {
    const key = pathOf(appSessionId, result.toolUseId);
    const use = this.sheetCalls.get(key);
    if (use === undefined) return;
    this.sheetCalls.delete(key);
    const text = resultTextOf(result.content);
    if (result.isError || !isSheetAnswered(use.toolName, use.input, { text, isError: false })) return;
    const { result: read, entries } = callEntries(use.input, text);
    if (read?.form !== 'sentences') return;
    for (const entry of entries) {
      if (entry.outcome !== 'added' || entry.id === null) continue;
      const said: Said = { kind: 'question', text: entry.question, at: result.at, ...(entry.options.length > 0 ? { choices: entry.options } : {}) };
      this.add(appSessionId, use.sessionId, said, pathOf('sheet', use.sessionId, entry.id), undefined, { session: use.sessionId, id: entry.id });
    }
  }

  // Each outcome the record shows, beside its question under each session the record names that the question stands under
  // with no outcome yet: its storage session, and a keeper (current or former) lane B keyed the question by (`storageOf`)
  private outcomes(appSessionId: AppSessionId, model: SheetModel): void {
    const sessions = new Set([model.session, keeperOf(model), ...(model.formerKeepers ?? [])]);
    const ids = new Set([...model.pending.map((outcome) => outcome.id), ...Object.keys(model.closed)]);
    for (const id of ids) {
      const places = [...sessions].flatMap((session) => {
        const place = this.deps.sheetPlace(session, id);
        return place === null || place.answered ? [] : [{ session, project: place.project }]; // no lane recorded it, or its outcome is recorded
      });
      if (places.length === 0) continue;
      const found = sheetOutcomeOf(model, id);
      if (found === null) continue;
      // its words are the journal's boundary's, from `outcome`
      for (const { session, project } of places) {
        this.deps.record({ project, appSessionId, engineSessionId: session as SessionId, lane: 'B', kind: 'answered', text: '', outcome: found.outcome, at: found.at, src: sheetSrc(project, session, id, 'answered') });
      }
    }
  }

  // The session a sheet question is keyed by: the storage session of the record the asking session has a role on, as
  // sminos keys it; the asking session itself while the sheet's service holds no record for it (a record not written yet,
  // or a keeper change the service has not read yet), as before C8, or where no service runs
  private storageOf(session: string): string {
    return this.deps.sheet?.resolve(session)?.storage ?? session;
  }

  // A sheet question's `src`: by its storage session, unless the journal already holds it under the asking session (keyed
  // so before the service read a keeper change), which a replay of its batch keeps, so the pair does not stand twice
  private sheetKey(project: string, sheet: SheetQuestion): string {
    const asked = sheetSrc(project, sheet.session, sheet.id, 'question');
    const storage = this.storageOf(sheet.session);
    return storage === sheet.session || this.deps.recorded(asked) ? asked : sheetSrc(project, storage, sheet.id, 'question');
  }

  private called(appSessionId: AppSessionId, use: ToolUse): void {
    if (messageOfCall(use, null) === null) return;
    let calls = this.pending.get(appSessionId);
    if (calls === undefined) this.pending.set(appSessionId, (calls = new Map()));
    calls.set(use.toolUseId, use);
    if (calls.size > PENDING_MAX) calls.delete(calls.keys().next().value!);
  }

  private add(appSessionId: AppSessionId, engineSessionId: SessionId | undefined, said: Said, anchor: string, requires?: string, sheet?: SheetQuestion): void {
    const place = this.deps.place(appSessionId);
    if (place === null) return;
    if (place === 'pending') return this.hold({ appSessionId, engineSessionId, said, anchor, requires, ...(sheet === undefined ? {} : { sheet }) });
    const prefix = pathOf(place.project, 'lane-b', appSessionId);
    const src = sheet === undefined ? `${prefix}/${anchor}` : this.sheetKey(place.project, sheet);
    if (requires !== undefined && !this.deps.recorded(`${prefix}/${requires}`)) return this.await(`${prefix}/${requires}`, src, { appSessionId, engineSessionId, said, anchor, requires });
    this.deps.record({ project: place.project, appSessionId, engineSessionId: engineSessionId ?? place.engineSessionId, lane: 'B', ...said, src });
    const answers = this.unmatched.get(src);
    if (answers === undefined) return;
    this.unmatched.delete(src);
    for (const [answer, item] of answers) {
      this.unmatchedOrder.delete(answer);
      this.add(item.appSessionId, item.engineSessionId, item.said, item.anchor, item.requires);
    }
  }

  private hold(item: Held): void {
    const key = `${pathOf(item.appSessionId)}/${item.anchor}`;
    if (this.heldKeys.has(key)) return;
    this.heldKeys.add(key);
    this.held.push(item);
    if (this.held.length <= CHANNEL_BOUNDS.held) return;
    const oldest = this.held.shift()!;
    this.heldKeys.delete(`${pathOf(oldest.appSessionId)}/${oldest.anchor}`);
    if (this.letGo++ === 0) this.deps.log(`more than ${CHANNEL_BOUNDS.held} entries wait for their project's org id; the oldest are let go`);
  }

  // An answer whose question is not recorded yet waits for it, UNMATCHED_MAX at most, the oldest let go unlogged: the
  // owner channel reads a batch before lane B does (its listener is the spine's first), so it can state an answer
  // delivered before lane B has read the question in that same batch, and an answer to a question asked before this
  // journal began (no back-fill) is stated again at each change of its session and never matched.
  private await(question: string, answer: string, item: Held): void {
    if (this.unmatchedOrder.has(answer)) return;
    let answers = this.unmatched.get(question);
    if (answers === undefined) this.unmatched.set(question, (answers = new Map()));
    answers.set(answer, item);
    this.unmatchedOrder.set(answer, question);
    if (this.unmatchedOrder.size <= UNMATCHED_MAX) return;
    const [oldest, of] = this.unmatchedOrder.entries().next().value!;
    this.unmatchedOrder.delete(oldest);
    const waiting = this.unmatched.get(of)!;
    waiting.delete(oldest);
    if (waiting.size === 0) this.unmatched.delete(of);
  }
}

// What an answer says: its answer line for the question's head (`Answering "<head>": <answer>`, as a card and the
// doperpowers mod send it), else the prompt as it was written (a reply in the person's own words).
function answerOf(head: string, text: string): string {
  return answersOf(text).find((line) => line.head === head)?.answer ?? text;
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

// A tool result's text: its text blocks, joined by lines.
function resultTextOf(content: ToolResult['content']): string {
  if (typeof content === 'string') return content;
  return content.flatMap((block) => (block.type === 'text' && typeof block.text === 'string' ? [block.text] : [])).join('\n');
}

/**
 * What became of a sheet question, as the record shows it: the outcome pending (an answer whole, its picked labels and its
 * text; a dismissal), at the time it was accepted; else how it closed, at that time (an answer by its receipt, the
 * record's own cut). Null while it is open, or where the record holds no question of that id. Lane B's outcomes, and the
 * journal's boundary for an answer lane A tells (./register.ts), read it.
 */
export function sheetOutcomeOf(model: SheetModel, id: string): { outcome: SheetOutcomeFacts; at: string } | null {
  const pending = model.pending.find((outcome) => outcome.id === id);
  if (pending !== undefined) return { outcome: pending.kind === 'dismiss' ? { how: 'dismissed' } : { how: 'answered', picks: pending.picks, text: pending.text }, at: pending.acceptedAt };
  const closed = model.closed[id];
  if (closed === undefined) return null;
  return { outcome: closed.how === 'answered' ? { how: 'answered', receipt: closed.receipt } : { how: closed.how }, at: closed.at };
}

// What a MAWS ask's answer says, read by the person rather than the model: the two non-answers as the steer names them
// (src/shared/maws/ask.ts), else the chosen labels, the text or the paths, and what was typed under Other, a project's or
// a design system's name, or the build request; then the note the person wrote beside it.
function askAnswerOf(answer: AskAnswer): string {
  const said = answer.status === 'skipped' ? 'skipped' : answer.status === 'decide_for_me' ? 'decide for me' : answeredOf(answer);
  return answer.note === undefined ? said : `${said}\nnote: ${answer.note}`;
}

function answeredOf(answer: AskAnswer): string {
  if (answer.create === true) return 'build a new one with me';
  if (answer.designSystemId !== undefined) return answer.name !== undefined ? `${answer.name} (${answer.designSystemId})` : answer.designSystemId;
  const values = (answer.value === undefined ? [] : Array.isArray(answer.value) ? answer.value : [answer.value]).join(', ');
  const value = answer.name !== undefined ? `${answer.name} (${values})` : values;
  return [value, answer.otherText !== undefined ? `Other: ${answer.otherText}` : ''].filter((part) => part !== '').join('; ');
}
