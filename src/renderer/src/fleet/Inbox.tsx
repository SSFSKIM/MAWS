// The message inbox (docs/doperpowers/specs/2026-12-06-fleet-view-fv4-fleet-and-inbox-design.md, G5 to G9; the
// composite's D5; R19's "a list of threads beside the open conversation, with a reply in place"): one list, newest
// first, each row a conversation with whether it is unread and whether an unread message of it asks something; and a
// conversation, opened at its first unread message, read messages above it folded to their first line, the owner's own
// replies in place with their fates, and the composer.
import { useEffect, useRef, useState, type RefObject } from 'react';
import { marksForAll, marksToWrite, type Conversation, type InboxMessage, type KeptReply } from '@shared/fleet/inbox';
import { replyLine, replyTextRefusal } from '@shared/fleet/lines';
import type { FleetPress } from '@shared/fleet/parts';
import { replyStanding } from '@shared/fleet/standing';
import { behindOf, fleetSessions } from '@shared/fleet/view';
import { formatDateTime } from '@shared/app/date-format';
import { useFleet } from './context';
import { ageOf, agoOf, FLEET, noAnswerYet, replyWords } from './copy';
import { MessageText } from './MessageText';
import { BUTTON, LeadLink, TEXT_BUTTON, useReadings } from './parts';

/** How long after a `waking` receipt with no later word the line says so: two of the machine's state reads (D12). */
export const WAKING_AGES_MS = 10 * 60_000;

/** A message's first line as plain words, for a folded message and an inbox row. */
export function firstLine(message: Pick<InboxMessage, 'text' | 'stub'>): string {
  if (message.text === null) return message.stub?.title ?? '';
  const line = message.text.split('\n').map((l) => l.trim()).find((l) => l !== '' && !/^(```|---|\*\*\*|___)/.test(l)) ?? '';
  return line.replace(/^(#{1,6}\s+|>\s*|[-*+]\s+|\d+\.\s+)+/, '').replace(/[*_`]+/g, '').trim();
}

const keyOf = (machine: string, session: string) => `${machine}\n${session}`;

/** The conversations a channel's present members hold, on every Mac; every one where no channel is named. */
function useConversations(channel: string | null): Conversation[] {
  const { fleet, inbox } = useReadings();
  if (channel === null) return inbox;
  const members = new Set((fleet.channels.find((c) => c.id === channel)?.threads ?? []).map((t) => keyOf(t.machine.ref, t.session)));
  return inbox.filter((c) => members.has(keyOf(c.machine.ref, c.session)));
}

export function Inbox({ channel, open, wide }: { channel: string | null; open: { machine: string; session: string } | null; wide: boolean }) {
  const conversations = useConversations(channel);
  const { inbox } = useReadings();
  const opened = open === null ? null : (inbox.find((c) => c.machine.ref === open.machine && c.session === open.session) ?? null);
  const list = <InboxList conversations={conversations} channel={channel} current={open} />;
  const conversation = open === null ? null : opened === null ? <p data-testid="no-conversation" className="m-0 px-4 py-6 text-fg-muted">{FLEET.noConversation}</p> : <ConversationView key={opened.key} conversation={opened} />;
  if (!wide) return conversation ?? list;
  return (
    <div data-fleet-inbox="wide" className="flex h-full min-h-0">
      <div className="w-[340px] flex-none overflow-y-auto border-r border-border">{list}</div>
      <div className="min-w-0 flex-1">{conversation}</div>
    </div>
  );
}

