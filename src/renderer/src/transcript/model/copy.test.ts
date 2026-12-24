import type { BrowserActivity } from '@shared/browser/activity'; // E13
import { describe, expect, it } from 'vitest';
import type { CellId, TurnOutcome } from './rows';
import { askStateWhy, browserActivityLine, dividerCopy, dividerHead, lineCountsCopy, turnSummaryCopy } from './copy';

const cell = (id: string) => id as CellId;
const line = (input: Partial<Parameters<typeof dividerCopy>[0]> & Pick<Parameters<typeof dividerCopy>[0], 'state' | 'durationMs'>) =>
  dividerCopy({ origin: 'human', denied: 0, autoDenied: 0, ...input });
const outcome = (partial: Partial<TurnOutcome>): TurnOutcome => ({ pulls: [], failed: [], ...partial });
const failure = (words: string) => ({ cell: cell(words), words, reason: null });
const NO_SAFEGUARD = { reviewed: 0, flagged: 0, notEvaluated: 0 };

describe('divider and summary copy', () => {
  // The word cut (T1, ruled; the architect's narrowing): no finished turn says it worked; a person's reads its duration
  // alone, the engine's and a peer's say who opened it (`Continued · 5s`, `Peer session · 5s`), and You stopped, Ended
  // for your message and Failed keep their words
  it('reads the duration alone, Continued ·, Peer session ·, You stopped, Ended for your message and Failed', () => {
    expect(line({ state: 'completed', durationMs: 5_000 })).toBe('5s');
    expect(line({ state: 'completed', origin: 'engine', durationMs: 5_000 })).toBe('Continued · 5s');
    expect(line({ state: 'completed', origin: 'peer', durationMs: 5_000 })).toBe('Peer session · 5s');
    expect(line({ state: 'stopped', durationMs: 5_000 })).toBe('You stopped after 5s');
    expect(line({ state: 'stopped', cause: 'message', durationMs: 13_000 })).toBe('Ended for your message after 13s'); // UX wave U4a (Interfaces B)
    expect(line({ state: 'failed', durationMs: 5_000 })).toBe('Failed after 5s');
    expect(dividerHead({ state: 'completed', origin: 'human', durationMs: 5_000 })).toBe('5s');
  });

  // Tool rows (spec 2026-12-23, binding 10): what came of the turn, each part left out where it is empty
  it('reads what came of the turn after its time: files with their lines, tests, pull requests, what still fails, what was denied', () => {
    expect(line({
      state: 'completed', durationMs: 134_000, files: [{ added: 30, removed: 5 }, { added: 3, removed: 0 }], denied: 1, autoDenied: 2,
      outcome: outcome({ tests: { passed: 1412, failed: 0 }, pulls: [{ name: 'PR 7', state: 'open' }, { name: 'PR 6', state: 'merged' }], failed: [failure('signing the release build failed')] }),
    })).toBe('2m 14s · 2 files +33 −5 · 1,412 tests passed · PR 7 · PR 6 merged · signing the release build failed · 1 denied · 2 auto-denied');
    expect(line({ state: 'stopped', cause: 'message', durationMs: 13_000, files: [{ added: 0, removed: 2 }], denied: 1, outcome: outcome({}) })).toBe('Ended for your message after 13s · 1 file −2 · 1 denied');
    expect(line({ state: 'completed', durationMs: 5_000, files: [{ added: 0, removed: 0 }], outcome: outcome({ tests: { passed: 1, failed: 0 } }) })).toBe('5s · 1 file · 1 test passed');
    expect(lineCountsCopy({ added: 33, removed: 5 })).toBe('+33 −5');
    expect(lineCountsCopy({ added: 0, removed: 0 })).toBe('');
  });

  it('names up to three failures, and counts the rest past two where there are more', () => {
    const failed = ['one failed', 'two failed', 'three failed', 'four failed'].map(failure);
    expect(line({ state: 'completed', durationMs: 5_000, outcome: outcome({ failed: failed.slice(0, 3) }) })).toBe('5s · one failed · two failed · three failed');
    expect(line({ state: 'completed', durationMs: 5_000, outcome: outcome({ failed }) })).toBe('5s · one failed · two failed · 2 more failed');
  });

  // E11 (W-C): a turn its engine process ended (a crash, or a supervisor's death) is not the reader's stop
  it('reads a crash-closed turn in the engine’s words, and keeps You stopped for a stop', () => {
    expect(line({ state: 'stopped', cause: 'crash', durationMs: 5_000 })).toBe('Stopped after 5s (engine process exited)');
    expect(line({ state: 'stopped', cause: null, durationMs: 5_000 })).toBe('You stopped after 5s');
    expect(turnSummaryCopy({ state: 'stopped', cause: 'crash', origin: 'human', durationMs: 5_000, model: 'haiku', parts: [], denied: [], safeguard: NO_SAFEGUARD, costUsd: null, tokens: null })).toBe('Stopped after 5s (engine process exited) on haiku');
  });

  // UX wave U2 (O-15): the popover lists every part, uncapped; the count of subagents goes, the agent part says it. The
  // word cut (T1) shortens the turn's line only: the popover is where its words wait
  it('composes the summary popover, omitting zero and unknown segments', () => {
    const summary = turnSummaryCopy({
      state: 'completed', origin: 'human', durationMs: 134_000, model: 'claude-opus-5-5', parts: ['edited 3 files', 'ran 2 agents', 'ran 2 commands', 'read a file', 'searched code', 'updated todos'],
      denied: [{ kind: 'permission-rule' }], safeguard: { reviewed: 4, flagged: 1, notEvaluated: 8 }, costUsd: 0.1234, tokens: 12_345,
    });
    expect(summary).toBe('Worked for 2m 14s on claude-opus-5-5 · Edited 3 files, ran 2 agents, ran 2 commands, read a file, searched code, updated todos · 1 denied (permission-rule) · Auto mode reviewed 4 actions, 1 flagged · $0.12 · 12,345 tokens');
    expect(summary).not.toContain('tool call');
    expect(turnSummaryCopy({ state: 'completed', origin: 'engine', durationMs: 5_000, model: null, parts: [], denied: [], safeguard: NO_SAFEGUARD, costUsd: null, tokens: null })).toBe('Continued for 5s');
    expect(turnSummaryCopy({ state: 'completed', origin: 'engine', opener: { class: 'answer' }, durationMs: 5_000, model: null, parts: ['ran a command'], denied: [], safeguard: NO_SAFEGUARD, costUsd: null, tokens: null })).toBe('Worked for 5s · Ran a command');
  });
});

