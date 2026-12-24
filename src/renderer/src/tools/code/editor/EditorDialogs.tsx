// The editor's sheet (E5 execution document, Interfaces *Dialogs*): the close sheet a dirty file tab's close guard
// asks with (Save, Don't save, Cancel). Its own store rather than C10's `confirm()`, which answers yes or no; a save
// prompt needs three answers. Rendered through C10's `Sheet` and `SheetForm`, mounted once from App.tsx, so a guard for
// a tab that is not shown still has a surface. One sheet at a time: opening another answers a close sheet shown `cancel`.
import { create } from 'zustand';
import { Sheet, SheetForm } from '../../../sessions/Sheet';
import { PRIMARY, SECONDARY } from '../../../sessions/ui';
import { EDITOR_COPY } from '../copy';
import { sessionless, useViewer } from '../viewer/viewer-store';

export type CloseChoice = 'save' | 'discard' | 'cancel';

export type EditorDialog = { kind: 'close'; tabId: string; name: string; answer(choice: CloseChoice): void };

export const useEditorDialog = create<{ open: EditorDialog | null }>()(() => ({ open: null }));

// Shows `next`, answering a close sheet it replaces `cancel`.
function show(next: EditorDialog) {
  const previous = useEditorDialog.getState().open;
  useEditorDialog.setState({ open: next });
  previous?.answer('cancel');
}

// Asks whether to save a dirty tab before it closes; answered once, by the sheet or by a sheet that replaces it.
export function askClose(tabId: string, name: string): Promise<CloseChoice> {
  return new Promise((resolve) => {
    let settled = false;
    const answer = (choice: CloseChoice) => {
      if (settled) return;
      settled = true;
      const open = useEditorDialog.getState().open;
      if (open?.answer === answer) useEditorDialog.setState({ open: null });
      resolve(choice);
    };
    show({ kind: 'close', tabId, name, answer });
  });
}

export function EditorDialogs() {
  const open = useEditorDialog((s) => s.open);
  if (open === null) return null;
  return <CloseSheet open={open} />;
}

// UX wave U6e (the task review's finding 3): while the tab's latest admission locks it, Save cannot write, so the
// question offers only Don't save and Cancel, and Cancel, which keeps the tab and its edits, holds the keyboard.
function CloseSheet({ open }: { open: EditorDialog }) {
  const locked = useViewer((s) => (s.entries.get(open.tabId)?.locked ?? null) !== null);
  const asNew = useViewer((s) => {
    const entry = s.entries.get(open.tabId);
    return entry !== undefined && sessionless(entry);
  });
  return (
    <Sheet title={EDITOR_COPY.closeTitle(open.name)} onClose={() => open.answer('cancel')} data-editor-close={open.tabId}>
      {locked ? (
        <div className="flex flex-col gap-3">
          <p className="m-0 text-fg-muted">{EDITOR_COPY.closeBody}</p>
          <div className="flex items-center justify-end gap-2">
            <button type="button" className={SECONDARY} onClick={() => open.answer('discard')}>
              {EDITOR_COPY.dontSave}
            </button>
            <button type="button" autoFocus className={SECONDARY} onClick={() => open.answer('cancel')}>
              {EDITOR_COPY.cancel}
            </button>
          </div>
        </div>
      ) : (
        <SheetForm
          focusSubmit
          canSubmit
          onSubmit={() => open.answer('save')}
          submitLabel={asNew ? EDITOR_COPY.saveAs : EDITOR_COPY.save}
          submitClass={PRIMARY}
          extra={
            <button type="button" className={SECONDARY} onClick={() => open.answer('discard')}>
              {EDITOR_COPY.dontSave}
            </button>
          }
        >
          <p className="m-0 text-fg-muted">{EDITOR_COPY.closeBody}</p>
        </SheetForm>
      )}
    </Sheet>
  );
}
