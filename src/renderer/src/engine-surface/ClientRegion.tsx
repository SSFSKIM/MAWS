// The region a mod's own live drawing takes in its place (`Client`; U5 of the mod client repair): it measures itself in
// the cells of its font, hands the drawing what the pointer and the keyboard do over it, and draws the tree the drawing
// last answered (`children`, SurfaceTree.tsx's renderer) or the sentence of why there is none. The drawing itself is
// ./client-instance.ts's, and goes on being there when this is unmounted. While the session rests it is shown still:
// only its own buttons and fields act, and wake the session.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import type { KeyInput, PointerInput } from '@shared/client-frame/protocol';
import { useShown } from '../app/shown';
import type { Site } from './actions';
import { clientOf, holdClient } from './client-instance';
import { siteKey, useSurfaceAnswers } from './registry';
import { cells } from './style';
import type { SurfaceNode } from './tree';

const PROBE_COLUMNS = 64; // many, so that a cell's fraction of a pixel is not lost
const PROBE: CSSProperties = { position: 'absolute', visibility: 'hidden', pointerEvents: 'none', width: `${PROBE_COLUMNS}ch`, height: '1lh' };
const OWN_CONTROLS = 'button, input, select, textarea, a, label';

const KEYS: Readonly<Record<string, string>> = {
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', PageUp: 'pageup', PageDown: 'pagedown', Home: 'home', End: 'end',
  Enter: 'return', Backspace: 'backspace', Delete: 'delete', ' ': 'space',
};
/** A key as the engine names it to a surface module; null for one that is not the drawing's to hear. */
export function keyOf(event: { key: string; code: string; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; metaKey: boolean; isComposing: boolean }): KeyInput | null {
  if (event.isComposing || event.metaKey) return null; // ⌘ is MAWS's own
  // under a Korean layout a letter's key is a jamo: a game's `w` is still the key it stands on
  const jamo = /^[ㄱ-ㆎ가-힣]$/.test(event.key) ? /^Key([A-Z])$/.exec(event.code)?.[1] : undefined;
  const key = KEYS[event.key] ?? (jamo !== undefined ? (event.shiftKey ? jamo : jamo.toLowerCase()) : event.key);
  if (KEYS[event.key] === undefined && [...key].length !== 1) return null; // Escape and Tab leave it; the rest are no key of a module's
  return { key, ...(event.ctrlKey && { ctrl: true }), ...(event.shiftKey && { shift: true }), ...(event.altKey && { meta: true }) };
}
/** The height it keeps beside MAWS's question card: what its mod declared, within bounds. */
export const rowsBesideCard = (declared: unknown): number => (typeof declared === 'number' ? Math.min(20, Math.max(1, declared)) : 6);
const BUTTONS = ['left', 'middle', 'right'] as const;
const heldButton = (buttons: number): PointerInput['button'] => (buttons & 1 ? 'left' : buttons & 4 ? 'middle' : buttons & 2 ? 'right' : undefined);

type ClientNode = Extract<SurfaceNode, { type: 'Client' }>;

