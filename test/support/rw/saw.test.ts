import { describe, expect, it } from 'vitest';
import { accountOf, firstWhen, spans, tell, type Frame } from './saw';

const at = (at: number, key: string, value: unknown): Frame => ({ at, key, value });

describe('what a person saw on the way', () => {
  it('gives each value the time it stood, the one standing at the start from there', () => {
    const frames = [at(0, 'box', 'a'), at(50, 'box', 'b'), at(90, 'rows', true)];
    expect(spans(frames, 'box', 20, 100)).toEqual([{ value: 'a', from: 20, to: 50 }, { value: 'b', from: 50, to: 100 }]);
    expect(firstWhen(frames, 'box', 20, (v) => v === 'b')).toBe(30);
    expect(firstWhen(frames, 'box', 20, (v) => v === 'a')).toBe(0);
    expect(firstWhen(frames, 'box', 20, (v) => v === 'c')).toBeNull();
  });
  it('names an empty pane with the words that stood in it', () => {
    const frames = [at(0, 'rows', true), at(0, 'words', []), at(100, 'rows', false), at(150, 'words', ['Reconnecting to B…']), at(900, 'rows', true)];
    expect(accountOf(frames, 0, 1000).blank).toEqual([{ words: 'Reconnecting to B…', from: 100, ms: 800, times: 1 }]);
    expect(tell(accountOf([at(0, 'rows', false), at(200, 'rows', true)], 0, 300))).toEqual(['no row on screen from 0 ms for 200 ms, and no word why']);
  });
  it('counts a line that stands through a change of its neighbours once, and one that comes and goes each time', () => {
    const frames = [at(0, 'words', ['a']), at(100, 'words', ['a', 'b']), at(200, 'words', ['a']), at(300, 'words', []), at(400, 'words', ['b']), at(500, 'words', []), at(600, 'words', ['b']), at(700, 'words', [])];
    const account = accountOf(frames, 0, 1000);
    expect(account.words).toEqual([{ words: 'a', from: 0, ms: 300, times: 1 }, { words: 'b', from: 100, ms: 300, times: 3 }]);
    expect(account.flicker).toEqual([{ words: 'b', times: 3 }]);
  });
  it('keeps only what fell inside, and only moves and halts a person notices', () => {
    const frames = [at(10, 'moved', { px: 200, why: 'before' }), at(120, 'moved', { px: -60, why: 'reader' }), at(130, 'moved', { px: 1, why: 'reader' }), at(150, 'still', 60), at(160, 'still', 400)];
    const account = accountOf(frames, 100, 200);
    expect(account.moved).toEqual([{ at: 20, px: -60, why: 'reader' }]);
    expect(account.still).toEqual([{ at: 60, ms: 400 }]);
  });
});
