// The Spaces' management (docs/doperpowers/plans/2026-10-12-p3-l-library.md, M4; Decision Log 12): New Space (a name,
// and optionally a project folder its artifacts are mirrored into, chosen with the native dialog here and the
// other machine’s FolderBrowser there), and per Space a menu: show only it, Rename…, Instructions… (UX wave U10b), Link a folder… or
// Change folder…, Unlink folder, Delete Space… (asked first; its artifacts stay, in no Space, A's rule; the host removes
// what it mirrored). Writes go through P3-A's `spaces.*`.
// UX wave U10b (l8-settings-13; docs/doperpowers/plans/2026-11-15-ux-wave-U10b-artifacts.md, M9 and §E.2): a Space of
// the machine carries instructions for agents, written in a sheet with one field and marked "Instructions" on its heading
// line; a chat a card of "Make something new" starts from the Space carries them as a chip (MakeSomethingNew.tsx).
import { DropdownMenu } from 'radix-ui';
import { useState } from 'react';
import type { LibrarySpace } from '@shared/ipc/schema/library';
import { ipc } from '../ipc/client';
import { FolderBrowser } from '../sidebar/FolderField';
import { onMachine, useSpacePlace, type SpacePlace } from './space-place';
import { Sheet, SheetForm } from '../sessions/Sheet';
import { DANGER, FIELD, PRIMARY, QUIET, SECONDARY } from '../sessions/ui';
import { NamedGlyph } from '../ui/glyph';
import { SPACE_INSTRUCTIONS_MAX } from '@shared/artifacts/space-instructions';
import { createSpace, deleteSpace, linkSpaceDirectory, moveArtifactToSpace, renameSpace, setSpaceInstructions } from './actions';
import { DIALOG_COPY as D, SPACE_COPY } from './copy';
import { closeLibraryDialog, openLibraryDialog, toastFailure, useLibraryDialog, type SheetOf } from './dialogs';
import { MoreIcon } from './icons';
import { MENU, MENU_ITEM } from './LibraryHeader';
import { useSpaceInstructions, useSpaceInstructionsRead } from './store';
import { useLibraryView, useShowSpace } from './view';

const SPACE_NAME_MAX = 200;
const INSTRUCTIONS_COUNTED_FROM = 7500; // the limit's line shows from here (§E.2)

// The native folder dialog; null when cancelled (a refusal is toasted).
async function pickFolder(): Promise<string | null> {
  const picked = await ipc.invoke('layout.pickFiles', { kind: 'directory', directory: null, multiple: false });
  if (!picked.ok) {
    toastFailure(picked.error.message);
    return null;
  }
  return picked.value.files[0]?.path ?? null;
}

async function linkFolder(space: LibrarySpace): Promise<void> {
  const dir = await pickFolder();
  if (dir === null) return;
  const result = await linkSpaceDirectory(ipc.localMachine, space.id, dir);
  if (!result.ok) toastFailure(result.error.message);
}

async function unlinkFolder(space: LibrarySpace, place: SpacePlace): Promise<void> {
  const result = await linkSpaceDirectory(place.machine, space.id, null);
  if (!result.ok) toastFailure(result.error.message);
}

