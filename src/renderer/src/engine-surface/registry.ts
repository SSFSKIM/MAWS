// The render instances this window has mounted, keyed by session, site and instance (R2; the engine's ui_render
// contract, r6 §3.7; Claude Desktop's own registry, c95e4d2cf-BLkI1oZK.js:1302-1800, simplified): each instance asks
// `session.ui.render` when it mounts and when its props change, keeps one ask in flight (a change meanwhile asks again
// once it lands, so the last answer is for the latest props), and is asked again whenever the engine says its trees may
// be stale (`plugin.invalidate`, from a live batch). A site whose answer says no plugin hooks it (`hooked: false`) is not
// asked again until the next invalidate, as the engine allows; an answer to an ask made before the latest invalidate
// never marks its site unhooked (the invalidate may say a plugin hooks it now), so the re-ask it queued still runs. The
// answers live in a small store React reads; the bookkeeping is module state. UX wave U2b (the execution document, §E
// and §F): a site the wire's closed set does not name (`RENDER_SITE_ONLY`: the turn's line) is asked through
// `session.ui.renderSite`; an engine host of an earlier build answers `unknown_command`, or refuses the one site its list
// lacks (`placesRefused`), after which that session's such sites are drawn as MAWS's own without asking again until its
// surface goes. The mod client repair's U2: an invalidate that names instances re-asks those alone.
import { create } from 'zustand';
import { isRenderSiteOnly, placesRefused, type AskedSite, type RenderAnswer, type SurfaceGeometry, type SurfaceViewport } from '@shared/engine/surface';
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import { remoteUnavailableOf } from '../lane-b/remote-unavailable'; // P5 O7 M8
import { parseTree, type SurfaceNode } from './tree';

export interface SiteAddress {
  appSessionId: AppSessionId;
  component: AskedSite;
  instanceId: string;
}

export interface SiteAnswer {
  tree: SurfaceNode | null; // null: past the bounds, drawn as MAWS's own
  hooked: boolean;
  props: Record<string, unknown>; // what core was handed (a hook's rewrite of the props)
  rewritten: boolean;
  asked?: Record<string, unknown>; // the props the answer was asked with, where an ask made it
}

interface Entry extends SiteAddress {
  client: MawsBridge;
  props: Record<string, unknown>;
  propsKey: string;
  viewport: SurfaceViewport | undefined;
  geometry?: SurfaceGeometry;
  inFlight: boolean;
  again: boolean; // asked while in flight: ask once more when it lands
  stale: number; // invalidations that named this instance
  mounts: number;
}

export const siteKey = ({ appSessionId, component, instanceId }: SiteAddress): string => `${appSessionId}\u0000${component}\u0000${instanceId}`;
export const hookKey = (appSessionId: AppSessionId, component: AskedSite) => `${appSessionId}\u0000${component}`;

interface SurfaceAnswers {
  answers: ReadonlyMap<string, SiteAnswer>;
  hooked: ReadonlyMap<string, boolean>;
}
export const useSurfaceAnswers = create<SurfaceAnswers>()(() => ({ answers: new Map(), hooked: new Map() }));

const entries = new Map<string, Entry>();
const generations = new Map<AppSessionId, number>(); // invalidations seen per session
const generationOf = (appSessionId: AppSessionId): number => generations.get(appSessionId) ?? 0;
const sitesRefused = new Map<AppSessionId, ReadonlySet<AskedSite>>(); // the sites a session's engine host has said `session.ui.renderSite` does not ask there
const NATIVE = (props: Record<string, unknown>): SiteAnswer => ({ tree: null, hooked: false, props, rewritten: false });

const propsKeyOf = (props: Record<string, unknown>, viewport: SurfaceViewport | undefined): string => JSON.stringify([props, viewport ?? null]);

function store(key: string, answer: SiteAnswer | null): void {
  useSurfaceAnswers.setState((s) => {
    const answers = new Map(s.answers);
    if (answer === null) answers.delete(key);
    else answers.set(key, answer);
    return { answers };
  });
}

function answerOf(value: RenderAnswer): SiteAnswer {
  return { tree: parseTree(value.tree), hooked: value.hooked, props: value.props, rewritten: value.rewritten };
}

