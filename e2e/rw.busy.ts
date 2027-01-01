// Parent-Level Acceptance, not an X1 sample. One profile all the way through;
// no step restarts a failed fixture or turns a missing wait into a timing.
import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { observeResolution, resumedLaunch } from '../test/support/rw/app';
import { withCleanup } from '../test/support/rw/paired';
import { NativeRoute } from '../test/support/rw/route';
import { applicationOf } from './support/launch';
import { hereGround, q, type Ground } from './support/remote-folder';
import { chooseMachine, invoke, machineOf, newChatInNoProject, placeItem, projectChip, shownTerminal, terminalRows, typeInTerminal } from './support/remote-page';
import { openSurface, surface } from './support/shell';
import { sidebarOf, waitingRow } from './support/sidebar';
import { commandGate, main, message, primary, state } from './support/rw/app-session';
import { visibleText } from './support/rw/app-view';
import { linuxHost } from './support/rw/busy-far';
import { keepBusyFailure, watchMessageLines } from './support/rw/busy-evidence';
import { BusyDisplay, front, terminalPixels } from './support/rw/busy-display';
import { moving } from './support/rw/busy-copy';
import { writer } from './support/rw/busy-peer';
import { copyEnv, localExchange } from './support/rw/cuts-copy';
import { echoProbe } from './support/rw/echo';
import { painted } from './support/rw/native';
import { calibrate } from './support/rw/route';
import { isolated } from './support/rw/source';
import { TwoMachines, type Session } from './support/rw/two-machines';

type Carrier = 'direct' | 'relay';
const within = { timeout: 45_000, intervals: [10, 20, 40] };
let display: BusyDisplay;
const mark = (name: string, at: number) => console.log('RW_BUSY', name, Math.ceil(performance.now() - at), 'ms', JSON.stringify(display.snapshot()));
const line = (page: Page) => main(page).locator('[data-intent]:visible');

async function up(stage: TwoMachines, carrier: Carrier) {
  await expect.poll(async () => {
    const link = await machineOf(stage.page, stage.b.ref);
    return link?.state === 'up' && link.carrier;
  }, { ...within, message: 'A → B on ' + carrier }).toBe(carrier);
}

async function coverage(page: Page, name: string) {
  const guard = await page.evaluateHandle((name) => {
    const seen = { frames: 0, named: 0, grouped: 0, clear: 0, missing: 0, stopped: false, gaps: [] as { at: number; line: string; waiting: number }[] };
    const inspect = () => {
      const panel = document.querySelector<HTMLElement>('[data-region="sidebar"]');
      if (panel?.offsetHeight) {
        seen.frames++;
        if (panel.innerText.includes('Nothing needs you right now.')) seen.clear++;
        const notice = panel.querySelector<HTMLElement>('[data-unreported]');
        const ids = notice?.querySelector('[aria-describedby]')?.getAttribute('aria-describedby');
        if (notice?.innerText.includes(name)) seen.named++;
        else if (ids?.split(' ').some(id => document.getElementById(id)?.textContent?.includes(name))) seen.grouped++;
        else if (seen.named && panel.querySelector('[data-list="attention"]')) {
          seen.missing++;
          if (seen.gaps.length < 3) seen.gaps.push({ at: Math.ceil(performance.now()), line: notice?.innerText ?? 'none', waiting: panel.querySelectorAll('[data-place="attention"]').length });
        }
      }
      if (!seen.stopped) requestAnimationFrame(inspect);
    };
    requestAnimationFrame(inspect);
    return seen;
  }, name);
  return async (stop = false) => {
    const notice = sidebarOf(page).locator('[data-unreported]').filter({ hasText: name });
    await painted(notice);
    const record = await guard.evaluate((seen, stop) => { seen.stopped = stop; return seen; }, stop);
    expect(record.named).toBeGreaterThan(0);
    expect(record.clear).toBe(0);
    expect(record.missing, 'D remained named, including the description when several were silent: ' + JSON.stringify(record.gaps)).toBe(0);
    if (stop) {
      const first = await applicationOf(page).evaluate(() => (globalThis as { __busyClear?: { armed: boolean; clear: boolean } }).__busyClear);
      expect(first).toEqual({ armed: true, clear: false });
      console.log('RW_BUSY checked sidebar frames', record);
    }
  };
}

