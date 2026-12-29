// Keep the editor mounted while a docked card replaces the draft. The floating bar keeps its compact single-line
// box and a separate attachment strip: FloatingPill measures the visible content above that box to raise its surface.
import type { ReactNode, RefObject } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import type { Attachment } from '../editor/doc';
import type { EditorHandle } from '../editor/controller';
import { AttachmentStrip } from './AttachmentStrip';
import { DraftShownContext } from './draft-shown';
import { LocationChip } from './LocationChip';
import { MachineIcon } from './ScopeIcons';
import { ProjectRow } from './ProjectRow';
import { OpenSessionFolder } from '../../sessions/OpenSessionFolder'; // RW9 F2
import type { FrameBindings } from './bindings';
import { Toolbar } from './Toolbar';

export interface FrameProps {
  appSessionId: AppSessionId; // W3: the toolbar's model chip opens the session's selector
  bindings: FrameBindings;
  cwd: string;
  unstarted?: boolean;
  machine?: string;
  dirty: boolean;
  attachments: readonly Attachment[];
  editorHandle: RefObject<EditorHandle | null>;
  editor: ReactNode; // M3's Editor (the only element under the composer key sink)
  submit: ReactNode; // the submit control, beside the editor and outside its sink
  docked?: ReactNode; // a docked card, in the draft's place; null or absent: the draft shows
  onOpen?(what: 'models' | 'rules'): void; // a chip showing an engine read opened: the composer reads it then, not per mount
  ring?: ReactNode; // W2: the session's context ring, in the toolbar
  running?: ReactNode; // a started session's running work, at the right end of the location row
  bar?: boolean; // UX wave U10b (§F.3): the float's bar, the box alone
}

export function Frame({ appSessionId, bindings, cwd, unstarted = false, machine, dirty, attachments, editorHandle, editor, submit, docked = null, onOpen, ring = null, running = null, bar = false }: FrameProps) {
  const isDocked = docked !== null && docked !== undefined;
  const strip = <AttachmentStrip attachments={attachments} onRemove={(id) => editorHandle.current?.removeAttachment(id)} />;
  return (
    <div data-composer-frame data-docked={isDocked || undefined} className="flex w-full min-w-0 flex-col gap-1">
      {docked}
      <DraftShownContext.Provider value={!isDocked}>
        <div data-composer-draft hidden={isDocked} className="flex min-w-0 flex-col gap-1">
          {bar && strip}
          <div
            data-composer-box
            className={`has-[[data-leaving]]:[&_[data-submit-state=send]]:opacity-50 ${bar
              ? 'flex min-h-11 min-w-0 items-end gap-2 rounded-2xl border border-border-strong bg-bg-raised pr-2 pl-3 shadow-float'
              : 'flex min-w-0 flex-col gap-2 rounded-2xl border border-transparent bg-bg-raised p-2 shadow-composer focus-within:border-border-strong'}`}
          >
            {!bar && attachments.length > 0 && <div className="min-w-0 px-1 pt-1">{strip}</div>}
            {/* Give the actual contenteditable the entire start field so the empty area accepts a click or a drop. */}
            <div className={bar ? 'min-w-0 flex-1 py-3' : unstarted ? 'min-w-0 px-1 pt-2 [--writing-height:min(20vh,80px)]' : 'min-w-0 px-1 pt-1'}>
              {editor}
            </div>
            <div className={bar ? 'mb-1.75 flex shrink-0' : 'flex min-w-0 items-end gap-1'}>
              <DraftShownContext.Provider value={!bar && !isDocked}>
                <div hidden={bar} className="min-w-0 flex-1">
                  <Toolbar appSessionId={appSessionId} bindings={bindings} cwd={cwd} editor={editorHandle} onOpen={onOpen} ring={ring} />
                </div>
              </DraftShownContext.Provider>
              {submit}
            </div>
          </div>
          {/* Keep the destination on the same edge when a send turns the project picker into a read-only location. */}
          {bindings.project ? (
            <ProjectRow binding={bindings.project} directories={bindings.directories.value} appSessionId={appSessionId} />
          ) : !bar && (
            <div role="group" aria-label="Session location" className="flex min-w-0 items-center gap-2 px-0.5 text-ui-sm text-fg-muted">
              <LocationChip location={bindings.location} directories={bindings.directories.value} dirty={dirty} onOpen={() => onOpen?.('rules')} open={(close) => <OpenSessionFolder appSessionId={appSessionId} onOpened={close} />} />
              {machine && (
                <span className="inline-flex min-w-0 max-w-[45%] shrink-0 items-center gap-1.5" title={machine}>
                  <MachineIcon />
                  <span className="truncate">{machine}</span>
                </span>
              )}
              {running}
            </div>
          )}
        </div>
      </DraftShownContext.Provider>
    </div>
  );
}
