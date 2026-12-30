// The composer's editor (C7 execution document, M3): the Tiptap instance with its keys, draft, history, paste and drop,
// the `@` menu and `/` palette, the `!` and `#` decoration and the prefill intake (the behaviour is `controller.ts`'s).
// The root is the one element that carries `data-key-sink="composer"` (with the popups it portals), so C5's dispatcher
// delivers the composer's chords here and never a pane's Enter or Esc. UX wave U4a (l3-input-08, l3-input-03): Enter
// sends whatever the line count, Shift+Enter and ⌥Enter break the line (the action table's fixed rows), ⌘Enter
// (`composer.queue`) sends with `when: 'after'`, which keeps the message for after a running turn; a composing IME key
// never sends; ArrowUp on an empty editor (or while recalling) walks history. UX wave U4a M6 (l3-input-12): while
// recalling or searching, one muted line under the text says where (`setHistory`), and Ctrl+R (`composer.historySearch`)
// searches the history ↑ walks. Mount one Editor per session (key it by the session): its draft and history are that
// session's. What a submission does is the caller's (`onSubmit`); the default dispatches by mode (`submit.ts`). The
// frame around it, the attachment strip and the submit control are the Composer's (M4), which drives the editor through
// its handle.
import type { EditorView } from '@tiptap/pm/view';
import { EditorContent, useEditor } from '@tiptap/react';
import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import type { Draft } from '@shared/ipc/schema/session';
import { ipc } from '../../ipc/client';
import { useIsSavedShown } from '../../lane-b/saved-copy'; // RW5
import { useKeyChord } from '../../keymap/useKeyChord';
import { useSessionCatalog } from '../../stores/catalog';
import { sessionControls } from '../../session/controls/controls-for'; // P5 O9 M5
import { useLaneA } from '../../stores/lane-a'; // P5 O9 M5
import { useSessions } from '../../stores/sessions'; // P5 O9 M5
import { useComposerStore, type Prefill } from '../../stores/composer';
import { useTranscriptStore } from '../../transcript';
import { useRegisteredWidgets } from '../mentions/widgets';
import { ModeChrome } from '../modes/ModeChrome';
import { EditorController, ipcDrafts, type ControllerInputs, type DraftPort, type EditorHandle, type LeavingWords, type Submitted } from './controller';
import { emptyDoc, type ComposerDoc } from './doc';
import { composerExtensions } from './extensions';
import type { Serialized } from './serialize';
import { readable, useWhileShown } from '../../app/shown'; // perf-under-load M7
const sessionsStore = readable(useSessions); // perf-under-load M7: read while shown (`useWhileShown`)
const transcriptStore = readable(useTranscriptStore); // perf-under-load M7: read while shown (`useWhileShown`)

export type { DraftPort, EditorHandle };

export interface EditorProps {
  appSessionId: AppSessionId;
  cwd: string;
  bashCwd?: string;
  additionalDirectories?: readonly string[];
  sessionId: string | null; // the engine session id, for the pasted tags' id
  disabled?: string | null; // read-only, for this reason
  drafts?: DraftPort;
  // What a submission does, and whether it was accepted (the editor then clears and drops the draft). Given, the
  // editor dispatches nothing itself, so the Composer decides through its submit state (W10: while a turn runs a Send
  // is a `next` steer); absent, the default (`submitSerialized`) sends.
  onSubmit?(s: Serialized, when?: 'after'): Promise<Submitted>; // UX wave U4a: `when` names ⌘Enter's keep-for-after
  onPrefill?(prefill: Prefill): void; // a prefill the editor took (the Composer keeps its `editing`)
  onDocChange?(doc: ComposerDoc): void;
  onEdit?(doc: ComposerDoc): void; // ticket 851, M3: a change the person made, never a load, a restore or a clear
  onEscape?(): boolean;
  onRestore?(doc: ComposerDoc): void; // a stored draft was restored
  onTakeBack?(): boolean; // UX wave U4a M3: ↑ in an empty box, not recalling; true when the composer took it
  onStage?(draft: Draft): void; // UX wave U4a M3: a restored draft that is a take-back's stage
  suggestion?: string | null; // R2: a plugin's suggested prompt, shown as the empty box's placeholder; Tab takes it
  onSuggestionTaken?(): void;
  placeholder?: string | null; // UX wave U4a: the composer's words for the empty box while a turn runs; a suggestion wins
  searchesFiles?: boolean; // P5 O7 M4 (fix wave 1): false, the @-menu offers no files of this Mac
  uploadsTo?: string | null; // a remote destination never takes a local file by path
  terminalMedia?: ControllerInputs['terminalMedia'];
  marksPress?: boolean; // RW8: words on their way are drawn muted until they are taken or come back (Frame.tsx dims Send with them), and the box takes typing meanwhile
  tellsMods?: boolean; // mod client repair, U4: the session's message box, whose edits its mods hear
  handle?: Ref<EditorHandle>;
  client?: MawsBridge;
}