// Narrowing a list is independent of the right to change its Spaces.
export function SpaceMenu({ space, narrowed = false }: { space: LibrarySpace; narrowed?: boolean }) {
  const showSpace = useShowSpace();
  const { place } = useSpacePlace(useLibraryView(s => s.machine) ?? ipc.localMachine);
  if (!place && narrowed) return null;
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>
        <NamedGlyph
          label={SPACE_COPY.menu(space.name)}
          className="inline-flex size-6 shrink-0 items-center justify-center rounded-sm text-fg-faint outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2 data-[state=open]:bg-bg-active data-[state=open]:text-fg"
        >
          <MoreIcon className="size-3.5" />
        </NamedGlyph>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="start" sideOffset={4} className={MENU}>
          {!narrowed && (
            <DropdownMenu.Item className={MENU_ITEM} onSelect={() => showSpace(space.id)}>
              {SPACE_COPY.open}
            </DropdownMenu.Item>
          )}
          {place && <SpaceManagement space={space} place={place} />}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

function SpaceManagement({ space, place }: { space: LibrarySpace; place: SpacePlace }) {
  return (
    <>
      {place.name && <DropdownMenu.Label className="px-2 py-1 text-ui-sm text-fg-muted">On {place.name}</DropdownMenu.Label>}
      <DropdownMenu.Item className={MENU_ITEM} onSelect={() => openLibraryDialog({ kind: 'renameSpace', space, place })}>
        {SPACE_COPY.rename}
      </DropdownMenu.Item>
      <DropdownMenu.Item className={MENU_ITEM} onSelect={() => openLibraryDialog({ kind: 'spaceInstructions', space, place })}>
        {SPACE_COPY.instructions}
      </DropdownMenu.Item>
      <DropdownMenu.Item className={MENU_ITEM} onSelect={() => place.name === null ? void linkFolder(space) : openLibraryDialog({ kind: 'linkSpace', space, place })}>
        {space.linkedDir ? SPACE_COPY.changeFolder : SPACE_COPY.link}
      </DropdownMenu.Item>
      {space.linkedDir && (
        <DropdownMenu.Item className={MENU_ITEM} onSelect={() => void unlinkFolder(space, place)}>
          {SPACE_COPY.unlink}
        </DropdownMenu.Item>
      )}
      <DropdownMenu.Separator className="my-1 h-px bg-border" />
      <DropdownMenu.Item className={`${MENU_ITEM} text-danger`} onSelect={() => openLibraryDialog({ kind: 'deleteSpace', space, place })}>
        {SPACE_COPY.delete}
      </DropdownMenu.Item>
    </>
  );
}

// The mark of a Space that has instructions, on its heading line; it opens their sheet.
export function SpaceInstructionsMark({ space }: { space: LibrarySpace }) {
  const { place } = useSpacePlace(useLibraryView(s => s.machine) ?? ipc.localMachine);
  const has = useSpaceInstructions(place?.machine ?? null).has(space.id);
  if (!place || !has) return null;
  return (
    <button
      type="button"
      onClick={() => openLibraryDialog({ kind: 'spaceInstructions', space, place })}
      className="inline-flex h-6 shrink-0 items-center rounded-sm px-1.5 text-ui-sm text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2"
    >
      {SPACE_COPY.mark}
    </button>
  );
}

// ---- the sheets ----------------------------------------------------------------------------------------------------------

export function LinkSpaceSheet({ dialog, online }: SheetOf<'linkSpace'> & { online: boolean }) {
  const { space, place } = dialog;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const close = () => closeLibraryDialog(dialog);
  const link = async (dir: string) => {
    if (!online || busy) return;
    setBusy(true);
    const result = await linkSpaceDirectory(place.machine, space.id, dir);
    if (result.ok) return close();
    setError(result.error.message);
    setBusy(false);
  };
  return (
    <Sheet title={onMachine(`Link a folder to “${space.name}”`, place)} onClose={close}>
      <fieldset disabled={!online || busy} className="m-0 min-w-0 border-0 p-0">
        <FolderBrowser machine={place.machine} name={place.name!} onUse={dir => void link(dir)} />
      </fieldset>
      {error && <p role="alert" className="text-ui-sm text-danger">{error}</p>}
      <div className="mt-3 flex justify-end">
        <button type="button" className={SECONDARY} onClick={close} disabled={busy}>{SPACE_COPY.cancel}</button>
      </div>
    </Sheet>
  );
}

// On another machine the move is part of the create. This Mac still works with an older local host.
export function NewSpaceSheet({ dialog, online }: SheetOf<'newSpace'> & { online: boolean }) {
  const { moveArtifact, place } = dialog;
  const [browse, setBrowse] = useState(false);
  const close = () => closeLibraryDialog(dialog);
  const [name, setName] = useState('');
  const [dir, setDir] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const trimmed = name.trim();
  const submit = async () => {
    setBusy(true);
    const local = place.machine === ipc.localMachine;
    const made = await createSpace(place.machine, {
      name: trimmed,
      ...(dir !== null && { linkedDir: dir }),
      ...(!local && moveArtifact && { moveArtifactId: moveArtifact.id }),
    });
    if (!made.ok) {
      setBusy(false);
      return setError(made.error.message);
    }
    if (local && moveArtifact) {
      const moved = await moveArtifactToSpace(moveArtifact.id, moveArtifact.machine, made.value.id);
      if (!moved.ok) toastFailure(moved.error.message);
    }
    close();
  };
  return (
    <Sheet title={onMachine(D.newSpaceTitle, place)} onClose={close}>
      <SheetForm canSubmit={online && !busy && !browse && trimmed.length > 0} onSubmit={() => void submit()} submitLabel={moveArtifact ? D.createAndMove(moveArtifact.title) : D.create} submitClass={PRIMARY}>
        <input disabled={!online || busy} aria-label={D.nameField} placeholder={D.nameField} autoFocus value={name} maxLength={SPACE_NAME_MAX} onChange={(e) => setName(e.target.value)} className={FIELD} />
        <p className="m-0 flex min-w-0 items-center gap-2 text-ui-sm text-fg-muted">
          <span className="min-w-0 flex-1 truncate" title={dir ?? undefined}>
            {dir === null ? D.folderNone : D.folderLinked(dir)}
          </span>
          <button
            type="button"
            disabled={!online || busy}
            onClick={async () => {
              if (place.name !== null) return setBrowse(!browse);
              const picked = await pickFolder();
              if (picked !== null) setDir(picked);
            }}
            className={QUIET}
          >
            {browse ? 'Close folders' : dir === null ? D.chooseFolder : D.changeFolder}
          </button>
          {dir !== null && (
            <button type="button" disabled={!online || busy} onClick={() => { setDir(null); setBrowse(false); }} className={QUIET}>
              {D.clearFolder}
            </button>
          )}
        </p>
        {browse && place.name !== null && (
          <fieldset disabled={!online} className="m-0 min-w-0 border-0 p-0">
            <FolderBrowser machine={place.machine} name={place.name} onUse={path => { setDir(path); setBrowse(false); }} />
          </fieldset>
        )}
        {error && <p className="m-0 text-ui-sm text-danger">{error}</p>}
      </SheetForm>
    </Sheet>
  );
}

export function RenameSpaceSheet({ dialog, online }: SheetOf<'renameSpace'> & { online: boolean }) {
  const { space } = dialog;
  const close = () => closeLibraryDialog(dialog);
  const [name, setName] = useState(space.name);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const trimmed = name.trim();
  const submit = async () => {
    setBusy(true);
    const result = await renameSpace(dialog.place.machine, space.id, trimmed);
    setBusy(false);
    if (result.ok) close();
    else setError(result.error.message);
  };
  return (
    <Sheet title={onMachine(D.renameSpaceTitle, dialog.place)} onClose={close}>
      <SheetForm canSubmit={online && !busy && trimmed.length > 0 && trimmed !== space.name} onSubmit={() => void submit()} submitLabel={D.rename} submitClass={PRIMARY}>
        <input disabled={!online || busy} aria-label={D.nameField} autoFocus value={name} maxLength={SPACE_NAME_MAX} onChange={(e) => setName(e.target.value)} onFocus={(e) => e.currentTarget.select()} className={FIELD} />
        {error && <p className="m-0 text-ui-sm text-danger">{error}</p>}
      </SheetForm>
    </Sheet>
  );
}

export function DeleteSpaceSheet({ dialog, online }: SheetOf<'deleteSpace'> & { online: boolean }) {
  const { space } = dialog;
  const close = () => closeLibraryDialog(dialog);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    const result = await deleteSpace(dialog.place.machine, space.id);
    setBusy(false);
    if (result.ok) close();
    else setError(result.error.message);
  };
  return (
    <Sheet title={dialog.place.name === null ? D.deleteSpaceTitle(space.name) : `Delete the Space “${space.name}” on ${dialog.place.name}?`} onClose={close}>
      <SheetForm focusSubmit canSubmit={online && !busy} onSubmit={() => void submit()} submitLabel={D.delete} submitClass={DANGER}>
        <p className="m-0 text-fg-muted">
          {dialog.place.name === null ? D.deleteSpaceBody(space.count) : 'Its artifacts stay in the library, in no Space.'}
          {space.linkedDir && ` ${D.deleteSpaceLinked}`}
        </p>
        {error && <p className="m-0 text-ui-sm text-danger">{error}</p>}
      </SheetForm>
    </Sheet>
  );
}

