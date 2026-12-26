// The live thinking label (W8, T1; the owner: "copy claude cli's style … with yellow color change when the thinking
// gets longer", and Codex's light sweep over "Thinking"). While a thinking block streams its label reads the CLI's tier
// and the time it has run (copy.ts, `liveThinkingLabel`; the word cut, T37: no effort), ticking once a second, and turns toward
// the CLI's warning yellow between 10 and 20 s as the CLI's does (`thinkingWarmth`); Codex's shimmer sweeps the text while it
// is live, static under reduced motion (transcript.css, `.transcript-shimmer`). UX wave U2 (O-27; the owner's answer
// "The label only"): it reads the label and nothing else for as long as the thought runs; the summary's text is read by
// opening the line (Thinking.tsx). A finished thought keeps the colour it had reached, still (the owner's note of
// 2026-12-22).
import type { AnimationEvent, CSSProperties, ReactNode } from 'react';
import { liveThinkingLabel, thinkingLabel, thinkingWarmth } from '../../model/copy';
import { useTranscriptContext } from '../context';
import { useWorkingMs } from './parts';

const warmthStyle = (warmth: number) => ({ '--thinking-warmth': `${warmth * 100}%` }) as CSSProperties;

const SWEEP_EVERY_MS = 4_000;
const SWEEP_DELAY_MS = 600; // transcript.css's, inside the animation
// The next sweep starts 4 s after this one did, or at once where the page was hidden past that
const sweepAgain = ({ currentTarget }: AnimationEvent<HTMLElement>) => {
  for (const sweep of currentTarget.getAnimations()) {
    if (sweep.playState !== 'finished') continue; // told again as its start is moved on: it waits for the next by then
    sweep.startTime = Math.max(Number(sweep.startTime) + SWEEP_EVERY_MS, Number(document.timeline.currentTime) - SWEEP_DELAY_MS);
  }
};

// Text under the shimmer, in its own colour turned `warmth` of the way to `--thinking-warm`.
export function Shimmer({ children, warmth = 0 }: { children: ReactNode; warmth?: number }) {
  return (
    <span className="transcript-shimmer" data-shimmer="" data-warmth={warmth} style={warmthStyle(warmth)} onAnimationEnd={sweepAgain}>
      {children}
    </span>
  );
}

export function LiveThinkingLabel({ startedAt, clock = 'events' }: { startedAt: string; clock?: 'events' | 'wall' }) {
  const { storeKey } = useTranscriptContext();
  const elapsedMs = useWorkingMs(storeKey, startedAt, clock);
  return <span className="transcript-thinking-summary"><Shimmer warmth={thinkingWarmth(elapsedMs)}>{liveThinkingLabel(elapsedMs)}</Shimmer></span>;
}

export function FinishedThinkingLabel({ ms }: { ms: number | null }) {
  const label = thinkingLabel(false, ms);
  const warmth = ms === null ? 0 : thinkingWarmth(ms);
  return warmth === 0 ? label : <span className="transcript-thought-warm" data-warmth={warmth} style={warmthStyle(warmth)}>{label}</span>;
}
