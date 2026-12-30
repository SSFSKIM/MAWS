import { describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { LinkPhase } from '@shared/ipc/remote-unavailable';
import { record } from '../../../../test/support/builders';
import { SUMMARY_COPY } from './copy';
import { A } from '../test-support/panel';
import { sessionStanding, SESSION_STANDING, type SessionStandingFacts } from './session-standing';

const WORDS = { subject: 'Review', open: 'Open a session to review its changes', none: 'There are no changes to review.' };
const here: SessionStandingFacts = { session: A, record: null, mark: { local: true, name: 'This Mac', offline: false, since: null, phase: 'up', words: null }, terminal: null, unstarted: false };
const there = { local: false, name: 'studio', offline: false, since: '2026-12-23T05:02:00.000Z', phase: 'up' as LinkPhase, words: null };
const say = (facts: Partial<SessionStandingFacts>) => sessionStanding({ ...here, ...facts }, WORDS);

describe('why there is no folder', () => {
  it('tells no session, no folder and details not here yet apart', () => {
    expect(say({ session: null as AppSessionId | null })).toEqual({ kind: 'nothing', title: WORDS.open });
    expect(say({ record: { ...record(A), directory: '', worktree: null } })).toEqual({ kind: 'nothing', title: SESSION_STANDING.noFolder, detail: WORDS.none });
    expect(say({})).toEqual({ kind: 'reading', what: SESSION_STANDING.reading });
    expect(say({ unstarted: true })).toMatchObject({ kind: 'nothing', title: SESSION_STANDING.notStarted });
  });

  it('names the machine and why it gave no record of a terminal’s session', () => {
    const away = { kind: 'away', machine: 'studio', since: there.since, returns: SESSION_STANDING.returns('Review') };
    expect(say({ mark: { ...there, offline: true, phase: 'offline', words: 'studio doesn’t answer' }, terminal: 'too-old' }), 'away before all else').toEqual({ ...away, words: 'studio doesn’t answer' });
    expect(say({ mark: { ...there, offline: true, phase: 'removed', words: 'This Mac is no longer allowed on studio' } }), 'not waited for').toEqual({ kind: 'nothing', title: 'This Mac is no longer allowed on studio' });
    expect(say({ mark: there, terminal: 'away' })).toEqual(away);
    expect(say({ mark: there, terminal: 'reading' })).toEqual({ kind: 'reading', what: SESSION_STANDING.reading });
    expect(say({ mark: there, terminal: 'too-old' })).toEqual({ kind: 'not-offered', title: SESSION_STANDING.tooOld('Review', 'studio'), why: SUMMARY_COPY.noRecord['too-old']('studio') });
    expect(say({ mark: there, terminal: 'no-access' })).toMatchObject({ kind: 'not-offered', title: SESSION_STANDING.noAccess('Review', 'studio') });
    expect(say({ mark: there, terminal: 'not-known' })).toMatchObject({ kind: 'nothing', title: SESSION_STANDING.notKnown('studio') });
    expect(say({ mark: there, terminal: 'failed' }), 'asked again by itself: no Try again').toMatchObject({ kind: 'failed', retry: null });
    expect(say({ mark: there, terminal: 'held', record: record(A) })).toBeNull();
  });
});
