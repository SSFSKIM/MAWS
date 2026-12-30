// RW12 4–5. rw.proof.ts already plays declining the offer, an ordinary waited send after restart,
// an intervening turn *before* return, and the terminal's mandatory second press. Here the competing
// turn and expiry happen after B's endpoint has already approved the handoff to its engine host.
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { WebContents } from 'electron';
import { REMOTE_ACT_PENDING_MS } from '../../../src/shared/machine/remote-pending';
import type { Intent } from '../../../src/shared/ipc/schema/intent';
import type { OrgPolicy } from '../../../src/shared/ipc/schema/org';
import type { Draft } from '../../../src/shared/ipc/schema/session';
import { appTrace } from '../../../test/support/rw/app';
import { invoke, machineOf } from '../remote-page';
import { commandGate, main, message, primary, state } from './app-session';
import type { Session, TwoMachines } from './two-machines';

const within = { timeout: 60_000 };
const soon = { ...within, intervals: [25, 50, 100] };

// As in app-watch.cjs, delay the actual socket write, not the renderer or an answer. Only the
// selected waited operation stops; the second device can still talk to the same engine. The expiry
// clock moves in that detached host only, after startup (the ledger already has its own clock).
export function waitProbe(scratch: string): string[] {
  const path = join(scratch, 'wait-probe.cjs');
  writeFileSync(path, `
const fs = require('node:fs');
const root = ${JSON.stringify(scratch)};
if (process.env.MAWS_ENGINE_HOST_SPAWNER === 'mawsd' && process.argv.includes('--detached')) {
  const clock = root + '/advance-day';
  const now = Date.now;
  let ahead = false;
  setInterval(() => {
    if (fs.existsSync(clock) === ahead) return;
    ahead = !ahead;
    Date.now = ahead ? () => now() + 86400000 : now;
    if (ahead) fs.writeFileSync(clock + '.seen', String(Date.now()));
    else fs.unlinkSync(clock + '.seen');
  }, 20).unref();
} else {
  const cp = require('node:child_process');
  const spawn = cp.spawn;
  cp.spawn = function(binary, args, options) {
    if (options?.argv0 === 'maws-supervisor' && options.env?.MAWS_ENGINE_HOST_SPAWNER === 'mawsd' && args.includes('--detached'))
      args = ['--require', __filename, ...args];
    return spawn.call(this, binary, args, options);
  };
  const proto = require('node:net').Socket.prototype;
  const write = proto.write;
  proto.write = function(line, ...args) {
    const send = () => write.call(this, line, ...args);
    if (typeof line !== 'string' || !line.startsWith('{') || !line.includes('session.send.waited')) return send();
    const req = JSON.parse(line);
    if (req.t !== 'req' || req.name !== 'host.op' || req.input?.name !== 'session.send.waited') return send();
    const file = root + '/hold-' + req.input.input.appSessionId;
    if (!fs.existsSync(file)) return send();
    fs.writeFileSync(file + '.seen', req.input.opId);
    const poll = setInterval(() => {
      if (fs.existsSync(file)) return;
      clearInterval(poll);
      send();
    }, 10);
    return true;
  };
}
`);
  return ['--require', path];
}

async function open(stage: TwoMachines, s: Session, page = stage.page): Promise<void> {
  await stage.select(s, page);
  await stage.tidy(page);
  await expect(main(page).locator(`[data-composer="${s.address}"]:visible`)).toBeVisible(within);
  await expect(message(page)).toBeEditable(within);
  await expect(primary(page)).toHaveAttribute('data-submit-state', 'send', within);
  await expect(main(page).locator('[data-link-phase]:visible')).toHaveCount(0, within);
}

async function replace(page: Page, text: string): Promise<void> {
  await message(page).click();
  await page.keyboard.press('ControlOrMeta+A');
  if (text) await page.keyboard.insertText(text);
  else await page.keyboard.press('Backspace');
  await expect(message(page)).toHaveText(text);
}

async function send(stage: TwoMachines, s: Session, page: Page, text: string): Promise<void> {
  stage.expects(s, text);
  await expect(message(page)).toHaveText(text);
  await message(page).click();
  await page.keyboard.press('Enter');
  await expect.poll(() => stage.entered(s, text), soon).toBe(1);
  await stage.atRest(s);
  await expect(message(page)).toHaveText('', within);
  await expect(main(page).locator('[data-intent]:visible')).toHaveCount(0, within);
}