async function ask(key: string): Promise<void> {
  const entry = entries.get(key);
  if (!entry) return;
  if (entry.inFlight) {
    entry.again = true;
    return;
  }
  if (useSurfaceAnswers.getState().hooked.get(hookKey(entry.appSessionId, entry.component)) === false) return;
  // P5 O7 M8: a session on another machine reached over RL2 is not offered `session.ui.render`: drawn as no plugin
  // hooked it (the stock rendering), nothing asked. UX wave U2b: nor `session.ui.renderSite`, nor by a host that has
  // said it does not know it.
  const named = isRenderSiteOnly(entry.component);
  if (remoteUnavailableOf(entry.appSessionId, named ? 'session.ui.renderSite' : 'session.ui.render') !== null || sitesRefused.get(entry.appSessionId)?.has(entry.component)) {
    store(key, NATIVE(entry.props));
    return;
  }
  entry.inFlight = true;
  entry.again = false;
  const { appSessionId, component, instanceId, props, propsKey, viewport, stale } = entry;
  const generation = generationOf(appSessionId);
  const current = () => generation === generationOf(appSessionId) && stale === entry.stale;
  const input = { appSessionId, instanceId, props, ...entry.geometry, ...(viewport && { viewport }) };
  const result = isRenderSiteOnly(component) ? await entry.client.invoke('session.ui.renderSite', { ...input, component }) : await entry.client.invoke('session.ui.render', { ...input, component });
  entry.inFlight = false;
  if (entries.get(key) !== entry) return; // unmounted meanwhile
  const refused = !result.ok && isRenderSiteOnly(component) ? placesRefused(component, result.error) : [];
  if (refused.length > 0) {
    // UX wave U2b: an engine host of an earlier build; the site draws MAWS's own, always, and so does every other it
    // does not ask
    sitesRefused.set(appSessionId, new Set([...(sitesRefused.get(appSessionId) ?? []), ...refused]));
    store(key, NATIVE(props));
  } else if (result.ok) {
    // A response belongs to the process, invalidation and props that asked it. Old props may still tell us
    // whether the component is hooked, but may never replace a newer row's drawing.
    if (current()) {
      useSurfaceAnswers.setState((s) => ({ hooked: new Map(s.hooked).set(hookKey(appSessionId, component), result.value.hooked) }));
      if (propsKey === entry.propsKey) store(key, { ...answerOf(result.value), asked: props });
    }
  } else {
    console.warn(`[engine-surface] ${component} ${instanceId} not drawn: ${result.error.message}`);
    // A failed/timed-out ask is settled, not still pending. Keep hook knowledge so a later invalidate retries.
    if (current() && propsKey === entry.propsKey) store(key, { tree: null, hooked: true, props, rewritten: false });
  }
  if (entry.again) void ask(key);
}

// A site mounted: the instance is kept while any mount holds it. Returns the release, which forgets the instance and
// its answer once the last mount of it goes.
export function retainSite(client: MawsBridge, address: SiteAddress): () => void {
  const key = siteKey(address);
  let entry = entries.get(key);
  if (!entry) {
    entry = { ...address, client, props: {}, propsKey: '', viewport: undefined, inFlight: false, again: false, stale: 0, mounts: 0 };
    entries.set(key, entry);
  }
  entry.mounts += 1;
  entry.client = client;
  const held = entry;
  return () => {
    held.mounts -= 1;
    if (held.mounts > 0 || entries.get(key) !== held) return;
    entries.delete(key);
    store(key, null);
  };
}

// The mounted site's props and viewport as the app holds them now: asked when they differ from the last ask's.
export function setSiteProps(address: SiteAddress, props: Record<string, unknown>, viewport?: SurfaceViewport): void {
  const key = siteKey(address);
  const entry = entries.get(key);
  if (!entry) return;
  const propsKey = propsKeyOf(props, viewport);
  if (entry.propsKey === propsKey) return;
  entry.props = props;
  entry.viewport = viewport;
  entry.propsKey = propsKey;
  void ask(key);
}

// The engine says every tree it drew for the session may be stale: every mounted instance of it is asked again, and
// sites answered unhooked may be hooked now. With `instances`, that is true of those alone.
export function invalidateSession(appSessionId: AppSessionId, instances?: readonly { component: string; instanceId: string }[]): void {
  if (instances) {
    const named = new Set(instances.map(({ component }) => hookKey(appSessionId, component as AskedSite)));
    useSurfaceAnswers.setState((s) => ({ hooked: new Map([...s.hooked].filter(([key, hooked]) => !named.has(key) || hooked)) }));
    for (const { component, instanceId } of instances) {
      const key = siteKey({ appSessionId, component: component as AskedSite, instanceId });
      const entry = entries.get(key);
      if (!entry) continue;
      entry.stale += 1;
      void ask(key);
    }
    return;
  }
  generations.set(appSessionId, generationOf(appSessionId) + 1);
  useSurfaceAnswers.setState((s) => ({ hooked: new Map([...s.hooked].filter(([key, hooked]) => !key.startsWith(`${appSessionId}\u0000`) || hooked)) }));
  for (const [key, entry] of entries) if (entry.appSessionId === appSessionId) void ask(key);
}

// The session's process went (or detached): its answers were that process's plugins'; a mounted instance asks afresh
// at the next attach.
export function forgetSession(appSessionId: AppSessionId): void {
  const prefix = `${appSessionId}\u0000`;
  generations.delete(appSessionId);
  sitesRefused.delete(appSessionId); // a later attach may be to another engine host
  for (const [key, entry] of entries) if (entry.appSessionId === appSessionId) entries.delete(key);
  useSurfaceAnswers.setState((s) => ({
    answers: new Map([...s.answers].filter(([key]) => !key.startsWith(prefix))),
    hooked: new Map([...s.hooked].filter(([key]) => !key.startsWith(prefix))),
  }));
}

// UX wave U2b (panel finding 2): the session's surface went without a word of its own (its engine host left ready, which
// takes its status along): its host's refusals were that host's, and a later attach may be to another.
export function forgetRenderSiteRefusal(appSessionId: AppSessionId): void {
  sitesRefused.delete(appSessionId);
}

// Tests.
export function resetSurfaceRegistry(): void {
  entries.clear();
  generations.clear();
  sitesRefused.clear();
  useSurfaceAnswers.setState({ answers: new Map(), hooked: new Map() });
}

// Layout is reported over ui.scroll now, and accompanies the next render ask without causing a render/layout loop.
export function setSiteGeometry(address: SiteAddress, geometry: SurfaceGeometry): void {
  const entry = entries.get(siteKey(address));
  if (entry) entry.geometry = geometry;
}
