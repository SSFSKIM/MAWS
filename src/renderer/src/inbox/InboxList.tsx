// One project's list, or all of them: what waits for the person on top, then what was said to them. An item stands whole
// where it can be settled; what is settled keeps its place, said so, until it is out of sight (./standing.ts), and a
// message its place once it is read (./messages-store.ts), so nothing moves under the eyes.
import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { useStore } from 'zustand';
import type { AppSessionId } from '@shared/graph/ids';
import type { FiledMessage } from '@shared/messages/model';
import { addressOf, isAddress } from '@shared/machine/address';
import { readable, useShown, useWhileShown } from '../app/shown';
import { useNow } from '../app/use-now';
import { ipc } from '../ipc/client';
import { Message } from '../messages/Message';
import { useSeen } from '../messages/use-seen';
import { openSessionTab } from '../projects/open';
import { useAttention } from '../stores/attention';
import { useLayout } from '../stores/layout';
import { boardOnOf, useTaskBoard } from '../stores/task-board';
import { useOtherMacs } from '../task-board-app/other-macs';
import { ageOf } from '../task-board/words';
import { INBOX } from './copy';
import { FileLink, Teller } from './FileLink';
import { inboxReplies, openMessages, unreadIn, useInboxMessages } from './messages-store';
import { countOf, kindOf, type InboxProject, type Kind, type WaitingItem } from './model';
import { standingList } from './standing';
import { WaitingCard } from './WaitingCard';
import { useInboxWaiting } from './waiting';

const waitingStore = readable(useInboxWaiting);

/** Whether the board of this Mac could not be read: its tasks are then missing, and not said to be none. */
const boardLost = (s: ReturnType<typeof useTaskBoard.getState>): boolean => s.stateTrouble !== null || (boardOnOf(s) && (s.trouble !== null || (s.board !== null && !s.board.ok)));

/** Whether what waits has been read at all: until it has, the list does not say that nothing does. */
const boardRead = (s: ReturnType<typeof useTaskBoard.getState>): boolean => s.state !== null && (!s.state.on || s.board !== null);
const othersRead = (s: ReturnType<typeof useOtherMacs.getState>): boolean => !s.macs.some((mac) => mac.copy.on && !mac.copy.gone && mac.loading);

interface Props {
  hidden: boolean;
  project: InboxProject | null;
  ids: readonly string[] | null;
  kind: Exclude<Kind, 'tasks'>;
  nameOf: ((project: InboxProject) => string) | null; // where the list holds several projects
  placeOf(id: string): InboxProject; // where a message's place stands
  led: string | null; // the question's item this list was opened at
  onLead(item: string): void; // to the list of the questions, at that one
}

