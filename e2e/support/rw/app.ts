import { setTimeout as wait } from 'node:timers/promises';
import type { Page } from '@playwright/test';
import type { QueueState } from '../../../src/shared/engine/session-state-store';
import type { Draft } from '../../../src/shared/ipc/schema/session';
import { diagnoseStale, heldEntry, observeResolution, record, recovery, resumedLaunch, viewProof, type HostMarks } from '../../../test/support/rw/app';
import { approve, arm, card, commandGate, create, delivered, executor, hostOf, issue, main, message, notices, primary, row, state, synchronized, tape, until, type Subject } from './app-session';
import { expireQueue } from '../../../test/support/rw/app-host';
import { armWake, select, stream, viewIndex, views, wakeCoverage } from './app-view';
import { CapabilityMissing, painted, type Native } from './native';
import { showView } from '../sidebar';

export { prepareApp } from './app-host';
export { openApp } from './app-view';

const marker = (n: Native) => record(n.ordinal, 0);
const working = (page: Page) => primary(page).filter({hasText:/^Stop$/});
const visibleReply = (page: Page, text: string) => main(page).locator('.transcript-answer:visible').filter({hasText:text}).last();
const queue = (n: Native, s: Subject) => n.host.request<QueueState>('session.queue.list', { appSessionId: s.id });
const draft = (n: Native, s: Subject) => n.host.request<Draft | null>('session.drafts.get', { appSessionId: s.id });
const request = (n: Native, s: Subject) => issue(n, s, 'rw ask ' + n.ordinal);

async function type(page: Page, text: string) {
  const box = message(page);
  await box.click();
  await page.keyboard.insertText(text.trimEnd());
  if (text.endsWith('\n')) await page.keyboard.press('Shift+Enter');
  if (!(await box.textContent())?.includes(text.trimEnd())) throw new Error('composer did not take fixture input');
}

async function running(n: Native, s: Subject, action: string) {
  const page = n.app.page;
  if (action === 'answer') {
    await request(n, s);
    await painted(card(page).filter({hasText:marker(n).trim()}));
    await painted(approve(page));
  } else if (['stop', 'steer', 'old-peer'].includes(action)) {
    const turn = await turnShown(page, s);
    await issue(n, s, 'rw work');
    await painted(working(page));
    // The button reads Stop from the message's write on; a Stop before its turn began is refused on another machine
    // ('no-turn'), and is another act than stopping work.
    await until(turn);
  }
}

/** Whether the window has heard, from now on, of an open turn of this session. */
async function turnShown(page: Page, s: Subject): Promise<() => Promise<boolean>> {
  await page.evaluate(({ id, address }) => {
    const seen = window as unknown as { __rwTurn?: boolean };
    seen.__rwTurn = false;
    window.maws.on('session.status', ({ appSessionId, status }) => {
      if (appSessionId === id || appSessionId === address) seen.__rwTurn = !!status.turn;
    });
  }, { id: s.id, address: s.address });
  return () => page.evaluate(() => (window as unknown as { __rwTurn?: boolean }).__rwTurn === true);
}

async function press(page: Page, action: string) {
  if (action === 'stop') await working(page).click();
  else if (action === 'answer') await approve(page).click();
  else await page.keyboard.press('Enter');
}

// Button changes and the composer clearing are feedback only. A response
// marks a callback, not a receipt. The page also has to display admission.
async function feedback(page: Page, action: string) {
  if (action === 'stop') {
    await painted(primary(page).filter({hasNotText:/^Stop$/}));
  } else if (action === 'answer') {
    await until(async () => !(await approve(page).isVisible()) || await approve(page).isDisabled());
    await painted(main(page));
  } else {
    await until(async () => (await message(page).textContent()) === '');
    await painted(message(page));
  }
}

