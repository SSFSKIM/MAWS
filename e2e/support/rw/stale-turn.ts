import { expect } from '@playwright/test';
import { arm, commandGate, create, issue, primary, state, tape, until } from './app-session';
import { select } from './app-view';
import { painted, type Native } from './native';

// A launch check alone cannot protect the next turn. Hold the window's valid
// Stop while an independent client ends its target and starts new work.
export async function checkStaleTurn(n: Native) {
  const s = await create(n);
  await select(n, s);
  const { page } = n.app;
  const stop = primary(page).filter({ hasText: /^Stop$/ });
  await issue(n, s, 'rw work');
  await painted(stop);
  const original = await state(n, s);
  if (!original.turn) throw new Error('missing original turn');
  await arm(n, s);
  // The button can read “Stopping…” until the held call returns. Observe the
  // subscription instead of requiring a second enabled button during the hold.
  type View = { rwTurn?: string };
  await page.evaluate(id => {
    window.maws.on('session.status', ({ appSessionId, status }) => {
      if (appSessionId === id) (window as unknown as View).rwTurn = status.turn?.id;
    });
  }, s.id);
  const gate = await commandGate(n, s, 'interrupt', 'hold');
  try {
    await stop.click();
    await until(async () => (await gate.read()).seen);
    await n.host.request('session.interrupt', { appSessionId: s.id, cancelEngineQueued: false });
    await until(async () => !(await state(n, s)).turn);
    await issue(n, s, 'rw work');
    await until(async () => !!(await state(n, s)).turn);
    const next = await state(n, s);
    const before = await tape(n, s);
    if (!next.turn || next.turn.id === original.turn.id || next.launchId !== original.launchId ||
        before.filter(t => t.kind === 'launch').length !== 1 ||
        before.filter(t => t.kind === 'interrupted').length !== 1) {
      throw new Error('expected a different active turn in the original launch');
    }
    await page.waitForFunction(id => (window as unknown as View).rwTurn === id, next.turn.id);
    await gate.release();
    await until(async () => (await gate.read()).returned);
    const after = await state(n, s);
    const delta = (await tape(n, s)).slice(before.length);
    const result = {
      writes: delta.filter(t => t.kind === 'stop').length,
      interruptions: delta.filter(t => t.kind === 'interrupted').length,
      sameLaunch: next.launchId === after.launchId,
      stillRunning: next.turn.id === after.turn?.id,
    };
    console.log(JSON.stringify(result));
    expect(result).toEqual({ writes: 0, interruptions: 0, sameLaunch: true, stillRunning: true });
    await painted(stop);
  } finally { await gate.release(); }
}
