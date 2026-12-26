// The Now card (docs/doperpowers/specs/2026-12-23-right-sidebar-design.md, Binding 3): what the session does and for how long,
// or how it ended and when; the step it is at when it keeps steps; the last words it wrote to the person, which go to
// their row; and each failure that still stands, which goes to its own. The words come from the session's own events
// (./stand.ts, ./last-turn.ts), and what they do not hold is left out. Its lines keep their places while it works: the
// headline is one line, the words three at most, so a call that ends moves nothing under them.
import { useState } from 'react';
import { formatClock, formatDayTime } from '@shared/app/date-format';
import type { AppSessionId } from '@shared/graph/ids';
import { useShown } from '../../app/shown';
import { useSessions } from '../../stores/sessions';
import { useTranscriptStore, workingDurationMs } from '../../stores/transcript';
import { formatAgo, formatElapsed } from '../../tools/agents/model/elapsed';
import { useChecklist } from '../../tools/agents/checklist/TaskChecklist';
import { failuresNamed, moreFailed } from '../../transcript/model/copy';
import { SLOW_TICK_MS, useTicker } from '../../tools/agents/subagents/shared';
import { AGENT_TOOL_IDS } from '../../tools/agents/tool-ids';
import { AttentionSymbol } from '../../ui/AttentionSymbol';
import { Standing } from '../../ui/standing';
import { CARDS_COPY } from '../copy';
import { panelHost } from '../host';
import { useHeldRecord } from '../../lane-a/terminal-records';
import type { Failure, Said } from './last-turn';
import { FOCUS, MoreButton, RunMark, type RunState } from './parts';
import { goToRow, retryTranscript, useSessionTranscript } from './session-transcript';
import type { Stand, StandKind } from './stand';
import { useSessionStand } from './use-stand';

const COPY = CARDS_COPY.now;

/** The mark of how a session stands; none for one that finished or rests, whose word says it. */
const MARK: Record<StandKind, RunState | null> = {
  away: null, waiting: 'waiting', starting: 'running', working: 'running', background: 'running', finished: null, stopped: 'stopped', failed: 'failed', rest: null, unstarted: null, unknown: null,
};
export const standMark = (kind: StandKind): RunState | null => MARK[kind];

export function NowCard({ appSessionId }: { appSessionId: AppSessionId }) {
  useSessionTranscript(appSessionId);
  const { stand, machine, read, reason, turn, said, line } = useSessionStand(appSessionId);
  const shown = useShown();
  const away = stand.kind === 'away';
  const words = said !== null ? <Words session={appSessionId} said={said} /> : line !== null ? <Quote text={line} when={COPY.last(null)} /> : null;
  return (
    <section aria-label={COPY.title} data-stand={stand.kind} className="shrink-0 border-b border-border px-2.5 pt-1.5 pb-2 text-ui text-fg">
      {away ? (
        <Standing inCard className="px-0! pb-0!" state={{ kind: 'away', machine: machine.name, since: machine.since, returns: COPY.returns }} />
      ) : (
        // over: its time goes under words that leave it no room; while it runs the line never wraps
        <div className={`flex min-h-[22px] min-w-0 items-center gap-x-2 ${stand.ended === null ? '' : 'flex-wrap'}`}>
          <span className="flex max-w-full min-w-0 flex-auto items-center gap-2">
            {standMark(stand.kind) !== null && <RunMark state={standMark(stand.kind)!} />}
            <h3 data-part="headline" title={stand.headline} className="m-0 min-w-0 truncate text-prose leading-[22px] font-semibold">
              {stand.headline}
            </h3>
          </span>
          <StandTime session={appSessionId} stand={stand} />
        </div>
      )}
      {stand.kind === 'unknown' && <p className="m-0 text-ui-sm text-fg-muted">{COPY.silent}</p>}
      {turn?.error != null && stand.kind === 'failed' && <p className="m-0 mt-1 text-ui-sm wrap-anywhere text-danger">{turn.error}</p>}
      {shown && !away && <StepLine session={appSessionId} working={stand.kind === 'working' || stand.kind === 'waiting'} />}
      {words}
      {!away && read === 'reading' && words === null && <Standing inCard className="mt-1 px-0! pb-0!" state={{ kind: 'reading', what: COPY.reading, held: 2, retry: () => retryTranscript(appSessionId) }} />}
      {!away && read === 'failed' && <Standing inCard className="mt-1 px-0! pb-0!" state={{ kind: 'failed', title: COPY.unread, reason, retry: () => retryTranscript(appSessionId) }} />}
      {turn !== null && stand.kind !== 'working' && stand.kind !== 'starting' && <Failures key={turn.turnId} session={appSessionId} failures={turn.failures} />}
    </section>
  );
}

