// RW5: what a view needs whole of events the key holds light (model/cut.ts): brought once it is shown, and what became of
// it while it is not there.
import { useCallback, useEffect, useState } from 'react';
import type { EventId } from '@shared/graph/ids';
import { useTranscriptStore } from '../../stores/transcript';
import { toast } from '../../stores/notices';
import { LARGE } from '../model/copy';
import { lightFrom } from '../model/derive';
import { beginsBefore } from '../model/partly';
import type { TranscriptState } from '../model/reduce';
import type { TurnId } from '../model/rows';
import type { WholeResult } from '../source/types';
import { copyText } from './rows/parts';

export type Bringing = 'loading' | 'failed' | 'too_large';

/** Brings a turn, or these events, whole while `what` is not null. The view reads them from the store's rows, which change as they come. */
export function useWhole(storeKey: string, what: TurnId | readonly EventId[] | null): { state: Bringing; retry: () => void } {
  const key = what === null || typeof what === 'string' ? what : what.join(' ');
  const [asked, setAsked] = useState(0);
  const [ended, setEnded] = useState<{ key: string | null; outcome: Bringing } | null>(null);
  useEffect(() => {
    if (what === null) return;
    let shown = true;
    void useTranscriptStore.getState().bringWhole(storeKey, what).then((outcome) => {
      if (shown && outcome !== 'whole') setEnded({ key, outcome: outcome === 'too_large' ? outcome : 'failed' });
    });
    return () => void (shown = false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` is what `what` names
  }, [storeKey, key, asked]);
  const retry = useCallback(() => {
    setEnded(null);
    setAsked((count) => count + 1);
  }, []);
  return { state: ended !== null && ended.key === key ? ended.outcome : 'loading', retry };
}

const stateOf = (storeKey: string): TranscriptState | undefined => useTranscriptStore.getState().entries[storeKey]?.state;

/** Brings what the turn's rows wait for: its content and that of all after it, since rows are drawn from the last event not read on. */
export async function bringRows(storeKey: string, turnId: TurnId): Promise<WholeResult> {
  const state = stateOf(storeKey);
  if (state === undefined) return 'whole';
  const begun = await useTranscriptStore.getState().bringTurn(storeKey, turnId); // RW10 G13
  const now = stateOf(storeKey);
  return begun !== 'whole' || now === undefined ? begun : useTranscriptStore.getState().bringWhole(storeKey, lightFrom(now, turnId));
}

// RW10 G13: a turn's own words, its beginning read back to first; not its large calls, which are only said how large they are
async function bringWords(storeKey: string, turnId: TurnId): Promise<WholeResult> {
  const { bringTurn, bringWhole } = useTranscriptStore.getState();
  const begun = await bringTurn(storeKey, turnId);
  const now = stateOf(storeKey);
  return begun !== 'whole' || now === undefined ? begun : bringWhole(storeKey, lightFrom(now, turnId, true).filter((id) => now.cut!.unread.has(id)));
}

/** Copies what `text` reads of the key's state, once the events it reads are whole; says so where they did not come, and then copies nothing. */
export function copyWhole(storeKey: string, what: TurnId | readonly EventId[], text: (state: TranscriptState) => string): void {
  const state = stateOf(storeKey);
  if (state === undefined) return copyText('');
  const light = typeof what === 'string' ? lightFrom(state, what, true).filter((id) => state.cut!.unread.has(id)) : what;
  const partly = typeof what === 'string' && beginsBefore(state, what) !== null;
  if (light.length === 0 && !partly) return copyText(text(state)); // at the press, as ever
  void (partly ? bringWords(storeKey, what) : useTranscriptStore.getState().bringWhole(storeKey, light)).then((outcome) => {
    const now = stateOf(storeKey);
    if (outcome === 'whole' && now !== undefined) copyText(text(now));
    else toast({ level: 'warning', text: LARGE.notCopied, actions: [], dismissible: true });
  });
}
