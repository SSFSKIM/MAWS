// X2 `settings.*`: the persisted app settings and the theme resolved from them (charter §12 C1 *Theme switching*).
// Version 2 (C5): the keymap overrides and the notification policy. Version 3 (C11): the engine binary, the gateway
// policy, the near-limit threshold, the monospace font and the per-kind notification switches. Version 4 (C12): the
// memory budget. Version 5 (W2): the transcript's width. Version 6 (W3): the mode a session takes when the engine refuses
// auto. Version 7 (W7): the memory budget's switch. Version 8 (W13): the engine's pin retired (MAWS runs the installed
// Claude Code). Version 9 (E9): the dictation recognizer's locale. Version 10 (E10): the background supervisor. Version 11 (E4a): the in-app browser. Version 12 (cua #90): the bookmarks bar's switch. Version 13 (P2-C): the built-in mods and the owner channel's two notification groups. Version 14 (P3-D): the design-system defaults. Version 15 (P4-B1): the documents' comments view. Version 16 (P4-R8): the MCP servers MAWS passes to the sessions it launches. Version 17 (P4-A2): the launch profile those sessions run under. Version 18 (UX1): inactive-session archive and completed-turn notifications. Version 19: the launch profile's output style removed (the owner's ruling of 2026-10-28). Version 20 (P5 O2): the supervisor's shape. Version 21 (P5 O3-A): the file splits by owner
// (docs/doperpowers/plans/2026-10-28-p5-o3-spine.md §3): `settings.json` keeps the client's fields at version 21 and
// `machine-settings.json` takes the machine's on a version line of its own from 1 (both schemas below), while the
// renderer keeps one merged `Settings` whose version is the client file's. Migrations live in
// `src/shared/settings/defaults.ts`, run by main's stores; the schema never defaults.
// Board ticket 421 (docs/doperpowers/plans/2026-11-23-tool-choice.md, D4): a third file,
// `machine-session-defaults.json`, read loosely, holds the machine's session defaults (the set of MAWS's tools);
// neither schema above changes.
import * as z from 'zod';
import { BUILD_F_ACTION_IDS } from '../../keymap/build-f'; // U6a (UC-14)
import { CHORD_PATTERN } from '../../keymap/chord';
import type { CommandSpec } from './common';
// W3 start
import { EffortSchema } from '../../engine/launch-spec';
import { PermissionModeSchema } from '../../graph/enums';
// W3 end
// C7 start
import { UsageSnapshotSchema } from '../../usage/types';
// C7 end
// E4a start
import { isSearchUrlTemplate } from '../../browser/url';
// E4a end
import { AppMcpServersSchema } from '../../engine/app-mcp-servers'; // P4-R8
import { LaunchProfileSchema } from '../../engine/launch-profile'; // P4-A2
import { RouteSchema } from '../../engine/route'; // P5 O7 M9
import { MawsToolSetSchema } from '../../maws/tool-set'; // board ticket 421

export const ThemeSettingSchema = z.enum(['light', 'dark', 'system']);
export type ThemeSetting = z.infer<typeof ThemeSettingSchema>;

export const ChordSchema = z.string().regex(CHORD_PATTERN); // Electron accelerator syntax, readable by parseChord

