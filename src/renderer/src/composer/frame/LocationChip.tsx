// Once started the session target is fixed. Its scope control still exposes the full path and granted directories.
import { Popover } from 'radix-ui';
import { useState, type ReactNode } from 'react';
import { BranchIcon, CheckIcon, ChevronDownIcon, CopyIcon, FolderIcon } from '../../ui/icons';
import { NamedGlyph } from '../../ui/glyph';
import { Tip } from '../../ui/tip';
import { LOCATION_COPY } from '../copy';
import type { LocationView } from './bindings';
import { CHIP, focusPopoverItself, NOTE, POPOVER } from './chip-style';
import { useOpenWhileShown } from './draft-shown';

export interface LocationChipProps {
  location: LocationView;
  directories: readonly string[];
  dirty: boolean;
  onOpen?(): void; // the popover lists the engine's directories: read them when it opens
  open?(close: () => void): ReactNode; // RW9 F2: Open folder, under the path
}

// macOS homes live under /Users/<name>; the renderer is told no home directory, and needs none for this (W2: moved here
// from the status line, which is gone).
export const formatCwd = (directory: string): string => directory.replace(/^\/Users\/[^/]+(?=\/|$)/, '~');
// The last segment of the home-abbreviated path: `~` for the home directory itself.
export const directoryName = (path: string): string => formatCwd(path).split('/').filter(Boolean).at(-1) ?? path;

const GLYPH = 'inline-flex size-6 shrink-0 items-center justify-center rounded-sm text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2';

export function LocationChip({ location, directories, dirty, onOpen, open: openFolder }: LocationChipProps) {
  const [open, setOpen] = useOpenWhileShown();
  const [copied, setCopied] = useState<string | null>(null);
  const { path, branch, note } = location;
  const where = [`${path}${branch !== null ? ` · ${branch}` : ''}`, note].filter((part) => part).join(' · ');
  const copy = (text: string) => {
    void navigator.clipboard?.writeText(text);
    setCopied(text);
  };
  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        if (next) onOpen?.();
        setOpen(next);
      }}
    >
      {/* board ticket 815: the path, the branch and the note are the chip's tooltip, which keyboard focus opens, and its
          description at all times, as the system tooltip's words were */}
      <Tip content={where} description={where}>
        <Popover.Trigger aria-label={`Location ${path}`} className={CHIP}>
          <FolderIcon className="size-4" />
          <span className="min-w-0 truncate">{directoryName(path)}</span>
          {branch !== null && (
            <span className="ml-1 inline-flex min-w-0 max-w-[50%] items-center gap-1.5">
              <BranchIcon className="size-4" />
              <span className="truncate">{branch}</span>
            </span>
          )}
          {dirty && <span aria-label="uncommitted changes" className="size-1.5 shrink-0 rounded-full bg-warning" />}
          <ChevronDownIcon className="size-3.5 text-fg-muted" />
        </Popover.Trigger>
      </Tip>
      <Popover.Portal>
        <Popover.Content aria-label="Location" side="top" align="start" sideOffset={6} collisionPadding={8} onOpenAutoFocus={focusPopoverItself} className={`${POPOVER} flex w-80 flex-col gap-1`}>
          <p className="px-2 pt-1 font-mono text-ui-sm break-all">{path}</p>
          {note !== null && <p className={NOTE}>{note}</p>}
          {openFolder?.(() => setOpen(false))}
          {directories.length > 0 && (
            <>
              <div className="my-1 h-px bg-border" />
              <p className={NOTE}>Additional directories</p>
              <ul aria-label="Additional directories" className="m-0 flex list-none flex-col p-0">
                {directories.map((d) => (
                  <li key={d} className="flex items-center gap-1 px-2 py-0.5 text-ui-sm">
                    <span className="min-w-0 flex-1 truncate font-mono" title={d}>
                      {formatCwd(d)}
                    </span>
                    <NamedGlyph label={copied === d ? LOCATION_COPY.copied : LOCATION_COPY.copy} className={GLYPH} onClick={() => copy(d)}>
                      {copied === d ? <CheckIcon className="size-4" /> : <CopyIcon className="size-4" />}
                    </NamedGlyph>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
