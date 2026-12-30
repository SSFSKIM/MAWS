// Getting to what needs you (charter §5.7; C5 execution document, M5): ⌘⇧J opens the oldest Needs-you session that is
// not the one in front of you, in its own space, its conversation uncovered there; a notification click arrives from main as `attention.navigate`
// and opens the same way (W9: the item it names is no longer kept for a transcript jump nothing built; P2-C M6: an
// owner-channel item it names opens at its mark in the report, anchor.ts); when main could
// not post an OS notification (`attention.notified { delivery: 'fallback' }`) the page shows a toast in its place.
// P5 O7 M6 (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, M6): another machine's item opens the same three
// ways through its lane's opener (M2's pane, `sessions/remote-openers.ts`), with or without a record; its toast names its
// listed row when there is no record. A greyed machine's item is never ⌘⇧J's (`selectNeedsYou` holds none).
// UX wave U1b (M5; its document's Interfaces §E and §I): once the session is in front, ⌘⇧J goes to its oldest waiting
// request, and an open that names a request that waits on an answer (a notification's, its fallback toast's) to that
// request, through `showWaiting`, the one way to a request from outside its transcript.
// The Task Board's B3 M3 (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md §19, Q12): this machine's board item
// is dispatched first and opens the board at its task, with no session opened in any pane; another machine's goes on as
// any item of that machine's session does.
import { waits, waitsOnAnswer } from '@shared/attention/kinds';
import { previewLine } from '@shared/owner/preview';
import type { AttentionItem } from '@shared/graph/attention';
import type { AppSessionId, AttentionId, ToolUseId } from '@shared/graph/ids';
import type { EventPayload, MawsBridge } from '@shared/ipc/schema';
import { tabId } from '@shared/ipc/schema/layout';
import { ASK_SHEET_TOOL_ID } from '@shared/maws/panes';
import { ipc } from '../ipc/client';
import { registerAction } from '../keymap/actions-runtime';
import { surfaceSession, surfaceTabs } from '../panel/surface-model';
import { SIDE_TOOL_ID } from '../side/actions';
import { selectNeedsYou, useAttention } from '../stores/attention';
import { pageOpen, useLayout } from '../stores/layout';
import { currentSet, floatingPane } from '../stores/layout-model';
import { useNotices } from '../stores/notices';
import { sideInView, toolInView } from '../stores/spaces';
import { useSessions } from '../stores/sessions';
import { lastLineOf } from '../sessions/told'; // RW10 G3
import { unreportedNow, unreportedWords } from '../sidebar/unreported';
import { sideChildrenShown } from '../side/store';
import { useCommentCard } from '../side/card/store'; // P2-E1
import { askSheet } from '../tools/maws/ask/store';
import { openAnchor, ownerAnchorOf } from './anchor'; // P2-C
import { connectModNotices } from './mod-notice'; // the mod client repair's U4
import { focusedSession } from '../composer/ComposerAppKeys';
import { SIDEBAR } from '../sidebar/copy';
import { nextNeedsYou } from './derive';
import { displayTitle, listedTitle } from '../sessions/title';
import { openListed } from '../sessions/remote-openers'; // P5 O7 M6
import { panelInMain } from '../app/regions'; // P3-G
import { openCardSession } from '../shell/floating'; // P3-G
import { showWaiting } from '../request-card/show-waiting'; // UX wave U1b
import { isBoardItem, localTaskOf } from '@shared/attention/board-item'; // the Task Board's B3 M3
import { isSheetItem } from '@shared/attention/sheet-item'; // Peers, the closing review's sweep#7
import { placeWaiting } from '@shared/attention/waiting'; // Peers, the closing review's sweep#7
import { openTaskBoard } from '../main/task-board'; // the Task Board's B3 M3

// The session's own space, its conversation uncovered where it stands (session tabs, Binding 5)
const goToSession = (appSessionId: AppSessionId) => {
  openListed(appSessionId); // P5 O7 M6: another machine's session, through its lane's opener, which opens its space
  useLayout.getState().goToChat(appSessionId);
};

// UX wave U1b: the request an open names, when its item waits on an answer; else it goes to none
const requestOf = (item: AttentionItem | undefined): AttentionId | undefined => (item !== undefined && waitsOnAnswer(item) ? item.id : undefined);

function openNextNeedsYou(): void {
  const rows = selectNeedsYou(useAttention.getState(), useSessions.getState());
  // UX wave U7b (§N, the second table; the architect's ruling): behind a page no session is current, so the session
  // behind it, when it waits, is opened first, which leaves the page.
  const current = focusedSession();
  const next = nextNeedsYou(rows, current);
  if (next) openItem(next.appSessionId, next.oldest, null);
  if (next && next.appSessionId !== current) return;
  const silent = unreportedNow(); // with all of them heard, nothing else to go to is said by nothing happening
  if (silent.length > 0) useNotices.getState().toast({ id: 'attention:unreported', level: 'info', text: silent[0]!.older === true ? unreportedWords(silent) : SIDEBAR.nothingBut(unreportedWords(silent), rows.length > 0), actions: [], dismissible: true });
}

