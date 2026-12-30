// The sidebar's hover cards (§5.1 as amended 2026-10-01, W5 and W11; residue *Hover card*). `SidebarHoverCard` is the
// shell every row's card shares: a Radix HoverCard opening after 300 ms of hover or on keyboard focus (never on a focus
// the pointer caused: a click focuses its row, and a card for it would cover the main area unasked), closing 150 ms
// after the pointer leaves, to the right of the sidebar, 342px wide; its content mounts only while open. A session
// row's card (`SessionHoverCard`) says what the one-line row leaves out: the status and age, the context used, the
// branch and worktree, who holds a foreign-live session or what a working one does, and the last assistant line; then
// the pending request, if any, through the `requestCard` slot in its `hover` placement, with the originating request
// fetched once per item through `attention.request` and cached in the attention store. P5 O6 M5: the card always names
// the session's machine, and for an offline machine says so and when it was last seen (the roster's `since`); P5 O7 M2:
// for a machine that removed this device, that. Opening it answers nothing:
// approval is an explicit click inside the card, and the slot offers it only for read-only tools. The project row's
// card is `ProjectHoverCard.tsx`. P5 O8 M2: a listed row's card (`ListedHoverCard`) says what its listing does: the title,
// the machine, the state, and (RW10 G1) the request it waits on; RW10 G3, with what its machine told of it, the rest of a
// session row's card, and the reply. P5 O8 M5 (Q2): a session you don't own alone, listed or a
// record at a listed address, has its card list every owner. P5 O8 M6b: a session whose row has a reach mark says its
// access, and how many it is shared with (or, another's private session, that it is shared with you).
// The word cut (W69, W70, W71, W73, W75, W77): the second line is the age alone (the context share from 80 % up), the
// state word the glyph's name and tooltip; the machine is named without how it is reached; owners by name, without
// emails; the place line is the branch, the worktree's folder its tooltip; a held session reads who runs it, without a
// pid. A listed session keeps "Stopped" on its line (N155): its glyph is Done's.
// The Task Board's B3 M3 (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md, "What the frames do not show"; Q12):
// a session whose shown item is a task shows the mark, "Task for you" and the task's title in the request's place, and a
// button that opens this machine's board at the task; another machine's has one where its tasks are here (H8).
// The hover's 300 ms are armed by the pointer's first movement on the row, as a tip's are (board 939, ui/tip.tsx): a row
// that comes under a pointer at rest (one listed above it moves the tree down) gets the boundary events at
// the pointer's unchanged position and no pointermove, and a card opened then stood over the main area unasked, taking
// the next click there (the hosted Macs' requests.spec Show all, 2026-12).
import { QueryClientProvider } from '@tanstack/react-query';
import { HoverCard as Radix } from 'radix-ui';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type FocusEvent, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { AttentionSymbol } from '../ui/AttentionSymbol';
import { pointerMoved } from '../ui/pointer-movement'; // board 939's movement rule
import { QuickReply, useQuickReply, type QuickReplyState } from './QuickReply';
import type { AttentionItem } from '@shared/graph/attention';
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import { plainLine } from '@shared/owner/plain-line';
import { greyWords, useMachineMark, type MachineMark, lastSeen } from '../app/machine-mark';
import { useSlot } from '../app/slots';
import { useNow } from '../app/use-now';
import { queryClient } from '../ipc/query';
import { BRIDGED_LINE, heldLine, heldLineOf, waitingItem } from '../attention/derive';
import { GlyphMark } from '../attention/GlyphMark';
import { glyphFor, listedGlyph, NOT_KNOWN, outOfReach, withBack, wordAtRest, type Glyph } from '../attention/glyph';
import { Tip } from '../ui/tip';
import { ipc } from '../ipc/client';
import { branchLabel } from '../sessions/branch-label';
import { GONE, useGone, type Gone } from '../sessions/gone-folder';
import { SUMMARIES_CAPABILITY } from '@shared/sessions/summary'; // RW10 G3
import { workingBranch, workingWorktree } from '@shared/sessions/working-folder'; // UX wave U8c-2
import { selectPendingOf, useAttention } from '../stores/attention';
import { useMessageBack } from '../stores/intents';
import { useMachines } from '../stores/machines';
import { selectSeenAt, useSessions } from '../stores/sessions';
import { listedAge, listedTitle, rowBranch, sessionAge } from './derive';
import { useHeldToReply, useOpenToReply } from '../projects/reply-follow'; // RW10 G3
import { digestOf, lastLineOf, toldOf } from '../sessions/told'; // RW10 G3
import { behindWords } from '../sessions/work-words'; // RW10 G3
import { ownerEntries, ownersLabel } from './owners'; // P5 O8 M5
import { PullLine } from '../pulls/marks';
import { ReachLine } from './ReachMark'; // P5 O8 M6b
import { displayTitle } from '../sessions/title';
import { useSessionControls } from '../session/controls/controls-for'; // P5 O9 M4
import { useCompactingSince } from '../stores/compacting'; // UX wave U3b (M4)
import { COMPACTING_SESSION } from '../transcript/model/copy'; // UX wave U3b (M4)
import { useDrivenContext } from '../sessions/observed';
import { useLaneAState } from '../stores/lane-a'; // P5 O9 M5
import { SidebarInteractionContext } from './interaction';
import { CARD } from './copy';
import { requestWords } from '../triage/copy';
import type { Listing } from '../triage/places';
import { PlaceMark, usePlaceWord } from '../triage/PlaceMark';
import { useGroupNames, useListing } from '../triage/use-places';
import { SIDE_COPY } from '../side/copy'; // E3
import { isBoardItem } from '@shared/attention/board-item'; // the Task Board's B3 M3
import { questionOfItem } from '@shared/attention/sheet-item'; // RW10 G1
import { headingOf } from '@shared/attention/headings'; // the Task Board's B3 M3
import { boardOpenOf } from '../attention/BoardLine'; // the Task Board's B3 M3
import { useOtherBoard } from '../attention/other-board'; // the hosted store's H8
import { TASKS } from '../task-board-app/copy'; // the Task Board's B3 M3
import { useRegisteredActions } from '../transcript/view/registry'; // the Task Board's B3 M3

