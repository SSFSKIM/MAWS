// The engine's remote surface as MAWS speaks it (R2; charter D-9 as amended 2026-10-01, the waves plan's R2 rulings):
// MAWS attaches once per session as surface "desktop" and draws the plain-data trees the engine's `ui.render` hooks
// answer. The shapes both sides of X2 share: the pane roster, the answer to one render ask, and the renderer's answers
// to the engine's requests (`ui_copy`, `ui_prompt_read`, `ui_prompt_fill`, `ui_prompt_suggest`). Typed from
// pass3/mods-surface-* (2.1.287) and the engine's schema text (r6 §3.7). The trees themselves stay `unknown` across X2:
// the renderer validates them node by node, as Claude Desktop does, so one malformed node draws nothing and never
// fails the whole answer.
import * as z from 'zod';
import { TRANSCRIPT_SITES } from './surface-rows';

// MAWS has one window (`window.main`); the host attaches for it before any window asks, so the client is named for it.
export const SURFACE_CLIENT_ID = 'maws-main';
// What MAWS says of itself to the engine, the one table (the mod client repair's U2): a mod is told that its placed row,
// theme or notification is drawn only when the name here is true, so an entry turns true in the commit that draws it.
// Names are the engine's own (`ui_attach`'s `draws` and `answers`). An attach under the same client replaces both lists,
// so an engine adopted by a later build's host takes that build's table at its handshake.
export interface SurfaceSupport {
  draws: Record<'Placed' | 'Theme' | 'Shader' | 'Audio' | 'ClientFocus' | 'PartCell', boolean>;
  answers: Record<'ui_copy' | 'ui_prompt_read' | 'ui_prompt_fill' | 'ui_prompt_suggest' | 'ui_read_selection' | 'ui_view', boolean>;
  notifications: boolean;
}
export const SURFACE_SUPPORT: SurfaceSupport = {
  draws: {
    Placed: true, // rows in the conversation (`session.ui.placed`)
    Theme: true, // `$.theme.set`: the look of the window and the scene behind the conversation (src/renderer/src/look/)
    Shader: false, // in that scene; without it the engine sends the Svg the Shader holds
    Audio: false, // `$.audio.play` through `ui_audio`, which the host does not carry; on macOS the engine plays the clip itself
    ClientFocus: false, // a `Client`'s `autoFocus`, and the focus ring stopping on one
    PartCell: true, // a Box offset by part of a cell; without it the engine rounds each
  },
  answers: { ui_copy: true, ui_prompt_read: true, ui_prompt_fill: true, ui_prompt_suggest: true, ui_read_selection: true, ui_view: true },
  notifications: true, // main raises them (src/main/attention/mod-notices.ts); `CLAUDE_CODE_NOTIFICATIONS_HOST` at launch; without it `$.ui.notify` answers `no-surface`
};
// What every engine with `ui_surface_v1` takes, asked again when one refuses the longer offer: a name an engine does not
// know refuses the whole attach under `answers`.
export const EARLIER_SURFACE_ANSWERS = ['ui_copy', 'ui_prompt_read', 'ui_prompt_fill', 'ui_prompt_suggest'] as const;
const named = (names: Record<string, boolean>): string[] => Object.keys(names).filter((name) => names[name]);
export const surfaceOffer = (support: SurfaceSupport = SURFACE_SUPPORT): { answers: string[]; draws: string[] } => ({ answers: named(support.answers), draws: named(support.draws) });
// The attach's viewport until a render reports the drawn one: character cells of the code font, and `isFullscreen`,
// which says the surface docks a pane beside the transcript (MAWS's panel). 2.1.287 places panes only for a client whose
// viewport carries the key (pass3/mods-surface-render-sites, the first try's `isPlaced:false`).
export const DEFAULT_SURFACE_VIEWPORT = { columns: 100, rows: 30, isFullscreen: true } as const;

export const SurfaceViewportSchema = z.strictObject({ columns: z.number().int().positive(), rows: z.number().int().positive(), isFullscreen: z.boolean().optional() });
export type SurfaceViewport = z.infer<typeof SurfaceViewportSchema>;

