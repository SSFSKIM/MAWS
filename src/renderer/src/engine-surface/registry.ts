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
// Mod client repair, U3: when a session's engine goes, what its mods last drew stays (`resting`, from kept.ts), shown and
// pressable but never asked again; each drawing gives way to the next engine's own answer for its place. An element's
// handle dies with the engine that drew it, so every element of a resting drawing is remembered (`restedNode`): acting on
// one goes by wake.ts, which finds it again in the new drawing.
import { create } from 'zustand';
import { DEFAULT_SURFACE_VIEWPORT, isRenderSiteOnly, placesRefused, type AskedSite, type RenderAnswer, type SurfaceGeometry, type SurfaceViewport } from '@shared/engine/surface';
import { SAVED_PLACES, type SavedSite } from '@shared/engine/saved-drawings';
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import { remoteUnavailableOf } from '../lane-b/remote-unavailable'; // P5 O7 M8
import { KeptDrawings, pressNodes, worthKeeping, type Kept, type PressNode } from './kept';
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
  drawnBy?: string[]; // U2: the plugins the drawing may be owed to, and the code its `Client`s run (`RenderAnswer`)
  clientModules?: Record<string, string>;
  asked?: Record<string, unknown>; // the props the answer was asked with, where an ask made it
  failed?: string; // U3: why the ask was not answered, in the engine's or the host's words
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
  probes?: number; // probeSite: how many columns the last probe asked past the place's own
  owed?: ReturnType<typeof setTimeout>; // probeSite: the ordinary ask that follows a probe
}

export const siteKey = ({ appSessionId, component, instanceId }: SiteAddress): string => `${appSessionId}\u0000${component}\u0000${instanceId}`;
export const hookKey = (appSessionId: AppSessionId, component: AskedSite) => `${appSessionId}\u0000${component}`;

interface SurfaceAnswers {
  answers: ReadonlyMap<string, SiteAnswer>;
  hooked: ReadonlyMap<string, boolean>;
  resting: ReadonlyMap<string, SiteAnswer>; // U3: drawings of an engine that has gone, until the next one's answer
  rested: ReadonlySet<AppSessionId>; // the sessions that have, or had since their last engine went, such drawings
}
const EMPTY: SurfaceAnswers = { answers: new Map(), hooked: new Map(), resting: new Map(), rested: new Set() };
export const useSurfaceAnswers = create<SurfaceAnswers>()(() => EMPTY);

const entries = new Map<string, Entry>();
const generations = new Map<AppSessionId, number>(); // invalidations seen per session
const generationOf = (appSessionId: AppSessionId): number => generations.get(appSessionId) ?? 0;
const sitesRefused = new Map<AppSessionId, ReadonlySet<AskedSite>>(); // the sites a session's engine host has said `session.ui.renderSite` does not ask there
const kept = new KeptDrawings();
const restedNodes = new WeakMap<object, PressNode>(); // the elements of resting drawings, by the `press` each carries
const PLACES: ReadonlySet<AskedSite> = new Set(['AbovePrompt', 'Pane', 'SessionMode', 'PromptHint', 'Spinner']);
const isRow = (component: AskedSite): boolean => !PLACES.has(component);
const NATIVE = (props: Record<string, unknown>): SiteAnswer => ({ tree: null, hooked: false, props, rewritten: false });

const propsKeyOf = (props: Record<string, unknown>, viewport: SurfaceViewport | undefined): string => JSON.stringify([props, viewport ?? null]);

const without = <T>(map: ReadonlyMap<string, T>, goes: (key: string) => boolean): ReadonlyMap<string, T> => ([...map.keys()].some(goes) ? new Map([...map].filter(([key]) => !goes(key))) : map);

function store(key: string, answer: SiteAnswer | null): void {
  if (answer !== null) kept.forget(key);
  useSurfaceAnswers.setState((s) => {
    const answers = new Map(s.answers);
    if (answer === null) answers.delete(key);
    else answers.set(key, answer);
    return { answers, ...(answer !== null && { resting: without(s.resting, (other) => other === key) }) };
  });
}

function keep(key: string, component: AskedSite, drawing: Kept): void {
  const gone = new Set(kept.keep(key, drawing, isRow(component)));
  if (gone.size > 0) useSurfaceAnswers.setState((s) => ({ resting: without(s.resting, (other) => gone.has(other)) }));
}

// Each drawing as the engine sent it, for the copy that outlasts the window: a drawing read back is parsed as the engine's.
const isSaved = (component: string): component is SavedSite['component'] => (SAVED_PLACES as readonly string[]).includes(component);
const rawTrees = new WeakMap<object, unknown>();
function parsedTree(raw: unknown): SurfaceNode | null {
  const tree = parseTree(raw);
  if (tree !== null && typeof tree !== 'string') rawTrees.set(tree, raw);
  return tree;
}