export interface SidebarHoverCardProps {
  label: string; // the card's accessible name
  children: ReactNode; // the trigger: one element that takes a ref and props
  content: ReactNode; // rendered only while open
  open?: boolean; // controlled, for a trigger whose keyboard focus sits elsewhere (a project row's line, its treeitem focused)
  onOpenChange?(open: boolean): void;
  keyboardElsewhere?: boolean; // that focus is the keyboard's now, so the card draws its facts at rest (board ticket 815)
  closesOnActivate?: boolean; // activating the row by key acts in the main area (a session row opens its session): the card closes
}

// Whether the card open now is held by its row's keyboard focus. Nothing in a Radix hover card takes focus (Radix sets
// every tabbable in it to tabindex -1), so such a card draws at rest what the pointer's leaves to tooltips (the word cut,
// fix round 1 of M4's task 1): the row is the owner the keyboard holds, and its card shows at once. However the card came
// open: by the keyboard's focus, by the pointer before the keyboard reached the row (Radix opens nothing it holds open
// already), or by the row's own Enter (a listed row's, which sets `open` itself).
export const OpenedByKeyboard = createContext(false);

// The card that shows: one at a time (the word cut's fix wave for M4). A card the keyboard holds open, or one Radix keeps
// open (its text selected), is never closed by the pointer leaving its row, so the next card to open closes it.
let showingCard: { close(): void } | null = null;

