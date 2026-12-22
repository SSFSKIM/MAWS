// ⌃Tab and ⌃⇧Tab (session tabs, 2026-12-22): the sessions shown lately, the last one first. The chord opens the list with
// the session before this one marked, every further press moves the mark, and going there happens as the chord's modifier
// is let go; Escape, a press elsewhere or the window losing the keyboard leaves things as they were. A quick press and
// release goes to the session before without drawing the list. Run with nothing held (the menu, the palette, a chord of a
// function key), it goes there at once.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import type { AppSessionId } from '@shared/graph/ids';
import { TabMark, tabName, useTabLabel } from '../main/tab-label';
import { useSessionPlace } from '../main/session-place';
import { SPACE_COPY } from '../shell/copy';
import { useLayout } from '../stores/layout';
import { toRef } from '../stores/layout-model';
import { useSessions } from '../stores/sessions';
import { coverAcknowledged, holdCover } from '../tools/browser/covering';
import { focusShownSpace } from './shell-navigation';
import { useKeyChord } from './useKeyChord';

const DRAWN_AFTER_MS = 140;

interface Switching { sessions: readonly AppSessionId[]; at: number }
const useSwitching = create<{ now: Switching | null }>()(() => ({ now: null }));

// The sessions shown, the last first: this run's and the one before it, as far as each is still known.
function recentSessions(): AppSessionId[] {
  const { shown, recent } = useLayout.getState();
  const { records, listed, unstarted } = useSessions.getState();
  const known = recent.filter((id) => id !== shown && (records.has(id) || listed.has(id) || unstarted.has(id)));
  return shown === null ? known : [shown, ...known];
}

function moved(sessions: readonly AppSessionId[], from: number, delta: 1 | -1): Switching {
  return { sessions, at: (from + delta + sessions.length) % sessions.length };
}

function go(to: AppSessionId): void {
  useLayout.getState().goTo(to);
  requestAnimationFrame(focusShownSpace);
}

/** `held`: a modifier of the chord is down, so the list waits for its release. */
export function stepRecent(delta: 1 | -1, held = false): void {
  const { now } = useSwitching.getState();
  if (now !== null) return useSwitching.setState({ now: moved(now.sessions, now.at, delta) });
  const sessions = recentSessions();
  // with no session shown the first of the list is already another one
  const next = moved(sessions, useLayout.getState().shown === null && delta === 1 ? -1 : 0, delta);
  const to = sessions[next.at];
  if (to === undefined || to === useLayout.getState().shown) return;
  if (held) useSwitching.setState({ now: next });
  else go(to);
}

function commit(): void {
  const { now } = useSwitching.getState();
  useSwitching.setState({ now: null });
  const to = now?.sessions[now.at];
  if (to !== undefined && to !== useLayout.getState().shown) go(to);
}
const cancel = () => useSwitching.setState({ now: null });

const modified = (event: KeyboardEvent) => event.ctrlKey || event.altKey || event.metaKey;

export function RecentSwitcher() {
  const held = useRef(false);
  // Whatever holds the keyboard, a terminal or the message box among them: the chord is nobody's text.
  const claims = (event: KeyboardEvent) => {
    held.current = modified(event);
    return true;
  };
  useKeyChord('tab.next', () => stepRecent(1, held.current), { claims });
  useKeyChord('tab.previous', () => stepRecent(-1, held.current), { claims });
  const now = useSwitching((s) => s.now);
  const open = now !== null;
  const [drawn, setDrawn] = useState(false);
  useEffect(() => {
    if (!open) return;
    // A web page is drawn over the whole window, so the list asks for the window's cover, and is drawn once main has it.
    let ended = false;
    let uncover: (() => void) | null = null;
    const timer = setTimeout(() => {
      uncover = holdCover();
      void coverAcknowledged().then(() => !ended && setDrawn(true));
    }, DRAWN_AFTER_MS);
    const up = (event: KeyboardEvent) => !modified(event) && commit();
    const down = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      cancel();
    };
    window.addEventListener('keyup', up, true);
    window.addEventListener('keydown', down, true);
    window.addEventListener('pointerdown', cancel, true);
    window.addEventListener('blur', cancel);
    return () => {
      ended = true;
      clearTimeout(timer);
      uncover?.();
      setDrawn(false);
      window.removeEventListener('keyup', up, true);
      window.removeEventListener('keydown', down, true);
      window.removeEventListener('pointerdown', cancel, true);
      window.removeEventListener('blur', cancel);
    };
  }, [open]);
  if (now === null) return null;
  return (
    <div className="pointer-events-none absolute inset-0 z-50 flex items-start justify-center pt-[18vh]">
      <div role="listbox" aria-label={SPACE_COPY.recent} data-recent-switcher className={`flex max-h-[60vh] w-88 flex-col overflow-y-auto rounded-lg border border-border-strong bg-bg-overlay p-1.5 text-ui text-fg shadow-float ${drawn ? '' : 'invisible'}`}>
        {now.sessions.map((session, index) => <Row key={session} session={session} selected={index === now.at} />)}
      </div>
      {/* The keyboard stays where it was, so the marked session is said here. */}
      <Announced session={now.sessions[now.at]!} />
    </div>
  );
}

const chatOf = (session: AppSessionId) => toRef({ kind: 'session', appSessionId: session });

function Row({ session, selected }: { session: AppSessionId; selected: boolean }) {
  const place = useSessionPlace(session);
  const label = useTabLabel(chatOf(session));
  const row = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (selected) row.current?.scrollIntoView?.({ block: 'nearest' });
  }, [selected]);
  return (
    <div ref={row} role="option" aria-selected={selected} className={`flex h-8 shrink-0 items-center gap-2 rounded-sm px-2 ${selected ? 'bg-bg-active' : ''}`}>
      <TabMark label={label} />
      <span className="min-w-0 truncate">{tabName(label)}</span>
      {place !== null && <span className="ml-auto shrink-0 truncate pl-3 text-ui-sm text-fg-muted">{place}</span>}
    </div>
  );
}

function Announced({ session }: { session: AppSessionId }) {
  return <span role="status" className="sr-only">{useTabLabel(chatOf(session)).title}</span>;
}
