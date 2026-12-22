// The render instances this window has mounted, keyed by session, site and instance (R2; the engine's ui_render
// contract, r6 §3.7; Claude Desktop's own registry, c95e4d2cf-BLkI1oZK.js:1302-1800, simplified): each instance asks
// `session.ui.render` when it mounts and when its props change, keeps one ask in flight (a change meanwhile asks again
// once it lands, so the last answer is for the latest props), and is asked again whenever the engine says its trees may
// be stale (`plugin.invalidate`, from a live batch). A site whose answer says no plugin hooks it (`hooked: false`) is not
// asked again until the next invalidate, as the engine allows; an answer to an ask made before the latest invalidate
// never marks its site unhooked (the invalidate may say a plugin hooks it now), so the re-ask it queued still runs. The
// answers live in a small store React reads; the bookkeeping is module state. UX wave U2b (the execution document, §E
// and §F): a site the wire's closed set does not name (`RENDER_SITE_ONLY`: the turn's line) is asked through
// `session.ui.renderSite`; an engine host of an earlier build answers `unknown_command`, after which that session's such
// sites are drawn as MAWS's own without asking again until its surface goes.
import { create } from 'zustand';
import { DEFAULT_SURFACE_VIEWPORT, isRenderSiteOnly, type AskedSite, type RenderAnswer, type SurfaceGeometry, type SurfaceViewport } from '@shared/engine/surface';
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import { remoteUnavailableOf } from '../lane-b/remote-unavailable'; // P5 O7 M8
import { noteAsked, tick } from './order';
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
  mounts: number;
  probes?: number; // probeSite: how many columns the last probe asked past the place's own
  owed?: ReturnType<typeof setTimeout>; // probeSite: the ordinary ask that follows a probe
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
const renderSiteUnknown = new Set<AppSessionId>(); // UX wave U2b: sessions whose engine host answered `unknown_command` to `session.ui.renderSite`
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
  if (remoteUnavailableOf(entry.appSessionId, named ? 'session.ui.renderSite' : 'session.ui.render') !== null || (named && renderSiteUnknown.has(entry.appSessionId))) {
    store(key, NATIVE(entry.props));
    return;
  }
  entry.inFlight = true;
  entry.again = false;
  clearTimeout(entry.owed);
  const asked = tick();
  const { appSessionId, component, instanceId, props, propsKey, viewport } = entry;
  const generation = generationOf(appSessionId);
  const input = { appSessionId, instanceId, props, ...entry.geometry, ...(viewport && { viewport }) };
  const result = isRenderSiteOnly(component) ? await entry.client.invoke('session.ui.renderSite', { ...input, component }) : await entry.client.invoke('session.ui.render', { ...input, component });
  entry.inFlight = false;
  if (entries.get(key) !== entry) return; // unmounted meanwhile
  if (!result.ok && named && result.error.code === 'unknown_command') {
    // UX wave U2b: an engine host of an earlier build; the site draws MAWS's own, always, and so does every such site
    // of the session's
    renderSiteUnknown.add(appSessionId);
    store(key, NATIVE(props));
  } else if (result.ok) {
    // A response belongs to the process, invalidation and props that asked it. Old props may still tell us
    // whether the component is hooked, but may never replace a newer row's drawing.
    if (generation === generationOf(appSessionId)) {
      useSurfaceAnswers.setState((s) => ({ hooked: new Map(s.hooked).set(hookKey(appSessionId, component), result.value.hooked) }));
      if (propsKey === entry.propsKey) {
        const answer = answerOf(result.value);
        noteAsked(answer.tree, asked);
        store(key, { ...answer, asked: props });
      }
    }
  } else {
    console.warn(`[engine-surface] ${component} ${instanceId} not drawn: ${result.error.message}`);
    // A failed/timed-out ask is settled, not still pending. Keep hook knowledge so a later invalidate retries.
    if (generation === generationOf(appSessionId) && propsKey === entry.propsKey) store(key, { tree: null, hooked: true, props, rewritten: false });
  }
  if (entry.again) void ask(key);
}