export function SidebarHoverCard({ label, children, content, open, onOpenChange, keyboardElsewhere = false, closesOnActivate = false }: SidebarHoverCardProps) {
  const [internalOpen, setInternalOpen] = useState(false);
  const [byKeyboard, setByKeyboard] = useState(false); // opened while the row held the keyboard
  const [keyboardOnRow, setKeyboardOnRow] = useState(false); // the row holds the keyboard's focus now
  const contentRef = useRef<HTMLDivElement>(null);
  const releaseRemoved = useContext(SidebarInteractionContext);
  const setContentRef = useCallback((node: HTMLDivElement | null) => {
    const previous = contentRef.current;
    contentRef.current = node;
    if (previous && previous !== node) releaseRemoved?.(previous);
  }, [releaseRemoved]);
  const triggerRef = useRef<HTMLAnchorElement>(null); // the row (asChild), typed as Radix types its default element
  const dismissing = useRef(false); // Escape or a press outside: the owner's close, which a focused field does not hold off
  const restoring = useRef(false); // focus handed back to the trigger, which opens nothing
  // A key activating the row (Enter, Space) sent the person to the main area: the card closes,
  // and an open its focus scheduled (Radix's delay) does not come after, so the card the keyboard holds does not stand
  // over the session just opened and take the next click there. A focus of the row, or the pointer onto it, opens again.
  const actedAway = useRef(false);
  // The pointer's stay on the row: whether a movement on it has armed the delay yet, and the delay running
  const pointed = useRef(false);
  const pointing = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stopPointing = () => {
    if (pointing.current !== null) clearTimeout(pointing.current);
    pointing.current = null;
  };
  useEffect(
    () => () => {
      if (pointing.current !== null) clearTimeout(pointing.current);
    },
    [],
  );
  // The pointer leaving (and the trigger's blur as focus moves into the card) closes the card after its delay; a field
  // in the card that holds focus (the quick reply being typed) keeps it open through that. An explicit dismissal closes.
  // The change renders at once: Radix's controlled HoverCard checks each change against the `open` it last rendered, so
  // a pointer leaving between an open and its render scheduled a close that found the card closed already, and the
  // card stayed open (the hosted Macs, 2026-10-26).
  const changeOpen = (next: boolean) => {
    const explicit = dismissing.current;
    dismissing.current = false;
    if (next && actedAway.current) return;
    if (!next && !explicit && contentRef.current?.contains(document.activeElement)) return;
    const trigger = triggerRef.current;
    flushSync(() => {
      setByKeyboard(next && keyboardHeld(trigger));
      setInternalOpen(next);
      onOpenChange?.(next);
    });
  };
  const shown = open ?? internalOpen;
  const changed = useRef(onOpenChange);
  useEffect(() => {
    changed.current = onOpenChange;
  });
  useEffect(() => {
    if (!shown) return;
    const me = {
      close: () => {
        setByKeyboard(false);
        setInternalOpen(false);
        changed.current?.(false);
      },
    };
    showingCard?.close();
    showingCard = me;
    return () => {
      if (showingCard === me) showingCard = null;
    };
  }, [shown]);
  const dismiss = () => {
    dismissing.current = true;
    queueMicrotask(() => (dismissing.current = false)); // a dismissal Radix does not carry out holds nothing later
  };
  return (
    <Radix.Root openDelay={OPEN_DELAY_MS} closeDelay={150} open={shown} onOpenChange={changeOpen}>
      <Radix.Trigger
        asChild
        ref={triggerRef}
        onFocus={(event) => {
          actedAway.current = false;
          setKeyboardOnRow(focusVisible(event.currentTarget));
          if (restoring.current) event.preventDefault();
          else guardPointerFocus(event);
        }}
        onBlur={() => {
          setKeyboardOnRow(false);
          stopPointing(); // as Radix's own blur drops its pending open: focus left, and no card follows it there
        }}
        // Radix's own open on entering is skipped while the card is closed (it skips a prevented event); one closing as
        // the pointer comes back takes it, which keeps the card. The delay starts on the stay's first movement instead.
        onPointerEnter={(event) => {
          pointed.current = false;
          if (!shown) event.preventDefault();
        }}
        onPointerMove={(event) => {
          if (event.pointerType === 'touch') return; // Radix opens nothing for touch either
          if (shown || pointed.current || !pointerMoved(event.nativeEvent)) return;
          pointed.current = true;
          actedAway.current = false;
          stopPointing();
          pointing.current = setTimeout(() => {
            pointing.current = null;
            changeOpen(true);
          }, OPEN_DELAY_MS);
        }}
        onPointerLeave={() => {
          pointed.current = false;
          stopPointing();
        }}
        onKeyDown={(event) => {
          setKeyboardOnRow(true); // a key on a row the pointer focused: the keyboard holds it from now
          const activates = event.key === 'Enter' || event.key === ' ';
          if (!closesOnActivate || !activates || event.target !== event.currentTarget) return;
          actedAway.current = true;
          setByKeyboard(false);
          setInternalOpen(false);
          onOpenChange?.(false);
        }}
      >
        {children}
      </Radix.Trigger>
      <Radix.Portal>
        <Radix.Content
          ref={setContentRef}
          // Escape from inside the card puts the keyboard back on the row it came from, without reopening the card
          onEscapeKeyDown={() => {
            dismiss();
            if (!contentRef.current?.contains(document.activeElement)) return;
            restoring.current = true;
            try {
              triggerRef.current?.focus();
            } finally {
              restoring.current = false;
            }
          }}
          onPointerDownOutside={dismiss} // the press moves focus where it lands
          onBlurCapture={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
              setByKeyboard(false);
              setInternalOpen(false);
              onOpenChange?.(false);
            }
          }}
          role="dialog"
          aria-label={label}
          data-hover-card
          side="right"
          align="start"
          sideOffset={8}
          collisionPadding={8}
          className="z-50 w-[342px] rounded-md border border-border-strong bg-bg-overlay p-4"
        >
          <OpenedByKeyboard.Provider value={byKeyboard || keyboardOnRow || keyboardElsewhere}>{content}</OpenedByKeyboard.Provider>
        </Radix.Content>
      </Radix.Portal>
    </Radix.Root>
  );
}

