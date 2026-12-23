// What Session info does not know of a session, said once and in words (the right sidebar's design, 2026-12-23: never a
// bare dash). The sections keep their unknown rows (`model.ts`, a value of `INFO.none`); here they leave the sections and
// their names go into one line that says why nothing is known: a terminal or a job runs the session and reports none of
// it, MAWS never saw it run, its engine is at rest, or it has not reported them yet. Pure.
import type { SessionRecord } from '@shared/graph/session';
import type { ObservedFactsAnswer } from '@shared/engine/observed-facts';
import { INFO } from './copy';
import type { InfoRow, InfoSection } from './model';

export type UnknownWhy = keyof typeof INFO.unknown;

interface Facts {
  record: SessionRecord;
  live: boolean; // a process MAWS runs is ready, or its first launch is under way
  driven: boolean; // a terminal's session, driven through its bridge
  observed: { facts: ObservedFactsAnswer | null; loading: boolean; failed: boolean }; // what the engine last reported, read with none live
}

/** Why a value is missing. */
export function whyUnknown({ record, live, driven, observed }: Facts): UnknownWhy {
  if (observed.loading) return 'waiting';
  if (driven || record.holder.kind === 'terminal') return 'terminal';
  if (record.holder.kind === 'background_job') return 'job';
  if (live) return 'waiting';
  if (observed.failed) return 'failed';
  return observed.facts === null || observed.facts.launches.length === 0 ? 'neverRun' : 'resting'; // no launch: its transcript's facts alone
}

const nameOf = (row: InfoRow): string => INFO.unknownNames[row.label] ?? `${row.label.charAt(0).toLowerCase()}${row.label.slice(1)}`;

/**
 * The sections with what is known, and the names of the rest. While the first answers of the reads are out (`reading`)
 * every row keeps its place; after them a row with an action keeps its own, but where a terminal or a job runs the
 * session, whose reads never answer here.
 */
export function withoutUnknown(sections: readonly InfoSection[], why: UnknownWhy, reading: boolean): { sections: InfoSection[]; unknown: string[] } {
  const unknown: string[] = [];
  const known = sections.map((section) => ({
    ...section,
    rows: section.rows.flatMap((row): InfoRow[] => {
      if (row.value !== INFO.none) return [row];
      if (reading) return [{ ...row, value: INFO.reading }];
      if (row.action !== undefined && why !== 'terminal' && why !== 'job') return [{ ...row, value: INFO.unread }];
      unknown.push(nameOf(row));
      return [];
    }),
  }));
  return { sections: known.filter((section) => section.rows.length > 0), unknown };
}
