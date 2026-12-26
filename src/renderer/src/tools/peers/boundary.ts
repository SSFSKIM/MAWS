// The one boundary everything sent to a peer from the Peers tool goes through (docs/doperpowers/specs/2026-12-04-peer-
// sessions-design.md §8, §10; M3): the input's Send, the Send again of a message whose fate came late, and whatever
// Peers adds later. Nothing else in this folder calls a port or the wake (a test reads the folder for a second caller).
//
// 1. The text passes through `neutraliseGrant`, as every other place that takes a person's words outside the composer,
//    so nothing typed in the panel reads as a consent sentence; a command too.
// 2. The route is chosen from the peer as the window knows it now (`routeOf`), the first that applies: ended, none; the
//    reader may not read it or not converse, none, in its port's words; a thread no bridge drives now, the wake on this
//    Mac, and the stopped line on another machine; otherwise its port, `sendToSession` with the peer's target, as its
//    tab's composer sends.
// 3. A thread's send carries `acquire: 'never'`: where the send seam would start an engine for the record it refuses as
//    not running, and the boundary takes the wake (this Mac) or the stopped line (elsewhere) instead. The panel never
//    takes a seat over, however stale what it shows.
// 4. The wake (M4; §9) asks main by the peer's target, the engine session this window draws it with (its record's, as
//    the window holds it) and the words (`peers.wake`); main refuses where its record holds another session now (a
//    `/clear` it had not yet heard of here), checks the thread and runs sminos's guarded send. Its answer is §8's: pending with the message's id (`{ message }`, never sent: that is the
//    receipt's, `receiptOf`), held with sminos's reason, refused in sminos's words, or unknown, which a way to main that
//    failed under the send is too. Nothing is sent again by itself.
//
// A command (R10): to a stopped thread of this Mac it is not sent and nothing is woken (the wake is a sminos message,
// which cannot carry one). Otherwise, on a port its bridge drives, it is classed as that port classes it
// (`commandRoute`): one the app has a control for runs through that control on the peer's port (`/compact` compacts
// the peer), a chooser's (the model selector, and a bare `/mcp` as the tab opens it) is answered in the port's words
// with Go to session, and everything else goes to the port's send as typed. On a session MAWS runs it goes as the tab's
// composer sends it, for the engine to read.
import { neutraliseGrant } from '@shared/engine/grant';
import type { CommandOutput, MawsBridge } from '@shared/ipc/schema';
import type { ControlResult, DeliveryKey } from '@shared/ipc/schema/lane-a';
import { PEER_TEXT_MAX_BYTES } from '@shared/ipc/schema/peers';
import type { MachineRef } from '@shared/machine/ref';
import type { Peer } from '@shared/peers/model';
import type { Catalog } from 'desk-hub/protocol';
import { NOT_RUNNING, type HumanPromptOptions, type HumanPromptResult } from '../../composer/submit/send-human-prompt';
import { ipc } from '../../ipc/client';
import { commandRoute } from '../../lane-a/conversation/catalog';
import { wasUnsure } from '../../lane-b/late-outcome';
import { followStop } from '../../lane-b/stop-act';
import { isRemoteLaneA, remoteMachineName } from '../../lane-a/remote-session';
import { compactSession, sendToSession, sessionControls } from '../../session/controls/controls-for';
import { closedWords, readerGradeOf, whomToAsk } from '../../sessions/share/reader';
import { dismissPendingSend, useLaneA, type PendingSend } from '../../stores/lane-a';
import { useMachines } from '../../stores/machines';
import { machineName } from '../../stores/org-projects';
import { useSessions } from '../../stores/sessions';
import { PEERS_COPY } from './copy';

/** Where a send to the peer goes now. */
export type PeerRoute =
  | { kind: 'ended' } // no input (R6)
  | { kind: 'closed'; words: string } // the reader may not read it, or may read and not converse
  | { kind: 'wake' } // a thread of this Mac no bridge drives now (M4)
  | { kind: 'stopped'; machine: MachineRef } // a thread of another machine no bridge drives now
  | { kind: 'port'; thread: boolean };

/** A message sminos recorded for the wake, by the id it gave it (M4): pending until its receipt is seen. */
export type MessageKey = { message: string };

