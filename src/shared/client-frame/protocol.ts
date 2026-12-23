// A code frame (docs/doperpowers/specs/2026-12-22-mod-client-repair-design.md, U5): someone else's modules run for the
// page with nothing in reach. What the page and the frame say to each other. The frame's document (./serve.ts) starts one
// worker and passes messages between it and the page over a port; the modules run in the worker, which has no document,
// so no navigation, no window, no image, no WebRTC, and no global but those named there. Everything the frame sends is
// read as a stranger's: a string of bounded length, parsed and checked before use.
import * as z from 'zod';

/** What the frame loads: every file once, under the key its importers name it by. */
export interface FrameModules {
  runtime: string; // the key of the file that exports `install(host, limits)`, `h` and `Fragment`
  files: readonly { key: string; source: string }[];
  modules: readonly { module: string; entry: string; component: string }[]; // a module's entry file and the export that draws
  limits: Readonly<Record<string, number>>;
}

// A frame's sources together, in characters: far past any mod's (the engine's own runtime is some 20,000)
export const FRAME_FILES_MAX = 512;
export const FRAME_SOURCES_MAX = 16 * 1024 * 1024;

/** The name a file is served under, by its place in the list. */
export const fileName = (index: number): string => `${index}.js`;

// The first message, with the port the rest go over.
export const FRAME_HELLO = 'maws-code-frame';

// Bounds on what comes out. The longest message holds a tree of the engine's 100,000 characters, quoted once more, which
// makes six of a control character.
export const MESSAGE_MAX = 700_000;
export const MESSAGES_PER_SECOND = 600; // 60 redraws a second, each with its asks beside it; past it the frame is ended
export const CHARS_PER_SECOND = 8_000_000; // some 10 ms of the page's time to read, and 80 of the largest drawings
export const LOGS_PER_SECOND = 20;
export const POST_MAX = 100_000; // the engine's: a longer message to the mod is not sent

export interface PointerInput {
  type: 'down' | 'move' | 'up' | 'enter' | 'leave';
  x: number;
  y: number;
  fine?: { x: number; y: number };
  button?: 'left' | 'middle' | 'right';
  shift?: true;
  alt?: true;
  ctrl?: true;
}
export interface KeyInput {
  key: string;
  ctrl?: true;
  shift?: true;
  meta?: true;
}

// `id` is an instance's, the page's own number.
export type ToFrame =
  | { type: 'load'; runtime: string; modules: { module: string; file: string; component: string }[]; limits: Readonly<Record<string, number>> }
  | { type: 'mount'; id: number; module: string; props: unknown; columns: number; rows: number; focused: boolean; still: boolean }
  | { type: 'props'; id: number; props: unknown }
  | { type: 'size'; id: number; columns: number; rows: number }
  | { type: 'focused'; id: number; on: boolean } // the window has the focus
  | { type: 'still'; id: number; on: boolean } // the person asked for less motion
  | { type: 'render'; id: number }
  | { type: 'pointer'; id: number; event: PointerInput }
  | { type: 'key'; id: number; event: KeyInput }
  | { type: 'tick'; id: number; timer: number }
  | { type: 'held'; id: number; handle: number; event: unknown } // the handler of an element, by the number its tree gave it
  | { type: 'drop'; id: number; handles: number[] }
  | { type: 'unmount'; id: number }
  | { type: 'ping'; turn: number };

const id = z.number().int().nonnegative();
const words = z.string().transform((text) => text.slice(0, 500));
export const FromFrameSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('loaded') }),
  z.strictObject({ type: z.literal('failed'), message: words }), // it could not load; the frame is over
  z.strictObject({ type: z.literal('over'), message: words }), // the frame's own document ended the worker
  z.strictObject({ type: z.literal('pong'), turn: id }),
  z.strictObject({ type: z.literal('log'), text: words }),
  z.strictObject({ type: z.literal('drawn'), id, tree: z.string(), pointer: z.boolean(), key: z.boolean() }),
  z.strictObject({ type: z.literal('schedule'), id }),
  z.strictObject({ type: z.literal('post'), id, data: z.string().max(POST_MAX) }),
  z.strictObject({ type: z.literal('timer'), id, timer: id, ms: z.number() }),
  z.strictObject({ type: z.literal('untimer'), id, timer: id }),
  z.strictObject({ type: z.literal('fault'), id, during: z.string().max(16), message: words }),
]);
export type FromFrame = z.infer<typeof FromFrameSchema>;
export type InstanceMessage = Extract<FromFrame, { id: number }>;

/** A message as the frame sent it; null for anything off the protocol. */
export function readFromFrame(data: unknown): FromFrame | null {
  if (typeof data !== 'string' || data.length > MESSAGE_MAX) return null;
  try {
    const parsed = FromFrameSchema.safeParse(JSON.parse(data));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