const NO_DIRECTORIES: readonly string[] = [];
// The empty box's words, drawn over its first line. UX wave U4a (its decision 31): on one line, cut with an ellipsis
// where the box is too narrow for them; a float one line tall whose margin box is no height, so the caret's line sits
// beside it as before.
const PLACEHOLDER = [
  '[&_.is-editor-empty:first-child]:before:pointer-events-none',
  '[&_.is-editor-empty:first-child]:before:float-left',
  '[&_.is-editor-empty:first-child]:before:h-5',
  '[&_.is-editor-empty:first-child]:before:-mb-5',
  '[&_.is-editor-empty:first-child]:before:w-full',
  '[&_.is-editor-empty:first-child]:before:truncate',
  '[&_.is-editor-empty:first-child]:before:text-fg-muted',
  '[&_.is-editor-empty:first-child]:before:content-[attr(data-placeholder)]',
].join(' ');

const PROSE = 'max-h-[25vh] overflow-y-auto text-prose leading-5';

/** RW8: the words on their way, where they were and muted, over the box that is empty already; assistive technology reads the box. */
function Leaving({ words, mode }: { words: LeavingWords; mode: Serialized['mode'] }) {
  const ref = useRef<HTMLDivElement>(null);
  const { likeness, scrollTop } = words;
  useLayoutEffect(() => {
    ref.current!.replaceChildren(likeness);
    ref.current!.scrollTop = scrollTop;
  }, [likeness, scrollTop]);
  return <div ref={ref} aria-hidden inert data-leaving-words className={`${PROSE} pointer-events-none text-fg-muted **:text-fg-muted ${mode === 'bash' ? 'font-mono' : ''}`} />;
}

