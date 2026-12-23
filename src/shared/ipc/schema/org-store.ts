// X2 `org.store.*` (docs/doperpowers/plans/2026-12-22-hosted-store-h8-app.md, section 2, "Main to window" and "Window to
// main"): what the hub's store holds of the person's other Macs, as main's one client keeps it (src/main/store/), for a
// window to draw and press. Owned by main, as the rest of `org.*`, so outside the wire between the app, the daemon and
// the engine host.
//
// A window asks once for the whole and is then sent changes, each numbered one above the last
// (src/shared/store-client/window.ts keeps them). What main sends is the shared client's own shapes, which its guards
// held to the hub's contract as they were read, so they are named here and not restated. What a window sends is held.
import * as z from 'zod';
import type { StoreChange, StoreHeld, StorePressed } from '../../store-client/window';
import type { CommandSpec } from './common';

const isNumbered = (value: unknown): boolean => typeof value === 'object' && value !== null && Number.isSafeInteger((value as { n?: unknown }).n);
export const StoreHeldSchema = z.custom<StoreHeld>(isNumbered, 'expected what main holds of the store');
export const StoreChangeSchema = z.custom<StoreChange>(isNumbered, 'expected a change of the store');

const Name = z.string().min(1).max(512);
const Sha256 = z.string().regex(/^[0-9a-f]{64}$/);
/** The realm-local class each structured-clone hop produces (pty.ts's note). */
const Bytes = z.custom<Uint8Array>((value) => value instanceof Uint8Array, 'expected a Uint8Array');

/** One act: the record's Mac and kind, what the owner was shown of it (null where the lines carry it), and its lines. */
export const StoreActSchema = z.strictObject({
  machine: Name,
  kind: Name,
  record: Name,
  bound: z.record(z.string(), z.unknown()).nullable(),
  lines: z.array(z.looseObject({ key: z.string().min(1) })).min(1),
  bytes: z.array(Sha256),
  tried: z.literal(true).optional(), // its answers were first tried over the Mac's link: a Take back must withdraw those too
});

const PressedSchema = z.discriminatedUnion('sent', [
  z.strictObject({ sent: z.literal('recorded'), press: Name }),
  z.strictObject({ sent: z.literal('unknown'), press: Name }),
  z.strictObject({ sent: z.literal('no'), message: z.string(), press: Name.optional() }),
]) satisfies z.ZodType<StorePressed>;

/** A page of a file a record names: its type and whole size with the bytes. `gone`: main's copy or the hub has none. */
const StorePageSchema = z.discriminatedUnion('ok', [
  z.strictObject({ ok: z.literal(true), type: z.string(), bytes: z.number().int().min(0), content: Bytes }),
  z.strictObject({ ok: z.literal(false), why: z.enum(['gone', 'failed']) }),
]);

/** A picture of an answer, as the hub keeps it: `sha256`, by which the answer's line names it. */
const StoreUploadedSchema = z.discriminatedUnion('ok', [z.strictObject({ ok: z.literal(true), sha256: Sha256 }), z.strictObject({ ok: z.literal(false), message: z.string() })]);
/** Under the hub's own bound on a file; a window scales an answer's picture down to far less before it sends it. */
const UPLOAD_MAX = 25 * 1024 * 1024;

export const commands = {
  'org.store.read': { input: z.void(), output: StoreHeldSchema, owner: 'main' }, // the whole, under the number of the last change
  'org.store.press': { input: StoreActSchema, output: PressedSchema, owner: 'main' }, // `no` where nothing left this Mac or the hub refused it
  'org.store.again': { input: z.strictObject({ press: Name }), output: z.void(), owner: 'main' }, // one of unknown arrival, the same bytes again
  'org.store.cancel': { input: z.strictObject({ machine: Name, press: Name }), output: z.void(), owner: 'main' }, // Take back
  'org.store.file': { input: z.strictObject({ machine: Name, kind: Name, record: Name, sha256: Sha256, offset: z.number().int().min(0) }), output: StorePageSchema, owner: 'main' },
  'org.store.told': { input: z.strictObject({ press: Name }), output: z.boolean(), owner: 'main' }, // the window has shown what became of this act, or put its note back; false where another had
  'org.store.note': { input: z.strictObject({ press: Name, note: z.enum(['tried', 'over']) }), output: z.void(), owner: 'main' }, // of an act kept: its lines are about to go over the Mac’s link as well, or the link said what became of them; on the disk once answered
  'org.store.upload': { input: z.strictObject({ machine: Name, content: Bytes.refine((bytes) => bytes.byteLength > 0 && bytes.byteLength <= UPLOAD_MAX, 'too large, or empty') }), output: StoreUploadedSchema, owner: 'main' }, // before the press that names it
} as const satisfies Record<`org.store.${string}`, CommandSpec<z.ZodType, z.ZodType>>;

export const events = {
  'org.store.changed': StoreChangeSchema, // to every window, once one has asked: what moved
} as const satisfies Record<`org.store.${string}`, z.ZodType>;