async function cut(stage: TwoMachines): Promise<void> {
  stage.route.cut();
  // The same strip can also be about a view that is still loading on a live link.
  await expect(main(stage.page).locator('[data-link-words="line"]:visible')).toHaveAttribute('data-link-phase', /^(reconnecting|offline)$/, within);
}

// An engine input without a matching user row (e.g. an unintended steer), and even one with
// different words, fails too. The only fixture command in these sessions is the initial seed.
function effects(stage: TwoMachines, s: Session, sent: string[]): void {
  const turns = stage.history(s).filter((row) => row.type === 'user').map((row) => row.message?.content);
  expect(turns).toEqual([`rw seed ${s.ordinal} 32`, ...sent]);
  const trace = appTrace(stage.scratch, s.engine);
  expect(trace.filter((e) => e.kind === 'launch')).toHaveLength(1);
  expect(trace.filter((e) => ['receive', 'unexpected'].includes(e.kind)).map((e) => e.kind)).toEqual(sent.map(() => 'receive'));
  expect(trace.filter((e) => e.kind === 'entered')).toHaveLength(sent.length);
}

async function restart(stage: TwoMachines): Promise<void> {
  await stage.endApp('kill');
  await stage.launch();
  await stage.linkUp();
}

const intent = (stage: TwoMachines, id: string) => main(stage.page).locator(`[data-intent="${id}"]:visible`);
async function queue(stage: TwoMachines, s: Session, text: string): Promise<string> {
  await open(stage, s);
  await expect(main(stage.page).getByText(stage.lastRow(s)).last()).toBeVisible(within);
  await expect.poll(async () => (await state(stage.native, s)).conversation?.mark ?? null, within).not.toBeNull();
  // The full reader can paint before the separate standing that permits offline waiting.
  await expect.poll(async () => {
    const saved = await invoke<{ copy: { text: string } | null }>(stage.page, 'remote.saved', { of: s.address });
    return saved.copy?.text.includes(stage.lastRow(s)) ?? false;
  }, { ...soon, message: 'A knows who may keep this conversation and has its latest rows' }).toBe(true);
  await cut(stage);
  stage.expects(s, text);
  await message(stage.page).click();
  await stage.page.keyboard.type(text);
  await expect(message(stage.page)).toHaveText(text);
  await message(stage.page).press('Enter');
  const line = main(stage.page).locator('[data-intent]:visible').filter({ hasText: text });
  const before = Date.now();
  try {
    await line.getByRole('button', { name: 'Send when B is back' }).click({ timeout: 30_000 });
  } catch (error) {
    const { intents } = await invoke<{ intents: Intent[] }>(stage.page, 'intent.list', undefined);
    const offered = intents.filter(r => r.to === s.address).map(({ stands, why, waitable }) => ({ stands, why, waitable }));
    const log = join(stage.a.userData, 'logs/main.log');
    const decisions = existsSync(log) ? readFileSync(log, 'utf8').match(/\[intents\] wait: [\w-]+/g)?.slice(-5) : [];
    console.log('RW12 offer:', offered, await line.allInnerTexts(), decisions);
    throw error;
  }
  await expect(line.getByRole('status')).toHaveText(/^Waits for B until /, within);
  const id = (await line.getAttribute('data-intent'))!;
  // A missing point would turn this into a different test: it can only ask, never dispatch.
  const stored = JSON.parse(readFileSync(join(stage.a.userData, 'intents/intents.json'), 'utf8'));
  const record = stored.waiting.find((row: Intent) => row.id === id);
  expect(record).toMatchObject({
    stands: 'waits', to: s.address, wait: { point: { mark: expect.any(String) } },
  });
  expect(record.wait.until - before).toBeGreaterThanOrEqual(86_400_000);
  expect(record.wait.until - Date.now()).toBeLessThanOrEqual(86_400_000);
  return id;
}

