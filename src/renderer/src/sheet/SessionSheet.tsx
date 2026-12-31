// One session's sheet (the composite's §8, "The sheet", and §4.3; the C3 plan's §G and "The look", M3; frames 1, 5 and
// 6): the notes of S15 at its head, its open cards oldest first, the accepted outcomes, a line for each question a
// queued dismissal hides, and one Send. The memory is the consumer's, and may be shown by two mounts at once or by
// none: every change is handed to `onMemory` as an update of the memory as it is when applied, and each new model meets
// it in `reconcile`. One Send is one call of the host with `sendOf`'s lines, named by its attempt; those lines are held
// from the press until the host answers (a press takes the slot through its update, and its call is made once the
// memory holds it, so two presses make one call), and the answer lands, once, through the update the Send was made
// with, in that session's memory, whether or not a mount still shows it. A late image does the same. A Send that
// failed, or whose call this window no longer has in the air (a reload), is offered again as the same lines; one in the
// air is waited for, whichever mount made it. While lines are held no other act is built, so every card waits.
// The question sheet's C8 (N23): a question the record's fallback withdrew keeps a card that says the conversation moved.
// The question sheet's C6.1 (N16, Y2): a remote surface passes `tooLarge`, the questions and outcomes its view sent as
// stubs: each card draws as one, and Send leaves such a question out and does not count it; its draft stays in the
// memory, where `reconcile` keeps it while the question is listed, and is offered again when it is drawable again.
//
// The question sheet's C11: at full density, on a host that has the record's history, the session's previous questions
// stand folded under everything else (./PreviousQuestions.tsx); nothing else of the sheet counts or lists them.
//
// At full density the sheet is worked through by keys too, drawn at its foot (./keys.tsx).
//
// The hosted store's H7 (docs/doperpowers/plans/2026-12-06-hosted-store-h7-components.md, "The look", KS3, KS6, KS10 to
// KS12; Z7, S14): a sheet drawn from a machine's copy is given a store's host (`'press' in host`), its machine, the
// presses the host holds, what the part's copy says of itself, what the sheet drew (`shown`) and the questions whose
// verdict the copy does not show yet (`settling`). Each card draws its question's press from `presses` (press-words.ts),
// a copy that is behind says so in one line at the sheet's head, and a part that takes no press (`sheetTakes`) offers no
// Send, Dismiss, Take back or paste, its reason in Send's place. A note at the head whose question is gone shows the
// answer that was sent. A door's host draws and sends exactly as before.
//
// M4: on a store's host a Send is one press of `sendOf`'s lines (a Dismiss, a Take back and an Edit's pair likewise),
// signed by the bounds of what was drawn (`shown`, read at the press and never from a later render); the slot is held
// while the host's `press` is out and no longer, released as a door's put that queued every line or was refused
// (`putOfPressed`), so another question can be answered while the press waits. Its acts stay as `startSend` made them;
// what the presses and the copy say later is folded by the lines' keys (`reconcileStore`). Take back of an answer in a
// waiting press cancels the press; of one handed, appended or queued in the copy, it is the retract line the sheet sends
// today, targeting the answer's own line. Send again sends a press of unknown arrival again.
//
// The hosted store's H8 (docs/doperpowers/plans/2026-12-22-hosted-store-h8-app.md, section 6): the app draws one sheet of
// another Mac's from its link while that Mac is awake and from its copy while it is offline, over one memory. A Send the
// link never confirmed is offered again here as one press of the same lines, where the copy holds what they answer, and
// a Take back of that press also withdraws each line tried over the link. Once the sheet is the link's again, what still
// stands at the hub is drawn on its card (`carried`), with Send again over the link under the same keys.
import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import type { SheetLine, SheetModel, SheetPutResult, SheetQuestion } from '@shared/sheet/model';
import { sheetTakes, type SheetShown } from '@shared/sheet/store-host';
import type { SheetTooLarge } from '@shared/sheet/view';
import { sendOf, type QuestionDraft } from '@shared/sheet/words';
import type { PartCopy, Pressed, StoreMachine, StorePress } from '@shared/store-host/host';
import { CardButton } from '../request-card/controls';
import { NamedGlyph } from '../ui/glyph';
import { SHEET_WORDS } from './copy';
import type { DraftPicture, SheetHost, SheetSendResult, StoreSheetHost } from './host';
import { CloseIcon } from './icons';
import { attach, carryHold, closeNote, closeStoreNote, editDraft, letGoLost, putOfPressed, reconcileLink, reconcileStore, settle, startSend, triedLines, type SentAct, type SheetMemory } from './memory';
import { isKnown, launchHeld, newAttempt, prepare } from './attempts';
import { SheetKeysHint, useSheetKeys, type SheetRound } from './keys';
import { OutcomeCard, WithdrawnCard, movedAway } from './OutcomeCard';
import { CopyAge } from './CopyAge';
import { useMinute } from './minute';
import { PreviousQuestions, previousOf } from './PreviousQuestions';
import { behindLine, cardPresses, carriedCards, hiddenSettling, retractsOut, standsOver, targetsOf } from './press-words';
import { QuestionCard } from './QuestionCard';
import { OwnPart } from '../ui/own-look'; // mod client repair, U6