// C11 start: the sections version 3 adds (C11 execution document, Interfaces "Settings, version 3").
// The groups C5's notifier maps X1's attention kinds to (src/main/attention/notifier.ts GROUP): approvals = permission,
// dialog, elicitation; questions = question; planReviews = plan; errors = error, interrupted, auto_mode_unavailable;
// heldPeerMessages = held_peer_message (not actionable, so it never notifies in P0).
// P2-C (version 13): asyncInput = async_input (a question an agent left), essential = essential_unread (a must-read).
export const NotificationKindsSchema = z.strictObject({
  turnFinished: z.boolean(), // UX1: v17 → v18 supplies the default
  approvals: z.boolean(), questions: z.boolean(), planReviews: z.boolean(), errors: z.boolean(), heldPeerMessages: z.boolean(),
  // P2-C start (2026-10-09)
  asyncInput: z.boolean(), essential: z.boolean(),
  // P2-C end
});
export type NotificationKinds = z.infer<typeof NotificationKindsSchema>;
// A chosen engine binary is named by absolute path (§4.1); macOS paths only.
export const AbsolutePathSchema = z.string().refine((path) => path.startsWith('/'), { message: 'must be an absolute path' });
const EngineSettingsSchema = z.strictObject({
  binaryPath: AbsolutePathSchema.nullable(), // null = the installed Claude Code, resolved per launch (W13; engine-host/binary-info.ts)
  subagentModel: z.string().nullable(), // the default CLAUDE_CODE_SUBAGENT_MODEL for new sessions; null = the captured shell's value
  // C12 start: version 4, the memory budget (C12 execution document, Interfaces "Settings, version 4"; charter §4.4).
  // memoryBudgetMiB: the limit on the sum of the engine process trees; null = 25% of physical memory.
  // statefulMcpServers: MCP server names, exactly as system/init reports them, whose state dies with their process; a
  // connected or connecting one keeps its session live under the budget.
  memoryBudgetMiB: z.number().int().min(512).nullable(),
  statefulMcpServers: z.array(z.string().min(1).max(200)).max(64),
  // C12 end
  // W7: version 7, the budget's switch (charter §4.4 as amended 2026-10-01): off, no process is released for the budget
  // and engine processes never exit on their own; the two fields above are kept for when it is on again. An object, so
  // a patch replaces it whole.
  memoryBudget: z.strictObject({ enabled: z.boolean() }),
  // P4-R8: version 16, the MCP servers MAWS passes to every session it launches (`--mcp-config`) and to no terminal
  // session; an HTTP server by name and URL, replaced whole by a patch (src/shared/engine/app-mcp-servers.ts)
  mcpServers: AppMcpServersSchema,
  // P4-A2: version 17, the launch profile every session MAWS launches runs under (the owner's ruling of 2026-10-21: one
  // profile, set here, never chosen per session): which of the user's plugins load and whose hooks apply (version 19: no
  // output style, the user's always); flag-level `--settings` keys only, the user scope by default
  // (src/shared/engine/launch-profile.ts). Replaced whole by a patch.
  launchProfile: LaunchProfileSchema,
});
const GatewaySettingsSchema = z.strictObject({
  defaultRoute: z.enum(['gateway', 'direct']), // D-19: 'gateway'; seeds C10's intent.gateway
  relayUnreachable: z.enum(['ask', 'wait', 'direct']), // the launch policy C10's session.start consults
  offerDirect: z.boolean(), // the per-session Direct option; D-19's fallback stays when the relay is unreachable
});
const UsageSettingsSchema = z.strictObject({ nearLimitPercent: z.number().int().min(50).max(100) }); // C7's banner threshold
// W2: Claude Desktop's three transcript widths (charter §6 as amended 2026-10-01): the column the transcript and the
// composer share, set on the root as --measure.
export const TRANSCRIPT_WIDTHS = [768, 960, 1280] as const;
export const TranscriptWidthSchema = z.union([z.literal(768), z.literal(960), z.literal(1280)]);
export type TranscriptWidth = z.infer<typeof TranscriptWidthSchema>;
const AppearanceSettingsSchema = z.strictObject({
  monoFont: z.string().min(1).max(200).nullable(), // prepended to --font-mono; null = the token stack
  transcriptWidth: TranscriptWidthSchema, // W2, version 5
});
const NotificationSettingsSchema = z.strictObject({ enabled: z.boolean(), sound: z.boolean(), kinds: NotificationKindsSchema });
// C11 end
// W3: charter D-18 and §5.1 as amended 2026-10-01: when the engine refuses auto for a session (a model without auto mode,
// fast mode, the circuit breaker, settings), MAWS sets this mode explicitly and says so; any engine mode but auto.
export const AutoFallbackSchema = PermissionModeSchema.exclude(['auto']);
export type AutoFallback = z.infer<typeof AutoFallbackSchema>;
const PermissionsSettingsSchema = z.strictObject({ autoFallback: AutoFallbackSchema });
// E9 start: version 9, push-to-talk dictation (E9 execution document, Interfaces "Settings version 9"). The recognizer's
// locale as a BCP-47 identifier (`en-US`); null = the system's current locale, which the helper resolves at each capture.
export const VoiceSettingsSchema = z.strictObject({ locale: z.string().min(2).max(32).nullable() });
// E9 end
// E10 start: version 10, the background supervisor (E10 execution document, Interfaces "Settings version 10"; A-29 (4)).
// idleExitMinutes: how long the supervisor waits, with no app connected and no live session, before it exits (and how
// long a kept session with no hard reason runs while no app is connected); null = never. Perf-under-load M14 (DL-17): also
// how long an idle session's engine runs on a laptop, tabbed or not, before it is released; 15 by default (10 before). keepRunningDefault: whether
// "Quit and keep sessions running" is the quit question's default button when work is in flight.
export const MAX_IDLE_MINUTES = 1440; // a day; host.configure's millisecond cap is derived from it (schema/host.ts)
// P5 O2 M7 (version 20; docs/doperpowers/plans/2026-10-27-p5-o2-mawsd.md, M7 "The shape setting"): shape, where the
// sessions and terminals run, read once per launch before the hosts start: `daemon` (under the machine daemon, `mawsd`)
// or `embedded` (the app's own engine host and pty host, as before P5 O2).
export const SupervisorShapeSchema = z.enum(['embedded', 'daemon']);
export type SupervisorShape = z.infer<typeof SupervisorShapeSchema>;
export const SupervisorSettingsSchema = z.strictObject({ idleExitMinutes: z.number().int().min(1).max(MAX_IDLE_MINUTES).nullable(), keepRunningDefault: z.boolean(), shape: SupervisorShapeSchema });
// E10 end
// E4a start: version 11, the in-app browser (E4a execution document, Interfaces "X15: settings 11"). profile: the imported
// Chrome profile's directory whose partition new tabs open in (E4b lists them in profiles.json); null = the default
// partition. searchUrl: the address bar's search, an http(s) template where %s stands for the query (refused rather than
// trimmed: zod's url check trims, and validators never transform). linkTarget: where a page's new-window links open
// (Decision Log 11): a new tab of the same session, or the system browser.
export const BrowserSettingsSchema = z.strictObject({
  profile: z.string().min(1).max(200).nullable(),
  searchUrl: z.string().max(2048).refine(isSearchUrlTemplate, { message: 'not an http or https URL with %s' }),
  linkTarget: z.enum(['in-app', 'external']),
  // cua #90: version 12, whether an imported profile's tabs show its bookmarks bar (⌘⇧B in the browser, Settings › Browser)
  bookmarksBar: z.enum(['shown', 'hidden']),
});
export type BrowserSettings = z.infer<typeof BrowserSettingsSchema>;
// E4a end
// P2-C start (2026-10-09): version 13, the built-in mods (the P2-C document, §9; X20): the to-human lane's app switch.
// A session's own override lives in the index (`owner_channel_sessions`), never here.
export const ModsSettingsSchema = z.strictObject({ toHuman: z.strictObject({ enabled: z.boolean() }) });
export type ModsSettings = z.infer<typeof ModsSettingsSchema>;
// P2-C end
// P3-D start (2026-10-13): version 14, the design-system defaults (docs/doperpowers/plans/2026-10-12-p3-d-design-systems.md
// D9; the P3 interface ledger's §6 slot): the owner's default system and each Space's, by artifact id. null is the
// house system; a deleted or missing id is skipped down the chain (own, Space, owner, house), never an error. Main
// relays them to the engine host (`artifacts.setDefaults`, src/main/artifacts/defaults.ts), which resolves the chain.
export const ArtifactsSettingsSchema = z.strictObject({
  defaultDesignSystem: z.uuid().nullable(),
  spaceDesignSystems: z.record(z.uuid(), z.uuid()), // Space id → design system id
  // P4-B1 (X36; the P4 interface ledger's §6 slot): version 15, View › Comments for every document: Expand (cards in the
  // margin), Minimize (icons at the anchors), Hide (an empty margin); per user, so it lives here and not on the artifact
  commentsView: z.enum(['expand', 'minimize', 'hide']),
  // WR 73: additive at v17; absent/null uses the routed account's name, or a neutral label, never the OS login.
  exportAuthorName: z.string().trim().min(1).max(200).nullable().optional(),
});
export type ArtifactsSettings = z.infer<typeof ArtifactsSettingsSchema>;
// P3-D end

