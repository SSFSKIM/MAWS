// One render site as the app places it (R2): asks the instance while the session is attached and draws the answer
// through SurfaceTree, or MAWS's own drawing (`engine`) when no plugin hooks the site, the answer is MAWS's own, or the
// tree is past the bounds. A scrolling site (the band above the composer, a pane) also tells the engine where the
// keyboard and the window are (`session.ui.focus`, `session.ui.scroll`, in rows of the line height), follows a plugin's
// own moves of them (`plugin.focus`, `plugin.scroll`, from live batches), and presses a Button by its hotkey while the
// site holds the keyboard. Mod client repair, U3: a session at rest shows what its mods last drew (`RestingSite`), which
// tells the engine nothing; acting on it wakes the session (wake.ts), said by a small line on the drawing meanwhile.
import { useEffect, useLayoutEffect, useMemo, useRef, type KeyboardEvent, type ReactNode } from 'react';
import type { ScrollSite, SurfaceSite as SiteName, SurfaceViewport } from '@shared/engine/surface';
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import { ipc } from '../ipc/client';
import { scroll as sendScroll, type Site } from './actions';
import { dropClients } from './client-instance';
import { useSiteFocus } from './focus';
import { WAKE_COPY } from './copy';
import { forgetResting, setSiteGeometry, siteKey, useSurfaceAnswers, type SiteAddress, type SiteAnswer } from './registry';
import { useSurfaceSite } from './site';
import { SurfaceBoundary } from './SurfaceBoundary';
import { SurfaceTree } from './SurfaceTree';
import { drawsEngine, type SurfaceNode } from './tree';
import { dropWaiting, restTyped, useWaking } from './wake';

export interface SurfaceSiteProps {
  appSessionId: AppSessionId | null;
  component: SiteName;
  instanceId: string;
  props: Record<string, unknown>;
  viewport?: SurfaceViewport;
  enabled?: boolean;
  // MAWS's own drawing of the site, or how to draw it from the answer (a hook that rewrote the props and drew nothing)
  engine?: ReactNode | ((answer: SiteAnswer | null) => ReactNode);
  // what wraps a drawn tree (the band's frame, the chip's look); absent, the tree alone
  frame?: (tree: ReactNode, answer: SiteAnswer) => ReactNode;
  // U4: what of the drawing the person keeps in sight, the whole absent; null draws nothing in the place
  shown?: (answer: SiteAnswer) => SurfaceNode | null;
  client?: MawsBridge;
}

const isScrollSite = (component: SiteName): component is ScrollSite => component === 'Pane' || component === 'AbovePrompt';

// The plugin's drawing when there is one to draw, else null.
export function drawnTree(answer: SiteAnswer | null): SiteAnswer | null {
  return answer && answer.hooked && !drawsEngine(answer.tree) ? answer : null;
}

export function SurfaceSite({ appSessionId, component, instanceId, props, viewport, enabled = true, engine = null, frame, shown, client = ipc }: SurfaceSiteProps) {
  const answer = useSurfaceSite({ appSessionId, component, instanceId, props, viewport, enabled, client });
  const own = typeof engine === 'function' ? engine(answer) : engine;
  if (appSessionId === null) return <>{own}</>;
  return <DrawnSite address={{ appSessionId, component, instanceId }} answer={answer} own={own} frame={frame} shown={shown} client={client} />;
}

function DrawnSite({ address, answer, own, frame, shown, client }: { address: SiteAddress & { component: SiteName }; answer: SiteAnswer | null; own: ReactNode; frame: SurfaceSiteProps['frame']; shown?: SurfaceSiteProps['shown']; client: MawsBridge }) {
  const { appSessionId, component, instanceId } = address;
  const drawn = drawnTree(answer);
  const resting = useSurfaceAnswers((s) => drawn !== null && s.resting.get(siteKey(address)) === drawn);
  const kept = useMemo(() => (drawn !== null && shown ? shown(drawn) : (drawn?.tree ?? null)), [drawn, shown]);
  if (drawn === null) return <>{own}</>;
  if (kept === null) return null;
  const site: Site = { ...address, client };
  const tree = <SurfaceTree tree={kept} site={site} engine={own} />;
  const body = isScrollSite(component) ? <ScrollingSite site={{ ...site, component }} resting={resting}>{tree}</ScrollingSite> : tree;
  return <SurfaceBoundary key={`${appSessionId}:${component}:${instanceId}`} answer={drawn} name={`${component} ${instanceId}`} fallback={own}>
    {frame ? frame(body, drawn) : body}
    {resting && <Resting address={address} />}
  </SurfaceBoundary>;
}

