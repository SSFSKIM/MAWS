// Opt-in functional controls, never load or latency evidence. A fresh profile
// has no explicit auto ceiling: ordinary halt belongs on an eligible fixture.
import { test } from '@playwright/test';
import { check } from '../test/support/rw/paired';
import { exerciseRpc, type Phase } from './support/rw/rpc-loopback';

for (const action of ['retire', 'busy-query', 'spawn'] as const) {
  test('X2: loopback RPC ' + action, async () => {
    test.setTimeout(600_000);
    let phase: Phase = 'pins';
    function step(name: Phase) {
      phase = name;
      console.log('RW_RPC ' + action + ' ' + name);
    }

    // The local hub would otherwise dump its raw output on unexpected exit.
    const report = console.error;
    let childError = false;
    console.error = () => { childError = true; };
    try {
      step('pins');
      await exerciseRpc(action, step);
      if (childError) step('child-error');
      check(!childError);
      step('pass');
    } catch {
      const error = new Error('RW_RPC failed ' + action + ' ' + phase);
      error.stack = error.message;
      throw error;
    } finally {
      console.error = report;
    }
  });
}