const OPEN_DELAY_MS = 300; // the pointer's stay before the card opens (Radix's for its content and keyboard focus)

// The keyboard's focus is on the row now.
function keyboardHeld(trigger: HTMLElement | null): boolean {
  return trigger !== null && trigger === document.activeElement && focusVisible(trigger);
}

// Radix skips its open for a prevented focus event: a focus that is not `:focus-visible` is the pointer's.
function guardPointerFocus(event: FocusEvent<HTMLElement>): void {
  if (!focusVisible(event.currentTarget)) event.preventDefault();
}

// `:focus-visible`, where the engine knows it (happy-dom does not: there every focus counts as the keyboard's).
export function focusVisible(element: HTMLElement): boolean {
  try {
    return element.matches(':focus-visible');
  } catch {
    return true;
  }
}

export function SessionHoverCard({ record, children }: { record: SessionRecord; children: ReactNode }) {
  const reply = useQuickReply(record.appId);
  return <SidebarHoverCard label={displayTitle(record)} content={<QueryClientProvider client={queryClient}><Body appSessionId={record.appId} reply={reply} /></QueryClientProvider>} closesOnActivate>{children}</SidebarHoverCard>;
}

// The glyph already distinguishes work last heard of from work known to be running. The lines underneath
// can outlive the link too. Put the qualifier first so it survives truncation, once for both lines.
function Activity({ doing, behind, offline, compacting }: { doing: string | null | undefined; behind: string | null; offline: boolean; compacting?: boolean }) {
  if (offline && (doing || behind)) return <p data-testid="hover-activity" className="m-0 line-clamp-2 text-fg-muted">Last reported: {[doing, behind].filter(Boolean).join(' · ')}</p>;
  return <>
    {doing && <p data-testid="hover-activity" className={`m-0 truncate ${compacting ? 'text-compaction' : 'text-fg-muted'}`}>{doing}</p>}
    {behind !== null && <p data-testid="hover-behind" className="m-0 truncate text-fg-muted">{behind}</p>}
  </>;
}

const basename = (path: string) => path.split('/').filter(Boolean).at(-1) ?? path;

// Where the session runs: its branch, the worktree's folder its tooltip when it is in one (the word cut, W73), the
// worktree's name standing in for a branch it does not know. W9 (H2): a branch the record does not name is left out,
// never guessed as "detached" (only git can say a checkout is). UX wave U8c-2 (M4 decision 11): the linked worktree and
// the branch of the agent's working folder, whichever way it got there.
function placeOf(record: SessionRecord, gone: Gone | null): { text: string; title: string | null } | null {
  if (gone !== null) return { text: [gone.branch === null ? basename(gone.path) : `⎇ ${gone.branch}`, GONE.mark(gone)].join(' · '), title: gone.path };
  const worktree = workingWorktree(record);
  if (worktree !== null) {
    const branch = rowBranch(record);
    return { text: branch ? `⎇ ${branch}` : `worktree ${basename(worktree.path)}`, title: worktree.path };
  }
  const branch = branchLabel(workingBranch(record));
  return branch ? { text: `⎇ ${branch}`, title: null } : null;
}

