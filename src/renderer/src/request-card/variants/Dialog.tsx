// The dialog body (C7 execution document, Request card; X6, SPEC 45 §45.22.13): the two kinds C3's `initialize`
// declares, each read through its pinned payload schema and answered with its string result, and every other dialog
// (an undeclared kind, or a declared kind whose payload does not validate) shown pending with nothing to answer: MAWS
// never completes or cancels it, and the engine's dialog timeout retires it.
//
// The refusal's Edit prompt captures the prompt the refusal interrupted from the transcript store before it answers,
// and only once the answer is delivered edits that bubble in place (W3, B6; the terminal's own recovery: rewind to the
// last human prompt and restore it), whose Send rewinds to it and resends. UX wave U5a (Decision Log 49): Edit prompt is
// offered only for a prompt whose text can be edited in place, which a message of several comments cannot (Retry and
// Cancel stand for it); the click reads the prompt again and never answers `edit_prompt` for one that cannot. Before the
// click, only the rows a holder follows now can hide it (Decision Log 52).
import { useLayoutEffect, useState } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { openWebLink } from '../../tools/browser/local-link';
import { startInlineEdit } from '../../composer/resubmit-seam';
import { useComposerStore } from '../../stores/composer';
import { newestUserUuid, type UserRow } from '../../composer/edit-prefill';
import type { MessageUuid } from '@shared/graph/ids';
import { toast } from '../../stores/notices';
import { ipcSource, useTranscriptStore } from '../../transcript';
import { factRowsOf } from '../../stores/transcript'; // RW5
import { bringRows } from '../../transcript/view/whole'; // RW5
import { toAnswer } from '../answers';
import { CardButton, Controls, Muted, pretty } from '../controls';
import { CARD_WORDS } from '../copy';
import { initiatingPrompt, opensWithoutPrompt } from '../initiating-prompt';
import { declaredDialog, type AutoModeServerFallbackPayload, type RefusalFallbackPayload } from './dialog-kinds';
import type { VariantProps } from './types';

// The session's transcript as the store holds it, attached for the read: `ipcSource` is memoised per key, so a mounted
// view's attachment is shared (counted, already hydrated), and with no holder the key hydrates again from the source.
// A kept `live` entry alone is not current: the store keeps it after its last holder detaches, and stops following.
// Board ticket 714: `'none'` where the newest human turn holds no prompt of the person's own (an answer opened it alone).
async function captureInitiatingPrompt(appSessionId: AppSessionId): Promise<(UserRow & { messageUuid: MessageUuid; seenCursor: MessageUuid }) | 'none' | 'unread' | null> {
  const read = () => {
    const rows = factRowsOf(useTranscriptStore.getState().entries[appSessionId]) ?? []; // RW5: the prompt of a long turn stands above the first row drawn
    const activity = useTranscriptStore.getState().activity(appSessionId);
    if (opensWithoutPrompt(rows, activity)) return 'none' as const;
    const prompt = initiatingPrompt(rows, activity);
    return prompt && { ...prompt, seenCursor: newestUserUuid(rows) ?? prompt.messageUuid };
  };
  await useTranscriptStore.getState().attach(appSessionId, ipcSource(appSessionId));
  try {
    const prompt = read();
    if (prompt === null || prompt === 'none') return prompt;
    // RW5: the edit takes the message's whole text, from its drawn row
    const { state } = useTranscriptStore.getState().entries[appSessionId]!;
    const outcome = state.cut === null && state.from === undefined ? 'whole' : await bringRows(appSessionId, prompt.turnId!);
    if (outcome === 'failed' || outcome === 'stopped') return 'unread';
    return read();
  } finally {
    useTranscriptStore.getState().detach(appSessionId);
  }
}

type DialogProps = VariantProps<'dialog.requested'>;