// A Space's instructions: one field, eight lines tall at first, growing with its text to 40 % of the window, then
// scrolling, so Save stays in view; Enter makes a new line. Save is offered whenever the text differs from what is stored,
// the empty text included (saving it removes them). The field takes at most SPACE_INSTRUCTIONS_MAX characters (a paste is
// cut there), and from 7,500 a line under it counts them. A save holds both buttons disabled and the field read-only; a failure is said here and
// keeps the text; closing the sheet meanwhile does not cancel the save, and a failure then is toasted. The branch review
// of U10b-4: text the person never saw is never overwritten, so the field is held (read-only) until the stored text is
// read, and a read that failed says so and offers no Save.
export function SpaceInstructionsSheet({ dialog, online }: SheetOf<'spaceInstructions'> & { online: boolean }) {
  const { space } = dialog;
  const close = () => closeLibraryDialog(dialog);
  const known = useSpaceInstructionsRead(dialog.place.machine);
  const stored = known.status === 'read' ? (known.instructions.get(space.id) ?? '') : '';
  const unknown = known.status !== 'read'; // the field is held: what it would overwrite is not shown
  const [edited, setEdited] = useState<{ base: string; text: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const text = edited?.text ?? stored;
  const changed = !unknown && edited !== null && edited.base !== stored;
  const canSave = online && !busy && !unknown && !changed && text !== stored;
  const title = onMachine(SPACE_COPY.instructionsFor(space.name), dialog.place);
  const save = async () => {
    setBusy(true);
    setError(null);
    const result = await setSpaceInstructions(dialog.place.machine, space.id, text, edited?.base ?? stored);
    setBusy(false);
    if (result.ok) close();
    else if (useLibraryDialog.getState().open === dialog) setError(result.error.message);
    else toastFailure(result.error.message);
  };
  return (
    <Sheet title={title} onClose={close}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (canSave) void save();
        }}
        className="flex flex-col gap-3"
      >
        <p className="m-0 text-ui-sm text-fg-muted">{dialog.place.name === null ? SPACE_COPY.receivers : `Agents on ${dialog.place.name} that make or open artifacts in this Space get these instructions. Anyone who can read the chat can read them.`}</p>
        <textarea
          aria-label={title}
          autoFocus
          readOnly={busy || unknown} // what is saved is what the field shows: nothing typed during the save is lost
          aria-busy={known.status === 'unread' || undefined}
          value={text}
          maxLength={SPACE_INSTRUCTIONS_MAX}
          onChange={(event) => setEdited({ base: edited?.base ?? stored, text: event.target.value.slice(0, SPACE_INSTRUCTIONS_MAX) })}
          className={`${FIELD} max-h-[40vh] min-h-[calc(8lh+0.5rem)] resize-none overflow-y-auto leading-snug field-sizing-content`}
        />
        {text.length >= INSTRUCTIONS_COUNTED_FROM && <p className="m-0 text-ui-sm text-fg-muted">{SPACE_COPY.limit(text.length)}</p>}
        {!online && <p className="m-0 text-ui-sm text-fg-muted">Your draft is here. Save is unavailable until {dialog.place.name} answers.</p>}
        {online && known.status === 'failed' && <p className="m-0 text-ui-sm text-danger">{SPACE_COPY.readFailed(known.error)}</p>}
        {changed ? (
          <p role="alert" className="m-0 text-ui-sm text-danger">The instructions changed on {dialog.place.name ?? 'this Mac'}. Copy your draft, then reopen the instructions to see the latest text.</p>
        ) : error && <p className="m-0 text-ui-sm text-danger">{error}</p>}
        <div className="flex items-center justify-end gap-2">
          <button type="button" disabled={busy} onClick={close} className={SECONDARY}>
            {SPACE_COPY.cancel}
          </button>
          {(!online || known.status !== 'failed') && (
            <button type="submit" disabled={!canSave} className={PRIMARY}>
              {SPACE_COPY.save}
            </button>
          )}
        </div>
      </form>
    </Sheet>
  );
}
