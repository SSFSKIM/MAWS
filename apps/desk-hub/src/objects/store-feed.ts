// The hosted store's feed (docs/doperpowers/plans/2026-12-03-hosted-store-h1-hub.md, M2, "The feed"): the Registry's
// hibernating sockets that say when a member should read a machine's index again, and who each change is for.
//
// A change is told to exactly those whose index it changes, by the rule the index itself follows (StoreCopy.index):
// a kind's status to everyone the kind is shown to, a record to its audience, a private count to the members its
// owner set names, and a task's count only to those of them who own the machine, since a machine's tasks are its
// owners' alone. A socket is sent a frame only once what admitted it is found still good (StoreGate judges that); one
// that is not is closed `4403` and sent nothing, a `pong` among them. A press is told to the member who pressed it alone.
import type { MemberId, StoreFeedFrame } from 'org-protocol';
import type { StoreAudience } from './store-copy';

/** Who a change is for: a record's audience, or the members named who also own the machine (a task's private count). */
export type FeedAudience = StoreAudience | { owning: MemberId[] };

/** Whether `member` is told of a change for `audience`, with `owners` the machine's owners as the head reads them now. */
export function hears(audience: FeedAudience, member: MemberId, owners: readonly MemberId[]): boolean {
  if (audience === 'machine') return owners.includes(member);
  if (Array.isArray(audience)) return audience.includes(member);
  return audience.owning.includes(member) && owners.includes(member);
}

/** A feed socket's attachment: what admitted it, so it is judged again before each frame. */
export type FeedAttachment = { store: true; member: string; device: string; session?: string; channel?: string };
/** The tag a feed socket is accepted under: the grid's and the app's frames go to no socket that has it. */
export const FEED_TAG = 'store';
/** The headers the Worker hands a feed's upgrade to the Registry under: the identity Access admitted and the way in. */
export const FEED_IDENTITY_HEADER = 'X-Desk-Store-Identity';
export const FEED_WAY_HEADER = 'X-Desk-Store-Way';

/** The Registry's feed sockets. `holds` is the gate's judgement of whether what admitted a socket is still good. */
export class StoreFeeds {
  constructor(private readonly ctx: DurableObjectState) {}

  any(): boolean {
    return this.ctx.getWebSockets(FEED_TAG).length > 0;
  }

  /** Whether `socket` is a feed's. */
  is(socket: WebSocket): boolean {
    return this.ctx.getTags(socket).includes(FEED_TAG);
  }

  /** A new feed socket, admitted by `attachment`: its upgrade's answer. */
  accept(attachment: FeedAttachment): Response {
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server, [FEED_TAG]);
    server.serializeAttachment(attachment);
    return new Response(null, { status: 101, webSocket: client });
  }

  /** Closes `4403` every feed socket `which` takes. */
  close(which: (a: FeedAttachment) => boolean, reason: string): void {
    for (const socket of this.ctx.getWebSockets(FEED_TAG)) if (which(attachmentOf(socket))) end(socket, reason);
  }

  /** A feed socket's text: `ping` is answered `pong` while the socket holds, and one that no longer does is closed. */
  message(socket: WebSocket, message: string | ArrayBuffer, holds: (a: FeedAttachment) => boolean): void {
    if (message !== 'ping') return;
    if (!holds(attachmentOf(socket))) return end(socket, 'session-ended');
    send(socket, 'pong');
  }

  /**
   * What a Store's step changed for machine `ref`: each socket that holds is sent the kinds its member hears of, with
   * `owners` the machine's owners, and a frame for each press of its member's that moved (null owners: nothing is sent,
   * as for a machine that left); each that no longer holds is closed and sent nothing.
   */
  changed(
    ref: string,
    report: { changed: ReadonlyArray<{ kind: string; whose: FeedAudience }>; presses: ReadonlyArray<{ member: MemberId; key: string }> },
    owners: readonly MemberId[] | null,
    holds: (a: FeedAttachment) => boolean,
  ): void {
    for (const socket of this.ctx.getWebSockets(FEED_TAG)) {
      const a = attachmentOf(socket);
      if (!holds(a)) {
        end(socket, 'session-ended');
        continue;
      }
      if (owners === null) continue;
      const kinds = [...new Set(report.changed.filter((c) => hears(c.whose, a.member, owners)).map((c) => c.kind))].sort();
      if (kinds.length > 0) send(socket, JSON.stringify({ t: 'store', machine: ref, kinds } satisfies StoreFeedFrame));
      for (const press of report.presses) if (press.member === a.member) send(socket, JSON.stringify({ t: 'press', machine: ref, key: press.key } satisfies StoreFeedFrame));
    }
  }
}

const attachmentOf = (socket: WebSocket) => socket.deserializeAttachment() as FeedAttachment;

function end(socket: WebSocket, reason: string): void {
  try {
    socket.close(4403, reason);
  } catch {
    // already closing
  }
}

function send(socket: WebSocket, text: string): void {
  try {
    socket.send(text);
  } catch {
    // closing as it is written to: the page reads again when it connects
  }
}