// A site mounted: the instance is kept while any mount holds it. Returns the release, which forgets the instance and
// its answer once the last mount of it goes.
export function retainSite(client: MawsBridge, address: SiteAddress): () => void {
  const key = siteKey(address);
  let entry = entries.get(key);
  if (!entry) {
    entry = { ...address, client, props: {}, propsKey: '', viewport: undefined, inFlight: false, again: false, mounts: 0 };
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
// sites answered unhooked may be hooked now.
export function invalidateSession(appSessionId: AppSessionId): void {
  generations.set(appSessionId, generationOf(appSessionId) + 1);
  useSurfaceAnswers.setState((s) => ({ hooked: new Map([...s.hooked].filter(([key, hooked]) => !key.startsWith(`${appSessionId}\u0000`) || hooked)) }));
  for (const [key, entry] of entries) if (entry.appSessionId === appSessionId) void ask(key);
}

// The session's process went (or detached): its answers were that process's plugins'; a mounted instance asks afresh
// at the next attach.
export function forgetSession(appSessionId: AppSessionId): void {
  const prefix = `${appSessionId}\u0000`;
  generations.delete(appSessionId);
  renderSiteUnknown.delete(appSessionId); // a later attach may be to another engine host
  for (const [key, entry] of entries) if (entry.appSessionId === appSessionId) entries.delete(key);
  useSurfaceAnswers.setState((s) => ({
    answers: new Map([...s.answers].filter(([key]) => !key.startsWith(prefix))),
    hooked: new Map([...s.hooked].filter(([key]) => !key.startsWith(prefix))),
  }));
}

// UX wave U2b (panel finding 2): the session's surface went without a word of its own (its engine host left ready, which
// takes its status along): its host's `unknown_command` was that host's, and a later attach may be to another.
export function forgetRenderSiteRefusal(appSessionId: AppSessionId): void {
  renderSiteUnknown.delete(appSessionId);
}

// Tests.
export function resetSurfaceRegistry(): void {
  entries.clear();
  generations.clear();
  renderSiteUnknown.clear();
  useSurfaceAnswers.setState({ answers: new Map(), hooked: new Map() });
}

// Layout is reported over ui.scroll now, and accompanies the next render ask without causing a render/layout loop.
export function setSiteGeometry(address: SiteAddress, geometry: SurfaceGeometry): void {
  const entry = entries.get(siteKey(address));
  if (entry) entry.geometry = geometry;
}

const PROBE_FOLLOW_MS = 150;

// U1 of the mod client repair: the tree a mounted place draws now, evaluated afresh, for a field's round trip
// (field-sync.ts); null where nothing asks or draws. The engine answers a repeated ask from its settled drawing, and a
// mod's state write tells it only up to 100 ms later that the drawing is stale (2.1.337 cli.pretty.js:216006, 1688320;
// the same seen on 2.1.355), so a plain ask here can bring the drawing from before the input. Its reuse is keyed by the
// viewport's columns among others: a probe asks one or two columns past the place's own, never the last ask's, and is
// evaluated. Its tree is not drawn. It does retire the handles of the one on screen (the engine keeps those a second
// more), so the ordinary ask follows as the probes stop.
export async function probeSite(address: SiteAddress): Promise<SurfaceNode | null> {
  const key = siteKey(address);
  const entry = entries.get(key);
  if (!entry) return null;
  const { appSessionId, component, instanceId, client, props } = entry;
  const named = isRenderSiteOnly(component);
  if (remoteUnavailableOf(appSessionId, named ? 'session.ui.renderSite' : 'session.ui.render') !== null || (named && renderSiteUnknown.has(appSessionId))) return null;
  entry.probes = entry.probes === 1 ? 2 : 1;
  const viewport = entry.viewport ?? DEFAULT_SURFACE_VIEWPORT;
  const input = { appSessionId, instanceId, props, ...entry.geometry, viewport: { ...viewport, columns: viewport.columns + entry.probes } };
  const result = isRenderSiteOnly(component) ? await client.invoke('session.ui.renderSite', { ...input, component }) : await client.invoke('session.ui.render', { ...input, component });
  if (entries.get(key) !== entry) return null;
  clearTimeout(entry.owed);
  entry.owed = setTimeout(() => void (entries.get(key) === entry && ask(key)), PROBE_FOLLOW_MS);
  return result.ok && result.value.hooked ? parseTree(result.value.tree) : null;
}