async function folder(stage: TwoMachines, ground: Ground, page: Page, firstVisit = false) {
  const { producer: { cwd } } = stage;
  const file = join(cwd, 'notes.txt');
  const from = performance.now();
  if (firstVisit) {
    await newChatInNoProject(page);
    await chooseMachine(page, 'B');
    await projectChip(page, null).click();
    await placeItem(page, 'work').first().click();
  } else {
    // New chat inherits the current session’s project and machine.
    await sidebarOf(page).getByRole('button', { name: 'New chat', exact: true }).click();
  }
  await painted(main(page).locator('[data-place-line="here"]'));
  await openSurface(page, 'Files');
  const row = (path: string) => surface(page, 'files').locator(`[role="treeitem"]:not([data-changed-row])[data-path="${path}"]`);
  await expect(row(cwd)).toBeVisible(within);
  if ((await row(cwd).getAttribute('aria-expanded')) !== 'true') await row(cwd).click();
  await row(file).click();
  const viewer = page.locator(`[data-file-viewer][data-path="${file}"]:visible`).first();
  await expect(viewer).toHaveAttribute('data-editable', 'true', within);
  const first = viewer.locator('.cm-content .cm-line').first();
  await painted(first);
  expect(await first.innerText()).toBe(ground.read(file)!.split('\n')[0]);
  mark('new chat → folder and first file', from);
  return {
    viewer, file, first,
    async edit(text: string) {
      await first.click({ position: { x: 3, y: 4 } });
      await page.keyboard.press('Home');
      await page.keyboard.type(text);
      await page.keyboard.press('Enter');
      await expect(first).toHaveText(text);
      await expect(viewer).toHaveAttribute('data-dirty', 'true');
    },
    save: () => viewer.getByRole('button', { name: 'Save', exact: true }).click(),
  };
}

async function beforeChat(stage: TwoMachines, ground: Ground) {
  const { page, b, producer: { cwd } } = stage;
  ground.sh(`cd ${q(cwd)}; echo original > notes.txt; git add notes.txt; git commit -qm Initial`);
  await b.request('session.projects.add', { directory: cwd });
  const d = await folder(stage, ground, page, true);
  await d.edit('first edit');
  const save = performance.now();
  await d.save();
  await expect(d.viewer).toHaveAttribute('data-dirty', 'false', within);
  expect(ground.read(d.file)).toEqual('first edit\noriginal\n');
  mark('Save → clean and persisted', save);
  await openSurface(page, 'Terminal');
  const terminal = await shownTerminal(page);
  await expect.poll(async () => (await terminalRows(page, terminal)).join('').trim(), within).not.toBe('');
  const at = performance.now();
  await typeInTerminal(page, terminal, 'pwd -P | tee chosen.txt');
  await expect.poll(async () => (await terminalRows(page, terminal)).map(row => row.trim()), within).toContain(cwd);
  expect(ground.read(join(cwd, 'chosen.txt'))).toBe(cwd + '\n');
  expect(await b.request('engine.sessions')).toEqual([]);
  expect((await b.request<{ sessions: unknown[] }>('session.list', {})).sessions).toHaveLength(0);
  mark('terminal command → output and B file, no session', at);
}

async function controls(page: Page, s: Session) {
  await expect(main(page).locator('[data-composer]:visible')).toHaveAttribute('data-composer', s.address, within);
  await expect(main(page).locator('[data-link-phase]:visible, .transcript-saved:visible')).toHaveCount(0, within);
  await expect(message(page)).toBeEditable(within);
  await expect(primary(page)).toHaveAttribute('data-submit-state', /send|stop/, within);
}