interface SheetProps {
  model: SheetModel;
  memory: SheetMemory;
  onMemory(update: (current: SheetMemory) => SheetMemory): void; // applied to this session's memory as it is at commit; may be called after unmount
  focus?: { id: string; request: number } | null; // bring this question's card into view and put the keyboard on it; `request` grows with each ask
  density?: 'full' | 'compact' | 'inline'; // inline: whole cards in a list of the surface's own (the Inbox): no scroller, and only what waits or was answered from this window
  aside?: ReactNode; // inline: what the surface says of the sheet beside its first question
  pinNotes?: boolean; // reserve a bounded strip above the full sheet’s scrolling questions
  unavailable?: string | null; // why this surface cannot send now; drawn in place of Send
  live?: boolean | null; // whether a process holds the session (the consumer's summary's `live`; the model does not carry it); absent or null: not known
  tooLarge?: SheetTooLarge; // a remote view's stubs; absent: none (every local surface)
  elsewhere?: ReadonlySet<string>; // H8: the questions the Mac's other road lists, whose drafts are kept though this model does not
  aged?: boolean; // H8: false where what is around a sheet says itself how old its Mac's copy is, and the sheet does not; absent: it does
  inView?: boolean; // C9's E11: false while the surface stays mounted unseen, which unmounts each running preview; absent: in view
  round?: SheetRound | null; // full: the sheet is one of several gone through in turn (./keys.tsx); absent or null: it is not
  lead?: ReactNode; // what stands above the sheet's own cards, in their column: the session's questions no sheet holds
}

/** A sheet a door answers: as every mount of before H7. */
export interface DoorSessionSheetProps extends SheetProps {
  host: SheetHost & { press?: never }; // a host that presses is a store's, and its mount names what it drew and the part's copy
  carried?: { presses: readonly StorePress<SheetLine>[]; mac: string }; // H8: this window's presses of this record still under way at the hub, and the Mac's name; absent: none
}

/** H7 (Z7): a sheet drawn from a machine's copy, given a store's host. `shown` and `copy` are required: a press signs the
 *  bounds of what was drawn, and a part that is off or read-only takes none. */
export interface StoreSessionSheetProps extends SheetProps {
  host: StoreSheetHost;
  shown: SheetShown; // what the sheet drew of the body the model was made from (`sheetOfRecord`'s), handed back with a Send (S16)
  copy: PartCopy; // what the part's copy says of itself (KS3, S14)
  machine: StoreMachine; // whose sheet this is: its name in every sentence that names a Mac, its ref the key a Send's call is kept by
  presses?: readonly StorePress<SheetLine>[]; // the presses the host holds of this record, whoever made them (S4)
  settling?: ReadonlyMap<string, 'applied' | 'other'>; // by question id: a verdict the copy does not show yet (KS11)
  beside?: readonly { id: string; line: string }[]; // H8: the questions that wait which the copy does not hold, each with its line: no answer to one can be sent from here
  recordings?: ReadonlySet<string>; // the open questions' recordings the store holds, by their hashes: another says to watch it on the machine; absent: not known here
  previous?: { ids: ReadonlySet<string>; older: boolean }; // the closed questions the store holds of this record, and whether its Mac has more of them; absent: not known here
  sheetHref?: (session: string) => string; // the address of another sheet of the machine, by its id (S18): a note's link to the session a conversation moved on to; absent: no link
}