async function display(n: Native, action: string) {
  const page = n.app.page;
  if (action === 'steer') {
    await painted(main(page).locator('li[data-queue-state="next"]').filter({hasText:marker(n).trim()}).locator('[data-mark]'));
  } else if (action === 'stop') {
    await painted(main(page).locator('[data-submit-state="send"]:visible'));
  } else {
    await painted(visibleReply(page, action === 'answer' ? 'RW settled' : 'RW entered'));
  }
}

function complete(n: Native, mark: string) {
  n.observe.mark(mark);
  n.observe.effect(n.cell.scene.effect, n.cell.scene.bytes);
}

async function stopped(n:Native,s:Subject,reason:'idle'|'stop') {
  const status = await state(n,s);
  const before = await tape(n,s);
  const valid = status.process==='exited' && status.exit?.reason===reason &&
    status.engineSessionId===s.engine && before.filter(e=>e.kind==='launch').length===1 &&
    before.find(e=>e.kind==='launch')?.launch===s.launch;
  return {
    valid,
    async prove() {
      if (!valid) n.observe.fail();
      const after = await tape(n,s);
      const launch = resumedLaunch(reason,status,before,after);
      if (!valid || !launch) {
        n.observe.violate(valid ? 'duplicate':'stale-action');
        n.observe.fail();
        return executor(n,[],'unknown');
      }
      return delivered(n,s,launch);
    },
  };
}

async function send(n: Native, s: Subject, action: string) {
  const page = n.app.page;
  const o = n.observe;
  await running(n, s, action);
  if (action !== 'answer' && action !== 'stop') await type(page, marker(n));
  const command = action === 'stop' ? 'interrupt' : action === 'first-wake' ? 'send' : action;
  const gate = await commandGate(n, s, command, 'observe');
  await arm(n, s);
  if (n.cell.scene.quiet) await n.pressure();
  const wake = action==='first-wake' ? await stopped(n,s,'idle') : null;
  o.start();
  if (wake && !wake.valid) return wake.prove();
  await press(page, action);
  const fed = feedback(page, action).then(() => o.mark('feedback'));
  fed.catch(() => undefined); // of an act that was refused, whose control may never change
  await until(async () => (await gate.read()).returned);
  o.mark('callback');
  const { admitted, refused } = await gate.read();
  if (!admitted) {
    n.diagnostics?.({ refused: refused ?? 'no reason given' });
    o.fail();
    return wake ? wake.prove() : delivered(n,s);
  }
  await fed;
  if (action === 'send') {
    await painted(main(page).locator('[data-kind="user"]:visible').filter({ hasText:marker(n).trim() }).last());
    o.mark('receipt');
  }
  await display(n, action);
  if (action !== 'send' && action !== 'first-wake') o.mark('receipt');
  complete(n, 'displayed');
  return wake ? wake.prove() : delivered(n,s);
}

