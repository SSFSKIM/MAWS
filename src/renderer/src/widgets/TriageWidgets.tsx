// `/complete`, `/snooze [time]` and `/archive` in the composer (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md,
// "Commands"): the app's own acts on the session, whoever holds it. They start no turn and reach no model, and there is
// nothing to draw: typed with words or picked from the palette they act, and a toast says what was done, with Undo. A
// time that cannot be read changes nothing and is answered with examples. In a terminal the first two come from
// mods/maws-triage, which answers alike.
import { useLayoutEffect, useRef } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { parseWhen, unreadableWhen } from '@shared/triage/when';
import { toast } from '../stores/notices';
import { archive, complete, snooze } from '../triage/acts';
import { inputOf } from '../triage/places';
import type { TypedApply } from './typed';

export const NOTHING_CHANGED = {
  completeTakesNothing: '/complete takes nothing after it. Nothing changed.',
  archiveTakesNothing: '/archive takes nothing after it. Nothing changed.',
  notStarted: 'This chat has not started, so there is nothing to put away.',
  time: (text: string) => `${unreadableWhen(text)} Nothing changed.`,
} as const;
const say = (text: string) => void toast({ level: 'info', text, actions: [], dismissible: true });

function runComplete(id: AppSessionId, args: string): void {
  if (inputOf(id) === null) say(NOTHING_CHANGED.notStarted);
  else if (args.trim() !== '') say(NOTHING_CHANGED.completeTakesNothing);
  else void complete(id);
}
function runSnooze(id: AppSessionId, args: string): void {
  const when = parseWhen(args, Date.now());
  if (inputOf(id) === null) say(NOTHING_CHANGED.notStarted);
  else if (!when.ok) say(NOTHING_CHANGED.time(args));
  else void snooze(id, when.until === null ? null : Date.parse(when.until));
}
function runArchive(id: AppSessionId, args: string): void {
  if (inputOf(id) === null) say(NOTHING_CHANGED.notStarted);
  else if (args.trim() !== '') say(NOTHING_CHANGED.archiveTakesNothing);
  else void archive(id);
}

const typed = (run: typeof runComplete): TypedApply => async (id, args, tooLate) => {
  if (tooLate?.aborted === true) return false;
  run(id, args);
  return true;
};
export const applyComplete = typed(runComplete);
export const applySnooze = typed(runSnooze);
export const applyArchive = typed(runArchive);

const gesture = (run: typeof runComplete) =>
  function Gesture({ appSessionId, args, close }: { appSessionId: AppSessionId; args: string; close(): void }) {
    const started = useRef(false);
    useLayoutEffect(() => {
      if (started.current) return;
      started.current = true;
      close();
      run(appSessionId, args);
    });
    return null;
  };
export const CompleteWidget = gesture(runComplete);
export const SnoozeWidget = gesture(runSnooze);
export const ArchiveWidget = gesture(runArchive);