// Beside a resting drawing: the word that an act on it is starting the session. The words typed into the drawing's fields
// stay in it when it goes off screen.
export function Resting({ address: { appSessionId, component, instanceId } }: { address: SiteAddress }) {
  const waking = useWaking((s) => s.has(siteKey({ appSessionId, component, instanceId })));
  useEffect(() => () => restTyped({ appSessionId, component, instanceId }), [appSessionId, component, instanceId]);
  return waking ? <span role="status" data-waking="" className="block px-3 py-0.5 text-ui-sm text-fg-muted">{WAKE_COPY.starting}</span> : null;
}

// A pane of a session at rest: what its mod last drew in it, for the pane's tab to show in place of its own line, which
// is `children` where nothing is kept. It needs no roster and asks the engine nothing.
export function RestingPane({ appSessionId, paneId, children = null, client = ipc }: { appSessionId: AppSessionId; paneId: string; children?: ReactNode; client?: MawsBridge }) {
  const address = { appSessionId, component: 'Pane', instanceId: paneId } as const;
  const answer = useSurfaceAnswers((s) => s.resting.get(siteKey(address)) ?? null);
  if (answer === null) return <>{children}</>;
  return (
    <div data-resting-pane={paneId} className="flex h-full min-h-0 flex-col">
      <DrawnSite address={address} answer={answer} own={children} client={client} frame={(tree) => <div className="flex min-h-0 flex-1 flex-col p-3 text-ui text-fg [&>*]:flex-1">{tree}</div>} />
    </div>
  );
}

/** The person closed the pane: neither its drawing nor what waits on it is kept for another start. */
export function closeRestingPane(appSessionId: AppSessionId, paneId: string): void {
  const address = { appSessionId, component: 'Pane', instanceId: paneId } as const;
  dropWaiting((other) => siteKey(other) === siteKey(address));
  dropClients((other) => siteKey(other) === siteKey(address));
  forgetResting(address);
}

const lineHeight = (element: HTMLElement): number => {
  const parsed = Number.parseFloat(getComputedStyle(element).lineHeight);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 18;
};

// The window and its content in rows of the line height.
function geometry(container: HTMLElement) {
  const line = lineHeight(container);
  const origin = container.getBoundingClientRect().top + container.clientTop - container.scrollTop;
  const keyed = [];
  const seen = new Set<string>();
  for (const element of container.querySelectorAll<HTMLElement>('[data-plugin][data-key]')) {
    const plugin = element.dataset.plugin!, key = element.dataset.key!;
    const identity = JSON.stringify([plugin, key]);
    if (seen.has(identity)) continue;
    seen.add(identity);
    const bounds = element.getBoundingClientRect();
    keyed.push({ plugin, key, top: Math.max(0, Math.floor((bounds.top - origin) / line)), bottom: Math.max(0, Math.ceil((bounds.bottom - origin) / line)) });
    if (keyed.length === 512) break; // X2's bounded geometry envelope
  }
  return { line, keyed, offset: Math.round(container.scrollTop / line), bodyRows: Math.max(1, Math.round(container.clientHeight / line)), contentRows: Math.round(container.scrollHeight / line) };
}

// MAWS moves the window itself (a plugin's move, the engine's adjustment, following the end): a scroll event that finds
// the window where MAWS put it is not the person's and is not reported back.
function moveTo(container: HTMLElement, top: number, placed: { current: number | null }): void {
  container.scrollTop = top;
  placed.current = container.scrollTop; // as clamped
}

