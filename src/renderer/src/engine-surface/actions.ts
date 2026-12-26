// What the person does to a plugin's drawing, sent to the engine through X2 (R2): an element is named by the `plugin`
// and `handle` its latest drawing carried, with its `key`, site and instance so a field redrawn while typed in is
// re-resolved; the engine runs the plugin's own handler and answers whether one ran. A failure is logged, never thrown
// at the person: the drawing simply stays as it was until the plugin redraws it. Mod client repair, U3: each answers
// whether the engine ran it; one on an element of a resting drawing goes by wake.ts instead, and nothing about the
// keyboard or the window is told to an engine that has gone.
import { isRenderSiteOnly, type AskedSite, type ScrollSite, type SurfaceElement, type SurfaceGeometry } from '@shared/engine/surface';
import type { AppSessionId } from '@shared/graph/ids';
import type { IpcError, IpcErrorCode } from '@shared/ipc/errors';
import type { MawsBridge } from '@shared/ipc/schema';
import { isUnsent } from '@shared/ipc/unsent';
import { useSessions } from '../stores/sessions';
import { heldPane } from './held-panes';
import { namePress } from './presses';
import { isResting, restedNode } from './registry';
import type { Press, SurfaceNode } from './tree';
import { actResting, supersede, typeResting, type Sent } from './wake';

export interface Site {
  appSessionId: AppSessionId;
  component: AskedSite; // UX wave U2b: a site asked through `session.ui.renderSite` too (the turn's line), which no field's re-resolution names
  instanceId: string;
  client: MawsBridge;
  within?: Within; // U5: this is a mod's live drawing in that place, whose elements' handlers run in its frame
}
// What an element of a live drawing (client-instance.ts) does with an act, in place of the engine's handles.
export type WithinEvent = { type: 'press' } | { type: 'input'; kind: 'change' | 'submit'; value: string } | { type: 'select'; value: string };
export interface Within {
  act(element: Press, key: string, event: WithinEvent): Promise<boolean>;
  probe(): Promise<SurfaceNode | null>;
  resting(): boolean;
}

// Where a field stands, by which the engine finds it again under its key once a redraw has retired the handle it was sent
// with. A place outside the wire's closed set goes as `site`, to a host that lists it (one of an earlier build refuses the
// whole request); the engine's `ui_input` and `ui_select` name neither of UNNAMED, and refuse one that does (2.1.337).
const UNNAMED: ReadonlySet<AskedSite> = new Set(['CommandRow', 'AbovePromptList']);
function resolvedBy({ appSessionId, component, instanceId }: Site) {
  if (!isRenderSiteOnly(component)) return { component, instanceId };
  const places = useSessions.getState().engine.get(appSessionId)?.uiSurface?.places;
  return places?.includes(component) && !UNNAMED.has(component) ? { site: component, instanceId } : {};
}

const warn = (what: string, result: { ok: boolean; error?: { message: string } }): void => {
  if (!result.ok) console.warn(`[engine-surface] ${what} not sent: ${result.error?.message ?? 'unknown error'}`);
};
// Refused before the engine's host had it; any other failure may have lost only the answer.
const NOT_SENT: ReadonlySet<IpcErrorCode> = new Set(['invalid_input', 'unknown_command', 'forbidden_sender']);
type Answered = { ok: true; value?: { handled: boolean } } | { ok: false; error: IpcError };
const handled = async (what: string, asked: Promise<Answered>): Promise<Sent> => fateOf(what, await asked);
/** What became of an act the engine was asked to run. */
export function fateOf(what: string, result: Answered): Sent {
  warn(what, result);
  return result.ok ? (result.value?.handled ? 'ran' : 'none') : NOT_SENT.has(result.error.code) || isUnsent(result.error) ? 'unsent' : 'unknown';
}
const ran = async (sent: Promise<Sent>): Promise<boolean> => (await sent) === 'ran';

export function press(site: Site, element: Press, key: string, href?: string): Promise<boolean> {
  if (site.within) return site.within.act(element, key, { type: 'press' });
  const send = ({ plugin, handle }: Press) => {
    const pressId = namePress(site.appSessionId);
    return handled(`press on ${key}`, site.client.invoke('session.ui.press', { appSessionId: site.appSessionId, plugin, handle, key, ...(href !== undefined && { href }), ...(pressId !== undefined && { pressId }) }));
  };
  const rested = restedNode(element);
  if (rested) return actResting(site.client, site, rested, { kind: 'press', href }, send);
  supersede(site);
  return ran(send(element));
}

export function input(site: Site, element: Press, key: string, kind: 'change' | 'submit', value: string): Promise<boolean> {
  if (site.within) return site.within.act(element, key, { type: 'input', kind, value });
  const send = ({ plugin, handle }: Press) =>
    handled(`${kind} of ${key}`, site.client.invoke('session.ui.input', { appSessionId: site.appSessionId, plugin, handle, kind, value, key, ...resolvedBy(site) }));
  const rested = restedNode(element);
  if (!rested) {
    supersede(site, kind === 'change' ? { plugin: element.plugin, key } : undefined);
    return ran(send(element));
  }
  return kind === 'change' ? typeResting(site.client, site, rested, value, send) : actResting(site.client, site, rested, { kind: 'submit', value }, send);
}

export function select(site: Site, element: Press, key: string, value: string): Promise<boolean> {
  if (site.within) return site.within.act(element, key, { type: 'select', value });
  const send = ({ plugin, handle }: Press) => handled(`pick in ${key}`, site.client.invoke('session.ui.select', { appSessionId: site.appSessionId, plugin, handle, value, key, ...resolvedBy(site) }));
  const rested = restedNode(element);
  if (rested) return actResting(site.client, site, rested, { kind: 'pick', value }, send);
  supersede(site);
  return ran(send(element));
}

// The keyboard moved in a scrolling site (the band, a pane): held or let go, and the element now holding it.
export async function focus(site: Site & { component: ScrollSite }, isHeld: boolean, element: SurfaceElement | null, by: 'person' | 'auto' = 'person'): Promise<{ moved: boolean; element: SurfaceElement | null; deny: string | null } | null> {
  if (isResting(site) || heldPane(site) !== undefined) return null;
  const result = await site.client.invoke('session.ui.focus', { appSessionId: site.appSessionId, component: site.component, instanceId: site.instanceId, isHeld, element, by });
  if (!result.ok) { warn('focus', result); return null; }
  return result.value;
}

// The person scrolled a site: its window in rows of the line height, and the move.
export async function scroll(site: Site & { component: ScrollSite }, window: { offset: number; by: number; bodyRows: number } & SurfaceGeometry): Promise<{ offset: number | null; followEnd: boolean } | null> {
  if (isResting(site) || heldPane(site) !== undefined) return null; // no engine, or one that has no such site
  const result = await site.client.invoke('session.ui.scroll', { appSessionId: site.appSessionId, component: site.component, instanceId: site.instanceId, ...window });
  if (!result.ok) {
    warn('scroll', result);
    return null;
  }
  return { offset: result.value.offset, followEnd: result.value.followEnd };
}
