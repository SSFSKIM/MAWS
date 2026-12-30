// What became of a message, joined to the call that sent it (RW10 G7): by the message's ref and log, then by whom it was
// for. Where the listing can't say which of two recipients one of its entries is, neither is given it.
import { describe, expect, it } from 'vitest';
import type { FateMessage, FateRecipient } from '@shared/sessions/fates';
import { fateLookupOf, fatesFor } from './fates';
import { parseAddress } from './sminos';

const PLANNER = '7a000001-0000-4000-8000-0000000000a7';
const DRAFTS = '7a000002-0000-4000-8000-0000000000a8';
const recipient = (over: Partial<FateRecipient> = {}): FateRecipient => ({ n: 0, session: PLANNER, alias: 'planner', step: 'left', ...over });
const message = (over: Partial<FateMessage> = {}): FateMessage => ({ id: 'm/11', project: 'atlas', ref: '0c0f3f0e:11', at: '2026-12-30T05:01:12.040Z', to: [recipient()], ...over });
const REF = { ref: '0c0f3f0e:11', project: 'atlas' };

/** Each recipient's step, or null for one the listing says nothing of. */
const steps = (to: string[], messages: FateMessage[], refs = [REF]) => fatesFor(to.map(parseAddress), refs, fateLookupOf(messages)).map((found) => found?.fate.step ?? null);

