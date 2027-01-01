// The code frames of the mods' live drawings (U5 of the mod client repair): one for each session, mod and code, which
// every live drawing of that mod there shares, as the engine tells its author (one environment a plugin). They draw in
// turn, one at a time, and after each the mod waits twice as long as MAWS took to put it on screen, so that however many
// a mod has and however large, the window keeps most of its time. The code is the
// engine's (`session.ui.clientModule`), kept by its hash, so a session at rest can still run what it drew. A frame goes
// when nobody holds it.
import type { InstanceMessage, ToFrame } from '@shared/client-frame/protocol';
import type { ClientModule } from '@shared/engine/surface';
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import { CodeFrame, type FrameEnd } from '../client-frame/host';

type Unnumbered<T> = T extends { id: number } ? Omit<T, 'id'> : never;
export type ToInstance = Unnumbered<ToFrame>;

/** A drawing's place in its mod's frame. */
export interface Seat {
  ask(): void; // for a turn to draw (`onTurn`)
  drawn(): void; // it is over
  placed(ms: number): void; // what was drawn took this long to put on screen
  clock(running: boolean): void; // it needs the frame to answer ticks promptly
  send(message: ToInstance): number; // the turn it falls under
  handled(turn: number): boolean;
  settled(turn: number): Promise<void>;
  leave(): void;
}
export interface SeatHandlers {
  onTurn(): void;
  onMessage(message: InstanceMessage): void;
  onEnd(end: FrameEnd): void;
}

interface Shared {
  key: string;
  frame: CodeFrame;
  seats: Map<number, SeatHandlers>;
  clocks: Set<number>; // seats with a running clock
  line: number[]; // who asked to draw, first come first
  drawing: number | null;
  restUntil: number;
  next: ReturnType<typeof setTimeout> | undefined;
}
const REST = 2;
// The window's token table (src/main/file-frames/tokens.ts) holds them beside its file frames.
const FRAMES_MAX = 16;
const frames = new Map<string, Shared>();
let numbers = 0;

const CODE_KEPT = 16;
const code = new Map<string, ClientModule>(); // by hash, the last asked for last

/** The code a drawing named, from the engine or as it was kept; a sentence where there is none. */
export async function codeOf(client: MawsBridge, appSessionId: AppSessionId, plugin: string, hash: string): Promise<ClientModule | string> {
  const kept = code.get(hash);
  if (kept) return kept;
  const answer = await client.invoke('session.ui.clientModule', { appSessionId, plugin });
  if (!answer.ok) return answer.error.message;
  code.delete(answer.value.hash);
  code.set(answer.value.hash, answer.value);
  for (const oldest of code.keys()) {
    if (code.size <= CODE_KEPT) break;
    code.delete(oldest);
  }
  return answer.value;
}
export const holdsCode = (hash: string): boolean => code.has(hash);

function giveTurn(shared: Shared): void {
  if (shared.drawing !== null || shared.next !== undefined || shared.line.length === 0) return;
  shared.next = setTimeout(() => {
    shared.next = undefined;
    if (shared.restUntil > performance.now()) return giveTurn(shared); // what was drawn meanwhile
    const id = shared.line.shift();
    if (id === undefined) return;
    shared.drawing = id;
    shared.seats.get(id)?.onTurn();
  }, Math.max(0, shared.restUntil - performance.now()));
}

/** Null while MAWS holds as many frames as it does. The mod is the one MAWS asked for: two may have the same code. */
export function takeSeat(client: MawsBridge, appSessionId: AppSessionId, plugin: string, module: ClientModule, handlers: SeatHandlers): Seat | null {
  const key = `${appSessionId}\u0000${plugin}\u0000${module.hash}`;
  let shared = frames.get(key);
  if (!shared && frames.size >= FRAMES_MAX) return null;
  if (!shared) {
    const seats = new Map<number, SeatHandlers>();
    const gone = () => void (frames.get(key)?.seats === seats && frames.delete(key));
    const frame = new CodeFrame(client, module, {
      onMessage: (message) => seats.get(message.id)?.onMessage(message), // one that has left may still be answered
      onLog: (text) => console.debug(`[mod] ${plugin}: ${text}`),
      onEnd: (end) => {
        gone();
        for (const seat of [...seats.values()]) seat.onEnd(end);
      },
    });
    shared = { key, frame, seats, clocks: new Set(), line: [], drawing: null, restUntil: 0, next: undefined };
    frames.set(key, shared);
  }
  const held = shared;
  const { frame, seats } = held;
  const over = (id: number) => {
    if (held.drawing !== id) return;
    held.drawing = null;
    giveTurn(held);
  };
  const id = (numbers += 1);
  seats.set(id, handlers);
  const clock = (running: boolean) => {
    if (held.clocks.has(id) === running) return;
    if (running) held.clocks.add(id);
    else held.clocks.delete(id);
    frame.setForeground(held.clocks.size > 0);
  };
  return {
    clock,
    ask: () => {
      if (!held.line.includes(id)) held.line.push(id);
      giveTurn(held);
    },
    drawn: () => over(id),
    placed: (ms) => void (held.restUntil = performance.now() + ms * REST),
    send: (message) => frame.send({ ...message, id } as ToFrame),
    handled: frame.handled,
    settled: (turn) => frame.settled(turn),
    leave: () => {
      if (!seats.delete(id)) return;
      clock(false);
      held.line = held.line.filter((other) => other !== id);
      if (seats.size > 0) {
        frame.send({ type: 'unmount', id });
        return over(id);
      }
      clearTimeout(held.next);
      if (frames.get(key) === held) frames.delete(key);
      frame.end();
    },
  };
}
