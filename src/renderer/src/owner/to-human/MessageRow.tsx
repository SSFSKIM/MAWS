// A message tool's body is a message in the transcript, never an MCP detail row or a MAWS report card: the same drawing
// as a `<message>` span (`owner/view/Message.tsx`). doperpowers issue 852: also draws a subagent's relayed message
// (`to-human.relayed`, with inline `[ reply ]` when the session's direct `tell` control is available) and the human's
// reply to one (`to-human.reply` / `maws-tell.reply`).
import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { AgentId, AppSessionId } from '@shared/graph/ids';
import { useKeyChord } from '../../keymap/useKeyChord';
import type { Row } from '../../transcript/model/rows';
import { useDisclosure, useKeptState, useRowSession, useTranscriptContext, type TranscriptActions } from '../../transcript/view/context';
import { useSearched } from '../../transcript/view/searched'; // UX wave U3b, landing 2 (decision 27)
import { SUBAGENT_MESSAGE } from '../view/copy';
import { RelayedMessageView, SubagentReplyView } from '../view/Message';
import { messagePresentation } from './Presenter';

type ToHumanRow = Extract<Row, { kind: 'to_human' }>;
type RelayedMeta = NonNullable<ToHumanRow['relayed']>;
type ReplyMeta = NonNullable<ToHumanRow['reply']>;
type ReplyAction = NonNullable<TranscriptActions['replyToSubagent']>;

export function ToHumanMessageRow({ row }: { row: ToHumanRow }) {
  const searched = useSearched();
  if (row.relayed !== undefined) return <RelayedRow row={row} relayed={row.relayed} searched={searched} />;
  if (row.reply !== undefined) return <SubagentReplyRow row={row} reply={row.reply} searched={searched} />;
  return <div data-to-human-call={row.toolUseId ?? undefined} data-find-part={searched ? 'text' : undefined}>{messagePresentation(row.text)}</div>; // UX wave U3b, landing 2: find's scope
}

function RelayedRow({ row, relayed, searched }: { row: ToHumanRow; relayed: RelayedMeta; searched: boolean }) {
  const appSessionId = useRowSession();
  const { actions, acts, offscreen } = useTranscriptContext();
  const replyAction = acts === undefined && !offscreen && appSessionId !== null && relayed.agentId !== null ? actions.replyToSubagent : undefined;
  if (replyAction !== undefined && appSessionId !== null && relayed.agentId !== null) {
    return <RelayedWithReply row={row} relayed={relayed} appSessionId={appSessionId} agentId={relayed.agentId} replyAction={replyAction} searched={searched} />;
  }
  return (
    <div data-to-human-relayed={relayed.messageUuid} data-find-part={searched ? 'text' : undefined}>
      <RelayedMessageView from={relayed.from} text={row.text} />
    </div>
  );
}

function RelayedWithReply({
  row,
  relayed,
  appSessionId,
  agentId,
  replyAction,
  searched,
}: {
  row: ToHumanRow;
  relayed: RelayedMeta;
  appSessionId: AppSessionId;
  agentId: AgentId;
  replyAction: ReplyAction;
  searched: boolean;
}) {
  const available = useSyncExternalStore(replyAction.subscribe, () => replyAction.isAvailable(appSessionId));
  const { disclosures } = useTranscriptContext();
  const disclosureId = `subagent-reply:${row.id}`;
  const [open, toggle] = useDisclosure(disclosureId);
  const focusNext = useRef(false);
  const onToggle = () => {
    if (!open) focusNext.current = true;
    toggle();
  };
  const close = () => {
    focusNext.current = false;
    disclosures.close(disclosureId);
  };
  const takeFocus = () => {
    if (!focusNext.current) return false;
    focusNext.current = false;
    return true;
  };
  const action = available ? (
    <button
      type="button"
      className="owner-message-reply-btn"
      aria-expanded={open}
      onClick={onToggle}
      data-part="subagent-reply-button"
      data-find-skip=""
    >
      {SUBAGENT_MESSAGE.replyAction}
    </button>
  ) : undefined;
  const footer =
    available && open ? (
      <SubagentReplyComposer
        rowId={row.id}
        appSessionId={appSessionId}
        agentId={agentId}
        from={relayed.from}
        replyTo={relayed.messageUuid}
        replyAction={replyAction}
        takeFocus={takeFocus}
        onClose={close}
      />
    ) : undefined;
  return (
    <div data-to-human-relayed={relayed.messageUuid} data-find-part={searched ? 'text' : undefined}>
      <RelayedMessageView from={relayed.from} text={row.text} action={action} footer={footer} />
    </div>
  );
}

