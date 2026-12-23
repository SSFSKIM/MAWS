// The library owns the rows, including its + for comments. One separate button per
// block follows the pointed line, or the keyboard, without thousands of tab stops.
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { NamedGlyph } from '../../../ui/glyph';
import { AddToChatIcon } from '../AddToChatIcon';
import type { LineSide } from './comment-place';
import { reviewLayout } from './measure';

const GUTTER_END = 24 + 12 + 1; // chat target, half the comment target and a pixel of space
const NUMBER = '[data-line-old-num], [data-line-new-num], [data-line-num]';

interface LineTarget {
  cell: HTMLElement;
  side: LineSide;
  line: number;
}

// As in stack-dom: Unified has two numbers, Split has a side on the row
// (separate tables) or the cell (wrapped, one table).
function pick(cell: HTMLElement): LineTarget {
  const { lineOldNum, lineNewNum, lineNum } = cell.dataset;
  const old = lineOldNum !== undefined || cell.closest('tr[data-side], td[data-side]')?.getAttribute('data-side') === 'old';
  return { cell, side: old ? 'old' : 'new', line: Number(lineOldNum ?? lineNewNum ?? lineNum) };
}

function pointed(target: Element): HTMLElement | null {
  const row = target.closest('tr');
  if (!row) return null;
  const number = target.closest<HTMLElement>(NUMBER);
  if (number) return number;
  const side = target.closest<HTMLElement>('tr[data-side], td[data-side]')?.dataset.side;
  if (side) return row.querySelector<HTMLElement>(`[data-side="${side}"] [data-line-num]`);
  return row.querySelector<HTMLElement>('[data-line-new-num]') ?? row.querySelector<HTMLElement>('[data-line-old-num]');
}

// Match the library's visual row index, not the file's line numbers. An insertion
// or deletion can leave one side without a number, even at the start of a file.
type Row = Partial<Record<LineSide, LineTarget>>;
function keyboardRows(block: HTMLElement): Row[] {
  const rows: Row[] = [];
  for (const cell of block.querySelectorAll<HTMLElement>(NUMBER)) {
    const index = Number(cell.closest('tr')?.dataset.line);
    const at = pick(cell);
    rows[index] ??= {};
    rows[index][at.side] = at;
  }
  return rows.filter(Boolean);
}

export function ChatLineAction({ add, children }: { add?: (side: LineSide, line: number) => void; children: ReactNode }) {
  const block = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState<LineTarget | null>(null);
  const rows = useRef<Row[] | null>(null);

  function move(key: string) {
    if (!rows.current) rows.current = keyboardRows(block.current!);
    const all = rows.current;
    const side = at?.side ?? 'new';
    let i = at ? all.findIndex((row) => row[side]?.cell === at.cell) : -1;
    if (i < 0 || key === 'Home') i = 0;
    else if (key === 'End') i = all.length - 1;
    else if (key === 'ArrowDown') i++;
    else if (key === 'ArrowUp') i--;
    const row = all[i];
    if (!row) return;
    const preferred = key === 'ArrowLeft' ? 'old' : key === 'ArrowRight' ? 'new' : side;
    setAt(row[preferred] ?? row.new ?? row.old!);
  }

  function navigate(event: KeyboardEvent) {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    move(event.key);
  }

  // The control sits over the number, clear of the library's comment target at
  // the right edge of the gutter. A reflow (wrap, an unsent row) moves it too.
  useLayoutEffect(() => {
    if (!at) return;
    const root = block.current!;
    const action = button.current!;
    const position = () => {
      if (!root.contains(at.cell)) return;
      const gutter = at.cell.closest('td')!.getBoundingClientRect();
      const left = Math.max(gutter.left, Math.min(at.cell.getBoundingClientRect().left, gutter.right - GUTTER_END));
      action.style.left = `${left - root.getBoundingClientRect().left}px`;
      action.style.top = `${reviewLayout.offsetWithin(at.cell, root)}px`;
      if (document.activeElement === action) action.scrollIntoView({ block: 'nearest' });
    };
    position();
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(position);
    resize?.observe(root);
    // Split, Unified and wrap can replace the tables without resizing the block.
    // The library may mount the replacement rows after paint. Keep the coordinate
    // through that gap, but never use the retired table for a press or navigation.
    const redraw = new MutationObserver(() => {
      if (root.contains(at.cell)) return;
      rows.current = null;
      const cell = root.querySelector<HTMLElement>(`[data-line-${at.side}-num="${at.line}"], [data-side="${at.side}"] [data-line-num="${at.line}"]`);
      if (cell) setAt(pick(cell));
    });
    redraw.observe(root, { childList: true, subtree: true });
    return () => {
      resize?.disconnect();
      redraw.disconnect();
    };
  }, [at]);

  // The library shows its + only while the line's row or number cell is hovered,
  // and this control, drawn over the number, takes that hover. Mark the line's
  // cell so code.css keeps its + shown while the pointer is on the control.
  useLayoutEffect(() => {
    const cell = at?.cell.closest('td');
    if (!cell) return;
    cell.setAttribute('data-review-chat-line', '');
    return () => cell.removeAttribute('data-review-chat-line');
  }, [at]);

  if (!add) return children;
  return (
    <div
      ref={block}
      data-review-chat-block
      className="relative"
      onMouseMove={(event) => {
        if (event.buttons || !(event.target instanceof Element) || button.current?.contains(event.target)) return;
        const cell = pointed(event.target);
        if (cell && cell !== at?.cell) setAt(pick(cell));
        else if (!cell && document.activeElement !== button.current) setAt(null);
      }}
      onMouseLeave={() => {
        if (document.activeElement !== button.current) setAt(null);
      }}
    >
      <NamedGlyph
        ref={button}
        label="Add to chat"
        detail={at ? `${at.side === 'old' ? 'Before' : 'After'} · Line ${at.line} · ↑↓ line · ←→ side` : null}
        data-review-add-to-chat={at ? `${at.side}:${at.line}` : ''}
        className={`absolute top-0 left-0 z-[2] inline-flex h-5 w-6 scroll-mt-12 items-center justify-center rounded-sm border border-border bg-bg-raised text-accent outline-accent after:absolute after:size-6 hover:bg-bg-hover focus-visible:outline-2 ${at ? '' : 'pointer-events-none opacity-0'}`}
        onFocus={() => {
          if (!at) move('Home');
        }}
        onBlur={() => {
          rows.current = null;
          setAt(null);
        }}
        onKeyDown={navigate}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          if (at && block.current?.contains(at.cell)) add(at.side, at.line);
        }}
      >
        <AddToChatIcon className="size-4" />
      </NamedGlyph>
      {children}
    </div>
  );
}
