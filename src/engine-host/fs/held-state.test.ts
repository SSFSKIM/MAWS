import { describe, expect, it } from 'vitest';
import type { JobState, LiveSessionRecord } from '@shared/wire/store';
import { heldState } from './held-state';

const AT = Date.parse('2026-12-22T10:00:00.000Z');
const since = '2026-12-22T10:00:00.000Z';
const registry = (over: Record<string, unknown>) => ({ pid: 1, statusUpdatedAt: AT, ...over }) as LiveSessionRecord;
const job = (over: Record<string, unknown>) => ({ state: 'blocked', sessionId: 's', ...over }) as JobState;

describe('how a session held elsewhere stands', () => {
  it.each([
    ['a turn runs', registry({ status: 'busy' }), null, { state: 'busy', since, what: null }],
    ['a command runs in the background', registry({ status: 'shell' }), null, { state: 'shell', since, what: null }],
    ['a dialog is open', registry({ status: 'waiting', waitingFor: 'input needed' }), null, { state: 'waiting', since, what: 'input needed' }],
    ['the job cannot go on without the person', registry({ status: 'idle' }), job({ tempo: 'blocked', needs: 'the release date' }), { state: 'blocked', since, what: 'the release date' }],
    ['the job runs again, its old words still in the file', registry({ status: 'busy' }), job({ tempo: 'blocked', needs: 'the release date' }), { state: 'busy', since, what: null }],
    ['the job was never given a prompt', registry({ status: 'idle' }), job({ tempo: 'blocked', needs: 'send a prompt to start' }), { state: 'idle', since, what: null }],
    ['the job rests', registry({ status: 'idle' }), job({ state: 'done', tempo: 'idle' }), { state: 'idle', since, what: null }],
    ['an older engine says nothing', registry({ statusUpdatedAt: undefined }), null, { state: 'unknown', since: null, what: null }],
    ['a newer engine says a word this build does not know', registry({ status: 'napping' }), null, { state: 'unknown', since: null, what: null }],
    ['it is on its way to another process', null, job({ tempo: 'blocked', needs: 'x' }), { state: 'unknown', since: null, what: null }],
  ])('%s', (_, record, state, expected) => expect(heldState(record, state)).toEqual(expected));
});