export const SessionSettingsSchema = z.strictObject({ archiveInactiveDays: z.union([z.literal(7), z.literal(14), z.literal(30)]).nullable() });

export const SettingsSchema = z.strictObject({
  version: z.literal(21), // C11: version 3; C12: version 4 (engine.memoryBudgetMiB, engine.statefulMcpServers); W2: version 5 (appearance.transcriptWidth); W3: version 6 (permissions.autoFallback); W7: version 7 (engine.memoryBudget); W13: version 8 (engine.pinnedVersion removed); E9: version 9 (voice); E10: version 10 (supervisor); E4a: version 11 (browser); cua #90: version 12 (browser.bookmarksBar); P2-C: version 13 (mods, notifications.kinds.asyncInput and .essential); P3-D: version 14 (artifacts); P4-B1: version 15 (artifacts.commentsView); P4-R8: version 16 (engine.mcpServers); P4-A2: version 17 (engine.launchProfile); UX1: version 18 (sessions.archiveInactiveDays, notifications.kinds.turnFinished); version 19 (engine.launchProfile.outputStyle removed); P5 O2: version 20 (supervisor.shape); P5 O3-A: version 21, the client file's (the merged settings have no file of their own; the split by owner below)
  theme: ThemeSettingSchema,
  // Overrides only; null unbinds; absent means the default. `partialRecord`, because zod 4's enum-keyed `record` is
  // exhaustive and would reject `{}` and every single override; unknown keys are still rejected. U6a (UC-14): keyed by
  // the ids build F knows, not the table's, so what the file may hold does not widen when a row is added and F can always
  // read it; a row F does not know takes no rebinding meanwhile (`isRebindable`). The client file, the patch and the
  // version 2 file's migration share this one definition.
  keymap: z.partialRecord(z.enum(BUILD_F_ACTION_IDS), ChordSchema.nullable()),
  notifications: NotificationSettingsSchema, // C11: C5's two fields plus kinds
  // C11 start
  engine: EngineSettingsSchema,
  gateway: GatewaySettingsSchema,
  usage: UsageSettingsSchema,
  appearance: AppearanceSettingsSchema,
  // C11 end
  permissions: PermissionsSettingsSchema, // W3
  voice: VoiceSettingsSchema, // E9
  supervisor: SupervisorSettingsSchema, // E10
  browser: BrowserSettingsSchema, // E4a
  mods: ModsSettingsSchema, // P2-C (2026-10-09)
  artifacts: ArtifactsSettingsSchema, // P3-D (2026-10-13)
  sessions: SessionSettingsSchema, // UX1: v18 migration fills absent policy
});
export type Settings = z.infer<typeof SettingsSchema>;