// The page can still show Cancel while its "out" event is in transit. Delay that notification
// and the actual pre-send disk write. Nothing else is paused: main must withdraw an operation
// already going out on a live channel, before the write completes and allows it onto the wire.
async function cancelDuringDispatch(stage: TwoMachines, id: string): Promise<void> {
  const { app, page, userData } = stage.a;
  const win = await app.browserWindow(page);
  const gate = await win.evaluateHandle(async (window, { id, file }) => {
    const fs = process.getBuiltinModule('node:fs') as typeof import('node:fs');
    const handle = await fs.promises.open(file, 'r');
    const proto: typeof handle = Object.getPrototypeOf(handle);
    await handle.close();
    let resume!: () => void;
    const held = new Promise<void>((resolve) => { resume = resolve; });
    const write = proto.writeFile;
    let writing = false;
    proto.writeFile = async function (data, options) {
      await write.call(this, data, options);
      if (typeof data !== 'string' || !data.includes(id) || !data.includes('session.send.waited')) return;
      if (!fs.existsSync(file + '.new') || fs.readFileSync(file + '.new', 'utf8') !== data) return;
      const record = JSON.parse(data).waiting?.find((r: Intent) => r.id === id);
      if (record?.stands !== 'out' || record.attempt?.name !== 'session.send.waited' || !record.attempt.opId) return;
      writing = true;
      await held;
    };
    const contents: WebContents = window.webContents;
    const send = contents.send;
    const events: (() => void)[] = [];
    contents.send = function (channel, ...args) {
      if (channel === 'maws:evt:intent.changed' && args[0]?.intent?.id === id && args[0].intent.stands === 'out') {
        events.push(() => send.call(contents, channel, ...args));
      } else send.call(contents, channel, ...args);
    };
    return {
      ready: () => writing && events.length > 0,
      release() {
        contents.send = send;
        proto.writeFile = write;
        for (const tell of events) tell();
        resume();
      },
    };
  }, { id, file: join(userData, 'intents/intents.json') });
  const at = Date.now();
  const reason = 'Not sent: it no longer waits for B';
  try {
    stage.route.restore();
    await stage.linkUp();
    await expect.poll(() => gate.evaluate((g) => g.ready()), { ...soon, message: 'the actual waited send is writing its operation ID' }).toBe(true);
    await intent(stage, id).getByRole('button', { name: 'Cancel', exact: true }).click();
    // Main has taken it back, but can't acknowledge Cancel to the page until the second write.
    await expect.poll(async () => {
      const { intents } = await invoke<{ intents: Intent[] }>(page, 'intent.list', undefined);
      return intents.find((r) => r.id === id);
    }, soon).toMatchObject({ stands: 'not-sent', why: reason });
    expect(Date.now() - at).toBeLessThan(60_000);
  } finally {
    await gate.evaluate((g) => g.release());
    await gate.dispose();
    await win.dispose();
  }
  await expect(intent(stage, id).getByRole('status')).toHaveText(reason, within);
}

async function changeAccess(page: Page, s: Session): Promise<void> {
  const policy = await invoke<OrgPolicy>(page, 'org.policy.get', { address: s.address });
  if (!policy.ok || !policy.supported) throw new Error('no session policy on B: ' + JSON.stringify(policy));
  const start = policy.policies.find((p) => p.session === s.id);
  if (!start || 'unavailable' in start || start.access !== 'listed') throw new Error('expected a listed session on B');
  let policyRev = start.policyRev;
  for (const access of ['org-converse', 'listed']) {
    const answer = await invoke(page, 'org.policy.set', { address: s.address, access, policyRev });
    policyRev += 1;
    expect(answer).toMatchObject({ ok: true, results: [{ state: 'done', changed: true, policyRev }], policy: { access, policyRev } });
  }
}

