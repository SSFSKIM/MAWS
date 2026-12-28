// One column of blocks, which takes a block dropped into it: the line shows where it would stand.
import { useEffect, type DragEvent, type ReactNode } from 'react';
import type { GroupKey } from '../../triage/places';
import { useBoard, useBoardStore, zoneHandlers, type Board } from './board';

export function Column({ column, keys, draw, onDrop, children }: { column: number; keys: readonly GroupKey[]; draw(key: GroupKey): ReactNode; onDrop(key: GroupKey, before: GroupKey | null): void; children: ReactNode }) {
  const { store } = useBoard();
  const slot = `slot ${column} `;
  const before = useBoardStore((s) => (s.over?.startsWith(slot) === true ? s.over.slice(slot.length) : null)); // '': at its end
  const beforeOf = (event: DragEvent<HTMLElement>): GroupKey | null => {
    const under = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-block]')].find((block) => {
      const { top, height } = block.getBoundingClientRect();
      return event.clientY < top + height / 2;
    });
    return (under?.dataset.block as GroupKey | undefined) ?? null;
  };
  const zone = zoneHandlers(store, (event) => {
    const at = beforeOf(event);
    return [{ name: `${slot}${at ?? ''}`, kind: 'block', drop: (dropped) => dropped.kind === 'block' && onDrop(dropped.key, at) }];
  });
  const line = (where: string) => <span aria-hidden className={`pointer-events-none absolute inset-x-1 z-10 h-0.5 rounded-full bg-accent ${where}`} />;
  return (
    <div
      data-fleet-column={column}
      {...zone}
      onPointerEnter={() => store.setState({ pointer: column })}
      onPointerLeave={() => store.setState(({ pointer }) => (pointer === column ? { pointer: null } : {}))}
      className="relative flex min-w-0 flex-1 flex-col gap-3.5"
    >
      {keys.map((key, n) => (
        <div key={key} className="relative">
          {before === key && line('-top-2')}
          {draw(key)}
          {before === '' && n === keys.length - 1 && line('-bottom-2')}
        </div>
      ))}
      {before === '' && keys.length === 0 && line('top-0')}
      {children}
    </div>
  );
}

/** The page's way in by Tab, which goes to the row the keyboard was on last. */
export function TabStop({ label, onFocus }: { label: string; onFocus(): void }) {
  const away = useBoardStore((s) => s.keyboard === null);
  return (
    <div
      tabIndex={away ? 0 : -1}
      aria-label={label}
      className="sr-only"
      onFocus={(event) => {
        event.stopPropagation(); // the row's own is what the board hears
        onFocus();
      }}
    />
  );
}

/**
 * While something is dragged. A list that changes as a drag starts ends it, so the headings of empty lists come a moment
 * later; and a row moved by its own drop is gone by the end and says nothing of it, so the pointer that moves again does.
 */
export function useDragEnds({ store }: Board): void {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ends = ['drop', 'dragend', 'pointermove'] as const;
    const end = () => store.setState({ drag: null, headings: false, over: null });
    const over = () => {
      clearTimeout(timer);
      for (const name of ends) window.removeEventListener(name, end);
    };
    const off = store.subscribe(({ drag }, was) => {
      if (drag === was.drag) return;
      over();
      if (drag === null) return;
      timer = setTimeout(() => store.setState({ headings: true }));
      for (const name of ends) window.addEventListener(name, end);
    });
    return () => {
      off();
      over();
    };
  }, [store]);
}