// P5 O3-A start (docs/doperpowers/plans/2026-10-28-p5-o3-spine.md §3, binding; contract O3X3): each settings file has
// one owner and one writer. The client (main) writes `settings.json`, what the app draws or acts on; the machine (the
// spine, in main until O3-D) writes `machine-settings.json`, what every launch on the machine reads and `mawsd` reads
// with no app. A section both own (`supervisor`, `artifacts`) is split field by field; the machine file keeps the
// unified file's nesting, so a reader that addresses an entry by its path in the file (`engine.mcpServers`) keeps it.
// Every field of `Settings` is in exactly one of the two (defaults.test.ts holds the partition to §3's table).
export const CLIENT_SETTINGS_VERSION = 21;
export const MACHINE_SETTINGS_VERSION = 1;
export const ClientSettingsSchema = z.strictObject({
  version: z.literal(CLIENT_SETTINGS_VERSION),
  theme: SettingsSchema.shape.theme,
  keymap: SettingsSchema.shape.keymap,
  notifications: SettingsSchema.shape.notifications,
  usage: SettingsSchema.shape.usage, // the status line's banner threshold
  appearance: SettingsSchema.shape.appearance,
  voice: SettingsSchema.shape.voice,
  browser: SettingsSchema.shape.browser,
  supervisor: SupervisorSettingsSchema.omit({ idleExitMinutes: true }), // the shape, read before any daemon; the quit question's default
  artifacts: ArtifactsSettingsSchema.pick({ commentsView: true, exportAuthorName: true }), // a view preference; the name on the app's exports
});
export type ClientSettings = z.infer<typeof ClientSettingsSchema>;
export const MachineSettingsSchema = z.strictObject({
  version: z.literal(MACHINE_SETTINGS_VERSION),
  engine: SettingsSchema.shape.engine, // every launch on the machine
  gateway: SettingsSchema.shape.gateway, // the inference route is per machine (RL6)
  permissions: SettingsSchema.shape.permissions, // applied at launch by the session service
  mods: SettingsSchema.shape.mods, // the owner channel's launch decision
  supervisor: SupervisorSettingsSchema.pick({ idleExitMinutes: true }), // the engine host's idle time; mawsd reads it with no app
  artifacts: ArtifactsSettingsSchema.pick({ defaultDesignSystem: true, spaceDesignSystems: true }), // relayed to the engine host's store
  sessions: SettingsSchema.shape.sessions, // the sweep
});
export type MachineSettings = z.infer<typeof MachineSettingsSchema>;
// P5 O3-A end

