// X2 `folder.*` (RW9 F1, contract X7; docs/doperpowers/specs/2026-12-30-rw9-f1-binding-design.md; the wire with examples:
// docs/protocol/folder-binding.md): a folder on another of the person's machines, before any chat runs in it. Owned by
// `machine`, so the wire manifest carries it.
//
// The five public commands go to another machine alone, over its link: the endpoint there judges who asks and hands the
// services `folder.asked` with what it found, so the services answer the public names with a refusal. The names say
// "folder" and not "project": nothing is registered.
//
// A refusal about the folder is part of an answer (`{status: 'refused', reason}`, a `FolderReason`), so an app tells it
// from a file that is missing in it, which fails as the same read of a session's file does. `reason` is a plain string:
// a later host may have more.
import * as z from 'zod';
import { BINDING_MAX, PlacedSchema } from '../../machine/folder-binding';
import type { CommandSpec } from './common';
import { FILES_READ_MAX_LENGTH, FilesChangedSchema, FilesListOutputSchema, FilesReadOutputSchema, FilesWriteInputSchema, FilesWriteOutputSchema } from './files';

const BindingString = z.string().min(1).max(BINDING_MAX);
const RefusedSchema = z.strictObject({ status: z.literal('refused'), reason: z.string(), path: z.string().optional() });
export type FolderRefused = z.infer<typeof RefusedSchema>;

/** The checkout a folder is in, read from Git's own files: no Git runs there before the folder's trust. */
export const FolderRepositorySchema = z.strictObject({
  top: z.string(),
  branch: z.string().nullable(), // null: a detached HEAD
  head: z.string().nullable(), // the commit; null before the first
  index: z.string().nullable(), // stands for the index file's bytes; null where there is none
  linked: z.boolean(), // a linked worktree: its Git directory is elsewhere
});
export type FolderRepository = z.infer<typeof FolderRepositorySchema>;

/**
 * `path`, one the person chose (`~` and `~/…` too), or `binding`, whether that is still so. One of the two. `open`: the
 * person said to open the folder macOS protects that the path is in.
 */
export const FolderOpenInputSchema = z.strictObject({ path: z.string().optional(), binding: BindingString.optional(), open: z.literal(true).optional() });
export const FolderOpenedSchema = z.strictObject({
  status: z.literal('open'),
  binding: BindingString,
  id: z.string(),
  path: z.string(), // the folder's real path
  name: z.string(),
  repository: FolderRepositorySchema.nullable(),
  tools: z.boolean(), // false: a chat can start there, but its files, Git and terminals aren't given
});
export type FolderOpened = z.infer<typeof FolderOpenedSchema>;
export const FolderOpenOutputSchema = z.discriminatedUnion('status', [FolderOpenedSchema, RefusedSchema]);

/** A path in the folder; absent in a listing: the folder itself. */
export const FolderListInputSchema = z.strictObject({ binding: BindingString, path: z.string().optional() });
/** `files.list`'s answer, less which entries Git ignores: `ignoredUnknown` says Git wasn't asked; absent, it was. */
export const FolderListOutputSchema = z.discriminatedUnion('status', [FilesListOutputSchema.extend({ status: z.literal('listed'), ignoredUnknown: z.literal(true).optional() }), RefusedSchema]);

export const FolderReadInputSchema = z.strictObject({
  binding: BindingString,
  path: z.string(),
  offset: z.number().int().min(0).optional(),
  length: z.number().int().min(1).max(FILES_READ_MAX_LENGTH).optional(),
  hash: z.boolean().optional(),
});
/** `files.read`'s answer with `version`, the same on every page read of an unchanged file. */
export const FolderReadOutputSchema = z.discriminatedUnion('status', [FilesReadOutputSchema.extend({ status: z.literal('read'), version: z.string() }), RefusedSchema]);

const FolderPathSchema = z.strictObject({ binding: BindingString, path: z.string() });
export const FolderWatchOutputSchema = z.discriminatedUnion('status', [z.strictObject({ status: z.literal('watching'), id: z.string() /* what its changes are told by */ }), RefusedSchema]);