/** What became of a send (§8): sent, pending its fate (a delivery key, or the wake's message id), held, refused or unknown. */
export type PeerSend =
  | { state: 'sent' }
  | { state: 'pending'; key: DeliveryKey | MessageKey | null }
  | { state: 'held'; words: string; reason?: string } // `reason`: sminos's, for the wake's hold
  | { state: 'refused'; words: string; chooser?: true } // `chooser`: a command whose control is a chooser, said with Go to session
  | { state: 'unknown'; words: string };

const RUNNING: ReadonlySet<string> = new Set(['starting', 'initializing', 'ready']);

/** Whether a bridge drives the session now (live, or moving to its successor), read from its lane A state alone. */
export const bridgeDrives = (peer: Peer): boolean => {
  const state = useLaneA.getState().states.get(peer.target);
  return state?.bridge === 'live' || state?.moving === true;
};

/** The route of a send to `peer` now (§8's table, the first that applies). */
export function routeOf(peer: Peer): PeerRoute {
  if (peer.state === 'ended') return { kind: 'ended' };
  const grade = readerGradeOf(peer.target);
  if (grade !== null) return { kind: 'closed', words: closedWords(grade, whomToAsk(peer.target)) };
  if (!peer.thread) return { kind: 'port', thread: false };
  // a thread: its bridge drives it, or MAWS took it over in its tab and runs it now; otherwise stopped
  const process = useSessions.getState().engine.get(peer.target)?.process;
  if (bridgeDrives(peer) || (process !== undefined && RUNNING.has(process))) return { kind: 'port', thread: true };
  return peer.local ? { kind: 'wake' } : { kind: 'stopped', machine: peer.machine };
}

export const stoppedOn = (machine: MachineRef): string => PEERS_COPY.stoppedOn(machineName(useMachines.getState().machines, machine, ipc.localMachine));

const isCommand = (text: string) => text.trimStart().startsWith('/');
const refused = (words: string, extra: { chooser?: true } = {}): PeerSend => ({ state: 'refused', words, ...extra });

/**
 * The one way the panel sends to a peer. `retryOf`: the pending line whose Send again this is; it leaves once the new
 * send was not refused (its words went, or wait under a new key). `client`: the window's, unless a test gives another.
 */
export async function sendToPeer(peer: Peer, text: string, retryOf?: PendingSend, client: MawsBridge = ipc): Promise<PeerSend> {
  const words = neutraliseGrant(text);
  const sent = await byRoute(peer, routeOf(peer), words, client);
  if (retryOf !== undefined && sent.state !== 'refused') dismissPendingSend(peer.target, retryOf.key);
  return sent;
}

async function byRoute(peer: Peer, route: PeerRoute, words: string, client: MawsBridge): Promise<PeerSend> {
  switch (route.kind) {
    case 'ended':
      return refused(PEERS_COPY.notSent);
    case 'closed':
      return refused(route.words);
    case 'stopped':
      return refused(stoppedOn(route.machine));
    case 'wake':
      return wake(peer, words, client);
    case 'port':
      return port(peer, route.thread, words, client);
  }
}

// The wake (§9): a command is never sent through it, and nothing is woken for one (§8); words go to main, which names
// the session to sminos itself.
async function wake(peer: Peer, words: string, client: MawsBridge): Promise<PeerSend> {
  if (isCommand(words)) return refused(PEERS_COPY.stoppedCommand);
  if (new TextEncoder().encode(words).length > PEER_TEXT_MAX_BYTES) return refused(PEERS_COPY.tooLong); // the draft comes back to shorten
  const session = useSessions.getState().records.get(peer.target)?.engineSessionId ?? null; // the conversation drawn here
  if (session === null) return refused(PEERS_COPY.notSent);
  const answer = await client.invoke('peers.wake', { appSessionId: peer.target, session, text: words });
  return answer.ok ? woken(answer.value) : { state: 'unknown', words: PEERS_COPY.mayBeOnItsWay }; // it may have run
}

