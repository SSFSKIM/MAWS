// What each machine last stated of a session (RW6, contract X4; docs/doperpowers/specs/2026-12-27-rw6-operations-design.md,
// "What a machine states about a session"): the one place main holds it, and the only one that says what of it stands.
//
// It comes on four roads, which keep no order between them, so each is held as it last came and read together:
// - the session's own stream: where the conversation stands and the launch, an app session's in its status, a
//   terminal's from its bridge (`streamed`). They stand while the machine vouches for the view (its state `current`);
// - its `checkout` feed's `session.stated` (`fed`): whose the session is, and where an app session's conversation stands as
//   its transcript shows it, which is what counts while no stream vouches for one (a session its machine doesn't run);
// - the link's ledger names.
//
// Anything not shown is null, "not stated": an older machine, a field that is missing or doesn't read, a feed that ended,
// a lost connection. It is not a "no": a `standing` of null says nothing about what was so before. `last` keeps what the
// machine said last in this run, whatever stands now, for what this Mac may keep of the session while it can't be reached
// (../keep/): there a null is the machine's own.
//
// A statement can run ahead of what a window drew, so where the conversation stands *for a view* is `at`'s to say: only
// where the view was given the row the mark names. The statement is what this Mac saw, never the check itself: the machine
// compares it as it commits (the spec, "What is checked last, and by whom").
import { ConversationPointSchema } from '@shared/sessions/point';
import { SessionStatedSchema, type SessionStated, type Standing } from '@shared/sessions/stated';
import type { MachineRef } from '@shared/machine/ref';
import { STATED_CAPABILITY } from '../machines/remote/capabilities';
import type { RemoteLink } from '../machines/remote/link';

/** The mark of a conversation nothing has reached (point.ts, and sminos's sminos_point.py). */
const EMPTY = 'empty';

export type StatedConversation = {
  /** This branch of the conversation. */
  name: string;
  /** The last row that reached it; null while a turn runs or anything waits to enter. */
  mark: string | null;
};
export type Stated = {
  conversation: StatedConversation | null;
  /** The launch that acts on it now; null too where nothing runs. */
  launch: string | null;
  /** The name of the ledger its acts are kept in: its engine host's, or sminos's for a terminal's. */
  ledger: string | null;
  standing: Standing | null;
};

/** What the machine last said of a session. `waits`: a message may wait for it. `conversation`: null, nothing said of it. */
export type LastStated = { lane: 'A' | 'B'; standing: Standing | null; waits: boolean; conversation: StatedConversation | null };

/** What a stream says of a session. `conversation` as it came. */
export type Streamed = { lane: 'A' | 'B'; conversation: unknown; launch: string | null; current: boolean };

export interface StatedSessions {
  /** What stands now of what the machine stated, of the session its windows name `session`. */
  of(machine: MachineRef, session: string): Stated;
  /**
   * The conversation's point where a view of it stands: `given` answers whether a row (its uuid) was delivered to that
   * view, drawn or not, and with null whether none was. Null where the machine states no mark now, or one the view hasn't
   * reached.
   */
  at(machine: MachineRef, session: string, given: (row: string | null) => boolean): { name: string; mark: string } | null;
  /** What it last said, in this run, whatever stands now; null: it has not said whose the session is. */
  last(machine: MachineRef, session: string): LastStated | null;
  /** Where the conversation stands for a view, as `at`, by what was said last. */
  atLast(machine: MachineRef, session: string, given: (row: string | null) => boolean): { name: string; mark: string } | null;
  /** The machine's answer about a session nobody follows here (`endpoint.stated`): of `last` alone. */
  answered(machine: MachineRef, session: string, lane: 'A' | 'B', said: SessionStated): void;
  /** Told of each session of which the machine said something, the same or not. */
  onSaid(listener: (machine: MachineRef, session: string) => void): () => void;
  /** Told of each session whose `of` changed. */
  onChange(listener: (machine: MachineRef, session: string) => void): () => void;
  /** Its stream's word; null once it is let go. */
  streamed(machine: MachineRef, session: string, said: Streamed | null): void;
  /** Its feed's word, unread; null when the feed opens, pauses or ends. `lane`: a terminal's (A) or an app session's. */
  fed(machine: MachineRef, session: string, lane: 'A' | 'B', payload: unknown): void;
  stop(): void;
}

type Held = { stream: Streamed | null; feed: { lane: 'A' | 'B'; standing: Standing | null; conversation: unknown } | null; said: string };
const NOTHING: Stated = { conversation: null, launch: null, ledger: null, standing: null };

function conversationOf(value: unknown): StatedConversation | null {
  const read = ConversationPointSchema.safeParse(value);
  return read.success && read.data.name !== null ? { name: read.data.name, mark: read.data.mark } : null;
}

