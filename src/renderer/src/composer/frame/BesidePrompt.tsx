// What a session's mods draw beside the message box (`BesidePrompt`; the mod client repair, U4): a cell each, side by side
// in the free gutter right of the box and standing on its foot, and the Boxes they place `absolute`, which float over the
// conversation as far up as the place allows. One layer over the pane, which takes no room and no key and is not read
// out: its drawings are ornament by the engine's contract. Only what a `Client` painted there hears the pointer. It is cut
// at the message box and all that is stacked on it, and gone while anything asks the person. Everything in it counts in
// one cell of the code font (d.ts BesidePrompt).
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { drawnTree, SurfaceTree, useSurfaceSite, type SurfaceNode } from '../../engine-surface';
import { SurfaceBoundary } from '../../engine-surface/SurfaceBoundary';
import { useSurfaceHooked } from '../../engine-surface/site';
import { ipc } from '../../ipc/client';
import { selectWaitingRequests, useAttention } from '../../stores/attention';
import { useSessions } from '../../stores/sessions';
import { useDockedCards } from '../docked/registry';

const INSTANCE = 'site:beside-prompt';
const FLOAT_ROWS = 14; // above what is stacked on the box, the most Desktop gives
const CELL = 'font-family:var(--font-mono);font-size:var(--text-code);line-height:round(1.2em,1px);letter-spacing:normal';
const NO_ROOM = { maxColumns: 0, floatRows: 0, floatColumns: 0 };
const VIEW = {};

/** The cells of an answer, one of each mod: MAWS draws every Box `mono` here, and no Text in a size of its own. */
export function besideCells(tree: SurfaceNode): SurfaceNode[] {
  const plain = (node: SurfaceNode): SurfaceNode => {
    if (typeof node === 'string' || !('children' in node) || node.children === undefined) return node;
    const children = node.children.map(plain);
    if (node.type !== 'Text' || node.props.size === undefined) return { ...node, children } as SurfaceNode;
    return { ...node, props: Object.fromEntries(Object.entries(node.props).filter(([name]) => name !== 'size')), children };
  };
  const cells = typeof tree !== 'string' && (tree.type === 'Box' || tree.type === 'fragment') ? tree.children : [tree];
  return cells.map((cell) => ({ type: 'Box', props: { mono: true, flexShrink: 0 }, children: [plain(cell)] }));
}

/** Where each cell starts, in columns from the first's; null for one that does not fit, and for every one after it. */
export function besideColumns(widths: readonly number[], maxColumns: number): (number | null)[] {
  let next = 0;
  let full = false;
  return widths.map((width) => {
    if (width === 0) return full ? null : Math.max(0, next - 1);
    full ||= next + width > maxColumns;
    if (full) return null;
    const at = next;
    next += width + 1;
    return at;
  });
}

