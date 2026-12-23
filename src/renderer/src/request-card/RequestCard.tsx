// X4, the request card (charter §13 X4, owned by C7; C7 execution document, Request card): one component for the five
// request kinds and the notices, identical in every placement. It resolves the originating request (the prop, else
// `attention.request` through the attention store's cache), answers through `session.answer` with payloads `toAnswer`
// validated, reports the delivery (`answering`; `delivered` standing as it was, its controls disabled, until its item
// leaves the session's list, UX wave U1's UC-1 and U1a's §C; `not_pending` for two seconds; `write_failed` back to
// pending with Retry; UX wave U1b M2: all of it held by the request in the attention store, `deliver`), and owns the
// keyboard: Enter and Esc (and a permission prompt's ⌘↩ and ⇧⌘↩, UX wave U1a §D) through C5's dispatcher, bound
// `within` the element that owns focus for the placement, each on a fresh press only.
// In an Overview card, that is the nearest ancestor with a `tabindex` (C5's article), since the article, not the card,
// holds focus there; in a transcript (UX wave U1b: a waiting row's form, or the end row's open card), the transcript's
// row, the same way; hover, a channel's inline card and a docked notice bind no key. UX wave U1b M4 (§F): the end row's
// open permission prompt (`keys="pane"`) binds its three chords as the pane's instead, claimed at the press by whose focus
// it is and answered once its guard is armed (`prompt-guard.ts`). Digits pick a question's option
// from the same owner. UX wave U1b: no request docks in the composer's place; `docked` draws a notice above the composer.
// U1a §D: a permission prompt opens on one line saying what is asked (`askedLine`), where the
// other kinds have their title; the hover placement keeps its heading, its "wants to" line and the folder line, and offers
// Allow once and Deny as the one rule for answers from outside a pane admits (U1a §H, `outsideAnswers`). U1a §I: a
// file change says "Create" or "Edit" as its diff against the file read on the session's machine says (`proposed`). E1 M4b: a
// blocking `maws` ask's item (originating in `maws.ask.opened`) renders compact (`variants/Ask.tsx`), its one action
// opening the Question sheet; the card never answers it. P5 O8 M7a: a placement
// that asks for it (`askInPlace`: the project channel's waiting cards) draws the sheet's body inline instead, which
// answers through `maws.ask.answer` as the sheet does; the sheet stays the session pane's.
//
// P5 O9 M6: each option is drawn from the session's controls port (`answerCapability`), disabled in place with its reason
// where the port can't carry it. A request its session's terminal asks too says so ("Also asked in the terminal: the first
// answer wins", the owner's Q3), and settles in place as the race ended ("Answered in the terminal: Allowed"), a late
// answer included; past a background request's window it reads "Answer this in the terminal" (`lane-a/race.ts`).
// UX wave U1a (M2, §E): a question's stepper has Dismiss (the decline Esc sends; on a terminal's asynchronous question,
// the bridge's dismissal, which no key sends) and a double-click that picks a single choice and goes on.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type MouseEvent, type PointerEvent, type RefObject } from 'react';
import { ATTENTION_HEADINGS, headingOf, type AttentionTone } from '@shared/attention/headings';
import type { AppSessionId } from '@shared/graph/ids';
import type { AttentionItem } from '@shared/graph/attention';
import type { RequestAnswer } from '@shared/engine/answers';
import type { SessionEvent } from '@shared/graph/events';
import type { EventId } from '@shared/graph/ids';
import { engineQuestionsOf, nativeQuestionsOf } from '@shared/engine/surface-rows';
import { AttentionSymbol } from '../ui/AttentionSymbol';
import { SurfaceRow } from '../engine-surface/SurfaceRow';
import { useNow } from '../app/use-now';
import { ipc } from '../ipc/client';
import { answerSession, useSessionControls } from '../session/controls/controls-for'; // P5 O9 M4
import type { Capability } from '../session/controls/types'; // P5 O9 M6
import { RACE, settledWords, terminalOnlyNow, useRace } from '../lane-a/race'; // P5 O9 M6
import { BUTTON_LIKE_INPUTS } from '../keymap/dispatcher';
import { useKeyChord } from '../keymap/useKeyChord';
import { composerEmpty, inView, promptFocused, watchPrompt, type PromptGuard } from './prompt-guard'; // UX wave U1b M4
import { itemAge } from '../sidebar/derive';
import { ANSWERED_ELSEWHERE, connectAnswers, useAttention, type Outcome } from '../stores/attention';
import { useComposerStore } from '../stores/composer';
import { useLayout } from '../stores/layout';
import { useSessions } from '../stores/sessions';
import { useTranscriptStore } from '../transcript';
import { toAnswer } from './answers';
import { ASK_CARD, CARD_WORDS } from './copy'; // E1 M4b; the word cut (M2 task 3)
import { QuietSpinner } from '../ui/spinner';
import { AskBody } from './variants/Ask'; // E1 M4b
import { CardButton, Controls, Muted, TONE_CLASS } from './controls';
import { HoverPreview } from './preview/HoverPreview';
import { proposedChange, proposedFilePath } from './preview/proposed';
import { useProposedFile } from './preview/use-proposed-file';
import { requesterName } from './requester';
import { askedLine, mcpParts, toolVerb } from './tools';
import { DialogBody } from './variants/Dialog';
import { dialogTitle, declaredDialog } from './variants/dialog-kinds';
import { ElicitationBody } from './variants/Elicitation';
import { NoticeBody } from './variants/Notice';
import { PermissionBody } from './variants/Permission';
import { PlanBody } from './variants/Plan';
import { QuestionBody } from './variants/Question';
import { gated, type CardKeys, type Placement } from './variants/types';
import { displayTitle } from '../sessions/title';
import { waits } from '@shared/attention/kinds'; // UC-1
import { outsideAnswers } from '@shared/attention/outside-answers'; // U1a §H
// P2-C start (2026-10-10)
import { bareOf, machineOf } from '@shared/machine/address';
import { workingFolder } from '@shared/sessions/working-folder'; // UX wave U8c-2
import { markIdOf } from '@shared/owner/marks';
import { openAnchor, ownerAnchorOf, type ItemAnchor } from '../attention/anchor';
import { markRead } from '../owner/report/answering';
import { useRemoteUnavailable } from '../lane-b/remote-unavailable'; // ticket 627
import { isRemoteLaneB } from '../lane-b/remote-session'; // RW1
import { useMachines } from '../stores/machines';
import { machineName } from '../stores/org-projects';
import { ESSENTIAL } from '../owner/report/copy';
import { Tip } from '../ui/tip'; // board ticket 815
import { OwnPart } from '../ui/own-look'; // mod client repair, U6
// P2-C end

