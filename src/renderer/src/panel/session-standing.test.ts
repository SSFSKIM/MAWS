import { describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { record } from '../../../../test/support/builders';
import { A } from '../test-support/panel';
import { sessionStanding, SESSION_STANDING, type SessionStandingFacts } from './session-standing';

const WORDS = { subject: 'Review', open: 'Open a session to review its changes', none: 'There are no changes to review.' };
const here: SessionStandingFacts = { session: A, record: null, mark: { local: true, name: 'This Mac', offline: false, since: null }, terminal: false, unstarted: false };
const there = { local: false, name: 'studio', offline: false, since: '2026-12-23T05:02:00.000Z' };
const say = (facts: Partial<SessionStandingFacts>) => sessionStanding({ ...here, ...facts }, WORDS);

describe('why there is no folder', () => {
  it('is nothing while there is one', () => expect(say({ record: record(A) })).toBeNull());

  it('tells no session, no folder and details not here yet apart', () => {
    expect(say({ session: null as AppSessionId | null })).toEqual({ kind: 'nothing', title: WORDS.open });
    expect(say({ record: { ...record(A), directory: '', worktree: null } })).toEqual({ kind: 'nothing', title: SESSION_STANDING.noFolder, detail: WORDS.none });
    expect(say({})).toEqual({ kind: 'reading', what: SESSION_STANDING.reading });
    expect(say({ unstarted: true })).toMatchObject({ kind: 'nothing', title: SESSION_STANDING.notStarted });
  });

  it('names the machine: away with when it was seen, or one that sends no folder for a terminal’s session', () => {
    expect(say({ mark: { ...there, offline: true }, terminal: true })).toEqual({ kind: 'away', machine: 'studio', since: there.since, returns: SESSION_STANDING.returns('Review') });
    expect(say({ mark: there, terminal: true })).toEqual({ kind: 'not-offered', title: 'Review can’t be shown for this session on studio', why: SESSION_STANDING.runsInTerminal('studio') });
  });
});
