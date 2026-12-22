// The code frames of the mods' live drawings (U5 of the mod client repair): one for each session, mod and code, which
// every live drawing of that mod there shares, as the engine tells its author (one environment a plugin). The code is the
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
  send(message: ToInstance): number; // the turn it falls under
  handled(turn: number): boolean;
  settled(turn: number): Promise<void>;
  leave(): void;
}
export interface SeatHandlers {
  onMessage(message: InstanceMessage): void;
  onEnd(end: FrameEnd): void;
}

interface Shared {
  key: string;
  frame: CodeFrame;
  seats: Map<number, SeatHandlers>;
}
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

export function takeSeat(client: MawsBridge, appSessionId: AppSessionId, module: ClientModule, handlers: SeatHandlers): Seat {
  const key = `${appSessionId}\u0000${module.plugin}\u0000${module.hash}`;
  let shared = frames.get(key);
  if (!shared) {
    const seats = new Map<number, SeatHandlers>();
    const gone = () => void (frames.get(key)?.seats === seats && frames.delete(key));
    const frame = new CodeFrame(client, module, {
      onMessage: (message) => seats.get(message.id)?.onMessage(message), // one that has left may still be answered
      onLog: (text) => console.debug(`[mod] ${module.plugin}: ${text}`),
      onEnd: (end) => {
        gone();
        for (const seat of [...seats.values()]) seat.onEnd(end);
      },
    });
    shared = { key, frame, seats };
    frames.set(key, shared);
  }
  const { frame, seats } = shared;
  const id = (numbers += 1);
  seats.set(id, handlers);
  return {
    send: (message) => frame.send({ ...message, id } as ToFrame),
    handled: frame.handled,
    settled: (turn) => frame.settled(turn),
    leave: () => {
      if (!seats.delete(id)) return;
      if (seats.size > 0) return void frame.send({ type: 'unmount', id });
      if (frames.get(key) === shared) frames.delete(key);
      frame.end();
    },
  };
}
