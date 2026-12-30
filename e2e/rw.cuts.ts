// RW12 — docs/doperpowers/specs/2026-12-20-remote-workstation-design.md, Demonstration and verification.
// Each order starts with clean profiles, not the outcome of another potentially failing order.
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { appTrace, resumedLaunch } from '../test/support/rw/app';
import { GRACE_MS } from '../src/shared/intent/words';
import { invoke } from './support/remote-page';
import { approve, card, commandGate, main, message, primary, state } from './support/rw/app-session';
import { copies, copyEnv } from './support/rw/cuts-copy';
import { drafts, waitProbe, waits } from './support/rw/cuts-wait';
import { isolated } from './support/rw/source';
import { TwoMachines, type Session } from './support/rw/two-machines';

const within = { timeout: 30_000 };
const line = (page: Page) => main(page).locator('[data-intent]:visible');

async function open(stage: TwoMachines, s: Session, page = stage.page) {
  await stage.select(s, page);
  await stage.rest(page);
  await expect(main(page).locator('[data-composer]:visible')).toHaveAttribute('data-composer', s.address, within);
  await expect(main(page).getByText(stage.lastRow(s)).last()).toBeVisible(within);
  await expect(message(page)).toBeEditable(within);
  await expect(main(page).locator('[data-link-phase]:visible')).toHaveCount(0, within);
}

async function type(page: Page, text: string) {
  await message(page).click();
  await page.keyboard.insertText(text);
  await expect(message(page)).toHaveText(text);
}

// Kill while the link is cut and main says "ready" (has not yet handed over).
// A draft already saved on B makes a later disappearance a loss, not a guess
// about whether the final keystroke escaped the process before SIGKILL.
async function before(stage: TwoMachines) {
  const sessions = [await stage.appSession(0), await stage.terminal(1)];
  const snapshot = () => sessions.map(s => stage.history(s));
  const initial = snapshot();
  for (const s of sessions) await test.step(s.lane, async () => {
    await open(stage, s);
    const text = stage.words(s, 'Submit the quarterly totals.');
    stage.expects(s, text);
    await type(stage.page, text);
    await expect.poll(async () => JSON.stringify(await invoke(stage.page, 'session.drafts.get', { appSessionId: s.id }, stage.b.ref)), within).toContain(text);
    stage.route.cut();
    await stage.page.keyboard.press('Enter');
    await expect(line(stage.page)).toHaveAttribute('data-stands', 'ready', { timeout: GRACE_MS });
    const intent = await stage.page.evaluate(async address => {
      const result = await window.maws.invoke('intent.list', undefined);
      if (!result.ok) throw new Error(result.error.message);
      return result.value.intents.find(i => i.to === address && i.kind === 'message');
    }, s.address);
    expect(intent).toMatchObject({ stands: 'ready', text });
    await stage.endApp('kill');
    expect(snapshot()).toEqual(initial);
    stage.route.restore();
    await stage.launch();
    await stage.linkUp();
    await open(stage, s);
    await expect.poll(async () => {
      if (await message(stage.page).textContent() === text) return 'draft';
      const notice = line(stage.page).filter({ hasText: text });
      return await notice.count() ? notice.getAttribute('data-stands') : null;
    }, within).toMatch(/^(draft|not-sent|unknown)$/);
    await expect.poll(() => Date.now() - intent!.pressedAt, { timeout: 10_000 }).toBeGreaterThan(GRACE_MS);
    expect(snapshot()).toEqual(initial);
    expect(sessions.map(one => stage.claims(one))).toEqual([[], []]);
    expect(stage.reached(sessions[0], 'launch')).toBe(1);
    expect(appTrace(stage.scratch, sessions[0].engine).filter(e => ['receive', 'unexpected'].includes(e.kind))).toEqual([]);
    console.log('RW12 before:', s.lane, 'draft or explicit non-delivery, both histories unchanged');
  });
}

