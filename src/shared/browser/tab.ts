// The browser tab (E4a execution document, Design §2; P1 interface ledger §5): MAWS's record of one web page, owned by
// main, belonging to one session (P-21). The ledger's fields come first, E4a's additive ones after; E4b, E4c and E4d
// read this model and the constants beside it. Main sends the whole list per session (`browser.tabs.changed`); every
// page string in it (title, URL, favicon) is data the renderer shows as text or a `data:` image, never as markup.
import * as z from 'zod';
import { AppSessionIdSchema } from '../graph/ids';
import { MachineRefSchema } from '../machine/ref';
import { LOAD_ERROR_KINDS } from './errors';
import { FORWARD_REFUSALS } from './forward-refusal';

export const BROWSER_TAB_ID = /^b_[0-9a-f]{12}$/;
// Main's `invalid_input` message for a tab id it does not know (a tab closed meanwhile); the renderer drops only this one.
export const UNKNOWN_BROWSER_TAB = 'unknown browser tab';
export const BrowserTabIdSchema = z.string().regex(BROWSER_TAB_ID);
// cua #90: a Chrome extension id, as `import.ts`'s EXTENSION_ID (which imports this file, so it cannot be imported here)
const EXTENSION_ID = /^[a-p]{32}$/;

// The tab's own Chromium session: the default partition, or one per imported Chrome profile (E4b). Never the app's
// default session, nor E2's `maws-capture`.
export const DEFAULT_PARTITION = 'persist:maws-browser';
const PROFILE_PARTITION_PREFIX = 'persist:maws-chrome-';
export const profilePartition = (profileDir: string): string => `${PROFILE_PARTITION_PREFIX}${profileDir}`;
export const BrowserPartitionSchema = z
  .string()
  .refine((partition) => partition === DEFAULT_PARTITION || (partition.startsWith(PROFILE_PARTITION_PREFIX) && partition.length > PROFILE_PARTITION_PREFIX.length), {
    message: 'not a browser partition',
  });

// Who drives the page: E4c moves it; E4a only returns it to `idle` through `browser.control.handBack`.
export const BrowserControlSchema = z.enum(['idle', 'agent', 'human']);
export type BrowserControl = z.infer<typeof BrowserControlSchema>;

export const BROWSER_HANDBACK_IDLE_MS = 3000; // takeover grace after the human's last input; visible ownership does not lapse
export const BROWSER_AGENT_IDLE_MS = 10_000; // E4c: `control: 'agent'` lapses to idle this long after the agent's last action
export const BROWSER_LOADED_TABS_MAX = 12; // loaded tabs across the app (Design §2; Decision Log 6)
export const BROWSER_TABS_MEMORY_MAX_MIB = 2048; // the soft cap on loaded tabs' sampled working sets
// perf-under-load M8 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, Design §4): a loaded tab in no pane for
// this long is suspended, and loads again where it was when a pane next shows it
export const BROWSER_IDLE_SUSPEND_MS = 600_000;
export const BROWSER_DENIED_MAX = 8; // a document's denied permission requests kept for the banner
export const BROWSER_PLACEHOLDER_MAX_BYTES = 400 * 1024; // the cover's JPEG; larger, and main sends null
export const BROWSER_SUGGESTIONS_MAX = 8; // the address field's history rows
export const BROWSER_AGENT_BADGE_MAX_CHARS = 40; // E13: an agent tab's badge text

const count = z.number().int().min(0);

const port = z.number().int().min(1).max(65535);
export const BrowserTabForwardSchema = z.strictObject({ machine: MachineRefSchema, port, localPort: port });
export type BrowserTabForward = z.infer<typeof BrowserTabForwardSchema>;

// U12a (the UX wave's U12, l9-browser-delivery-06; Interfaces §D): the Browser's device sizes, in the page's CSS pixels.
// A device size is drawn by sizing the page's view, never by emulation (the section's "Why this, not that"); Responsive is
// no size (`viewport: null`), the pane's own.
export const BROWSER_VIEWPORTS = [
  { id: 'mobile', width: 375, height: 812 },
  { id: 'tablet', width: 768, height: 1024 },
] as const;
export const BrowserViewportSchema = z.strictObject({ width: z.number().int().min(1).max(8192), height: z.number().int().min(1).max(8192) });
export type BrowserViewport = z.infer<typeof BrowserViewportSchema>;