export type { Placement } from './variants/types';

export interface RequestCardProps {
  item: AttentionItem; // any kind; the five request kinds render a card, the rest a notice
  request: SessionEvent | null; // the originating *.requested event; fetched through attention.request when null
  placement: Placement;
  paneIndex: 0 | 1 | null; // informational
  onAnswered?: (outcome: Outcome) => void;
  askInPlace?: boolean; // P5 O8 M7a: a MAWS ask answers here, through the Question sheet's body, rather than opening the sheet
  // UX wave U1b (Interfaces §C, §E): where in a transcript an inline card stands: a waiting row's form, or the transcript's
  // end (whose frame is the card's box). There its keys act while the keyboard is on its transcript row, a question
  // form's header is the two lines of the owner's "Form header", and the keyboard goes back to the session's composer when
  // the element holding it leaves with the request. Absent (the project channel's cards), the inline card is as before.
  region?: 'row' | 'end';
  // UX wave U1b M4 (Interfaces §F): the end row's open card. A permission prompt's ⌘↩, ⇧⌘↩ and Esc then answer from its
  // row, from its session's composer in its pane, and from nothing with that pane active, once its guard is armed (decision
  // 18); any other kind keeps its row's keys. `row` (a child transcript's end, the architect's ruling of 2026-11-15 UTC):
  // the same chords under the same guard, from its own row only.
  keys?: 'pane' | 'row';
}

// The kind line (C5's table, so the Needs-you row, the hover and the card read alike), and the card's group name.
export const HEADINGS = ATTENTION_HEADINGS;
const TONE: Record<AttentionTone, string> = TONE_CLASS;
const KEY_NAMES = ['accept', 'decline', 'allowOnce', 'allowLasting'] as const;
const NO_KEYS: Record<(typeof KEY_NAMES)[number], boolean> = { accept: false, decline: false, allowOnce: false, allowLasting: false };
const CARRIED: Capability = { available: true }; // no port: today's delivery path refuses it in the holder's words
// U1a §H: the two answers the hover card may give, the once-only allow and the plain deny
const ALLOW_ONCE = toAnswer({ kind: 'permission', decision: 'allow', scope: 'once' });
const DENY = toAnswer({ kind: 'permission', decision: 'deny', message: '' });

// `sent`: the answer was delivered, and the card stands as it was, its controls disabled, until the session's list no
// longer holds its item, which every route's holder says at once (UC-1, U1a's §C); the card never hides on its own word.
// RW1: `unconfirmed`, main could not tell whether the answer was applied: the card stands disabled, saying so, with no Retry.
type Phase = 'pending' | 'answering' | 'sent' | 'not_pending' | 'closed' | 'unconfirmed';