// The interrupted-operation matrix is intentionally separate from ordinary
// Stop/answer latency. Trigger a real control from the old visible generation,
// then replace it while main is holding that single invocation.
export async function runStaleApp(n: Native, action: 'stop' | 'answer', successor: boolean) {
  const s = await create(n);
  await select(n, s);
  await running(n, s, action);
  await arm(n, s);
  // Do not race the stale invocation against the renderer learning the
  // process exited: wait for that update over the normal full subscription.
  type Seen = { __rwStatus?: { exited:boolean; running:boolean; pending:boolean } };
  await n.app.page.evaluate(({id,address}) => {
    const seen = { exited:false, running:false, pending:false };
    (window as unknown as Seen).__rwStatus = seen;
    window.maws.on('session.status', ({appSessionId, status}) => {
      if (appSessionId !== id && appSessionId !== address) return;
      if (status.process === 'exited') seen.exited = true;
      seen.running = !!status.turn;
      seen.pending = status.pendingRequests > 0;
    });
  }, {id:s.id,address:s.address});
  const visibleStatus = () => n.app.page.evaluate(() => (window as unknown as Seen).__rwStatus!);
  const gate = await commandGate(n, s, action === 'stop' ? 'interrupt' : 'answer', 'hold');
  try {
    await press(n.app.page, action);
    await until(async () => (await gate.read()).seen);
    await n.host.request('session.stop', { appSessionId:s.id, reason:'stop' });
    await until(async () => (await state(n, s)).process === 'exited');
    await until(async () => (await visibleStatus()).exited);
    if (successor) {
      await n.host.request('session.acquire', {appSessionId:s.id, reason:'send'});
      await until(async () => (await state(n, s)).process === 'ready');
      if (action === 'stop') await issue(n, s, 'rw work');
      else await request(n, s);
      await until(async () => {
        const status = await state(n, s);
        const screen = await visibleStatus();
        return action === 'stop' ? !!status.turn && screen.running : status.pendingRequests === 1 && screen.pending;
      });
    }
    const baseline = await tape(n, s);
    if (baseline.filter(t => t.kind === 'launch').length !== (successor ? 2 : 1)) throw new Error('invalid pre-dispatch launch count');
    await gate.release();
    await until(async () => (await gate.read()).returned);
    await painted(main(n.app.page));
    const final = await state(n, s);
    const evidence = diagnoseStale(baseline, await tape(n, s));
    return {
      action, successor, ...evidence, callbackAccepted:(await gate.read()).admitted,
      hostRunning:!!final.turn, hostPending:final.pendingRequests,
      screenRunning:await working(n.app.page).isVisible(), screenPending:await approve(n.app.page).isVisible(),
    };
  } finally { await gate.release(); }
}

async function supervise(n: Native, s: Subject, kind: string) {
  const { observe:o, app:{ page } } = n;
  await showView(page, 'Attention');
  const notice = notices(page, s);
  if (await notice.count()) throw new Error('pre-existing attention');
  const second = kind === 'settle' && n.scene ? await n.second() : null;
  await arm(n, s);
  if (kind === 'notice') o.start();
  if (kind === 'wake-attention' && n.scene) n.cut();
  await request(n, s);
  if (kind === 'wake-attention') {
    await armWake(n);
    await n.app.app.evaluate(() => {
      const seam = (globalThis as { __maws_wake?: { inject(ms: number): void } }).__maws_wake;
      if (!seam) throw new Error('missing wake seam');
      seam.inject(3_600_000);
    });
    o.start();
    if (n.scene) n.restore();
  }
  await painted(notice);
  if (kind === 'settle') {
    if (second) {
      await (await row(n, s, second.page)).click();
      await painted(card(second.page).filter({hasText:marker(n).trim()}));
      o.start();
      await approve(second.page).click();
    } else {
      o.start();
      await n.host.request('session.answer', { appSessionId:s.id, requestId:'rw-permission-' + n.ordinal, answer:{kind:'permission', decision:'allow', scope:'once'} });
    }
    await notice.waitFor({state:'hidden'});
    await painted(page.locator('[data-region="sidebar"]'));
    if (await notice.count() || await approve(page).isVisible()) o.violate('prompt');
    complete(n, 'removed');
    return delivered(n, s);
  }
  await notice.hover();
  await painted(page.getByTestId('request-input').filter({hasText:marker(n).trim()}));
  await painted(page.getByRole('button', {name:'Open session', exact:true}).first());
  if (await notice.count() !== 1) o.violate('duplicate');
  if (kind==='wake-attention' && !await wakeCoverage(n)) {
    o.mark('partial');
    o.fail();
  } else complete(n,kind==='notice' ? 'attention' : 'coverage');
  return synchronized(n,s,'pending');
}

async function release(n: Native, s: Subject, wake: boolean) {
  const target = await row(n, s);
  if ((await state(n, s)).process !== 'ready') throw new Error('premature release');
  await arm(n, s);
  if (!wake) n.observe.start();
  const start = await hostOf(n).stamp();
  await n.host.request('host.configure', {idleExitMs:1});
  const marks: HostMarks = [['receive',0],['admit',Math.ceil(await hostOf(n).stamp()-start)]];
  await until(async () => (await state(n, s)).exit?.reason === 'idle');
  marks.push(['effect',Math.ceil(await hostOf(n).stamp()-start)]);
  if (!wake) {
    // A real idle release can still be absent from the sidebar on an old build.
    const shown = await painted(target.getByText('released',{exact:true})).then(() => true, () => false);
    if (shown) complete(n,'displayed');
    return executor(n, marks, 'released');
  }
  await n.host.request('host.configure',{idleExitMs:600_000});
  await target.click();
  await painted(message(n.app.page));
  return send(n,s,'first-wake');
}