function Body({ appSessionId, reply }: { appSessionId: AppSessionId; reply: QuickReplyState }) {
  const record = useSessions((s) => s.records.get(appSessionId));
  const digest = useSessions((s) => digestOf(s, appSessionId) ?? null);
  const told = useSessions((s) => toldOf(s, appSessionId)); // RW10 G3: another machine's, kept after its tab closed
  const behind = useSessions((s) => behindWords(s, appSessionId));
  const line = useSessions((s) => lastLineOf(s, appSessionId));
  const seenAt = useSessions((s) => selectSeenAt(s, appSessionId)); // P5 O7 M10
  const listing = useSessions((s) => s.listed.get(appSessionId)); // P5 O7 M10: a remote lane B record's state (`listedStateOf`)
  const pending = useAttention((s) => selectPendingOf(s, appSessionId));
  const parentTitle = useSessions((s) => { // E3
    const parentId = s.records.get(appSessionId)?.lineage?.parentAppSessionId;
    const parent = parentId === undefined ? undefined : s.records.get(parentId);
    return parent === undefined ? null : displayTitle(parent);
  });
  const now = useNow();
  const machine = useMachineMark(appSessionId);
  const controls = useSessionControls(appSessionId) !== null;
  const open = useOpenToReply(appSessionId); // RW10 G3: another machine's, followed once its field has the keyboard
  const controlled = controls || (open && !machine.offline); // P5 O9 M4: a session held elsewhere takes no reply
  const bridged = useLaneAState(appSessionId)?.bridge === 'live'; // P5 O9 M5
  const terminalContext = useDrivenContext(appSessionId);
  const compacting = useCompactingSince(appSessionId) !== null; // UX wave U3b (M4)
  const atRest = useContext(OpenedByKeyboard);
  const placed = useListing(appSessionId);
  const back = useMessageBack(appSessionId); // RW6: as its row's mark
  const gone = useGone(record);
  if (!record) return null;
  const said = glyphFor(record, digest, pending, listing);
  const glyph = withBack(machine.offline ? outOfReach(said) : said, back);
  const resting = placed !== undefined && isResting(glyph) ? placed : null;
  const waiting = waitingItem(pending);
  const place = placeOf(record, gone);
  const working = digest?.phase === 'working' || digest?.phase === 'starting';
  const held = heldLine(record); // W75: who runs it, with no pid
  // P5 O9 M5 (the owner's Q1): a foreign session MAWS drives through its bridge says so (a terminal's line already does)
  const doing = compacting ? COMPACTING_SESSION : ((held !== null && bridged && record.holder.kind !== 'terminal' ? BRIDGED_LINE(held) : held) ?? (working ? digest?.activity : null) ?? null); // UX wave U3b (M4)
  // a session a terminal or a job holds: its engine's reading where this page has one, never an earlier MAWS run's sample
  const filled = record.holder.kind === 'terminal' || record.holder.kind === 'background_job' ? terminalContext?.window?.percent : (digest?.context?.percent ?? told?.parts.context);
  const context = filled != null && filled >= CONTEXT_SHOWN_FROM ? `ctx ${Math.round(filled)}%` : null; // W69
  // W69: the age; the state word the glyph's, at rest only on a card the keyboard opened, or a word the glyph doesn't tell (N155)
  const meta = [atRest && resting === null ? glyph.label : wordAtRest(glyph), sessionAge(record, digest, now, seenAt, listing, machine.offline), context].filter(Boolean).join(' · ');

  return (
    <div className="flex flex-col gap-2 text-ui-sm text-fg">
      <div className="flex min-w-0 items-start gap-2">
        {resting === null ? <NamedGlyphMark glyph={glyph} /> : <RestingMark listing={resting} />}
        <h3 className="m-0 line-clamp-2 min-w-0 text-ui leading-[18px] font-semibold break-words">{displayTitle(record)}</h3>
      </div>
      <WhereLine listing={placed} machine={machine} now={now}>
        {atRest && resting !== null && <RestingWord listing={resting} more={meta !== ''} />}
        {meta}
      </WhereLine>
      <Owners appId={appSessionId} />
      <ReachLine address={appSessionId} />
      <PullLine session={appSessionId} />
      {place &&
        (place.title === null || atRest ? (
          <>
            <p data-testid="hover-place" className="m-0 truncate text-fg-muted">
              {place.text}
            </p>
            {place.title !== null && (
              <p data-testid="hover-place-path" className="m-0 text-fg-muted [overflow-wrap:anywhere]">
                {place.title}
              </p>
            )}
          </>
        ) : (
          <Tip content={place.title} description={place.title}>
            <p data-testid="hover-place" className="m-0 truncate text-fg-muted">
              {place.text}
            </p>
          </Tip>
        ))}
      {/* E3: whose side thread or fork it is */}
      {record.lineage !== null && (
        <p data-testid="hover-lineage" className="m-0 truncate text-fg-muted">
          {SIDE_COPY.lineage.of(record.lineage.kind, parentTitle)}
        </p>
      )}
      <Activity doing={doing} behind={behind} offline={machine.offline} compacting={compacting} />
      {line !== null && (
        <p data-testid="hover-answer" className="m-0 line-clamp-3 break-words">
          {plainLine(line)}
        </p>
      )}
      {waiting === null && <Wants appId={appSessionId} words={line} />}
      {waiting && (
        <div className="mt-1 border-t border-border pt-3">
          {isBoardItem(waiting.oldest.id) ? <TaskPreview item={waiting.oldest} /> : <Request item={waiting.oldest} />}
        </div>
      )}
      {!pending.some((item) => item.kind === 'question') && !record.archived && controlled &&
        <QuickReply id={appSessionId} title={displayTitle(record)} reply={reply} />}
    </div>
  );
}

