// A folder on another of the person's machines, before any chat runs there (RW9 F1, contract X7;
// docs/doperpowers/specs/2026-12-30-rw9-f1-binding-design.md; the wire with examples: docs/protocol/folder-binding.md).
//
// The host states which folder it opened as a string, the binding: `f1.` and base64url of JSON. It is evidence and no
// permission: every call judges its sender, the place and the folder afresh (src/services/folders/bindings.ts), so it is
// not signed. Only the host reads one. An app keeps it, shows it back, and names the folder in an event by its `id`.
import * as z from 'zod';
import { MachineRefSchema } from './ref';

export const BINDING_PREFIX = 'f1.';
/** A binding holds four paths at most; one longer than this is none a host makes. */
export const BINDING_MAX = 16_384;

const AnchorSchema = z.strictObject({ dev: z.string().regex(/^\d+$/), ino: z.string().regex(/^\d+$/), birth: z.string().regex(/^\d+$/) }); // `birth` "0": the file system has none
const PlacedSchema = z.strictObject({ path: z.string().startsWith('/'), anchor: AnchorSchema });
export type Placed = z.infer<typeof PlacedSchema>;

/** What the host states of the folder it opened. Its keys are written in this order, so one folder makes one string. */
export const BindingSchema = z.strictObject({
  machine: z.string(),
  /** The word that stands for the member's and the machine's enrollment (src/endpoint/standing.ts): another after either is enrolled again. */
  enrollment: z.string(),
  folder: PlacedSchema,
  /** The mount the folder lies on: where its disk isn't mounted, the folder isn't gone. */
  mount: z.string().startsWith('/'),
  /** The checkout the folder is in. Compared only for what acts on it: a plain folder that becomes a repository is still that folder. */
  repository: z.strictObject({ top: PlacedSchema, gitDir: PlacedSchema, commonDir: PlacedSchema }).optional(),
});
export type Binding = z.infer<typeof BindingSchema>;

/**
 * Why the host refuses to act on a folder. An app reads one it doesn't know as `unreadable`: a later host may have more.
 * `unconfirmed`: the same place by all that can be told, but not proven the same folder; the person opens it again once.
 */
export const FOLDER_REASONS = [
  'owners-only', // the caller isn't one of the machine's member owners
  'enrollment', // the person or the machine was enrolled again since
  'gone', 'unreadable', 'replaced', 'unconfirmed',
  'protected', // macOS protects it, and this person hasn't opened it since the host started
  'outside-home', 'symlink-escape', 'no-folder', // no folder that can be opened there
  'out-of-reach', // open, and a chat can start there; its files, Git and terminals aren't given
  'repository-replaced', // still that folder, but no longer that checkout
  'repository-new', // still that folder, which was in no repository when it was opened and is in one now
  'no-repository', // the folder is in none, and wasn't
] as const;
export type FolderReason = (typeof FOLDER_REASONS)[number];
export const isFolderReason = (value: string): value is FolderReason => (FOLDER_REASONS as readonly string[]).includes(value);

/** The folder a not yet started chat is to work in, as its host opened it. */
export const ChosenFolderSchema = z.strictObject({ path: z.string(), id: z.string(), binding: z.string().max(BINDING_MAX) });
export type ChosenFolder = z.infer<typeof ChosenFolderSchema>;

/**
 * Where a chat not started yet is to run when that isn't this Mac, in the form its setup intent keeps
 * (`intent.elsewhere`). While it stands the chat has no folder on this Mac, whatever its `location` says.
 */
export const ElsewhereSchema = z.strictObject({
  machine: MachineRefSchema,
  name: z.string(), // the machine's, for words
  checkout: z.string().nullable(), // the project's checkout or the folder chosen there, HOME_CHECKOUT, or null: none chosen yet
  key: z.string().nullable(), // the org project of the chat's own project on this Mac that `checkout` was chosen for; null: a place chosen on the machine itself
  label: z.string().optional(),
  registry: z.string().optional(),
  /** Absent where the host wasn't asked (an older one) or hasn't answered. */
  folder: ChosenFolderSchema.optional(),
});
export type Elsewhere = z.infer<typeof ElsewhereSchema>;