function InboxList({ conversations, channel, current }: { conversations: Conversation[]; channel: string | null; current: { machine: string; session: string } | null }) {
  const { data, host } = useFleet();
  const { fleet } = useReadings();
  const [menu, setMenu] = useState(false);
  const name = channel === null ? null : (fleet.channels.find((c) => c.id === channel)?.name ?? null);
  const markAll = () => {
    setMenu(false);
    for (const mark of marksForAll(conversations)) void host.mark(mark.machine, { project: mark.project, writer: mark.writer }, mark.seq);
  };
  const privates = data.parts.flatMap((part) => (part.sort === 'store' && part.copy.message.private > 0 ? [{ machine: part.machine, count: part.copy.message.private }] : []));
  return (
    <section data-fleet-inbox-list="" className="flex flex-col">
      <header className="relative flex items-center gap-2 border-b border-border px-4 py-2">
        {name !== null ? (
          <span className="min-w-0 flex-1 truncate text-fg-muted">
            {FLEET.cutTo('Messages', name)} ·{' '}
            <LeadLink lead={{ to: 'messages', channel: null }} className="text-accent underline underline-offset-2">
              {FLEET.allMessages}
            </LeadLink>
          </span>
        ) : (
          <span className="flex-1" />
        )}
        <button type="button" aria-label={FLEET.inboxMenu} aria-expanded={menu} onClick={() => setMenu(!menu)} className={TEXT_BUTTON}>
          ⋯
        </button>
        {menu && (
          <div role="menu" className="absolute top-full right-2 z-10 rounded-md border border-border-strong bg-bg-overlay p-1 shadow-float">
            <button type="button" role="menuitem" onClick={markAll} className="flex min-h-8 w-full items-center rounded-sm px-2.5 text-left hover:bg-bg-hover pointer-coarse:min-h-11">
              {FLEET.markAllRead}
            </button>
          </div>
        )}
      </header>
      {conversations.length === 0 && <p className="m-0 px-4 py-6 text-fg-muted">{FLEET.noMessages}</p>}
      <ul className="m-0 flex flex-col p-0">
        {conversations.map((c) => (
          <InboxRow key={c.key} conversation={c} current={current !== null && current.machine === c.machine.ref && current.session === c.session} />
        ))}
      </ul>
      {privates.map(({ machine, count }) => (
        <p key={machine.ref} className="m-0 px-4 pt-3 text-ui-sm text-fg-muted">
          {FLEET.privateMessages(count, machine.name)}
        </p>
      ))}
    </section>
  );
}

function InboxRow({ conversation: c, current }: { conversation: Conversation; current: boolean }) {
  const { data } = useFleet();
  const newest = c.messages.at(-1);
  const unread = c.unread > 0;
  return (
    <li data-fleet-conversation={c.name} data-fleet-unread={unread ? '' : undefined} className={`list-none ${current ? 'bg-bg-active' : ''}`}>
      <LeadLink lead={{ to: 'conversation', machine: c.machine.ref, session: c.session }} className="flex flex-col gap-0.5 px-4 py-2.5 outline-accent hover:bg-bg-hover focus-visible:outline-2">
        <span className="flex items-baseline gap-2">
          <span aria-hidden className={`inline-block size-1.5 flex-none rounded-full ${unread ? 'bg-accent' : 'bg-transparent'}`} />
          <span className={`min-w-0 truncate ${unread ? 'font-semibold text-fg' : 'text-fg'}`}>{c.name}</span>
          {c.record?.lane === 'B' ? <span className="flex-none text-ui-sm text-fg-faint">{FLEET.mawsRuns}</span> : c.record?.state === 'stopped' && <span className="flex-none text-ui-sm text-fg-faint">stopped</span>}
          <span className="ml-auto flex-none text-ui-sm text-fg-faint">{c.newest === '' ? '' : ageOf(c.newest, data.now)}</span>
        </span>
        <span className="min-w-0 truncate pl-3.5 text-fg-muted">
          {c.needsYou && <span className="text-accent">{FLEET.needsYou} · </span>}
          {newest === undefined ? '' : firstLine(newest)}
        </span>
      </LeadLink>
    </li>
  );
}

/** One of the owner's replies as drawn: its words (the store's kept entry, else the press's lines), its time, and the
 * press whose fate it carries where the page holds one. */
