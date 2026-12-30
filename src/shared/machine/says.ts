// X12: what a machine says of its own parts (docs/doperpowers/specs/2026-12-30-rw11-h1-machine-page-design.md, "X12's
// shape"), written by its endpoint for the reader who asks (src/endpoint/machine-says.ts) and read by every surface through
// ./condition. Nothing in it comes from a session, whoever's it is, and it holds no count, name, path, account, address,
// process id or error text: a reader who may manage the machine and doesn't see a private session in it must learn nothing
// of that session here, by a state, by a time or by when it came.
import * as z from 'zod';

/** The endpoint sends the `machine` feed and answers `MACHINE_CHECK_CALL`; asked of nobody who didn't list it. */
export const MACHINE_SAYS_CAPABILITY = 'rl2.machine-says';
/** Looks at what only a look tells (Claude Code, sminos), and answers with the whole statement. Never a command of the registry: the endpoint cuts it by who asks. */
export const MACHINE_CHECK_CALL = 'machine.check';

export const PARTS = ['maws', 'chats', 'terminals', 'claude', 'sminos'] as const;
export type Part = (typeof PARTS)[number];
/** `session`: the control of a session that runs in a terminal. */
export const ACTIVITIES = ['chat', 'session', 'terminal', 'folder', 'page'] as const;
export type Activity = (typeof ACTIVITIES)[number];

const IS = ['ok', 'restarting', 'down', 'missing', 'signed-out', 'unknown'] as const;
export type PartIs = (typeof IS)[number];
const WHY = [
  'stopped', // it ended again and again, and isn't started any more by itself
  'other-build', // another build's process holds its place and runs on
  'no-answer', // something holds its place and can't be reached
  'record', // it can't write down what is asked of it, so it takes nothing until it is restarted
  'not-running', // sminos is installed, its service isn't running
  'not-connected', // sminos has no connection to MAWS there
  'gateway', // chats there go through the gateway, so no sign-in is needed
] as const;
export type PartWhy = (typeof WHY)[number];

export interface PartSays {
  is: PartIs;
  version?: string;
  built?: string; // MAWS's own: when it was built
  why?: PartWhy;
  /** The fact is a look's, and this is when that was; absent, it is as true as the link it came over. */
  looked?: string;
  /** Claude Code's: the settings folder that was looked at, the standard one or another that the machine names. */
  settings?: 'standard' | 'other';
  /** sminos's: what it can do, in its own words, while it is connected. */
  can?: readonly string[];
}
/** What this reader's acts would find there now. `closed`: why nothing may be done by one who otherwise could. */
export interface MachineMay { chat: boolean; terminal: boolean; folder: boolean; manage: boolean; closed?: 'read-only' | 'org-old' }
/** What of a statement is kept here over a restart: never what somebody may do. */
export interface MachineFacts {
  platform?: 'darwin' | 'linux';
  parts: { readonly [K in Part]?: PartSays };
  needs: { readonly [K in Activity]?: readonly string[] }; // a part this build doesn't know is one it can't say is well
}
/** `facts` absent: this reader holds no right of the machine's own, and is told no more than that. */
export interface MachineSays {
  mark: { start: string; at: number }; // the newer of two of one start of mawsd is known by it
  may: MachineMay;
  facts?: MachineFacts;
}

/** What each activity needs of a machine of this build. */
export const NEEDS: { readonly [K in Activity]: readonly Part[] } = {
  chat: ['maws', 'chats', 'claude'],
  session: ['maws', 'sminos'],
  terminal: ['maws', 'terminals'],
  folder: ['maws'],
  page: ['maws'],
};

const isoTime = z.string().max(40).refine((at) => Number.isFinite(Date.parse(at)));
// A later build's word for a state is not known here, and never as well or broken; an unknown reason is left out.
const PartSchema = z.object({
  is: z.enum(IS).catch('unknown'),
  version: z.string().regex(/^[0-9A-Za-z.+-]{1,64}$/).optional().catch(undefined),
  built: isoTime.optional().catch(undefined),
  why: z.enum(WHY).optional().catch(undefined),
  looked: isoTime.optional(),
  settings: z.enum(['standard', 'other']).optional().catch(undefined),
  can: z.array(z.string().max(64)).max(32).readonly().optional().catch(undefined),
});
/** The facts as they cross from main to the window, which this build made. */
export const FactsSchema = z.object({
  platform: z.enum(['darwin', 'linux']).optional().catch(undefined),
  parts: z.partialRecord(z.enum(PARTS), PartSchema.optional().catch(undefined)),
  needs: z.partialRecord(z.enum(ACTIVITIES), z.array(z.string().max(64)).max(16).readonly()),
});
export const MaySchema = z.object({ chat: z.boolean(), terminal: z.boolean(), folder: z.boolean(), manage: z.boolean(), closed: z.enum(['read-only', 'org-old']).optional().catch(undefined) });
const SaysSchema = z.object({
  mark: z.object({ start: z.string().min(1).max(64), at: z.number().nonnegative() }),
  may: MaySchema,
  facts: z.unknown().optional(),
});

const known = (value: unknown, names: readonly string[]): unknown =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).filter(([name]) => names.includes(name))) : value;
const without = <T extends object>(value: T): T => Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;

/** The facts as this build reads them, from a machine or from the file that kept them; null: not facts. */
export function readFacts(value: unknown): MachineFacts | null {
  if (typeof value !== 'object' || value === null) return null;
  const { platform, parts, needs } = value as Record<string, unknown>;
  const read = FactsSchema.safeParse({ platform, parts: known(parts, PARTS), needs: known(needs, ACTIVITIES) });
  if (!read.success) return null;
  return without({ ...read.data, parts: without(Object.fromEntries(Object.entries(read.data.parts).map(([name, part]) => [name, part && without(part)]))) }) as MachineFacts;
}

/** A statement as this build reads it, whichever build wrote it; null: not one. */
export function readSays(value: unknown): MachineSays | null {
  const read = SaysSchema.safeParse(value);
  if (!read.success) return null;
  const { mark, may, facts } = read.data;
  if (facts === undefined) return { mark, may: without(may) };
  const held = readFacts(facts);
  return held === null ? null : { mark, may: without(may), facts: held };
}

/** What a statement says, apart from when it was cut: a feed has something to send when this is another. */
export const saidOf = ({ may, facts }: MachineSays): string => JSON.stringify([may, facts ?? null]);
