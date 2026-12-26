// A picture at full size (the Task Board's B7, §35, K30): a dialog over the surface holding the image at its own size up
// to the window's, its name and its size in the dialog's head. Escape, the close button and a press outside close it,
// and the keyboard returns where it was, the picture that opened it: the picture's press is the dialog's own trigger, which
// Radix hands the keyboard back to. Its close button is a plain button named by its words, with no tooltip: a tooltip that
// opens on focus is a dismissable layer above the dialog, and would take the Escape meant for the dialog. Opening puts the
// keyboard on the dialog itself, which draws no ring.
//
// The Task Board's B7c (MAWS issue 1055): the same dialog opens from a link that names a file (./AttachedFileLink.tsx), whose
// bytes are read at its press, so it holds what the read has come to: the picture, the video playing, or a sentence.
//
// The Task Board's B9 (§52, K64): a caller may hand a `caption`, drawn in the head after the size (a linked copy's
// "Copied ‹time›"), and hold the dialog open itself (`open`); one that hands neither draws what it drew. `FullSizeHeld`
// is what the dialog holds for a file read at its press: the picture, the video playing, or a sentence.
import { Dialog } from 'radix-ui';
import { useState, type ReactElement, type ReactNode } from 'react';
import { isVideo, type AttachedFile } from '@shared/attached-files/kinds';
import type { AttachedFileWords } from './words';

export interface FullSizeProps {
  file: AttachedFile;
  url: string; // the picture's object URL, the surface's
  alt: string; // the picture's name for a reader that cannot see it
  words: AttachedFileWords;
  caption?: string; // drawn in the head after the size (B9's K64)
  children: ReactElement; // the press that opens it, a button
}

const CLOSE = 'inline-flex size-6 shrink-0 items-center justify-center rounded-sm text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2';

export function FullSize({ file, url, alt, words, caption, children }: FullSizeProps) {
  return (
    <FullSizeDialog file={file} words={words} caption={caption} trigger={children}>
      <img src={url} alt={alt} className="block max-h-[calc(100vh-80px)] max-w-[calc(100vw-34px)] object-contain" />
    </FullSizeDialog>
  );
}

export interface FullSizeDialogProps {
  file: AttachedFile;
  words: AttachedFileWords;
  trigger: ReactElement; // the press that opens it, a button
  caption?: string; // drawn in the head after the size (B9's K64)
  open?: boolean; // held open by the caller; the dialog's own otherwise
  onOpenChange?(open: boolean): void;
  children: ReactNode; // what it holds under its head
}

/** The full size's dialog: the file's name and size in its head, and what it is handed beneath. */
export function FullSizeDialog({ file, words, trigger, caption, open, onOpenChange, children }: FullSizeDialogProps) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Trigger asChild>{trigger}</Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay data-attached-full-size-scrim="" className="fixed inset-0 z-50 bg-bg-active" />
        <Dialog.Content
          data-attached-full-size={file.id}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            (event.currentTarget as HTMLElement | null)?.focus({ preventScroll: true });
          }}
          className={`fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100vh-32px)] max-w-[calc(100vw-32px)] -translate-x-1/2 -translate-y-1/2 flex-col rounded-md border border-border-strong bg-bg-overlay text-ui text-fg shadow-float outline-none ${caption === undefined ? '' : 'min-w-[min(320px,calc(100vw-32px))]'}`}
        >
          <div className="flex min-w-0 flex-none items-center gap-2 border-b border-border py-1.5 pr-1.5 pl-3">
            {caption === undefined ? (
              <>
                <Dialog.Title className="m-0 min-w-0 truncate text-ui font-semibold">{file.name}</Dialog.Title>
                <Dialog.Description className="m-0 flex-none text-ui-sm text-fg-muted tabular-nums">{words.size(file.bytes)}</Dialog.Description>
              </>
            ) : (
              // with a caption, the name above the size and the caption, so a small picture's dialog cuts neither to nothing
              <span className="flex min-w-0 flex-1 flex-col">
                <Dialog.Title className="m-0 min-w-0 truncate text-ui font-semibold">{file.name}</Dialog.Title>
                <Dialog.Description className="m-0 min-w-0 truncate text-ui-sm text-fg-muted tabular-nums">{`${words.size(file.bytes)} · ${caption}`}</Dialog.Description>
              </span>
            )}
            <Dialog.Close aria-label={words.close} className={`${CLOSE} ml-auto`}>
              <svg viewBox="0 0 12 12" className="size-3" aria-hidden="true">
                <path d="m3 3 6 6M9 3 3 9" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
              </svg>
            </Dialog.Close>
          </div>
          <div className="min-h-0 overflow-auto">{children}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** What a file read at a press has come to: still out, its object URL, or a sentence saying why it is not shown. */
export type FullSizeHolds = { state: 'loading' } | { state: 'ready'; url: string } | { state: 'sentence'; sentence: string };

const SENTENCE = 'm-0 px-3 py-6 text-center text-ui-sm text-fg-muted';

/** The full size's dialog's body for a file read at its press: a picture at its own size, a video playing, or a sentence. */
export function FullSizeHeld({ file, holds, words, onBroken }: { file: AttachedFile; holds: FullSizeHolds; words: AttachedFileWords; onBroken?(): void }) {
  const [broken, setBroken] = useState(false); // a picture the engine could not decode, or a video it could not play
  const video = isVideo(file.kind);
  const broke = () => {
    setBroken(true);
    onBroken?.();
  };
  if (holds.state === 'sentence' || (broken && !video)) return <p className={SENTENCE}>{holds.state === 'sentence' ? holds.sentence : words.cannotShow}</p>;
  if (broken) return <p className={SENTENCE}>{words.cannotPlay}</p>;
  if (holds.state === 'loading')
    return (
      <p className={SENTENCE} aria-busy="true">
        {words.loading}
      </p>
    );
  return video ? (
    <video src={holds.url} controls autoPlay playsInline aria-label={file.name} onError={broke} className="block max-h-[calc(100vh-80px)] w-[min(960px,calc(100vw-34px))] bg-bg" />
  ) : (
    <img src={holds.url} alt={file.name} onError={broke} className="block max-h-[calc(100vh-80px)] max-w-[calc(100vw-34px)] object-contain" />
  );
}
