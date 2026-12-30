// What the session said that the person has not read, whole: its messages, from the same list the Messages part draws, so
// each is read once its end was on screen by that list's rule; and an answer to them, which no message tells and only
// opening the session reads. With none, its last message. A question that still waits on its sheet is drawn there, in
// `children`, and its end is after it once that sheet (`sheet`, by its session) is. This Mac's list alone: of another Mac's session it says that its messages are not
// here, and draws what its conversation gives.
import { useEffect, useMemo, useState, type ReactNode, type RefObject } from 'react';
import { useStore } from 'zustand';
import { machineOf } from '@shared/machine/address';
import type { FiledMessage } from '@shared/messages/model';
import { plainLine } from '@shared/owner/plain-line';
import { previewLine } from '@shared/owner/preview';
import { useMachineMark } from '../../app/machine-mark';
import { useShown } from '../../app/shown';
import { useNow } from '../../app/use-now';
import { FileLink, Teller } from '../../inbox/FileLink';
import { openMessages, useInboxMessages } from '../../inbox/messages-store';
import { ipc } from '../../ipc/client';
import { useSeen } from '../../messages/use-seen';
import { STATUS } from '../../projects/copy';
import { useLine } from '../../projects/session-words';
import { useUnread } from '../../projects/unread';
import { useLayout } from '../../stores/layout';
import { lastLineOf } from '../../sessions/told'; // RW10 G3
import { useSessions } from '../../stores/sessions';
import { ageOf, fullOf } from '../../task-board/words';
import { PlainMessage } from '../../transcript/view/markdown/PlainMessage';
import type { Listing } from '../../triage/places';
import { QuietSpinner } from '../../ui/spinner';
import { Older } from '../messages/Older';
import { SIDE } from './copy';
import { Part } from './Part';

const LAST_MAX = 600;
const SETTLE_MS = 150; // going down the rows by the arrows asks for no list of those passed over
/** Whether it is a question its sheet is there for; while no sheet is drawn it is held to be, so none is drawn twice as one comes. */
const onSheet = ({ open, session }: FiledMessage, sheet: string | null): boolean => open === 'sheet' && (sheet === null || session.id === sheet);
interface Told { id: string; at: string; text: string; choices: readonly string[]; journal: boolean }

export function Said({ listing, scroller, sheet, children }: { listing: Listing; scroller: RefObject<HTMLDivElement | null>; sheet: string | null; children: ReactNode }) {
  const { id, placed, running } = listing;
  const local = machineOf(id) === ipc.localMachine;
  const mac = useMachineMark(id);
  const [list] = useState(() => openMessages(null, { sessions: [id], listed: true }));
  const { unread: listed, read, more, loading, trouble } = useStore(list);
  const shown = useShown();
  const covered = useLayout((s) => s.settings !== null);
  useEffect(() => {
    if (!local || !shown) return;
    let release = () => {};
    const timer = setTimeout(() => (release = list.hold()), SETTLE_MS);
    return () => {
      clearTimeout(timer);
      release();
    };
  }, [local, shown, list]);
  // the ends there are to see: those of the sheet's questions come with it
  const ends = useMemo(() => listed?.filter(({ open }) => open !== 'sheet' || sheet !== null) ?? null, [listed, sheet]);
  useSeen(scroller, local ? ends : null, list.seen, covered || !shown);
  const owed = useInboxMessages((s) => (local ? (s.sessions.get(id) ?? 0) : 0));
  const heard = useUnread(id, running);
  const last = useSessions((s) => lastLineOf(s, id));
  const now = useNow();

  const told = useMemo((): Told[] => {
    if (local && listed === null && !trouble) return []; // on its way: what the conversation gives would be drawn twice
    const all: Told[] = (listed ?? []).flatMap((message) => (onSheet(message, sheet) ? [] : [{ id: message.id, at: message.at, text: message.text, choices: message.choices, journal: true }]));
    // most messages its conversation gives are the list's own again
    const known = [...(listed ?? []), ...(read ?? [])].map(({ text }) => text.trim());
    for (const said of heard.status === 'read' ? heard.said : []) if (!known.some((text) => said.text.startsWith(text))) all.push({ ...said, choices: [], journal: false });
    return all.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  }, [local, listed, read, trouble, heard, sheet]);
  const waiting = local && sheet !== null ? (listed ?? []).filter((message) => onSheet(message, sheet)) : [];
  const reading = heard.status === 'reading' || (local && listed === null && !trouble && (owed > 0 || heard.status === 'read'));
  return (
    <Teller.Provider value={id}>
      {!local && told.length === 0 && !reading && heard.status !== 'failed' && last === null && <Note>{SIDE.elsewhere(mac.name)}</Note>}
      {local && trouble && listed === null && <Note>{SIDE.unlisted}</Note>}
      {told.length > 0 && (
        <Part title={SIDE.messages} beside={told.length}>
          <div data-unread="" className="divide-y divide-border">
            {told.map((message) => (
              <article key={message.id} className="min-w-0 py-2.5 first:pt-0 last:pb-0">
                <time dateTime={message.at} title={fullOf(message.at)} className="block pb-1 text-ui-sm text-fg-faint">{SIDE.ago(ageOf(message.at, now))}</time>
                <Text text={message.text} />
                {message.choices.length > 0 && <ul className="m-0 mt-2 flex list-disc flex-col gap-1 pl-5 marker:text-fg-faint">{message.choices.map((choice, i) => <li key={i}>{choice}</li>)}</ul>}
                {message.journal && <span data-message-end={message.id} aria-hidden className="block h-px" />}
              </article>
            ))}
          </div>
        </Part>
      )}
      {local && more && read === null && <Older root={scroller} loading={loading} alone={!trouble} onOlder={list.older} />}
      {reading && <p className="m-0"><QuietSpinner label={STATUS.reading} /></p>}
      {heard.status === 'read' && heard.more && <Note>{STATUS.more}</Note>}
      {heard.status === 'failed' && last === null && <Note>{STATUS.unreadable}</Note>}
      {told.length === 0 && !reading && (read !== null && read.length > 0 ? (
        <Part title={SIDE.last} beside={SIDE.readAgo(ageOf(read[0]!.at, now))}><Text text={read[0]!.text} quiet /></Part>
      ) : (
        <Last listing={listing} last={last} waits={placed.why === 'blocked' || placed.why === 'error'} />
      ))}
      {heard.status === 'failed' && last !== null && <Note>{STATUS.more}</Note>}
      {children}
      {waiting.map((message) => <span key={message.id} data-message-end={message.id} aria-hidden className="block h-px shrink-0" />)}
    </Teller.Provider>
  );
}

const Note = ({ children }: { children: ReactNode }) => <p className="m-0 text-ui-sm text-fg-muted">{children}</p>;
const Text = ({ text, quiet = false }: { text: string; quiet?: boolean }) => (
  <div className={`transcript-answer min-w-0 text-prose [overflow-wrap:anywhere] ${quiet ? 'text-fg-muted' : 'text-fg'}`}><PlainMessage text={text} fileLink={FileLink} /></div>
);

/** The last thing it said in its conversation, in a line or two; what it waits with is said above already. */
function Last({ listing, last, waits }: { listing: Listing; last: string | null; waits: boolean }) {
  const line = useLine(listing);
  const words = last === null ? (waits ? null : line) : plainLine(previewLine(last, LAST_MAX) ?? last);
  return words === null ? null : <p className="m-0 text-prose text-fg-muted [overflow-wrap:anywhere]">{words}</p>;
}
