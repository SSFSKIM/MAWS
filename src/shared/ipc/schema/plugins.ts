// X2 `plugins.*` (E8 execution document, Interfaces "X2: plugins.*, marketplaces.*, session.reloadSkills"; P1 interface
// ledger §5): plugin management through the engine's own CLI (`claude plugin …`) in a process the engine host owns (D-1,
// D-2). Reads answer the CLI's `--json` reduced to the fields the widget shows; every mutation is an operation: a receipt
// `{ opId }` at once, then `plugins.operation` events (started, the CLI's output lines, reloading, done) and, after it,
// `plugins.changed`. Owner `engine-host` for every command. The `marketplaces.*` mutations complete on the same event.
import * as z from 'zod';
import { OperationReceiptSchema } from '../../engine/operations';
import { LooseAppSessionIdSchema } from '../../graph/ids';
import { isPluginsArgument, PLUGINS_ACTIONS, PLUGINS_SCOPES, RUNNER_ACTIONS } from '../../plugins/cli';
import type { CommandSpec } from './common';

const host = <I extends z.ZodType, O extends z.ZodType>(i: I, o: O) => ({ input: i, output: o, owner: 'engine-host' as const });
// The CLI's cwd (the session's directory): project and local scope write there.
export const PluginsCwdSchema = z.string().refine((path) => path.startsWith('/'), 'an absolute directory');
// A plugin id, a marketplace source or name: never something the CLI would read as an option.
export const PluginsArgumentSchema = z.string().max(4096).refine(isPluginsArgument, 'a value, not an option');
export const PluginsScopeSchema = z.enum(PLUGINS_SCOPES);
// The engine binary a mutation's sheet named (`plugins.env`'s `binary`): the host runs nothing when its probe now
// resolves to another (Settings › Engine changed meanwhile).
export const PluginsBinarySchema = z.string().refine((path) => path.startsWith('/'), 'the absolute path plugins.env answered');
export const AcceptCommandSchema = z.string().regex(/^[0-9a-f]{64}$/, 'the sha256 the CLI reported as shownCommand.sha256');

export const InstalledPluginSchema = z.strictObject({
  id: z.string(), // `name@marketplace` as the CLI lists it
  name: z.string(),
  marketplace: z.string(), // '' when the id names none
  version: z.string().nullable(),
  scope: z.string(), // user, project, local, or a pseudo-marketplace's (session, synced)
  enabled: z.boolean(),
  projectPath: z.string().nullable(), // a project or local record's project
  installPath: z.string(),
  errors: z.array(z.string()),
  notes: z.array(z.string()),
  // P2-B start (2026-10-09): the row's times and project facts (P2-B execution document §5.3, §5.1)
  installedAt: z.string().nullable(), // ISO, as the CLI prints it
  lastUpdated: z.string().nullable(),
  projectEnabled: z.boolean(), // the session directory's `.claude/settings.json` enables it (false when the row says nothing)
  here: z.boolean(), // its project is the session directory (realpaths compared in the host)
  coversHere: z.boolean(), // its project is the session directory or an ancestor of it
  // P2-B end
});
export type InstalledPlugin = z.infer<typeof InstalledPluginSchema>;

// P2-B start (2026-10-09): a marketplace entry's source reduced (P2-B execution document §5.3): the relative path an
// in-repository entry has, or the object's kind and locators, and its pins: the branch or tag (`ref`) and the commit
// (`sha`), both kept whatever the other says (P4-AGG M2: each Discover route keeps its own pin; `sourceKey` reads which
// pin decides the engine's fold key); nothing else of it crosses. Both pins are optional for a producer that names none.
export const PluginSourceRefSchema = z.union([z.string(), z.strictObject({ kind: z.string(), url: z.string().nullable(), repo: z.string().nullable(), path: z.string().nullable(), ref: z.string().nullable().optional(), sha: z.string().nullable().optional() })]);
export type PluginSourceRef = z.infer<typeof PluginSourceRefSchema>;
// P2-B end

export const AvailablePluginSchema = z.strictObject({
  pluginId: z.string(),
  name: z.string(),
  marketplaceName: z.string(),
  description: z.string().nullable(),
  version: z.string().nullable(),
  // P2-B start (2026-10-09)
  source: PluginSourceRefSchema.nullable(),
  installCount: z.number().int().nonnegative().nullable(), // only the CLI's own number (U3: one marketplace has them)
  // P2-B end
});
export type AvailablePlugin = z.infer<typeof AvailablePluginSchema>;

