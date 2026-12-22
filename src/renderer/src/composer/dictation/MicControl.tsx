// The composer toolbar's microphone (E9 execution document, Design §8, G1): the primary way to dictate (the owner's
// ruling, 2026-10-06). A click toggles this session's capture: idle starts one for this session (whichever pane is
// focused), a second click while asking for permission cancels and while listening stops so the final lands, and a
// click while finishing waits for that final. No press-and-hold: a hold and a click on one control fight each other, and
// a chord bound to `composer.dictate` carries the hold. Beside it, the capture's state while one of this session runs,
// and this session's notice with, for a denial, the button that opens the System Settings pane granting it. The button
// keeps focus where it is (dictation writes at the editor's caret) and sits outside the editor's key sink, so it never
// takes typing. The word cut: a named glyph, "Dictate" its tooltip (C32); listening and finishing are a dot (C33).
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import type { VoicePrivacyPane } from '@shared/ipc/schema/voice';
import { useChordHint } from '../../app/IconButton';
import { Mark } from '../../ui/Mark';
import { CloseIcon } from '../../ui/icons';
import { NamedGlyph } from '../../ui/glyph';
import { ipc } from '../../ipc/client';
import { VOICE } from '../../settings-tab/copy'; // P2-F (L89): Settings › Voice's words for a failed open
import { toast } from '../../stores/notices';
import { mountedDictation } from './controller';
import { DICTATION_STATE, DICTATION_STATE_SPOKEN_ONLY, MIC, micHold } from './copy';
import { dismissDictationNotice, useDictationStore, type DictationNoticeKind } from './store';

const PANE: Partial<Record<DictationNoticeKind, VoicePrivacyPane>> = { microphone_denied: 'microphone', speech_denied: 'speech' };

const MicIcon = () => (
  <Mark>
    <rect x="7" y="1.75" width="6" height="10" rx="3" fill="currentColor" fillOpacity=".18" />
    <path d="M3.75 8.5a6.25 6.25 0 0 0 12.5 0M10 15v3" />
  </Mark>
);

export function MicControl({ appSessionId, client = ipc }: { appSessionId: AppSessionId; client?: MawsBridge }) {
  const phase = useDictationStore((s) => (s.capture?.appSessionId === appSessionId ? s.capture.phase : null));
  const chord = useChordHint('composer.dictate');

  // The phase is read from the store at the click, not from the render, so the toggle acts on the capture as it is now.
  const toggle = () => {
    const capture = useDictationStore.getState().capture;
    const own = capture?.appSessionId === appSessionId ? capture.phase : null;
    if (own === null) mountedDictation()?.press(appSessionId); // ignored by the controller while another session's capture runs
    else if (own !== 'finishing') mountedDictation()?.release('keyup');
  };
  return (
    <>
      <NamedGlyph
        label={MIC}
        shortcut={micHold(chord)}
        pressed={phase !== null}
        className={`inline-flex size-7.5 shrink-0 items-center justify-center rounded-md outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2 aria-pressed:bg-bg-active ${phase ? 'text-accent' : 'text-fg-muted'}`}
        onMouseDown={(event) => event.preventDefault()} // focus stays in the editor, whose caret the words go to
        onClick={toggle}
      >
        <MicIcon />
      </NamedGlyph>
      {phase && (
        <span role="status" aria-label="Dictation" className="flex shrink-0 items-center gap-1 px-1 text-ui-sm text-fg-muted">
          {phase === 'requesting' ? (
            DICTATION_STATE.requesting
          ) : (
            <>
              <span aria-hidden data-dictation-dot={phase} className={`size-1.5 rounded-full ${phase === 'listening' ? 'bg-accent motion-safe:animate-pulse' : 'bg-fg-faint'}`} />
              <span className="sr-only">{DICTATION_STATE_SPOKEN_ONLY[phase]}</span>
            </>
          )}
        </span>
      )}
      <DictationNotice appSessionId={appSessionId} client={client} />
    </>
  );
}

// This session's dictation notice: in the toolbar's row, or in the composer's dock while a card covers the box (and the
// toolbar with it). Every notice says why dictation did not run, so its message is an alert (scale-review C scalpel-5#3:
// a note is not a live region, and the reason, a denial's included, appeared silently).
export function DictationNotice({ appSessionId, client = ipc }: { appSessionId: AppSessionId; client?: MawsBridge }) {
  const notice = useDictationStore((s) => (s.notice?.appSessionId === appSessionId ? s.notice : null));
  if (notice === null) return null;
  const pane = PANE[notice.kind];
  return (
    <p role="note" aria-label="Dictation notice" className="m-0 flex min-w-0 items-center gap-1 px-1 text-ui-sm text-fg-muted">
      <span role="alert" className="min-w-0 truncate" title={notice.message}>
        {notice.message}
      </span>
      {pane && (
        <button
          type="button"
          className="shrink-0 rounded-sm px-1 text-accent outline-accent hover:bg-bg-hover focus-visible:outline-2"
          onClick={() =>
            void client.invoke('voice.openPrivacySettings', { pane }).then((result) => {
              if (!result.ok) toast({ level: 'warning', text: VOICE.openFailed(result.error.message, VOICE.paneByHand[pane]), actions: [], dismissible: true });
            })
          }
        >
          Open System Settings
        </button>
      )}
      <button type="button" aria-label="Dismiss" className="inline-flex size-6 shrink-0 items-center justify-center rounded-sm text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2" onClick={() => dismissDictationNotice(appSessionId)}>
        <CloseIcon className="size-4" />
      </button>
    </p>
  );
}
