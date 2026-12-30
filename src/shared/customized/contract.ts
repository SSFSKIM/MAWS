// How a machine is set up for its owner's chats, as it says it itself and as this Mac compares it with its own (RW10 G11,
// docs/doperpowers/specs/2026-12-30-rw10-g11-machine-setup-design.md). One statement for both sides: the engine host reads
// it (src/engine-host/customization/look.ts), the endpoint answers another machine's owner with it, and main compares two of
// them (./compare.ts) and tells the window what is the same and what isn't.
//
// A statement holds names and what is plainly no secret (./plain.ts). Everything else is a `mark`: a digest under a key the
// asker made for this one look, so that two machines can be compared without either reading the other. Whoever adds a field
// asks first whether a person could have put a key into it; if so it is a mark.
//
// `read: false` on a kind: it couldn't be read whole, so nothing is claimed of what isn't in it.
import * as z from 'zod';
import { scriptPath } from './plain';

/** The endpoint answers `MACHINE_CUSTOMIZED_CALL`; asked of nobody who didn't list it. */
export const MACHINE_CUSTOMIZED_CAPABILITY = 'rl2.machine-customized';
export const MACHINE_CUSTOMIZED_CALL = 'machine.customized';

export const LOOK_BOUNDS = { rows: 1024, files: 500, allFiles: 4000, programs: 64, name: 256 } as const;

const Name = z.string().min(1).max(LOOK_BOUNDS.name);
const Mark = z.string().regex(/^[\w-]{22}$/); // ./marks.ts
const kind = <T extends z.ZodType>(row: T) => z.strictObject({ read: z.boolean(), rows: z.array(row).max(LOOK_BOUNDS.rows) });

/**
 * `key`: made for one look, 32 bytes in hex; it is in no log and is gone with the answer. `programs`: the names of the
 * programs this Mac's own setup starts, of which the machine says whether it has them.
 */
export const LookInputSchema = z.strictObject({ key: z.string().regex(/^[0-9a-f]{64}$/), programs: z.array(Name).max(LOOK_BOUNDS.programs), scripts: z.array(z.string().max(1024).refine(scriptPath)).max(LOOK_BOUNDS.programs).optional() });
export type LookInput = z.infer<typeof LookInputSchema>;

/** What a plugin brings that runs by itself on the machine. */
export const RUNS = ['hooks', 'servers', 'monitors', 'mods'] as const;
export type Runs = (typeof RUNS)[number];