export function BesidePrompt({ appSessionId }: { appSessionId: AppSessionId }) {
  const layer = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<typeof NO_ROOM | null>(null);
  const isWorking = useSessions((s) => (s.engine.get(appSessionId)?.turn ?? null) !== null);
  const requests = useAttention((s) => selectWaitingRequests(s, appSessionId).length);
  const asking = useDockedCards(appSessionId).length + requests > 0;
  const hooked = useSurfaceHooked(appSessionId, 'BesidePrompt');
  const answer = useSurfaceSite({ appSessionId, component: 'BesidePrompt', instanceId: INSTANCE, props: { ...(room ?? NO_ROOM), isWorking, view: VIEW }, enabled: room !== null });
  const drawn = drawnTree(answer);
  const cells = useMemo(() => (drawn === null ? [] : besideCells(drawn.tree!)), [drawn]);

  const place = useCallback(() => {
    const own = layer.current;
    const foot = own?.previousElementSibling;
    const column = foot?.querySelector<HTMLElement>('.thread-column');
    if (!own || !foot || !column) return;
    const pane = own.parentElement!.getBoundingClientRect();
    if (pane.width === 0) return; // off screen
    const probe = document.createElement('span');
    probe.style.cssText = `position:absolute;visibility:hidden;width:1ch;height:1lh;${CELL}`;
    own.appendChild(probe);
    const { width: ch, height: lh } = probe.getBoundingClientRect();
    probe.remove();
    const box = column.getBoundingClientRect();
    const { paddingLeft, paddingRight } = getComputedStyle(column);
    const [left, right] = [box.left + parseFloat(paddingLeft || '0'), box.right - parseFloat(paddingRight || '0')];
    const cellsIn = (length: number, cell: number): number => (cell > 0 ? Math.max(0, Math.floor(length / cell + 1 / 64)) : 0);
    const next = { maxColumns: cellsIn(pane.right - right - ch, ch), floatRows: Math.min(FLOAT_ROWS, cellsIn(box.top - pane.top, lh)), floatColumns: cellsIn(pane.width, ch) };
    setRoom((prev) => (prev !== null && (Object.keys(next) as (keyof typeof next)[]).every((name) => prev[name] === next[name]) ? prev : next));

    const height = box.bottom - pane.top; // of the layer, whose foot is the box's
    own.style.height = `${height}px`;
    const top = Math.max(0, box.top - pane.top - next.floatRows * lh);
    const [holeLeft, holeRight, holeTop] = [left - pane.left, right - pane.left, box.top - pane.top];
    own.style.clipPath = `polygon(evenodd, 0 ${top}px, 100% ${top}px, 100% 100%, 0 100%, 0 ${top}px, ${holeLeft}px ${holeTop}px, ${holeRight}px ${holeTop}px, ${holeRight}px 100%, ${holeLeft}px 100%, ${holeLeft}px ${holeTop}px)`;
    const drawings = [...own.children] as HTMLElement[];
    const sizes = drawings.map((cell) => cell.getBoundingClientRect());
    const columns = besideColumns(sizes.map(({ width }) => (ch > 0 ? Math.ceil(width / ch - 1 / 64) : 0)), next.maxColumns);
    drawings.forEach((cell, index) => {
      const at = columns[index]!;
      cell.style.visibility = at === null ? 'hidden' : '';
      cell.style.left = `calc(${holeRight}px + ${(at ?? 0) + 1}ch)`;
      cell.style.zIndex = sizes[index]!.width === 0 ? '0' : '1'; // a cell standing in the gutter is not covered by another's float
      cell.style.setProperty('--surface-above', `${Math.max(box.height, sizes[index]!.height)}px`);
    });
  }, []);

  useLayoutEffect(place, [place, cells, asking]);
  useEffect(() => {
    const own = layer.current;
    const column = own?.previousElementSibling?.querySelector('.thread-column');
    if (hooked === false || !own || !column || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(place);
    for (const element of [own.parentElement!, column, ...own.children]) observer.observe(element);
    return () => observer.disconnect();
  }, [place, hooked, cells, asking]);

  return (
    <div ref={layer} aria-hidden="true" data-beside-prompt="" className="pointer-events-none absolute inset-x-0 top-0 z-0 select-none print:hidden">
      {drawn !== null && !asking && (
        <SurfaceBoundary answer={drawn} name={`BesidePrompt ${INSTANCE}`} fallback={null}>
          {cells.map((cell, index) => (
            <div key={index} data-beside-cell="" className="absolute bottom-0 w-max font-mono text-(length:--text-code) [&_[data-surface=client]_*]:pointer-events-auto [&_[data-surface-place]]:max-w-none! [&_[data-surface-place]]:overflow-visible!">
              <SurfaceTree tree={cell} whole={drawn.tree!} site={{ appSessionId, component: 'BesidePrompt', instanceId: INSTANCE, client: ipc }} />
            </div>
          ))}
        </SurfaceBoundary>
      )}
    </div>
  );
}