export function ClientRegion({ site, node, children }: { site: Site; node: ClientNode; children: (tree: SurfaceNode, site: Site) => ReactNode }) {
  const { client, appSessionId, component, instanceId } = site;
  const { key, module, props, width, height, flexGrow, autoFocus } = node.props;
  const { plugin } = node.client;
  const place = siteKey(site);
  const hash = useSurfaceAnswers((s) => (s.answers.get(place) ?? s.resting.get(place))?.clientModules?.[plugin]);
  const resting = useSurfaceAnswers((s) => s.resting.has(place));
  const instance = useMemo(() => clientOf(client, { appSessionId, component, instanceId }, plugin, key), [client, appSessionId, component, instanceId, plugin, key]);
  const shown = useSyncExternalStore(instance.subscribe, instance.snapshot);
  const region = useRef<HTMLDivElement>(null);
  const probe = useRef<HTMLSpanElement>(null);
  const cell = useRef({ width: 8, height: 16 });
  const at = useRef({ x: 0, y: 0 });
  const covered = !useShown();
  const [near, setNear] = useState(true);
  const [engaged, setEngaged] = useState(false);

  const measure = useCallback((own: boolean) => {
    const box = region.current?.getBoundingClientRect();
    const one = probe.current?.getBoundingClientRect();
    if (!box || !one || one.width === 0 || one.height === 0 || (box.width === 0 && box.height === 0)) return;
    cell.current = { width: one.width / PROBE_COLUMNS, height: one.height };
    // a width of whole cells lands a hair under them once the page has rounded it
    instance.measured(Math.max(0, Math.floor((box.width + 0.02) / cell.current.width)), Math.max(0, Math.floor((box.height + 0.02) / cell.current.height)), own);
  }, [instance]);

  useLayoutEffect(() => {
    measure(false);
    return holdClient(instance);
  }, [instance, measure]);
  useLayoutEffect(() => instance.stand({ onScreen: near && !covered, resting, engaged }), [instance, near, covered, resting, engaged]);
  useLayoutEffect(() => instance.draw({ module, hash, props }), [instance, node, module, hash, props]);
  useLayoutEffect(() => {
    if (shown.tree === null) return;
    measure(true);
    instance.placed();
  }, [instance, measure, shown.tree]);

  useEffect(() => {
    const element = region.current;
    if (!element || typeof ResizeObserver === 'undefined' || typeof IntersectionObserver === 'undefined') return;
    const sized = new ResizeObserver(() => measure(false));
    sized.observe(element);
    sized.observe(probe.current!);
    const seen = new IntersectionObserver((entries) => setNear(entries.at(-1)!.isIntersecting));
    seen.observe(element);
    return () => {
      sized.disconnect();
      seen.disconnect();
    };
  }, [measure]);

  // the person is at it from a press on it, or the keyboard's coming, until they press elsewhere
  useEffect(() => {
    if (!engaged) return;
    const elsewhere = (event: Event) => {
      if (!region.current?.contains(event.target as Node)) setEngaged(false);
    };
    document.addEventListener('pointerdown', elsewhere, true);
    document.addEventListener('focusin', elsewhere, true);
    return () => {
      document.removeEventListener('pointerdown', elsewhere, true);
      document.removeEventListener('focusin', elsewhere, true);
    };
  }, [engaged]);

  // it listens for keys only once it runs, when the pane may have been given the keyboard already
  const waits = autoFocus === true && shown.keys;
  useEffect(() => {
    const host = region.current?.closest('[data-plugin-pane]');
    if (waits && host && host === document.activeElement) region.current!.focus({ preventScroll: true });
  }, [waits]);

  const inside = useMemo(() => ({ client, appSessionId, component, instanceId, within: instance }), [client, appSessionId, component, instanceId, instance]);

  const ofIts = (target: EventTarget) => target !== region.current && (target as HTMLElement).closest(OWN_CONTROLS) !== null;
  const tell = (type: PointerInput['type'], event: PointerEvent, button?: PointerInput['button']) => {
    const crossing = type === 'enter' || type === 'leave';
    const box = region.current!.getBoundingClientRect();
    const fine = { x: (event.clientX - box.left) / cell.current.width, y: (event.clientY - box.top) / cell.current.height };
    if (!crossing) at.current = { x: Math.floor(fine.x), y: Math.floor(fine.y) };
    instance.pointer({ type, ...at.current, ...(!crossing && { fine }), ...(button && { button }), ...(event.shiftKey && { shift: true }), ...(event.altKey && { alt: true }), ...(event.ctrlKey && { ctrl: true }) });
  };
  const held = (event: PointerEvent) => region.current!.hasPointerCapture?.(event.pointerId) === true;
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget || !shown.keys || resting) return;
    const pressed = keyOf(event.nativeEvent);
    if (pressed === null) return;
    event.preventDefault();
    event.stopPropagation();
    instance.pressKey(pressed);
  };

  const style: CSSProperties = {
    display: 'flex', flexDirection: 'column', position: 'relative', boxSizing: 'border-box', minWidth: 0, minHeight: '1lh', maxWidth: '100%', overflow: 'clip',
    width: cells(width, 'ch'), height: cells(height, 'lh'), flexGrow, flexShrink: 1,
    // beside MAWS's question card it has one height, whatever it draws, so that it cannot move the card
    ...(component === 'AskUserQuestion' && { height: `${rowsBesideCard(height)}lh`, flexGrow: 0, flexShrink: 0 }),
  };
  return (
    <div
      ref={region}
      data-surface="client"
      data-plugin={plugin}
      data-key={key}
      data-autofocus={waits || undefined}
      data-drawn={shown.tree !== null || undefined}
      tabIndex={shown.keys && !resting ? 0 : undefined}
      aria-label={shown.keys ? `${plugin} ${key}` : undefined}
      role={shown.keys ? 'group' : undefined}
      style={style}
      onFocus={() => setEngaged(true)}
      onPointerDown={(event) => {
        setEngaged(true);
        if (ofIts(event.target) || !shown.pointer) return;
        region.current!.setPointerCapture?.(event.pointerId);
        tell('down', event, BUTTONS[event.button]);
      }}
      onPointerMove={(event) => {
        if (shown.pointer && (held(event) || !ofIts(event.target))) tell('move', event, heldButton(event.buttons));
      }}
      onPointerUp={(event) => {
        if (shown.pointer && (held(event) || !ofIts(event.target))) tell('up', event, BUTTONS[event.button]);
      }}
      onPointerEnter={(event) => shown.pointer && tell('enter', event)}
      onPointerLeave={(event) => shown.pointer && tell('leave', event)}
      onKeyDown={onKeyDown}
    >
      <span ref={probe} aria-hidden="true" style={PROBE} />
      {shown.ended !== null && <p role="note" className="m-0 text-ui-sm text-fg-muted">{shown.ended}</p>}
      {shown.tree !== null && children(shown.tree, inside)}
    </div>
  );
}