// P5 O7 M9 (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, M9 "The default, without a v2"; Interfaces §U): the
// machine's default route, in `<profile>/machine-route.json` beside `machine-settings.json`, which stays at version 1
// with no new property (an older build strict-parses it, and a changed `version` literal is a wire major). Only builds
// from M9 on read it; `resolveDefaultRoute` (src/shared/settings/defaults.ts) resolves the default with or without it.
export const MACHINE_ROUTE_VERSION = 1;
export const MachineRouteSchema = z.strictObject({ version: z.literal(MACHINE_ROUTE_VERSION), defaultRoute: RouteSchema });
export type MachineRoute = z.infer<typeof MachineRouteSchema>;

// Board ticket 421 (docs/doperpowers/plans/2026-11-23-tool-choice.md, D4, Interfaces §G and "The settings migration"): the
// machine's per-machine session defaults, in `<profile>/machine-session-defaults.json` beside `machine-settings.json`,
// which gains no property, written by the spine under the same lock. Read loosely: a key a later build adds is kept
// across this build's write, so the next per-machine default needs no file of its own. `mawsTools`: the set of MAWS's
// tools a new session's intent starts from (absent: the full set). Only builds from ticket 421 on read it.
export const MACHINE_SESSION_DEFAULTS_VERSION = 1;
export const MachineSessionDefaultsSchema = z.looseObject({ version: z.literal(MACHINE_SESSION_DEFAULTS_VERSION), mawsTools: MawsToolSetSchema.optional() });
export type MachineSessionDefaults = z.infer<typeof MachineSessionDefaultsSchema>;

// Performance under load M14 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, Design §3 "One clock", DL-17):
// the machine file's migrations, numbered beside its version, which stays 1 (a changed literal is a wire major: P5 O7
// M9). `<profile>/machine-migrations.json` holds `applied`, how many of them no longer run on this machine's file; it is
// written only when this build writes a value a pending migration would change, so a value the person chose here is
// never migrated. Read loosely, like the session defaults. Only builds from M14 on read it.
export const MACHINE_MIGRATIONS_VERSION = 1;
export const MachineMigrationsSchema = z.looseObject({ version: z.literal(MACHINE_MIGRATIONS_VERSION), applied: z.number().int().min(0) });
export type MachineMigrations = z.infer<typeof MachineMigrationsSchema>;