function woken({ outcome, words, id }: CommandOutput<'peers.wake'>): PeerSend {
  switch (outcome) {
    case 'pending':
      return id === null ? { state: 'unknown', words: PEERS_COPY.mayBeOnItsWay } : { state: 'pending', key: { message: id } };
    case 'held':
      return { state: 'held', words: PEERS_COPY.held, reason: words };
    case 'refused':
      return refused(words);
    case 'unknown':
      return { state: 'unknown', words: PEERS_COPY.mayBeOnItsWay };
  }
}

/** Whether the wake's message `id` is in the peer's conversation now: its receipt (§9). */
export async function receiptOf(peer: Peer, id: string, client: MawsBridge = ipc): Promise<boolean> {
  const answer = await client.invoke('peers.receipt', { appSessionId: peer.target, id });
  return answer.ok && answer.value.seen;
}

async function port(peer: Peer, thread: boolean, words: string, client: MawsBridge): Promise<PeerSend> {
  if (isCommand(words) && bridgeDrives(peer)) {
    const classed = await asTheBridgeClassesIt(peer, words, client);
    if (classed !== null) return classed;
  }
  const options: HumanPromptOptions = { origin: 'peer', ...(thread && { acquire: 'never' as const }) };
  let result: HumanPromptResult;
  try {
    result = await sendToSession(peer.target, words, options, client);
  } catch (error) {
    const words = error instanceof Error ? error.message : String(error);
    return wasUnsure(error) ? { state: 'unknown', words } : refused(words); // RW6: nobody can say whether it arrived
  }
  if (result.disposition === 'refused' && result.reason === NOT_RUNNING && thread) {
    // its process ended since the panel last read it: the route as it is now, never an engine started
    return peer.local ? wake(peer, words, client) : refused(stoppedOn(peer.machine));
  }
  return answerOf(result);
}

const BARE_CHOOSERS: ReadonlySet<string> = new Set(['mcp']); // the tab's MCP widget (session/controls/lane-a.ts `BACKED_WIDGETS`)

// A command on a port its bridge drives, classed as the port classes it: a control's command through that control, a
// chooser's in the port's words; null for one the port's send takes as typed.
async function asTheBridgeClassesIt(peer: Peer, words: string, client: MawsBridge): Promise<PeerSend | null> {
  const typed = /^\/(\S+)(?:\s+([\s\S]*))?$/.exec(words.trim());
  if (typed === null) return null;
  const [, name = '', args = ''] = typed;
  // a chooser the tab opens for the bare name (its widget) though the catalog calls it a terminal panel; its argument
  // forms run as commands below
  if (BARE_CHOOSERS.has(name) && args.trim() === '') return refused(`Use the ${name} control`, { chooser: true });
  const catalog = (useLaneA.getState().catalogs.get(peer.target) as Catalog | undefined) ?? null;
  const here = isRemoteLaneA(peer.target) && !useSessions.getState().records.has(peer.target) ? remoteMachineName(peer.target) : 'this Mac';
  const action = commandRoute(catalog, name, args, here);
  if (action.kind !== 'widget') return null;
  if (action.name === 'compact') return controlAnswer(await compactSession(peer.target, undefined, client));
  return refused(`Use the ${action.name} control`, { chooser: true }); // the port's own words for it (session/controls/lane-a.ts)
}

function controlAnswer(result: ControlResult): PeerSend {
  if (result.state === 'done') return { state: 'sent' };
  if (result.state === 'refused') return refused(result.message);
  return { state: 'unknown', words: PEERS_COPY.mayBeOnItsWay };
}

function answerOf(result: HumanPromptResult): PeerSend {
  switch (result.disposition) {
    case 'sent':
    case 'steered':
    case 'queued':
      return { state: 'sent' };
    case 'unconfirmed':
      return { state: 'pending', key: result.pendingKey ?? null };
    case 'held':
      return { state: 'held', words: PEERS_COPY.held };
    case 'refused':
      return refused(result.reason ?? PEERS_COPY.notSent);
  }
}

/**
 * Stop of the peer's turn, beside the input while it runs: its port's interrupt, followed as its tab's Stop is
 * (`followStop`): none while one is out for the peer, "Stopping…" past 300 ms, and a failed one said.
 */
export function stopPeer(peer: Peer, client: MawsBridge = ipc): void {
  followStop(peer.target, (checking) => sessionControls(peer.target, client)?.interrupt({ cancelEngineQueued: false, holdEngineQueued: true }, checking));
}