export const PluginsActionSchema = z.enum(PLUGINS_ACTIONS);

export const PLUGINS_ERROR_CODES = ['cli_failed', 'no_result', 'spawn_failed', 'timeout', 'cancelled', 'output_overflow'] as const; // output_overflow: the CLI's output passed the runner's bound
export const PluginsOutcomeSchema = z.union([
  z.strictObject({ ok: z.literal(true), result: z.record(z.string(), z.unknown()) }), // the CLI's --json object
  z.strictObject({
    ok: z.literal(false),
    error: z.strictObject({
      code: z.enum(PLUGINS_ERROR_CODES),
      message: z.string(), // the engine's own words (its `message`, or stderr's last line)
      failureCode: z.string().nullable(),
      shownCommand: z.record(z.string(), z.unknown()).nullable(), // verbatim, for the second sheet and `acceptCommand`
    }),
  }),
]);
export type PluginsOutcome = z.infer<typeof PluginsOutcomeSchema>;

export const SessionReloadSchema = z.strictObject({
  appSessionId: LooseAppSessionIdSchema, // P5 O6 M1: branded for the address codec; loose, so the wire's JSON Schema stays the plain string's
  outcome: z.enum(['reflected', 'not_reflected', 'no_expectation', 'failed']),
  error: z.string().nullable(),
});
export type SessionReload = z.infer<typeof SessionReloadSchema>;

export const PluginsOperationEventSchema = z.strictObject({
  opId: z.string(),
  action: z.enum(RUNNER_ACTIONS), // P4-AGG M4: the runner's MCP verbs (`connectors.add`, `connectors.remove`) complete here too
  target: z.string(), // the plugin id, the marketplace name, the source as typed, or the MCP server's name
  phase: z.enum(['started', 'output', 'reloading', 'done']),
  line: z.string().optional(), // phase output: one line the CLI printed (stdout or stderr), trimmed
  outcome: PluginsOutcomeSchema.optional(), // phase done
  reload: z.strictObject({ sessions: z.array(SessionReloadSchema) }).optional(), // phase done, successful mutations that reload; empty when no session was ready
});
export type PluginsOperationEvent = z.infer<typeof PluginsOperationEventSchema>;

// P2-B start (2026-10-09): `plugins.manifest` (P2-B execution document §5.5): what a plugin says about itself and what
// it contains, read from the files the host's own last listings for the cwd name, nothing executed or fetched; names,
// descriptions, kinds and counts only
export const ManifestItemRefSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('installation'), id: PluginsArgumentSchema, scope: z.string(), projectPath: z.string().nullable() }),
  z.strictObject({ kind: z.literal('available'), pluginId: PluginsArgumentSchema }),
]);
export type ManifestItemRef = z.infer<typeof ManifestItemRefSchema>;
const ManifestItemSchema = z.strictObject({ name: z.string(), description: z.string().nullable() });
export const PluginManifestViewSchema = z.strictObject({
  key: ManifestItemRefSchema,
  state: z.enum(['read', 'missing', 'unknown']), // missing: only the anchor directory is absent
  name: z.string().nullable(), displayName: z.string().nullable(), version: z.string().nullable(), marketplaceVersion: z.string().nullable(),
  description: z.string().nullable(), author: z.string().nullable(), license: z.string().nullable(), keywords: z.array(z.string()),
  needs: z.array(z.string()).optional(), // RW10 G11: the plugins it depends on, `name` or `name@marketplace`; absent: none is named
  options: z.literal(true).optional(), // RW10 G11: it has options of its own to set (`userConfig`)
  components: z.strictObject({
    mcpServers: z.array(z.strictObject({ name: z.string(), transport: z.enum(['stdio', 'http', 'sse', 'ws', 'unknown']) })), mcpBundles: z.number().int().nonnegative(),
    agents: z.array(ManifestItemSchema),
    hooks: z.array(z.strictObject({ event: z.string(), matcher: z.string().nullable() })), hookModules: z.number().int().nonnegative(),
    monitors: z.array(ManifestItemSchema),
    lspServers: z.array(z.strictObject({ name: z.string() })),
    commands: z.array(ManifestItemSchema),
    skills: z.array(ManifestItemSchema),
  }),
  partial: z.boolean(),
  problems: z.array(z.string()), // `<relative path>: not valid JSON | too large | outside the plugin | not a regular file | could not be read | unknown shape`; never an exception message or a file's value
});
export type PluginManifestView = z.infer<typeof PluginManifestViewSchema>;
// P2-B end
// P4-AGG M2 start: `plugins.marketplaceManifest` (docs/doperpowers/specs/2026-10-24-plugin-aggregator-design.md,
// Interfaces): one marketplace the engine has, read whole from its clone for Discover's catalog: its owner, and per entry
// its author, its description (P4-AGG M3: the entry's, else its plugin.json's), its source with both pins, and its contents where the plugin sits in the clone (`null`: not on disk before
// install, or not reached before the deadline, then `partial`). A marketplace the engine does not have answers `unknown`.
export const MarketplaceManifestViewSchema = z.strictObject({
  state: z.enum(['read', 'missing', 'unknown']),
  owner: z.string().nullable(),
  plugins: z.array(z.strictObject({ name: z.string(), author: z.string().nullable(), description: z.string().nullable(), source: PluginSourceRefSchema.nullable(), components: PluginManifestViewSchema.shape.components.nullable(), partial: z.boolean(), problems: z.array(z.string()) })),
});
export type MarketplaceManifestView = z.infer<typeof MarketplaceManifestViewSchema>;
// `plugins.directoryProvenance`: where the engine recorded each installed Anthropic Directory plugin's code (its
// repository key, `host/path#subpath`), read from the engine's own records in its plugins folder for the entry names
// asked; a name it has no record of is left out. `pluginsDir` is the folder read (for main's watch of it).
export const DirectoryProvenanceSchema = z.strictObject({ pluginsDir: z.string(), entries: z.array(z.strictObject({ name: z.string(), repositoryKey: z.string() })) });
// P4-AGG M2 end