async function current(stage: TwoMachines, s: Session, page = stage.page) {
  const newest = stage.history(s).reverse().flatMap(row => {
    const content = row.message?.content;
    if (row.type === 'user' && typeof content === 'string') return [{ id: 'user:' + row.uuid, text: content }];
    if (row.type !== 'assistant' || !Array.isArray(content) || content[0]?.type !== 'text') return [];
    return [{ id: 'text:' + row.message?.id + ':0', text: String(content[0].text) }];
  })[0];
  if (!newest) throw new Error('no host text');
  const tail = main(page).locator(`[data-transcript-scroller]:visible [data-row-id="${newest.id}"]`);
  await expect(tail).toContainText(newest.text.trim(), within);
  await painted(tail);
  await controls(page, s);
}

async function open(stage: TwoMachines, s: Session, page = stage.page) {
  const row = await stage.row(s, page);
  const at = performance.now();
  await row.click();
  await stage.rest(page);
  await current(stage, s, page);
  mark((page === stage.page ? 'A' : 'C') + ' open ' + s.lane + ' → latest and editable', at);
  await stage.tidy(page);
}

async function answer(stage: TwoMachines, asks: Session, c: Page, who: 'A' | 'C') {
  const { page } = stage;
  const device = who === 'A' ? page : c;
  await front(page);
  console.log('RW_BUSY responder', who);
  const wait = (p: Page) => waitingRow(p, asks.address, 'Needs approval');
  const raised = performance.now();
  await stage.ask(asks);
  await painted(wait(page));
  mark('unopened request → attention on A', raised);
  await painted(wait(c));
  if (who === 'C') await front(c);
  await wait(device).hover();
  const allow = device.getByRole('dialog').getByRole('button', { name: 'Allow once', exact: true });
  await painted(allow);
  mark('request → actionable hover card on ' + who, raised);
  const answers = await stage.observeAction(asks, 'answer');
  const feedback = await allow.evaluateHandle(button => {
    let ms: number | null = null;
    button.addEventListener('click', () => {
      const start = performance.now();
      const shown = () => {
        if (!button.isConnected || !button.getClientRects().length || button.matches(':disabled,[aria-disabled=true]')) ms = performance.now() - start;
        else requestAnimationFrame(shown);
      };
      requestAnimationFrame(shown);
    }, { capture: true, once: true });
    return () => ms;
  });
  const press = performance.now();
  await allow.click();
  await expect.poll(() => feedback.evaluate(ms => ms()), within).not.toBeNull();
  console.log('RW_BUSY Allow click → feedback', await feedback.evaluate(ms => Math.ceil(ms()!)), 'ms');
  await expect(allow).toHaveCount(0, within);
  await stage.rest(device);
  await expect.poll(() => stage.waits(asks), within).toBe(0);
  mark('Allow → settled on B', press);
  if (who === 'C') await front(page);
  await expect(wait(page)).toHaveCount(0, within);
  await expect(wait(c)).toHaveCount(0, within);
  mark('Allow → gone on A and C', press);
  expect(await stage.openInA(asks)).toBe(false);
  expect(await stage.openInA(asks, c)).toBe(false);
  expect(await answers()).toBe(1);
}

async function stillAnswered(stage: TwoMachines, c: Page, answered: Session[]) {
  for (const s of answered) {
    expect(await stage.waits(s)).toBe(0);
    for (const p of [stage.page, c]) {
      expect(await waitingRow(p, s.address, 'Needs approval').count(), 'settled request after reconnect').toBe(0);
    }
  }
}

