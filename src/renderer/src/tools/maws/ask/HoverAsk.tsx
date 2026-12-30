// The hover card answers the same ask as the sheet: shared controls, drafts and submit guard, never a composer follow-up;
// UX wave U1a §E: its Dismiss and its double-click too.
// P5 O8 M7a: the project channel's waiting cards answer it here too (`RequestCard`'s `askInPlace`), another machine's
// asks among them, so Submit is greyed as the sheet's is when that machine doesn't offer the answer.
import { useEffect } from 'react';
import { useStore } from 'zustand';
import type { AppSessionId } from '@shared/graph/ids';
import { runFolder } from '@shared/sessions/working-folder';
import { ipc } from '../../../ipc/client';
import { useElsewhereMachine } from '../../../lane-b/remote-session';
import { useRemoteUnavailable } from '../../../lane-b/remote-unavailable';
import { CardButton } from '../../../request-card/controls';
import { selectProjectOrder, useSessions } from '../../../stores/sessions';
import { TranscriptActionsProvider } from '../../../transcript/view/context';
import { QuietSpinner, WaitingWords } from '../../../ui/spinner';
import { UnavailableButton } from '../../../ui/tip';
import { openFile } from '../../code/open-file';
import { SHEET } from './copy';
import { canSubmit, EMPTY_DRAFT } from './draft';
import { DetailedLine } from './detail';
import { QuestionSection } from './QuestionSection';
import { askSheet, canRetry, chooseOption, editDraft, ensureLoaded, loadAsks, retryAsk, submitAsk } from './store';

export function HoverAsk({ appSessionId, askId }: { appSessionId: AppSessionId; askId: string }) {
  const state = useStore(askSheet(appSessionId));
  const projects = useSessions(selectProjectOrder);
  const elsewhere = useElsewhereMachine(appSessionId);
  const record = useSessions((s) => s.records.get(appSessionId));
  useEffect(() => ensureLoaded(appSessionId, ipc), [appSessionId]);
  const unavailable = useRemoteUnavailable(appSessionId, 'maws.ask.answer');
  const ask = state.asks.get(askId);
  if (!ask) {
    if (state.readError !== null) return <div role="alert" className="flex items-center gap-2 text-danger">
      <span>{SHEET.readFailed}</span>
      <CardButton disabled={state.reading} onClick={() => void loadAsks(appSessionId, ipc)}>{SHEET.retry}</CardButton>
    </div>;
    // the word cut (T299): the read behind the app's quiet spinner, never a blank card
    if (!state.loaded) return <QuietSpinner label={SHEET.loading} />;
    return <p role="status" className="m-0 text-fg-muted">{state.notice ?? 'No longer waiting for an answer'}</p>;
  }
  if (ask.state !== 'pending') return <p role="status" className="m-0 text-fg-muted">{SHEET.cancelled(ask.cancelReason)}</p>;

  const drafts = state.drafts.get(askId);
  const busy = state.submitting !== null;
  const ready = canSubmit(ask.questions, drafts) && unavailable === null;
  const failed = state.failed?.askId === askId ? state.failed : null;
  const submit = () => void submitAsk(appSessionId, askId, ipc, projects);
  const dismiss = () => void submitAsk(appSessionId, askId, ipc, projects, { dismiss: true }); // U1a §E: every question skipped
  const skipped = ask.questions.filter((question) => drafts?.get(question.id ?? '')?.skip).length;
  return <div data-hover-ask={askId} className="flex max-h-[50vh] min-h-0 flex-col">
    {state.notice && <p role="status" className="m-0 pb-2 text-fg-muted">{state.notice}</p>}
    <div className="min-h-0 overflow-y-auto">
      {ask.context && <p className="m-0 whitespace-pre-wrap pb-2 text-fg-muted">{ask.context}</p>}
      <TranscriptActionsProvider actions={{ openFile: (path, line) => openFile(appSessionId, path, line) }}>
        {ask.questions.map((question) => <QuestionSection key={`${askId}:${question.id}`} question={question}
          draft={drafts?.get(question.id ?? '') ?? EMPTY_DRAFT} disabled={busy}
          edit={(change) => editDraft(appSessionId, askId, question.id ?? '', change)}
          choose={(label) => chooseOption(appSessionId, askId, question, label, ipc, projects, unavailable === null)}
          directory={record ? runFolder(record).path : null} projects={projects} elsewhere={elsewhere} />)}
      </TranscriptActionsProvider>
    </div>
    <div className="flex shrink-0 flex-col gap-2 border-t border-border pt-2">
      {failed && <div role="alert" className="flex items-center gap-2 text-danger">
        <DetailedLine words={SHEET.failed} detail={failed.detail} />
        <CardButton disabled={busy || unavailable !== null || !canRetry(failed, ask.questions, drafts)} onClick={() => void retryAsk(appSessionId, askId, ipc, projects)}>{SHEET.retry}</CardButton>
      </div>}
      <div className="flex items-center justify-end gap-2">
        {/* greyed, Dismiss and Submit keep Tab and say why (board ticket 815); one answer in flight disables them */}
        <UnavailableButton reason={unavailable}>
          <CardButton disabled={busy} onClick={dismiss} className="mr-auto">{SHEET.dismiss}</CardButton>
        </UnavailableButton>
        <UnavailableButton reason={ready ? null : (unavailable ?? SHEET.incomplete)}>
          <CardButton tone="primary" disabled={busy} aria-busy={state.submitting === askId || undefined} onClick={submit}>
            <WaitingWords words={skipped > 0 ? SHEET.submitSkipping(skipped) : SHEET.submit} wait={state.submitting === askId ? SHEET.submitting : null} />
          </CardButton>
        </UnavailableButton>
      </div>
    </div>
  </div>;
}