type ReplyEntry = { at: string; key: string; text: string | null; press: FleetPress | null; kept: boolean };
type Entry = { is: 'message'; at: string; message: InboxMessage } | { is: 'reply'; at: string; reply: ReplyEntry };

/** The words a press's lines hold for `session`, where they are a reply's. */
function pressWords(press: FleetPress): { session: string; text: string } | null {
  const line = press.lines?.length === 1 ? (press.lines[0] as { session?: unknown; text?: unknown }) : null;
  return line !== null && typeof line.session === 'string' && typeof line.text === 'string' ? { session: line.session, text: line.text } : null;
}

function repliesOf(conversation: Conversation, presses: readonly FleetPress[], now: number): ReplyEntry[] {
  const ids = new Set(conversation.messages.map((m) => m.id));
  const mine = presses.filter((p) => p.kind === 'message' && p.machine === conversation.machine.ref && (pressWords(p)?.session === conversation.session || (p.record !== null && ids.has(p.record))));
  const kept = new Map<string, KeptReply>(conversation.replies.map((r) => [r.key, r]));
  // a kept reply names its press's key: its fate is that press's wherever the press's lines and anchor have gone
  const byKey = (key: string) => presses.find((p) => p.kind === 'message' && p.machine === conversation.machine.ref && p.key === key) ?? null;
  const out: ReplyEntry[] = conversation.replies.map((r) => ({ at: r.at, key: r.key, text: r.text, press: byKey(r.key), kept: true }));
  for (const press of mine) {
    if (kept.has(press.key)) continue;
    const at = press.recorded ?? ('at' in press.standing ? press.standing.at : new Date(now).toISOString());
    out.push({ at, key: press.key, text: pressWords(press)?.text ?? null, press, kept: false });
  }
  return out;
}

export function ConversationView({ conversation: c }: { conversation: Conversation }) {
  const { data, presses, host } = useFleet();
  const scroller = useRef<HTMLDivElement>(null);
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set());
  // G6 folds the messages read before this visit; one read while it is on screen stays open under the owner's eyes
  const [readBefore] = useState<ReadonlySet<string>>(() => new Set(c.messages.filter((m) => !m.unread).map((m) => m.id)));
  const replies = repliesOf(c, presses, data.now);
  const entries: Entry[] = [...c.messages.map((message): Entry => ({ is: 'message', at: message.at, message })), ...replies.map((reply): Entry => ({ is: 'reply', at: reply.at, reply }))].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const firstUnread = c.messages.find((m) => m.unread)?.id ?? null;
  useSeen(c, scroller);
  // Opened at its first unread message, once
  useEffect(() => {
    const first = scroller.current?.querySelector('[data-fleet-first-unread]');
    if (first instanceof HTMLElement) first.scrollIntoView({ block: 'start' });
    else scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, []);
  const behind = behindOf(c.part, data.now);
  const record = c.record;
  const head = [
    c.project,
    record === null ? null : `${record.state === 'stopped' ? 'stopped' : record.state} on ${c.machine.name}`,
    behind === null || behind === '' ? null : `copy from ${agoOf(behind, data.now)}`,
  ].filter((part): part is string => part !== null);
  return (
    <section data-fleet-conversation-page={c.name} className="flex h-full min-h-0 flex-col">
      <p className="m-0 flex-none border-b border-border px-4 py-2 text-ui-sm text-fg-muted">{head.join(' · ')}</p>
      <div ref={scroller} data-fleet-scroll="" className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        <ol className="m-0 flex flex-col gap-3 p-0">
          {entries.map((entry) =>
            entry.is === 'message' ? (
              <MessageEntry
                key={entry.message.id}
                message={entry.message}
                first={entry.message.id === firstUnread}
                folded={readBefore.has(entry.message.id) && !unfolded.has(entry.message.id)}
                onUnfold={() => setUnfolded(new Set([...unfolded, entry.message.id]))}
              />
            ) : (
              <ReplyView key={entry.reply.key} reply={entry.reply} conversation={c} />
            ),
          )}
        </ol>
      </div>
      <Composer conversation={c} />
      {host.openForeground !== undefined && (
        <button type="button" className={TEXT_BUTTON} onClick={() => host.openForeground?.(c.machine.ref, c.session)}>
          Open in foreground
        </button>
      )}
    </section>
  );
}