// C11: a section is patched by field (each section `.partial()`), and `notifications.kinds` one level further, so one
// kind is patched alone; `applySettingsPatch` (src/shared/settings/defaults.ts) is the one merge. The keymap is a
// record of overrides and is replaced whole, so an override is removed by leaving it out.
export const SettingsPatchSchema = z.strictObject({
  theme: ThemeSettingSchema.optional(),
  keymap: SettingsSchema.shape.keymap.optional(),
  notifications: z.strictObject({ enabled: z.boolean().optional(), sound: z.boolean().optional(), kinds: NotificationKindsSchema.partial().extend({ turnFinished: z.boolean().optional() }).optional() }).optional(),
  engine: EngineSettingsSchema.partial().optional(),
  gateway: GatewaySettingsSchema.partial().optional(),
  usage: UsageSettingsSchema.partial().optional(),
  appearance: AppearanceSettingsSchema.partial().optional(),
  permissions: PermissionsSettingsSchema.partial().optional(), // W3
  voice: VoiceSettingsSchema.partial().optional(), // E9
  supervisor: SupervisorSettingsSchema.partial().optional(), // E10
  browser: BrowserSettingsSchema.partial().optional(), // E4a
  // P2-C start (2026-10-09): a mod's fields are patched one by one, so the to-human switch is written alone
  mods: z.strictObject({ toHuman: ModsSettingsSchema.shape.toHuman.partial().optional() }).optional(),
  // P2-C end
  // P3-D start (2026-10-13): field by field; the Spaces' record is replaced whole, so a Space's default is removed by
  // leaving it out
  artifacts: ArtifactsSettingsSchema.partial().optional(),
  sessions: SessionSettingsSchema.partial().optional(),
  // P3-D end
});
export type SettingsPatch = z.infer<typeof SettingsPatchSchema>;
// P5 O3-D (docs/doperpowers/plans/2026-10-29-p5-o3-d-cutover.md, Interfaces §G): a patch of the machine half alone, the
// shape `machineSettings.set` takes: the machine file's sections, each patched by field as `SettingsPatchSchema` patches
// it, the shared sections narrowed to the machine's fields.
export const MachineSettingsPatchSchema = z.strictObject({
  engine: SettingsPatchSchema.shape.engine,
  gateway: SettingsPatchSchema.shape.gateway,
  permissions: SettingsPatchSchema.shape.permissions,
  mods: SettingsPatchSchema.shape.mods,
  supervisor: MachineSettingsSchema.shape.supervisor.partial().optional(),
  artifacts: MachineSettingsSchema.shape.artifacts.partial().optional(),
  sessions: SettingsPatchSchema.shape.sessions,
});
export type MachineSettingsPatch = z.infer<typeof MachineSettingsPatchSchema>;

export const SettingsStateSchema = z.strictObject({ settings: SettingsSchema, resolvedTheme: z.enum(['light', 'dark']) });
export type SettingsState = z.infer<typeof SettingsStateSchema>;

// C7 start: the account usage main reads from ClaudeUsage's files (C7 execution document, Interfaces "Status line
// popovers and usage"). `settings.usage` answers the snapshot with `pinsFor` filled for the engine session ids it names;
// `settings.usageChanged` carries the next snapshot when the files change, `pinsFor` for the ids the last call named.
const c7Commands = {
  'settings.usage': { input: z.strictObject({ engineSessionIds: z.array(z.string()).max(64) }), output: UsageSnapshotSchema, owner: 'main' },
} as const satisfies Record<`settings.${string}`, CommandSpec<z.ZodType, z.ZodType>>;
const c7Events = {
  'settings.usageChanged': UsageSnapshotSchema,
} as const satisfies Record<`settings.${string}`, z.ZodType>;
// C7 end

