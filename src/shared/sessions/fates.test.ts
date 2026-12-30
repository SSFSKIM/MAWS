// The reading of sminos's listing of what became of a session's messages (RW10's X11): its own version and session
// alone, a message or a recipient of another shape left out by itself, and a step this build doesn't know kept as it is.
import { describe, expect, it } from 'vitest';
import { parseFates } from './fates';

const S = '0c0f3f0e-1111-4111-8111-000000000001';
const to = (over: Record<string, unknown> = {}) => ({ n: 0, session: '7a000001-0000-4000-8000-0000000000a7', alias: 'planner', step: 'left', ...over });
const message = (over: Record<string, unknown> = {}) => ({ id: 'm/1:11', project: 'atlas', ref: '0c0f3f0e:11', at: '2026-12-30T05:01:12.040Z', to: [to()], ...over });
const text = (messages: unknown[], over: Record<string, unknown> = {}) => JSON.stringify({ v: 1, session: S, messages, ...over });

describe('a session’s listing', () => {
  it('is its messages, in order', () => {
    const second = message({ ref: '0c0f3f0e:12', to: [to({ n: 2, agent: 'a1', machine: 'mini', step: 'held', why: 'cwd', at: '2026-12-30T05:01:20.300Z' })] });
    expect(parseFates(text([message(), second]), S)).toEqual([message(), second]);
  });

  it('keeps a step and a reason of a later sminos as they are, and drops only what it adds', () => {
    expect(parseFates(text([message({ kind: 'new', to: [to({ step: 'weighed', why: 'moon', by: 'x' })] })], { more: 1 }), S)).toEqual([message({ to: [to({ step: 'weighed', why: 'moon' })] })]);
  });

  it('leaves out one of another shape by itself', () => {
    expect(parseFates(text([message({ ref: 7 }), null, message({ to: [to({ n: -1 }), to({ session: '' }), to({ n: 1 })] }), message({ to: [to({ step: 4 })] })]), S)).toEqual([message({ to: [to({ n: 1 })] })]);
  });

  it('is none of its own where the file is another session’s, another version’s or no listing', () => {
    expect(parseFates(text([message()]), 'another')).toBeNull();
    expect(parseFates(text([message()], { v: 2 }), S)).toBeNull();
    expect(parseFates('{"v":1,', S)).toBeNull();
    expect(parseFates('[]', S)).toBeNull();
  });
});