// R2's shell sites and R3's seven transcript sites (waves plan §2 K2).
export const SURFACE_SITES = ['AbovePrompt', 'SessionMode', 'PromptHint', 'Spinner', 'Pane', ...TRANSCRIPT_SITES] as const;
export type SurfaceSite = (typeof SURFACE_SITES)[number];
// UX wave U2b (the execution document, §E and §F): the sites MAWS asks through `session.ui.renderSite`, the command whose
// component is an open string the engine host checks against its own list (`RENDER_SITE_COMPONENTS`,
// src/engine-host/ipc.ts), since a name added to `session.ui.render`'s closed set is a wire major. A host lists them in
// its status (`uiSurface.places`); one of an earlier build says it by its refusal (`placesRefused`), and the site then
// draws MAWS's own. The instance is the engine's: a placed row's `requestId`, an agent's id, `site:command-row:<name>`,
// and for `Theme` one of `theme`, `backdrop` (the scene; the engine has no ask named Backdrop), `sound:<hash>`,
// `style:<hash>` and `image:<id>:<n>`.
export const RENDER_SITE_ONLY = ['TurnDuration', 'Placed', 'ContextMenu', 'CommandRow', 'AgentRow', 'BesidePrompt', 'AbovePromptList', 'Theme'] as const;
export type RenderSiteOnly = (typeof RENDER_SITE_ONLY)[number];
// What an engine host answers for a component it does not ask, with `invalid_input`; every build since the command has
// begun it so, which is what tells it from a bad request.
const NOT_ASKED = (component: string): string => `session.ui.renderSite does not ask ${component}:`;
export const notAskedMessage = (component: string, asked: readonly string[]): string => `${NOT_ASKED(component)} this engine host asks ${asked.join(', ')}`;
// The places a refused `session.ui.renderSite` says its host does not ask: all of them where it does not know the
// command, the one asked where it knows the command and not the place, and none where the request itself was bad.
export function placesRefused(component: RenderSiteOnly, error: { code: string; message: string }): readonly RenderSiteOnly[] {
  if (error.code === 'unknown_command') return RENDER_SITE_ONLY;
  return error.code === 'invalid_input' && error.message.startsWith(NOT_ASKED(component)) ? [component] : [];
}
export type AskedSite = SurfaceSite | RenderSiteOnly;
export const isRenderSiteOnly = (component: AskedSite): component is RenderSiteOnly => (RENDER_SITE_ONLY as readonly string[]).includes(component);
// The two sites that scroll and hold the keyboard.
export const ScrollSiteSchema = z.enum(['Pane', 'AbovePrompt']);
export type ScrollSite = z.infer<typeof ScrollSiteSchema>;

// One placed pane (the push's and the read's `panes[]`), camelCased: `closeOnEscape`, `holdToasts` default false;
// `rows` (inline) and `columns` (docked) are the sizes its content asked for, when it did. `placement` (`dock`, `full`,
// `rail`, `widget`, `inline`) and `backgroundColor` are what the plugin asked for, when it did.
export const SurfacePaneSchema = z.strictObject({
  id: z.string(),
  title: z.string(),
  plugin: z.string(),
  closeOnEscape: z.boolean(),
  holdToasts: z.boolean(),
  rows: z.number().int().nullable(),
  columns: z.number().int().nullable(),
  placement: z.string().optional(),
  backgroundColor: z.string().optional(),
});
export type SurfacePane = z.infer<typeof SurfacePaneSchema>;

export const PaneRosterSchema = z.strictObject({
  panes: z.array(SurfacePaneSchema),
  shownId: z.string().nullable(),
  focusedId: z.string().nullable(),
  focusRequestedId: z.string().nullable(), // a standing `$.ui.open({ focus: true })` the surface has yet to honour or refuse
});
export type PaneRoster = z.infer<typeof PaneRosterSchema>;
export const EMPTY_ROSTER: PaneRoster = { panes: [], shownId: null, focusedId: null, focusRequestedId: null };

// One render ask's answer: the tree (validated by the renderer), the props core was handed, whether a hook rewrote them,
// and whether any plugin hooks the site at all (false: draw MAWS's own and stop asking until the next invalidate).
// `drawnBy`, the plugins the drawing may be owed to, in chain order: the engine's word, empty for Claude Code's own and
// absent from an engine that does not say. `clientModules`, per plugin whose `Client`s the tree carries, the hash of the
// code `session.ui.clientModule` answers; a plugin absent there has none loaded, and its Clients cannot run.
export const ENGINE_NODE = { type: 'engine', ref: 0 } as const;
export const RenderAnswerSchema = z.strictObject({
  tree: z.unknown(),
  props: z.record(z.string(), z.unknown()),
  rewritten: z.boolean(),
  hooked: z.boolean(),
  drawnBy: z.array(z.string()).optional(),
  clientModules: z.record(z.string(), z.string()).optional(),
});
export type RenderAnswer = z.infer<typeof RenderAnswerSchema>;

// An element a plugin drew, by its plugin and key (a focus ring's target).
export const SurfaceElementSchema = z.strictObject({ plugin: z.string(), key: z.string() });
export type SurfaceElement = z.infer<typeof SurfaceElementSchema>;

// The engine's requests a surface answers, as X1 `plugin.ask` names them, and the renderer's answer to each.
export const SURFACE_ASKS = ['copy', 'prompt_read', 'prompt_fill', 'prompt_suggest'] as const;
export type SurfaceAsk = (typeof SURFACE_ASKS)[number];
export const PromptFillModeSchema = z.enum(['replace', 'append', 'insert']);
export type PromptFillMode = z.infer<typeof PromptFillModeSchema>;
// The engine resolves a request no client answered after 5 s; the host refuses one at 4 s, so the refusal is the
// answer the engine reads, and the renderer acts on none older than that (its answer would come after the refusal).
export const SURFACE_ANSWER_MS = 4_000;