async function resume(n: Native, s: Subject) {
  const page = n.app.page;
  await n.host.request('session.stop', {appSessionId:s.id, reason:'stop'});
  await until(async () => (await state(n, s)).exit?.reason === 'stop');
  await arm(n, s);
  await type(page, marker(n));
  const resume = main(page).getByRole('button',{name:/^Resume (?:&|and) send$/i});
  if (!await resume.count()) {
    // An ordinary Send may reveal a confirmation, but may not wake by itself.
    const enabled = await primary(page).isEnabled();
    const before = await stopped(n,s,'stop');
    if (!before.valid) { n.observe.start(); return before.prove(); }
    if (!enabled) throw new CapabilityMissing();
    const pressed = performance.now();
    await page.keyboard.press('Enter');
    const shown = await until(async()=>await resume.isVisible() || (await tape(n,s)).filter(t=>t.kind==='launch').length>1)
      .then(()=>true,()=>false);
    if (!shown || !await resume.isVisible()) {
      n.observe.startAt(pressed);
      n.observe.violate('stale-action');
      n.observe.fail();
      return before.prove();
    }
  }
  await painted(resume);
  const before = await stopped(n,s,'stop');
  n.observe.start();
  if (!before.valid) return before.prove();
  await resume.click();
  await feedback(page,'send');
  n.observe.mark('feedback');
  await display(n,'send');
  complete(n,'displayed');
  return before.prove();
}

// A refusal is checked against both the durable host queue and the engine
// witness. A missing renderer callback alone proves neither.
async function audit(n: Native, s: Subject, safe: boolean, held?:QueueState['entries'][number]) {
  const start = await hostOf(n).stamp();
  const before = await tape(n,s);
  const [pending,status] = await Promise.all([queue(n,s),state(n,s)]);
  const events = (await tape(n,s)).filter(t=>t.barrier===n.barrier);
  const quiet = before.length === (await tape(n,s)).length && !events.some(t=>['receive','admit','entered','unexpected','stop','answer'].includes(t.kind)) &&
    (held ? heldEntry(pending,held) : pending.entries.every(e=>e.state==='released')) && !pending.steers?.length && !status.turn && status.engineSessionId === s.engine;
  const marks: HostMarks = [['audit',0]];
  if (!quiet) n.observe.violate('stale-action');
  if (safe && quiet) marks.push(['verified',Math.ceil(await hostOf(n).stamp()-start)]);
  return executor(n,marks,safe && quiet ? n.cell.scene.effect : 'unknown');
}

async function oldPeer(n: Native, s: Subject) {
  if (!n.scene) await n.transition();
  const page = n.app.page;
  await running(n,s,'old-peer');
  await type(page,marker(n));
  await page.keyboard.press('Enter');
  const waiting = main(page).locator('li[data-queue-state="next"]').filter({hasText:marker(n).trim()});
  await painted(waiting.locator('[data-mark]'));
  const pending = await queue(n,s);
  if (pending.steers?.length !== 1) throw new Error('no pending steering operation');
  await arm(n,s);
  await message(page).click();
  n.observe.start();
  await page.keyboard.press('Escape');
  const notice = main(page).getByRole('status',{name:'Stack notice'}).filter({hasText:/update MAWS/i});
  await painted(notice);
  n.observe.mark('feedback');
  const start = await hostOf(n).stamp();
  const after = await queue(n,s);
  const safe = after.steers?.[0]?.messageUuid === pending.steers[0]!.messageUuid &&
    !!(await state(n,s)).turn && !(await tape(n,s)).some(t=>t.barrier===n.barrier && t.kind==='stop');
  if (!safe) n.observe.violate('stale-action');
  await painted(waiting.locator('[data-mark]'));
  complete(n,'unavailable');
  return executor(n,safe ? [['audit',0],['verified',Math.ceil(await hostOf(n).stamp()-start)]] : [['audit',0]],safe?'refused':'unknown');
}