function ScrollingSite({ site, resting, children }: { site: Site & { component: ScrollSite }; resting: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useSiteFocus(ref, site, resting);
  const content = useRef<HTMLDivElement>(null); // the drawn tree at its own height, so any growth of it resizes something
  const movement = useRef(0); // each move of the window (the person's, a layout change, a plugin's): an older reply is stale
  const lastOffset = useRef(0); // the window's first row as the engine last heard or set it
  const reported = useRef(''); // the geometry last reported, so an unchanged layout reports nothing
  const following = useRef(false); // a plugin asked the window to follow its end, until it says otherwise or the person scrolls away
  const placed = useRef<number | null>(null); // where MAWS last put the window itself, until a scroll event finds it there
  const frame = useRef<number | null>(null);
  const reportLayout = useRef<(() => void) | null>(null);
  useLayoutEffect(() => { reportLayout.current?.(); });
  const siteRef = useRef(site);
  useLayoutEffect(() => void (siteRef.current = site));
  const restingRef = useRef(resting);
  useLayoutEffect(() => {
    if (restingRef.current !== resting) reported.current = ''; // the next engine has heard no layout
    restingRef.current = resting;
  }, [resting]);

  const applyScroll = (container: HTMLElement, generation: number, answer: Awaited<ReturnType<typeof sendScroll>>) => {
    if (!answer || generation !== movement.current || ref.current !== container) return;
    following.current = answer.followEnd;
    if (answer.offset === null) return;
    moveTo(container, answer.followEnd ? container.scrollHeight : answer.offset * lineHeight(container), placed);
    lastOffset.current = Math.round(container.scrollTop / lineHeight(container));
  };

  // The layout as it stands, on mount and whenever the window or its content changes size (a zero-move report), so a
  // plugin's `$.ui.scroll({ to: 'end' })` knows the last row before the person ever scrolls (pass3/mods-surface-panes
  // seq 49 before 52); a followed end stays in view through redraws and resizes. The window and the content wrapper are
  // watched: the wrapper takes the tree's height whatever the tree is (text alone, an inline root, text that grew).
  useEffect(() => {
    const container = ref.current;
    const drawn = content.current;
    if (!container || !drawn || typeof ResizeObserver === 'undefined') return;
    const onResize = () => {
      if (following.current) moveTo(container, container.scrollHeight, placed);
      if (restingRef.current) return;
      const { offset, bodyRows, contentRows, keyed } = geometry(container);
      setSiteGeometry(siteRef.current, { contentRows, keyed });
      const key = JSON.stringify([offset, bodyRows, contentRows, keyed]);
      if (key === reported.current) return;
      reported.current = key;
      lastOffset.current = offset;
      const generation = ++movement.current;
      void sendScroll(siteRef.current, { offset, by: 0, bodyRows, contentRows, keyed }).then((answer) => applyScroll(container, generation, answer));
    };
    reportLayout.current = onResize;
    const observer = new ResizeObserver(onResize);
    observer.observe(container);
    observer.observe(drawn);
    return () => { reportLayout.current = null; movement.current += 1; observer.disconnect(); };
  }, []);

  // a plugin's own moves of the ring and the window
  useEffect(
    () =>
      site.client.onSessionEvents({ appSessionId: site.appSessionId, kinds: ['plugin.scroll'] }, ({ events }) => {
        const container = ref.current;
        if (!container) return;
        for (const event of events) {
          if (event.kind !== 'plugin.scroll' || event.component !== site.component || event.instanceId !== site.instanceId) continue;
          movement.current += 1;
          following.current = event.followEnd;
          const line = lineHeight(container);
          moveTo(container, event.followEnd ? container.scrollHeight : event.offset * line, placed);
          lastOffset.current = event.followEnd ? Math.round(container.scrollTop / line) : event.offset;
        }
      }),
    [site.client, site.appSessionId, site.component, site.instanceId],
  );
  useEffect(() => () => void (frame.current !== null && cancelAnimationFrame(frame.current)), []);

  // The person's move, once per frame: the offset the engine held before it and the rows it covered (the engine applies
  // `by` to `offset`, pass3/mods-surface-panes seq 59/60); the window then goes where the engine says it is, unless the
  // window moved again before the reply (the newer move's reply, layout or plugin push decides).
  const onScroll = () => {
    const container = ref.current;
    if (container && placed.current !== null && container.scrollTop === placed.current) {
      placed.current = null;
      return;
    }
    placed.current = null;
    movement.current += 1; // invalidate older layout answers before the coalesced person report
    if (frame.current !== null) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      const container = ref.current;
      if (!container) return;
      const { offset, bodyRows, contentRows, keyed } = geometry(container);
      setSiteGeometry(site, { contentRows, keyed });
      const before = lastOffset.current;
      const by = offset - before;
      if (by === 0) return;
      if (by < 0) following.current = false; // scrolled up, away from the followed end
      lastOffset.current = offset;
      reported.current = JSON.stringify([offset, bodyRows, contentRows, keyed]);
      const generation = (movement.current += 1);
      void sendScroll(site, { offset: before, by, bodyRows, contentRows, keyed }).then((answer) => applyScroll(container, generation, answer));
    });
  };
  // a Button's hotkey presses it while the site holds the keyboard, never from a field
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.nativeEvent.isComposing || !/^[!-~]$/.test(event.key)) return;
    if ((event.target as HTMLElement).closest('input, select, textarea')) return;
    const button = hotkeyed(ref.current, event.key);
    if (!button) return;
    event.preventDefault();
    button.click();
  };
  return (
    <div ref={ref} data-surface-site={site.component} data-instance={site.instanceId} className="min-h-0 min-w-0 overflow-auto" tabIndex={-1} onScroll={onScroll} onKeyDown={onKeyDown}>
      <div ref={content} data-surface-content="">
        {children}
      </div>
    </div>
  );
}

// The Button a key names: of two a plugin gave one key, the later; where two plugins ask for it, neither (the engine's
// own rule for a site).
function hotkeyed(site: HTMLElement | null, key: string): HTMLButtonElement | null {
  const asked = [...(site?.querySelectorAll<HTMLButtonElement>('button[data-hotkey]') ?? [])].filter((button) => button.dataset.hotkey!.toLowerCase() === key.toLowerCase());
  return new Set(asked.map((button) => button.dataset.plugin)).size === 1 ? asked.at(-1)! : null;
}