export async function waits(stage: TwoMachines): Promise<void> {
  const c = (await stage.second()).page;
  const arrived = 'C started the next turn.';
  const checks: (() => void)[] = [];
  for (const [index, order] of (['cancel', 'moved', 'late', 'shared', 'revoked'] as const).entries()) {
    await test.step(`waiting message: ${order}`, async () => {
      const s = await stage.appSession(index + 1);
      const text = `Leave this one out: ${order}.`;
      if (order === 'moved' || order === 'shared') await open(stage, s, c);
      const id = await queue(stage, s, text);
      if (order === 'moved') await replace(c, arrived);
      const status = intent(stage, id).getByRole('status');
      let op: string | undefined;
      const clock = join(stage.scratch, 'advance-day');
      if (order === 'cancel') {
        await cancelDuringDispatch(stage, id);
      } else if (order === 'shared') {
        // Nobody but the sole owner can queue. Change and restore this session alone while A
        // sees neither transition; the final access is identical, the authorization is not.
        await changeAccess(c, s);
        stage.route.restore();
        await expect(status).toHaveText('Not sent: who can use this session has changed', within);
      } else if (order === 'revoked') {
        await stage.scene.org.revokeClient();
        await stage.scene.orgMoved();
        stage.route.restore();
        await expect(main(stage.page).locator('[data-link-words="middle"][data-link-phase="removed"]')).toBeVisible(within);
        effects(stage, s, []);
        await stage.endApp('kill');
        await stage.launch();
        await expect.poll(() => machineOf(stage.page, stage.b.ref), within).toBeUndefined();
        await expect(invoke(stage.page, 'session.get', { appSessionId: s.id }, stage.b.ref)).rejects.toThrow();
        await expect(main(stage.page).locator(`[data-composer="${s.address}"]`)).toHaveCount(0);
        await stage.linkUp(await stage.second());
      } else {
        const hold = join(stage.scratch, 'hold-' + s.id);
        writeFileSync(hold, '');
        stage.route.restore();
        try {
          await expect.poll(() => existsSync(hold + '.seen'), { ...soon, message: 'B handed the waited send to the host socket' }).toBe(true);
          op = readFileSync(hold + '.seen', 'utf8');
          if (order === 'moved') await send(stage, s, c, arrived);
          else {
            writeFileSync(clock, '');
            await expect.poll(() => existsSync(clock + '.seen'), soon).toBe(true);
          }
        } finally {
          unlinkSync(hold);
        }
        await expect(status).toHaveText(order === 'moved' ? 'The conversation may have moved on since you wrote this' : 'Not sent: B wasn’t back within 24 hours', within);
        if (order === 'late') {
          unlinkSync(clock);
          await expect.poll(() => existsSync(clock + '.seen'), soon).toBe(false);
        }
      }

      checks.push(() => {
        effects(stage, s, order === 'moved' ? [arrived] : []);
        const ledger = join(stage.b.userData, 'supervisor/ops.jsonl');
        type Entry = { opId: string; claim?: { name: string; target: string }; result?: unknown };
        const rows: Entry[] = existsSync(ledger) ? readFileSync(ledger, 'utf8').split('\n').slice(0, -1).map((line) => JSON.parse(line)) : [];
        const claims = rows.filter((r) => r.claim?.target === s.id && r.claim.name === 'session.send.waited');
        expect(claims.map((row) => row.opId)).toEqual(op ? [op] : []);
        if (op) expect(rows.find((row) => row.opId === op && row.result)?.result).toEqual({ ok: true, value: { outcome: 'not-sent', why: order } });
      });
      if (order !== 'revoked') {
        await stage.linkUp();
        await stage.atRest(s);
        checks.at(-1)!();
        await expect.poll(() => {
          const file = JSON.parse(readFileSync(join(stage.a.userData, 'intents/intents.json'), 'utf8'));
          return file.waiting?.some((r: Intent) => r.id === id && (r.stands === 'out' || r.stands === 'waits')) ?? false;
        }, soon).toBe(false);
        await restart(stage);
        await open(stage, s);
        const record = async () => (await invoke<{ intents: Intent[] }>(stage.page, 'intent.list', undefined)).intents.find((r) => r.id === id);
        if (order !== 'shared') await expect.poll(record, soon).toMatchObject({ text, stands: order === 'moved' ? 'asks' : 'not-sent' });
        else expect(await record()).toBeUndefined();
      }
      for (const check of checks) check();
      console.log('RW12 withheld through relaunch:', order);
    });
  }
}

function words(draft: Draft | null): string | null {
  if (!draft) return null;
  const doc = draft.doc as { content: { content?: { text: string }[] }[] };
  return doc.content.map((p) => p.content?.map((node) => node.text).join('') ?? '').join('\n');
}