function SubagentReplyComposer({
  rowId,
  appSessionId,
  agentId,
  from,
  replyTo,
  replyAction,
  takeFocus,
  onClose,
}: {
  rowId: string;
  appSessionId: AppSessionId;
  agentId: AgentId;
  from: string;
  replyTo: string;
  replyAction: ReplyAction;
  takeFocus: () => boolean;
  onClose: () => void;
}) {
  const { disclosures } = useTranscriptContext();
  const draftKey = `subagent-reply-draft:${rowId}`;
  const sendingKey = `subagent-reply-sending:${rowId}`;
  const errorKey = `subagent-reply-error:${rowId}`;
  const [draft, setDraft] = useKeptState(draftKey, () => '');
  const [sending, setSending] = useKeptState(sendingKey, () => false);
  const [error, setError] = useKeptState<string | null>(errorKey, () => null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const canSend = !sending && draft.trim() !== '';

  useEffect(() => {
    if (takeFocus()) inputRef.current?.focus();
  }, [takeFocus]);

  const send = async () => {
    if (!canSend) return;
    const body = draft.trim();
    setSending(true);
    setError(null);
    let result: { ok: true } | { ok: false; message: string };
    try {
      result = await replyAction.send(appSessionId, agentId, body, { to: from, replyTo });
    } catch (err) {
      setSending(false);
      setError(err instanceof Error ? err.message : String(err));
      return;
    }
    setSending(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    if (disclosures.kept<string | undefined>(draftKey)?.trim() === body) setDraft('');
    onClose();
  };

  const root = useRef<HTMLDivElement>(null);
  useKeyChord('composer.send', () => void send(), { within: root });

  return (
    <div ref={root} data-key-sink="composer" data-part="subagent-reply-composer" data-find-skip="" className="owner-subagent-composer">
      {error !== null && (
        <p role="status" data-part="subagent-reply-error" className="owner-subagent-composer-error">
          {error}
        </p>
      )}
      <textarea
        ref={inputRef}
        rows={2}
        value={draft}
        disabled={sending}
        aria-label={SUBAGENT_MESSAGE.replyLabel(from)}
        placeholder={SUBAGENT_MESSAGE.replyPlaceholder(from)}
        onChange={(e) => {
          setDraft(e.target.value);
          if (error !== null) setError(null);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            onClose();
          }
        }}
        className="owner-subagent-composer-input"
      />
      <div className="owner-subagent-composer-actions">
        <button type="button" className="owner-subagent-composer-cancel" disabled={sending} onClick={onClose}>
          {SUBAGENT_MESSAGE.replyCancel}
        </button>
        <button type="button" className="owner-subagent-composer-send" disabled={!canSend} onClick={() => void send()}>
          {SUBAGENT_MESSAGE.replySend}
        </button>
      </div>
    </div>
  );
}

function SubagentReplyRow({ row, reply, searched }: { row: ToHumanRow; reply: ReplyMeta; searched: boolean }) {
  return (
    <div data-to-human-reply={reply.messageUuid} data-find-part={searched ? 'text' : undefined}>
      <SubagentReplyView to={reply.to} text={row.text} />
    </div>
  );
}