// UX wave U1b (Interfaces §G "The delivery"): the store's answer path is the session's controls port (lane B:
// `session.answer`) and lane A's race, given here because the store imports no IPC client.
connectAnswers({
  send: (item, answer, presented) => answerSession(item, answer, undefined, presented),
  terminalOnly: terminalOnlyNow,
  reload: (item) => void useAttention.getState().loadRequest(ipc, item),
  unconfirmedWords: ({ appSessionId }) => (isRemoteLaneB(appSessionId) ? CARD_WORDS.unconfirmedOn(machineName(useMachines.getState().machines, machineOf(appSessionId), ipc.localMachine)) : null),
});

// RW1 delayed approval: the exact event the card shows for its item's request, which its answer names (null: none shown,
// or one of another request). Read from what is drawn, never from the request as read again at the send.
const presentedOf = (item: AttentionItem, request: SessionEvent | null): EventId | null =>
  request !== null && 'requestId' in request && request.requestId === item.request.requestId ? request.id : null;

// A delivered answer's follow-up (`submit`'s third argument: a dialog's Edit prompt opens the prompt's edit), by item,
// while its write is out or failed, so a Retry from a card mounted again still runs it.
const followUps = new Map<AttentionItem['id'], () => void>();

// The one delivery path, held by the request (UX wave U1b M2, decision 17): the attention store's `deliver` sends the
// answer, keeps its phase under the item's id (a failure with the answer a Retry sends again; answered elsewhere for two
// seconds) and writes a question's receipt; every mounted card of the item reads that one entry. RW1: an answer goes with
// the event drawn when it was given (`request`), and a Retry with the one its failure kept, never the one drawn since.
function useDelivery(item: AttentionItem, request: SessionEvent | null, onAnswered: RequestCardProps['onAnswered']) {
  const entry = useAttention((s) => s.deliveries.get(item.id));

  const send = useCallback(
    (answer: RequestAnswer, presented: EventId | null | undefined, delivered?: () => void) => {
      if (item.request.requestId === null) return;
      const held = useAttention.getState().deliveries.get(item.id);
      if (held !== undefined && held.phase !== 'failed') return; // one answer per request: in flight, sent, answered elsewhere, or unconfirmed
      if (delivered) followUps.set(item.id, delivered);
      else followUps.delete(item.id);
      void useAttention.getState().deliver(item, answer, presented).then((outcome: Outcome) => {
        onAnswered?.(outcome);
        if (outcome === 'write_failed' || outcome === 'unconfirmed') return; // RW1: an unconfirmed one may yet get its Retry
        const then = followUps.get(item.id);
        followUps.delete(item.id);
        if (outcome === 'delivered') then?.();
      });
    },
    [item, onAnswered],
  );
  const presented = presentedOf(item, request);
  const submit = useCallback(
    (answer: RequestAnswer, _what: string, delivered?: () => void) => send(answer, presented, delivered), // the card draws no "Answered · <what>" (§C)
    [send, presented],
  );

  const phase: Phase = entry === undefined || entry.phase === 'failed' ? 'pending' : entry.phase;
  const failed = entry?.phase === 'failed' ? { retry: entry.answer === null ? null : () => send(entry.answer!, entry.presented, followUps.get(item.id)), detail: entry.detail } : null;
  return { phase, failed, submit, entry };
}

// UX wave U1b M4 (§F): the guard of an open prompt whose chords are the pane's, watching the card and its row of decision
// buttons while it is live. A new watch starts each time the card becomes answerable, so the grace counts from then too:
// `live` turning true, or the delivery's entry changing while it stays live (a failed write coming back answerable).
function usePromptGuard(watching: boolean, rootRef: RefObject<HTMLDivElement | null>, entry: unknown): RefObject<PromptGuard | null> {
  const guard = useRef<PromptGuard | null>(null);
  useLayoutEffect(() => {
    const card = rootRef.current;
    const buttons = card?.querySelector<HTMLElement>('[data-decision-buttons]') ?? null;
    if (!watching || card === null || buttons === null) return;
    const watch = watchPrompt(card, buttons);
    guard.current = watch;
    return () => {
      watch.dispose();
      if (guard.current === watch) guard.current = null;
    };
  }, [watching, rootRef, entry]);
  return guard;
}