// A delayed SSH read or dropped frame can put the exact next marker
// above the scrollport before we look. Require the same *new* complete
// marker actually exposed to the person in two consecutive frames.
async function newLine(page: Page, after: number) {
  return main(page).locator('[data-transcript-scroller]:visible').first().evaluate(async (root, after) => {
    const end = performance.now() + 15_000;
    let previous = new Set<number>();
    while (root.isConnected && performance.now() < end) {
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      const viewport = root.getBoundingClientRect();
      const exposed = new Set<number>();
      for (const node of Array.from(root.querySelectorAll('.transcript-answer, .transcript-commentary'))) {
        const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
        for (let child = walker.nextNode(); child; child = walker.nextNode()) {
          for (const hit of (child.textContent ?? '').matchAll(/Station-(\d+)-online/g)) {
            const index = Number(hit[1]);
            if (index <= after) continue;
            const range = new Range();
            range.setStart(child, hit.index!);
            range.setEnd(child, hit.index! + hit[0].length);
            for (const r of Array.from(range.getClientRects())) {
              const y = (r.top + r.bottom) / 2;
              if (!r.width || y < viewport.top || y > viewport.bottom || !node.contains(document.elementFromPoint((r.left + r.right) / 2, y))) continue;
              if (previous.has(index)) return index;
              exposed.add(index);
            }
          }
        }
      }
      previous = exposed;
    }
    throw new Error('no new visible stream line after ' + after);
  }, after, { timeout: 15_000 });
}

async function together(stage: TwoMachines, ground: Ground, carrier: Carrier, other: NativeRoute,
  stream: Session, asks: Session, app: Session, agent: Awaited<ReturnType<typeof writer>>) {
  const { page, b, route } = stage;
  const c = await stage.second();
  await display.watch(c.page, 'C');
  console.log('RW_BUSY C opened', JSON.stringify(display.snapshot()));
  await front(page, 'A');
  await front(c.page, 'C');
  await watchMessageLines(c.page);
  const checkC = await coverage(c.page, stage.silentName);
  await stage.tidy(c.page);
  await checkC();
  const secondRoute = stage.setting.busy!.second;
  const cRTT = await calibrate(secondRoute, c.app, b.ref, 'busy:' + secondRoute.path + '#0');
  console.log('RW_BUSY C RTT ms', cRTT().rtt);
  await front(page);
  const calibration = await calibrate(route, stage.a.app, b.ref, 'busy:' + route.path + '#0');
  console.log('RW_BUSY RTT ms', calibration().rtt);
  const tty = await echoProbe(stage.a, b, stage.producer.cwd, stream.id, terminalPixels);
  const keys = async (where: string) => {
    await front(page);
    console.log('RW_BUSY before keys', where, JSON.stringify(display.snapshot()));
    console.log('RW_BUSY key → echo draw ms', where, (await tty.keys(3)).map(Math.ceil), JSON.stringify(display.snapshot()));
  };
  // The transcript virtualizes even within a streaming answer. Join the
  // overlapping rendered windows, never filling a gap from the engine.
  const replay = await page.evaluateHandle(() => {
    let words = '';
    let last = -1;
    let gap = '';
    let done = false;
    const inspect = () => {
      const el = Array.from(document.querySelectorAll<HTMLElement>('[data-region="main"] [data-transcript-scroller]')).find(s => s.offsetHeight);
      const text = (el?.textContent ?? '').replace(/\s/g, '');
      const lines = [...text.matchAll(/Station-(\d+)-online/g)];
      const start = lines[0];
      const end = lines.at(-1);
      if (!start || !end || Number(end[1]) < last) return;
      const at = words ? words.indexOf(start[0]) : 0;
      if (at < 0) { gap ||= 'no overlap after ' + last; return; }
      const now = words.slice(0, at) + text.slice(start.index, end.index! + end[0].length);
      if (!now.startsWith(words)) gap ||= 'changed replay after ' + last;
      words = now;
      last = Number(end[1]);
    };
    const tick = () => { if (!done) { inspect(); requestAnimationFrame(tick); } };
    tick();
    return {
      read() { inspect(); return { words, last, gap }; },
      stop() { done = true; },
    };
  });
  const fresh = async (where: string, from = performance.now()) => {
    await front(page);
    const prior = stage.trace(stream).findLast(e => e.kind === 'line')?.index ?? -40;

    const drawn = await newLine(page, prior).catch(async error => {
      console.log('RW_BUSY stream after', prior, 'B', stage.trace(stream).at(-1), 'A',
        await replay.evaluate(r => { const { last, gap } = r.read(); return { last, gap }; }));
      throw error;
    });
    console.log('RW_BUSY stream at B → painted on A', prior, drawn);
    await controls(page, stream);
    await expect(primary(page)).toHaveText('Stop');
    await expect(primary(page)).toBeEnabled();
    mark(where + ' → new stream line and current control', from);
    // A live marker alone could follow a missing or doubled replay. Check
    // every word up to the last complete marker against the producing turn.
    const { words, last, gap } = await replay.evaluate(r => r.read());
    expect(gap).toBe('');
    expect(last).toBeGreaterThanOrEqual(drawn);
    const trace = stage.trace(stream).find(e => e.kind === 'line' && e.index === last);
    expect(createHash('sha256').update(words).digest('hex')).toBe(trace?.prefixHash);
  };
  await keys('quiet');
  await b.request('session.send', { appSessionId: stream.id, content: 'rw work 2' });
  await fresh('initial');
  expect(await stage.openInA(asks)).toBe(false);
  const copy = await moving(stage, ground, app);
  await copy.advanced(0);
  const concurrent = agent(mark).catch((error: unknown) => error);
  await answer(stage, asks, c.page, 'A');
  const answered = [asks];
  await fresh('after answer');
  await keys('during upload');
  const job = await concurrent;
  if (job !== undefined) throw job;
  await copy.advanced(1);
  // Leave the streaming space and switch back to it without reopening a
  // reader by hand. Its next presented line, not an editable cached pane,
  // proves currency. The same live shell must still accept the next key.
  await open(stage, app);
  const row = await stage.row(stream);
  const back = performance.now();
  await row.click();
  await visibleText(main(page).locator('[data-transcript-scroller]:visible').first(), 'Station-', 'Station-');
  mark('switch back during upload → readable stream', back);
  await stage.rest();
  await fresh('switch back during upload', back);
  await stage.tidy();
  const change = async (old: NativeRoute, next: NativeRoute) => {
    const step = await copy.busy(old);
    const from = performance.now();
    const direct = stage.scene.aDirect!;
    const hub = stage.scene.aHub;
    if (next.direct) {
      direct.restore();
      hub.cut();
    } else direct.cut();
    await up(stage, next.direct ? 'direct' : 'relay');
    hub.restore();
    await fresh(next.direct ? 'change to direct' : 'change to relay', from);
    await keys(next.direct ? 'on direct' : 'on relay');
    await copy.advanced(step);
    await checkC();
    await stillAnswered(stage, c.page, answered);
  };
  await change(route, other);
  const another = await stage.terminal(9);
  await answer(stage, another, c.page, 'C');
  answered.push(another);
  await fresh('after second responder');
  await change(other, route);
  await up(stage, carrier);
  await tty.close();
  await copy.complete();
  await fresh('transfer completed');
  await replay.evaluate(r => r.stop());
  await replay.dispose();
  return { c, checkC, answered };
}

