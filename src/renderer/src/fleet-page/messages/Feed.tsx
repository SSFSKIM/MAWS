// The messages of one project, or of all: the unread whole, then one line for what members of teams said, which opens in
// place, then those read, one line each. The two parts are two lists (../../inbox/messages-store.ts), each parted before it
// is paged, so members, however much they say, stand before nobody. "Mark all read" marks what is drawn: members' only
// while their line is open.
import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useStore } from 'zustand';
import type { AppSessionId } from '@shared/graph/ids';
import type { FiledMessage } from '@shared/messages/model';
import { addressOf, isAddress } from '@shared/machine/address';
import { useShown } from '../../app/shown';
import { useNow } from '../../app/use-now';
import { INBOX } from '../../inbox/copy';
import { FileLink, Teller } from '../../inbox/FileLink';
import { inboxReplies, openMessages, readAllMessages, useInboxMessages, type MessageList } from '../../inbox/messages-store';
import { useInboxWaiting } from '../../inbox/waiting';
import { ipc } from '../../ipc/client';
import { Message } from '../../messages/Message';
import { useSeen } from '../../messages/use-seen';
import { openSessionTab } from '../../projects/open';
import { useLayout } from '../../stores/layout';
import { ageOf } from '../../task-board/words';
import { ChevronDownIcon } from '../../ui/icons';
import { BackTo, Nothing } from '../TwoPane';

const QUIET = 'flex h-7 shrink-0 items-center rounded-sm px-2 text-ui whitespace-nowrap text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2 disabled:text-fg-faint disabled:hover:bg-transparent';

interface Drawing {
  scroller: RefObject<HTMLDivElement | null>;
  nameOf: ((place: string) => string) | null; // a message's project, where the list holds several
  led: string | null; // the message an open led to, drawn whole
  onAsked(item: string): void; // to the question a message told of, by the waiting item's id
}
interface Props extends Omit<Drawing, 'scroller'> {
  title: string;
  ids: readonly string[] | null; // the places the messages are of; null, every one
  unread: number;
  inside: number; // the unread of members of teams
  members: readonly AppSessionId[];
  onProjects(): void;
}

export function Feed({ title, ids, unread, inside, members, onProjects, ...drawing }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const [opened, setOpened] = useState(false);
  const [own] = useState(() => openMessages(ids, { sessions: members, listed: false }));
  useEffect(() => own.among({ sessions: members, listed: false }), [own, members]);
  const lost = useInboxMessages((s) => s.trouble);
  const { unread: first, read, trouble } = useStore(own);
  const empty = first?.length === 0 && read?.length === 0;
  const teams = members.length > 0;
  const open = teams && opened;
  const drawn = { ...drawing, scroller };

  // the message an open led to that is not among the others' is a member's
  const { led } = drawing;
  const sought = useRef<string | null>(null);
  useEffect(() => {
    if (led === null || sought.current === led || read === null || !teams) return;
    sought.current = led;
    if (![...(first ?? []), ...read].some(({ id }) => id === led)) setOpened(true);
  }, [led, first, read, teams]);

  return (
    <section aria-label={title} data-messages="" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="mx-auto flex h-11 w-full max-w-(--measure) shrink-0 items-center gap-3 px-4">
        <BackTo list={title} onClick={onProjects} />
        <button type="button" disabled={unread + (open ? inside : 0) === 0} onClick={() => readAllMessages(ids, open ? null : { sessions: members, listed: false })} className={`-mr-2 ml-auto ${QUIET}`}>
          {INBOX.readAll}
        </button>
      </div>
      <div ref={scroller} className="min-h-0 min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-(--measure) min-w-0 flex-col px-4 pb-10">
          {(lost || trouble) && <Note>{INBOX.unreadMessages}</Note>}
          {!lost && !trouble && empty && !teams && <Nothing>{INBOX.noMessages}</Nothing>}
          <Told {...drawn} list={own}>
            {teams && (
              <div data-messages-inside={open ? 'open' : ''} className={`my-2 min-w-0 ${open ? 'rounded-lg border border-border px-3' : ''}`}>
                <button type="button" aria-expanded={open} onClick={() => setOpened(!open)} className={`flex h-9 w-full items-center gap-1.5 rounded-sm text-left text-ui text-fg-muted outline-accent hover:text-fg focus-visible:outline-2 ${open ? '' : '-ml-1'}`}>
                  <ChevronDownIcon className={`size-3.5 shrink-0 text-fg-faint transition-transform motion-reduce:transition-none ${open ? '' : '-rotate-90'}`} />
                  {inside > 0 ? INBOX.inside(inside) : INBOX.insideRead}
                </button>
                {open && <Inside {...drawn} ids={ids} members={members} unread={inside} />}
              </div>
            )}
          </Told>
        </div>
      </div>
    </section>
  );
}