const kept = (stage: TwoMachines, s: Session) => stage.b.request<Draft | null>('session.drafts.get', { appSessionId: s.id });
const saved = (stage: TwoMachines, s: Session, text: string | null) =>
  expect.poll(async () => words(await kept(stage, s)), { ...soon, message: 'the actual owner draft on B' }).toBe(text);
const apart = (page: Page, s: Session) => page.evaluate((address) => JSON.parse(sessionStorage.getItem('maws.draft.apart:' + address) ?? 'null') as Draft | null, s.address);

async function offlineEdit(stage: TwoMachines, s: Session, text: string): Promise<void> {
  const save = await commandGate(stage.native, s, 'drafts.set', 'observe');
  await cut(stage);
  await replace(stage.page, text);
  // Main holds an offline save for its full ordinary act budget. Only
  // afterwards is this a stranded draft being recovered by the renderer.
  await expect.poll(save.read, { timeout: REMOTE_ACT_PENDING_MS + 20_000 }).toMatchObject({ seen: true, returned: true, admitted: false });
}

// B's clear has a revision of its own, too. Reconnection alone must not silently resurrect it.
// Check the warning and the window's recovered words, not just the box that has never unmounted.
async function conflict(stage: TwoMachines, s: Session, here: string, there: string | null): Promise<void> {
  stage.route.restore();
  const notice = stage.page.locator('[data-toast-viewport]').getByText(/This draft was also changed on another device/);
  const told = notice.waitFor({ state: 'visible', timeout: 15_000 }).then(() => true, () => false);
  await stage.linkUp();
  await expect(main(stage.page).locator('[data-link-phase]:visible')).toHaveCount(0, within);
  await expect(message(stage.page)).toHaveText(here);
  const warned = await told;
  const stored = words(await apart(stage.page, s)) === here;
  const theirs = words(await kept(stage, s)) === there;
  await stage.page.reload();
  await open(stage, s);
  const restored = await expect(message(stage.page)).toHaveText(here, { timeout: 10_000 }).then(() => true, () => false);
  const retained = words(await kept(stage, s)) === there;
  console.log('RW12 recovered draft:', { warned, stored, theirs, restored, retained });
  if (!restored) {
    await message(stage.page).focus();
    await stage.page.keyboard.press('ControlOrMeta+z');
    console.log('RW12 recovered by Undo:', await message(stage.page).textContent() === here);
  }
  expect({ warned, stored, theirs, restored, retained }).toEqual({ warned: true, stored: true, theirs: true, restored: true, retained: true });
}