const cwd = { cwd: PluginsCwdSchema };
const plugin = { ...cwd, binary: PluginsBinarySchema, plugin: PluginsArgumentSchema, scope: PluginsScopeSchema.optional() };

export const commands = {
  // reads
  'plugins.env': host(z.strictObject({}), z.strictObject({ binary: z.string().nullable(), binaryError: z.string().nullable() /* the probe's refusal when binary is null */, configHome: z.string(), globalConfig: z.string() /* the engine's global config file: <CLAUDE_CONFIG_DIR>/.claude.json, else ~/.claude.json */ })),
  'plugins.list': host(z.strictObject(cwd), z.strictObject({ plugins: z.array(InstalledPluginSchema) })),
  'plugins.available': host(z.strictObject(cwd), z.strictObject({ plugins: z.array(AvailablePluginSchema) })),
  // operations, completing on plugins.operation
  'plugins.install': host(z.strictObject({ ...plugin, acceptCommand: AcceptCommandSchema.optional() }), OperationReceiptSchema),
  'plugins.update': host(z.strictObject({ ...plugin, acceptCommand: AcceptCommandSchema.optional() }), OperationReceiptSchema),
  'plugins.uninstall': host(z.strictObject({ ...plugin, keepData: z.boolean().optional() }), OperationReceiptSchema),
  'plugins.enable': host(z.strictObject(plugin), OperationReceiptSchema),
  'plugins.disable': host(z.strictObject(plugin), OperationReceiptSchema),
  'plugins.cancel': host(z.strictObject({ opId: z.string() }), z.strictObject({ cancelled: z.boolean() })),
  // P2-B start (2026-10-09): a read of files only, admitted by the host's own last listings for the cwd
  'plugins.manifest': host(z.strictObject({ cwd: PluginsCwdSchema, items: z.array(ManifestItemRefSchema).max(256) }), z.strictObject({ manifests: z.array(PluginManifestViewSchema) })),
  // P2-B end
  'plugins.marketplaceManifest': host(z.strictObject({ cwd: PluginsCwdSchema, name: PluginsArgumentSchema }), MarketplaceManifestViewSchema), // P4-AGG M2: a read of one marketplace's clone
  'plugins.directoryProvenance': host(z.strictObject({ names: z.array(PluginsArgumentSchema).max(1000) }), DirectoryProvenanceSchema), // P4-AGG M2: the engine's records of installed directory plugins
} as const satisfies Record<`plugins.${string}`, CommandSpec<z.ZodType, z.ZodType>>;

export const events = {
  'plugins.operation': PluginsOperationEventSchema,
  'plugins.changed': z.strictObject({}),
} as const satisfies Record<`plugins.${string}`, z.ZodType>;