export const PluginRowSchema = z.strictObject({
  id: Name, // `<name>@<marketplace>`
  version: z.string().max(LOOK_BOUNDS.name).nullable(),
  on: z.boolean(),
  faulty: z.boolean(), // Claude Code lists errors for it
  runs: z.array(z.string().max(32)).nullable(), // of RUNS, or what a later MAWS knows; null: its files weren't read
  options: z.literal(true).optional(), // it has options of its own to set
  needs: z.array(Name).max(64).optional(), // the plugins Claude Code adds with it, `<name>@<marketplace>`
  set: z.array(z.strictObject({ name: Name, mark: Mark })).nullable(), // its plain values that are set; null: the file they are in wasn't read
});
export const MarketplaceRowSchema = z.strictObject({
  name: Name,
  from: z.string().max(LOOK_BOUNDS.name).nullable(), // `owner/repository`, or the host of an address; null: neither can be said plainly
  local: z.boolean(), // a folder of that machine
  mark: Mark, // of its whole source
});
const FileSchema = z.strictObject({
  path: z.string().min(1).max(1024), // below the folder
  size: z.number().int().nonnegative(),
  at: z.number().int().nonnegative(), // changed last, in ms
  mark: Mark,
  program: z.literal(true).optional(), // it can be run
  key: z.literal(true).optional(), // it looks like it holds a key: never sent by itself
});
export type LookFile = z.infer<typeof FileSchema>;
const ByPath = z.literal(true).optional(); // it names its program by a path, so whether another machine has it isn't asked
/** Why the files of something aren't told: it lies where this isn't looked, or there is more of it than is compared. */
export const UNTOLD = ['elsewhere', 'too-large', 'unread'] as const;
export const SkillRowSchema = z.strictObject({ id: Name, about: z.string().max(400).optional() /* what it says of itself */, files: z.array(FileSchema).max(LOOK_BOUNDS.files).nullable(), why: z.enum(UNTOLD).optional() }); // `id`: its folder's name
export const INSTRUCTIONS = ['memory', 'rule', 'agent', 'command', 'style'] as const;
export type InstructionKind = (typeof INSTRUCTIONS)[number];
export const InstructionRowSchema = z.strictObject({ id: z.string().min(1).max(1024) /* its path below Claude's folder */, is: z.enum(INSTRUCTIONS), file: FileSchema.nullable(), why: z.enum(UNTOLD).optional() });
export const ConnectorRowSchema = z.strictObject({
  id: Name,
  private: z.literal(true).optional(), // the URL of a MAWS chat connector cannot go on a command line
  transport: z.enum(['stdio', 'http', 'sse', 'ws', 'unknown']),
  host: z.string().max(LOOK_BOUNDS.name).nullable(), // of its address
  program: z.string().max(LOOK_BOUNDS.name).nullable(), // that it starts
  byPath: ByPath,
  found: z.boolean().nullable(), // that program is on the machine; null: it starts none, or that isn't known
  headers: z.array(z.strictObject({ name: Name, mark: Mark })),
  variables: z.array(z.strictObject({ name: Name, mark: Mark })),
  mark: Mark, // of the rest of it: the address whole, or the program with its arguments, and whatever else is set
});
/** `value`: one that is plainly no secret. Without it the setting is told by its name alone. */
const Plain = z.union([z.string().max(200), z.number(), z.boolean()]);
export const SettingRowSchema = z.strictObject({ key: Name, value: Plain.optional(), inSettings: z.literal(true).optional(), mark: Mark });
/** One entry of a list setting, `…` in it for what isn't said, so it is no copy of it; null: it may hold a key, so that there is one is all that is said. */
export const EntryRowSchema = z.strictObject({ key: Name, entry: z.string().max(200).nullable(), mark: Mark });
/** A setting that starts a program. `on`: a hook's event. `script`: a file below Claude's folder it names, and `file` that one; null: it isn't there, or `why` it isn't known. */
export const RunRowSchema = z.strictObject({ hook: Mark.optional(), key: Name, on: Name.nullable(), program: z.string().max(LOOK_BOUNDS.name).nullable(), byPath: ByPath, found: z.boolean().nullable(), script: z.string().max(1024).nullable(), file: FileSchema.nullable(), why: z.enum(UNTOLD).optional(), mark: Mark });

export const LookSchema = z.strictObject({
  folder: z.string().max(4096), // Claude's folder on it, for its owner to open
  plugins: kind(PluginRowSchema),
  marketplaces: kind(MarketplaceRowSchema),
  skills: kind(SkillRowSchema),
  instructions: kind(InstructionRowSchema),
  connectors: kind(ConnectorRowSchema),
  // Claude Code's own settings of the person, by what may be said of them; `read` is one for its files and for all of them being here
  settings: z.strictObject({ read: z.boolean(), values: z.array(SettingRowSchema).max(LOOK_BOUNDS.rows), entries: z.array(EntryRowSchema).max(LOOK_BOUNDS.rows), runs: z.array(RunRowSchema).max(LOOK_BOUNDS.rows), variables: z.array(SettingRowSchema).max(LOOK_BOUNDS.rows) }),
  scripts: z.array(z.strictObject({ path: z.string(), file: FileSchema.nullable(), unread: z.boolean(), linked: z.literal(true).optional() })).max(LOOK_BOUNDS.programs).optional(),
  has: z.record(Name, z.boolean()), // of the asked programs
});
export type Look = z.infer<typeof LookSchema>;

/** MAWS's own of that machine, beside it. `value` null: it isn't plain. `compared` false: it fits the machine and is no difference. */
export const MawsRowSchema = z.strictObject({ key: Name, value: Plain.nullable(), mark: Mark, compared: z.boolean() });
export type MawsRow = z.infer<typeof MawsRowSchema>;
export const CustomizedSchema = z.strictObject({ look: LookSchema, maws: z.strictObject({ read: z.boolean(), rows: z.array(MawsRowSchema).max(64), connectors: z.array(ConnectorRowSchema).max(LOOK_BOUNDS.rows) /* those of its chats alone */ }) });
export type Customized = z.infer<typeof CustomizedSchema>;

/** A value said as its mark, under the look's key (./marks.ts makes one). */
export type Marks = (place: readonly string[], value: unknown) => string;