function MessageEntry({ message, first, folded, onUnfold }: { message: InboxMessage; first: boolean; folded: boolean; onUnfold(): void }) {
  const { data } = useFleet();
  return (
    <li data-fleet-message={message.id} data-fleet-read={message.unread ? undefined : ''} data-fleet-first-unread={first ? '' : undefined} className="flex list-none flex-col gap-1">
      <span className="flex items-baseline gap-2 text-ui-sm text-fg-faint">
        {message.unread && <span aria-hidden className="inline-block size-1.5 rounded-full bg-accent" />}
        <span>{agoOf(message.at, data.now)}</span>
      </span>
      {folded ? (
        <button type="button" onClick={onUnfold} className="truncate rounded-sm text-left text-fg-muted outline-accent hover:text-fg focus-visible:outline-2">
          {firstLine(message)}
        </button>
      ) : message.text === null ? (
        <div data-fleet-stub="" className="flex flex-col gap-1">
          <span className="font-medium">{message.stub?.title}</span>
          <span className="text-fg-muted">{FLEET.stub}</span>
        </div>
      ) : (
        <MessageText text={message.text} />
      )}
      {/* The message's end: a message is read once this has been on screen with the page visible and focused (G6) */}
      <span data-fleet-end={message.id} aria-hidden className="block h-px" />
    </li>
  );
}

/** Watches each message's end: seen once on screen while the page is visible and focused, and the marks moved as far as
 * G6 lets them, each stream's once a number. */
function useSeen(c: Conversation, scroller: RefObject<HTMLDivElement | null>) {
  const { host } = useFleet();
  const seen = useRef(new Set<string>());
  const onScreen = useRef(new Set<string>());
  // each stream's mark as the hub took it, and the one on its way: a write that failed leaves the first where it was, so
  // the next look writes it again
  const written = useRef(new Map<string, number>());
  const sending = useRef(new Map<string, number>());
  const latest = useRef(c);
  const marker = useRef(host);
  useEffect(() => {
    latest.current = c;
    marker.current = host;
  }, [c, host]);
  const write = useRef((machine: string, marks: ReturnType<typeof marksToWrite>) => {
    for (const mark of marks) {
      const name = `${mark.project}\n${mark.writer}`;
      if ((written.current.get(name) ?? 0) >= mark.seq || (sending.current.get(name) ?? 0) >= mark.seq) continue;
      sending.current.set(name, mark.seq);
      void marker.current.mark(machine, { project: mark.project, writer: mark.writer }, mark.seq).then((took) => {
        if (sending.current.get(name) === mark.seq) sending.current.delete(name);
        if (took) written.current.set(name, Math.max(written.current.get(name) ?? 0, mark.seq));
      });
    }
  });
  useEffect(() => {
    const root = scroller.current;
    if (root === null || typeof IntersectionObserver === 'undefined') return;
    const flush = () => {
      if (document.visibilityState !== 'visible' || !document.hasFocus()) return;
      for (const id of onScreen.current) seen.current.add(id);
      write.current(latest.current.machine.ref, marksToWrite(latest.current, seen.current));
    };
    const observer = new IntersectionObserver(
      (changes) => {
        for (const change of changes) {
          const id = (change.target as HTMLElement).dataset.fleetEnd;
          if (id === undefined) continue;
          if (change.isIntersecting) onScreen.current.add(id);
          else onScreen.current.delete(id);
        }
        flush();
      },
      { root },
    );
    const watch = () => root.querySelectorAll('[data-fleet-end]').forEach((end) => observer.observe(end));
    watch();
    const mutations = new MutationObserver(watch);
    mutations.observe(root, { childList: true, subtree: true });
    window.addEventListener('focus', flush);
    document.addEventListener('visibilitychange', flush);
    return () => {
      observer.disconnect();
      mutations.disconnect();
      window.removeEventListener('focus', flush);
      document.removeEventListener('visibilitychange', flush);
    };
  }, [scroller]);
  // A message newly arrived, or a mark the copy moved, is judged again by what is on screen now
  useEffect(() => {
    if (document.visibilityState !== 'visible' || !document.hasFocus()) return;
    write.current(c.machine.ref, marksToWrite(c, new Set([...seen.current, ...onScreen.current])));
  }, [c]);
}