export function InboxList({ hidden, project, ids, kind, nameOf, placeOf, led, onLead }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const here = (item: WaitingItem) => project === null || item.project === project;
  const wanted = (item: WaitingItem) => here(item) && (kind === 'all' || kindOf(item) === kind);
  const [standing] = useState(() => standingList(wanted));
  const { items, folded } = useStore(standing);
  const shown = useShown();
  useEffect(() => (shown && scroller.current !== null ? standing.follow(scroller.current) : undefined), [shown, standing]);
  const waiting = countOf(items.flatMap(({ item, settled }) => (settled ? [] : [item]))) + folded;
  const away = useWhileShown(waitingStore, (s) => s.away);
  const noTasks = useTaskBoard(boardLost);
  const asked = useAttention((s) => s.loaded);
  const tasksRead = useTaskBoard(boardRead);
  const macsRead = useOtherMacs(othersRead);
  const known = asked && (kind === 'questions' || ((tasksRead || noTasks) && macsRead));
  const everything = useInboxWaiting((s) => s.items);
  const inReach = kind === 'messages' ? everything.filter(here) : items.flatMap(({ item, settled }) => (settled ? [] : [item]));
  const asking = inReach.flatMap((item) => (item.kind === 'questions' || (item.kind === 'ask' && item.asks !== null) ? [item] : []));
  // a question on a sheet by its session; any other by its words too, since the message names no request
  const askedIn = (session: AppSessionId, { open, text }: FiledMessage): string | null =>
    asking.find((item) => item.session === session && (item.kind === 'questions' ? open === 'sheet' : open === 'session' && text.includes(item.asks!.questions[0]!.question)))?.id ?? null;
  const cardOf = (id: string) => cardIn(scroller.current, id);
  const answer = (id: string) => {
    cardOf(id)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    fieldOf(cardOf(id))?.focus({ preventScroll: true });
  };
  useEffect(() => (led !== null && scroller.current !== null ? holdAt(scroller.current, led) : undefined), [led]);
  const unfold = () => {
    const first = items.length;
    flushSync(() => standing.unfold());
    const next = standing.getState().items[first];
    if (next !== undefined) cardOf(next.item.id)?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true }); // the line that was pressed is gone
  };

  return (
    <div ref={scroller} data-inbox-list="" className={`min-h-0 min-w-0 flex-1 overflow-y-auto px-4 pb-10 ${hidden ? 'hidden' : ''}`}>
      <div className="mx-auto flex w-full max-w-[760px] min-w-0 flex-col">
        {kind !== 'messages' && (
          <>
            {items.length > 0 && <Heading words={INBOX.waits} note={waiting > 0 ? String(waiting) : ''} />}
            {items.length > 0 && (
              <ul className="m-0 flex list-none flex-col gap-2 p-0">
                {items.map(({ item, settled }) => (
                  <WaitingCard key={item.id} item={item} settled={settled} project={nameOf?.(item.project) ?? null} />
                ))}
              </ul>
            )}
            {folded > 0 && (
              <button type="button" data-inbox-more="" onClick={unfold} className="mt-1 flex h-7 items-center self-start rounded-sm px-2 text-ui-sm text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2">
                {INBOX.moreTasks(folded)}
              </button>
            )}
            {kind === 'all' && noTasks && <Note>{INBOX.unreadTasks}</Note>}
            {away.map(({ mac, n }) => (
              <Note key={mac}>{INBOX.away(n, mac)}</Note>
            ))}
            {!known && <Note>{INBOX.reading}</Note>}
            {kind === 'questions' && known && items.length === 0 && <Nothing>{INBOX.noQuestions}</Nothing>}
          </>
        )}
        {kind !== 'questions' && <Told key={ids === null ? '' : [...ids].sort().join('\n')} scroller={scroller} ids={ids} alone={kind === 'messages'} settled={kind === 'all' && known && waiting === 0 && !noTasks && away.length === 0} nameOf={nameOf} placeOf={placeOf} askedIn={askedIn} onAnswer={kind === 'all' ? answer : onLead} />}
      </div>
    </div>
  );
}

const cardIn = (list: HTMLElement | null, id: string) => [...(list?.querySelectorAll<HTMLElement>('[data-inbox-item]') ?? [])].find((each) => each.dataset.inboxItem === id);
/** Where a question's card is answered; null until its sheet is read. */
const fieldOf = (card: HTMLElement | undefined) => card?.querySelector<HTMLElement>('[data-sheet-question], [data-ask] :is([role="radio"], [role="checkbox"], textarea)') ?? null;

const SETTLING_MS = 3_000;
/** Keeps a card at the top of a list just opened while the cards over it are read and grow, until the person does something of their own. */
function holdAt(list: HTMLElement, id: string): () => void {
  let entered = false;
  const size = new ResizeObserver(() => {
    const card = cardIn(list, id);
    card?.scrollIntoView({ block: 'start' });
    const field = entered ? null : fieldOf(card);
    entered ||= field !== null;
    field?.focus({ preventScroll: true });
  });
  const acts = ['wheel', 'pointerdown', 'keydown'] as const;
  const stop = () => {
    size.disconnect();
    clearTimeout(timer);
    for (const act of acts) window.removeEventListener(act, stop, true);
  };
  const timer = setTimeout(stop, SETTLING_MS);
  for (const act of acts) window.addEventListener(act, stop, { capture: true, passive: true });
  size.observe(list.firstElementChild!);
  return stop;
}

const Heading = ({ words, note }: { words: string; note: string }) => (
  <h3 className="m-0 flex items-baseline gap-1.5 pt-5 pb-2 text-ui-sm font-semibold text-fg-muted">
    {words} <span className="font-normal text-fg-faint tabular-nums">{note}</span>
  </h3>
);
const Note = ({ children }: { children: ReactNode }) => <p className="m-0 pt-3 text-ui-sm text-fg-muted">{children}</p>;
const Nothing = ({ children }: { children: ReactNode }) => <p className="m-0 px-2 pt-10 pb-6 text-center text-fg-muted">{children}</p>;

interface ToldProps {
  scroller: RefObject<HTMLDivElement | null>;
  ids: readonly string[] | null;
  alone: boolean; // the list shows messages and nothing else
  settled: boolean; // nothing waits above
  nameOf: Props['nameOf'];
  placeOf: Props['placeOf'];
  askedIn(session: AppSessionId, message: FiledMessage): string | null; // the waiting item that asks what a message told
  onAnswer(item: string): void;
}