// Text entry, as C5's dispatcher defines it (`keymap/dispatcher.ts`, whose `BUTTON_LIKE_INPUTS` this reads): an input
// that takes a keypress as text, a textarea, a select, or inside a contenteditable.
export { BUTTON_LIKE_INPUTS };
const isTextEntry = (target: EventTarget | null) =>
  target instanceof HTMLTextAreaElement ||
  target instanceof HTMLSelectElement ||
  (target instanceof HTMLInputElement && !BUTTON_LIKE_INPUTS.has(target.type)) ||
  (target instanceof Element && target.closest('[contenteditable]:not([contenteditable="false"])') !== null);

// A click counts only as the release of a pointer press on the same button (`detail` > 0): a keyboard- or
// script-synthesised click answers nothing (§5.1: the hover card approves by explicit click). The two buttons say so in
// their tips (board ticket 815: a tip, not the system tooltip).
const HOVER_TIP = { deny: 'Click to deny', allowOnce: 'Click to allow once' } as const;
function usePointerOnly() {
  const pressed = useRef<EventTarget | null>(null);
  return {
    onPointerDown: (event: PointerEvent<HTMLButtonElement>) => void (pressed.current = event.currentTarget),
    byPointer: (event: MouseEvent<HTMLButtonElement>) => {
      const genuine = event.detail > 0 && pressed.current === event.currentTarget;
      pressed.current = null;
      return genuine;
    },
  };
}

function titleOf(request: SessionEvent | null, requester: string): { title: string | null; subtitle: string | null } {
  switch (request?.kind) {
    case 'permission.requested': {
      const mcp = mcpParts(request);
      return { title: mcp ? mcp.tool : (request.displayName ?? request.toolName), subtitle: `${requester} wants to ${toolVerb(request)}${mcp?.source ? ` · ${mcp.source}` : ''}` };
    }
    case 'question.requested':
      return { title: request.questions.length === 1 ? 'Question' : `${request.questions.length} questions`, subtitle: `${requester} asks` };
    case 'plan.requested':
      return { title: 'Plan', subtitle: `${requester} proposes a plan` };
    case 'dialog.requested':
      return { title: dialogTitle(request.dialogKind, request.payload), subtitle: null };
    case 'elicitation.requested':
      return { title: request.mcpServerName, subtitle: `${request.mcpServerName} asks for input` };
    case 'maws.ask.opened': // E1 M4b
      return { title: request.title ?? ASK_CARD.untitled, subtitle: null };
    default:
      return { title: null, subtitle: null };
  }
}

// Whether the request is one the card answers in place.
const answerable = (request: SessionEvent | null): boolean =>
  request !== null &&
  (request.kind === 'permission.requested' ||
    request.kind === 'question.requested' ||
    request.kind === 'plan.requested' ||
    request.kind === 'elicitation.requested' ||
    (request.kind === 'dialog.requested' && declaredDialog(request.dialogKind, request.payload).ok));

// Keyed by the item: every piece of per-request state (the delivery phase, its sent state, a failure, the bound
// keys, a variant's picked scope or selections) belongs to one request, and a placement that renders the card unkeyed
// (C5's Overview card and hover card pass the session's next request into the same slot) must never carry it over.
// UC-1: an item that no longer waits (its answer delivered: only a machine on an older build still lists one) is drawn
// by no placement and binds no key.
export function RequestCard(props: RequestCardProps) {
  if (!waits(props.item)) return null;
  return <RequestCardFor key={props.item.id} {...props} />;
}

function RequestCardFor(props: RequestCardProps) {
  const { item, request: given, placement } = props;
  const fetched = useAttention((s) => s.requests.get(item.id));
  const unreadable = useAttention((s) => s.unreadable.get(item.id) ?? null);
  useEffect(() => {
    if (given === null) void useAttention.getState().loadRequest(ipc, item);
  }, [given, item]);
  const request = given ?? fetched ?? null;
  const loading = given === null && fetched === undefined && item.request.requestId !== null;

  const native = (event: SessionEvent | null, concealed = false) => (
    <NativeRequestCard {...props} request={event} loading={loading} unreadable={unreadable} concealed={concealed} />
  );
  if (request?.kind !== 'question.requested' || placement === 'hover') return native(request);

  return (
    <SurfaceRow
      appSessionId={item.appSessionId}
      component="AskUserQuestion"
      instanceId={request.toolUseId}
      props={{ tool: 'AskUserQuestion', tool_use_id: request.toolUseId, questions: engineQuestionsOf(request.questions) }}
      enabled={waits(item)}
    >
      {(rewritten, { concealed }) => native({ ...request, questions: nativeQuestionsOf(rewritten.questions)! }, concealed)}
    </SurfaceRow>
  );
}