async function type(stage: TwoMachines, page: Page, s: Session, text: string) {
  stage.expects(s, text);
  await message(page).click();
  await page.keyboard.insertText(text);
  await expect(message(page)).toHaveText(text);
}

async function second(stage: TwoMachines, page: Page, s: Session) {
  await front(page);
  await open(stage, s, page);
  const secondRoute = stage.setting.busy!.second;
  const before = stage.history(s);
  const traffic = secondRoute.traffic;
  expect((await machineOf(page, stage.b.ref))?.carrier).toBe(secondRoute.direct ? 'direct' : 'relay');
  const text = stage.words(s, 'What is new today?');
  await type(stage, page, s, text);
  const witness = s.lane === 'terminal'
    ? await stage.producer.arm(randomUUID().replaceAll('-', '') + ':A/send:' + stage.setting.path + '#' + s.ordinal, s.engine, null)
    : null;
  const at = performance.now();
  await page.keyboard.press('Enter');
  await expect(message(page)).toHaveText('', within);
  mark('C ' + s.lane + ' Enter → composer empty', at);
  const additions = () => stage.history(s).slice(before.length).filter(row => row.type === 'user').map(row => row.message?.content);
  await expect.poll(additions, within).toEqual([text]);
  mark('C ' + s.lane + ' Enter → host entry', at);
  await stage.atRest(s);
  await current(stage, s, page);
  await expect(line(page)).toHaveCount(0, within);
  mark('C ' + s.lane + ' Enter → current', at);
  expect(stage.history(s).slice(0, before.length)).toEqual(before);
  expect(additions()).toEqual([text]);
  expect(stage.claims(s)).toHaveLength(1);
  expect(secondRoute.traffic.up).toBeGreaterThan(traffic.up);
  expect(secondRoute.traffic.down).toBeGreaterThan(traffic.down);
  if (witness) {
    const delivery = await witness.finish();
    expect(delivery.final).toMatchObject({ entered: 1, fault: null });
    expect(delivery.executor.result).toBe('entered');
    console.log('RW_BUSY terminal bridge marks ms', delivery.executor.marks);
  } else expect(stage.trace(s).filter(e => e.kind === 'entered')).toHaveLength(1);
}

