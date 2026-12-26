// RW5: what a view needs whole of events the key holds light (model/cut.ts): brought once it is shown, and what became of
// it while it is not there.
import { useCallback, useEffect, useState } from 'react';
import type { EventId } from '@shared/graph/ids';
import { useTranscriptStore } from '../../stores/transcript';
import type { TurnId } from '../model/rows';

export type Bringing = 'loading' | 'failed' | 'too_large';

/** Brings a turn, or these events, whole while `what` is not null. The view reads them from the store's rows, which change as they come. */
export function useWhole(storeKey: string, what: TurnId | readonly EventId[] | null): { state: Bringing; retry: () => void } {
  const [state, setState] = useState<Bringing>('loading');
  const key = what === null || typeof what === 'string' ? what : what.join(' ');
  const bring = useCallback(() => {
    if (what === null) return;
    setState('loading');
    void useTranscriptStore.getState().bringWhole(storeKey, what).then((outcome) => {
      if (outcome === 'failed' || outcome === 'too_large') setState(outcome);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` is what `what` names
  }, [storeKey, key]);
  useEffect(bring, [bring]);
  return { state, retry: bring };
}
