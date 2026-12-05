// The one boundary everything sent to a peer from the Peers tool goes through (docs/doperpowers/specs/2026-12-04-peer-
// sessions-design.md §8, §10; M3): the input's Send, the Send again of a message whose fate came late, and whatever
// Peers adds later. Nothing else in this folder calls a port or the wake (a test reads the folder for a second caller).
//
// 1. The text passes through `neutraliseGrant`, as every other place that takes a person's words outside the composer,
//    so nothing typed in the panel reads as a consent sentence; a command too.
// 2. The route is chosen from the peer as the window knows it now (`routeOf`), the first that applies: ended, none; the
//    reader may not read it or not converse, none, in its port's words; a thread no bridge drives now, the wake on this
//    Mac (M4: until then it answers Stopped and sends nothing), and the stopped line on another machine; otherwise its
//    port, `sendToSession` with the peer's target, as its tab's composer sends.
// 3. A thread's send carries `acquire: 'never'`: where the send seam would start an engine for the record it refuses as
//    not running, and the boundary takes the wake (this Mac) or the stopped line (elsewhere) instead. The panel never
//    takes a seat over, however stale what it shows.
//
// A command (R10): to a stopped thread of this Mac it is not sent and nothing is woken (the wake is a sminos message,
// which cannot carry one). Otherwise, on a port its bridge drives, it is classed as that port classes it
// (`commandRoute`): one the app has a control for runs through that control on the peer's port (`/compact` compacts
// the peer), a chooser's (the model selector, and a bare `/mcp` as the tab opens it) is answered in the port's words
// with Open in tab, and everything else goes to the port's send as typed. On a session MAWS runs it goes as the tab's
// composer sends it, for the engine to read.
import { neutraliseGrant } from '@shared/engine/grant';
import type { MawsBridge } from '@shared/ipc/schema';
import type { ControlResult, DeliveryKey } from '@shared/ipc/schema/lane-a';
import type { MachineRef } from '@shared/machine/ref';
import type { Peer } from '@shared/peers/model';
import type { Catalog } from 'desk-hub/protocol';
import { NOT_RUNNING, type HumanPromptOptions, type HumanPromptResult } from '../../composer/submit/send-human-prompt';
import { ipc } from '../../ipc/client';
import { commandRoute } from '../../lane-a/conversation/catalog';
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

/** What became of a send (§8): sent, pending its fate (a delivery key, or M4's message id), held, refused or unknown. */
export type PeerSend =
  | { state: 'sent' }
  | { state: 'pending'; key: DeliveryKey | null }
  | { state: 'held'; words: string }
  | { state: 'refused'; words: string; chooser?: true } // `chooser`: a command whose control is a chooser, said with Open in tab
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
      return wake(words);
    case 'port':
      return port(peer, route.thread, words, client);
  }
}

// The wake (§9) is M4's. Until then the route answers Stopped and sends nothing; a command is never sent through it.
function wake(words: string): PeerSend {
  return refused(isCommand(words) ? PEERS_COPY.stoppedCommand : PEERS_COPY.stopped);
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
    return refused(error instanceof Error ? error.message : String(error));
  }
  if (result.disposition === 'refused' && result.reason === NOT_RUNNING && thread) {
    // its process ended since the panel last read it: the route as it is now, never an engine started
    return peer.local ? wake(words) : refused(stoppedOn(peer.machine));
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
  followStop(peer.target, () => sessionControls(peer.target, client)?.interrupt({ cancelEngineQueued: false, holdEngineQueued: true }));
}