function ReplyView({ reply, conversation: c }: { reply: ReplyEntry; conversation: Conversation }) {
  const { data, send, host, presses } = useFleet();
  const { inbox } = useReadings();
  const [said, setSaid] = useState<string | null>(null);
  const alias = c.record?.alias ?? c.name;
  const mac = c.machine.name;
  const standing = reply.press === null ? null : replyStanding(reply.press);
  let fate = standing === null ? null : replyWords(standing, { mac, alias });
  // Waking ages (G9): ten minutes on, with a fresh copy that holds the session not running and no later message
  if (standing?.is === 'answered' && standing.verdict.verdict === 'applied' && standing.verdict.delivery === 'waking') {
    const since = Date.parse(standing.at);
    const later = c.messages.some((m) => Date.parse(m.at) > since);
    if (data.now - since > WAKING_AGES_MS && behindOf(c.part, data.now) === null && c.record !== null && c.record.state === 'stopped' && !later) fate = noAnswerYet(alias);
  }
  // A new send needs evidence (G9): drawn under a thread, that thread now in one other session on that Mac, the words
  // held. Two or more other sessions of the thread prove no successor, so none is offered.
  const holding =
    standing?.is === 'machine-refused' && standing.refusal === 'not-theirs' && reply.text !== null && c.record?.thread != null
      ? fleetSessions(data.parts).filter((s) => s.machine.ref === c.machine.ref && s.thread === c.record!.thread && s.session !== c.session)
      : [];
  const moved = holding.length === 1 ? holding[0]! : null;
  // the new press once made: its key and whom it named, so its own fate is drawn here, its conversation or none
  const [resent, setResent] = useState<{ key: string; alias: string; sending: boolean } | null>(null);
  const sendHere = async () => {
    if (moved === null || reply.text === null || resent !== null) return;
    const key = host.newKey();
    const line = replyLine(key, moved.session, reply.text);
    if (line === null) return setSaid('that session cannot be named to its Mac');
    const anchor = inbox.find((other) => other.machine.ref === moved.machine.ref && other.session === moved.session)?.messages.at(-1)?.id ?? null;
    setResent({ key, alias: moved.alias, sending: true });
    const no = await send(moved.part, 'message', line, anchor);
    setResent(no === null ? { key, alias: moved.alias, sending: false } : null);
    setSaid(no);
  };
  const resentPress = resent === null ? null : (presses.find((p) => p.kind === 'message' && p.machine === c.machine.ref && p.key === resent.key) ?? null);
  const resentStanding = resentPress === null ? null : replyStanding(resentPress);
  return (
    <li data-fleet-reply={reply.key} data-fleet-reply-state={standing === null ? 'kept' : standing.is === 'answered' ? `${standing.verdict.verdict}${standing.verdict.verdict === 'applied' ? `-${standing.verdict.delivery}` : ''}` : standing.is} className="flex list-none flex-col items-end gap-1">
      <div className="max-w-[85%] rounded-2xl bg-bg-hover px-4 py-2 text-fg">
        {reply.text !== null ? <span className="whitespace-pre-wrap">{reply.text}</span> : <span className="text-fg-muted">{FLEET.youReplied(formatDateTime(Date.parse(reply.at)))}</span>}
      </div>
      {fate !== null && <p className="m-0 max-w-[85%] text-right text-ui-sm text-fg-muted">{fate}</p>}
      {standing?.is === 'waiting' && !standing.handed && reply.press !== null && (
        <button type="button" className={TEXT_BUTTON} onClick={() => host.cancel(reply.press!.machine, reply.press!.key)}>
          {FLEET.cancel}
        </button>
      )}
      {standing?.is === 'unknown' && reply.press !== null && (
        <button type="button" className={TEXT_BUTTON} onClick={() => host.again(reply.press!.machine, reply.press!.key)}>
          {FLEET.sendAgain}
        </button>
      )}
      {moved !== null && resent === null && (
        <button type="button" className={TEXT_BUTTON} onClick={() => void sendHere()}>
          {FLEET.sendHere(moved.alias)}
        </button>
      )}
      {resent !== null && (
        <p data-fleet-resent="" className="m-0 max-w-[85%] text-right text-ui-sm text-fg-muted">
          {`${FLEET.sentHere(resent.alias)} `}
          {resentStanding === null ? (resent.sending ? '' : FLEET.sentHereListed) : replyWords(resentStanding, { mac, alias: resent.alias })}
        </p>
      )}
      {resentStanding?.is === 'unknown' && resentPress !== null && (
        <button type="button" className={TEXT_BUTTON} onClick={() => host.again(resentPress.machine, resentPress.key)}>
          {FLEET.sendAgain}
        </button>
      )}
      {said !== null && <p role="alert" className="m-0 text-ui-sm text-danger">{FLEET.notSent(said)}</p>}
    </li>
  );
}

