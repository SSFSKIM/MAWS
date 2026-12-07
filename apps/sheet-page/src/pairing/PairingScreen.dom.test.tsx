// @vitest-environment happy-dom
// The pairing screen after an Unpair mawsd refused but could not save (§P; T10): the line above the heading warns that
// the old pairing may be accepted again. The other unpaired lines are read in a browser by pairing.spec.ts and
// impostor.spec.ts; this one has no browser witness.
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { PAIRING } from '../copy';
import { PairingScreen } from './PairingScreen';

afterEach(cleanup);

const shown = (unpaired: Parameters<typeof PairingScreen>[0]['unpaired']) => {
  render(<PairingScreen unpaired={unpaired} pair={async () => ({ ok: false, why: 'failed' })} onPaired={() => {}} />);
  return screen.queryByTestId('unpaired')?.textContent ?? null;
};

describe('the pairing screen’s line on what became of the pairing', () => {
  it('says so when MAWS could not save the change, and that the old pairing may be accepted again on a restart before a save', () => {
    const line = shown('not-saved');
    expect(line).toBe(`${PAIRING.notPaired} ${PAIRING.unpairNotSaved}`);
    expect(line).toMatch(/could not save/);
    expect(line).toMatch(/old pairing may be accepted again if mawsd restarts before/);
    expect(line).not.toMatch(/this browser is paired again/i); // its own credential is gone: only the old one could work again
  });
});