// P5 O8 M2: another machine's listed session. Controlled, so a click on its row with no opener for its lane shows it.
// `closesOnActivate`: with an opener, whose Enter or Space opens the session; without one, the row's Enter opens its card.
export function ListedHoverCard({ appId, title, open, onOpenChange, closesOnActivate = false, children }: { appId: AppSessionId; title: string; open: boolean; onOpenChange(open: boolean): void; closesOnActivate?: boolean; children: ReactNode }) {
  const reply = useQuickReply(appId); // RW10 G3
  return <SidebarHoverCard label={title} open={open} onOpenChange={onOpenChange} content={<QueryClientProvider client={queryClient}><ListedBody appId={appId} reply={reply} /></QueryClientProvider>} closesOnActivate={closesOnActivate}>{children}</SidebarHoverCard>;
}

// RW10 G1: a request of the session's own is shown as a record's card shows it, answered there by the same rule; a sheet's
// question (its sheet's to answer) and what isn't answered with a request stay words.
const asksHere = (item: AttentionItem) => item.request.requestId !== null && questionOfItem(item.id) === null;

// RW10 G3: with what its machine told of it, the card says what a record's says, by the same rules, and has the reply too.
function ListedBody({ appId, reply }: { appId: AppSessionId; reply: QuickReplyState }) {
  const listed = useSessions((s) => s.listed.get(appId));
  const digest = useSessions((s) => digestOf(s, appId));
  const told = useSessions((s) => s.told.get(appId));
  const parts = useSessions((s) => toldOf(s, appId)?.parts);
  const line = useSessions((s) => lastLineOf(s, appId));
  const behind = useSessions((s) => behindWords(s, appId));
  const controls = useSessionControls(appId);
  const open = useOpenToReply(appId);
  const writing = useHeldToReply(appId);
  const pending = useAttention((s) => selectPendingOf(s, appId)); // its machine's feed, as its row reads it
  const machine = useMachineMark(appId);
  const now = useNow();
  const atRest = useContext(OpenedByKeyboard);
  const placed = useListing(appId);
  const back = useMessageBack(appId); // RW6: as its row's mark
  const tellsNothing = useTellsNothing(machine);
  if (!listed) return null;
  const said = listedGlyph(listed, pending, digest, parts?.reading?.unread === true);
  const glyph = withBack(machine.offline ? outOfReach(said) : said, back);
  const tooOld = tellsNothing && glyph.label === NOT_KNOWN.label;
  const resting = placed !== undefined && isResting(glyph) ? placed : null;
  // The Task Board's B3: a task shown as the record's card shows it, with no Open (but where its Mac's tasks are here, H8)
  const waiting = waitingItem(pending);
  const context = parts?.context != null && parts.context >= CONTEXT_SHOWN_FROM ? `ctx ${Math.round(parts.context)}%` : null;
  const branch = branchLabel(parts?.branch);
  const doing = heldLineOf(parts?.holder) ?? (digest?.phase === 'working' || digest?.phase === 'starting' ? digest.activity : null);
  const send = controls?.capability('send') ?? null;
  // W77: the age alone, the state word the glyph's (at rest on a card the keyboard opened); N155: "Stopped" stays, since its glyph is Done's
  const meta = [atRest && resting === null && !tooOld ? glyph.label : wordAtRest(glyph), listedAge(listed, digest, told, now, machine.offline), context].filter(Boolean).join(' · ');
  return (
    <div className="flex flex-col gap-2 text-ui-sm text-fg">
      <div className="flex min-w-0 items-start gap-2">
        {resting === null ? <NamedGlyphMark glyph={glyph} /> : <RestingMark listing={resting} />}
        <h3 className="m-0 line-clamp-2 min-w-0 text-ui leading-[18px] font-semibold break-words">{listedTitle(listed)}</h3>
      </div>
      <WhereLine listing={placed} machine={machine} now={now}>
        {atRest && resting !== null && <RestingWord listing={resting} more={meta !== ''} />}
        {meta}
      </WhereLine>
      <Owners appId={appId} />
      <ReachLine address={appId} />
      {tooOld && <p data-testid="hover-too-old" className="m-0 text-fg-muted">{CARD.tooOld(machine.name)}</p>}
      {branch !== null && <p data-testid="hover-place" className="m-0 truncate text-fg-muted">{`⎇ ${branch}`}</p>}
      <Activity doing={doing} behind={behind} offline={machine.offline} />
      {line !== null && <p data-testid="hover-answer" className="m-0 line-clamp-3 break-words">{plainLine(line)}</p>}
      {waiting === null ? (
        <Wants appId={appId} words={line} />
      ) : isBoardItem(waiting.oldest.id) ? (
        <div className="mt-1 border-t border-border pt-3">
          <TaskPreview item={waiting.oldest} />
        </div>
      ) : asksHere(waiting.oldest) ? (
        <div className="mt-1 border-t border-border pt-3">
          <Request item={waiting.oldest} />
        </div>
      ) : (
        <p data-testid="hover-wants" className="m-0 line-clamp-3 break-words">{requestWords(waiting.oldest)}</p>
      )}
      {!pending.some((item) => item.kind === 'question') && (
        <>
          {/* what is found out of the session once it is followed never takes the field from under the hands */}
          {(writing || (open ? !machine.offline : send?.available === true)) && <QuickReply id={appId} title={listedTitle(listed)} reply={reply} />}
          {!open && send?.available === false && <p data-testid="hover-no-reply" className="m-0 text-fg-muted">{send.reason}</p>}
        </>
      )}
    </div>
  );
}