// The word cut (T97; scale-review C scalpel-1#2): a cancelled ask says why, the interrupt that withdrew it or the session's end
describe('a cancelled ask', () => {
  it('says the turn was interrupted where it was withdrawn, else that the session ended; an answered one says neither', () => {
    const cancelled = { state: 'cancelled' as const, error: null, cancelReason: 'withdrawn' };
    expect(askStateWhy(cancelled)).toBe('The turn was interrupted');
    expect(askStateWhy({ ...cancelled, cancelReason: null })).toBe('The session ended');
    expect(askStateWhy({ state: 'answered', error: null, cancelReason: null })).toBeNull();
  });
});

// E13 (the in-app browser spec of 2026-10-08, "Action rows"): what an agent did through cua, one line per activity, in
// the browser action row's words. Page strings are shown as given (plain text), cut; typed text is only ever a count.
describe('browser activity lines', () => {
  it.each<[string, BrowserActivity, string]>([
    ['navigated, long data url', { kind: 'navigated', url: `data:text/html,${'x'.repeat(100)}`, title: '' }, `Navigated to data:text/html,${'x'.repeat(44)}…`],
    ['download failed', { kind: 'download', filename: 'cua-report.pdf', state: 'interrupted' }, 'Download failed: cua-report.pdf'],
    ['download cancelled', { kind: 'download', filename: 'cua-report.pdf', state: 'cancelled' }, 'Download cancelled: cua-report.pdf'],
    ['alert, default', { kind: 'dialog', type: 'alert', excerpt: 'Saved!', answered: 'default' }, 'Alert "Saved!" answered by default after 30 s'],
    ['confirm dismissed', { kind: 'dialog', type: 'confirm', excerpt: 'Delete it?', answered: 'dismissed' }, 'Confirm "Delete it?" dismissed'],
  ])('%s', (_name, activity, expected) => {
    expect(browserActivityLine(activity)).toBe(expected);
  });
});
