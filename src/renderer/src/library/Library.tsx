// The Artifacts tab (docs/doperpowers/plans/2026-10-12-p3-l-library.md, M4; parent §2 item 1): every artifact the owner
// and the sessions made, from main's derived index (`library.list`, read again at each `library.changed`). All
// (Pinned first, then by date), Pinned, and By Space (one group per Space, then No Space; a Space can be narrowed to,
// and new artifacts are then made in it); search over titles and text and a type filter whose counts follow both;
// "Make something new" above the list when nothing is being searched; the rows and their actions; the Spaces'
// management. Registered into P3-G's `artifactsLibrary` slot (App.tsx).
// P5 O7 M5a: one machine's library at a time (the header's machine menu): its rows and Spaces read of it; Make something
// new, which makes an artifact on this Mac, is not offered over another machine's.
//
// While the next answer is read (a new search, another view), the last answer stays on screen rather than the list
// emptying; a failed read keeps it too, with the failure and a Try again above it.
import { useEffect, useState, type KeyboardEvent } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { ipc } from '../ipc/client';
import type { LibrarySpace } from '@shared/ipc/schema/library';
import type { MachineRef } from '@shared/machine/ref';
import { ChevronLeftIcon } from '../app/IconButton';
import { useNow } from '../app/use-now';
import { LIBRARY_PAGE as P } from './copy';
import { closeLibraryDialog, useLibraryDialog } from './dialogs';
import { dateGroups, spaceGroups, type RowGroup } from './groups';
import { LibraryHeader } from './LibraryHeader';
import { MakeChoiceContext, useMakeChoiceState } from './MakeSomethingNew';
import { DeleteSheet, InUseSheet, RenameSheet } from './RowMenu';
import { Rows, type Line } from './Rows';
import { useOwnsSpaces, useSpacePlace } from './space-place';
import { DeleteSpaceSheet, LinkSpaceSheet, NewSpaceSheet, RenameSpaceSheet, SpaceInstructionsMark, SpaceInstructionsSheet, SpaceMenu } from './SpaceDialogs';
import { refreshLibrary, useLibraryList, useLibrarySpaces, type LibraryList, type LibraryRead } from './store';
import { currentSpaceOf, filterOf, useLibraryView, useSetLibraryView, type LibraryViewState } from './view';

// The read's answer, or while it has none yet the last answer shown of the same machine's library (P5 O7 M5a fix wave 1:
// another machine's rows are never shown, or acted on, as this one's while its own list is read or refused).
function useKeptList(read: LibraryRead<LibraryList>, machine: MachineRef | null, owns: boolean): LibraryList | undefined {
  const [kept, setKept] = useState({ machine, owns, list: read.value });
  const same = kept.machine === machine && kept.owns === owns;
  if (!same || (read.value !== undefined && read.value !== kept.list)) setKept({ machine, owns, list: read.value });
  return read.value ?? (same ? kept.list : undefined);
}

function linesOf(view: LibraryViewState, read: LibraryRead<LibraryList>, list: LibraryList | undefined, spaces: LibrarySpace[] | undefined, now: number): Line[] {
  const lines: Line[] = [];
  const searching = view.query.trim() !== '';
  const narrowed = view.view === 'bySpace' && view.spaceId !== null;
  if ((view.view === 'all' || view.view === 'general' || narrowed) && !searching && view.machine === null) lines.push({ kind: 'make', key: 'make', spaceId: currentSpaceOf(view) });
  if (read.status === 'error') lines.push({ kind: 'note', key: 'error', text: P.readFailed(read.error ?? ''), retry: () => refreshLibrary(), tone: 'warning' });
  if (list === undefined) {
    if (read.status !== 'error') lines.push({ kind: 'wait', key: 'reading', label: P.reading }); // the word cut (N190)
    return lines;
  }
  const unnarrowedSpaces = view.view === 'bySpace' && !narrowed;
  if (unnarrowedSpaces && spaces?.length === 0) lines.push({ kind: 'note', key: 'no-spaces', text: P.emptySpaces });
  const groups: RowGroup[] = unnarrowedSpaces
    ? spaceGroups(list.rows, spaces ?? [], { includeEmpty: !searching && view.kind === null })
    : dateGroups(list.rows, now, { pinnedFirst: view.view === 'all' });
  if (groups.length === 0) {
    if (unnarrowedSpaces && spaces?.length === 0 && !searching && view.kind === null) return lines;
    const space = narrowed ? spaces?.find((s) => s.id === view.spaceId) : undefined;
    const text = searching
      ? P.noMatch(view.query.trim())
      : view.kind !== null
        ? P.noKind(view.kind)
        : view.view === 'pinned'
          ? P.emptyPinned
          : space
            ? P.emptySpace(space.name)
            : P.emptyAll;
    lines.push({ kind: 'note', key: 'empty', text });
    return lines;
  }
  for (const group of groups) {
    const space = group.space ? (spaces?.find((s) => s.id === group.space!.id) ?? { ...group.space, createdAt: 0, count: group.rows.length }) : undefined;
    lines.push({ kind: 'heading', key: `heading:${group.key}`, title: group.title, space });
    if (group.rows.length === 0) lines.push({ kind: 'groupEmpty', key: `empty:${group.key}` });
    for (const row of group.rows) lines.push({ kind: 'row', key: `row:${group.key}:${row.id}`, row });
  }
  return lines;
}