/** The reply being written: bound, when composing begins, to the machine, the session and the newest message then
 * shown; sending signs those whatever has arrived since (G8). What the door would refuse is refused before signing. */
function Composer({ conversation: c }: { conversation: Conversation }) {
  const { host, send, data } = useFleet();
  const draft = data.draft(c.machine.ref, c.session);
  const text = draft?.text ?? '';
  const [said, setSaid] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const refusal = replyTextRefusal(text);
  const alias = c.record?.alias ?? c.name;
  const write = (value: string) => {
    setSaid(null);
    if (value === '') return host.setDraft(c.machine.ref, c.session, null);
    host.setDraft(c.machine.ref, c.session, draft === null ? { machine: c.machine.ref, session: c.session, anchor: c.messages.at(-1)?.id ?? null, text: value } : { ...draft, text: value });
  };
  const submit = async () => {
    if (draft === null || refusal !== null || sending) return;
    const line = replyLine(host.newKey(), draft.session, draft.text);
    if (line === null) return setSaid('this conversation’s session cannot be named to its Mac');
    setSending(true);
    const no = await send(c.part, 'message', line, draft.anchor);
    setSending(false);
    if (no !== null) return setSaid(no);
    host.setDraft(c.machine.ref, c.session, null);
  };
  return (
    <form
      data-fleet-composer=""
      className="flex flex-none flex-col gap-1 border-t border-border px-4 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div className="flex items-end gap-2">
        <textarea aria-label={FLEET.replyTo(alias)} placeholder={FLEET.replyTo(alias)} value={text} rows={2} readOnly={sending} onChange={(event) => write(event.target.value)} className="min-h-11 min-w-0 flex-1 resize-y rounded-xl border border-border-strong bg-bg px-3 py-2 text-fg outline-accent focus-visible:outline-2" />
        <button type="submit" disabled={refusal !== null || sending} className={BUTTON}>
          {FLEET.send}
        </button>
      </div>
      {refusal === 'too-long' && <p role="alert" className="m-0 text-ui-sm text-danger">{FLEET.replyTooLong}</p>}
      {refusal === 'surrogate' && <p role="alert" className="m-0 text-ui-sm text-danger">{FLEET.replyBroken}</p>}
      {said !== null && <p role="alert" className="m-0 text-ui-sm text-danger">{FLEET.notSent(said)}</p>}
    </form>
  );
}
