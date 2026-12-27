// Remote lane A's outcomes (P5 O9 M9, "Outcomes"): the link's never-rejecting `ActOutcome` in the port's types.
import { describe, expect, it } from 'vitest';
import { sendFate } from './remote-outcomes';

describe('a remote act’s outcome', () => {
  it('reads a send’s fate: entered with its row, handed to the terminal past sminos’s bound, not known, refused with its words', () => {
    expect(sendFate({ state: 'done', result: { entered: true, uuid: 'row-1' } }, 'mini')).toEqual({ state: 'entered', uuid: 'row-1' });
    expect(sendFate({ state: 'done', result: { submitted: true } }, 'mini')).toEqual({ state: 'unconfirmed', code: 'handed-over' });
    for (const reason of ['expired', 'unconfirmed']) expect(sendFate({ state: 'unknown', reason }, 'mini')).toEqual({ state: 'unconfirmed', reason: 'mini can’t say whether this arrived' });
    expect(sendFate({ state: 'not-sent' }, 'mini')).toEqual({ state: 'refused', code: 'not-sent', reason: 'mini never got it' });
    expect(sendFate({ state: 'failed', error: { code: 'unsupported' } }, 'mini')).toEqual({ state: 'refused', code: 'unsupported', reason: 'mini’s sminos predates sends from MAWS: update sminos there' });
    expect(sendFate({ state: 'failed', error: { code: 'duplicate' } }, 'mini')).toEqual({ state: 'refused', code: 'duplicate', reason: 'the terminal took it for an older message' });
  });
});
