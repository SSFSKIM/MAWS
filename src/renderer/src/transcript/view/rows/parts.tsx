// Small pieces the row components share.
import type { ComponentPropsWithRef } from 'react';
import { useSecondClock } from '../../../app/second-clock'; // perf-under-load M7
import { ticks, useTranscriptStore, workingDurationMs } from '../../../stores/transcript';
import { NamedGlyph } from '../../../ui/glyph';
import { FOLD } from '../../model/copy';
import { CopyIcon } from './icons';
import { readable, useWhileShown } from '../../../app/shown'; // perf-under-load M7
const transcriptStore = readable(useTranscriptStore); // perf-under-load M7: read while shown (`useWhileShown`)

// The disclosure chevron; rotates when its button's aria-expanded is true (transcript.css).
export function Chevron() {
  return (
    <svg className="transcript-chevron" viewBox="0 0 12 12" aria-hidden="true">
      <path d="m4 2 4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

// Per-row copy (residue *Copy and export*): the sandboxed renderer may use the clipboard on a user gesture.
export function copyText(text: string): void {
  void navigator.clipboard?.writeText(text);
}

// The word cut (T18): a copy control drawn as the copy glyph, its words its accessible name and its tooltip (the named
// glyph). `onHover`: drawn only while its part is pointed at or holds focus (transcript.css), and in the Tab order
// throughout, so the keyboard reaches it.
export function CopyGlyph({ label, text, onHover = false }: { label: string; text: string; onHover?: boolean }) {
  return (
    <NamedGlyph label={label} className="transcript-copy-glyph" data-on-hover={onHover ? '' : undefined} onClick={() => copyText(text)}>
      <CopyIcon />
    </NamedGlyph>
  );
}

// A line of copy whose backtick spans are code (`Ran \`pnpm test\` in 3s`); an unmatched backtick stays literal.
export function CodeText({ text }: { text: string }) {
  const parts = text.split('`');
  if (parts.length < 3) return <>{text}</>;
  return (
    <>
      {parts.map((part, i) => {
        if (i % 2 === 0) return part;
        return i === parts.length - 1 ? `\`${part}` : <code key={i}>{part}</code>;
      })}
    </>
  );
}

// Nonzero `+{added}` and `−{removed}` sides in the diff colours. `apart`: the words they follow end in a folded
// caption's count, from which they are set apart (the word cut, T2: `+6 · +4 −2`, FOLD in copy.ts).
export function LineCounts({ added, removed, apart = false }: { added: number; removed: number; apart?: boolean }) {
  if (added === 0 && removed === 0) return null;
  return (
    <>
    {apart && <span className="transcript-counts-apart">{FOLD.beforeLines}</span>}
    <span className="transcript-counts">
      {added > 0 && <span className="transcript-add">+{added}</span>}
      {added > 0 && removed > 0 && ' '}
      {removed > 0 && <span className="transcript-del">−{removed}</span>}
    </span>
    </>
  );
}

// Now, re-read once a second while `active` (a working duration ticks from it); frozen otherwise. perf-under-load M7
// (board 951): every row's ticker is the one clock, aligned to whole seconds and stopped while the row is not shown.
export const useTicker = (active: boolean): number => useSecondClock(active);

// A polite status line whose elapsed time ticks (scale-review C scalpel-5#2): the time is a `role="timer"` span, whose
// own live setting is off, so the status announces the line when it changes and never each second's tick. `line` is
// the copy with the time as its argument; without a time (`elapsed` null) the line is plain.
const TIME_MARK = '\u0000';
export function TickingStatus({ line, elapsed, ...rest }: { line: (elapsed: string) => string; elapsed: string | null } & ComponentPropsWithRef<'p'>) {
  if (elapsed === null) {
    return (
      <p role="status" {...rest}>
        {line('')}
      </p>
    );
  }
  const [before, ...after] = line(TIME_MARK).split(TIME_MARK);
  return (
    <p role="status" {...rest}>
      {before}
      <span role="timer">{elapsed}</span>
      {after.join(elapsed)}
    </p>
  );
}

// How long something that started at `startedAt` has been working (W8: a streaming thinking block), re-read once a
// second while the key's process is live; without one it is the latest event's time, following the events and never
// the wall clock (the divider's rule). P5 O7 M10: a `wall` start is this window's own time (lane A's streamed block,
// drawn while its bridge streams it), so it ticks from it directly, whatever the store's events and liveness say.
export function useWorkingMs(storeKey: string, startedAt: string, clock: 'events' | 'wall' = 'events'): number {
  const frozen = useWhileShown(transcriptStore, (state) => (clock === 'wall' || ticks(state, storeKey) ? null : workingDurationMs(state.entries[storeKey], startedAt, 0, false)));
  const now = useTicker(frozen === null);
  if (frozen !== null) return frozen;
  return clock === 'wall' ? Math.max(0, now - Date.parse(startedAt)) : workingDurationMs(useTranscriptStore.getState().entries[storeKey], startedAt, now);
}
