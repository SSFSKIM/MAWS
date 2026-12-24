// Remote lane A's outcomes (P5 O9 M9, "Outcomes"): the link's never-rejecting `ActOutcome` in the port's types.
import { describe, expect, it } from 'vitest';
import { sendFate } from './remote-outcomes';

describe('a remote act’s outcome', () => {
  it('reads a send’s fate: entered with its row, unconfirmed past sminos’s bound or unknown, refused with its words', () => {
    expect(sendFate({ state: 'done', result: { entered: true, uuid: 'row-1' } }, 'mini')).toEqual({ state: 'entered', uuid: 'row-1' });
    expect(sendFate({ state: 'done', result: { submitted: true } }, 'mini')).toMatchObject({ state: 'unconfirmed' });
    expect(sendFate({ state: 'unknown', reason: 'expired' }, 'mini')).toMatchObject({ state: 'unconfirmed' });
    expect(sendFate({ state: 'failed', error: { code: 'unsupported' } }, 'mini')).toEqual({ state: 'refused', code: 'unsupported', reason: 'mini’s sminos predates sends from MAWS: update sminos there' });
    expect(sendFate({ state: 'failed', error: { code: 'duplicate' } }, 'mini')).toEqual({ state: 'refused', code: 'duplicate', reason: 'the bridge had already taken this message' });
  });
});
