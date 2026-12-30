// The small confirmation sheet Claude Desktop and Codex use for rename, fork, archive and delete (D-20): a Radix
// Dialog, tokens only, keyboard-operable. The body is a form: Enter submits the default action, which a destructive
// sheet keeps disabled until its acknowledgement is checked, so Enter alone never destroys anything; Escape, the
// overlay and Cancel close it. A sheet closes through C10's dialog store (`closeDialog`) unless its opener passes
// `onClose`: a sheet whose answer is owed to a caller (C11's route switch, `pickDirectModel`) hears its dismissal there.
// board 523 (UX wave U11a): the overlay is the shared backdrop (scrim.tsx), the one scrim every sheet and dialog dims the
// window with, which yields to a layer opened over it; it keeps `data-sheet-scrim`, which e2e/widgets.spec.ts reads.
import { useDialogFocus } from '../app/dialog-focus';
import { Dialog } from 'radix-ui';
import { createContext, useContext, useState, type FormEvent, type ReactNode } from 'react';
import { closeDialog } from './dialogs';
import { Backdrop } from './scrim';
import { WaitingWords } from '../ui/spinner';
import { SECONDARY } from './ui';

// What the sheet's Cancel calls: the sheet's own close.
const SheetClose = createContext<() => void>(closeDialog);
// Whether the sheet took the keyboard as it opened. Its button gets it from the dialog then, which keeps only a focus it
// saw: one taken by `autoFocus` before that is lost to a menu that closes a moment later and hands it back to its row.
const SheetOpened = createContext(true);

export function Sheet({
  title,
  width = 'w-[min(440px,90vw)]',
  onClose = closeDialog,
  onEscapeKeyDown,
  describedBy,
  children,
  ...data
}: { title: string; describedBy?: string; width?: string; onClose?: () => void; onEscapeKeyDown?: (event: KeyboardEvent) => void; children: ReactNode } & Record<`data-${string}`, string>) {
  const focus = useDialogFocus();
  const [opened, setOpened] = useState(false);
  const openWith = (event: Event) => {
    focus.onOpenAutoFocus();
    setOpened(true);
    const button = (event.currentTarget as HTMLElement).querySelector<HTMLButtonElement>('button[data-sheet-default]');
    if (button === null || button.disabled) return;
    event.preventDefault();
    button.focus({ preventScroll: true });
  };
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay asChild>
          <Backdrop data-sheet-scrim="" className="fixed inset-0 z-50" />
        </Dialog.Overlay>
        <Dialog.Content
          {...focus}
          onOpenAutoFocus={openWith}
          {...data}
          onEscapeKeyDown={onEscapeKeyDown} // board 934: the picker's Esc clears its search before it closes
          aria-describedby={describedBy} // RW11 H5: what a question is about, where its words don't say it by themselves
          className={`fixed top-[18%] left-1/2 z-50 ${width} -translate-x-1/2 rounded-lg border border-border-strong bg-bg-overlay p-4 text-ui text-fg [overflow-wrap:anywhere]`}
        >
          <Dialog.Title className="m-0 mb-3 text-ui font-medium text-fg">{title}</Dialog.Title>
          <SheetOpened.Provider value={opened}>
            <SheetClose.Provider value={onClose}>{children}</SheetClose.Provider>
          </SheetOpened.Provider>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

// The sheet's form: `onSubmit` runs only while `canSubmit`; the footer holds Cancel (the sheet's close) and the default
// button, absent while `submitLabel` is (a sheet with nothing to confirm, as an Org change the checks refused), when
// Enter submits nothing. `submitWait`: the words of a wait on the default button's action, which keeps its label and
// draws a quiet spinner beside it named by them (the word cut, "What the cut builds"; the comment sheet's Send, P432).
export function SheetForm({
  canSubmit,
  onSubmit,
  submitLabel,
  submitWait = null,
  submitClass,
  cancelLabel = 'Cancel',
  children,
  extra,
  after,
  focusSubmit = false,
  pressOnly = false,
}: {
  focusSubmit?: boolean; // a sheet with no field: the default button takes focus, so Enter confirms it
  pressOnly?: boolean; // the default button is never Enter's, nor holds a focus it had before: what it does isn't to happen out of habit
  canSubmit: boolean;
  onSubmit(): void;
  submitLabel?: string;
  submitWait?: string | null;
  submitClass: string;
  cancelLabel?: string;
  children: ReactNode;
  extra?: ReactNode; // buttons before Cancel
  after?: ReactNode; // board 934: a line under the buttons, about what they sent
}) {
  const close = useContext(SheetClose);
  const opened = useContext(SheetOpened);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (canSubmit && submitLabel !== undefined && !pressOnly) onSubmit();
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      {children}
      <div className="flex items-center justify-end gap-2">
        {extra}
        <button type="button" onClick={() => close()} className={SECONDARY}>
          {cancelLabel}
        </button>
        {submitLabel !== undefined && (
          <button key={pressOnly ? 'press' : 'submit'} type={pressOnly ? 'button' : 'submit'} onClick={pressOnly ? onSubmit : undefined} autoFocus={focusSubmit && !pressOnly && opened} data-sheet-default={(focusSubmit && !pressOnly) || undefined} disabled={!canSubmit} aria-busy={submitWait !== null || undefined} className={submitClass}>
            {submitWait === null ? submitLabel : <WaitingWords words={submitLabel} wait={submitWait} />}
          </button>
        )}
      </div>
      {after}
    </form>
  );
}
