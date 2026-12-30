// The five states of a card or a tab that has no content to draw (docs/doperpowers/specs/2026-12-23-right-sidebar-design.md,
// Binding 8), one component for all of them: it is being read; there is nothing yet; it could not be read; the other
// machine is away; it is not offered there. Each says its reason and, where there is one, what to do. Never a blank, a
// dash, or a wait without an end: a read still out after SLOW_MS says so, and offers Try again where the caller has one.
//
// `inCard` is the quieter form a card draws under its own heading; the other fills a tab. A `held` count of lines keeps
// the place of what the card drew last, so a card that reads again does not jump. The bars wait QUIET_MS as the quiet
// spinner does, so a quick read shows none, and their room is taken from the start.
import { useEffect, useState, type ReactNode } from 'react';
import { formatClock, formatDayTime } from '@shared/app/date-format';
import { silentWords } from '@shared/machine/condition';
import { QUIET_MS } from './spinner';

export const SLOW_MS = 15_000;

export interface StandingAct {
  label: string;
  run(): void;
}

export type StandingState =
  | { kind: 'reading'; what: string; held?: number; retry?: (() => void) | null } // what is being read, "Reading the files of this session"
  | { kind: 'nothing'; title: string; detail?: string; act?: StandingAct | null }
  | { kind: 'failed'; title: string; reason: string | null; retry: (() => void) | null }
  | { kind: 'away'; machine: string; words?: string /* RW9 F2: what is known to keep it away, for "<machine> doesn’t answer" */; since: string | null; returns: string; retry?: (() => void) | null } // `returns`: "Files open again when it is back"
  | { kind: 'not-offered'; title: string; why: string; act?: StandingAct | null };

export const STANDING_COPY = {
  retry: 'Try again',
  slow: 'This is taking longer than usual.',
  lastHeard: (when: string) => `Last heard from ${when}.`,
} as const;

/** When a machine was last heard from, in words a person places: the time today, the day before that; null where unknown. */
export function lastSeen(since: string | null, now: number = Date.now()): string | null {
  const at = since === null ? NaN : Date.parse(since);
  if (Number.isNaN(at)) return null;
  const sameDay = new Date(at).toDateString() === new Date(now).toDateString();
  return STANDING_COPY.lastHeard(sameDay ? `at ${formatClock(at)}` : formatDayTime(at));
}

/** The button of a state, for a notice drawn as one. */
export const STANDING_BUTTON =
  'mt-1 rounded-md border border-border-strong px-3 py-1 text-ui text-fg outline-accent hover:bg-bg-hover focus-visible:outline-2 focus-visible:outline-offset-2';

export function Standing({ state, inCard = false, className = '' }: { state: StandingState; inCard?: boolean; className?: string }) {
  const box = inCard ? `flex min-w-0 flex-col items-start gap-0.5 px-3 pb-3 text-ui-sm ${className}` : `flex h-full min-h-0 flex-col items-center justify-center gap-1 overflow-y-auto p-6 text-center text-ui ${className}`;
  if (state.kind === 'reading') return <Reading key={state.what} state={state} inCard={inCard} box={box} />;
  const { title, detail, act } = wordsOf(state);
  return (
    <div role={state.kind === 'failed' ? 'alert' : 'status'} data-standing={state.kind} className={box}>
      <p className={`m-0 max-w-80 min-w-0 wrap-anywhere ${inCard ? 'text-fg' : 'font-medium text-fg'}`}>{title}</p>
      {detail !== null && <p className="m-0 max-w-80 min-w-0 wrap-anywhere text-fg-muted">{detail}</p>}
      {act && <Act act={act} />}
    </div>
  );
}

function wordsOf(state: Exclude<StandingState, { kind: 'reading' }>): { title: string; detail: string | null; act: StandingAct | null } {
  const again = (retry: (() => void) | null | undefined): StandingAct | null => (retry ? { label: STANDING_COPY.retry, run: retry } : null);
  switch (state.kind) {
    case 'nothing':
      return { title: state.title, detail: state.detail ?? null, act: state.act ?? null };
    case 'failed':
      return { title: state.title, detail: state.reason, act: again(state.retry) };
    case 'away':
      return { title: state.words ?? silentWords(state.machine), detail: [lastSeen(state.since), state.returns].filter(Boolean).join(' '), act: again(state.retry) };
    case 'not-offered':
      return { title: state.title, detail: state.why, act: state.act ?? null };
  }
}

function Reading({ state, inCard, box }: { state: Extract<StandingState, { kind: 'reading' }>; inCard: boolean; box: string }) {
  const [age, setAge] = useState<'quick' | 'shown' | 'slow'>('quick');
  useEffect(() => {
    const show = setTimeout(() => setAge('shown'), QUIET_MS);
    const slow = setTimeout(() => setAge('slow'), SLOW_MS);
    return () => {
      clearTimeout(show);
      clearTimeout(slow);
    };
  }, []);
  const lines = Math.max(1, state.held ?? (inCard ? 1 : 3));
  return (
    <div role="status" aria-busy="true" data-standing="reading" className={box}>
      <span className="sr-only">{state.what}</span>
      <Bars lines={lines} drawn={age !== 'quick'} inCard={inCard} />
      {age === 'slow' && (
        <>
          <p className="m-0 max-w-80 min-w-0 wrap-anywhere text-fg-muted">
            {state.what}. {STANDING_COPY.slow}
          </p>
          {state.retry && (
            <Act
              act={{
                label: STANDING_COPY.retry,
                run: () => {
                  setAge('shown');
                  state.retry!();
                },
              }}
            />
          )}
        </>
      )}
    </div>
  );
}

const WIDTHS = ['w-3/5', 'w-2/5', 'w-1/2'] as const;
function Bars({ lines, drawn, inCard }: { lines: number; drawn: boolean; inCard: boolean }): ReactNode {
  return (
    <span aria-hidden="true" className={`flex w-full flex-col ${inCard ? 'items-start' : 'max-w-80 items-center'} ${drawn ? '' : 'invisible'}`}>
      {Array.from({ length: lines }, (_, line) => (
        <span key={line} className={`flex w-full items-center ${inCard ? 'h-8' : 'h-5 justify-center'}`}>
          <span className={`h-2 rounded-full bg-bg-active ${WIDTHS[line % WIDTHS.length]}`} />
        </span>
      ))}
    </span>
  );
}

function Act({ act }: { act: StandingAct }) {
  return (
    <button type="button" className={STANDING_BUTTON} onClick={act.run}>
      {act.label}
    </button>
  );
}
