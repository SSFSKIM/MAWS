// The table of docs/doperpowers/specs/2026-12-27-fleet-page-design.md, "Acts": what a drop does to a session's channels.
import { expect, it } from 'vitest';
import { changesOf } from './lines';

it.each<[string, string[], string[] | null, string[] | null, string[], string[]]>([
  ['into a team from none: those of the lead it is not in', ['own'], null, ['atlas', 'own'], ['atlas'], []],
  ['between teams: leaves the old lead’s that the new is not in, and keeps the one they share', ['shared', 'old', 'own'], ['shared', 'old'], ['shared', 'new'], ['new'], ['old']],
  ['out of a team: those it shared with the lead, never one of its own', ['atlas', 'own'], ['atlas', 'elsewhere'], null, [], ['atlas']],
  ['to another block from no team: none', ['own'], null, null, [], []],
  ['into a team whose channel it is in already: nothing to join', ['atlas'], null, ['atlas'], [], []],
])('%s', (_, now, from, to, join, leave) => expect(changesOf(now, from, to)).toEqual({ join, leave }));