// RW10 G3: whether the machine answers with a MAWS from before it told of its sessions; one that doesn't answer lists nothing.
const useTellsNothing = (machine: MachineMark): boolean => useMachines((s) => s.machines.get(machine.machine)?.capabilities?.includes(SUMMARIES_CAPABILITY) === false);

// Why the lists have it under Needs attention, where nothing else in the card says so: a dialog open in its terminal,
// which no request here carries; a turn that ended in an error; a snooze that ran out; a message whose words are not known.
function Wants({ appId, words }: { appId: AppSessionId; words: string | null }) {
  const why = useListing(appId)?.placed.why;
  const what = useSessions((s) => s.records.get(appId)?.held?.what ?? toldOf(s, appId)?.parts.held?.what);
  const line = why === 'blocked' ? CARD.waits(what ?? null) : why === 'error' ? CARD.failed : why === 'reminder' ? CARD.reminder : why === 'addressed' && words === null ? CARD.wrote : null;
  return line === null ? null : <p data-testid="hover-wants" className="m-0 break-words">{line}</p>;
}

// P5 O8 M5: the owners the listing at this address names, you first, by name (W71: no emails); nothing when it is you
// alone.
function Owners({ appId }: { appId: AppSessionId }) {
  const owners = useSessions((s) => s.listed.get(appId)?.owners);
  const member = useSessions((s) => s.member);
  const members = useSessions((s) => s.members);
  if (owners === undefined || ownersLabel(owners, member, members) === null) return null;
  return (
    <ul aria-label="Owners" className="m-0 flex list-none flex-col gap-0.5 p-0">
      {ownerEntries(owners, member, members).map((owner) => (
        <li key={owner.id} className="min-w-0 truncate">
          {owner.name}
        </li>
      ))}
    </ul>
  );
}

