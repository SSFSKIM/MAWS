// A markdown file rendered (C8c execution document, Interfaces *Viewer kinds and caps*): C6's `Markdown` (static, its
// sanitising pipeline), the scroll kept across hidden tabs and handed to the Source view as a ratio on the toggle.
// P5 O7 M5a: an artifact link opens on the machine the file is on (the artifact's it is read by, else its session's).
// UX wave U6b-4b (docs/doperpowers/plans/2026-11-18-ux-wave-U6b-4b-links.md, R2, decision 4): a relative link opens
// against the folder of the path the tab holds, the path the person sees; in an artifact's view (`artifactView`), whose
// path may be the store's, it is resolved against nothing, as before.
// UX wave U6b-4c (docs/doperpowers/plans/2026-11-18-ux-wave-U6b-4c-markdown-links.md, Interfaces §F): and a file's tab names
// itself as the link's source (`from`, where U6b-4b gives `base`), so the daemon is asked to find the link in it; an
// artifact's view, and a tab with no session, follow nothing.
import { useLayoutEffect, useRef } from 'react';
import { Markdown, type TranscriptActions } from '../../../transcript';
import { isAddress, machineOf } from '@shared/machine/address';
import { ipc } from '../../../ipc/client';
import { placeOf } from '../../../ipc/place';
import { toast } from '../../../stores/notices';
import { TranscriptActionsProvider, useActions } from '../../../transcript/view/context';
import { openFile } from '../open-file';
import { machineOfFileKey } from '../files/tabs';
import { dirname } from '../files/tree';
import { existingViewState, strayed, viewState, type ViewerEntry } from './viewer-store';

export function MarkdownView({ entry, artifactView = false }: { entry: ViewerEntry; artifactView?: boolean }) {
  const scroller = useRef<HTMLDivElement>(null);
  const { tabId } = entry;
  const openTab = useActions().openArtifactTab;
  // RW9 F1: a file's link opens where the file is: nowhere while its chat is set to another machine. In a folder no chat has
  // started in, it opens there, and no daemon is asked to find it in the file (U6b-4c), which is a session's to ask
  const open: TranscriptActions['openFile'] = (path, line, _session, options) => {
    const stray = artifactView ? null : strayed(entry);
    if (stray !== null) return void toast({ level: 'warning', text: stray, actions: [], dismissible: true });
    const from = !artifactView && entry.appSessionId !== null && placeOf(entry.appSessionId).at === 'session' ? { from: { file: entry.path } } : {};
    void openFile(entry.appSessionId, path, line, { main: options?.main === true, base: artifactView ? null : dirname(entry.path), ...from });
  };
  const source = entry.artifact ? entry.artifact.machine : (machineOfFileKey(tabId) ?? (entry.appSessionId !== null && isAddress(entry.appSessionId) ? machineOf(entry.appSessionId) : ipc.localMachine));
  useLayoutEffect(() => {
    const el = scroller.current!;
    const saved = viewState(tabId);
    if (saved.ratioPending && saved.ratio !== null) el.scrollTop = saved.ratio * Math.max(0, el.scrollHeight - el.clientHeight);
    else el.scrollTop = saved.renderedScroll;
    saved.ratioPending = false;
    return () => {
      const saved = existingViewState(tabId);
      if (saved) Object.assign(saved, { renderedScroll: el.scrollTop, ratio: el.scrollTop / Math.max(1, el.scrollHeight - el.clientHeight) });
    };
  }, [tabId]);
  return (
    <div ref={scroller} data-markdown-view className="h-full min-h-0 overflow-auto px-6 py-4">
      <div className="mx-auto max-w-[var(--measure)]">
        <TranscriptActionsProvider actions={{ openFile: open, ...(openTab && { openArtifactTab: (artifactId, location) => openTab(artifactId, location, source) }) }}>
          <Markdown markdown={entry.text} live={false} />
        </TranscriptActionsProvider>
      </div>
    </div>
  );
}