/** RW9 F3: `files.write` in the folder. Another checkout inside it than the text was begun on fails with FILES_MOVED. */
export const FolderWriteInputSchema = FilesWriteInputSchema.omit({ appSessionId: true }).extend({ binding: BindingString });
export const FolderWriteOutputSchema = z.discriminatedUnion('status', [...FilesWriteOutputSchema.options, RefusedSchema]);
/** RW9 F5: the folder as it was found just now, for a terminal's start in it (`pty.spawnIn`). */
export const FolderPlaceOutputSchema = z.discriminatedUnion('status', [PlacedSchema.extend({ status: z.literal('placed') }), RefusedSchema]);

/** RW9 F6: the word a chat's start in the folder names it by (`session.spawn`'s `folder`): a hash, since a start's proof is shown to others. */
export const FolderEntryOutputSchema = z.discriminatedUnion('status', [z.strictObject({ status: z.literal('stands'), word: z.string() }), RefusedSchema]);

/** Who asks, as the endpoint judged: the word for their enrollment and the machine's, and the protected folders they opened. */
export const FolderAskerSchema = z.strictObject({ enrollment: z.string().min(1), opened: z.array(z.string()).max(64) });
export type FolderAsker = z.infer<typeof FolderAskerSchema>;

type AskAnswer = z.infer<typeof FolderOpenOutputSchema> | z.infer<typeof FolderListOutputSchema> | z.infer<typeof FolderReadOutputSchema> | z.infer<typeof FolderWatchOutputSchema> | z.infer<typeof FolderEntryOutputSchema> | void;
type ActAnswer = z.infer<typeof FolderWriteOutputSchema>;

export const commands = {
  'folder.open': { input: FolderOpenInputSchema, output: FolderOpenOutputSchema, owner: 'machine' },
  'folder.list': { input: FolderListInputSchema, output: FolderListOutputSchema, owner: 'machine' },
  'folder.read': { input: FolderReadInputSchema, output: FolderReadOutputSchema, owner: 'machine' },
  'folder.watch': { input: FolderPathSchema, output: FolderWatchOutputSchema, owner: 'machine' },
  'folder.unwatch': { input: FolderPathSchema, output: z.void(), owner: 'machine' },
  'folder.entry': { input: z.strictObject({ binding: BindingString }), output: FolderEntryOutputSchema, owner: 'machine' }, // RW9 F6
  'folder.write': { input: FolderWriteInputSchema, output: FolderWriteOutputSchema, owner: 'machine' }, // RW9 F3
  // main-only, the endpoint's. `command` is one of the above and `input` what the caller sent, read here by that
  // command's own schema; the answer is that command's too, and is read by it in the app that asked. On the wire it is
  // anything: named one by one here, each new ask would change what an older reader takes (docs/protocol/folder-binding.md)
  'folder.asked': { input: z.strictObject({ command: z.string(), input: z.unknown(), by: FolderAskerSchema }), output: z.unknown() as unknown as z.ZodType<AskAnswer>, owner: 'machine' },
  // RW9 F3: the same for an act (`FOLDER_ACTS`), which `machine.op` alone runs: under its operation, kept and asked about
  'folder.acted': { input: z.strictObject({ command: z.string(), input: z.unknown(), by: FolderAskerSchema }), output: z.unknown() as unknown as z.ZodType<ActAnswer>, owner: 'machine' },
  'folder.place': { input: z.strictObject({ binding: BindingString, by: FolderAskerSchema }), output: FolderPlaceOutputSchema, owner: 'machine' }, // main-only, the endpoint's
} as const satisfies Record<`folder.${string}`, CommandSpec<z.ZodType, z.ZodType>>;

/** What `folder.asked` may be asked, and the machine's `folder` feed names it by. */
export const FOLDER_ASKS = ['folder.open', 'folder.list', 'folder.read', 'folder.watch', 'folder.unwatch', 'folder.entry'] as const;
export type FolderAsk = (typeof FOLDER_ASKS)[number];
/** What `folder.acted` may be asked: what changes something there. */
export const FOLDER_ACTS = ['folder.write'] as const;
export type FolderAct = (typeof FOLDER_ACTS)[number];

/** A change in a watched directory of the folder `id`; `invalidated`: the watch has ended, list and watch again. */
export const FolderChangedSchema = z.strictObject({ id: z.string(), path: z.string(), kind: FilesChangedSchema.shape.kind });
export type FolderChanged = z.infer<typeof FolderChangedSchema>;

export const events = { 'folder.changed': FolderChangedSchema } as const satisfies Record<`folder.${string}`, z.ZodType>;
