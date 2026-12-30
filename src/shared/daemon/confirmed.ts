// What a person confirmed of an update of another machine, as its installer is told it (RW11 H5;
// docs/doperpowers/specs/2026-12-30-rw11-h5-restart-update-design.md, "Update"): `mawsd install --update <this, as JSON>`.
// The app that asks and the release that arrives are one build, so nothing here is read by another.
import * as z from 'zod';
import { MachineRefSchema } from '../machine/ref';

export const ConfirmedSchema = z.strictObject({
  ref: MachineRefSchema,
  key: z.string().min(1).max(128), // the id of the machine's own key
  ran: z.string().min(1).max(128).nullable(), // the release that ran, or the current one where none did; null: there was neither
  asked: z.string().regex(/^[0-9a-f]{40}$/), // the build asked for, by its full commit
});
export type Confirmed = z.infer<typeof ConfirmedSchema>;

/** The installer flips nothing once this has passed since it began: an older build after that is an answer. */
export const UPDATE_LASTS_MS = 600_000;
/** Free space that must be left once the release lies there: a new mawsd writes before anybody could make room. */
export const UPDATE_ROOM_BYTES = 128 * 1024 * 1024;