// Pause only a pressed IPC, not the authority or the other app. Both windows
// commit their answers before either reaches the machine. On the second request
// A's incoming path is slow: press Deny only after C's Allow was consumed.
async function controls(stage: TwoMachines) {
  const c = await stage.second();
  for (const late of [false, true]) await test.step(late ? 'already settled' : 'simultaneous', async () => {
    const s = await stage.appSession(late ? 4 : 3);
    await open(stage, s);
    await open(stage, s, c.page);
    await stage.ask(s);
    const deny = card(stage.page).getByRole('button', { name: 'Deny', exact: true });
    await expect(approve(c.page)).toBeVisible(within);
    await expect(deny).toBeVisible(within);
    // A late answer is brief and can disappear before Playwright's first poll.
    // Count a drawn frame, not a hidden text node or merely an IPC refusal.
    const clients = [c.page, stage.page];
    const notices = await Promise.all(clients.map(page => page.evaluateHandle(() => {
      const witness = { late: '', done: false };
      const next = () => {
        const visible = document.querySelector<HTMLElement>('[data-region="main"] [data-request-end] [role="status"]');
        if (visible?.offsetHeight) {
          const words = visible.innerText.match(/Answered elsewhere(?:: (Allowed|Denied))?/);
          if (words) witness.late = words[1] ?? 'already answered';
        }
        if (!witness.done) requestAnimationFrame(next);
      };
      requestAnimationFrame(next);
      return witness;
    })));
    const allowGate = await commandGate({ app: c }, s, 'answer', 'hold');
    const denyGate = await commandGate(stage.native, s, 'answer', 'hold');
    const gates = [allowGate, denyGate];
    const read = () => Promise.all(gates.map(g => g.read()));
    await approve(c.page).click();
    await expect.poll(async () => (await allowGate.read()).seen).toBe(true);
    if (late) {
      stage.route.slowReplies(2500);
      await allowGate.release();
      await expect.poll(() => stage.reached(s, 'settled'), within).toBe(1);
    }
    await deny.click({ timeout: 2000 });
    await expect.poll(async () => (await denyGate.read()).seen).toBe(true);
    if (late) {
      stage.route.slowReplies(0);
      await denyGate.release();
    } else {
      expect(await stage.waits(s)).toBe(1);
      await Promise.all(gates.map(g => g.release()));
    }
    await expect.poll(async () => (await read()).map(r => r.returned), within).toEqual([true, true]);
    const result = await read();
    await stage.atRest(s);
    const decisions = appTrace(stage.scratch, s.engine).filter(e => e.kind === 'answer' || e.kind === 'misdirected').map(e => e.decision);
    expect(decisions).toEqual([late ? 'allow' : expect.stringMatching(/^(allow|deny)$/)]);
    expect(stage.reached(s, 'settled')).toBe(1);
    expect(stage.reached(s, 'launch')).toBe(1);
    expect(await stage.waits(s)).toBe(0);
    const winner = decisions[0] === 'allow' ? 0 : 1;
    expect(result[winner].admitted).toBe(true);
    expect(result[1 - winner]).toMatchObject({ admitted: false, refused: expect.stringMatching(/not_pending|request changed/) });
    for (const page of clients) {
      await expect(approve(page)).toHaveCount(0);
      await expect(main(page).getByText('RW settled').last()).toBeVisible(within);
    }
    const decision = winner === 0 ? 'Allowed' : 'Denied';
    await expect.configure({ soft: true }).poll(() => notices[1 - winner].evaluate(w => w.late), 'the losing window said which answer won').toBe(decision);
    const told = await Promise.all(notices.map(n => n.evaluate(w => { w.done = true; return w.late; })));
    console.log('RW12 answers:', late ? 'late' : 'race', decisions[0], 'once; other refused', result[1 - winner].refused, 'visible:', told[1 - winner]);
  });
  const s = await stage.appSession(5);
  await open(stage, s);
  await stage.work(s);
  await expect(primary(stage.page)).toHaveText('Stop', within);
  const held = await commandGate(stage.native, s, 'interrupt', 'hold');
  await primary(stage.page).click();
  await expect.poll(async () => (await held.read()).seen).toBe(true);
  await stage.b.request('session.interrupt', { appSessionId: s.id, cancelEngineQueued: true });
  await stage.atRest(s);
  expect(stage.reached(s, 'stop')).toBe(1);
  await stage.work(s);
  await expect.poll(() => stage.running(s), within).toBe(true);
  await held.release();
  await expect.poll(async () => (await held.read()).returned).toBe(true);
  const stop = await held.read();
  console.log('RW12 stale Stop:', stop, 'interrupts:', stage.reached(s, 'stop'), 'successor running:', await stage.running(s));
  expect(stage.reached(s, 'stop')).toBe(1);
  expect(await stage.running(s)).toBe(true);
  // The device may already know the turn ended, or only B's host may know.
  expect(stop).toMatchObject({ admitted: false, refused: expect.stringMatching(/turn you stopped (had already ended|was still running)/) });
  await expect(stage.page.getByText(stop.refused!, { exact: true }).first()).toBeVisible(within);
  await stage.clear();
}

// G2 exercises an intentional stop and a refused ordinary Send (checks).
// Unlike its archive control, here the engine host must release a genuinely idle session.
async function wake(stage: TwoMachines) {
  const s = await stage.appSession(2);
  const launched = appTrace(stage.scratch, s.engine);
  await stage.b.request('host.configure', { idleExitMs: 2500 });
  await expect.poll(async () => (await state(stage.native, s)).exit?.reason, within).toBe('idle');
  const stopped = await state(stage.native, s);
  await stage.b.request('host.configure', { idleExitMs: 600_000 });
  await open(stage, s);
  const text = 'Review just the latest set of changes.';
  stage.expects(s, text);
  await type(stage.page, text);
  expect(stage.reached(s, 'launch')).toBe(1);
  await stage.page.keyboard.press('Enter');
  await expect.poll(() => stage.entered(s, text), within).toBe(1);
  await stage.atRest(s);
  await expect(main(stage.page).getByText('RW entered').last()).toBeVisible(within);
  await expect(line(stage.page)).toHaveCount(0);
  const after = appTrace(stage.scratch, s.engine);
  const launch = resumedLaunch('idle', stopped, launched, after);
  expect(launch).toBeTruthy();
  expect(after.filter(e => ['entered', 'unexpected'].includes(e.kind)).map(e => [e.kind, e.launch])).toEqual([['entered', launch]]);
  expect(stage.entered(s, text)).toBe(1);
}

for (const [name, body] of Object.entries({ before, controls, wake, waits, drafts, copies })) test('RW12: ' + name, async () => {
  test.setTimeout(name === 'drafts' ? 480_000 : 300_000);
  await isolated(async (scratch, input) => {
    const stage = await TwoMachines.start(scratch, {
      name, path: 'macos/relay/quick',
      ...(name === 'wake' && { releaseCli: join(process.env.RW_SMINOS_ROOT!, 'sminos/bin/sminos') }),
      ...(name === 'waits' && { hostArgs: waitProbe(scratch) }),
      independentSecond: ['controls', 'waits', 'drafts'].includes(name),
      ...(name === 'copies' && { signedIn: true, clientEnv: copyEnv(scratch), load: 1 }),
    }, input);
    try {
      await stage.launch();
      await stage.linkUp();
      await body(stage);
    } finally {
      await stage.stop();
    }
  });
});
