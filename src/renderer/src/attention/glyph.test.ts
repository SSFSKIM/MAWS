import { describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { digest, item, record, remoteRow } from '../../../../test/support/builders';
import { OTHER_MACHINE } from '../../../../test/support/machine';
import type { ListedSession } from '../stores/sessions';
import { glyphFor, listedGlyph } from './glyph';

const at = '2026-09-28T10:00:00Z';

describe('session glyphs', () => {
  it('follows the precedence table', () => {
    const r = record('s');
    const cases: [Parameters<typeof glyphFor>, { char: string; tone: string; label: string; pulse: boolean }][] = [
      [[record('s', { holder: { kind: 'terminal', pid: 7 } }), digest('s', { phase: 'foreign' }), []], { char: '⌁', tone: 'info', label: 'Live in terminal', pulse: false }],
      [[record('s', { holder: { kind: 'background_job', pid: null, jobId: 'j' } }), null, []], { char: '⌁', tone: 'info', label: 'Live as background job', pulse: false }],
      // W7: contested (MAWS runs it, a foreign process resumed it too), above any pending item
      [[record('s', { holder: { kind: 'self', contestedBy: { kind: 'terminal', pid: 7 } } }), digest('s', { phase: 'working' }), [item('s', 'question', at)]], { char: '⇄', tone: 'warning', label: 'Contested: also live in terminal', pulse: false }],
      // P2-C (M6): the owner channel's question and must-read, after the blocking question and before the plan review
      [[r, digest('s'), [item('s', 'async_input', at), item('s', 'question', at)]], { char: '?', tone: 'warning', label: 'Question', pulse: false }],
      [[r, digest('s', { phase: 'working' }), [item('s', 'plan', at), item('s', 'essential_unread', at), item('s', 'async_input', at)]], { char: '?', tone: 'info', label: 'Question waiting', pulse: false }],
      [[r, digest('s', { phase: 'working' }), [item('s', 'plan', at), item('s', 'essential_unread', at)]], { char: '◆', tone: 'accent', label: 'Must read', pulse: false }],
      [[r, digest('s'), [item('s', 'plan', at), item('s', 'permission', at)]], { char: '◇', tone: 'info', label: 'Plan review', pulse: false }],
      [[r, digest('s'), [item('s', 'error', at)]], { char: '!', tone: 'danger', label: 'Needs you: error', pulse: false }],
      [[r, digest('s', { phase: 'waiting' }), [item('s', 'permission', at)]], { char: '◐', tone: 'warning', label: 'Needs approval', pulse: false }],
      [[r, digest('s', { phase: 'working' }), []], { char: '●', tone: 'accent', label: 'Working', pulse: true }],
      [[r, digest('s', { phase: 'failed' }), []], { char: '✕', tone: 'danger', label: 'Failed', pulse: false }],
      [[r, digest('s', { phase: 'exited' }), []], { char: '✓', tone: 'faint', label: 'Done', pulse: false }],
      [[record('s', { unread: true }), digest('s'), []], { char: '●', tone: 'faint', label: 'Idle, unread', pulse: false }],
      [[r, digest('s'), []], { char: '○', tone: 'faint', label: 'Idle', pulse: false }],
    ];
    for (const [args, glyph] of cases) expect(glyphFor(...args), glyph.label).toEqual(glyph);
  });

  // P5 O9 M6 (the owner's Q1): a terminal session MAWS drives through its bridge reads like any MAWS session; its open
  // items win over the holder glyph, which stays for one with no live bridge (its digest `foreign`)
  it('reads a bridged terminal session’s open items and live phase, and the holder glyph only without a live bridge', () => {
    const foreign = record('s', { holder: { kind: 'terminal', pid: 7135 } });
    expect(glyphFor(foreign, digest('s', { phase: 'waiting' }), [item('s', 'permission', at)]).label).toBe('Needs approval');
    expect(glyphFor(foreign, digest('s', { phase: 'waiting' }), [item('s', 'question', at)]).label).toBe('Question');
    expect(glyphFor(foreign, digest('s', { phase: 'working' }), [])).toEqual({ char: '●', tone: 'accent', label: 'Working', pulse: true });
    expect(glyphFor(foreign, digest('s', { phase: 'idle' }), []).label).toBe('Idle');
    expect(glyphFor(foreign, digest('s', { phase: 'foreign' }), []).char).toBe('⌁');
    expect(glyphFor(foreign, null, []).char).toBe('⌁');
    expect(glyphFor(record('s', { holder: { kind: 'background_job', pid: 8, jobId: 'abcd' } }), digest('s', { phase: 'working' }), []).label).toBe('Working');
  });

  it('reads as working in the background while what the turn left goes on, whoever runs the session, its open items first', () => {
    for (const holder of [{ kind: 'self' }, { kind: 'terminal', pid: 42 }] as const) {
      const left = digest('s', { phase: 'idle', background: { waiting: 1 } });
      expect(glyphFor(record('s', { holder, unread: true }), left, [])).toEqual({ char: '●', tone: 'accent', label: 'Working in the background', pulse: true });
      expect(glyphFor(record('s', { holder }), left, [item('s', 'question', '2026-12-22T10:00:00Z')]).label).toBe('Question');
      expect(glyphFor(record('s', { holder }), digest('s', { phase: 'idle' }), []).label).toBe('Idle');
    }
  });

  it('ignores a held peer message and closed items when choosing the glyph', () => {
    expect(glyphFor(record('s'), digest('s'), [item('s', 'held_peer_message', at)]).label).toBe('Idle');
    expect(glyphFor(record('s'), digest('s'), [item('s', 'question', at, { state: 'confirmed' })]).label).toBe('Idle');
  });
});

// P5 O7 M6: a listed session's machine feed holds its open items; they say what it waits for over the listing's word.
describe('listed glyphs', () => {
  it('reads the open actionable items first, then the listing’s state', () => {
    expect(listedGlyph({ state: 'busy' }, [item('b', 'question', '2026-09-28T10:00:00Z')]).label).toBe('Question');
    expect(listedGlyph({ state: 'idle' }, [item('b', 'permission', '2026-09-28T10:00:00Z')]).label).toBe('Needs approval');
    expect(listedGlyph({ state: 'busy' }, [item('b', 'permission', '2026-09-28T10:00:00Z', { state: 'retired' }), item('b', 'held_peer_message', '2026-09-28T10:00:00Z')]).label).toBe('Working');
    expect(listedGlyph({ state: 'waiting' }).label).toBe('Needs you');
  });
});

// P5 O7 M10 (a busy remote session's state): another machine's lane B record has no digest; its listing says its state,
// drawn as the listed row draws it, under the same open items, the holder glyphs and the digest where there is one.
describe('a record read by its listing', () => {
  const lane = (state: string, over: Partial<ListedSession> = {}): ListedSession => ({ ...remoteRow(OTHER_MACHINE, 'b', { state }), appId: 'b' as AppSessionId, ...over });
  const r = record('b');
  it('draws the listing’s word with no digest, as the listed row does, and an unread idle one "Idle, unread"', () => {
    for (const state of ['busy', 'waiting', 'failed', 'done', 'stopped', 'retired', 'idle', 'something-new']) expect(glyphFor(r, null, [], lane(state))).toEqual(listedGlyph({ state }));
    expect(glyphFor({ ...r, unread: true }, null, [], lane('idle')).label).toBe('Idle, unread');
    expect(glyphFor({ ...r, unread: true }, null, [], lane('busy')).label).toBe('Working');
  });
  it('keeps the open items first, the holder glyphs, and the digest wherever there is one; a lane A listing says nothing', () => {
    expect(glyphFor(r, null, [item('b', 'permission', at)], lane('busy')).label).toBe('Needs approval');
    expect(glyphFor(record('b', { holder: { kind: 'terminal', pid: 7 } }), null, [], lane('busy')).label).toBe('Live in terminal');
    expect(glyphFor(record('b', { holder: { kind: 'self', contestedBy: { kind: 'terminal', pid: 7 } } }), null, [], lane('busy')).label).toBe('Contested: also live in terminal');
    expect(glyphFor(r, digest('b', { phase: 'idle' }), [], lane('busy')).label).toBe('Idle');
    expect(glyphFor(r, null, [], lane('busy', { lane: 'A' })).label).toBe('Idle');
    expect(glyphFor(r, null, [], undefined).label).toBe('Idle');
  });
});

// RW10 G3: another machine's session with no record here, with what its machine told of it.
describe('a listed session its machine tells of', () => {
  it('has the glyph a session here has, whatever its listing says meanwhile', () => {
    for (const over of [{ phase: 'working' }, { phase: 'failed' }, { phase: 'exited' }, { phase: 'idle' }, { phase: 'idle', background: { waiting: 1 } }] as const) {
      for (const unread of [true, false]) {
        const told = digest('s', over);
        for (const state of ['busy', 'waiting', 'idle', 'something-new']) expect(listedGlyph({ state }, [], told, unread)).toEqual(glyphFor(record('s', { unread }), told, []));
      }
    }
    expect(listedGlyph({ state: 'waiting' }, [], digest('s', { phase: 'waiting' })).label, 'a request this person can’t see').toBe('Needs you');
    expect(listedGlyph({ state: 'busy' }, [], digest('s', { phase: 'foreign' })).label, 'a terminal that tells nothing of its turns').toBe('Working');
  });
  it('says that its state is not known for a word nobody here knows', () => {
    expect(listedGlyph({ state: 'something-new' })).toMatchObject({ char: '◌', label: 'State not known' });
  });
});

// UC-1 (A17): an answered request waits nowhere, so a session whose permission was answered reads as what it is now.
describe('an answered request', () => {
  it('leaves the glyph of a row, a tab and a status to the session’s own state, not "Needs approval"', () => {
    const answered = item('s', 'permission', at, { state: 'delivered' });
    expect(glyphFor(record('s'), digest('s', { phase: 'working' }), [answered]).label).toBe('Working');
    expect(listedGlyph({ state: 'busy' }, [answered]).label).toBe('Working');
  });
});

// The question sheet's C3 look wave (L5, the composite's writer, 2026-11-27): the session's glyph on its row, tab and
// card is calm when all it waits for is sheet questions, and the other item's glyph as soon as anything else waits
describe('a session waiting on sheet questions', () => {
  const asked = (question: string) => item('s', 'async_input', at, { id: `sheet:5eed0000-0000-4000-8000-000000000042:${question}` as never });
  it('reads the other item’s glyph, in its tone, beside anything else', () => {
    expect(glyphFor(record('s'), null, [asked('q1'), item('s', 'permission', at)])).toMatchObject({ tone: 'warning', label: 'Needs approval' });
    expect(listedGlyph({ state: 'busy' }, [asked('q1'), item('s', 'permission', at)])).toMatchObject({ tone: 'warning', label: 'Needs approval' });
  });
});

// The Task Board's B3 (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md Q11, N4 to N6): a session with an
// open blocking task reads the task's mark where its glyph stands, pulsing while it works; a request inside the session
// keeps the glyph while it waits; a sheet question beside a task gives the task's mark
describe('a session that holds an open blocking task', () => {
  const task = (id: string) => item('s', 'async_input', at, { id: `board:${id}` as never });
  const lifted = (id: string) => item('s', 'async_input', at, { id: `machine-ref-0000000001/board:${id}` as never });
  const asked = (question: string) => item('s', 'async_input', at, { id: `sheet:5eed0000-0000-4000-8000-000000000042:${question}` as never });
  const MARK = { char: '□', tone: 'warning', label: 'Task for you' };

  it('reads the task’s mark alone, bare or lifted, pulsing while working or starting and at rest when idle, stopped or with no digest', () => {
    expect(glyphFor(record('s'), digest('s', { phase: 'working' }), [task('t1')])).toEqual({ ...MARK, pulse: true });
    expect(glyphFor(record('s'), digest('s', { phase: 'starting' }), [lifted('t1')])).toEqual({ ...MARK, pulse: true });
    for (const phase of ['idle', 'exited', 'waiting'] as const) expect(glyphFor(record('s'), digest('s', { phase }), [task('t1')]), phase).toEqual({ ...MARK, pulse: false });
    expect(glyphFor(record('s'), null, [task('t1'), task('t4')])).toEqual({ ...MARK, pulse: false });
    expect(glyphFor(record('s', { holder: { kind: 'terminal', pid: 7 } }), null, [task('t1')]), 'a terminal session held with no bridge').toEqual({ ...MARK, pulse: false });
  });

  it('reads the other request’s glyph while one waits beside it: a permission prompt, a question, a plan, an error', () => {
    const r = record('s');
    expect(glyphFor(r, digest('s', { phase: 'working' }), [task('t1'), item('s', 'permission', at)]).label).toBe('Needs approval');
    expect(glyphFor(r, digest('s'), [task('t1'), item('s', 'question', at)]).label).toBe('Question');
    expect(glyphFor(r, digest('s'), [task('t1'), item('s', 'plan', at)]).label).toBe('Plan review');
    expect(glyphFor(r, digest('s'), [task('t1'), item('s', 'error', at)]).label).toBe('Needs you: error');
    expect(glyphFor(r, digest('s'), [task('t1'), item('s', 'async_input', at)]).label, 'the owner channel’s question').toBe('Question waiting');
  });

  it('reads the task’s mark beside sheet questions, and the calm sheet glyph once the task is gone', () => {
    expect(glyphFor(record('s'), null, [asked('q1'), task('t1')])).toEqual({ ...MARK, pulse: false });
    expect(glyphFor(record('s'), null, [asked('q1')])).toMatchObject({ tone: 'info', label: 'Question waiting' });
  });

  it('as a listed row, pulses while its word is busy', () => {
    expect(listedGlyph({ state: 'busy' }, [task('t1')])).toEqual({ ...MARK, pulse: true });
    expect(listedGlyph({ state: 'idle' }, [task('t1')])).toEqual({ ...MARK, pulse: false });
    expect(listedGlyph({ state: 'busy' }, [task('t1'), item('s', 'permission', at)]).label).toBe('Needs approval');
    expect(listedGlyph({ state: 'busy' }, [asked('q1'), task('t1')]).label).toBe('Task for you');
  });
});