function navigate({ appSessionId, attentionId }: EventPayload<'attention.navigate'>): void {
  const id = appSessionId as AppSessionId;
  const item = attentionId === null ? undefined : itemOf(id, attentionId as AttentionId);
  openItem(id, item, requestOf(item));
}

/** Opens the session at a request of its own that waits (null: at the session). */
export function openAtRequest(appSessionId: AppSessionId, request: AttentionId | null): void {
  goToSession(appSessionId);
  if (request !== null) showWaiting(appSessionId, request);
}

// P2-C start (2026-10-10; M6): an owner-channel item opens at its anchor in the report (anchor.ts); any other, its session
// UX wave U1b: and then its request, `request` (null: its oldest waiting; absent: none)
function openItem(appSessionId: AppSessionId, item: AttentionItem | undefined, request?: AttentionId | null): void {
  const task = item === undefined ? null : localTaskOf(item.id, ipc.localMachine); // the Task Board's B3 M3
  if (task !== null) return openTaskBoard(task);
  const anchor = item === undefined ? null : ownerAnchorOf(item);
  if (anchor !== null) openAnchor(appSessionId, anchor);
  else {
    goToSession(appSessionId);
    if (request !== undefined) showWaiting(appSessionId, request);
  }
}
// P2-C end

// E11 (W-C; E1's live sitting): a session whose tab is in front in a pane has its request on screen already, the
// docked card (C7); a toast would only cover the panel's action bar. A file tab of the session does not count (the
// docked card is in the session's own pane), and neither does a pane under a maximized panel (visibility.ts's rule). P3-G:
// nor one under a floating panel, where the open floating card is the session's pane (its docked request included).
// P4-B3: nor a pane floating in the split's card, which counts while it is open, as the panel's card does.
// W-C review m1: an ask's surface is the panel's Question sheet, which E1 opens whenever the session is the shown one
// (a file tab of it counting), so for a `maws` ask the open panel showing that session is on screen too. Scale-review C
// scalpel-3#1: only a `maws` ask; the engine's AskUserQuestion is a `question` item as well, but its card docks in the
// session's own composer (swap.ts), so the panel does not show it. Scale-review C scalpel-2#3: a side thread drawn in
// the open panel's Side pane is its whole session pane, docked card included (visibility.ts counts it the same way).
// UX wave U7b (§N): behind a page no request is on screen.
const NO_CALLS: ReadonlySet<ToolUseId> = new Set();
function requestOnScreen(appSessionId: AppSessionId, attentionId: AttentionId, item: AttentionItem | undefined): boolean {
  const layout = useLayout.getState();
  if (pageOpen(layout)) return false;
  const { main, regions } = layout;
  const context = surfaceSession(layout);
  const surfaces = surfaceTabs(layout, context);
  const toolOnScreen = (toolId: string) => toolInView(layout, toolId);
  const set = currentSet(main);
  // P4-B3: a pane that yielded into the split's card is not in front (its tab stays active); the open card is (below)
  const inFront = set.panes.some((pane, i) => i !== floatingPane(set) && pane.activeTabId === tabId({ kind: 'session', appSessionId }));
  if (inFront && (surfaces.length === 0 || !panelInMain(regions))) return true;
  if (sideInView(layout).some((tab) => tab.kind === 'session' && tab.appSessionId === appSessionId)) return true; // its conversation in the right sidebar
  if (openCardSession(layout) === appSessionId) return true; // P3-G
  if (toolOnScreen(SIDE_TOOL_ID) && context !== null && sideChildrenShown().get(context) === appSessionId) return true;
  // P2-E1 start (2026-10-09): a thread a comment card draws on screen shows its requests inline (C7's card in the card's
  // thread), as the Side pane shows a thread's
  if (useCommentCard.getState().shownThread?.child === appSessionId) return true;
  // P2-E1 end
  // Peers M3: a Peers drill-in draws the waiting requests its transcript places, a card on a live mount, words on a
  // read-only one; a sheet question or a board item is placed nowhere in a transcript, and the drill-in mounts no sheet
  // (the closing review's sweep#7). An item the list does not hold yet is judged by its id.
  if (useCommentCard.getState().shownPeers.has(appSessionId) && (item !== undefined ? placeWaiting([item], NO_CALLS, null).length > 0 : !isSheetItem(attentionId) && !isBoardItem(attentionId))) return true;
  return item !== undefined && isMawsAsk(item) && toolOnScreen(ASK_SHEET_TOOL_ID) && context === appSessionId;
}

// A `maws` ask's item: its originating event read as `maws.ask.opened`, or, not read yet, an ask the
// Question sheet's store holds under its request id (the store follows every live `maws.ask.*` batch). P2-C2: an async
// ask's `async_input` item too, which carries no mark anchor.
function isMawsAsk(item: AttentionItem): boolean {
  if (item.kind !== 'question' && !(item.kind === 'async_input' && item.anchor === undefined)) return false;
  const request = useAttention.getState().requests.get(item.id);
  if (request !== undefined && request !== null) return request.kind === 'maws.ask.opened';
  return [...askSheet(item.appSessionId).getState().asks.values()].some((ask) => ask.requestId === item.request.requestId);
}