async function lost(stage: TwoMachines, s: Session, carrier: Carrier, check: Awaited<ReturnType<typeof coverage>>) {
  await front(stage.page);
  await open(stage, s);
  const { route, page } = stage;
  const text = 'Make a single copy.';
  await type(stage, page, s, text);
  const gate = await commandGate(stage.native, s, 'send', 'hold');
  const dropped = route.droppedBytes;
  const at = performance.now();
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await gate.read()).seen, within).toBe(true);
  route.dropReplies();
  await gate.release();
  await expect.poll(() => stage.entered(s, text), within).toBe(1);
  mark('lost Send → execution', at);
  const op = stage.pendingSend(s);
  expect(stage.claims(s)).toEqual([op]);
  await expect.poll(() => route.droppedBytes, within).toBeGreaterThan(dropped);
  expect((await gate.read()).returned).toBe(false);
  await check(true);
  await stage.endApp('kill');
  route.cut();
  stage.setting.busy!.other.cut();
  const restart = performance.now();
  await stage.launch('first', false);
  await display.watch(stage.page, 'A');
  await front(stage.page, 'A');
  const again = await coverage(stage.page, stage.silentName);
  await stage.a.app.evaluate(observeResolution, op);
  route.restore();
  if (carrier === 'direct') stage.setting.busy!.other.restore();
  await up(stage, carrier);
  await stage.select(s);
  await stage.tidy();
  await expect(line(stage.page)).toHaveCount(0, within);
  await expect(message(stage.page)).toHaveText('', within);
  await current(stage, s);
  const user = stage.history(s).filter(row => row.type === 'user' && row.message?.content === text);
  expect(user).toHaveLength(1);
  const shown = main(stage.page).locator('[data-transcript-scroller]:visible [data-kind="user"]').filter({ hasText: text });
  await expect(shown).toHaveCount(1, within);
  expect(await shown.evaluate(el => el.closest('[data-row-id]')?.getAttribute('data-row-id'))).toBe('user:' + user[0]!.uuid);
  await painted(shown);
  expect(await stage.a.app.evaluate(() => (globalThis as unknown as { __rwResolution(): boolean }).__rwResolution()),
    'the new process received B’s successful query result for the original op').toBe(true);
  mark('restart → resolved by original ID, same Send shown, no outstanding press', restart);
  await again();
  return { again, audit() {
    expect(stage.claims(s)).toEqual([op]);
    expect(stage.entered(s, text)).toBe(1);
    expect(stage.trace(s).filter(e => ['entered', 'unexpected'].includes(e.kind)).map(e => e.kind)).toEqual(['entered']);
    expect(stage.reached(s, 'launch')).toBe(1);
  } };
}