// C11 start: the ClaudeUsage hand-off and the reveal (C11 execution document, Interfaces "X2 additions"). ClaudeUsage
// registers no URL scheme, CLI or notification interface, so a hand-off activates it by bundle id and hands the user an
// instruction naming the control in its panel. The two account-free intents carry no email field at all.
export const CLAUDE_USAGE_BUNDLE_ID = 'com.haegi.ClaudeUsage';
export const ClaudeUsageStatusSchema = z.strictObject({ installed: z.boolean(), running: z.boolean(), bundleId: z.literal(CLAUDE_USAGE_BUNDLE_ID), dataDirPresent: z.boolean(), checkedAt: z.string() });
export type ClaudeUsageStatus = z.infer<typeof ClaudeUsageStatusSchema>;
export const ClaudeUsageOpenIntentSchema = z.discriminatedUnion('intent', [
  z.strictObject({ intent: z.literal('panel') }),
  z.strictObject({ intent: z.literal('addAccount') }),
  z.strictObject({ intent: z.literal('reconnect'), accountEmail: z.string().min(1) }),
  z.strictObject({ intent: z.literal('remove'), accountEmail: z.string().min(1) }),
]);
export type ClaudeUsageOpenIntent = z.infer<typeof ClaudeUsageOpenIntentSchema>;
export const ClaudeUsageOpenResultSchema = z.strictObject({ opened: z.boolean(), reason: z.enum(['not_installed', 'launch_failed']).nullable(), instruction: z.string() });
export type ClaudeUsageOpenResult = z.infer<typeof ClaudeUsageOpenResultSchema>;
const c11Commands = {
  // installed: Spotlight knows the bundle id (cached 60 s); running: the relay's hello answered (the listener runs whenever
  // ClaudeUsage does); dataDirPresent: C7's reader found its files
  'settings.claudeUsage.status': { input: z.void(), output: ClaudeUsageStatusSchema, owner: 'main' },
  'settings.claudeUsage.open': { input: ClaudeUsageOpenIntentSchema, output: ClaudeUsageOpenResultSchema, owner: 'main' },
  // shell.showItemInFolder for a path under the engine's config home or a session's directories; never opens or edits it
  'settings.reveal': { input: z.strictObject({ path: z.string() }), output: z.strictObject({ revealed: z.boolean() }), owner: 'main' },
} as const satisfies Record<`settings.${string}`, CommandSpec<z.ZodType, z.ZodType>>;
// C11 end

// C12 start: `settings.engineApplied` answers once main's `engine.configure` push for `settings.engine` as it now stands
// has been answered by the host; its error carries the push's message. Main is the only sender of `engine.configure`.
// W13: custody of a pinned copy is retired with the pin, and `settings.engineCustody` with it.
// W3 start: what the engine will use when MAWS passes nothing (charter §5.4 and D-18 as amended 2026-10-01): the user's
// own `model`, `effortLevel` and `permissions.defaultMode` from `<CLAUDE_CONFIG_DIR or ~/.claude>/settings.json`, read
// and never written. A key the file does not set, or sets to a value the engine would not take, is null.
export const UserEngineDefaultsSchema = z.strictObject({ model: z.string().nullable(), effortLevel: EffortSchema.nullable(), defaultMode: PermissionModeSchema.nullable() });
export type UserEngineDefaults = z.infer<typeof UserEngineDefaultsSchema>;
const w3Commands = {
  'settings.userEngineDefaults': { input: z.void(), output: UserEngineDefaultsSchema, owner: 'machine' },
} as const satisfies Record<`settings.${string}`, CommandSpec<z.ZodType, z.ZodType>>;
// W3 end

const c12Commands = {
  'settings.engineApplied': { input: z.void(), output: z.void(), owner: 'machine' },
} as const satisfies Record<`settings.${string}`, CommandSpec<z.ZodType, z.ZodType>>;
// C12 end