export async function drafts(stage: TwoMachines): Promise<void> {
  const c = (await stage.second()).page;
  const s = await stage.appSession(1);
  const base = 'Numbers for the release.';
  const mine = 'A: send only the reviewed numbers.';
  const theirs = 'C: keep the unreleased numbers.';
  const later = 'A: add the notes before publishing.';
  const ready = 'C: use the final numbers.';
  const nextDraft = 'C: do not send the appendix.';

  await test.step('both edit; sending the recovered version leaves the unseen draft on B', async () => {
    await open(stage, s, c);
    await replace(c, base);
    await saved(stage, s, base);
    await open(stage, s);
    await expect(message(stage.page)).toHaveText(base, within);
    await offlineEdit(stage, s, mine);
    await replace(c, theirs);
    await saved(stage, s, theirs);
    await conflict(stage, s, mine, theirs);
    await send(stage, s, stage.page, mine);
    effects(stage, s, [mine]);
    await restart(stage);
    await open(stage, s);
    await expect(message(stage.page)).toHaveText(theirs, within);
    expect(words(await kept(stage, s))).toBe(theirs);
  });

  await test.step('another device sends while A is offline; a recovered edit cannot become a second send', async () => {
    await offlineEdit(stage, s, later);
    await expect(message(c)).toHaveText(theirs);
    await replace(c, ready);
    await saved(stage, s, ready);
    await send(stage, s, c, ready);
    await saved(stage, s, null);
    await conflict(stage, s, later, null);
    await replace(c, nextDraft);
    await saved(stage, s, nextDraft);
    await replace(stage.page, '');
    await expect.poll(() => apart(stage.page, s), soon).toBeNull();
    await restart(stage);
    await open(stage, s);
    await expect(message(stage.page)).toHaveText(nextDraft, within);
    effects(stage, s, [mine, ready]);
  });

  await test.step('another device clears the draft during the cut; no resurrection or silent loss', async () => {
    await offlineEdit(stage, s, later);
    await expect(message(c)).toHaveText(nextDraft);
    await replace(c, '');
    await saved(stage, s, null);
    await conflict(stage, s, later, null);
    await replace(stage.page, '');
    await expect.poll(() => apart(stage.page, s), soon).toBeNull();
    await restart(stage);
    await open(stage, s);
    expect(await kept(stage, s)).toBeNull();
    effects(stage, s, [mine, ready]);
  });

  await test.step('a real prefill arrives before the first read of the other device’s draft', async () => {
    const early = await stage.appSession(2);
    const other = 'C: do not lose this unseen draft.';
    const note = 'A: compare with last month.';
    await open(stage, early, c);
    await replace(c, other);
    await saved(stage, early, other);
    const first = await commandGate(stage.native, early, 'drafts.get', 'hold');
    try {
      await open(stage, early);
      await expect.poll(first.read, soon).toMatchObject({ seen: true, returned: false });
      // rw.composer.ts's Add a note goes through prefillComposer; Edit on a bubble now edits it in place.
      await message(stage.page).click();
      await stage.page.keyboard.type('/memory');
      await expect(stage.page.getByRole('listbox', { name: 'Commands' }).locator('[aria-selected="true"]')).toContainText('/memory');
      await stage.page.keyboard.press('Enter');
      await stage.page.getByRole('button', { name: 'Add a note' }).click();
      await expect(message(stage.page)).toContainText('#');
      await stage.page.keyboard.insertText(note);
      await expect(message(stage.page)).toHaveText('# ' + note);
    } finally {
      await first.release();
    }
    await expect.poll(first.read, soon).toMatchObject({ returned: true, admitted: true });
    // A safe merge or two explicitly separate versions are both fine.
    await expect.poll(async () => words(await apart(stage.page, early)) ?? words(await kept(stage, early)), soon).toContain(note);
    const remote = words(await kept(stage, early));
    const local = words(await apart(stage.page, early));
    expect.soft([remote, local], 'a prefill cannot supersede words nobody saw').toEqual(
      local === null ? [other + '\n# ' + note, null] : [other, '# ' + note],
    );
    effects(stage, early, []);
  });

  await test.step('lost save receipt; another device writes in the very same millisecond', async () => {
    const lost = await stage.appSession(3);
    const first = 'A: edits before the cut.';
    const other = 'C: independent edit, same millisecond.';
    const next = 'A: edits after the cut.';
    await open(stage, lost);
    await replace(stage.page, base);
    await saved(stage, lost, base);
    const save = await commandGate(stage.native, lost, 'drafts.set', 'observe');
    const dropped = stage.route.droppedBytes;
    stage.route.dropReplies();
    await replace(stage.page, first);
    await saved(stage, lost, first);
    await expect.poll(() => stage.route.droppedBytes, soon).toBeGreaterThan(dropped);
    expect(await save.read()).toMatchObject({ seen: true, returned: false });
    await cut(stage);
    const landed = (await kept(stage, lost))!;
    await open(stage, lost, c);
    await expect(message(c)).toHaveText(first, within);
    // Move only C's renderer clock, not the saved document, version checks, or either channel.
    const millis = Date.parse(landed.updatedAt.slice(0, 24));
    await c.clock.setFixedTime(millis);
    await replace(c, other);
    await saved(stage, lost, other);
    const competing = (await kept(stage, lost))!;
    expect(competing.updatedAt.slice(0, 24)).toBe(landed.updatedAt.slice(0, 24));
    stage.route.restore();
    await stage.linkUp();
    await expect.poll(save.read, soon).toMatchObject({ returned: true });
    await expect(main(stage.page).locator('[data-link-phase]:visible')).toHaveCount(0, within);
    await expect(message(stage.page)).toHaveText(first);
    await replace(stage.page, next);
    await expect.poll(async () => words(await apart(stage.page, lost)) ?? words(await kept(stage, lost)), soon).toBe(next);
    expect(words(await kept(stage, lost)), 'A never saw the competing version').toBe(other);
    expect(words(await apart(stage.page, lost))).toBe(next);
    effects(stage, lost, []);
    effects(stage, s, [mine, ready]);
  });
}
