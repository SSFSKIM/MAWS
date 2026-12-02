import { describe, expect, it } from 'vitest';
import type { AppSessionId, SessionId } from '@shared/graph/ids';
import { Bindings } from './bindings';

const s = (id: string) => id as SessionId;
const a = (id: string) => id as AppSessionId;

describe('bindings pair engine session ids with app session ids', () => {
  it('answers both directions and null for an unbound id', () => {
    const bindings = new Bindings();
    bindings.bind(s('s1'), a('a1'));
    expect(bindings.appIdOf(s('s1'))).toBe('a1');
    expect(bindings.sessionIdOf(a('a1'))).toBe('s1');
    expect(bindings.appIdOf(s('s2'))).toBeNull();
    expect(bindings.sessionIdOf(a('a2'))).toBeNull();
    expect(bindings.size).toBe(1);
  });

  it('keeps one pair per id: rebinding either side drops the pair it replaces', () => {
    const bindings = new Bindings();
    bindings.bind(s('s1'), a('a1'));
    bindings.bind(s('s1'), a('a2'));
    expect(bindings.sessionIdOf(a('a1'))).toBeNull();
    expect(bindings.appIdOf(s('s1'))).toBe('a2');
    bindings.bind(s('s2'), a('a2'));
    expect(bindings.appIdOf(s('s1'))).toBeNull();
    expect(bindings.sessionIdOf(a('a2'))).toBe('s2');
    expect(bindings.size).toBe(1);
  });

  it('unbinds an app session id, dropping its pair on both sides; an unknown id is a no-op', () => {
    const bindings = new Bindings();
    bindings.bind(s('s1'), a('a1'));
    bindings.bind(s('s2'), a('a2'));
    expect(bindings.unbind(a('a1'))).toBe('s1');
    expect(bindings.sessionIdOf(a('a1'))).toBeNull();
    expect(bindings.appIdOf(s('s1'))).toBeNull();
    expect(bindings.unbind(a('a1'))).toBeNull();
    expect(bindings.appIdOf(s('s2'))).toBe('a2');
    expect(bindings.size).toBe(1);
  });

  // Board 940 (§4): what a binding carries beyond the pair is kept by app id, apart from the pair.
  it('keeps an app id’s chain across a rebind of its pair, answers who names an id as earlier, and drops it at the unbind', () => {
    const bindings = new Bindings();
    bindings.bind(s('y'), a('a1'));
    expect(bindings.setChain(a('a1'), { runsAs: s('z'), earlier: [s('w'), s('x'), s('y')] })).toBe(true);
    expect(bindings.chainOf(a('a1'))).toEqual({ runsAs: 'z', earlier: ['w', 'x'] }); // the bound id is no earlier one
    expect(bindings.setChain(a('a1'), { runsAs: s('z'), earlier: [s('w'), s('x')] })).toBe(false);
    bindings.bind(s('y'), a('a1'));
    expect(bindings.chainOf(a('a1'))).toEqual({ runsAs: 'z', earlier: ['w', 'x'] });
    expect(bindings.laterOf(s('x'))).toEqual(['y']);
    expect(bindings.laterOf(s('y'))).toEqual([]);
    expect(bindings.setChain(a('a1'), {})).toBe(true);
    expect(bindings.chainOf(a('a1'))).toEqual({ runsAs: null, earlier: [] });
    bindings.setChain(a('a1'), { earlier: [s('x')] });
    bindings.unbind(a('a1'));
    expect(bindings.chainOf(a('a1'))).toEqual({ runsAs: null, earlier: [] });
    expect(bindings.laterOf(s('x'))).toEqual([]);
  });
});