export const BrowserTabSchema = z.strictObject({
  tabId: BrowserTabIdSchema,
  appSessionId: AppSessionIdSchema,
  partition: BrowserPartitionSchema,
  url: z.string(), // '' for a tab that never navigated
  title: z.string(),
  favicon: z.string().startsWith('data:image/').nullable(), // a data: URL main built from the icon's bytes, never the page's URL
  loading: z.boolean(),
  canGoBack: z.boolean(),
  canGoForward: z.boolean(),
  zoom: z.number().positive(), // Chromium's factor, 1 = 100%
  control: BrowserControlSchema,
  controlSince: z.string(), // ISO
  suspended: z.boolean(), // no view: only {url, title, favicon} kept
  // E4a additive
  loadError: z
    .strictObject({ url: z.string(), host: z.string(), kind: z.enum(LOAD_ERROR_KINDS), code: z.number().int(), description: z.string() })
    .nullable(),
  crashed: z.strictObject({ reason: z.string() }).nullable(), // render-process-gone's reason until the next committed navigation
  // the view could not be created, or (RW9 F5, `forward`) its page is on another machine's loopback and could not be brought
  // here: whose, the port (null: an address no port of that machine can be opened for), and why; Retry clears it
  failed: z
    .strictObject({ message: z.string(), forward: z.strictObject({ machine: MachineRefSchema, port: port.nullable(), why: z.enum(FORWARD_REFUSALS).nullable() }).optional() })
    .nullable(),
  unresponsive: z.boolean(),
  blockedPopups: count, // window.open calls the gate denied since the last navigation
  find: z.strictObject({ active: count, matches: count }).nullable(), // the open find bar's last result
  denied: z.array(z.strictObject({ host: z.string(), permission: z.string() })).max(BROWSER_DENIED_MAX), // cleared on navigation
  download: z
    .strictObject({ name: z.string(), state: z.enum(['progressing', 'done', 'cancelled', 'failed']), received: count, total: count, path: z.string().nullable() })
    .nullable(),
  memoryKiB: count.nullable(), // the renderer process's working set from the last sample; null while suspended or unsampled
  placedIn: z.strictObject({ paneId: z.string().min(1), surface: z.enum(['panel', 'main']) }).nullable(), // the owning pane's token
  covered: z.boolean(), // main hid the view for a layer
  createdAt: z.string(),
  lastShownAt: z.string(),
  // E13 additive (the in-app browser spec of 2026-10-08): the panel's badge on a tab an agent created through cua (or a
  // page it drives opened), the group's title when the agent named its session, else "agent"; null for every other tab
  // and once the agent's connection let the tab go. Never persisted.
  agentBadge: z.string().max(BROWSER_AGENT_BADGE_MAX_CHARS).nullable(),
  // cua #90 additive (its spec's "The popup view", options): an extension's options page MAWS opened as a tab, the one
  // place a `chrome-extension://` URL loads in a tab; `title` is what the tab and its address field show ("<name> ·
  // Options"). Such a tab is transient: never persisted, never suspended (closed instead), closed with its extension.
  // null for every other tab.
  internal: z.strictObject({ kind: z.literal('extension'), extensionId: z.string().regex(EXTENSION_ID), title: z.string() }).nullable(),
  // P5 O7 M3 additive: a tab of a session on another machine opened on a forwarded port of that machine (main's
  // `remote.forward.open`): the machine, its port, and the port of this Mac's listener the tab's URL loads from. Kept
  // while the tab is; past a relaunch the tab's first load opens the forward again and moves `localPort` to the new
  // listener (src/main/browser/forwarded.ts). Absent for every other tab. The tab shows a page of the forward while its
  // URL is `127.0.0.1:<localPort>`.
  forward: BrowserTabForwardSchema.optional(),
  // RW9 F5 additive: whose `localhost` the tab's addresses mean, given where the tab was opened (its session's machine, or
  // the one a chat not started is set to) and kept with it, whatever the chat is set to later; the person can change it.
  // Absent for a tab of this Mac's own; this Mac's own ref for a tab of another machine's session that means this Mac.
  // Every load of the tab goes by it (src/main/browser/forwarded.ts).
  machine: MachineRefSchema.optional(),
  // U12a additive (Interfaces §D): the device size the person chose for the tab (`browser.tabs.setViewport`), the same in
  // every pane that shows it; null for Responsive. Never persisted: `PersistedTabSchema` picks its fields by name, so a
  // relaunch returns every tab to Responsive, and a build that reads tabs.json strictly never meets it.
  viewport: BrowserViewportSchema.nullable(),
});
export type BrowserTab = z.infer<typeof BrowserTabSchema>;

// U12a (the UX wave's U12, l9-browser-delivery-02; Interfaces §B): what `show_pane`'s open did with the page at its address,
// as main answers `browser.tabs.open` with `reload` and the window passes it on to the agent: a new tab (`opened`), the
// tab at that address loaded again (`reloaded`), or shown without reloading because the person is using it (`kept`).
export const BROWSER_OPEN_PAGES = ['opened', 'reloaded', 'kept'] as const;
export const BrowserOpenPageSchema = z.enum(BROWSER_OPEN_PAGES);
export type BrowserOpenPage = z.infer<typeof BrowserOpenPageSchema>;

// cua #90: whether a URL is a page of the extension (`chrome-extension://<id>/…`), the one origin an internal tab of that
// extension may show.
export function isExtensionPage(url: string, extensionId: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'chrome-extension:' && parsed.host === extensionId; // Node gives the scheme an opaque origin
  } catch {
    return false;
  }
}
