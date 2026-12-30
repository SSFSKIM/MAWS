// Find past what a transcript has loaded (RW10 P7): what the pane's own find asks of the one who knows where the rest of
// the conversation is (`far/find.ts`), and how a search that went on in another transcript hands the bar to it. A
// transcript shown anywhere but in a session's tab has none, and its find searches what is loaded.
import { createContext, useContext } from 'react';
import type { CellId, RowId, TurnId } from '../model/rows';

export type FindDirection = 'earlier' | 'later';
/**
 * `there`: a match was gone to, in this transcript's place or over it, and its own bar has it. `unserved`: the machine
 * can't look; what lies between is loaded instead. `stopped`: nobody waits for it any more.
 */
export type FoundBeyond = 'there' | 'none' | 'unserved' | 'stopped' | { away: string };

export interface FindBeyond {
  /** Whether a step past the last match goes on there. The present's, which holds the newest, starts over at its first. */
  onward: boolean;
  /** `told` hears the share of the conversation searched. Ends by not asking on, once `ended` is aborted. */
  search(words: string, direction: FindDirection, told: (share: number) => void, ended: AbortSignal): Promise<FoundBeyond>;
}

const Beyond = createContext<FindBeyond | null>(null);
export const FindBeyondProvider = Beyond.Provider;
export const useFindBeyond = (): FindBeyond | null => useContext(Beyond);

/** Where a match is drawn: its row, the part of it, and which of the part's matches. */
export interface DrawnMatch {
  row: RowId;
  scope: string;
  nth: number;
  target: RowId | CellId; // what is gone to for it
  turnId: TurnId | null; // null: between the turns
}
/** A search that comes to a transcript: its bar opens with the words at that match. `keyboard`: the field had it. */
export interface FindArrival { words: string; at: DrawnMatch; keyboard: boolean }

const hosts = new Map<string, (arrival: FindArrival) => void>();
const coming = new Map<string, FindArrival>(); // to a transcript not mounted yet

export function arriveByFind(storeKey: string, arrival: FindArrival): void {
  const host = hosts.get(storeKey);
  if (host === undefined) coming.set(storeKey, arrival);
  else host(arrival);
}
export function onFindArrival(storeKey: string, host: (arrival: FindArrival) => void): () => void {
  hosts.set(storeKey, host);
  const arrival = coming.get(storeKey);
  coming.delete(storeKey);
  if (arrival !== undefined) host(arrival);
  return () => {
    if (hosts.get(storeKey) === host) hosts.delete(storeKey);
  };
}