async function wake(stage: TwoMachines, s: Session, reason: 'stop' | 'idle') {
  const { page, b } = stage;
  await watchMessageLines(page);
  const launched = stage.trace(s);
  console.log('RW_BUSY wake', s.id, s.engine);
  const exit = performance.now();
  if (reason === 'stop') await b.request('session.stop', { appSessionId: s.id, reason });
  else await b.request('host.configure', { idleExitMs: 2500 });
  await expect.poll(async () => (await state(stage.native, s)).exit?.reason, within).toBe(reason);
  const stopped = await state(stage.native, s);
  if (reason === 'idle') await b.request('host.configure', { idleExitMs: 600_000 });
  mark(reason + ' → exited', exit);
  const listed = () => page.evaluate(async id => {
    const result = await window.maws.invoke('org.rows', undefined);
    return result.ok ? result.value.rows.find(row => row.session === id)?.state : undefined;
  }, s.id);
  await expect.poll(listed, { ...within, message: 'on A: sminos now states the session is stopped' }).toBe('stopped');
  mark(reason + ' → listed stopped', exit);
  await open(stage, s);
  const text = 'Continue after ' + reason + '.';
  await type(stage, page, s, text);
  expect(stage.reached(s, 'launch')).toBe(1);
  let at = performance.now();
  let gate: Awaited<ReturnType<typeof commandGate>> | undefined;
  await page.keyboard.press('Enter');
  if (reason === 'stop') {
    await expect(line(page).getByRole('status')).toHaveText('Not sent: the session was stopped on B', within);
    const resume = line(page).getByRole('button', { name: 'Resume & send' });
    await painted(resume);
    mark('stopped: Enter → not sent', at);
    expect(stage.entered(s, text)).toBe(0);
    expect(stage.reached(s, 'launch')).toBe(1);
    gate = await commandGate(stage.native, s, 'send', 'observe');
    at = performance.now();
    await resume.click();
  }
  try {
    await expect.poll(() => stage.entered(s, text), within).toBe(1);
  } catch (error) {
    if (gate) console.log('RW_BUSY resume command', await gate.read().catch(String));
    throw error;
  }
  mark(reason + ' → resumed entry', at);
  await stage.atRest(s);
  await current(stage, s);
  await expect(line(page)).toHaveCount(0, within);
  mark(reason + ' → resumed answer', at);
  const after = stage.trace(s);
  const launch = resumedLaunch(reason, stopped, launched, after);
  expect(launch).toBeTruthy();
  expect(after.filter(e => ['entered', 'unexpected'].includes(e.kind)).map(e => [e.kind, e.launch])).toEqual([['entered', launch]]);
  expect(stage.entered(s, text)).toBe(1);
}

async function compete(stage: TwoMachines, ground: Ground, check: (stop?: boolean) => Promise<void>) {
  const { b, page, scene } = stage;
  const a = await folder(stage, ground, page);
  await a.edit('pending on A');
  const c = await stage.second();
  await front(c.page);
  const other = await folder(stage, ground, c.page);
  await other.edit('saved on C');
  const from = performance.now();
  await other.save();
  await expect(other.viewer).toHaveAttribute('data-dirty', 'false', within);
  const written = 'saved on C\nfirst edit\noriginal\n';
  expect(ground.read(a.file)).toBe(written);
  await front(page);
  await expect(a.viewer.locator('[data-theirs-notice]')).toHaveText('Changed on disk', within);
  await a.save();
  await expect(a.viewer).toHaveAttribute('data-theirs', 'merge', within);
  mark('C save → A conflict on Save', from);
  expect(ground.read(a.file)).toBe(written);
  await a.viewer.locator('[data-editor-controls]').getByRole('button', { name: 'Keep mine', exact: true }).click();
  await expect(a.first).toHaveText('pending on A');
  await painted(a.first);
  const revoke = performance.now();
  await scene.org.amend('Give B to another member', head => {
    const id = 'ab'.repeat(16);
    head.members.push({ id, email: 'new-owner@example.invalid', role: 'member', devices: [] });
    head.machines.find(m => m.ref === b.ref)!.owners = [id];
  });
  await scene.orgMoved();
  await painted(main(page).locator('[data-place-line="owners-only"]'));
  await a.save();
  await expect(a.viewer.getByText(/^Not saved:/)).toBeVisible(within);
  await expect(a.first).toHaveText('pending on A');
  expect(ground.read(a.file)).toBe(written);
  mark('owner changed → denied save with text intact', revoke);
  await check(true);
  return () => expect(ground.read(a.file)).toBe(written);
}