function answerOf(value: RenderAnswer, component: AskedSite): SiteAnswer {
  return { tree: isSaved(component) ? parsedTree(value.tree) : parseTree(value.tree), hooked: value.hooked, props: value.props, rewritten: value.rewritten, ...(value.drawnBy && { drawnBy: value.drawnBy }), ...(value.clientModules && { clientModules: value.clientModules }) };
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
  clearTimeout(entry.owed);
  const asked = tick();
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
      const hook = hookKey(appSessionId, component);
      // U3: this engine's mods do not draw the place any more, so what an earlier engine's drew there goes
      const unhooked = (other: string) => !result.value.hooked && other.startsWith(`${hook}\u0000`);
      if (!result.value.hooked) for (const [other] of kept.under(`${hook}\u0000`)) kept.forget(other);
      useSurfaceAnswers.setState((s) => ({ hooked: new Map(s.hooked).set(hook, result.value.hooked), resting: without(s.resting, unhooked) }));
      if (propsKey === entry.propsKey) {
        const answer = answerOf(result.value, component);
        noteAsked(answer.tree, asked);
        store(key, { ...answer, asked: props });
      }
    }
  } else {
    console.warn(`[engine-surface] ${component} ${instanceId} not drawn: ${result.error.message}`);
    // A failed/timed-out ask is settled, not still pending. Keep hook knowledge so a later invalidate retries. What the
    // place shows of a mod's stays: an engine told to stop says once more that its drawings are stale, and the ask that
    // follows finds it gone, with the person looking at the drawing, or typing in it.
    const shown = useSurfaceAnswers.getState().answers.get(key);
    if (current() && propsKey === entry.propsKey && !(shown !== undefined && worthKeeping(shown))) store(key, { tree: null, hooked: true, props, rewritten: false, failed: result.error.message });
  }
  if (entry.again) void ask(key);
}

// A site mounted: the instance is kept while any mount holds it. Returns the release, which forgets the instance and
// its answer once the last mount of it goes (U3: its drawing kept aside, for the session at rest).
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
    const last = useSurfaceAnswers.getState().answers.get(key);
    if (last !== undefined && worthKeeping(last)) keep(key, held.component, { answer: last, viewport: held.viewport });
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
// sites answered unhooked may be hooked now. With `instances`, that is true of those alone. A resting drawing is left
// where it is either way: only its place's own answer takes it.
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

// U3: the session's engine went, or its surface did: what its mods last drew rests, the drawings of unmounted sites too.
// Nothing is asked again and no late answer applies; what the engine said it hooks still tells the rows how to draw.
export function restSession(appSessionId: AppSessionId): void {
  const prefix = `${appSessionId}\u0000`;
  generations.delete(appSessionId);
  sitesRefused.delete(appSessionId); // a later attach may be to another engine host
  const { answers } = useSurfaceAnswers.getState();
  for (const [key, entry] of entries) {
    if (entry.appSessionId !== appSessionId) continue;
    const last = answers.get(key);
    if (last !== undefined && worthKeeping(last)) keep(key, entry.component, { answer: last, viewport: entry.viewport });
    entries.delete(key);
  }
  const drawings = kept.under(prefix);
  const { resting } = useSurfaceAnswers.getState();
  const news = drawings.filter(([key, { answer }]) => resting.get(key) !== answer);
  for (const [, { answer }] of news) for (const node of pressNodes(answer.tree)) restedNodes.set(node.press!, node);
  useSurfaceAnswers.setState((s) => ({
    answers: without(s.answers, (key) => key.startsWith(prefix)),
    ...(news.length > 0 && { resting: new Map([...s.resting, ...news.map(([key, { answer }]) => [key, answer] as const)]) }),
    ...(drawings.length > 0 ? { rested: s.rested.has(appSessionId) ? s.rested : new Set([...s.rested, appSessionId]) } : { hooked: without(s.hooked, (key) => key.startsWith(prefix)) }),
  }));
}

// U3: an engine is attached again. What the last one did not hook is asked anew; what it drew waits for the answers.
export function wokenSession(appSessionId: AppSessionId): void {
  const prefix = `${appSessionId}\u0000`;
  useSurfaceAnswers.setState((s) => ({ hooked: without(s.hooked, (key) => key.startsWith(prefix) && s.hooked.get(key) === false) }));
}

