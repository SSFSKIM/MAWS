// A linked copy's reader (the Task Board's B9, docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md §52,
// "The look" K62, K63, K65): a dialog over the surface, as the full size's is (./FullSize.tsx). Its head: the name, the
// copy's size, when it was made, and Download where the caller can save the copy and its text is shown. Its body: what
// the caller made of the text (`children`: a <pre> of it, or its Markdown), or a sentence: the text too long to show
// (above the same Download, where the caller can save it),
// a copy that can't be shown here, one no longer held, one that couldn't be read now, or the read still out. Escape, the
// close button and a press outside close it, and the keyboard returns to its trigger. Neutral: it draws what it is
// handed, its words among them, and reads nothing itself, so a surface's own reading of a copy is its caller's.
import { Dialog } from 'radix-ui';
import type { ReactElement, ReactNode } from 'react';

/** What the reader says (K62, K63, K65): every string a prop, so each surface brings its own copy. */
export interface CopyReaderWords {
  copied(made: string): string; // K62: "Copied ‹time›"
  size(bytes: number): string; // K62: the copy's size
  download: string; // K62: the head's button
  tooLong: string; // K62: text past the most shown
  unshown: string; // K63: a copy of another kind where the surface cannot save one
  gone: string; // K65: a copy no longer held
  failed: string; // a copy that could not be read now
  loading: string; // the read still out
  close: string; // the close button's accessible name
}

/** What the reader holds: the read still out, the text (`children`), too long, not shown here, no longer held, or not read now. */
export type CopyReaderState = 'loading' | 'text' | 'too-long' | 'unshown' | 'gone' | 'failed';

export interface CopyReaderProps {
  name: string; // the last part of the link's path
  bytes: number; // the copy's size, as its record says until its bytes are read
  made: string; // when the copy was made, as the surface writes a time
  state: CopyReaderState;
  children?: ReactNode; // the text as the caller draws it, for `text`
  onSave?: () => void; // Download, where the caller can save the copy
  words: CopyReaderWords;
  trigger: ReactElement; // the press that opens it
  open: boolean;
  onOpenChange(open: boolean): void;
}

const CLOSE = 'inline-flex size-6 shrink-0 items-center justify-center rounded-sm text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2';
const BUTTON = 'flex-none rounded-sm border border-border-strong px-2 py-0.5 text-ui-sm text-fg outline-accent hover:bg-bg-hover focus-visible:outline-2';
const SENTENCE = 'm-0 text-center text-ui-sm text-fg-muted';

/** A linked copy's reader, opened by its trigger. */
export function CopyReader({ name, bytes, made, state, children, onSave, words, trigger, open, onOpenChange }: CopyReaderProps) {
  const sentence = state === 'too-long' ? words.tooLong : state === 'unshown' ? words.unshown : state === 'gone' ? words.gone : state === 'failed' ? words.failed : state === 'loading' ? words.loading : null;
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Trigger asChild>{trigger}</Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay data-copy-reader-scrim="" className="fixed inset-0 z-50 bg-bg-active" />
        <Dialog.Content
          data-copy-reader={state}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            (event.currentTarget as HTMLElement | null)?.focus({ preventScroll: true });
          }}
          className="fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100vh-32px)] w-[min(760px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 flex-col rounded-md border border-border-strong bg-bg-overlay text-ui text-fg shadow-float outline-none"
        >
          <div className="flex min-w-0 flex-none items-center gap-2 border-b border-border py-1.5 pr-1.5 pl-3">
            {/* the name above its size and time, so a narrow window cuts neither to nothing */}
            <span className="flex min-w-0 flex-1 flex-col">
              <Dialog.Title className="m-0 min-w-0 truncate text-ui font-semibold">{name}</Dialog.Title>
              <Dialog.Description className="m-0 min-w-0 truncate text-ui-sm text-fg-muted tabular-nums">
                {words.size(bytes)} · {words.copied(made)}
              </Dialog.Description>
            </span>
            <span className="flex flex-none items-center gap-1">
              {onSave !== undefined && state === 'text' && (
                <button type="button" data-copy-download="" onClick={onSave} className={BUTTON}>
                  {words.download}
                </button>
              )}
              <Dialog.Close aria-label={words.close} className={CLOSE}>
                <svg viewBox="0 0 12 12" className="size-3" aria-hidden="true">
                  <path d="m3 3 6 6M9 3 3 9" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
                </svg>
              </Dialog.Close>
            </span>
          </div>
          <div className="min-h-0 overflow-auto">
            {state === 'text' ? (
              children
            ) : (
              <div className="flex flex-col items-center gap-3 px-3 py-6">
                <p data-copy-sentence="" className={SENTENCE} aria-busy={state === 'loading' || undefined}>
                  {sentence}
                </p>
                {onSave !== undefined && state === 'too-long' && (
                  <button type="button" data-copy-download="" onClick={onSave} className={BUTTON}>
                    {words.download}
                  </button>
                )}
              </div>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