// Its own leaf, so a second that passes draws the time and nothing else.
function StandTime({ session, stand }: { session: AppSessionId; stand: Stand }) {
  const running = stand.since !== null && (stand.kind === 'working' || stand.kind === 'waiting');
  const fast = useTicker(running);
  const slow = useTicker(!running && stand.ended !== null, SLOW_TICK_MS);
  const text = running ? formatElapsed(ranFor(session, stand, fast)) : stand.ended === null ? null : COPY.ended(formatAgo(Math.max(0, slow - Date.parse(stand.ended.at))), stand.ended.tookMs === null || stand.ended.tookMs < 1_000 ? null : tookWords(stand.ended.tookMs));
  return text === null ? null : <span data-part="time" className="shrink-0 text-ui-sm whitespace-nowrap text-fg-muted tabular-nums">{text}</span>;
}

/** How long it has run, by the clock of its own events where they are read, as the conversation's own line counts it. */
export function ranFor(session: AppSessionId, stand: Stand, now: number): number {
  if (stand.since === null) return 0;
  if (stand.kind !== 'working') return Math.max(0, now - Date.parse(stand.since));
  return workingDurationMs(useTranscriptStore.getState().entries[session], stand.since, now);
}

const tookWords = (ms: number): string => (ms < 60_000 ? formatElapsed(ms) : formatElapsed(ms).replace(/ \d\ds$/, ''));

export function whenWords(at: string, now = Date.now()): string {
  const time = Date.parse(at);
  return new Date(time).toDateString() === new Date(now).toDateString() ? COPY.at(formatClock(time)) : formatDayTime(time);
}

function Words({ session, said }: { session: AppSessionId; said: Said }) {
  const when = whenWords(said.at);
  return <Quote text={said.text} when={said.toPerson ? COPY.told(when) : COPY.last(when)} onOpen={() => goToRow(session, said.row, said.turnId)} />;
}

function Quote({ text, when, onOpen }: { text: string; when: string; onOpen?: () => void }) {
  const body = (
    <>
      <span data-part="said" className="line-clamp-3 wrap-anywhere text-fg-muted">“{text}”</span>
      <span data-part="said-at" className="mt-0.5 block text-ui-sm text-fg-muted">{when}</span>
    </>
  );
  if (onOpen === undefined) return <div className="mt-1.5 min-w-0">{body}</div>;
  return (
    <button type="button" title={COPY.goTo} onClick={onOpen} className={`-mx-1.5 mt-1 block w-[calc(100%+12px)] min-w-0 rounded-md px-1.5 py-0.5 text-left ${FOCUS} hover:bg-bg-hover`}>
      {body}
    </button>
  );
}

function Failures({ session, failures }: { session: AppSessionId; failures: readonly Failure[] }) {
  const [all, setAll] = useState(false);
  const drawn = all ? failures : failuresNamed(failures).named; // as many as the turn's own line names
  if (failures.length === 0) return null;
  return (
    <div data-part="failures" className="mt-1 flex flex-col">
      {drawn.map((failure) => (
        <button key={failure.cell} type="button" title={COPY.goTo} onClick={() => goToRow(session, failure.cell, failure.turnId)} className={`-mx-1.5 flex w-[calc(100%+12px)] min-w-0 gap-1.5 rounded-md px-1.5 py-1 text-left text-ui-sm text-danger ${FOCUS} hover:bg-bg-hover`}>
          <span aria-hidden className="shrink-0"><AttentionSymbol char="✕" className="size-3" /></span>
          <span className="min-w-0 wrap-anywhere">{failure.reason === null ? failure.words : `${failure.words}: ${failure.reason}`}</span>
        </button>
      ))}
      {drawn.length < failures.length && <MoreButton expanded={false} onClick={() => setAll(true)}>{moreFailed(failures.length - drawn.length)}</MoreButton>}
    </div>
  );
}

// The step it is at, when the session keeps steps, opening them. At rest with every step done it says nothing.
function StepLine({ session, working }: { session: AppSessionId; working: boolean }) {
  const record = useHeldRecord(session);
  const status = useSessions((s) => s.engine.get(session) ?? null);
  const { list } = useChecklist(status, record);
  if (list === null || list.total === 0 || (!working && list.open.length === 0)) return null;
  const at = list.open.find((step) => step.status === 'in_progress');
  const words = working && at !== undefined ? COPY.step(list.completed + 1, list.total, at.activeForm ?? at.subject) : COPY.steps(list.completed, list.total);
  return (
    <button type="button" title={words} aria-description={COPY.openSteps} onClick={() => panelHost.addTool(AGENT_TOOL_IDS.tasks, { appSessionId: session })} className={`-mx-1.5 mt-1.5 block w-[calc(100%+12px)] min-w-0 rounded-md px-1.5 py-1 text-left ${FOCUS} hover:bg-bg-hover`}>
      <span data-part="step" className="block truncate text-ui-sm text-fg-muted">{words}</span>
      <span aria-hidden className="mt-1.5 block h-[3px] overflow-hidden rounded-full bg-bg-active">
        <span className={`block h-full rounded-full ${working ? 'bg-accent' : 'bg-border-strong'}`} style={{ width: `${Math.round((list.completed / list.total) * 100)}%` }} />
      </span>
    </button>
  );
}