export type SessionSheetProps = DoorSessionSheetProps | StoreSessionSheetProps;

const isStoreSheet = (props: SessionSheetProps): props is StoreSessionSheetProps => 'press' in props.host;

const COUNTING = () => 'counting'; // `sendOf` asked only for its count makes no key worth keeping
const clock = () => Date.now(); // read when a Send is pressed, never while drawing
const NONE_TOO_LARGE: SheetTooLarge = { questions: new Set(), outcomes: new Set() };
const QUIET = 'shrink-0 rounded-sm text-ui-sm text-fg-muted outline-accent hover:text-fg focus-visible:outline-2 disabled:text-fg-faint disabled:hover:text-fg-faint';
const NO_PRESSES: readonly StorePress<SheetLine>[] = [];
const NONE_SETTLING: ReadonlyMap<string, 'applied' | 'other'> = new Map();
const S = SHEET_WORDS.store;

export function SessionSheet(props: SessionSheetProps) {
  const { model, memory, onMemory, host, focus = null, density = 'full', unavailable = null, live = null, tooLarge = NONE_TOO_LARGE, inView = true, elsewhere, aged = true, aside, round = null, lead = null } = props;
  const stored = isStoreSheet(props) ? props : null;
  const machine = stored?.machine;
  const presses = stored?.presses ?? NO_PRESSES;
  const shown = stored?.shown ?? null;
  const carried = isStoreSheet(props) ? undefined : props.carried;
  const under = carried?.presses ?? NO_PRESSES;
  const copy = stored?.copy;
  const settling = stored?.settling ?? NONE_SETTLING;
  const sheetHref = stored?.sheetHref;
  const recorded = stored?.recordings;
  const macName = machine?.name ?? null;
  const recordings = useMemo(() => (recorded === undefined || macName === null ? undefined : { held: recorded, mac: macName }), [recorded, macName]);
  const root = useRef<HTMLElement>(null);
  const store = stored?.host ?? null;
  const door = stored === null ? (host as SheetHost) : null;
  const mac = machine?.name ?? S.thisMac;
  const takes = copy === undefined ? ({ takes: true } as const) : sheetTakes(copy);
  const now = useMinute(copy !== undefined);
  const behind = copy === undefined || !aged ? null : behindLine(copy, mac, now);
  const pressed = door === null ? cardPresses(model, { presses, settling, mac, live }) : under.length > 0 ? carriedCards(model, under.filter((press) => memory.over?.has(press.key) !== true), carried!.mac, live) : null;
  const hiddenWords = door === null ? hiddenSettling(model, settling, mac) : null;
  const retracting = door === null ? retractsOut(model.session, presses) : null;
  // a retract of a hidden dismissal whose arrival is not known: the press Send again sends (KS6), else null
  const retractUnknown = (key: string): string | null => retracting?.get(key) ?? null;
  const onStore = store !== null;
  useEffect(() => {
    const fold = (current: SheetMemory) => (onStore ? reconcileStore(carryHold(current, model, shown, presses), model, presses, mac, undefined, elsewhere) : reconcileLink(current, model, under, carried?.mac ?? mac, elsewhere));
    if (fold(memory) !== memory) onMemory(fold);
  }, [memory, model, onMemory, onStore, presses, mac, shown, under, carried?.mac, elsewhere]);

  // A request to show a card is used once, when its question is in the model.
  const focusId = focus?.id ?? null;
  const focusRequest = focus?.request ?? null;
  const focusUsed = useRef<string | null>(null);
  const focusListed = focusId !== null && model.open.some((question) => question.id === focusId);
  useEffect(() => {
    const request = `${focusRequest}:${focusId}`;
    if (!focusListed || focusUsed.current === request) return;
    const card = root.current?.querySelector<HTMLElement>(`[data-sheet-question="${focusId}"]`);
    if (!card) return;
    focusUsed.current = request;
    card.scrollIntoView?.({ block: 'nearest' });
    card.focus({ preventScroll: true });
  }, [focusId, focusRequest, focusListed]);

  const held = memory.sending;
  // a call this window will not make or hear: its answer will not come. A door's is offered again as the same lines; a
  // store's is let go, its drafts kept (`settle`'s refused put), since a retry would sign a new press
  const lost = held?.state === 'sending' && !isKnown(held.attempt);
  // a Send held failed on a store's sheet was the link's (a store's own is let go at once): the same lines go as a press
  const retries = held !== null && (held.state === 'failed' || (door !== null && lost));
  // A line of it the host's presses or the copy show arrived is not lost, and is drawn as they show it
  const storeHeld = door === null && held?.state === 'sending' ? held.attempt : null;
  useEffect(() => {
    if (storeHeld === null || isKnown(storeHeld)) return;
    const arrived = new Set<string>();
    for (const press of presses) if (press.record === model.session) for (const line of press.lines ?? []) arrived.add(line.key);
    for (const question of model.open) if (question.queued !== undefined) arrived.add(question.queued.key);
    for (const entry of model.hidden) arrived.add(entry.key);
    for (const entry of model.sent) arrived.add(entry.key);
    onMemory((current) => letGoLost(current, storeHeld, arrived, S.lost));
  }, [storeHeld, onMemory, presses, model]);
  // The call of the Send the memory holds, made once, by the first mount to show the hold.
  const heldAttempt = held?.state === 'sending' ? held.attempt : null;
  const lastSend = useRef<string | null>(null); // the Send pressed here last, until its call is made
  const onSent = round?.onSent;
  useEffect(() => {
    if (heldAttempt === null) return;
    launchHeld(heldAttempt);
    if (lastSend.current !== heldAttempt) return;
    lastSend.current = null;
    onSent?.(); // not before: the next sheet takes this one's place, and with it who makes the call
  }, [heldAttempt, onSent]);
  // A question an act of this surface is out on, which its card waits for: on a store's host only while the Send holds
  // the slot, or (on a door's too, H8) its host answered with a press the presses do not show yet, since its press then
  // stands over the card, which offers its own acts
  const holding = new Set(held?.lines.map((line) => line.key) ?? []);
  const awaiting = new Set(memory.acts.filter((act) => act.state === 'sending' && (holding.has(act.key) || act.press !== undefined || (door !== null && act.stored !== true))).map((act) => act.id));
  const sendable = new Map([...memory.drafts].filter(([id]) => !awaiting.has(id)));
  // A question a press stands over (H7) is left out of Send as a too-large one is: its draft is kept, uncounted, unsent
  const skip = pressed === null ? tooLarge.questions : new Set([...tooLarge.questions, ...model.open.filter((question) => standsOver(pressed.get(question.id))).map((question) => question.id)]);
  const plan = sendOf(model.open, sendable, host.by, COUNTING, skip);

  // A Send takes the slot through the update (`startSend`), against the memory as it is when applied: a new one only
  // where none is held, one sent again only over the hold it was drawn for (`over`) while that hold failed or will get
  // no answer. Its call is prepared here and made once the memory holds it, so a press that lost the slot calls
  // nothing.
  // On a store's host, what was drawn when the press is made: the bounds it signs (S16). The press that carries the lines
  // is kept on their acts (`settle`'s `press`). A press that rejects left nothing at the hub (`StoreSheetHost.press`): a
  // refused put, its drafts kept, never a failed one offered again, whose retry would sign a new press over what is drawn
  // then
  // H8: one tried over the link before and not taken by the hub stays held, keys and all, since it may be in the record
  const put = (lines: SheetLine[], carried: { press: string | null }, tried: boolean): Promise<SheetSendResult> => {
    if (stored === null) return door!.send(model.session, lines);
    // a press that throws before it returns reads as one that rejects
    return new Promise<Pressed>((resolve) => resolve(tried ? stored.host.press(model.session, lines, stored.shown, true) : stored.host.press(model.session, lines, stored.shown))).then(
      (pressed) => {
        if (pressed.sent !== 'no') carried.press = pressed.press;
        const result = putOfPressed(lines, pressed);
        return tried && !result.ok ? { ...result, why: 'failed' } : result;
      },
      (error: unknown): SheetPutResult => ({ ok: false, why: tried ? 'failed' : 'refused', message: error instanceof Error ? error.message : String(error) }),
    );
  };
  // the Sends of one session's sheet on one machine: two machines' sheets of one session id are two (clause 11)
  const scope = machine === undefined ? model.session : `${machine.ref}/${model.session}`; // a door's: its session
  const run = (lines: readonly SheetLine[], over: string | null = null): string | null => {
    if (!takes.takes) return null;
    const attempt = newAttempt();
    const land = onMemory; // this session's memory, wherever the answer finds this mount
    const drafts = memory.drafts; // the drafts these lines were built from: what each act records as sent
    const targets = targetsOf(model, door === null ? presses : NO_PRESSES);
    const now = clock();
    const carried = { press: null as string | null };
    const tried = over !== null && door === null;
    prepare(attempt, scope, () => put([...lines], carried, tried), (result) => land((current) => settle(current, attempt, result, carried.press ?? result.press ?? null)));
    land((current) => (over !== null && current.sending?.state === 'sending' && isKnown(over) ? current : startSend(current, lines, now, attempt, { drafts, over, targets, tried })));
    return attempt;
  };
  const free = held === null;
  const send = () => {
    if (free && plan.ids.length > 0) lastSend.current = run(sendOf(model.open, sendable, host.by, () => host.newKey(), skip).lines);
  };
  const sendAgain = () => {
    if (retries && held !== null) lastSend.current = run(held.lines, held.attempt);
  };
  const keys = useSheetKeys(root, {
    round,
    onSend: () => {
      const can = unavailable === null && takes.takes && (retries || (free && plan.ids.length > 0)); // as the foot offers it
      if (can) (retries ? sendAgain : send)();
      return can;
    },
  });
  const dismiss = (question: SheetQuestion) => free && run([{ v: 1, key: host.newKey(), kind: 'dismiss', id: question.id, by: host.by }]);
  const retract = (target: string) => free && run([{ v: 1, key: host.newKey(), kind: 'retract', target, by: host.by }]);
  // Take back on a card: on a store's host, an answer in a press that still waits is taken back by cancelling the press
  // (every line of its Send, which the card said first); any other, by a retract of its own line
  const takeBack = (target: string) => {
    const waiting = store === null ? undefined : presses.find((press) => press.record === model.session && press.standing.state === 'waiting' && press.lines?.some((line) => line.key === target));
    if (waiting === undefined) retract(target);
    else if (takes.takes) {
      store!.cancel(waiting.key);
      // H8: a line tried over the link may still arrive there: a take back of its key, which the door keeps for it
      const tried = triedLines(memory, waiting);
      if (tried.length > 0 && free) run(tried.map((key) => ({ v: 1, key: host.newKey(), kind: 'retract', target: key, by: host.by })));
    }
  };
  const again = (press: string) => {
    if (door === null) return takes.takes && store?.again(press);
    const lines = under.find((entry) => entry.key === press)?.lines; // H8: over the link, the same lines under their keys
    if (free && lines != null) run(lines);
  };
  // The person's act on a card, applied to the draft as it stands when applied, so an image or a sibling's edit applied
  // first stays; none while a Send holds the memory.
  const draft = (question: SheetQuestion, update: (current: QuestionDraft | undefined) => QuestionDraft | null) =>
    free &&
    onMemory((current) => {
      if (current.sending !== null) return current;
      const was = current.drafts.get(question.id);
      const next = update(was);
      return next === was && was !== undefined ? current : editDraft(current, question, next); // a draft left untouched leaves the memory so
    });
  // A pasted image, saved: it joins the draft of the question it was pasted on, in this session's memory, as that is when it lands.
  const attachTo = (question: SheetQuestion) => {
    const land = onMemory;
    return (path: string, picture?: DraftPicture) => land((current) => attach(current, question, path, picture));
  };

  const markOf = (question: SheetQuestion) =>
    memory.acts.some((act) => act.id === question.id && act.state === 'stale') ? ('stale' as const) : memory.marked.has(question.id) ? ('updated' as const) : ('none' as const);
  const notes = memory.acts.filter((act) => act.note !== null);
  // KS12: on a store's sheet, a note whose question is gone from the sheet shows the answer that was sent
  const goneAct = (act: SentAct) => (door === null && act.kind !== 'retract' && act.id !== null && !model.open.some((question) => question.id === act.id) ? act : null);
  const compact = density === 'compact';
  const inline = density === 'inline';
  const sentHere = (key: string | undefined) => memory.acts.some((act) => act.key === key);
  const open = inline ? model.open.filter((question) => question.queued === undefined || sentHere(question.queued.key) || memory.drafts.has(question.id)) : model.open;
  const hiddenRows = inline ? model.hidden.filter((hidden) => sentHere(hidden.key)) : model.hidden;
  const pending = inline ? [] : model.pending;
  const withdrawn = inline ? [] : movedAway(model.closed); // C8: the questions a fallback withdrew, which the sheet keeps saying
  // C11: never in place, where the sheet is what waits
  const closedHere = compact || inline || host.history === undefined ? null : previousOf(model, stored?.previous?.ids);
  const previous = closedHere !== null && closedHere.size > 0;
  const older = closedHere !== null && stored?.previous?.older === true ? mac : null;
  const beside = stored?.beside ?? [];
  const nothing = beside.length === 0 && open.length === 0 && pending.length === 0 && hiddenRows.length === 0 && withdrawn.length === 0;

  // No question here takes an answer now: each has one under way
  const idle = pressed !== null && takes.takes && unavailable === null && !retries && memory.parked == null && model.open.every((question) => question.queued !== undefined || standsOver(pressed.get(question.id)));

  const foot = (() => {
    if (unavailable !== null) return <p className="m-0 flex-1 text-ui-sm text-fg-muted">{unavailable}</p>;
    if (!takes.takes) return <p className="m-0 flex-1 text-ui-sm text-fg-muted" data-sheet-takes-none={takes.why}>{S.takesNone[takes.why](mac)}</p>;
    const waits = memory.parked ?? null;
    if (retries && held !== null) {
      return (
        <>
          <p className="m-0 min-w-0 flex-1 text-ui-sm text-fg-muted">
            {held.unsure === true && held.note ? SHEET_WORDS.unsure(held.note) : SHEET_WORDS.notSent}
            {held.unsure !== true && held.note && <span className="block truncate">{held.note}</span>}
          </p>
          <CardButton tone="primary" onClick={sendAgain}>
            {SHEET_WORDS.sendAgain}
          </CardButton>
        </>
      );
    }
    return (
      <>
        {density === 'full' && waits === null && plan.left === 0 && <SheetKeysHint />}
        {waits !== null && (
          <p className="m-0 min-w-0 flex-1 text-ui-sm text-fg-muted" data-sheet-parked="">
            {waits.unsure === true && waits.note ? S.unsureWaits(waits.note) : SHEET_WORDS.notSent}
            <span className="block">{S.againWaits(mac)}</span>
          </p>
        )}
        {plan.left > 0 && <p className="m-0 flex-1 text-ui-sm text-fg-muted">{SHEET_WORDS.rest(plan.left)}</p>}
        <CardButton tone="primary" disabled={!free || plan.ids.length === 0} onClick={send}>
          {SHEET_WORDS.send(plan.ids.length)}
        </CardButton>
      </>
    );
  })();

  // The side tool can have several screens of questions. A refused Send must stay visible
  // without scrolling the person's draft away. Leave inline and page sheets in document order.
  const pinned = !compact && !inline && props.pinNotes;
  const noticeList = useRef<HTMLDivElement>(null);
  const latest = pinned ? notes.at(-1)?.key : undefined;
  useEffect(() => {
    if (latest !== undefined && noticeList.current) noticeList.current.scrollTop = 0;
  }, [latest]);
  const notices = notes.length > 0 && (
    <div className={`flex flex-col gap-1.5 ${compact ? 'pb-1.5' : inline ? '' : 'px-3 pt-3'}`}>
      {(pinned ? notes.toReversed() : notes).map((act) => (
        <div key={act.key} role="status" data-sheet-note={act.key} className="flex items-center gap-2 rounded-sm border border-border-strong bg-bg-raised py-1 pr-1 pl-2.5 text-fg">
          <span className="min-w-0 flex-1">
            {act.note}
            <SentAnswer act={act.apart === true ? act : goneAct(act)} />
            {door === null && act.successor !== undefined && sheetHref !== undefined && (
              <a href={sheetHref(act.successor)} data-sheet-successor={act.successor} className="block text-ui-sm text-accent underline-offset-2 outline-accent hover:underline focus-visible:outline-2">
                {S.movedOn}
              </a>
            )}
          </span>
          <NamedGlyph label={SHEET_WORDS.closeNote} onClick={() => onMemory((current) => (door === null ? closeStoreNote : closeNote)(current, act.key))} className="inline-flex size-5 shrink-0 items-center justify-center rounded-sm text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2">
            <CloseIcon />
          </NamedGlyph>
        </div>
      ))}
    </div>
  );

  // In a list of cards the Send stands on the last question's own last line, where that is the last thing here and is being
  // answered; else on a line of its own
  const end = open.at(-1);
  const footAt = inline && takes.takes && end !== undefined && end.queued === undefined && !pressed?.has(end.id) && !tooLarge.questions.has(end.id) && beside.length + hiddenRows.length === 0 ? end.id : null;

  const content = (
    <>
      {behind !== null && <CopyAge text={behind.text} exact={behind.exact} className={compact ? 'pb-1.5' : inline ? '' : 'px-3 pt-3'} />}
      {!pinned && notices}
      {lead}
      {nothing && lead !== null ? null : nothing ? (
        <p className={`m-0 text-center text-fg-muted ${compact ? 'py-2' : `flex min-h-42 items-center justify-center p-6 ${previous ? '' : 'flex-1'}`}`}>{SHEET_WORDS.empty}</p>
      ) : (
        <div className={`flex min-w-0 flex-col ${compact ? '' : inline ? 'gap-3' : 'gap-2 p-3'}`}>
          {open.map((question, i) => (
            <QuestionCard
              key={question.id}
              session={model.session}
              question={question}
              draft={memory.drafts.get(question.id)}
              mark={markOf(question)}
              busy={!free || awaiting.has(question.id)}
              host={host}
              density={density}
              aside={i === 0 ? aside : undefined}
              foot={footAt === question.id ? foot : undefined}
              live={live}
              tooLarge={tooLarge.questions.has(question.id)}
              inView={inView}
              recordings={recordings}
              queuedHere={question.queued !== undefined && memory.acts.some((act) => act.key === question.queued?.key)}
              onDraft={(update) => draft(question, update)}
              onDismiss={() => dismiss(question)}
              onRetract={takeBack}
              onAttach={attachTo(question)}
              onAgain={again}
              press={pressed?.get(question.id)}
              takes={takes.takes}
            />
          ))}
          {beside.map(({ id, line }) => (
            <div key={id} data-sheet-beside={id} className={`flex min-w-0 items-baseline gap-1.5 text-fg-muted ${compact ? 'py-1' : 'px-3 py-1'}`}>
              <span className="shrink-0 text-ui-sm text-fg-faint tabular-nums">{id}</span>
              <span className="min-w-0 flex-1">
                {line}
                <span className="block text-ui-sm text-fg-faint">{S.beside(mac)}</span>
              </span>
            </div>
          ))}
          {pending.map((outcome) => (
            <OutcomeCard key={outcome.key} outcome={outcome} tooLarge={tooLarge.outcomes.has(outcome.key)} />
          ))}
          {withdrawn.map(([id, entry]) => (
            <WithdrawnCard key={id} id={id} entry={entry} />
          ))}
          {hiddenRows.map((hidden) => (
            <div key={hidden.key} data-sheet-hidden={hidden.id} className={`flex min-w-0 items-baseline gap-1.5 text-fg-muted ${compact ? 'py-1' : 'px-3 py-1'}`}>
              <span className="shrink-0 text-ui-sm text-fg-faint tabular-nums">{hidden.id}</span>
              {memory.headers.has(hidden.id) && <span className="min-w-0 truncate">{memory.headers.get(hidden.id)}</span>}
              <span aria-hidden="true" className="transcript-question-arrow shrink-0">
                →
              </span>
              <span className="shrink-0">{SHEET_WORDS.dismissed}</span>
              <span className="min-w-0 flex-1 text-fg-faint">{retractUnknown(hidden.key) !== null ? S.notKnown : (hiddenWords?.get(hidden.id) ?? SHEET_WORDS.queuedWord)}</span>
              {takes.takes && retractUnknown(hidden.key) !== null && (
                <button type="button" onClick={() => again(retractUnknown(hidden.key)!)} className={QUIET}>
                  {SHEET_WORDS.sendAgain}
                </button>
              )}
              {takes.takes && !hiddenWords?.has(hidden.id) && !retracting?.has(hidden.key) && (
                <button type="button" disabled={!free || awaiting.has(hidden.id)} onClick={() => retract(hidden.key)} className={QUIET}>
                  {SHEET_WORDS.takeBack}
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      {!compact && !inline && host.elsewhereName && <p className="m-0 px-3 py-2 text-ui-sm text-fg-muted">{SHEET_WORDS.previous.allOlder(host.elsewhereName)}</p>}
      {!previous && older !== null && <p data-sheet-older="" className="m-0 px-3 py-2 text-ui-sm text-fg-muted">{SHEET_WORDS.previous.allOlder(older)}</p>}
      {previous && <PreviousQuestions previous={closedHere!} older={older} model={model} host={host} inView={inView} />}
    </>
  );

  if (compact) {
    return (
      <OwnPart as="section" ref={root} data-sheet-session={model.session} data-density="compact" className="flex min-w-0 flex-col text-ui-sm text-fg">
        {content}
        {(!nothing || !takes.takes) && <div className="flex items-center justify-end gap-2 border-t border-border pt-2">{foot}</div>}
      </OwnPart>
    );
  }
  if (inline) {
    return (
      <OwnPart as="section" ref={root} data-sheet-session={model.session} data-density="inline" className="flex min-w-0 flex-col gap-3 text-ui text-fg">
        {content}
        {footAt === null && (!nothing || !takes.takes) && <div className="flex items-center justify-end gap-2">{foot}</div>}
      </OwnPart>
    );
  }
  return (
    <OwnPart as="section" ref={root} data-sheet-session={model.session} data-density="full" {...keys} className="flex h-full min-h-0 flex-col bg-bg text-ui text-fg outline-none">
      {pinned && notices && (
        <div ref={noticeList} className="max-h-1/3 shrink-0 overflow-y-auto [overflow-wrap:anywhere]">{notices}</div>
      )}
      <div data-sheet-scroll="" className="flex min-h-0 flex-1 flex-col overflow-y-auto">{content}</div>
      {(!nothing || !takes.takes) && (
        <div data-sheet-foot={idle ? 'idle' : ''} className="@container/foot flex shrink-0 items-center justify-end gap-2 border-t border-border bg-bg p-3">
          {foot}
        </div>
      )}
    </OwnPart>
  );
}

// KS12: what a note's act sent, where its question is gone from the sheet, under the question's header where the act
// kept it (ux-wave), else its id, so the note says which question it was: "Auth method → OAuth", "q5 → Dismissed". An
// answer another page sent, whose draft this one never held, names its question alone.
function SentAnswer({ act }: { act: SentAct | null }) {
  if (act === null) return null;
  const { draft } = act;
  const what = act.kind === 'dismiss' ? SHEET_WORDS.dismissed : draft === null ? null : draft.picks.length > 0 ? draft.picks.join(', ') : draft.text;
  return (
    <span data-sheet-sent-answer="" className="block text-ui-sm text-fg-muted [overflow-wrap:anywhere]">
      <span className="text-fg">{act.header !== undefined && act.header !== '' ? act.header : act.id}</span>
      {what !== null && ` → ${what}`}
      {draft !== null && draft.picks.length > 0 && draft.text.trim() !== '' && <span className="block whitespace-pre-wrap">{draft.text}</span>}
    </span>
  );
}