const farConfig = process.env.MAWS_FAR;
for (const carrier of ['direct', 'relay'] as const) test('RW12 busy: ' + carrier, async () => {
  test.setTimeout(900_000);
  await isolated(async (scratch, input) => withCleanup(async add => {
    const far = farConfig ? await linuxHost(farConfig, add) : undefined;
    const ground = far?.ground ?? hereGround(scratch);
    const other = new NativeRoute(carrier === 'relay' ? 'macos/direct/impaired' : 'macos/relay/impaired');
    const stage = await TwoMachines.start(scratch, {
      name: carrier, path: `macos/${carrier}/impaired`, independentSecond: true, clientEnv: copyEnv(scratch),
      releaseCli: join(process.env.RW_SMINOS_ROOT!, 'sminos/bin/sminos'), busy: { other, second: new NativeRoute(`macos/${carrier}/impaired`), far },
    }, far ? { ...input, attach: far.attach } : input);
    add(() => stage.stop());
    display = new BusyDisplay();
    add(async () => display.stop());
    try {
      const start = performance.now();
      await stage.launch();
      await display.watch(stage.page, 'A');
      await up(stage, carrier);
      const first = await coverage(stage.page, stage.silentName);
      await first(true);
      mark(carrier + ' first launch → up, silence named', start);
      await stage.endApp('quit');
      const restart = performance.now();
      await stage.launch();
      const { page } = stage;
      await display.watch(page, 'A');
      await watchMessageLines(page);
      const check = await coverage(page, stage.silentName);
      await up(stage, carrier);
      await check();
      mark(carrier + ' relaunch → up, silence named', restart);
      await beforeChat(stage, ground);
      const agent = await writer(stage, ground, add, far?.source ?? process.env.RW_SMINOS_ROOT!);
      const stream = await stage.appSession(0);
      const asks = await stage.terminal(1);
      const terminal = await stage.terminal(2);
      const app = await stage.appSession(3);
      await open(stage, app);
      await open(stage, stream);
      await check();
      const { c, checkC, answered } = await together(stage, ground, carrier, other, stream, asks, app, agent);
      await second(stage, c.page, terminal);
      await second(stage, c.page, app);
      await checkC();
      await front(page);
      await up(stage, carrier);
      const recovered = await lost(stage, await stage.appSession(4), carrier, check);
      await stillAnswered(stage, c.page, answered);
      await wake(stage, await stage.appSession(5), 'stop');
      await wake(stage, await stage.appSession(6), 'idle');
      await checkC(true);
      const unchanged = await compete(stage, ground, recovered.again);
      expect(await stage.running(stream)).toBe(true);
      await localExchange(stage, async () => {
        const signOut = performance.now();
        await invoke(stage.page, 'org.signOut', undefined);
        mark('sign out', signOut);
      });
      expect(await stage.running(stream)).toBe(true);
      expect(stage.reached(stream, 'launch')).toBe(1);
      unchanged();
      recovered.audit();
      await stage.a.app.evaluate(() => void (process.env.MAWS_E2E_QUIT_ANSWER = 'quit'));
    } catch (error) {
      console.warn('RW_BUSY stopped', JSON.stringify(display.snapshot()));
      await keepBusyFailure(stage, ground, display.history).catch(error => console.warn('RW_BUSY evidence', String(error)));
      if (stage.a && !stage.page.isClosed()) {
        await stage.a.app.evaluate(() => void (process.env.MAWS_E2E_QUIT_ANSWER = 'quit')).catch(() => {});
        console.log('RW_BUSY stopped with A traffic', stage.route.traffic, 'other', other.traffic);
      }
      throw error;
    }
  }));
});
