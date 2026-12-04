// The person's attaching (the Task Board's B7, docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §37, "The
// look" K38): around a surface's text field, its children, a button "Attach" that picks files and a paste into the field
// that attaches the pictures pasted, and a row of the files chosen, each a tile with its name, what became of it and a
// Remove. What a file is and what became of its staging are the surface's (`files`, each tile's `note` already in its
// words); this component says only what the person chose, and in what order. Neutral: it imports R/ui's tokens and
// @shared/attached-files alone, nothing of the board or the question sheet.
//
// `offer` false draws no Attach and takes no paste (a surface whose connection takes no files, a list already full); the
// tiles chosen before still stand, each with its Remove. `disabled`: nothing is added, and nothing taken out unless
// `removable` says so (an act out takes nothing out; one waiting for its files is let go by a Remove).
import { useRef, type ClipboardEvent, type ReactNode } from 'react';
import { ATTACHED_KINDS } from '@shared/attached-files/kinds';
import { middleCut } from './words';

export interface AttachingFile {
  ref: string; // the surface's own reference for the file chosen
  name: string;
  state: 'attaching' | 'attached' | 'refused';
  note?: string; // what the tile says of it: its size once attached, why it was refused
}

export interface AttachingWords {
  attach: string; // the button
  attaching: string; // a file being staged, on its tile
  remove: string; // each tile's Remove
  removeName(name: string): string; // its accessible name
}

export interface AttachingProps {
  files: readonly AttachingFile[];
  onAdd(file: Blob, name: string | null): void; // a picked file with its own name, a pasted one with none
  onRemove(ref: string): void;
  words: AttachingWords;
  offer: boolean;
  disabled?: boolean;
  removable?: boolean; // a tile's Remove can be pressed; by default, while not disabled
  children: ReactNode; // the field a paste is taken from
}

const BUTTON = 'rounded-sm border border-border-strong px-2.5 py-1 text-fg outline-accent hover:bg-bg-hover focus-visible:outline-2 disabled:text-fg-faint disabled:hover:bg-transparent';

// The files a paste carries, from its list of files or, where an engine gives none there, its items
function pastedFiles(data: DataTransfer): File[] {
  if (data.files.length > 0) return [...data.files];
  return [...data.items].flatMap((item) => {
    const file = item.kind === 'file' ? item.getAsFile() : null;
    return file === null ? [] : [file];
  });
}

export function Attaching({ files, onAdd, onRemove, words, offer, disabled = false, removable = !disabled, children }: AttachingProps) {
  const picker = useRef<HTMLInputElement | null>(null);
  const paste = (event: ClipboardEvent<HTMLDivElement>) => {
    if (!offer || disabled) return;
    const pasted = pastedFiles(event.clipboardData);
    if (pasted.length === 0) return; // text is the field's own
    event.preventDefault();
    for (const file of pasted) onAdd(file, null);
  };
  return (
    <div data-attaching="" className="flex min-w-0 flex-col gap-2" onPaste={paste}>
      {children}
      {offer && (
        <div className="flex items-center">
          <button type="button" disabled={disabled} onClick={() => picker.current?.click()} className={BUTTON}>
            {words.attach}
          </button>
          <input
            ref={picker}
            type="file"
            multiple
            hidden
            accept={ATTACHED_KINDS.join(',')}
            onChange={(event) => {
              const picked = [...(event.target.files ?? [])];
              event.target.value = ''; // the same file picked again is a change again
              for (const file of picked) onAdd(file, file.name);
            }}
          />
        </div>
      )}
      {files.length > 0 && (
        <ul className="m-0 flex min-w-0 list-none flex-wrap gap-2 p-0" data-attaching-files="">
          {files.map((file) => (
            <li key={file.ref} data-attaching-file={file.name} data-attaching-state={file.state} className="flex max-w-full min-w-0 items-center gap-2 rounded-sm border border-border bg-bg px-2 py-1 text-ui-sm">
              <span className="flex min-w-0 flex-col">
                <span title={file.name} className="truncate font-medium text-fg">
                  {middleCut(file.name)}
                </span>
                <span data-attaching-note="" className={file.state === 'refused' ? 'text-warning' : 'text-fg-muted'}>
                  {file.state === 'attaching' ? words.attaching : (file.note ?? '')}
                </span>
              </span>
              <button type="button" disabled={!removable} aria-label={words.removeName(file.name)} onClick={() => onRemove(file.ref)} className="flex-none rounded-sm text-fg-muted outline-accent hover:text-fg focus-visible:outline-2 disabled:text-fg-faint">
                {words.remove}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