function RefusalFallback({ item, payload, busy: answering, submit, bindKeys }: DialogProps & { payload: RefusalFallbackPayload }) {
  const [capturing, setCapturing] = useState(false); // reading the prompt before the answer goes
  const busy = answering || capturing;
  // UX wave U5a: as far as the store holds the session's transcript now; with no prompt read, Edit prompt says so itself.
  // Decision Log 52 (3): only rows a holder follows now hide it; a kept entry nobody follows (a status's and the hover
  // card's hosts attach none) may be older than the session, so the button is offered and the click decides
  // board ticket 714: nor for a turn an answer opened alone, which holds no prompt of the person's to edit
  const editableShown = useTranscriptStore((s) => !s.attached(item.appSessionId) || (!opensWithoutPrompt(factRowsOf(s.entries[item.appSessionId]) ?? [], s.activity(item.appSessionId)) && (initiatingPrompt(factRowsOf(s.entries[item.appSessionId]) ?? [], s.activity(item.appSessionId))?.editable ?? true)));
  const [notEditable, setNotEditable] = useState(false); // the click found a prompt that cannot be edited in place
  // the click's own read attaches the key, its rows the kept ones until the fresh history is in: the button stands meanwhile
  const offersEdit = (editableShown || capturing) && !notEditable;
  const answer = (result: 'retry_fallback' | 'edit_prompt' | 'cancelled', what: string, delivered?: () => void) =>
    submit(toAnswer({ kind: 'dialog', dialogKind: 'refusal_fallback_prompt', result }), what, delivered);
  const retry = () => !capturing && answer('retry_fallback', `Retry with ${payload.fallbackModel}`);
  const cancel = () => !capturing && answer('cancelled', 'Cancelled');
  const editPrompt = async () => {
    const editing = useComposerStore.getState().inlineEdits.get(item.appSessionId);
    setCapturing(true);
    const prompt = await captureInitiatingPrompt(item.appSessionId);
    setCapturing(false);
    if (prompt === 'unread') return void toast({ level: 'warning', text: CARD_WORDS.promptNotRead, actions: [], dismissible: true }); // RW5: the request stays, to be answered or tried again
    if (prompt === 'none' || (prompt !== null && !prompt.editable)) return setNotEditable(true); // UX wave U5a, board ticket 714: rows can change between the render and the click
    answer('edit_prompt', 'Edit prompt', () => {
      // A late confirmation must not overwrite an edit the person began or changed while waiting.
      const now = useComposerStore.getState().inlineEdits.get(item.appSessionId);
      if (now && now !== editing) return;
      if (prompt) startInlineEdit(item.appSessionId, prompt.messageUuid, 'edit', prompt.seenCursor); // ticket 733a: the stored row, by its id
      else toast({ level: 'info', text: 'No prompt to edit', actions: [], dismissible: true });
    });
  };
  useLayoutEffect(() => bindKeys({ accept: retry, decline: cancel }));
  return (
    <div className="flex flex-col gap-3">
      {payload.guidanceText && <p className="m-0 text-fg">{payload.guidanceText}</p>}
      <Controls>
        <CardButton disabled={busy} onClick={cancel} className="mr-auto">
          Cancel
        </CardButton>
        {offersEdit && (
          <CardButton disabled={busy} onClick={() => void editPrompt()}>
            Edit prompt
          </CardButton>
        )}
        <CardButton tone="primary" disabled={busy} onClick={retry}>
          Retry with {payload.fallbackModel}
        </CardButton>
      </Controls>
    </div>
  );
}

function AutoModeServerFallback({ item, payload, busy, submit, bindKeys }: DialogProps & { payload: AutoModeServerFallbackPayload }) {
  const answer = (result: 'continue' | 'interrupt', what: string) => submit(toAnswer({ kind: 'dialog', dialogKind: 'auto_mode_server_fallback', result }), what);
  const proceed = () => answer('continue', 'Continued');
  const stop = () => answer('interrupt', 'Stopped');
  useLayoutEffect(() => bindKeys({ accept: proceed, decline: stop }));
  return (
    <div className="flex flex-col gap-3">
      {payload.paragraphs.map((paragraph, i) => (
        <p key={i} className="m-0 text-fg">
          {paragraph}
        </p>
      ))}
      {payload.gatewayHost && <Muted>{payload.gatewayHost}</Muted>}
      <Controls>
        <CardButton onClick={() => openWebLink(payload.helpUrl, item.appSessionId, { external: true })} className="mr-auto border-transparent text-fg-muted">
          Learn more
        </CardButton>
        <CardButton disabled={busy} onClick={stop}>
          Stop
        </CardButton>
        <CardButton tone="primary" disabled={busy} onClick={proceed}>
          Continue
        </CardButton>
      </Controls>
    </div>
  );
}

// An undeclared kind, or a declared one whose payload failed its schema: visible, never answered.
function Unanswerable({ request, problem, bindKeys }: DialogProps & { problem: string | null }) {
  useLayoutEffect(() => bindKeys({ accept: null, decline: null }));
  return (
    <div className="flex flex-col gap-2">
      <pre className="m-0 max-h-[8lh] overflow-auto rounded-sm border border-border bg-bg px-2.5 py-2 font-mono text-ui-sm whitespace-pre-wrap">{pretty(request.payload)}</pre>
      {problem !== null && <p className="m-0 text-ui-sm text-warning">The payload does not match the declared schema: {problem}</p>}
      <Muted>{CARD_WORDS.cannotAnswer}</Muted>
    </div>
  );
}

export function DialogBody(props: DialogProps) {
  const read = declaredDialog(props.request.dialogKind, props.request.payload);
  if (!read.ok) return <Unanswerable {...props} problem={read.reason === 'invalid' ? read.problem : null} />;
  if (read.dialog.kind === 'refusal_fallback_prompt') return <RefusalFallback {...props} payload={read.dialog.payload} />;
  return <AutoModeServerFallback {...props} payload={read.dialog.payload} />;
}