// W6 route executor start: ClaudeUsage's loopback control API, which the usage popover's actions run through (charter
// §19, W6 route executor; the C11 execution document's popover). Main is its only caller: on every use it reads the
// token from `<ClaudeUsage data dir>/control-token` and the port from `gateway.json`; an absent token file means the
// route does not exist yet. `settings.usageControls` answers whether the API answers (`GET /claudeusage/state`) and the
// state it answered, read leniently; `settings.usageAction` runs one action and answers ClaudeUsage's result, a refusal
// (409) with ClaudeUsage's own reason and message. While the API cannot be reached, `reason` says why, and the actions
// stay as they were before it existed: disabled, with ClaudeUsage's own panel as the way.
export const UsageControlReasonSchema = z.enum([
  'no_route', // no token file, no port, a 404 or a refused connection: this ClaudeUsage has no control route
  'bad_token', // a 401, or a token file that cannot be read
  'timeout', // no answer within the client's limit
  'starting', // a 503: the relay answers but ClaudeUsage's app is not wired to it yet
  'failed', // any other status, or an answer that is not the state
]);
export type UsageControlReason = z.infer<typeof UsageControlReasonSchema>;
export const UsageControlStateSchema = z.strictObject({
  updatedAt: z.string().nullable(),
  routing: z.strictObject({ enabled: z.boolean(), ready: z.boolean(), port: z.number().int().nullable(), drainTarget: z.string().nullable(), drainTargetIsManual: z.boolean() }),
  // `status` is ClaudeUsage's own case name in snake_case; `canRoute`, `canReconnect` and `canRemove` are ClaudeUsage's
  // own word on each account's actions, null when the state does not carry them
  accounts: z.array(
    z.strictObject({ uuid: z.string(), email: z.string(), status: z.string(), isRoutingHere: z.boolean(), canRoute: z.boolean().nullable(), canReconnect: z.boolean().nullable(), canRemove: z.boolean().nullable() }),
  ),
  codex: z.array(z.strictObject({ id: z.string(), label: z.string(), isDrainTarget: z.boolean() })),
});
export type UsageControlState = z.infer<typeof UsageControlStateSchema>;
export const UsageControlsAnswerSchema = z.strictObject({ available: z.boolean(), reason: UsageControlReasonSchema.nullable(), state: UsageControlStateSchema.nullable() });
export type UsageControlsAnswer = z.infer<typeof UsageControlsAnswerSchema>;
export const UsageActionSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('route'), uuid: z.string().min(1) }), // POST /claudeusage/route
  z.strictObject({ action: z.literal('add'), email: z.string().min(1).nullable().optional() }), // POST /claudeusage/accounts/add: ClaudeUsage's sign-in sheet
  z.strictObject({ action: z.literal('reconnect'), uuid: z.string().min(1) }), // POST /claudeusage/accounts/reconnect: the same sheet
  z.strictObject({ action: z.literal('remove'), uuid: z.string().min(1), confirm: z.boolean().optional() }), // POST /claudeusage/accounts/remove: refused without confirm
  z.strictObject({ action: z.literal('panel') }), // POST /claudeusage/panel: toggles ClaudeUsage's own panel
]);
export type UsageAction = z.infer<typeof UsageActionSchema>;
// ok: `drainTarget` and `drainTargetIsManual` are the route's result (null and false for the other actions), `shown`
// whether the panel toggle left ClaudeUsage's panel on screen (null for the other actions). Not ok: a 409's `reason` and
// `message` as ClaudeUsage wrote them (its panel's own wording), or a UsageControlReason with main's own message when
// ClaudeUsage was not reached.
export const UsageActionResultSchema = z.discriminatedUnion('ok', [
  z.strictObject({ ok: z.literal(true), drainTarget: z.string().nullable(), drainTargetIsManual: z.boolean(), shown: z.boolean().nullable() }),
  z.strictObject({ ok: z.literal(false), reason: z.string(), message: z.string() }),
]);
export type UsageActionResult = z.infer<typeof UsageActionResultSchema>;
const w6RouteCommands = {
  'settings.usageControls': { input: z.void(), output: UsageControlsAnswerSchema, owner: 'main' },
  'settings.usageAction': { input: UsageActionSchema, output: UsageActionResultSchema, owner: 'main' },
} as const satisfies Record<`settings.${string}`, CommandSpec<z.ZodType, z.ZodType>>;
// W6 route executor end

export const commands = {
  'settings.get': { input: z.void(), output: SettingsStateSchema, owner: 'main' },
  'settings.set': { input: SettingsPatchSchema, output: SettingsStateSchema, owner: 'main' },
  ...c7Commands, // C7
  ...c11Commands, // C11
  ...c12Commands, // C12
  ...w3Commands, // W3
  ...w6RouteCommands, // W6 route executor
} as const satisfies Record<`settings.${string}`, CommandSpec<z.ZodType, z.ZodType>>;

export const events = {
  'settings.changed': SettingsStateSchema,
  ...c7Events, // C7
} as const satisfies Record<`settings.${string}`, z.ZodType>;