export function createStatedSessions(deps: { remote(machine: MachineRef): RemoteLink | null; log(line: string): void }): StatedSessions {
  const machines = new Map<MachineRef, { link: RemoteLink; sessions: Map<string, Held>; off(): void }>();
  const listeners = new Set<(machine: MachineRef, session: string) => void>();
  const saidListeners = new Set<(machine: MachineRef, session: string) => void>();
  const lasts = new Map<string, LastStated>(); // by machine and session
  const conversations = new Map<string, StatedConversation>(); // the last that stood
  const nameOf = (machine: MachineRef, session: string) => `${machine} ${session}`;

  function say(machine: MachineRef, session: string, lane: 'A' | 'B', said: SessionStated): void {
    lasts.set(nameOf(machine, session), { lane, standing: said.standing, waits: said.waits === true, conversation: null });
    const conversation = conversationOf(said.conversation);
    const name = nameOf(machine, session);
    if (conversation !== null && (machines.get(machine)?.sessions.get(session)?.stream ?? null) === null) conversations.set(name, conversation);
    for (const listener of [...saidListeners]) listener(machine, session);
  }

  function machineOf(link: RemoteLink): Map<string, Held> {
    const held = machines.get(link.machine);
    if (held?.link === link) return held.sessions;
    held?.off();
    const sessions = new Map<string, Held>();
    const moved = () => {
      for (const session of [...sessions.keys()]) tell(link.machine, session);
    };
    // the link tells a feed nothing of a channel it comes back from within its grace
    const channel = (event: 'current' | 'lost') => {
      if (event === 'lost') for (const entry of sessions.values()) entry.feed = null;
      moved();
    };
    const offs = [link.onChannel(channel), link.onLedgers?.(moved) ?? (() => {})];
    machines.set(link.machine, { link, sessions, off: () => offs.forEach((off) => off()) });
    return sessions;
  }

  function of(machine: MachineRef, session: string): Stated {
    const held = machines.get(machine);
    const entry = held?.sessions.get(session);
    const peers = held?.link.peerCapabilities() ?? null;
    if (held === undefined || entry === undefined || peers === null || deps.remote(machine) !== held.link) return NOTHING;
    const { link } = held;
    const stream = entry.stream?.current === true ? entry.stream : null;
    const feed = peers.includes(STATED_CAPABILITY) ? entry.feed : null;
    return {
      conversation: conversationOf(stream !== null ? stream.conversation : feed?.conversation),
      launch: stream?.launch ?? null,
      ledger: link.ledger?.((entry.stream ?? entry.feed)?.lane === 'A' ? 'sminos' : 'engine-host') ?? null,
      standing: feed?.standing ?? null,
    };
  }

  function tell(machine: MachineRef, session: string): void {
    const entry = machines.get(machine)?.sessions.get(session);
    if (entry === undefined) return;
    const now = of(machine, session);
    if (now.conversation !== null) conversations.set(nameOf(machine, session), now.conversation);
    const said = JSON.stringify(now);
    if (entry.stream === null && entry.feed === null) machines.get(machine)!.sessions.delete(session);
    if (said === entry.said) return;
    entry.said = said;
    for (const listener of [...listeners]) listener(machine, session);
  }

  function put(machine: MachineRef, session: string, change: Partial<Held>, gone: boolean): void {
    const link = deps.remote(machine) ?? machines.get(machine)?.link ?? null;
    if (link === null) return;
    const sessions = machineOf(link);
    let entry = sessions.get(session);
    if (entry === undefined) {
      if (gone) return;
      sessions.set(session, (entry = { stream: null, feed: null, said: JSON.stringify(NOTHING) }));
    }
    Object.assign(entry, change);
    tell(machine, session);
  }

  const pointFor = (conversation: StatedConversation | null, given: (row: string | null) => boolean) => {
    if (conversation === null || conversation.mark === null) return null;
    return given(conversation.mark === EMPTY ? null : conversation.mark) ? { name: conversation.name, mark: conversation.mark } : null;
  };
  const last = (machine: MachineRef, session: string): LastStated | null => {
    const said = lasts.get(nameOf(machine, session));
    return said === undefined ? null : { ...said, conversation: conversations.get(nameOf(machine, session)) ?? null };
  };

  return {
    of,
    at: (machine, session, given) => pointFor(of(machine, session).conversation, given),
    last,
    atLast: (machine, session, given) => pointFor(conversations.get(nameOf(machine, session)) ?? null, given),
    answered: say,
    onSaid(listener) {
      saidListeners.add(listener);
      return () => void saidListeners.delete(listener);
    },
    onChange(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    streamed: (machine, session, stream) => put(machine, session, { stream }, stream === null),
    fed(machine, session, lane, payload) {
      if (payload === null) return put(machine, session, { feed: null }, true);
      const read = SessionStatedSchema.safeParse(payload);
      if (!read.success) deps.log(`stated: ${machine}/${session}: what its machine stated doesn't read; taken as not stated`);
      put(machine, session, { feed: read.success ? { lane, standing: read.data.standing, conversation: read.data.conversation } : null }, !read.success);
      if (read.success) say(machine, session, lane, read.data);
    },
    stop() {
      for (const { off } of machines.values()) off();
      machines.clear();
      listeners.clear();
      saidListeners.clear();
    },
  };
}