// Where it is and how old, on one line: its project, its machine when that is another, and what `children` say. A
// machine that cannot be reached says so on a line of its own.
function WhereLine({ listing, machine, now, children }: { listing: Listing | undefined; machine: MachineMark; now: number; children: ReactNode }) {
  const nameOf = useGroupNames();
  const project = listing === undefined ? null : nameOf(listing.group);
  const unreachable = machine.offline || machine.refusal !== null;
  return (
    <div className="flex flex-col gap-2 text-fg-muted">
      <p className="m-0 flex min-w-0 gap-1 tabular-nums">
        {project !== null && project !== machine.name && (
          <>
            <span data-testid="hover-project" className="min-w-0 truncate">{project}</span>
            <span aria-hidden>·</span>
          </>
        )}
        {!machine.local && !unreachable && (
          <>
            <span data-testid="hover-machine" className="min-w-0 truncate">{machine.name}</span>
            <span aria-hidden>·</span>
          </>
        )}
        <span data-testid="hover-meta" className="shrink-0">{children}</span>
      </p>
      {unreachable && <p data-testid="hover-machine" className="m-0 truncate text-fg-faint">{machineLine(machine, now)}</p>}
    </div>
  );
}

// The line of a machine that cannot be reached: why, and when it was last heard from.
function machineLine(machine: MachineMark, now: number): string {
  return [greyWords(machine), machine.refusal !== 'removed' && lastSeen(machine.since, now)].filter(Boolean).join(' · ');
}

// The share of the context window from which the second line names it (W69): below, it is not worth a look.
const CONTEXT_SHOWN_FROM = 80;
// The card's status glyph, its word its name and its tooltip (W69, W77): the pointer's, since nothing in a hover card
// takes focus; a card the keyboard opened has the word on its second line.
function NamedGlyphMark({ glyph }: { glyph: Glyph }) {
  return (
    <Tip content={glyph.label}>
      <GlyphMark glyph={glyph} className="w-[14px] shrink-0 leading-[18px]" />
    </Tip>
  );
}

// Where nothing runs and nothing is asked, the card has its row's mark and word: a tick is what the person completed, and
// says nothing of a turn that ended.
const isResting = (glyph: Glyph): boolean => glyph.tone === 'faint' && wordAtRest(glyph) === null;
function RestingMark({ listing }: { listing: Listing }) {
  return (
    <Tip content={usePlaceWord(listing)}>
      <span className="inline-flex h-[18px] shrink-0 items-center">
        <PlaceMark listing={listing} />
      </span>
    </Tip>
  );
}
function RestingWord({ listing, more }: { listing: Listing; more: boolean }) {
  const word = usePlaceWord(listing);
  return more ? `${word} · ` : word;
}

// The Task Board's B3 M3: a task in the request's place (its mark, "Task for you", its title), and its Open
function TaskPreview({ item }: { item: AttentionItem }) {
  const heading = headingOf(item);
  const open = boardOpenOf(useRegisteredActions(), item.id, ipc.localMachine, useOtherBoard(item.id));
  return (
    <div role="group" aria-label={`${heading.text}: ${item.summary}`} data-hover-task={item.id} className="flex flex-col gap-3 text-ui-sm text-fg">
      <div className="flex items-center gap-1.5 text-warning">
        <AttentionSymbol char={heading.char} />
        <span>{heading.text}</span>
      </div>
      <h3 className="m-0 text-ui font-semibold break-words">{item.summary}</h3>
      {open !== null && (
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={open}
            className="rounded-sm border border-border-strong px-2.5 py-1 whitespace-nowrap text-fg outline-accent hover:bg-bg-hover focus-visible:outline-2"
          >
            {TASKS.openLine}
          </button>
        </div>
      )}
    </div>
  );
}

function Request({ item }: { item: AttentionItem }) {
  const request = useAttention((s) => s.requests.get(item.id) ?? null);
  const Card = useSlot('requestCard');
  useEffect(() => void useAttention.getState().loadRequest(ipc, item), [item]);
  // eslint-disable-next-line react-hooks/static-components -- registered once at composition, not created in render
  return <Card item={item} request={request} placement="hover" paneIndex={null} />;
}