/** What the sessions said: the unread whole, then those read, one line each. */
function Told({ scroller, ids, alone, settled, nameOf, placeOf, askedIn, onAnswer }: ToldProps) {
  const [list] = useState(() => openMessages(ids));
  const { unread, read, more, loading, trouble } = useStore(list);
  const count = useInboxMessages((s) => unreadIn(ids === null ? s.projects : (s.projects ?? []).filter((project) => ids.includes(project.id))));
  const lost = useInboxMessages((s) => s.trouble);
  const covered = useLayout((s) => s.overviewOpen || s.settings !== null);
  const shown = useShown();
  useEffect(() => (shown ? list.hold() : undefined), [shown, list]);
  const all = useMemo(() => (unread === null ? null : [...unread, ...(read ?? [])]), [unread, read]);
  useSeen(scroller, all, list.seen, covered || !shown);
  const now = useNow();
  const row = (message: FiledMessage, whole: boolean) => <Line key={message.id} message={message} whole={whole} now={now} project={nameOf?.(placeOf(message.project)) ?? null} alone={alone} askedIn={askedIn} onAnswer={onAnswer} />;
  return (
    <>
      {settled && !lost && !trouble && count === 0 && unread !== null && !unread.some((message) => message.unread) && <Nothing>{INBOX.nothing}</Nothing>}
      {(all?.length ?? 0) > 0 && !alone && <Heading words={INBOX.messages} note={count > 0 ? INBOX.unreadNote(count) : ''} />}
      {(lost || trouble) && <Note>{INBOX.unreadMessages}</Note>}
      {alone && !lost && !trouble && all?.length === 0 && <Nothing>{INBOX.noMessages}</Nothing>}
      {all !== null && all.length > 0 && (
        <ol data-inbox-messages="" className="m-0 flex list-none flex-col p-0">
          {unread!.map((message) => row(message, true))}
          {read?.map((message) => row(message, false))}
        </ol>
      )}
      {more && <Older root={scroller} loading={loading} alone={!trouble} onOlder={list.older} />}
    </>
  );
}

function Line({ message, whole, now, project, alone, askedIn, onAnswer }: { message: FiledMessage; whole: boolean; now: number; project: string | null } & Pick<ToldProps, 'alone' | 'askedIn' | 'onAnswer'>) {
  const [unknown, setUnknown] = useState(false);
  const { app, title } = message.session;
  const id = app === null ? null : ((isAddress(app) ? app : addressOf(ipc.localMachine, app)) as AppSessionId);
  const asks = id === null ? null : askedIn(id, message);
  return (
    <Teller.Provider value={id}>
      <Message
        message={message}
        whole={whole}
        when={(at) => ageOf(at, now)}
        replies={inboxReplies}
        openTitle={INBOX.openSession(title || INBOX.session)}
        onOpenSession={() => (id === null ? setUnknown(true) : openSessionTab(id))}
        beside={project !== null && <span className="min-w-0 shrink-[2] truncate text-ui-sm text-fg-faint">{project}</span>}
        note={unknown ? INBOX.noRecord : undefined}
        fileLink={id === null ? null : FileLink}
        asked={asks !== null && !alone}
        foot={
          message.open === null ? null : asks !== null ? (
            <button type="button" onClick={() => onAnswer(asks)} className="mt-1.5 rounded-sm text-ui-sm text-accent underline-offset-2 outline-accent hover:underline focus-visible:outline-2">
              {alone ? INBOX.answerThere : INBOX.answerAbove}
            </button>
          ) : (
            <p className="m-0 mt-1.5 text-ui-sm text-fg-muted">{INBOX.stillOpen}</p>
          )
        }
      />
    </Teller.Provider>
  );
}

/** Older messages come as the list's end comes near; the button is the same for the keyboard, and after a read that failed (`alone` false), which
 * is not tried again and again. */
function Older({ root, loading, alone, onOlder }: { root: RefObject<HTMLDivElement | null>; loading: boolean; alone: boolean; onOlder(): void }) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (loading || !alone || end.current === null) return;
    const observer = new IntersectionObserver(([entry]) => entry?.isIntersecting === true && onOlder(), { root: root.current, rootMargin: '600px' });
    observer.observe(end.current);
    return () => observer.disconnect();
  }, [root, loading, alone, onOlder]);
  return (
    <div ref={end} className="flex justify-center py-4">
      <button type="button" disabled={loading} onClick={onOlder} className="flex h-7 items-center rounded-sm px-2 text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2 disabled:text-fg-faint">
        {INBOX.older}
      </button>
    </div>
  );
}