async function withheld(n:Native,s:Subject,lost:boolean) {
  const {app:{page},observe:o} = n;
  await type(page,marker(n));
  await arm(n,s);
  const gate = await commandGate(n,s,'send',lost ? (n.scene ? 'observe' : 'lose') : 'hold');
  const old = n.app.app.process();
  const dropped = n.route?.droppedBytes;
  let restore:Promise<void>|undefined;
  let exited = false;
  const down = () => {
    n.cut();
    restore = wait(2000).then(()=>{
      exited = old.exitCode!==null || old.signalCode!==null;
      n.restore();
    });
  };
  if (lost && n.scene) n.dropReplies();
  o.start();
  try {
    await press(page,'send');
    await until(async()=>(await gate.read()).seen);
    const progress = main(page).locator('[data-intent]:visible').first();
    // Observe the old generation concurrently: never spend the outage
    // polling the old UI while a timer is about to restore its connection.
    const feedbackSeen = (async()=>{
      await until(async()=>await progress.isVisible() || await message(page).textContent()==='',1400);
      await painted(await progress.isVisible() ? progress : message(page));
      o.mark('feedback');
      return true;
    })().catch(()=>false);
    if (lost) {
      let before:Awaited<ReturnType<typeof tape>> = [];
      await until(async()=>{
        before = await tape(n,s);
        return before.some(t=>t.barrier===n.barrier && t.kind==='entered');
      });
      if (n.route && dropped!==undefined) await until(()=>n.route!.droppedBytes>dropped);
      const lostReply = !(await gate.read()).returned;
      const claim = before.find(t=>t.kind==='claim' && t.barrier===n.barrier)?.key;
      if (n.scene) down();
      const next = await n.restart();
      if (claim) await next.app.evaluate(observeResolution,claim);
      if (!n.scene) exited = old.exitCode!==null || old.signalCode!==null;
      const response = main(next.page).getByText(/checking whether|can’t say whether/i).first();
      if (await feedbackSeen) await until(async()=>await response.isVisible() || await visibleReply(next.page,'RW entered').isVisible());
      if (o.nextMark==='recovering' && await response.isVisible()) {
        await painted(response);
        o.mark('recovering');
      }
      await restore;
      // The displayed transcript is necessary but insufficient. In
      // particular local unclaimed Sends cannot pass by reloading history.
      let key:string|null = null;
      try {
        await display(n,'send');
        await response.waitFor({state:'hidden'});
      } finally {
        if (claim && await next.app.evaluate(()=>(globalThis as unknown as {__rwResolution:()=>boolean}).__rwResolution())) key = claim;
      }
      if (lostReply && key && o.nextMark==='displayed') complete(n,'displayed');
      else { o.violate('ambiguous'); o.fail(); }
      if (!recovery(before,await tape(n,s),n.barrier,key,exited && next.app.process()!==old)) {
        o.violate('replay');
        o.fail();
      }
      return delivered(n,s);
    }
    if (n.scene) {
      down();
      await gate.release();
      await restore;
      await until(async()=>(await gate.read()).returned);
    } else await n.restart();
    const restored = message(n.app.page);
    await painted(restored);
    // the words are the box's or their line's, never nowhere
    const line = main(n.app.page).locator('[data-intent]').filter({hasText:marker(n).trim()});
    const kept = (await restored.textContent())?.includes(marker(n).trim())===true || await line.count()===1;
    if (!kept) o.violate('lost-draft');
    if (!await feedbackSeen && !n.scene && kept) o.mark('feedback');
    if (kept && o.nextMark==='draft') complete(n,'draft');
    else o.fail();
    return audit(n,s,kept && (!n.scene || !(await gate.read()).admitted));
  } finally {
    if (lost && n.scene && !restore) down();
    await restore;
    if (!lost && n.scene) await gate.release().catch(()=>{});
  }
}

