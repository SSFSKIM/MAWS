import type { MouseEvent } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { NamedGlyph } from '../../../ui/glyph';
import { toast } from '../../../stores/notices';
import { AddToChatIcon } from '../AddToChatIcon';
import { addLineToChat } from '../add-line-to-chat';
import { matchesWorkingFile, strayed, useViewer } from './viewer-store';

interface SourceRange {
  from: number;
  to: number;
  quote: string;
}

// Keep CodeMirror behind the source view's lazy import. Read only on a press, never copy a large
// selection on every pointer move. A tab can outlive its source view (e.g. rendered Markdown).
type Reader = () => SourceRange | null;
const readers = new WeakMap<Element, Reader>();
export function registerSourceRange(view: HTMLElement, read: Reader) {
  const root = view.closest('[data-file-viewer]');
  if (!root) return () => {};
  readers.set(root, read);
  return () => {
    if (readers.get(root) === read) readers.delete(root);
  };
}

export function AddSourceToChat({ tabId, session }: { tabId: string; session: AppSessionId }) {
  const add = (event: MouseEvent<HTMLButtonElement>) => {
    const root = event.currentTarget.closest<HTMLElement>('[data-file-viewer]');
    const entry = useViewer.getState().entries.get(tabId);
    const range = root && readers.get(root)?.();
    if (!range || !entry || entry.path !== root?.dataset.path || entry.status !== 'ready' || entry.removed || entry.appSessionId !== session) {
      toast({ level: 'warning', text: 'Reference not added. Select a single range in the open file.', actions: [], dismissible: true });
      return;
    }
    const stray = strayed(entry); // RW9 F1: the chat is set to another machine, where the path is another file
    if (stray !== null) return void toast({ level: 'warning', text: stray, actions: [], dismissible: true });
    const scope = matchesWorkingFile(entry) ? 'Working file' : entry.dirty ? 'Unsaved editor' : 'Editor snapshot';
    addLineToChat(session, { ...range, path: entry.path, scope });
  };
  return (
    <NamedGlyph label="Add to chat" detail="Quote the selection or cursor line in this conversation" data-source-to-chat="" onClick={add}
      className="inline-flex size-6 shrink-0 items-center justify-center rounded-sm text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2">
      <AddToChatIcon className="size-4" />
    </NamedGlyph>
  );
}