// The session's latest list holds the item: the buffer of an outstanding attention snapshot first, else the store's.
function itemOf(appSessionId: AppSessionId, attentionId: AttentionId): AttentionItem | undefined {
  const attention = useAttention.getState();
  return (attention.pendingReplacements?.get(appSessionId) ?? attention.bySession.get(appSessionId))?.find((i) => i.id === attentionId);
}

const toastId = (attentionId: AttentionId) => `attention:${attentionId}`;

// E11 (W-C; E10's crash screenshot; A-47): a fallback toast lives while its item is open. Each toast's item, and whether
// the session's list has held it yet (main may announce an item before the page's list carries it).
type ToastedItems = Map<AttentionId, { appSessionId: AppSessionId; held: boolean }>;

function fallbackToast(toasted: ToastedItems, { appSessionId, attentionId, delivery, error, mod }: EventPayload<'attention.notified'>): void {
  if (delivery === 'os' || mod !== undefined) return; // a mod's own: mod-notice.ts
  if (error) {
    useNotices.getState().toast({ level: 'danger', text: error, actions: [], dismissible: true }); // a reply's words stand in its session's line (RW6)
    return;
  }
  if (attentionId === null) {
    const record = useSessions.getState().records.get(appSessionId);
    const line = lastLineOf(useSessions.getState(), appSessionId);
    const elsewhere = record ? undefined : useSessions.getState().listed.get(appSessionId); // RW10 G3
    useNotices.getState().toast({ level: 'info', text: `${record ? displayTitle(record) : elsewhere ? listedTitle(elsewhere) : 'A session'} finished${line ? ` · ${line}` : ''}`,
      actions: [{ label: 'Open', run: () => goToSession(appSessionId) }], dismissible: true });
    return;
  }
  const id = appSessionId as AppSessionId;
  const item = itemOf(id, attentionId as AttentionId);
  if (delivery === 'fallback' && requestOnScreen(id, attentionId as AttentionId, item)) return;
  if (item && !waits(item)) return; // answered or settled before its notice arrived
  const record = useSessions.getState().records.get(id);
  const listed = record ? undefined : useSessions.getState().listed.get(id); // P5 O7 M6: another machine's, with no record
  const title = record ? displayTitle(record) : listed ? listedTitle(listed) : 'A session';
  useNotices.getState().toast({
    id: toastId(attentionId as AttentionId),
    level: 'warning',
    text: item?.summary ? `${title} needs you · ${previewLine(item.summary, 200) ?? item.summary}` : `${title} needs you`, // E11 F2b (plan 2.6)
    // P2-C: an owner-channel item at its mark; U1b: a request at its request. The question sheet's C3 M4 (its review): the
    // item as the list holds it at the press, since the notice may have come before the list did
    actions: [{ label: 'Open session', run: () => {
      const now = itemOf(id, attentionId as AttentionId) ?? item;
      openItem(id, now, requestOf(now));
    } }],
    dismissible: true,
  });
  toasted.set(attentionId as AttentionId, { appSessionId: id, held: item !== undefined });
}

// A toast goes once its item is no longer open: answered, retired, or gone from its session's list (cleared with its
// dead host) after the list has held it. A toast the reader dismissed, or that timed out, is forgotten.
function retractSettled(toasted: ToastedItems): void {
  const shown = new Set(useNotices.getState().notices.map((notice) => notice.id));
  for (const [attentionId, entry] of toasted) {
    if (!shown.has(toastId(attentionId))) {
      toasted.delete(attentionId);
      continue;
    }
    const item = itemOf(entry.appSessionId, attentionId);
    if (item === undefined ? !entry.held : waits(item)) {
      entry.held ||= item !== undefined;
      continue;
    }
    toasted.delete(attentionId);
    useNotices.getState().dismiss(toastId(attentionId));
  }
}

export function connectAttention(client: MawsBridge = ipc): () => void {
  const toasted: ToastedItems = new Map();
  const offs = [
    registerAction('attention.next', openNextNeedsYou),
    client.on('attention.navigate', navigate),
    client.on('attention.notified', (notified) => fallbackToast(toasted, notified)),
    useAttention.subscribe(() => retractSettled(toasted)),
    connectModNotices(client),
  ];
  // Subscribed first, then the snapshot (C1's rule): a click main could not deliver before this page listened (a
  // re-created or reloaded window) is pulled here, and the call tells main this page now hears the event. The answer is
  // applied even after a disconnect: main clears the queue on read, so under StrictMode's remount the first call's
  // answer is the only one carrying it, and opening a tab is a store action that needs no live connection.
  void client.invoke('attention.pendingNavigate', undefined).then((result) => {
    if (!result.ok) console.warn('[attention] attention.pendingNavigate unavailable', result.error);
    else if (result.value.navigate) navigate(result.value.navigate);
  });
  return () => offs.forEach((off) => off());
}
