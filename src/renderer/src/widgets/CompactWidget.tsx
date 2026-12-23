// `/compact` (C11 execution document, the widget table and M3 decisions): the context numbers from `get_context_usage`'s
// summary, an instructions field the palette's argument fills, and `Compact now`, which sends `/compact <instructions>`
// as the next message (a headless local command; the compaction boundary follows in the transcript as C6's row) and
// closes. It refuses while a turn is open (a mid-turn `/compact` would compact a conversation the human has not seen
// end) and while messages wait in C3's queue, which a send never overtakes, naming why a paused queue paused.
// P5 O9 M4: Compact is the session's controls port's `compact` (lane B: that send). The word cut (P629, P631, P518): the
// field is named Instructions without a label drawn over it, the button reads Compact, and the context line's wait is the
// quiet spinner.
import { useState } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { contextTotal } from '@shared/wire/control';
import { PAUSED_COPY } from '../composer/queue/QueueList';
import { useSessionQueue } from '../stores/queue';
import { useSessions } from '../stores/sessions';
import { compactSession, useSessionControls } from '../session/controls/controls-for'; // P5 O9 M4
import { useLaneAContext } from '../stores/lane-a'; // P5 O9 M5
import { FRESHNESS } from '../sessions/observed'; // P5 O9 M5
import { CONTEXT_POPOVER } from '../statusline/copy';
import { present as presentContext } from './ContextWidget';
import { COMPACT, CONTEXT, FRAME, WIDGET_TITLE } from './copy';
import { num } from './parts';
import { QuietSpinner } from '../ui/spinner';
import { isDormant, MOVES_READS, useEngineRead } from './read';
import { WidgetFrame } from './WidgetFrame';

export function CompactWidget({ appSessionId, args, close }: { appSessionId: AppSessionId; args: string; close(): void }) {
  // P5 O9 M5: a terminal session driven through its bridge compacts through its port: its context is the bridge's latest
  // usage, and its compact control's reason is what blocks it (the bridge keeps no MAWS queue)
  const controls = useSessionControls(appSessionId);
  const driven = controls !== null && controls.turn() !== null ? controls.capability('compact') : null;
  const drivenContext = useLaneAContext(appSessionId);
  const drivenWindow = drivenContext?.window ?? null;
  const read = useEngineRead('session.getContextUsage', { appSessionId, detail: 'summary' }, { enabled: driven === null });
  const status = useSessions((s) => s.engine.get(appSessionId) ?? null);
  // C3's sample (the status line's `ctx`) first; the read's own figures, corrected as C3 corrects them, before one arrives
  const sampled = useSessions((s) => s.digests.get(appSessionId)?.context ?? null);
  const queue = useSessionQueue(appSessionId);
  const [instructions, setInstructions] = useState(args.trim());
  const [sending, setSending] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  // an unanswered send may still run: Compact now waits for the status to move before it offers a second one
  const [unanswered, setUnanswered] = useState<string | null>(null);
  const moved = status ? MOVES_READS(status) : null;
  const holding = unanswered !== null && unanswered === moved;

  const waiting = status?.queue.length ?? 0;
  const blocked = driven ? (driven.available ? null : driven.reason) : status?.turn ? COMPACT.waitTurn : waiting > 0 ? (status?.queue.paused ? PAUSED_COPY[queue.pauseReason ?? 'none'] : COMPACT.queuedFirst) : null;
  const send = async () => {
    setSending(true);
    setRefused(null);
    setUnanswered(null);
    const text = instructions.trim();
    const result = await compactSession(appSessionId, text === '' ? undefined : text);
    setSending(false);
    if (result.state === 'done') return close();
    // a timeout, or an outcome the session never confirmed, may still run
    const unknown = result.state === 'unknown' || result.code === 'timeout';
    setRefused(unknown ? COMPACT.unanswered : result.message);
    if (unknown) setUnanswered(moved);
  };

  return (
    <WidgetFrame appSessionId={appSessionId} title={WIDGET_TITLE.compact} command="compact" state={driven === null && isDormant(read.state) ? read.state : 'ready'} error={driven === null && isDormant(read.state) ? read.error : null} close={close}>
      <div className="flex flex-col gap-2">
        <p className="m-0 text-fg-muted">
          {driven
            ? drivenContext
              ? drivenWindow
                ? CONTEXT.line(num(drivenContext.totalTokens), num(drivenWindow.maxTokens), Math.round(drivenWindow.percent), drivenWindow.autoCompactThreshold === null ? null : num(drivenWindow.autoCompactThreshold))
                : CONTEXT_POPOVER.used(num(drivenContext.totalTokens))
              : FRESHNESS.unknown // the word cut (P174)
            : sampled
            ? CONTEXT.line(num(sampled.totalTokens), num(sampled.maxTokens), Math.round(sampled.percent), sampled.autoCompactThreshold === null ? null : num(sampled.autoCompactThreshold))
            : read.data
              ? presentContext({ ...read.data, ...contextTotal(read.data) }).line
              : (read.error ?? <QuietSpinner label={FRAME.reading} />)}
        </p>
        <label className="flex flex-col gap-1 text-ui-sm">
          <textarea
            aria-label={COMPACT.instructions}
            value={instructions}
            onChange={(event) => setInstructions(event.target.value)}
            placeholder={COMPACT.placeholder}
            rows={2}
            className="resize-none rounded-sm border border-border bg-bg px-2 py-1 text-ui outline-accent focus-visible:outline-2"
          />
        </label>
        <div className="flex items-baseline gap-2">
          <button
            type="button"
            disabled={blocked !== null || sending || holding}
            onClick={() => void send()}
            className="rounded-sm bg-accent px-2 py-0.5 text-ui-sm text-bg outline-accent focus-visible:outline-2 disabled:bg-bg-active disabled:text-fg-faint"
          >
            {COMPACT.now}
          </button>
          {blocked && <span className="text-ui-sm text-fg-muted">{blocked}</span>}
        </div>
        <p className="m-0 text-ui-sm text-fg-muted">{COMPACT.consequence}</p>
        {refused && (
          <p role="alert" className="m-0 text-ui-sm text-danger">
            {refused}
          </p>
        )}
      </div>
    </WidgetFrame>
  );
}