export const SurfaceAnswerSchema = z.discriminatedUnion('ask', [
  z.strictObject({ ask: z.literal('copy'), copied: z.boolean() }),
  z.strictObject({ ask: z.literal('prompt_read'), text: z.string(), cursor: z.number().int().nonnegative() }),
  z.strictObject({ ask: z.literal('prompt_fill'), filled: z.boolean() }),
  z.strictObject({ ask: z.literal('prompt_suggest'), shown: z.boolean() }),
]);
export type SurfaceAnswer = z.infer<typeof SurfaceAnswerSchema>;

// Shared by field validation and the IPC boundary.
export const SURFACE_VALUE_MAX = 16_384;

// The mod client repair's U2: what a mod tells its surface beyond `plugin.*`. Each crosses as an event of its own, never
// as an X1 kind: the graph's union and `SURFACE_ASKS` are closed, so a member added to either is a wire major, and an
// older peer drops an event it does not know.

// A row a mod placed in the conversation (`$.ui.place`): it follows the message `afterUuid` (null: at the start), rows
// sharing one in roster order, and is drawn by asking `Placed` under `requestId`. A row whose message is not held is not
// drawn; no push says so. A compaction keeps the roster, and may list a row twice under one `requestId`.
export const PlacedRowSchema = z.strictObject({ plugin: z.string(), id: z.string(), requestId: z.string(), afterUuid: z.string().nullable() });
export type PlacedRow = z.infer<typeof PlacedRowSchema>;

// A mod's notification (`$.ui.notify`), plain text throughout. `source` is the plugin's full id (`name@marketplace`),
// which `key` is scoped by: one with the same source and key replaces the last. `sentAt` and `dueAt` (null: now; at most
// 7 days on) are the host's clock; `untilBack` drops a booked one when the person returns first. `rewritten`: another
// mod's hook may have changed the words, so the sender's name alone does not say whose they are.
export const SurfaceNotificationSchema = z.strictObject({
  id: z.string(), plugin: z.string(), source: z.string(), title: z.string(), text: z.string(), key: z.string().nullable(),
  sentAt: z.string(), dueAt: z.string().nullable(), untilBack: z.boolean(), rewritten: z.boolean(),
});
export type SurfaceNotification = z.infer<typeof SurfaceNotificationSchema>;

// The requests of `session.ui.asked`, an open string (a surface leaves one it does not know to the host's refusal), and
// the answer `session.ui.reply` writes: `selection` with the selected `text` and the row it lies in, or neither; `view`
// with whether the window now shows what was asked.
export type SurfaceReplyAsk = 'selection' | 'view';
export const SurfaceReplySchema = z.strictObject({ ask: z.string().max(64), text: z.string().max(1_000_000).optional(), instanceId: z.string().max(256).optional(), shown: z.boolean().optional() });
export type SurfaceReply = z.infer<typeof SurfaceReplySchema>;

// A painted run over the message box's text (UTF-16 offsets, disjoint, ascending), as `prompt.edit` hooks answer it.
export const TextRunSchema = z.strictObject({
  start: z.number().int().nonnegative(), end: z.number().int(), color: z.string().optional(), backgroundColor: z.string().optional(),
  dimColor: z.boolean().optional(), bold: z.boolean().optional(), italic: z.boolean().optional(), underline: z.boolean().optional(), strikethrough: z.boolean().optional(),
});
export type TextRun = z.infer<typeof TextRunSchema>;

// Where a mod's `Client` sits: the site that drew it, its node's `key` (`client`) and the module it runs.
export const ClientAddressSchema = z.strictObject({ plugin: z.string().max(256), component: z.string().max(64), instanceId: z.string().max(256), client: z.string().max(256), module: z.string().max(256) });
export type ClientAddress = z.infer<typeof ClientAddressSchema>;
// A plugin's surface modules as its frame loads them: `files` holds every file once, the runtime's (`runtime`) first,
// each under its import-map key; a module names its entry's key and the export that draws.
export const ClientModuleSchema = z.strictObject({
  plugin: z.string(), hash: z.string(), runtime: z.string(),
  modules: z.array(z.strictObject({ module: z.string(), entry: z.string(), component: z.string() })),
  limits: z.strictObject({ nodes: z.number(), depth: z.number(), chars: z.number(), values: z.number(), dataDepth: z.number() }),
  files: z.array(z.strictObject({ key: z.string(), source: z.string() })),
});
export type ClientModule = z.infer<typeof ClientModuleSchema>;

export interface SurfaceGeometry {
  contentRows: number;
  keyed: { plugin: string; key: string; top: number; bottom: number }[];
}