// The session was closed or archived: nothing of its mods is shown again.
export function forgetSession(appSessionId: AppSessionId): void {
  restSession(appSessionId);
  const prefix = `${appSessionId}\u0000`;
  for (const [key] of kept.under(prefix)) kept.forget(key);
  useSurfaceAnswers.setState((s) => ({
    hooked: without(s.hooked, (key) => key.startsWith(prefix)),
    resting: without(s.resting, (key) => key.startsWith(prefix)),
    rested: s.rested.has(appSessionId) ? new Set([...s.rested].filter((id) => id !== appSessionId)) : s.rested,
  }));
}

// One place's resting drawing goes: the person closed it (a pane's tab).
export function forgetResting(address: SiteAddress): void {
  const key = siteKey(address);
  kept.forget(key);
  useSurfaceAnswers.setState((s) => ({ resting: without(s.resting, (other) => other === key) }));
}

const sameAsked = (props: Record<string, unknown> | undefined): string => JSON.stringify({ ...props, isExpanded: undefined });
/** A resting drawing where it is still true: a transcript row's only for the content it was asked with, open or closed (an answer that streamed on after its last ask is not hidden behind its beginning). */
export const stillTrue = (component: AskedSite, answer: SiteAnswer | undefined, props: Record<string, unknown>): SiteAnswer | null =>
  answer === undefined || (isRow(component) && sameAsked(answer.asked ?? answer.props) !== sameAsked(props)) ? null : answer;

/** What the place shows of a mod's: its engine's answer, or the one resting there. */
export const answerAt = (s: Pick<SurfaceAnswers, 'answers' | 'resting'>, address: SiteAddress, props: Record<string, unknown>): SiteAnswer | undefined => {
  const key = siteKey(address);
  return s.answers.get(key) ?? stillTrue(address.component, s.resting.get(key), props) ?? undefined;
};

/** Whether the place shows the drawing of an engine that has gone, which no engine answers for. */
export const isResting = (address: SiteAddress): boolean => useSurfaceAnswers.getState().resting.has(siteKey(address));
/** The element of a resting drawing that carries this `press`, however long ago it rested; null for a live one's. */
export const restedNode = (press: object): PressNode | null => restedNodes.get(press) ?? null;

/** Puts words typed into a resting drawing's fields in the drawing itself, so they are there when its place is shown again. */
export function writeTyped(address: SiteAddress, typed: readonly { node: PressNode; value: string }[]): void {
  const key = siteKey(address);
  const held = kept.get(key);
  const drawn = held?.answer;
  if (held === undefined || drawn === undefined || !useSurfaceAnswers.getState().resting.has(key)) return;
  const values = new Map(typed.map(({ node, value }) => [node.press, value]));
  const written = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(written);
    if (node === null || typeof node !== 'object') return node;
    const press = (node as { press?: PressNode['press'] }).press;
    if (press !== undefined && values.has(press)) return { ...node, props: { ...(node as PressNode).props, value: values.get(press) } };
    return 'children' in node ? { ...node, children: written(node.children) } : node;
  };
  const answer = { ...drawn, tree: written(drawn.tree) as SurfaceNode }; // `restedNodes` still holds what the mod drew
  if (typeof drawn.tree === 'object' && drawn.tree !== null && typeof answer.tree === 'object') rawTrees.set(answer.tree, rawTrees.get(drawn.tree)); // and so does the saved copy
  keep(key, address.component, { ...held, answer });
  useSurfaceAnswers.setState((s) => ({ resting: new Map(s.resting).set(key, answer) }));
}

/** Asks for a resting place with no site of its own mounted, as it was last asked; null while one is mounted (it asks). */
export function askResting(client: MawsBridge, address: SiteAddress): (() => void) | null {
  const key = siteKey(address);
  const held = kept.get(key);
  if (entries.has(key) || held === undefined) return null;
  const release = retainSite(client, address);
  setSiteProps(address, held.answer.asked ?? held.answer.props, held.viewport);
  return release;
}

// A drawing as it is saved: no handle, which its engine alone knew, and nothing that stood in a text field, which may be
// what the person typed (the journal leaves it out for the same reason, src/engine-host/withheld.ts).
function forKeeping(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(forKeeping);
  if (node === null || typeof node !== 'object') return node;
  const { type } = node as { type?: unknown };
  return Object.fromEntries(Object.entries(node).map(([name, value]) => {
    if (name === 'press' && value !== null && typeof value === 'object') return [name, { ...value, handle: 0 }];
    if (name === 'props') return [name, type === 'Input' && value !== null && typeof value === 'object' ? Object.fromEntries(Object.entries(value).filter(([prop]) => prop !== 'value')) : value];
    return [name, forKeeping(value)];
  }));
}
const SITES_SAVED = 24; // a session

