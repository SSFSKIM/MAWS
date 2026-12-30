import { describe, expect, it } from 'vitest';
import { FATE_STEPS, FATE_WHYS, fateWords, LEAST_FAR, readFate, someWords, TWICE } from './fate';

const FATE = { id: 'm:12', to: '@planner' };

describe('a fate read from elsewhere', () => {
  it('keeps what it knows', () => {
    const fate = { ...FATE, step: 'held', why: 'cwd', at: '2026-12-30T14:02:00Z' };
    expect(readFate(fate)).toEqual(fate);
  });

  it.each([
    ['a step it doesn’t know', { step: 'pondered', why: 'lost' }, { step: 'unknown' }],
    ['no step', {}, { step: 'unknown' }],
    ['a reason it doesn’t know', { step: 'undelivered', why: 'moonlight' }, { step: 'undelivered' }],
    ['a reason of another step', { step: 'entered', why: 'lost' }, { step: 'entered' }],
    ['a reason that is a property of every object', { step: 'held', why: 'constructor' }, { step: 'held' }],
    ['a reason and a time that are no words', { step: 'held', why: 7, at: 'yesterday' }, { step: 'held' }],
  ])('%s falls back to what is safe', (_what, given, read) => {
    expect(readFate({ ...FATE, ...given })).toEqual({ ...FATE, ...read });
  });

  it('is none without a message or a recipient', () => {
    for (const value of [null, 'kept', [], { to: '@planner', step: 'kept' }, { id: '', to: '@planner', step: 'kept' }, { id: 'm:12', to: 4, step: 'kept' }]) expect(readFate(value)).toBeNull();
  });
});

describe('a person’s words', () => {
  it('names the machine where it is known, and says of each step only what it proves', () => {
    expect(FATE_STEPS.map((step) => [step, fateWords({ step }, 'mini').text, fateWords({ step }, null).text])).toEqual([
      ['kept', 'written here, on its way to mini', 'written here'],
      ['left', 'on its way to mini', 'on its way'],
      ['there', 'waiting on mini', 'waiting'],
      ['held', 'held on mini', 'held'],
      ['undelivered', 'not delivered', 'not delivered'],
      ['handed', 'handed over', 'handed over'],
      ['entered', 'in its conversation', 'in its conversation'],
      ['answered', 'answered', 'answered'],
      ['unknown', 'not known', 'not known'],
    ]);
  });

  it('has words for every reason under some step, and none names a code or sleep', () => {
    const reasonsOf = (why: (typeof FATE_WHYS)[number]) => FATE_STEPS.filter((step) => readFate({ ...FATE, step, why })?.why === why).map((step) => fateWords({ step, why }, 'mini').why);
    for (const why of FATE_WHYS) {
      const reasons = reasonsOf(why);
      expect(reasons.length, why).toBeGreaterThan(0);
      for (const reason of reasons) expect(reason, why).toMatch(/^(?!.*(?:sleep|asleep|undefined|null)).{10,}$/);
    }
    expect(reasonsOf('failed')).toEqual(['the session couldn’t be started, and is tried again', 'it couldn’t be handed over on mini']);
  });

  it('warns of a second copy after `left` and `unknown` alone', () => {
    expect(FATE_STEPS.filter((step) => fateWords({ step }, null).twice === TWICE)).toEqual(['left', 'unknown']);
  });

  it('puts the machine’s own sentence after the reason', () => {
    expect(fateWords({ step: 'undelivered', why: 'failed' }, 'mini', 'no space left').why).toBe('it couldn’t be handed over on mini: no space left');
    expect(fateWords({ step: 'undelivered', why: 'start-failed' }, 'mini', 'claude: command not found').why).toBe('mini couldn’t start the session: claude: command not found');
    expect(fateWords({ step: 'undelivered' }, 'mini', 'no space left').why).toBe('no space left');
    expect(fateWords({ step: 'undelivered', why: 'cwd' }, null).why).toBe('the session’s folder is gone on its machine');
  });

  it('says what can be done where the session ended before the message came', () => {
    expect(fateWords({ step: 'undelivered', why: 'ended' }, 'mini').why).toBe('the session ended first; if it is started again, send the message again');
  });

  it('ranks every step once and counts each', () => {
    expect([...LEAST_FAR].sort()).toEqual([...FATE_STEPS].sort());
    expect(LEAST_FAR.map(someWords)).toEqual(['not delivered', 'not known', 'only written here', 'on the way', 'held', 'waiting', 'handed over', 'in the conversation', 'answered']);
  });
});