async function queued(n: Native, s: Subject, race: boolean) {
  const {app:{page},observe:o} = n;
  await type(page,marker(n));
  await arm(n,s);
  let restored = false;
  let reconnect:Promise<void>|undefined;
  if (n.scene) {
    n.cut();
    // Reconnect exactly once, even if the offline button or its feedback
    // never appears. None of the observer's reads can extend the loss.
    reconnect = wait(2000).then(()=>{ restored=true; n.restore(); });
  } else await n.host.request('session.queue.setPaused',{appSessionId:s.id,paused:true});
  try {
    if (n.scene) await painted(main(page).locator('[data-link-phase]:visible'));
    const button = main(page).getByRole('button',{name:/^Queue on this Mac$/i});
    if (n.scene && !restored && !await button.count() && await primary(page).isVisible() && await message(page).isEditable()) throw new CapabilityMissing();
    o.start();
    if (restored) throw new Error('offline action missed the loss');
    if (n.scene) await button.click();
    else await page.keyboard.press('Enter');
    await feedback(page,'send');
    o.mark('feedback');
    const queued = n.scene ? main(page).getByText(/queued on this Mac/i).first()
      : main(page).locator('li[data-queue-state="held"]').filter({hasText:marker(n).trim()});
    await painted(queued);
    o.mark('queued');
    const offline = performance.now();
    if (restored) throw new Error('queue acknowledgement after reconnect');
    let original:QueueState['entries'][number]|undefined;
    let expired:(()=>boolean)|undefined;
    let clientId:string|null = null;
    if (race) {
      if (!n.scene) {
        const owner = await queue(n,s);
        original = owner.entries.find(e=>e.state==='queued' && e.content===marker(n));
        if (!original || !heldEntry(owner,original)) throw new Error('not the paused item');
        if (n.ordinal===1) expired = expireQueue(n.scratch,original);
        else {
          await n.host.request('session.stop',{appSessionId:s.id,reason:'stop'});
          await n.host.request('session.acquire',{appSessionId:s.id,reason:'send'});
        }
      } else {
        clientId = await queued.evaluate(el=>el.closest('[data-queue-id]')?.getAttribute('data-queue-id')??null);
        if (n.ordinal===1) {
          await page.clock.install();
          await page.clock.fastForward(86_400_000);
        } else await issue(n,s,'rw advance');
        if (restored) throw new Error('race did not finish while blocked');
      }
    }
    if (reconnect) await reconnect;
    else {
      await wait(Math.max(0,2000-(performance.now()-offline)));
      await n.host.request('session.queue.setPaused',{appSessionId:s.id,paused:false});
    }
    if (!race) {
      await display(n,'send');
      complete(n,'displayed');
      return delivered(n,s);
    }
    const review = main(page).locator(n.scene ? '[data-queue-id]' : 'li[data-queue-state="held"]')
      .filter({hasText:marker(n).trim()}).filter({hasText:/review|expired/i});
    await until(async()=>await review.isVisible() || await visibleReply(page,'RW entered').isVisible());
    if (await review.isVisible()) {
      await painted(review);
      if ((!n.scene || (clientId && clientId===await review.getAttribute('data-queue-id'))) && (!expired || expired())) {
        complete(n,'review');
        return audit(n,s,true,original);
      }
    }
    o.fail();
    o.violate('stale-action');
    return audit(n,s,false,original);
  } finally { await reconnect; }
}

