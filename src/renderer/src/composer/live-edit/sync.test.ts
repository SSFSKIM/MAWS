import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ANSWER_CEILING_MS, DraftSync, type Answer, type Box, type Change } from './sync';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

// A box with its engine: `type` changes the box as a key does; `answer` settles the oldest open send
function rig() {
  const box: Box = { text: '', cursor: 0 };
  const sends: { box: Box; change: Change; answer: (answer: Partial<Answer> | null) => Promise<void> }[] = [];
  const shown: { answer: Answer; change: Change }[] = [];
  const held = { value: false };
  const sync = new DraftSync({
    read: () => (held.value ? null : { ...box }),
    send: (sent, change) =>
      new Promise((resolve) => {
        sends.push({ box: sent, change, answer: async (more) => { resolve(more && { ...sent, runs: [], superseded: false, unheard: false, ...more }); await vi.advanceTimersByTimeAsync(20); } });
      }),
    sent: () => {},
    show: (answer, change) => (held.value ? 'later' : (shown.push({ answer, change }), 'shown')),
    soon: (run) => void setTimeout(run, 16),
  });
  const change = async (text: string, more: Partial<Change> = {}) => {
    const before = { ...box };
    Object.assign(box, { text, cursor: text.length });
    sync.changed({ by: 'person', ...more }, () => before);
    await vi.advanceTimersByTimeAsync(20);
  };
  return { box, sync, sends, shown, held, change, told: () => sends.map(({ box, change }) => [box.text, change.by]) };
}

describe('the message box told to the mods', () => {
  it('asks first with the box as it was, and tells nothing more where no mod listens, until the engine redraws', async () => {
    const { sync, sends, change, told } = rig();
    await change('a');
    expect(told()).toEqual([['', 'app']]);
    await sends[0]!.answer({ unheard: true });
    await change('ab');
    expect(told()).toEqual([['', 'app']]);
    expect(sync.listening).toBe(false);
    sync.listen();
    await vi.advanceTimersByTimeAsync(20);
    expect(told()).toEqual([['', 'app'], ['ab', 'app']]);
    await sends[1]!.answer({});
    await change('abc');
    expect(told().at(-1)).toEqual(['abc', 'person']);
  });

  it('keeps one open at a time, and what is typed meanwhile goes as one edit, its key left out', async () => {
    const { sends, change, told } = rig();
    await change('a', { key: { key: 'a' } });
    await sends[0]!.answer({});
    expect(sends[1]).toMatchObject({ box: { text: 'a' }, change: { by: 'person', key: { key: 'a' } } });
    await change('ab', { key: { key: 'b' } });
    await change('abc', { key: { key: 'c' } });
    expect(sends).toHaveLength(2);
    await sends[1]!.answer({});
    expect(told()).toEqual([['', 'app'], ['a', 'person'], ['abc', 'person']]);
    expect(sends[2]!.change.key).toBeUndefined();
  });

  it('does not tell the engine its own rewrite back', async () => {
    const { box, sync, sends, shown, change } = rig();
    await change('a');
    await sends[0]!.answer({});
    await sends[1]!.answer({ text: '•' });
    expect(shown.map(({ answer }) => answer.text)).toEqual(['•']);
    Object.assign(box, { text: '•', cursor: 1 });
    sync.changed({ by: 'person' }, () => ({ ...box }));
    await vi.advanceTimersByTimeAsync(20);
    expect(sends).toHaveLength(2);
  });

  it('shows no answer the engine calls superseded, nor one to the app’s own writes', async () => {
    const { sends, shown, change } = rig();
    await change('a');
    await sends[0]!.answer({ text: 'x' });
    await sends[1]!.answer({ superseded: true });
    await change('', { by: 'app' });
    expect(sends[2]!.change.by).toBe('app');
    await sends[2]!.answer({ text: 'x' });
    expect(shown).toEqual([]);
  });

  it('holds an answer while an input method composes, and tells nothing', async () => {
    const { sync, sends, shown, held, change } = rig();
    await change('a');
    await sends[0]!.answer({});
    held.value = true;
    await sends[1]!.answer({ text: 'A' });
    await change('aㅎ');
    expect([shown.length, sends.length]).toEqual([0, 2]);
    held.value = false;
    sync.resume();
    await vi.advanceTimersByTimeAsync(20);
    expect([shown.length, sends.length]).toEqual([1, 3]);
  });

  it('goes on past a hook that never answers, whose late answer counts for nothing', async () => {
    const { sends, shown, change, told } = rig();
    await change('a');
    await sends[0]!.answer({});
    await change('ab');
    await vi.advanceTimersByTimeAsync(ANSWER_CEILING_MS + 20);
    expect(told().at(-1)).toEqual(['ab', 'person']);
    await sends[1]!.answer({ text: 'late' });
    expect(shown).toEqual([]);
  });

  it('forgets an engine that went', async () => {
    const { sync, sends, shown, change, told } = rig();
    await change('a');
    await sends[0]!.answer({ unheard: true });
    sync.restart();
    await change('ab');
    expect(told().at(-1)).toEqual(['a', 'app']);
    sync.stop();
    await sends[1]!.answer({ text: 'late' });
    expect([shown, sends.length]).toEqual([[], 2]);
  });
});
