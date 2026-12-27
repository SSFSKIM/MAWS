// RW5 (docs/doperpowers/specs/2026-12-24-rw5-current-view-design.md, "What a person is shown"): a launch that opened
// light is drawn from the first row whose events are whole, and above it stands "Loading earlier work", as a row of the
// list, so it scrolls with what it stands above. The view places it after every other projection of its rows; it is never
// derived, never in the store's rows.
import { useStore } from 'zustand';
import type { Row, RowId } from '../model/rows';
import type { TranscriptSource } from '../source/types';
import { NO_PAGES } from './source-pages';

export const EARLIER_ROW = 'activity:earlier' as RowId;

/** The line above the first row: null for none, else why the last read of the work before it failed, empty while none has. */
export const useEarlier = (source: TranscriptSource): string | null => useStore((source.older ?? NO_PAGES).state, (state) => (state.unread === true ? (state.olderFailed ?? '') : null));

export function earlierRow(rows: readonly Row[], failed: string): readonly Row[] {
  return [{ id: EARLIER_ROW, turnId: null, at: rows[0]?.at ?? new Date(0).toISOString(), kind: 'activity', activity: 'earlier', failed: failed || null }, ...rows];
}
