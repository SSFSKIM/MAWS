// A task's whole card as a window over the app (docs/doperpowers/specs/2026-12-27-fleet-page-design.md, "Tasks"; the
// owner: "opening task should be popup window not persistent main panel"). Esc, a press outside and its close button put it
// away; what was typed, chosen or attached is the board's memory's, and is there when the task is opened again. An Esc in a
// field leaves the field first, as in Settings.
import { Dialog } from 'radix-ui';
import { useRef, type ReactNode } from 'react';
import { Icon } from '../../app/IconButton';
import { escapeTaker, leaveField } from '../../destination/escape';
import { Backdrop } from '../../sessions/scrim';
import { BOARD_WORDS as W } from '../../task-board';
import { NamedGlyph } from '../../ui/glyph';

export function TaskPopup({ title, onClose, onClosed, children }: { title: string | null; onClose(): void; onClosed(): void; children: ReactNode }) {
  const content = useRef<HTMLDivElement>(null);
  const reader = () => content.current?.querySelector<HTMLElement>('[data-task-scroll]') ?? content.current;
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay asChild>
          <Backdrop className="fixed inset-0 z-50" />
        </Dialog.Overlay>
        <Dialog.Content
          ref={content}
          aria-modal="true"
          aria-describedby={undefined}
          data-task-popup=""
          // the keyboard is on the text, which the arrows then scroll, and on no act
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            reader()?.focus({ preventScroll: true });
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const active = document.activeElement;
            // what the card opened (a file, a link) has the keyboard now
            if (active === null || active === document.body || content.current?.contains(active) === true || (event.target as Node).contains(active)) onClosed();
          }}
          onEscapeKeyDown={(event) => {
            const taker = escapeTaker(event.target, event);
            if (taker === null) return;
            event.preventDefault();
            if (taker === 'field') leaveField(event.target, reader);
          }}
          className="fixed top-[5vh] left-1/2 z-50 flex max-h-[90vh] w-[min(760px,calc(100vw-32px))] -translate-x-1/2 flex-col overflow-hidden rounded-2xl border border-border-strong bg-bg-overlay text-ui text-fg shadow-float outline-none"
        >
          {/* the dialog's name; the heading is the card's own */}
          <Dialog.Title asChild>
            <span className="sr-only">{title ?? W.task}</span>
          </Dialog.Title>
          {children}
          <Dialog.Close asChild>
            <NamedGlyph label={W.closeNote} data-task-popup-close="" className="absolute top-3.5 right-3.5 inline-flex size-7 items-center justify-center rounded-sm text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2">
              <Icon className="size-3.5">
                <path d="M4 4l8 8M12 4l-8 8" />
              </Icon>
            </NamedGlyph>
          </Dialog.Close>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