export function Editor(props: EditorProps) {
  const { appSessionId, cwd, sessionId, disabled = null, client = ipc } = props;
  const rootRef = useRef<HTMLDivElement>(null);
  const engineCatalog = useSessionCatalog(appSessionId, client);
  const registered = useRegisteredWidgets();
  // P5 O9 M5: what the palette lists and opens is the session's port's (lane A: its bridge's catalog, and only the widgets
  // a lane A read or op backs), worked out again when the session's custody, lane A state or catalog moves
  const holder = useWhileShown(sessionsStore, (s) => s.records.get(appSessionId)?.holder);
  const laneA = useLaneA((s) => s.states.get(appSessionId));
  const laneACatalog = useLaneA((s) => s.catalogs.get(appSessionId));
  const { catalog, widgets } = useMemo(
    () => sessionControls(appSessionId, client)?.slash(engineCatalog, registered) ?? { catalog: engineCatalog, widgets: registered },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- holder, laneA and laneACatalog are what the port reads
    [appSessionId, client, engineCatalog, registered, holder, laneA, laneACatalog],
  );
  const saved = useIsSavedShown(appSessionId); // RW5: a copy of it is a conversation too
  const hasTranscript = useWhileShown(transcriptStore, (s) => (s.entries[appSessionId]?.rows.length ?? 0) > 0) || saved;
  const [mode, setMode] = useState<Serialized['mode']>('send');
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState<LeavingWords | null>(null); // RW8
  const [historyLine, setHistory] = useState<string | null>(null); // UX wave U4a M6
  const [dragging, setDragging] = useState(0);

  const inputs: ControllerInputs = {
    appSessionId,
    cwd,
    additionalDirectories: props.additionalDirectories ?? NO_DIRECTORIES,
    sessionId,
    disabled,
    catalog,
    widgets,
    hasTranscript,
    onSubmit: props.onSubmit,
    onPrefill: props.onPrefill,
    onDocChange: props.onDocChange,
    onEdit: props.onEdit, // ticket 851, M3
    onEscape: props.onEscape,
    onRestore: props.onRestore,
    onTakeBack: props.onTakeBack, // UX wave U4a M3
    onStage: props.onStage, // UX wave U4a M3
    suggestion: props.suggestion ?? null, // R2
    onSuggestionTaken: props.onSuggestionTaken,
    placeholder: props.placeholder ?? null, // UX wave U4a
    uploadsTo: props.uploadsTo ?? null, // P5 O7 M4
    terminalMedia: props.terminalMedia,
    searchesFiles: props.searchesFiles ?? true, // P5 O7 M4 (fix wave 1)
    marksPress: props.marksPress ?? false, // RW8
    tellsMods: props.tellsMods ?? false,
  };
  const [controller] = useState(() => new EditorController(client, props.drafts ?? ipcDrafts(client, appSessionId), { setMode, setBusy, setHistory, setLeaving }, inputs));
  useLayoutEffect(() => controller.update(inputs));

  // Options that never change, so Tiptap's per-render comparison leaves the instance alone (a fresh extension list or
  // props object on every render would have it reapply its options, and its view props, on every keystroke).
  const [options] = useState(() => ({
    extensions: composerExtensions(() => controller.env()),
    content: emptyDoc(),
    immediatelyRender: true,
    editorProps: {
      attributes: { 'aria-label': 'Message', 'aria-multiline': 'true', role: 'textbox', class: 'min-h-[var(--writing-height,20px)] px-1 outline-none' },
      handleKeyDown: (view: EditorView, event: KeyboardEvent) => controller.keyDown(view, event),
    },
  }));
  const editor = useEditor({ ...options, onUpdate: ({ editor: e, transaction }) => controller.updated(e, transaction.docChanged), onBlur: () => controller.blurred() });
  useLayoutEffect(() => controller.attach(editor), [controller, editor]);
  useEffect(() => controller.mount(), [controller, editor]);
  useEffect(() => controller.setDisabled(disabled), [controller, editor, disabled]);

  const prefill = useComposerStore((s) => s.prefills.get(appSessionId) ?? null);
  useEffect(() => {
    if (prefill) controller.takePrefill();
  }, [controller, editor, prefill]);

  useKeyChord('composer.queue', () => void controller.submit('after'), { within: rootRef }); // UX wave U4a: ⌘Enter
  useKeyChord('composer.historySearch', () => controller.searchHistory(), { within: rootRef }); // UX wave U4a M6: Ctrl+R
  useImperativeHandle(props.handle, () => controller.handle(), [controller]);

  // W3 (C6): a widget the palette opens is the app's floating dialog (`WidgetDialog.tsx`), never in the box
  return (
    <>
      <div
        ref={rootRef}
        data-key-sink="composer"
        data-mode={mode}
        aria-busy={busy || undefined}
        data-leaving={leaving !== null || undefined}
        className={`relative min-w-0 rounded-sm ${dragging > 0 ? 'ring-2 ring-accent' : ''}`}
        onDragEnter={(event) => {
          if (event.dataTransfer.types.includes('Files')) setDragging((n) => n + 1);
        }}
        onDragLeave={() => setDragging((n) => Math.max(0, n - 1))}
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes('Files')) event.preventDefault();
        }}
        onDrop={(event) => {
          setDragging(0);
          if (event.dataTransfer.files.length === 0) return;
          event.preventDefault();
          void controller.addFiles([...event.dataTransfer.files]);
        }}
      >
        <ModeChrome appSessionId={appSessionId} mode={mode} cwd={props.bashCwd ?? cwd} />
        {/* W2 (C1, Codex's): the prose's size on a 20px line, growing to a quarter of the window before it scrolls */}
        {leaving !== null && <Leaving words={leaving} mode={mode} />}
        <EditorContent editor={editor} className={`${PROSE} ${leaving !== null && !leaving.typing ? 'absolute inset-x-0 bottom-0 opacity-0' : ''} text-fg ${mode === 'bash' ? 'font-mono' : ''} ${PLACEHOLDER}`} />
        {historyLine !== null && (
          <p role="status" aria-label="Prompt history" className="m-0 truncate px-1 text-ui-sm text-fg-muted">
            {historyLine}
          </p>
        )}
      </div>
    </>
  );
}