// By Space narrowed to one Space: the way back to every Space, the Space's name, where it mirrors to, and its menu.
function SpaceBar({ space }: { space: LibrarySpace }) {
  const setLibraryView = useSetLibraryView();
  return (
    <div className="shrink-0 border-b border-border">
      <div className="mx-auto flex max-w-(--measure-wide) min-w-0 items-center gap-2 px-6 py-2">
        <button
          type="button"
          onClick={() => setLibraryView({ spaceId: null })}
          className="inline-flex shrink-0 items-center gap-0.5 rounded-sm py-0.5 pr-1.5 text-ui-sm text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2"
        >
          <ChevronLeftIcon />
          {P.allSpaces}
        </button>
        <span aria-hidden className="text-fg-faint">
          /
        </span>
        <h2 className="m-0 min-w-0 truncate text-ui font-semibold text-fg">{space.name}</h2>
        {space.linkedDir && (
          <span title={space.linkedDir} className="min-w-0 truncate text-ui-sm text-fg-faint">
            {P.linkedTo(space.linkedDir)}
          </span>
        )}
        <SpaceInstructionsMark space={space} />
        <SpaceMenu space={space} narrowed />
      </div>
    </div>
  );
}

function LibraryDialogs() {
  const open = useLibraryDialog((s) => s.open);
  const machine = open && 'place' in open ? open.place.machine : ipc.localMachine;
  const { place } = useSpacePlace(machine);
  // Losing the link is not losing the library. Keep this owner's draft, not a former owner's.
  const closed = !useOwnsSpaces(machine);
  const online = place !== null;
  useEffect(() => {
    if (closed && open) closeLibraryDialog(open);
  }, [closed, open]);
  if (closed) return null;
  switch (open?.kind) {
    case undefined:
      return null;
    case 'rename':
      return <RenameSheet key={open.artifact.id} dialog={open} />;
    case 'delete':
      return <DeleteSheet key={open.artifact.id} dialog={open} />;
    case 'inUse':
      return <InUseSheet key={open.artifact.id} dialog={open} />;
    case 'newSpace':
      return <NewSpaceSheet key={`${machine}:${open.moveArtifact?.id ?? ''}`} dialog={open} online={online} />;
    case 'linkSpace':
      return <LinkSpaceSheet key={`${machine}:${open.space.id}`} dialog={open} online={online} />;
    case 'renameSpace':
      return <RenameSpaceSheet key={`${machine}:${open.space.id}`} dialog={open} online={online} />;
    case 'spaceInstructions':
      return <SpaceInstructionsSheet key={`${machine}:${open.space.id}`} dialog={open} online={online} />;
    case 'deleteSpace':
      return <DeleteSpaceSheet key={`${machine}:${open.space.id}`} dialog={open} online={online} />;
  }
}

const isTextField = (el: EventTarget | null): boolean => el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || (el instanceof HTMLElement && el.isContentEditable);

// `/` focuses the search, as in the plugin library.
function focusSearch(event: KeyboardEvent<HTMLDivElement>): void {
  if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey || isTextField(event.target)) return;
  const field = event.currentTarget.querySelector<HTMLInputElement>('[data-widget-search]');
  if (!field) return;
  event.preventDefault();
  field.focus();
}

export function Library() {
  const selected = useLibraryView(useShallow((s) => s));
  const owns = useOwnsSpaces(selected.machine ?? ipc.localMachine);
  const view = !owns && (selected.view === 'general' || selected.view === 'bySpace') ? { ...selected, view: 'all' as const, spaceId: null } : selected;
  const setLibraryView = useSetLibraryView();
  const machine = view.machine ?? undefined;
  const read = useLibraryList(filterOf(view), machine);
  const list = useKeptList(read, view.machine, owns);
  const spacesRead = useLibrarySpaces(machine);
  const spaces = spacesRead.value;
  const now = useNow();
  const makeChoice = useMakeChoiceState(); // UX wave U10b (M8 decision 3): the design-system choice lives as long as the page

  const narrowedTo = view.view === 'bySpace' && view.spaceId !== null ? spaces?.find((s) => s.id === view.spaceId) : undefined;
  // a narrowed Space that is gone (deleted here or by an agent) gives way to every Space
  const narrowedGone = view.view === 'bySpace' && view.spaceId !== null && spacesRead.status === 'ready' && narrowedTo === undefined;
  useEffect(() => {
    if (narrowedGone) setLibraryView({ spaceId: null });
  }, [narrowedGone, setLibraryView]);

  return (
    <div data-library className="flex h-full min-h-0 flex-col bg-bg" onKeyDown={focusSearch}>
      <LibraryHeader counts={list?.counts} view={view.view} owns={owns} />
      {narrowedTo && <SpaceBar space={narrowedTo} />}
      <MakeChoiceContext.Provider value={makeChoice}>
        <Rows machine={machine ?? ipc.localMachine} lines={linesOf(view, read, list, spaces, now)} />
      </MakeChoiceContext.Provider>
      <LibraryDialogs />
    </div>
  );
}
