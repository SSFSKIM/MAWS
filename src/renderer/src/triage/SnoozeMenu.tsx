// The snooze menu, one for the window: a row's button, its key, its context menu, a drop on Snoozed and the Projects
// surfaces all open it for a session at a place on screen (`openSnoozeMenu`). A few times worth waiting for, until the
// person wakes it, and a field that reads what `/snooze` reads (src/shared/triage/when.ts).
import { Popover } from 'radix-ui';
import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { create } from 'zustand';
import type { AppSessionId } from '@shared/graph/ids';
import { parseWhen, unreadableWhen } from '@shared/triage/when';
import { snooze } from './acts';
import { snoozeChoices, titleOf, UNTIL_WOKEN, wakeWords } from './copy';

interface Open { id: AppSessionId; at: { x: number; y: number; width: number; height: number }; from: HTMLElement | null; onSnoozed?: () => void }
const useSnoozeMenu = create<{ open: Open | null }>(() => ({ open: null }));

/**
 * Opens the menu for a session at `anchor`, an element or a point. The keyboard goes back to `returnTo` when it closes
 * (by default the anchor element); `onSnoozed` is called as an act is made.
 */
export function openSnoozeMenu(id: AppSessionId, anchor: HTMLElement | { x: number; y: number }, { returnTo, onSnoozed }: { returnTo?: HTMLElement | null; onSnoozed?: () => void } = {}): void {
  const at = anchor instanceof HTMLElement ? anchor.getBoundingClientRect() : { ...anchor, width: 0, height: 0 };
  useSnoozeMenu.setState({ open: { id, at: { x: at.x, y: at.y, width: at.width, height: at.height }, from: returnTo === undefined ? (anchor instanceof HTMLElement ? anchor : null) : returnTo, ...(onSnoozed && { onSnoozed }) } });
}
export const useSnoozeMenuFor = (): AppSessionId | null => useSnoozeMenu((s) => s.open?.id ?? null);
/** Whether it is open for this session, for a row that is drawn as acted on while it is. */
export const useSnoozeMenuOpen = (id: AppSessionId): boolean => useSnoozeMenu((s) => s.open?.id === id);
const close = () => useSnoozeMenu.setState({ open: null });

const ITEM = 'flex h-7 w-full cursor-default items-center gap-4 rounded-sm px-2 text-left outline-none select-none hover:bg-bg-hover focus:bg-bg-hover';

export function SnoozeMenuHost() {
  const open = useSnoozeMenu((s) => s.open);
  if (open === null) return null;
  return <SnoozeMenu key={open.id} open={open} />;
}

function SnoozeMenu({ open }: { open: Open }) {
  const [now] = useState(() => Date.now());
  const content = useRef<HTMLDivElement>(null);
  const pick = (until: number | null) => {
    close();
    open.onSnoozed?.();
    void snooze(open.id, until);
  };
  const move = (event: KeyboardEvent) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const stops = [...(content.current?.querySelectorAll<HTMLElement>('[data-snooze-stop]') ?? [])];
    const from = stops.indexOf(document.activeElement as HTMLElement);
    if ((event.key === 'Home' || event.key === 'End') && document.activeElement instanceof HTMLInputElement) return;
    event.preventDefault();
    const to = event.key === 'Home' ? 0 : event.key === 'End' ? stops.length - 1 : (from + (event.key === 'ArrowDown' ? 1 : -1) + stops.length) % stops.length;
    stops[to]?.focus();
  };
  return (
    <Popover.Root open onOpenChange={(next) => !next && close()}>
      <Popover.Anchor asChild>
        <span aria-hidden className="pointer-events-none fixed" style={{ left: open.at.x, top: open.at.y, width: open.at.width, height: open.at.height }} />
      </Popover.Anchor>
      <Popover.Portal>
        <Popover.Content
          ref={content}
          align="start"
          sideOffset={4}
          collisionPadding={8}
          aria-label={`Snooze ${titleOf(open.id)}`}
          onKeyDown={move}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (open.from?.isConnected) open.from.focus();
          }}
          className="z-50 w-60 rounded-md border border-border-strong bg-bg-overlay p-1 text-ui text-fg shadow-(--shadow-float)"
        >
          <div role="group" aria-label="Until">
            {snoozeChoices(now).map(({ label, until, hint }) => (
              <button key={label} type="button" data-snooze-stop="" onClick={() => pick(until)} className={ITEM}>
                <span className="flex-1 whitespace-nowrap">{label}</span>
                <span className="text-ui-sm whitespace-nowrap text-fg-faint tabular-nums">{hint}</span>
              </button>
            ))}
            <div className="mx-1 my-1 h-px bg-border" />
            <button type="button" data-snooze-stop="" onClick={() => pick(null)} className={ITEM}>
              {UNTIL_WOKEN}
            </button>
          </div>
          <CustomTime onPick={pick} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function CustomTime({ onPick }: { onPick(until: number | null): void }) {
  const [text, setText] = useState('');
  const [refused, setRefused] = useState<string | null>(null);
  const [now] = useState(() => Date.now());
  const note = useId();
  const read = parseWhen(text, now);
  const until = text.trim() !== '' && read.ok && read.until !== null ? Date.parse(read.until) : null;
  return (
    <form
      className="px-1 pt-1 pb-0.5"
      onSubmit={(event) => {
        event.preventDefault();
        const when = parseWhen(text, Date.now());
        if (text.trim() === '') return;
        if (when.ok) onPick(when.until === null ? null : Date.parse(when.until));
        else setRefused(unreadableWhen(text));
      }}
    >
      <input
        data-snooze-stop=""
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          setRefused(null);
        }}
        placeholder="2d, fri 3pm, 16:30"
        aria-label="Another time"
        aria-describedby={note}
        className="h-7 w-full rounded-sm border border-border-strong bg-bg px-2 text-ui text-fg outline-focus placeholder:text-fg-faint focus-visible:outline-2"
      />
      <p id={note} role={refused === null ? undefined : 'alert'} className={`m-0 px-1 text-ui-sm ${refused === null ? 'text-fg-muted' : 'text-danger'} ${refused === null && until === null ? 'sr-only' : 'pt-1'}`}>
        {refused ?? (until === null ? 'A duration, a clock time or a day' : wakeWords(until, now))}
      </p>
    </form>
  );
}