function NativeRequestCard({ item, request, placement, onAnswered, loading, unreadable, concealed, askInPlace = false, region, keys: keyScope }: RequestCardProps & {
  loading: boolean;
  unreadable: string | null;
  concealed: boolean;
}) {
  const record = useSessions((s) => s.records.get(item.appSessionId));
  const project = useSessions((s) => (record?.projectId ? (s.projects.get(record.projectId)?.name ?? null) : null));
  const rows = useTranscriptStore((s) => s.entries[item.appSessionId]?.rows);
  const now = useNow();
  const { phase, failed, submit, entry } = useDelivery(item, request, onAnswered);
  const pointer = usePointerOnly();
  // P5 O9 M6: what the session's port carries, and how the race with its terminal stands
  const controls = useSessionControls(item.appSessionId);
  const capability = useCallback((answer: RequestAnswer): Capability => controls?.answerCapability(item, answer) ?? CARRIED, [controls, item]);
  const race = useRace(item);
  // U1a §I: a file change's diff, against its file as read on the session's machine; the first line and the preview both
  // follow it. The read's answer lands nowhere once the card has answered, so what was approved stays drawn as it was.
  const fileRequest = request?.kind === 'permission.requested' && placement !== 'hover' ? request : null;
  const file = useProposedFile(item.appSessionId, item.id, fileRequest && proposedFilePath(fileRequest.toolName, fileRequest.input), phase !== 'pending');
  const proposed = useMemo(() => (fileRequest ? proposedChange(fileRequest.toolName, fileRequest.input, file) : null), [fileRequest, file]);

  // The variant's key actions, and whether it has each (a key it lacks stays unbound).
  const keys = useRef<CardKeys>({ accept: null, decline: null });
  const [bound, setBound] = useState(NO_KEYS);
  const bindKeys = useCallback((next: CardKeys) => {
    keys.current = next;
    const has = { accept: next.accept != null, decline: next.decline != null, allowOnce: next.allowOnce != null, allowLasting: next.allowLasting != null };
    setBound((b) => (KEY_NAMES.every((name) => b[name] === has[name]) ? b : has));
  }, []);
  const accept = useCallback(() => keys.current.accept?.(), []);
  const decline = useCallback(() => keys.current.decline?.(), []);
  const allowOnce = useCallback(() => keys.current.allowOnce?.(), []);
  const allowLasting = useCallback(() => keys.current.allowLasting?.(), []);
  const live = phase === 'pending' && !concealed && race.settled === null; // M6: a settled race answers nothing

  // Card placement: the focus owner is C5's article (the nearest `tabindex` ancestor), the card root without one.
  const rootRef = useRef<HTMLDivElement>(null);
  const ownerRef = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const root = rootRef.current;
    ownerRef.current = root ? (root.parentElement?.closest<HTMLElement>('[tabindex]') ?? root) : null;
  });
  // U1b M4 (§F): the end row's open prompt binds its chords by whose focus the press is, under its guard; every other
  // card, by the element that owns them
  const paneKeys = keyScope !== undefined && request?.kind === 'permission.requested';
  const owns = !paneKeys && (placement === 'card' || (placement === 'inline' && region !== undefined)); // U1b: a transcript's row owns an inline card's keys
  const cardKeys = (owns || paneKeys) && live;
  const prompt = usePromptGuard(paneKeys && live, rootRef, entry);
  const appSessionId = item.appSessionId;
  // claimed when the press is this prompt's (its row, its composer, or nothing with its pane active) and the card is in
  // view, and ⌘↩ only beside an empty composer; a claimed press answers only once the guard is armed, else nothing
  const claimsPress = useCallback(
    (yieldsToDraft: boolean) => {
      const row = ownerRef.current;
      const card = rootRef.current;
      return row !== null && card !== null && promptFocused(row, appSessionId, keyScope) && inView(card) && (!yieldsToDraft || composerEmpty(appSessionId));
    },
    [appSessionId, keyScope],
  );
  const claimsAny = useCallback(() => claimsPress(false), [claimsPress]);
  const claimsBesideEmpty = useCallback(() => claimsPress(true), [claimsPress]);
  const armedDecline = useCallback(() => void (prompt.current?.mayDeny(performance.now()) === true && keys.current.decline?.()), [prompt]);
  const armedAllowOnce = useCallback(() => void (prompt.current?.mayAllow(performance.now()) === true && keys.current.allowOnce?.()), [prompt]);
  const armedAllowLasting = useCallback(() => void (prompt.current?.mayAllow(performance.now()) === true && keys.current.allowLasting?.()), [prompt]);
  useKeyChord('request.accept', accept, { within: ownerRef, enabled: owns && live && bound.accept, fresh: true });
  useKeyChord('request.decline', paneKeys ? armedDecline : decline, { within: ownerRef, enabled: cardKeys && bound.decline, fresh: true, claims: paneKeys ? claimsAny : undefined });
  useKeyChord('request.allowOnce', paneKeys ? armedAllowOnce : allowOnce, { within: ownerRef, enabled: cardKeys && bound.allowOnce, fresh: true, claims: paneKeys ? claimsBesideEmpty : undefined });
  useKeyChord('request.allowLasting', paneKeys ? armedAllowLasting : allowLasting, { within: ownerRef, enabled: cardKeys && bound.allowLasting, fresh: true, claims: paneKeys ? claimsAny : undefined });

  // Digits, from the element that owns the keys (the article, or the transcript's row).
  useEffect(() => {
    if (!live || !owns) return;
    const owner = ownerRef.current;
    if (!owner) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!/^[1-9]$/.test(event.key) || event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented || isTextEntry(event.target)) return;
      const digit = keys.current.digit;
      if (!digit) return;
      event.preventDefault();
      digit(Number(event.key));
    };
    owner.addEventListener('keydown', onKeyDown);
    return () => owner.removeEventListener('keydown', onKeyDown);
  }, [live, owns]);

  // U1b (Interfaces §E): when the element that holds the keyboard leaves with its request (a form answered, the last card
  // at the end), the keyboard goes to the session's composer, as the docked frame gave it back; when the card did not hold
  // it, nothing moves.
  useLayoutEffect(() => {
    if (region === undefined) return;
    const root = rootRef.current;
    const owner = ownerRef.current; // the card's transcript row, for the card's life
    return () => {
      const held = document.activeElement;
      if (!(held instanceof HTMLElement) || root === null || !(root.contains(held) || held === owner)) return;
      queueMicrotask(() => {
        if (held.isConnected && document.activeElement === held) return; // its row stays: the keyboard stays there
        const now = document.activeElement;
        if (now === null || now === document.body) useComposerStore.getState().focusTargets.get(appSessionId)?.focusEditor();
      });
    };
  }, [region, appSessionId]);

  if (phase === 'closed' && race.settled === null) return null; // M6: a settlement stays said while its placement shows it

  const heading = headingOf(item);
  const sent = phase === 'sent';
  const busy = phase === 'answering' || sent || phase === 'unconfirmed'; // sent: disabled until the list lets the item go
  const requester = requesterName(rows ?? [], request?.agentId ?? item.request.agentId);
  const { title, subtitle } = titleOf(request, requester);
  const hover = placement === 'hover';
  const from = request?.agentId && requester !== 'Main session' ? requester : null;
  // U1a §H: what the one rule for answers from outside a pane admits on the hover card, each button by the session's port
  // on its own answer (P5 O9 M6: a session held elsewhere has a port only while its bridge drives it)
  const outside = hover && waits(item) && controls !== null ? outsideAnswers(request, 'hover') : null;
  const hoverAllow = outside?.allowOnce === true && capability(ALLOW_ONCE).available;
  const hoverDeny = outside?.deny === true && capability(DENY).available;
  // P2-C start (2026-10-10; M6): a question an agent left or a must-read opens at its mark in the report, and a must-read
  // offers Mark read; neither is answered here (the card in the session answers a question)
  const anchor = ownerAnchorOf(item);
  // a visit for what waits: the chat is uncovered where it stands
  const visit = (id: AppSessionId) => useLayout.getState().goToChat(id);
  const openSession = () => (anchor !== null ? openAnchor(item.appSessionId, anchor, visit) : visit(item.appSessionId));
  // P2-C end
  const variant = { item, placement, busy: busy || concealed, submit, bindKeys, capability };
  const settled = sent ? null : race.settled; // M6: a settlement after our own delivered answer is ours: nothing to say
  // U1b: a question's form in a transcript draws its own header, in the variant (`variants/Question.tsx`, `FormHeader`)
  const rowHeader = region !== undefined && request?.kind === 'question.requested' && !loading && settled === null && phase !== 'not_pending';
  // U1a §D: a permission prompt's first line, outside the hover placement, in place of the kind line and the title. The
  // word cut (C83): every kind with a title of its own opens on one line the same way, the kind's mark and its title
  // ("◇ Plan", "? 2 questions", "◐ <server>"), with no kind word above it and no "<requester> asks" line under it; the
  // kind word stays the card's group name. The hover placement keeps its kind line, title and subtitle; a notice, with no
  // title, keeps its kind line.
  const firstLine = hover || rowHeader ? null : request?.kind === 'permission.requested' ? askedLine(request, proposed) : title;
  // U1a §G: a dismissal this app made of an asynchronous question says nothing: its card leaves at once
  const settledText = settled === null ? null : settledWords(settled, { asyncQuestion: item.kind === 'async_input' });
  if (settled !== null && settledText === null) return null;

  let body: ReactNode;
  if (loading) {
    body = <QuietSpinner label={CARD_WORDS.loadingName} />; // the word cut (C86)
  } else if (settled !== null) {
    body = (
      <p role="status" className="m-0 text-fg-muted">
        {settledText}
      </p>
    );
  } else if (phase === 'not_pending') {
    body = (
      <p role="status" className="m-0 text-fg-muted">
        {ANSWERED_ELSEWHERE}
      </p>
    );
  } else if (request?.kind === 'maws.ask.opened') {
    body = <AskBody appSessionId={item.appSessionId} request={request} inPlace={hover || askInPlace} />;
  } else if (hover) {
    body = request ? <HoverPreview request={request} /> : <NoticeBody item={item} />;
  } else {
    switch (request?.kind) {
      case 'permission.requested':
        body = <PermissionBody {...variant} request={request} proposed={proposed ?? undefined} guarded={paneKeys} />;
        break;
      case 'question.requested': {
        // U1a §E: Dismiss sends the decline the form's Esc sends (an asynchronous question's: the bridge's dismissal),
        // gated as that decline is; a double-click on a single-choice option picks it and goes on
        const declining = toAnswer({ kind: 'permission', decision: 'deny', message: '' });
        // U1b: in a transcript, the form's header is the variant's two lines (the owner's "Form header", ruling A5)
        const header = rowHeader ? { from, note: race.asked && settled === null ? (race.terminalOnly ? RACE.terminal : RACE.asked) : null } : undefined;
        body = <QuestionBody {...variant} request={request} dismiss={{ ...gated(capability(declining)), run: () => submit(declining, 'Dismissed') }} doubleClick header={header} />;
        break;
      }
      case 'plan.requested':
        body = <PlanBody {...variant} request={request} />;
        break;
      case 'dialog.requested':
        body = <DialogBody {...variant} request={request} />;
        break;
      case 'elicitation.requested':
        body = <ElicitationBody {...variant} request={request} />;
        break;
      default:
        body = <NoticeBody item={item} seenHere={placement === 'docked'} />;
    }
  }

  // Hover, the card sits in C5's dialog named for the session; the card itself is named for its request and tool. U1b
  // (§E): wherever else it is drawn, a request's card is a group named by its kind's heading, as the docked frame named it.
  const named = hover ? { role: 'group', 'aria-label': title === null ? heading.text : `${heading.text}: ${title}` } : { role: 'group', 'aria-label': heading.text };
  // W4: a question in the transcript is Claude Desktop's 480 px card, and the Overview card is its own width. U1b: at
  // the transcript's end the end's frame is its box.
  const questionCard = placement === 'inline' && region !== 'end' && request?.kind === 'question.requested' ? 'max-w-[480px] rounded-lg border border-border bg-bg-raised p-3' : '';
  return (
    <OwnPart ref={rootRef} data-request-card={item.id} aria-busy={busy} {...named} className={`flex flex-col gap-3 text-fg ${placement === 'docked' || placement === 'inline' ? 'text-ui' : 'text-ui-sm'} ${questionCard}`}>
      {firstLine !== null && (
        <div className="flex flex-col gap-1">
          <h3 className="m-0 flex items-baseline gap-1.5 text-ui font-semibold">
            <span aria-hidden className={TONE[heading.tone]}>
              <AttentionSymbol char={heading.char} />
            </span>
            <span>{firstLine}</span>
            {from !== null && <span className="font-normal text-fg-muted"> · from {from}</span>}
          </h3>
          {race.asked && settled === null && <Muted>{race.terminalOnly ? RACE.terminal : RACE.asked}</Muted>}
        </div>
      )}
      {firstLine === null && !rowHeader && (
        <div className={`flex items-center gap-1.5 ${TONE[heading.tone]}`}>
          <AttentionSymbol char={heading.char} />
          <span>{heading.text}</span>
          {from !== null && <span className="text-fg-muted">from {from}</span>}
        </div>
      )}
      {title !== null && hover && (
        <div className="flex flex-col gap-1">
          <h3 className="m-0 text-ui font-semibold">{title}</h3>
          {subtitle && <Muted>{subtitle}</Muted>}
          {race.asked && settled === null && <Muted>{race.terminalOnly ? RACE.terminal : RACE.asked}</Muted>}
          <Muted>{[project, record ? displayTitle(record) : null, itemAge(item, now)].filter(Boolean).join(' · ')}</Muted>
        </div>
      )}
      {failed && (
        <div role="alert" className="flex items-center gap-2 rounded-sm border border-danger px-2.5 py-1.5 text-danger">
          {/* board ticket 815: why is the words' tip, which the keyboard reaches */}
          <span className="flex-1">
            <Tip content={failed.detail} description={failed.detail}>
              <span className="rounded-sm outline-accent focus-visible:outline-2" tabIndex={failed.detail ? 0 : undefined}>
                {failed.retry === null ? CARD_WORDS.changed : "Couldn't deliver the answer"}
              </span>
            </Tip>
          </span>
          {failed.retry !== null && <CardButton onClick={failed.retry}>Retry</CardButton>}
        </div>
      )}
      {entry?.phase === 'unconfirmed' && (
        <div role="alert" className="flex flex-col gap-0.5 rounded-sm border border-warning px-2.5 py-1.5 text-warning">
          <Tip content={entry.detail} description={entry.detail}>
            <span className="rounded-sm outline-accent focus-visible:outline-2" tabIndex={0}>
              {CARD_WORDS.unconfirmed}
            </span>
          </Tip>
          <span className="text-fg-muted">{CARD_WORDS.unconfirmedReview}</span>
        </div>
      )}
      {body}
      {request === null && unreadable !== null && (
        <div role="alert" className="flex items-center gap-2 text-danger">
          <span className="flex-1">
            <Tip content={unreadable} description={unreadable}>
              <span className="rounded-sm outline-accent focus-visible:outline-2" tabIndex={0}>
                The request could not be read
              </span>
            </Tip>
          </span>
          <CardButton onClick={() => void useAttention.getState().retryRequest(ipc, item)}>Retry</CardButton>
        </div>
      )}
      {request?.kind === 'permission.requested' && hover && record && ( // UX wave U8c-2: where the call will run, the agent's folder
        <p className="m-0 truncate font-mono text-ui-sm text-fg-muted" title={workingFolder(record).cwd}>
          {workingFolder(record).cwd}
        </p>
      )}
      {hoverAllow && <Muted>Approve applies to this request only.</Muted>}
      {(hover || (placement === 'card' && !answerable(request))) && request?.kind !== 'maws.ask.opened' && (
        <Controls>
          <CardButton onClick={openSession} className="mr-auto">
            Open session
          </CardButton>
          {/* P2-C start (2026-10-10) */}
          {item.kind === 'essential_unread' && anchor !== null && (
            <MarkRead appSessionId={item.appSessionId} anchor={anchor} />
          )}
          {/* P2-C end */}
          {hoverDeny && (
            <Tip content={HOVER_TIP.deny} description={HOVER_TIP.deny}>
              <CardButton disabled={busy} onPointerDown={pointer.onPointerDown} onClick={(event) => pointer.byPointer(event) && submit(DENY, 'Denied')}>
                Deny
              </CardButton>
            </Tip>
          )}
          {hoverAllow && (
            <Tip content={HOVER_TIP.allowOnce} description={HOVER_TIP.allowOnce}>
              <CardButton
                tone="primary"
                disabled={busy}
                onPointerDown={pointer.onPointerDown}
                onClick={(event) => pointer.byPointer(event) && submit(ALLOW_ONCE, 'Allowed once')}
              >
                Allow once
              </CardButton>
            </Tip>
          )}
        </Controls>
      )}
    </OwnPart>
  );
}

// P2-C start (2026-10-10; M6's fix wave): a must-read's Mark read; one that failed is said on the card beside it, the
// button staying to try again. Ticket 627: for a session on another machine over RL2 it is drawn greyed, the window's
// helper's sentence its tip (board ticket 815: it keeps the keyboard).
function MarkRead({ appSessionId, anchor }: { appSessionId: AttentionItem['appSessionId']; anchor: ItemAnchor }) {
  const [failed, setFailed] = useState<string | null>(null);
  const unavailable = useRemoteUnavailable(appSessionId, 'ownerChannel.markRead');
  const read = async () => {
    setFailed(null);
    setFailed(await markRead(appSessionId, [markIdOf(bareOf(appSessionId), 'essential', anchor)])); // P5 O6 M2: main's mark id, on the bare session id
  };
  return (
    <>
      {failed !== null && (
        <span role="alert" className="text-danger">
          {ESSENTIAL.notMarked(failed)}
        </span>
      )}
      <CardButton unavailable={unavailable} onClick={() => void read()}>
        {ESSENTIAL.markRead}
      </CardButton>
    </>
  );
}
// P2-C end
