// X2 `peers.*` (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md, Interfaces; §3, §5): a session's spawner and
// the sessions it spawned, as one reader may see them. Two halves, and nothing of the machine's listing reaches a window
// but through main's projection:
//
// - Only main may send, answered by this machine's `mawsd` (owner `machine`): the machine's listing as its spine's one
//   reader keeps it (src/services/peers/), its rows cut to `SminosRow`; a hold, kept against the asking client and let go
//   at its end; and the signals that mark the listing dirty. Only main hears `peers.listingChanged`.
// - A window may send, answered by main (owner `main`): each names a session by its `appSessionId` and nothing else, and
//   main works out the machine and the conversation's ids itself (§3, §4); the wake adds the engine session the window
//   drew, which main only checks against its record and never sends on. Graded `client`: answered by this app for a
//   session of any machine, and offered to no other machine's app.
//
// `peers.changed` tells every window main's projection revision moved, and whether what the reader may see could have
// shrunk. Owned by `machine` in part, which the wire manifest carries, so a change here moves WIRE_MINOR.
//
// M4, the wake (§9): a window asks main to wake a stopped thread of this Mac by its target and the text
// (`peers.wake`), and whether that message is in its conversation yet (`peers.receipt`); main checks the thread and
// names the session to `mawsd` itself (`peers.send`, `peers.seen`, main's alone). A message is named by the id sminos
// gave it, which names no session.
import * as z from 'zod';
import { AppSessionIdSchema } from '../../graph/ids';
import { ListingReadSchema, PeersReadSchema } from '../../peers/model';
import type { CommandSpec } from './common';

const SessionSchema = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i); // an engine session id, whole
const MessageIdSchema = z.string().regex(/^[0-9a-f]{8}$/); // the id sminos gave a message (`send`'s `id:` line)
/** The longest message the wake sends, in UTF-8 bytes, as sminos takes it (M4's Decisions). */
export const PEER_TEXT_MAX_BYTES = 64 * 1024;
const TextSchema = z.string().min(1).max(PEER_TEXT_MAX_BYTES); // in characters: the service and the window hold it in bytes
/** What the wake's `sminos send` came to (§8, §10; M4's table); `words` sminos's, or MAWS's where sminos said none. */
export const PeerSendOutcomeSchema = z.strictObject({ outcome: z.enum(['pending', 'held', 'refused', 'unknown']), words: z.string().max(1_000), id: MessageIdSchema.nullable() });

export const commands = {
  // only main may send; `mawsd` answers
  'peers.listing': { input: z.void(), output: ListingReadSchema, owner: 'machine' }, // the kept listing, read first when stale or dirty
  'peers.fresh': { input: z.void(), output: ListingReadSchema, owner: 'machine' }, // a read started after the request; needs no hold
  'peers.history': { input: z.void(), output: ListingReadSchema, owner: 'machine' }, // this machine's ended sessions, at most one read in ten minutes
  'peers.hold': { input: z.strictObject({ on: z.boolean() }), output: z.void(), owner: 'machine' }, // the asking client's, released at its end
  'peers.dirty': { input: z.strictObject({ why: z.enum(['turn-ended', 'arrival']), session: z.string().min(1).max(200).optional() }), output: z.void(), owner: 'machine' },
  // M4: the wake's guarded `sminos send --session <session> -- <session> <text>`, and whether its message is in the
  // session's conversation yet, read off its transcript
  'peers.send': { input: z.strictObject({ session: SessionSchema, text: TextSchema }), output: PeerSendOutcomeSchema, owner: 'machine' },
  'peers.seen': { input: z.strictObject({ session: SessionSchema, id: MessageIdSchema }), output: z.strictObject({ seen: z.boolean() }), owner: 'machine' },
  // a window may send; main answers
  'peers.list': { input: z.strictObject({ appSessionId: AppSessionIdSchema }), output: PeersReadSchema, owner: 'main' }, // the shown session's, or a peer's target for its own level
  'peers.watch': { input: z.strictObject({ on: z.boolean(), appSessionId: AppSessionIdSchema }), output: z.void(), owner: 'main' }, // a Peers tool in view for that session, or no longer
  'peers.touch': { input: z.strictObject({ appSessionId: AppSessionIdSchema }), output: z.void(), owner: 'main' }, // that session's turn ended
  // M3: where a thread Peers showed stands now, from a read made for the ask (never a kept listing), before a launching
  // command starts an engine for it (the renderer's command client, src/renderer/src/sessions/thread-standing.ts)
  'peers.standing': { input: z.strictObject({ appSessionId: AppSessionIdSchema }), output: z.strictObject({ standing: z.enum(['live', 'stopped', 'ended', 'unknown']) }), owner: 'main' },
  // M4: wake a stopped thread of this Mac with the text, the peer's target naming it and `session` the engine session the
  // window drew it with (main refuses where the record holds another now, and names the session to `mawsd` itself); and
  // whether a message the wake recorded is in its conversation yet
  'peers.wake': { input: z.strictObject({ appSessionId: AppSessionIdSchema, session: SessionSchema, text: TextSchema }), output: PeerSendOutcomeSchema, owner: 'main' },
  'peers.receipt': { input: z.strictObject({ appSessionId: AppSessionIdSchema, id: MessageIdSchema }), output: z.strictObject({ seen: z.boolean() }), owner: 'main' },
} as const satisfies Record<`peers.${string}`, CommandSpec<z.ZodType, z.ZodType>>;

export const events = {
  'peers.listingChanged': z.strictObject({}), // only main hears: a read ended whose rows or outcome differ from the kept one's
  'peers.changed': z.strictObject({ revision: z.number().int().min(0), reader: z.boolean() }), // to every window: `reader`, what the reader may see could have shrunk
} as const satisfies Record<`peers.${string}`, z.ZodType>;
