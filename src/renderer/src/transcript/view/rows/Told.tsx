// The parts every line of the work area is made of (spec 2026-12-23): its words in their pieces, the facts after them,
// the mark in its gutter, and a line that is running now. What the pieces and facts are is the model's (told.ts,
// run-line.ts); this draws them.
import { useEffect, useState, type ReactNode } from 'react';
import { Mark } from '../../../ui/Mark';
import type { Fact, LinePiece } from '../../model/told';
import { duration } from '../../model/time';
import { useTranscriptContext } from '../context';
import { useWorkingMs } from './parts';

const PIECE_CLASS = { verb: 'transcript-file-verb', target: 'transcript-file-target', reason: 'transcript-reason', name: 'transcript-name', faint: 'transcript-faint' } as const;
/** `opens`: a press on the name is an act of its own, which the line's own press tells apart (`data-opens`). */
export function Pieces({ pieces, opens = false }: { pieces: readonly LinePiece[]; opens?: boolean }) {
  return <>{pieces.map((piece, i) => (piece.as === 'plain' ? piece.text : piece.as === 'code' ? <code key={i}>{piece.text}</code> : <span key={i} className={PIECE_CLASS[piece.as]} data-opens={opens && piece.as === 'name' ? '' : undefined}>{piece.text}</span>))}</>;
}

export function FactText({ children, tone }: { children: ReactNode; tone?: Fact['tone'] }) {
  return <span className="transcript-fact" data-tone={tone} data-find-skip="">{children}</span>;
}
export const Facts = ({ facts }: { facts: readonly Fact[] }) => <>{facts.map((fact) => <FactText key={fact.text} tone={fact.tone}>{fact.text}</FactText>)}</>;

export type GutterName = 'out' | 'in' | 'list' | 'machine' | 'agents' | 'pictures' | 'pull' | 'task' | 'clock' | 'web';
const GUTTER: Record<GutterName, ReactNode> = {
  out: <path d="M3 10h13M11 5l5 5-5 5" />,
  in: <path d="M17 10H4M9 5l-5 5 5 5" />,
  list: <><circle cx="4" cy="5" r="1.4" /><circle cx="4" cy="10" r="1.4" /><circle cx="4" cy="15" r="1.4" /><path d="M8.5 5H17M8.5 10H17M8.5 15H17" /></>,
  machine: <><rect x="3" y="4" width="14" height="9.5" rx="1.8" /><path d="M1.8 16.5h16.4" /></>,
  agents: <><circle cx="10" cy="4.5" r="2.2" /><circle cx="4.5" cy="15.5" r="2.2" /><circle cx="15.5" cy="15.5" r="2.2" /><path d="M10 6.7V10M4.5 13.3V11.5a1.5 1.5 0 0 1 1.5-1.5h8a1.5 1.5 0 0 1 1.5 1.5v1.8" /></>,
  pictures: <><path d="M1.8 10S4.8 4.5 10 4.5 18.2 10 18.2 10 15.2 15.5 10 15.5 1.8 10 1.8 10Z" /><circle cx="10" cy="10" r="2.3" /></>,
  pull: <><circle cx="5" cy="4.5" r="2" /><circle cx="5" cy="15.5" r="2" /><circle cx="15" cy="15.5" r="2" /><path d="M5 6.5v7M15 13.5V8a2.5 2.5 0 0 0-2.5-2.5H9.5M11.5 3 9 5.5 11.5 8" /></>,
  task: <path d="m2.5 5 1.5 1.5L6.5 4M2.5 13l1.5 1.5 2.5-2.5M10 5.5h7.5M10 13.5h7.5" />,
  clock: <><circle cx="10" cy="10" r="7.2" /><path d="M10 6v4.3l2.7 1.7" /></>,
  web: <><circle cx="10" cy="10" r="7.2" /><path d="M2.8 10h14.4M10 2.8c2.4 2.2 2.4 12.2 0 14.4M10 2.8c-2.4 2.2-2.4 12.2 0 14.4" /></>,
};
/** What kind of act a line is, in the 16 px left of its text; a line of the plain work has none. */
export function GutterMark({ name }: { name: GutterName }) {
  return <span className="transcript-gutter" aria-hidden="true" data-gutter={name} data-find-skip=""><Mark className="size-3.5">{GUTTER[name]}</Mark></span>;
}

const HOLD_MS = 2000;
/** The value a line shows while it is `active`, each for two seconds at least, so quick calls do not flicker past. */
export function useSteady<T>(value: T, key: string, active: boolean): T {
  const [shown, setShown] = useState({ key, value, settled: true });
  useEffect(() => {
    if (shown.settled) return;
    const timer = setTimeout(() => setShown((now) => (now.key === shown.key ? { ...now, settled: true } : now)), HOLD_MS);
    return () => clearTimeout(timer);
  }, [shown.key, shown.settled]);
  if (!active) {
    if (shown.key !== key) setShown({ key, value, settled: true });
    return value;
  }
  if (shown.key !== key && shown.settled) {
    setShown({ key, value, settled: false });
    return value;
  }
  return shown.key === key ? value : shown.value;
}

const SAYS_SECONDS_MS = 5000;
/** How long what a line says is running has run, from its fifth second. */
export function RunningFor({ since }: { since: string }) {
  const { storeKey } = useTranscriptContext();
  const ms = useWorkingMs(storeKey, since);
  return ms < SAYS_SECONDS_MS ? null : <FactText>{duration(ms)}</FactText>;
}
