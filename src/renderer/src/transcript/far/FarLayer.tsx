// The place of a far window in its tab (RW10 P3): over the session's own transcript, which stays mounted under it, out of
// sight and out of reach, goes on hearing its session and keeps its reader's place. A tab with no far window follows one
// key of one small store and nothing else.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { FarView } from '../lazy';
import { FindBeyondProvider } from '../view/find-beyond';
import { beyondOf } from './beyond';
import { FAR, noPlaceWords } from './copy';
import { nameOfMachine, stopGoing } from './go';
import { setFar, useFar, type FarTab } from './store';

const BUTTON = 'shrink-0 rounded-sm border border-border px-2 py-0.5 text-ui-sm text-fg outline-accent hover:bg-bg-hover focus-visible:outline-2';
const GRACE_MS = 300; // an ordinary ask is over by then, and says nothing

/** What the way to a place says, where the person is: that it is on its way, or what became of it. */
export function PlaceBar({ tab, going, said }: { tab: string } & Pick<FarTab, 'going' | 'said'>) {
  const [late, setLate] = useState(false);
  const on = going !== null;
  useEffect(() => {
    if (!on) return;
    const timer = setTimeout(() => setLate(true), GRACE_MS);
    return () => {
      clearTimeout(timer);
      setLate(false);
    };
  }, [on]);
  if (going !== null ? !late : said === null) return null;
  return (
    <div role="status" data-testid="place" data-place={going !== null ? going.is : said!.why} className="absolute inset-x-0 top-0 z-20 flex items-center gap-2 border-b border-border bg-bg px-4 py-1.5 text-ui-sm text-fg-muted">
      <span className="min-w-0 flex-1">{going === null ? noPlaceWords(said!.why, nameOfMachine(said!.machine)) : going.is === 'finding' ? FAR.finding(going.share) : FAR.findingAway(nameOfMachine(going.machine))}</span>
      {going !== null ? (
        <button type="button" className={BUTTON} onClick={() => stopGoing(tab)}>{FAR.cancel}</button>
      ) : (
        <>
          {said!.open !== null && <button type="button" className={BUTTON} onClick={said!.open}>{FAR.open}</button>}
          <button type="button" className={BUTTON} onClick={() => setFar(tab, { said: null })}>{FAR.dismiss}</button>
        </>
      )}
    </div>
  );
}

export function WithFar({ tab, children }: { tab: AppSessionId; children: ReactNode }) {
  const far = useFar((state) => state.tabs[tab]);
  const covered = far !== undefined && far.open !== null;
  const present = useRef<HTMLDivElement>(null);
  const was = useRef(covered);
  const beyond = useMemo(() => beyondOf(tab, null), [tab]);
  // Back in the present with the focus nowhere (it was in the window): the keyboard is the conversation's again
  useEffect(() => {
    if (was.current && !covered && (document.activeElement === null || document.activeElement === document.body)) present.current?.focus({ preventScroll: true });
    was.current = covered;
  }, [covered]);
  return (
    <div className="relative h-full">
      <div ref={present} tabIndex={-1} data-present="" inert={covered} className={`h-full outline-none ${covered ? 'invisible' : ''}`}><FindBeyondProvider value={beyond}>{children}</FindBeyondProvider></div>
      {far !== undefined && far.open !== null && <FarView tab={tab} session={tab} />}
      {far !== undefined && <PlaceBar tab={tab} going={far.going} said={far.said} />}
    </div>
  );
}
