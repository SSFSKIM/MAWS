// RW10 P2: where a place lands in a transcript that draws its message, and where it doesn't.
import { describe, expect, it } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import { BASH_RESULT, builder, uuid, type Builder } from '../transcript/model/test-events';
import type { CellId } from '../transcript/model/rows';
import { createTranscriptStore } from './transcript';

const KEY = 'session';
async function over(build: (b: Builder) => void) {
  const b = builder();
  build(b);
  const store = createTranscriptStore();
  await store.getState().attach(KEY, { subscribe: () => () => {}, snapshot: () => Promise.resolve(b.events as SessionEvent[]) });
  return store;
}
const talk = (b: Builder) => {
  b.turn('u1');
  b.thinking('m1', 0, 'Let me see');
  b.toolUse('t1', 'Bash', { command: 'ls' }, 'm1', 1);
  b.result('t1', 'ok', { structured: BASH_RESULT('ok') as never });
  b.text('m2', 0, 'done');
  b.end(['u1']);
};
const landed = (store: Awaited<ReturnType<typeof over>>) => store.getState().entries[KEY]!.jump?.focus;
const land = (store: Awaited<ReturnType<typeof over>>, message: string, more: object = {}, options = {}) => store.getState().landAt(KEY, { message: uuid(message), ...more }, options);

describe('landing at a place', () => {
  it('lands on any message it draws: a prompt, a text, a thought, a call, inside a closed turn too', async () => {
    const store = await over(talk);
    for (const [message, focus] of [['u1', 'user:u1'], ['m2-u0', 'text:m2:0'], ['m1-u0', 'think:m1:0'], ['m1-u1', 'cell:t1'], ['t1-result', 'cell:t1']] as const) {
      expect(land(store, message), message).toBe(true);
      expect(landed(store)).toBe(focus);
    }
  });
  it('lands on the message where the block it names is gone', async () => {
    const store = await over(talk);
    expect(land(store, 'm2-u0', { block: 7 })).toBe(true);
    expect(landed(store)).toBe('text:m2:0');
    expect(land(store, 'u1', { cell: 'cell:other' as CellId })).toBe(true);
    expect(landed(store)).toBe('user:u1');
  });
  it('lands nowhere for a message it has not, and near one that draws nothing of its own where it may', async () => {
    const store = await over((b) => { talk(b); b.turn('u2'); b.thinking('m3', 0, ''); b.text('m4', 0, 'x'); b.end(['u2']); });
    expect(land(store, 'other')).toBe(false);
    expect(landed(store)).toBeUndefined();
    expect(land(store, 'm3-u0')).toBe(false);
    expect(land(store, 'm3-u0', {}, { near: true })).toBe(true);
    expect(landed(store)).toBe('user:u2');
  });
  it('lands on no turn that was taken back, shown or not', async () => {
    const store = await over((b) => { talk(b); b.turn('u2'); b.text('m3', 0, 'gone'); b.end(['u2']); b.emit('boundary.rewind', { targetMessageUuid: uuid('u2'), precedingAssistantUuid: null, prefillText: null }); });
    const { state } = store.getState().entries[KEY]!;
    expect(state.hidden?.turns).toHaveLength(1);
    store.getState().toggleBoundary(KEY, [...state.hidden!.branches.keys()][0]!);
    expect(land(store, 'm3-u0')).toBe(false);
    expect(land(store, 'm2-u0')).toBe(true);
  });
});