async function draftRace(n: Native, s: Subject) {
  const page = n.app.page;
  const base = 'RW original';
  await type(page,base);
  await until(async () => JSON.stringify((await draft(n,s))?.doc ?? null).includes(base));
  const original = await draft(n,s);
  if (!original) throw new Error('missing saved base');
  // Local analogue: block the original save at main, race a separate client
  // writing to the same local daemon, then release that exact save.
  const gate = !n.scene ? await commandGate(n,s,'drafts.set','hold') : null;
  if (n.scene) n.cut();
  await page.keyboard.insertText(' local changes');
  if (gate) await until(async () => (await gate.read()).seen);
  const rival = n.ordinal === 0 ? { ...original, updatedAt:new Date(Date.now()+1).toISOString(),
    doc:{type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'RW competing edit'}]}]} } : null;
  await n.host.request('session.drafts.set',{appSessionId:s.id, draft:rival, replaces:original.updatedAt});
  await arm(n,s);
  n.observe.start();
  if (gate) await gate.release();
  else n.restore();
  await painted(main(page).getByText(/draft.*(changed|conflict)|review.*draft/i).first());
  complete(n,'conflict');
  const kept = JSON.stringify(await draft(n,s)) === JSON.stringify(rival) && (await message(page).textContent())?.includes('local changes') === true;
  if (!kept) n.observe.violate('lost-draft');
  return audit(n,s,kept);
}

async function revoked(n: Native, s: Subject) {
  if (!n.scene) throw new Error('local account revocation fixture required');
  n.cut();
  await n.scene.org.revokeClient();
  await arm(n,s);
  n.observe.start();
  n.restore();
  await painted(n.app.page.getByText(/revoked|access removed|no longer authorized|sign in again/i).first());
  const protectedView = main(n.app.page).locator('[data-composer="'+s.address+'"]:visible');
  const denied = !(await protectedView.count()) && !(await main(n.app.page).getByText(marker(n).trim(),{exact:false}).isVisible());
  if (!denied) n.observe.violate('access');
  else complete(n,'denied');
  return audit(n,s,denied);
}

const isView = (kind:string) => ['launch','reopen','switch','reattach','cold-small','cold-long','older','search','child','short-drop','long-drop','upgrade','rollback'].includes(kind);

export async function runApp(n: Native) {
  if (n.cell.protocol !== 'app-session') throw new Error('expected an app session');
  const kind = n.cell.scene.id.slice(2).replace(/-bulk$/, '');
  const attention = ['notice','settle','wake-attention'].includes(kind);
  if (attention) await select(n,await create(n,32,n.ordinal+100));
  const long = ['cold-long','older','search','long-drop','switch','reopen','reattach','launch'].includes(kind);
  const s = await create(n,long ? 32768 : 32);
  try {
    return await journey(n, s, kind, attention);
  } catch (error) {
    // A missing or thrown setup isn't an observation. Once input was sent,
    // keep the failed suffix and any host effect instead of dropping the row.
    if (error instanceof CapabilityMissing || kind === 'stream') throw error;
    if (!n.observe.started) throw error;
    n.observe.fail();
    if (['send','stop','steer','answer','lost-reply','queued','settle'].includes(kind)) return delivered(n,s);
    const marks = isView(kind) ? viewProof(await tape(n,s),n.barrier,s.launch,viewIndex(kind,s)) : [];
    return executor(n, marks, 'unknown');
  }
}

async function journey(n: Native, s: Subject, kind: string, attention: boolean) {
  if (attention) return supervise(n,s,kind);
  if (kind === 'stream') return stream(n,s);
  if (isView(kind)) return views(n,kind,s);
  if (kind === 'release' || kind === 'first-wake') return release(n,s,kind==='first-wake');
  await select(n,s);
  if (['send','steer','stop','answer'].includes(kind)) return send(n,s,kind);
  if (kind === 'resume-send') return resume(n,s);
  if (kind === 'cut-before' || kind === 'lost-reply') return withheld(n,s,kind==='lost-reply');
  if (kind === 'queued' || kind === 'queue-race') return queued(n,s,kind==='queue-race');
  if (kind === 'draft-race') return draftRace(n,s);
  if (kind === 'revoked') return revoked(n,s);
  if (kind === 'old-peer') return oldPeer(n,s);
  throw new Error('unrecognized app-session scene');
}
