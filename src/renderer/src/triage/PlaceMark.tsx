// The mark before a session's title in every list that places sessions
// (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md, "The sidebar"): what it waits for in the glyphs the
// rest of the app draws (attention/glyph.ts), a dot for a message to the person, a turning ring while it runs (around
// the dot for both), a hollow one while it is open and nothing runs, a clock and a tick for what was put away.
import type { ReactNode } from 'react';
import { machineOf } from '@shared/machine/address';
import { heardLast } from '@shared/machine/condition';
import { useShownOffline } from '../app/machine-mark';
import { readable, useWhileShown } from '../app/shown';
import { glyphFor, LAST_HEARD, listedGlyph, MESSAGE_BACK, type Glyph } from '../attention/glyph';
import { GlyphMark } from '../attention/GlyphMark';
import { selectPendingOf, useAttention } from '../stores/attention';
import { useMessageBack } from '../stores/intents'; // RW6
import { useMachines } from '../stores/machines';
import { useSessions } from '../stores/sessions';
import { Mark } from '../ui/Mark';
import { Turning } from '../ui/Turning';
import type { Listing } from './places';

const sessionsStore = readable(useSessions);
const attentionStore = readable(useAttention);

interface Drawn { label: string; tone: string; art: ReactNode; spin?: boolean }
const DOT = <circle cx="10" cy="10" r="5" fill="currentColor" stroke="none" />;
const RING = <circle cx="10" cy="10" r="5.2" strokeWidth="1.8" />;
const BROKEN_RING = <circle cx="10" cy="10" r="5.2" strokeWidth="1.8" strokeDasharray="2.4 3" />; // nobody here knows
const ORBIT = <path d="M10 2.9a7.1 7.1 0 1 1-7.1 7.1" strokeWidth="2.4" />;
const DOT_IN_ORBIT = (
  <>
    <circle cx="10" cy="10" r="3.4" fill="currentColor" stroke="none" />
    {ORBIT}
  </>
);
const CLOCK = (
  <g strokeWidth="1.8">
    <circle cx="10" cy="10" r="7" />
    <path d="M10 6v4l2.7 1.8" />
  </g>
);
const TICK = <path d="m3.5 10.3 4.2 4.2 8.8-9" strokeWidth="2.1" />;
const SHIELD = <path d="M10 2.1 3 4.9v4.2c0 4.2 2.8 7 7 8.9 4.2-1.9 7-4.7 7-8.9V4.9Z" strokeWidth="1.8" />;
const ERROR = (
  <>
    <path d="M8.5 3.6a1.7 1.7 0 0 1 3 0l6.4 11a1.7 1.7 0 0 1-1.5 2.6H3.6a1.7 1.7 0 0 1-1.5-2.6Z" fill="currentColor" fillOpacity=".1" />
    <path d="M10 7.4v3.7M10 14h.01" strokeWidth="1.9" />
  </>
);

function drawn({ placed, running, unknown }: Listing): Drawn {
  switch (placed.place) {
    case 'completed':
      return { label: 'Completed', tone: 'text-success', art: TICK };
    case 'snoozed':
      return { label: placed.quiet ? 'Quiet' : 'Snoozed', tone: 'text-fg-faint', art: CLOCK };
    case 'attention':
      if (placed.why === 'error') return { label: 'Stopped on an error', tone: 'text-danger', art: ERROR };
      if (placed.why === 'reminder') return { label: 'Back from snooze', tone: 'text-info', art: CLOCK };
      if (placed.why === 'addressed') return running ? { label: 'Wrote to you, still running', tone: 'text-info', art: DOT_IN_ORBIT, spin: true } : { label: 'Wrote to you', tone: 'text-info', art: DOT };
      return { label: 'Needs you', tone: 'text-warning', art: SHIELD };
    default:
      if (running) return { label: 'Running', tone: 'text-accent', art: ORBIT, spin: true };
      return unknown ? { label: 'Open elsewhere, its state not known', tone: 'text-fg-faint', art: BROKEN_RING } : { label: 'Open, nothing running', tone: 'text-fg-faint', art: RING };
  }
}

function useDrawn(listing: Listing): { glyph: Glyph } | Drawn {
  const { id, placed } = listing;
  const record = useWhileShown(sessionsStore, (s) => s.records.get(id));
  const pending = useWhileShown(attentionStore, (s) => selectPendingOf(s, id));
  const word = useWhileShown(sessionsStore, (s) => s.listed.get(id)?.state);
  const back = useMessageBack(id);
  const terminal = useWhileShown(sessionsStore, (s) => s.listed.get(id)?.lane === 'A');
  const unheard = useMachines((s) => heardLast(s.machines.get(machineOf(id)), terminal ? 'sminos' : 'chats'));
  const away = useShownOffline(id) || unheard;
  if (placed.why === 'blocked' && pending.length > 0) {
    const glyph = record !== undefined ? glyphFor(record, null, pending) : listedGlyph({ state: word ?? 'waiting' }, pending);
    if (glyph.tone !== 'faint' && glyph.char !== '⌁') return { glyph };
  }
  if (back && placed.why !== 'blocked' && placed.why !== 'error') return { label: MESSAGE_BACK.label, tone: 'text-warning', art: SHIELD }; // RW6
  const shown = drawn(listing);
  // RW5: nobody knows that it runs now, so its ring stands still
  return !away || shown.spin !== true ? shown : { ...shown, spin: false, label: `${shown.label} ${LAST_HEARD}`, ...(shown.tone === 'text-accent' && { tone: 'text-fg-faint' }) };
}

/** The mark in words, for a row's name and a session's status line. */
export function usePlaceWord(listing: Listing): string {
  const shown = useDrawn(listing);
  return 'glyph' in shown ? shown.glyph.label : shown.label;
}

/** `quiet`: what runs has the faint ink, where so many rows run that the accent would be the first thing seen. */
export function PlaceMark({ listing, quiet = false, className = '' }: { listing: Listing; quiet?: boolean; className?: string }) {
  const shown = useDrawn(listing);
  if ('glyph' in shown) return <GlyphMark glyph={{ ...shown.glyph, pulse: false }} className={`w-4 shrink-0 ${className}`} />;
  const { label, tone, art, spin } = shown;
  return (
    <span role="img" aria-label={label} className={`inline-grid w-4 shrink-0 place-items-center ${quiet && tone === 'text-accent' ? 'text-fg-faint' : tone} ${className}`}>
      {spin === true ? <Turning className="size-3.5"><Mark className="size-3.5">{art}</Mark></Turning> : <Mark className="size-3.5">{art}</Mark>}
    </span>
  );
}