describe('whom an entry of the listing is for', () => {
  it('is found by the session’s id, its first letters, or its name', () => {
    for (const to of [`@${PLANNER}`, '@7a000001', '@planner', '@Planner', '@atlas/planner', '@planner#7a']) expect([to, steps([to], [message()])]).toEqual([to, ['left']]);
    for (const to of ['@7a000002', '@builder', '@planner#7b', 'planner', '@all', '@here']) expect([to, steps([to], [message()])]).toEqual([to, [null]]);
  });

  it('is looked for only in the messages of the call: the same ref in another log is another message', () => {
    const other = message({ project: 'maws', to: [recipient({ step: 'answered' })] });
    expect(steps(['@planner'], [other, message()])).toEqual(['left']);
    expect(steps(['@planner'], [other])).toEqual([null]);
    expect(steps(['@planner'], [message()], [])).toEqual([null]);
  });

  it('is an agent of the session only where the message was for that agent', () => {
    const agent = message({ to: [recipient({ agent: 'a1b2c3', step: 'entered' }), recipient({ n: 1, step: 'left' })] });
    expect(steps([`@${PLANNER}.a1b2c3`, `@${PLANNER}`], [agent])).toEqual(['entered', 'left']);
    expect(steps([`@${PLANNER}.a9b9c9`], [agent])).toEqual([null]);
  });

  it('is each of several recipients’ own, in one message or in one for each audience', () => {
    const to = ['@planner', '@7a000002'];
    const [one, two] = [recipient({ step: 'entered' }), recipient({ n: 1, session: DRAFTS, alias: 'drafts', step: 'held', why: 'cwd', machine: 'mini' })];
    expect(steps(to, [message({ to: [one, two] })])).toEqual(['entered', 'held']);
    expect(steps(to, [message({ to: [one] }), message({ id: 'm/s1/11', to: [{ ...two, n: 0 }] })])).toEqual(['entered', 'held']);
  });

  it('of two of one name is told by its place, where the message’s own list says it', () => {
    const [one, two] = [recipient({ n: 0, step: 'entered' }), recipient({ n: 1, session: DRAFTS, step: 'left' })];
    expect(steps(['@atlas/planner', '@planner'], [message({ to: [one, two] })])).toEqual(['entered', 'left']);
    // one of the two is on the sender's own machine, and the listing leaves it out
    expect(steps(['@planner', '@maws/planner'], [message({ to: [two] })])).toEqual([null, 'left']);
    // the places of two messages are no order between them, but the log says which is which
    expect(steps(['@atlas/planner', '@maws/planner'], [message({ to: [two] }), message({ id: 'm/12', project: 'maws', ref: '0c0f3f0e:12', to: [one] })], [REF, { ref: '0c0f3f0e:12', project: 'maws' }])).toEqual(['left', 'entered']);
  });

  it('is nobody’s where it can’t be told, unless it is the same for all it may be for', () => {
    const apart = (step: string) => [message({ to: [recipient({ n: 5, step: 'entered' })] }), message({ id: 'm/s1/11', to: [recipient({ n: 6, session: DRAFTS, step })] })];
    expect(steps(['@planner', '@"planner"'], apart('left'))).toEqual([null, null]);
    expect(steps(['@planner', '@"planner"'], apart('entered'))).toEqual(['entered', 'entered']);
    expect(steps(['@planner'], apart('left'))).toEqual([null]);
    // the step is known, and not whose session it is
    expect(fatesFor([parseAddress('@planner')], [REF], fateLookupOf(apart('entered')))[0]?.fate.to).toBe('@planner');
  });

  it('is told by the log an address names, a log no listing has a message of included', () => {
    const local = { ref: '0c0f3f0e:4', project: 'local' };
    // the message in the sender's own log went to no other machine, so the listing has the other alone, first in its own list
    const entered = message({ to: [recipient({ step: 'entered' })] });
    expect(steps(['@local/planner', '@atlas/planner'], [entered], [local, REF])).toEqual([null, 'entered']);
    expect(steps(['@planner', '@Atlas/planner'], [entered], [local, REF])).toEqual([null, 'entered']);
    expect(steps(['@local/planner', '@planner'], [entered], [local, REF])).toEqual([null, 'entered']);
    expect(steps(['@local/planner'], [entered], [local, REF])).toEqual([null]);
    // neither names a log, and the call made two messages: a place in one of them says nothing of the call's order
    expect(steps(['@planner', '@"planner"'], [entered], [local, REF])).toEqual([null, null]);
  });

  it('is never one an address by id took', () => {
    // the one by name is on the sender's own machine
    expect(steps(['@planner', `@${PLANNER}`], [message({ to: [recipient({ n: 1, step: 'entered' })] })])).toEqual([null, 'entered']);
  });

  it('by id is nobody’s either where one ref names messages that say different things of the session', () => {
    const apart = (step: string) => [message({ to: [recipient({ step: 'entered' })] }), message({ id: 'm/s1/11', to: [recipient({ step })] })];
    for (const to of [`@${PLANNER}`, '@7a000001', '@planner#7a', '@planner']) {
      expect([to, steps([to], apart('left'))]).toEqual([to, [null]]);
      expect([to, steps([to], apart('entered'))]).toEqual([to, ['entered']]);
    }
    expect(steps(['@atlas/7a000001', '@maws/7a000001'], [message(), message({ id: 'm/12', project: 'maws', to: [recipient({ step: 'answered' })] })], [REF, { ...REF, project: 'maws' }])).toEqual(['left', 'answered']);
  });

  it('carries the reason, the time and the machine as far as this build knows them', () => {
    const [found] = fatesFor([parseAddress('@planner')], [REF], fateLookupOf([message({ to: [recipient({ step: 'held', why: 'cwd', machine: 'mini', at: '2026-12-30T05:01:20.300Z' })] })]));
    expect(found).toEqual({ fate: { id: 'm/11', to: `@${PLANNER}`, step: 'held', why: 'cwd', at: '2026-12-30T05:01:20.300Z' }, machine: 'mini' });
    expect(steps(['@planner'], [message({ to: [recipient({ step: 'weighed', why: 'moon' })] })])).toEqual(['unknown']);
  });
});

describe('the lookup of a listing', () => {
  it('keeps what did not change, so that only its rows are read again', () => {
    const [one, two] = [message(), message({ id: 'm/12', ref: '0c0f3f0e:12' })];
    const before = fateLookupOf([one, two])!;
    expect(fateLookupOf(structuredClone([one, two]), before)).toBe(before);
    const after = fateLookupOf([structuredClone(one), { ...two, to: [recipient({ step: 'entered' })] }], before)!;
    const keys = [...before.keys()];
    expect([...after.keys()]).toEqual(keys);
    expect(after.get(keys[0]!)).toBe(before.get(keys[0]!));
    expect(after.get(keys[1]!)).not.toBe(before.get(keys[1]!));
    expect(fateLookupOf([], before)).toBeUndefined();
  });
});
