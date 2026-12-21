import { NamedGlyph } from '../../../ui/glyph';
import { toast } from '../../../stores/notices';
import { AddToChatIcon } from '../AddToChatIcon';
import { addLineToChat } from '../add-line-to-chat';
import { useViewer } from './viewer-store';

interface SourceRange {
  from: number;
  to: number;
  quote: string;
}

// Keep CodeMirror behind the source view's lazy import. Read only on a press, never copy a large
// selection on every pointer move. A tab can outlive its source view (e.g. rendered Markdown).
type Reader = () => SourceRange | null;
const readers = new Map<string, Reader>();
export function registerSourceRange(tabId: string, read: Reader) {
  readers.set(tabId, read);
  return () => {
    if (readers.get(tabId) === read) readers.delete(tabId);
  };
}

export function AddSourceToChat({ tabId }: { tabId: string }) {
  const session = useViewer((s) => s.entries.get(tabId)?.appSessionId);
  if (!session) return null;
  const add = () => {
    const entry = useViewer.getState().entries.get(tabId);
    const range = readers.get(tabId)?.();
    if (!range || !entry || entry.status !== 'ready' || entry.removed || entry.appSessionId !== session) {
      toast({ level: 'warning', text: 'Reference not added. Select a single range in the open file.', actions: [], dismissible: true });
      return;
    }
    addLineToChat(session, { ...range, path: entry.path, scope: entry.dirty ? 'Unsaved editor' : 'Working file' });
  };
  return (
    <NamedGlyph label="Add to chat" detail="Quote the selection or cursor line in this conversation" data-source-to-chat="" onClick={add}
      className="inline-flex size-6 shrink-0 items-center justify-center rounded-sm text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2">
      <AddToChatIcon className="size-4" />
    </NamedGlyph>
  );
}