/** The session's drawings around the message box and in its panes, as they stand or as they last stood, the latest last. */
export function savedSites(appSessionId: AppSessionId): SavedSite[] {
  const prefix = `${appSessionId}\u0000`;
  const found = new Map<string, Kept>(kept.under(prefix));
  for (const [key, answer] of useSurfaceAnswers.getState().answers) {
    if (!key.startsWith(prefix) || !worthKeeping(answer)) continue;
    found.delete(key);
    found.set(key, { answer, viewport: entries.get(key)?.viewport });
  }
  return [...found].flatMap(([key, { answer, viewport }]) => {
    const [, component, instanceId] = key.split('\u0000') as [string, string, string];
    if (!isSaved(component)) return [];
    const { tree: drawn, props, asked, rewritten, drawnBy, clientModules } = answer;
    const tree = typeof drawn === 'object' && drawn !== null ? rawTrees.get(drawn) : drawn;
    return tree === undefined ? [] : [{ component, instanceId, tree: forKeeping(tree), props, rewritten, ...(asked && { asked }), ...(drawnBy && { drawnBy }), ...(clientModules && { clientModules }), ...(viewport && { viewport }) }];
  }).slice(-SITES_SAVED);
}

/** Drawings read back: at rest where nothing newer stands; with the session's engine attached (`live`), kept aside for when it goes. */
export function restoreSites(appSessionId: AppSessionId, sites: readonly SavedSite[], live: boolean): void {
  const { answers, hooked } = useSurfaceAnswers.getState();
  const rest = new Map<string, SiteAnswer>();
  for (const { component, instanceId, tree, viewport, ...said } of sites) {
    const key = siteKey({ appSessionId, component, instanceId });
    const answer: SiteAnswer = { ...said, tree: parsedTree(tree), hooked: true };
    if (answers.has(key) || kept.get(key) !== undefined || (live && hooked.get(hookKey(appSessionId, component)) === false) || !worthKeeping(answer)) continue;
    keep(key, component, { answer, viewport });
    if (live) continue;
    for (const node of pressNodes(answer.tree)) restedNodes.set(node.press!, node);
    rest.set(key, answer);
  }
  if (rest.size === 0) return;
  // no row's drawing is kept, so the calls of a turn stand as MAWS draws them, until an engine says who draws them
  useSurfaceAnswers.setState((s) => ({ resting: new Map([...s.resting, ...[...rest].filter(([key]) => kept.get(key) !== undefined)]), rested: new Set([...s.rested, appSessionId]), hooked: new Map(s.hooked).set(hookKey(appSessionId, 'ToolUse'), false) }));
}

/** A place retained with nothing on screen to ask for it: asked as it last was, or with these props. One that has asked asks by itself. */
export function askUnmounted(address: SiteAddress, props: Record<string, unknown>): void {
  const key = siteKey(address);
  if (entries.get(key)?.propsKey !== '') return;
  const held = kept.get(key);
  setSiteProps(address, held ? (held.answer.asked ?? held.answer.props) : props, held?.viewport);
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
  kept.clear();
  useSurfaceAnswers.setState(EMPTY);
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
// evaluated. Its tree is not drawn. Where it differs it does retire the handles of the one on screen, so the ordinary ask
// follows as the probes stop; until then the engine finds a field again by its key and place (actions.ts).
export async function probeSite(address: SiteAddress): Promise<SurfaceNode | null> {
  const key = siteKey(address);
  const entry = entries.get(key);
  if (!entry) return null;
  const { appSessionId, component, instanceId, client, props } = entry;
  const named = isRenderSiteOnly(component);
  if (remoteUnavailableOf(appSessionId, named ? 'session.ui.renderSite' : 'session.ui.render') !== null || sitesRefused.get(appSessionId)?.has(component)) return null;
  entry.probes = entry.probes === 1 ? 2 : 1;
  const viewport = entry.viewport ?? DEFAULT_SURFACE_VIEWPORT;
  const input = { appSessionId, instanceId, props, ...entry.geometry, viewport: { ...viewport, columns: viewport.columns + entry.probes } };
  const result = isRenderSiteOnly(component) ? await client.invoke('session.ui.renderSite', { ...input, component }) : await client.invoke('session.ui.render', { ...input, component });
  if (entries.get(key) !== entry) return null;
  clearTimeout(entry.owed);
  entry.owed = setTimeout(() => void (entries.get(key) === entry && ask(key)), PROBE_FOLLOW_MS);
  return result.ok && result.value.hooked ? parseTree(result.value.tree) : null;
}