/** What members of teams said, in its own place: the read ones once they are asked for, or where there is nothing else. */
function Inside({ ids, members, unread, ...drawn }: Drawing & { ids: Props['ids']; members: Props['members']; unread: number }) {
  const [list] = useState(() => openMessages(ids, { sessions: members, listed: true }));
  useEffect(() => list.among({ sessions: members, listed: true }), [list, members]);
  const [earlier, setEarlier] = useState(unread === 0);
  const { read, unread: first, trouble } = useStore(list);
  return (
    <>
      {trouble && <Note>{INBOX.unreadMessages}</Note>}
      <Told {...drawn} list={list} earlier={earlier} />
      {earlier && first?.length === 0 && read?.length === 0 && <Note>{INBOX.noMessages}</Note>}
      {!earlier && read !== null && read.length > 0 && <button type="button" onClick={() => setEarlier(true)} className={`my-2 -ml-2 ${QUIET}`}>{INBOX.earlier}</button>}
    </>
  );
}

const Note = ({ children }: { children: ReactNode }) => <p className="m-0 py-3 text-ui-sm text-fg-muted">{children}</p>;

/** One list: the unread, `children` once all of them are here, and with `earlier` those read. */
function Told({ list, earlier, children, ...drawn }: Drawing & { list: MessageList; earlier?: boolean; children?: ReactNode }) {
  const { led, scroller } = drawn;
  const { unread, read, more, loading, trouble } = useStore(list);
  const covered = useLayout((s) => s.settings !== null);
  const shown = useShown();
  useEffect(() => (shown ? list.hold() : undefined), [shown, list]);
  const reads = earlier !== false;
  const all = useMemo(() => (unread === null ? null : [...unread, ...((reads && read) || [])]), [unread, read, reads]);
  useSeen(scroller, all, list.seen, covered || !shown);
  const now = useNow();
  // to the message an open led to, once: what is read later moves nothing
  const arrived = useRef<string | null>(null);
  useEffect(() => {
    if (led === null || arrived.current === led || all?.some(({ id }) => id === led) !== true) return;
    arrived.current = led;
    [...(scroller.current?.querySelectorAll<HTMLElement>('[data-message]') ?? [])].find((line) => line.dataset.message === led)?.scrollIntoView({ block: 'start' });
  }, [led, all, scroller]);
  const lines = (messages: readonly FiledMessage[], whole: boolean) =>
    messages.length > 0 && <ol className="m-0 flex list-none flex-col p-0">{messages.map((message) => <Line key={message.id} message={message} whole={whole || message.id === led} now={now} {...drawn} />)}</ol>;
  const older = (by: 'itself' | 'press') => <Older root={scroller} loading={loading} alone={by === 'itself' && !trouble} onOlder={list.older} />;
  if (unread === null) return children;
  return (
    <>
      {lines(unread, true)}
      {more && read === null && older('itself')}
      {children}
      {reads && read !== null && lines(read, false)}
      {more && reads && read !== null && older(earlier === undefined ? 'itself' : 'press')}
    </>
  );
}

function Line({ message, whole, now, nameOf, onAsked }: Drawing & { message: FiledMessage; whole: boolean; now: number }) {
  const [unknown, setUnknown] = useState(false);
  const { app, title } = message.session;
  const id = app === null ? null : ((isAddress(app) ? app : addressOf(ipc.localMachine, app)) as AppSessionId);
  const asks = useInboxWaiting((s) => (id === null || message.open === null ? null : askedIn(s.items, id, message)));
  return (
    <Teller.Provider value={id}>
      <Message
        message={message}
        whole={whole}
        when={(at) => ageOf(at, now)}
        replies={inboxReplies}
        openTitle={INBOX.openSession(title || INBOX.session)}
        onOpenSession={() => (id === null ? setUnknown(true) : openSessionTab(id))}
        beside={nameOf !== null && <span className="min-w-0 shrink-[2] truncate text-ui-sm text-fg-faint">{nameOf(message.project)}</span>}
        note={unknown ? INBOX.noRecord : undefined}
        fileLink={id === null ? null : FileLink}
        foot={
          message.open === null ? null : asks !== null ? (
            <button type="button" onClick={() => onAsked(asks)} className="mt-1.5 rounded-sm text-ui-sm text-accent underline-offset-2 outline-accent hover:underline focus-visible:outline-2">
              {INBOX.answerThere}
            </button>
          ) : (
            <p className="m-0 mt-1.5 text-ui-sm text-fg-muted">{INBOX.stillOpen}</p>
          )
        }
      />
    </Teller.Provider>
  );
}

/** The waiting item that asks what a message told: a question on a sheet by its session; any other by its words too, since the message names no request. */
const askedIn = (items: ReturnType<typeof useInboxWaiting.getState>['items'], session: AppSessionId, { open, text }: FiledMessage): string | null =>
  items.find((item) => item.session === session && (item.kind === 'questions' ? open === 'sheet' : item.kind === 'ask' && item.asks !== null && open === 'session' && text.includes(item.asks.questions[0]!.question)))?.id ?? null;

/** Older messages come as the list's end comes near; the button is the same for the keyboard, and where they do not come of themselves (`alone` false), as
 * after a read that failed. */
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
      <button type="button" disabled={loading} onClick={onOlder} className={QUIET}>
        {INBOX.older}
      </button>
    </div>
  );
}
