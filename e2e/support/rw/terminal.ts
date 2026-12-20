import { expect, type Page } from '@playwright/test';
import { setTimeout as wait } from 'node:timers/promises';
import { addressOf } from '../../../src/shared/machine/address';
import { newEntry, record, windowRows } from '../../../test/support/rw/observation';
import { cutAfterEntry, waitForSnapshot, type Terminal } from '../../../test/support/rw/x2';
import { addressed } from '../address';
import { activeMainTab } from '../shell';
import { sidebarOf, sidebarRow, showProjectList } from '../sidebar';
import { painted, type Native } from './native';

type Target = Terminal & { id:string; address:string; size:number };
const main = (p:Page) => p.locator('[data-region="main"]');
const composer = (p:Page) => main(p).getByRole('textbox',{name:'Message',exact:true});
const scroller = (p:Page) => main(p).locator('[data-transcript-scroller]:visible').first();
const text = (o:number,i:number) => record(o,i).slice(0,-1);
const within = {timeout:60_000,intervals:[10,20,50]};

async function target(n:Native, session:Terminal, size:number):Promise<Target> {
  const {scene,app:{page}} = n;
  if (scene) {
    const address = addressOf(scene.b.ref,session.engine);
    await page.waitForFunction(async ({ref,member,id}) => {
      const r = await window.maws.invoke('org.rows',undefined);
      return r.ok && r.value.rows.some(row => row.lane === 'A' && row.machine === ref &&
        row.session === id && row.owners.includes(member));
    },{ref:scene.b.ref,member:scene.member,id:session.engine});
    return {...session,id:session.engine,address,size};
  }
  const found = await page.waitForFunction(async engine => {
    const result = await window.maws.invoke('session.list',{});
    return result.ok && result.value.sessions.find(r => r.engineSessionId === engine)?.appId;
  },session.engine);
  const id = await found.jsonValue();
  if (!id) throw new Error('terminal has no local record');
  return {...session,id,address:await addressed(page,id),size};
}

async function row(n:Native,s:Target,p=n.app.page) {
  if (!n.scene) return sidebarRow(p,{appSessionId:s.id});
  await showProjectList(p);
  const tree = sidebarOf(p);
  const candidate = tree.locator(`[data-tree-id="s:${s.address}"]`);
  await expect(async () => {
    if (await candidate.isVisible()) return;
    const project = await p.evaluate(async key => {
      const result = await window.maws.invoke('org.projects',undefined);
      return result.ok && result.value.keys[key];
    },s.project);
    const locations = [...(project ? [project] : []),'machine:'+n.scene!.b.ref];
    for (const key of locations) {
      const group = tree.locator(`[data-tree-id="p:${key}"]`);
      if (!await group.isVisible()) continue;
      if (await group.getAttribute('aria-expanded') !== 'true') await group.locator('[data-project-line]').click();
      const more = group.getByText('Show more',{exact:false}).first();
      if (await more.isVisible()) await more.click();
      if (await candidate.isVisible()) return;
    }
    throw new Error('missing terminal row');
  }).toPass(within);
  return candidate;
}

async function selected(page:Page,s:Target) {
  await expect(activeMainTab(page)).toHaveAttribute('data-tab-id','session:'+s.address,within);
}

async function interactive(p:Page,s:Target) {
  await selected(p,s);
  await painted(composer(p));
  await expect(composer(p)).toBeEditable();
  await expect(main(p).locator('[data-link-phase]:visible')).toHaveCount(0);
}

async function tail(p:Page, marker:string) {
  const last = scroller(p).locator('[data-row-id]').filter({hasText:marker}).last();
  await painted(last);
}

async function mounted(page:Page) {
  return scroller(page).locator('[data-row-id]').evaluateAll(rows => rows.flatMap(row => {
    const text = row.textContent?.match(/\d{16}[A-Z]{239}/)?.[0];
    return text ? [{text,id:row.getAttribute('data-row-id')!,index:Number(row.getAttribute('data-index'))}] : [];
  }));
}

// The list virtualizes. Audit the entire window after stamping its visible end.
export async function auditWindow(page:Page, ordinal:number, last:number) {
  const list = scroller(page);
  const entries = new Map<number,{id:string;text:string}>();
  for (let step=0;step<48;step++) {
    for (const row of await mounted(page)) entries.set(row.index,row);
    const rows = [...entries].sort(([a],[b])=>a-b).map(([,row])=>row);
    const end = rows.findIndex(r=>r.text === text(ordinal,last));
    if (end >= 31 && windowRows(rows.slice(end-31,end+1),ordinal,last)) return true;
    const moved = await list.evaluate(async el => {
      if (el.scrollTop <= 0) return false;
      el.scrollTop -= Math.max(1,el.clientHeight*0.6);
      await new Promise<void>(r => requestAnimationFrame(()=>requestAnimationFrame(()=>r())));
      return true;
    });
    if (!moved) break;
  }
  return false;
}

export async function openTerminal(n:Native, background?:number) {
  const session = await n.producer.terminal(background ?? n.ordinal,'small');
  const s = await target(n,session,32);
  await (await row(n,s)).click(background === undefined ? {} : {modifiers:['Meta']});
  await interactive(n.app.page,s);
  await tail(n.app.page,text(background ?? n.ordinal,31));
  return s.id;
}

async function cold(n:Native,s:Target,withhold:boolean) {
  const {observe:o,app:{page}} = n;
  const listing = await row(n,s);
  const marker = text(n.ordinal,s.size-1);
  const host = await n.producer.arm(n.barrier,s.engine,withhold?'snapshot':null);
  o.start();
  await listing.click();
  o.mark('callback');
  if (withhold) await waitForSnapshot(host,async () => {
    await selected(page,s);
    await painted(activeMainTab(page));
    if (await main(page).getByText(marker,{exact:false}).count()) throw new Error('cold content bypassed hold');
  });
  await tail(page,marker);
  await interactive(page,s);
  o.mark('cold');
  const witness = await host.status();
  if (!witness.snapshots) throw new Error('unconfirmed snapshot');
  const report = await host.finish();
  if (!await auditWindow(page,n.ordinal,s.size-1)) throw new Error('incomplete terminal page');
  o.effect('observed',8192);
  return report;
}

async function type(page:Page,ordinal:number) {
  const box = composer(page);
  await box.click();
  await page.keyboard.insertText(text(ordinal,0));
  await page.keyboard.press('Shift+Enter');
  if (!(await box.textContent())?.includes(text(ordinal,0))) throw new Error('composer mismatch');
}

async function enter(n:Native,s:Target,lose:boolean) {
  let {page} = n.app;
  const {observe:o} = n;
  const before = (await mounted(page)).map(r=>r.id);
  await type(page,n.ordinal);
  const host = await n.producer.arm(n.barrier,s.engine,lose?'reply':null);
  await n.pressure();
  if (lose && n.route) n.dropReplies();
  if (lose && !n.route) await intercept(n,s,'reply');
  o.start();
  await page.keyboard.press('Enter');
  o.mark('callback');
  const feedback = async () => {
    const response = main(page).locator('[aria-label="Sending"],[data-pending-send]').first();
    await expect.poll(async () => (await response.isVisible()) || (await composer(page).textContent()) === '',
      {timeout:lose ? 1400 : 60_000,intervals:[5,10,20]}).toBe(true);
    await painted(await response.isVisible() ? response : composer(page));
    o.mark('feedback');
  };
  if (lose) {
    // Missing feedback must survive the restart even when the transcript recovers.
    const seen = feedback().then(()=>true,()=>false);
    let restore: Promise<void>|undefined;
    await cutAfterEntry(host,() => {
      if (n.route) {
        n.cut();
        restore = wait(2000).then(()=>n.restore());
      }
    });
    if (await seen) {
      const recovery = main(page).locator('[data-link-phase]:visible,[data-pending-send]:visible').first();
      if (await recovery.isVisible()) {
        await painted(recovery);
        o.mark('recovering');
      }
    }
    page = (await n.restart()).page;
    await restore;
    await interactive(page,s);
  } else await feedback();

  await expect.poll(async () => newEntry(await mounted(page),n.ordinal,before),within).toBe(true);
  await tail(page,text(n.ordinal,0));
  const status = await host.status();
  if (status.entered > 1) o.violate('duplicate');
  n.diagnostics?.({normalized:status.normalized});
  if (status.normalized) o.violate('text-loss');
  if (status.entered === 1) {
    if (!lose) o.mark('receipt');
    if (o.nextMark === 'displayed') o.mark('displayed');
    o.effect('entered',0);
  }
  return host.finish();
}

export async function runTerminal(n:Native, hold=false) {
  const kind = n.cell.scene.id.split('/')[1].replace(/-bulk$/,'');
  const large = ['cold-long','long-drop','older','search'].includes(kind);
  const ordinal = kind==='stream' ? n.ordinal/streamMarkers.length : n.ordinal;
  const session = kind === 'open' || kind === 'resume-send' ? await n.producer.peer(n.ordinal) :
    await n.producer.terminal(ordinal,large?'long':'small');
  const s = await target(n,session,large?32768:32);
  if (kind==='first-wake' || kind==='release') {
    if (!await n.producer.releaseProbe(s.engine)) throw new CapabilityMissing();
    throw new Error('new terminal idle policy needs a timed expiry trigger');
  }
  if (['notice','wake-attention','settle'].includes(kind)) return supervise(n,s,kind);
  if (kind.startsWith('cold-') || kind === 'open') return cold(n,s,hold);
  const agent = ['child','old-peer'].includes(kind) ? await n.producer.child(s.engine) : undefined;
  await (await row(n,s)).click();
  await interactive(n.app.page,s);
  await tail(n.app.page,text(ordinal,s.size-1));
  if (kind==='stream') return train(n,s);
  if (['stop','steer','answer'].includes(kind)) return command(n,s,kind);
  if (['launch','reopen','switch','reattach','short-drop','long-drop','rollback','upgrade'].includes(kind)) return view(n,s,kind);
  if (['older','search','child','old-peer'].includes(kind)) return history(n,s,kind,agent);
  if (kind==='cut-before' || kind==='revoked') return safety(n,s,kind);
  if (kind==='send' || kind==='lost-reply') return enter(n,s,kind==='lost-reply');
  return localPolicy(n,s,kind);
}

import { streamMarkers } from '../../../test/support/rw/scenarios';
import { CapabilityMissing } from './native';
import { findBar, findField, expectCurrentInView, pickTranscriptRow } from '../find';
import { mainTabs, mainTabById, openSurface, surface } from '../shell';

async function train(n:Native,s:Target) {
  const {page} = n.app;
  const id = n.ordinal/streamMarkers.length;
  const stream = await n.producer.armStream(s.engine,n.stream.map(o=>o.barrier));
  const expected = Array.from({length:5360},(_,i)=>String(id).padStart(8,'0')+String(i).padStart(8,'0')).join('');
  const zero = performance.now();
  await stream.emit();
  // A later full suffix cannot backfill an unseen marker. Observe the exact
  // range in the viewport, in its sampling interval, through two frames.
  await Promise.all(streamMarkers.map(async (marker,i) => {
    const scheduled = zero+marker*10;
    const o = n.stream[i];
    await wait(Math.max(0,scheduled-performance.now()));
    o.startAt(scheduled);
    const visible = await scroller(page).evaluate(async (root,{marker,expected,limit}) => {
      const end = performance.now()+limit;
      let frames = 0;
      while (performance.now() < end) {
        await new Promise<void>(done=>requestAnimationFrame(()=>done()));
        const list = root.querySelectorAll('.transcript-answer,.transcript-commentary');
        const node = list[list.length-1];
        const text = node?.textContent ?? '';
        const offset = marker*16;
        if (!text.startsWith(expected)) continue;
        const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
        let start = 0;
        let shown = false;
        for (let leaf=walker.nextNode();leaf;leaf=walker.nextNode()) {
          const next = start+(leaf.textContent?.length ?? 0);
          if (start <= offset+15 && next > offset+15) {
            const range = new Range();
            range.setStart(leaf,offset+15-start);
            range.setEnd(leaf,offset+16-start);
            const rect = range.getBoundingClientRect();
            const p = document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2);
            shown = rect.width>0 && node.contains(p);
            break;
          }
          start = next;
        }
        frames = shown ? frames+1 : 0;
        if (frames===2) return true;
      }
      return false;
    },{marker,expected:expected.slice(0,16*(marker+1)),limit:Math.max(0,scheduled+3600-performance.now())});
    if (!visible) { o.violate('gap'); return; }
    o.mark('latest');
    o.effect('observed',16);
  }));
  const host = await stream.finish();
  const final = await expect.poll(async () =>
    (await scroller(page).locator('.transcript-answer').last().textContent())===expected,
    {timeout:15_000}).toBe(true).then(()=>true,()=>false);
  if (!final || !host.verified || host.count!==5360) for (const o of n.stream) o.violate('text-loss');
  n.diagnostics?.({lagMs:host.lagMs});
  return host.executors;
}

function approval(page:Page,request:string) {
  return main(page).locator(`[data-request-card*="${request}"]`).getByRole('button',{name:'Allow once',exact:true});
}

async function supervise(n:Native,s:Target,kind:string) {
  const {observe:o,app:{page}} = n;
  const second = kind==='settle' && n.scene ? await n.second() : null;
  const notice = sidebarOf(page).locator(`button[data-needs-you="${s.address}"]`);
  if (await notice.count()) throw new Error('pre-watched request');
  const host = await n.producer.arm(n.barrier,s.engine,null);
  if (kind==='wake-attention' && n.route) n.cut();
  if (kind==='notice') o.start();
  const request = await n.producer.request(s.engine);
  if (kind==='wake-attention') {
    await n.app.app.evaluate(() => {
      const seam = (globalThis as { __maws_wake?:{inject(v:number):void} }).__maws_wake;
      if (!seam) throw new Error('no wake seam');
      seam.inject(3_600_000);
    });
    o.start();
    if (n.route) n.restore();
  }
  const reaches = await notice.waitFor({timeout:60_000}).then(()=>true,()=>false);
  if (kind==='settle') {
    if (!reaches) o.violate('gap');
    if (second) {
      await (await row(n,s,second.page)).click();
      const allow = approval(second.page,request);
      await painted(allow);
      o.start();
      await allow.click();
    } else {
      o.start();
      await n.host.request('laneA.answer',{appSessionId:s.id,request,answer:{kind:'permission',decision:'allow',scope:'once'}});
    }
    await notice.waitFor({state:'hidden'});
    await painted(sidebarOf(page));
    if (reaches && !await approval(page,request).isVisible()) {
      o.mark('removed');
      o.effect('settled',0);
    }
  } else if (reaches) {
    await painted(notice);
    await notice.hover();
    await painted(page.getByTestId('request-input').filter({hasText:text(n.ordinal,0)}).first());
    if (await notice.count()!==1) o.violate('duplicate');
    const missing = page.getByRole('status').filter({hasText:/missing|not checked|incomplete coverage/i});
    if (kind==='wake-attention' && !(await missing.isVisible())) o.mark('partial');
    else {
      if (kind==='wake-attention') await painted(missing);
      o.mark(kind==='notice'?'attention':'coverage');
      o.effect('pending',256);
    }
  } else o.violate('gap');
  return host.finish();
}

async function state(n:Native,s:Target) {
  return n.app.page.evaluate(async ({id,ref})=>{
    const r = await window.maws.invoke('laneA.state',{appSessionId:id},ref);
    if (!r.ok) throw new Error('no native terminal state');
    return r.value;
  },{id:s.id,ref:n.scene?.b.ref});
}

// Hold one real renderer invocation before dispatch (withdrawal), or withhold
// just its reply on a local client with no physical carrier to interrupt.
async function intercept(n:Native,s:Target,mode:'withdraw'|'reply') {
  return n.app.app.evaluate(({ipcMain},{id,mode})=>{
    type Handler = (ev:unknown,input:{appSessionId:string},...rest:unknown[])=>Promise<unknown>;
    const handlers = (ipcMain as unknown as {_invokeHandlers:Map<string,Handler>})._invokeHandlers;
    const channel = 'maws:cmd:laneA.send';
    const handler = handlers.get(channel);
    if (!handler) throw new Error('missing native send channel');
    const gate = {seen:false,cancel:()=>{}};
    Object.assign(globalThis,{__rwTerminalGate:gate});
    const release = new Promise<void>(resolve=>{gate.cancel=resolve;});
    handlers.set(channel,async (ev,input,...rest)=>{
      if (input.appSessionId!==id) return handler(ev,input,...rest);
      handlers.set(channel,handler);
      gate.seen=true;
      if (mode==='reply') await handler(ev,input,...rest);
      await release;
      throw new Error('client cancelled while disconnected');
    });
  },{id:s.id,mode});
}

async function command(n:Native,s:Target,kind:string) {
  const {observe:o,app:{page}}=n;
  const answer = kind==='answer' ? await n.producer.request(s.engine) : null;
  const stop = main(page).getByRole('button',{name:'Stop',exact:true});
  if (answer) await painted(approval(page,answer));
  else {
    await n.producer.stream(s.engine);
    await painted(stop);
    if (kind==='steer') await type(page,n.ordinal);
  }
  const host = await n.producer.arm(n.barrier,s.engine,null);
  await n.pressure();
  o.start();
  if (answer) await approval(page,answer).click();
  else if (kind==='stop') await stop.click();
  else await page.keyboard.press('Enter');
  o.mark('callback');
  try {
    if (answer) await approval(page,answer).waitFor({state:'hidden'});
    else if (kind==='stop') await stop.waitFor({state:'hidden'});
    else await expect(composer(page)).toHaveText('',within);
    await painted(composer(page));
    o.mark('feedback');
    await expect.poll(async ()=>{
      const current=await state(n,s);
      if (current?.engineSessionId!==s.engine) return false;
      if (answer) return !current.pending.some(r=>r.request===answer) &&
        current.settled.some(r=>r.request===answer && r.outcome==='allow');
      if (kind==='stop') return !current.turn.running && !current.turn.unknown;
      return current.turn.running;
    },within).toBe(true);
    if (kind==='steer') await tail(page,text(n.ordinal,0));
    else await interactive(page,s);
    o.mark('receipt');
    o.mark('displayed');
    o.effect(n.cell.scene.effect,0);
  } catch { o.violate('false-state'); }
  return host.finish();
}

async function older(page:Page,s:Target,n:Native) {
  const list = scroller(page);
  const marker = text(n.ordinal,s.size-33);
  await list.hover();
  const height = await list.evaluate(el=>el.clientHeight);
  for (let i=0;i<100;i++) {
    await page.mouse.wheel(0,-Math.floor(height*0.6));
    await page.evaluate(()=>new Promise<void>(r=>requestAnimationFrame(()=>r())));
    if (await list.getByText(marker,{exact:false}).count()) break;
  }
  await tail(page,marker);
}

async function view(n:Native,s:Target,kind:string) {
  const {observe:o} = n;
  let {page} = n.app;
  const tab = mainTabById(page,'session:'+s.address);
  const launch = kind==='launch' || kind==='reopen';
  const detach = kind==='reattach' || !n.scene && kind.endsWith('-drop');
  const switching = kind==='switch';
  if (launch) {
    await composer(page).click();
    await page.keyboard.insertText('Draft for return');
  } else if (switching) {
    const other = mainTabs(page).locator('[role=tab][data-tab-id^="session:"][aria-selected=false]').first();
    await other.click();
  } else if (detach) {
    await tab.click({button:'middle'});
    await tab.waitFor({state:'detached'});
  }
  const loss = kind.endsWith('-drop') || ['upgrade','rollback'].includes(kind);
  if (loss) {
    if (n.route) n.cut();
    const gap = performance.now();
    if (!kind.endsWith('-drop')) await n.transition();
    else if (kind==='long-drop') {
      await page.evaluate(({engine,ref})=>{
        const audit = { reset:false };
        Object.assign(window,{__rwCursor:audit});
        window.maws.on('laneA.plane',(ev,sender)=>{
          if (sender===ref && ev.appSessionId===engine && 'reset' in ev && ev.reset) audit.reset=true;
        });
      },{engine:s.engine,ref:n.scene?.b.ref});
      const overflow = await n.producer.overflow(s.engine);
      if (n.scene && (!overflow.success || overflow.bytes<=2*1024*1024)) throw new Error('replay window still present');
    }
    await wait(Math.max(0,(kind==='long-drop'?120000:2000)-(performance.now()-gap)));
    if (kind==='long-drop') await n.recalibrate?.();
    page = n.app.page;
  }
  const host = await n.producer.arm(n.barrier,s.engine,null);
  const next = text(n.ordinal,s.size);
  const select = detach ? await row(n,s) : switching ? tab : null;
  if (launch) {
    page = (await n.restart(()=>o.start())).page;
    await painted(main(page));
    o.mark('window');
  } else {
    o.start();
    if (loss && n.route) n.restore();
    if (select) await select.click();
  }
  const advance = n.producer.update(s.engine);
  if (['recent','warm','readable'].includes(o.nextMark)) {
    await selected(page,s);
    await tail(page,text(n.ordinal,s.size-1));
    o.mark(o.nextMark);
    o.effect('unknown',8192);
  }
  await advance;
  await tail(page,next);
  await interactive(page,s);
  if (launch && !(await composer(page).textContent())?.includes('Draft for return')) o.violate('lost-draft');
  o.mark(kind==='short-drop'?'controllable':'current');
  if (kind==='long-drop') {
    if (n.scene && !await page.evaluate(()=>(window as unknown as {__rwCursor:{reset:boolean}}).__rwCursor.reset))
      throw new Error('long gap did not miss replay');
    await older(page,s,n);
    o.mark('page');
  }
  if (!await auditWindow(page,n.ordinal,kind==='long-drop'?s.size-33:s.size)) o.violate('gap');
  else o.effect('observed',8192);
  return host.finish();
}

async function history(n:Native,s:Target,kind:string,agent?:string) {
  const {app:{page},observe:o} = n;
  if (agent) {
    await openSurface(page,'Agents');
    const panel = surface(page,'subagents');
    const child = panel.locator(`[data-agent-row="${agent}"]`);
    await child.waitFor();
    const host = await n.producer.arm(n.barrier,s.engine,null);
    o.start();
    await child.click();
    const detail = panel.locator('[data-view="agent"]');
    if (kind==='old-peer') {
      await painted(detail);
      o.mark('feedback');
      await painted(detail.getByTestId('subagent-rows-gap').filter({hasText:/update MAWS/i}));
      o.mark('unavailable');
      if (await detail.getByText(text(n.ordinal,3)).count()) o.violate('access');
      else o.effect('refused',0);
    } else {
      await painted(detail.getByText(text(n.ordinal,3),{exact:false}).first());
      o.mark('child');
      for (let i=0;i<4;i++) await expect(detail).toContainText(text(n.ordinal,i));
      o.effect('observed',1024);
    }
    return host.finish();
  }
  if (kind==='search') {
    await pickTranscriptRow(n.app.app,'transcript.find');
    const field = findField(findBar(main(page)));
    await field.focus();
    const host = await n.producer.arm(n.barrier,s.engine,null);
    const query = text(n.ordinal,7).slice(0,16);
    o.start();
    await page.keyboard.insertText(query);
    await page.keyboard.press('Enter');
    await expectCurrentInView(page,query,'earlier terminal match');
    await tail(page,text(n.ordinal,7));
    o.mark('hit');
    o.effect('observed',256);
    return host.finish();
  }
  const host = await n.producer.arm(n.barrier,s.engine,null);
  o.start();
  await older(page,s,n);
  o.mark('page');
  if (!await auditWindow(page,n.ordinal,s.size-33)) o.violate('gap');
  o.effect('observed',8192);
  return host.finish();
}

async function safety(n:Native,s:Target,kind:string) {
  const {app:{page},observe:o}=n;
  await type(page,n.ordinal);
  const revoked = kind==='revoked';
  const host = await n.producer.arm(n.barrier,s.engine,null);
  if (revoked) {
    if (!n.scene) throw new Error('local revocation uses a bound offline profile');
    n.cut();
    await n.scene.org.revokeClient();
    o.start();
    n.restore();
    await painted(page.getByText(/revoked|access removed|no longer authorized|sign in again/i).first());
    o.mark('denied');
    if (await composer(page).isVisible() || await scroller(page).getByText(text(n.ordinal,31)).count()) o.violate('access');
  } else {
    await intercept(n,s,'withdraw');
    o.start();
    await page.keyboard.press('Enter');
    await expect.poll(()=>n.app.app.evaluate(()=>
      (globalThis as unknown as {__rwTerminalGate:{seen:boolean}}).__rwTerminalGate.seen),within).toBe(true);
    if (n.route) n.cut();
    const restore = n.route ? wait(2000).then(()=>n.restore()) : null;
    await n.restart();
    await restore;
    await interactive(n.app.page,s);
    if (!(await composer(n.app.page).textContent())?.includes(text(n.ordinal,0))) o.violate('lost-draft');
    else {
      await painted(composer(n.app.page));
      o.mark('feedback');
      o.mark('draft');
    }
  }
  const pending = await state(n,s).catch(()=>undefined);
  const screen = main(n.app.page).locator('[data-pending-send]');
  if ((!revoked && !pending) || pending?.acts?.length || pending?.deliveries.length || await screen.count()) o.violate('replay');
  else if (!o.nextMark) o.effect(n.cell.scene.effect,0);
  return host.finish();
}

// Compare the actual stopped seat, not a substitute started by the fixture.
async function localPolicy(n:Native,s:Target,kind:string) {
  const {observe:o,app:{page}} = n;
  if (kind==='resume-send') {
    await n.producer.stopProbe(s.engine);
    const resume = main(page).getByRole('button',{name:/^Resume (?:&|and) send$/i});
    await expect.poll(async()=>!(await state(n,s))?.launch || await resume.isVisible(),within).toBe(true);
    if (!await resume.count() && !await composer(page).isEditable().catch(()=>false)) {
      if ((await n.producer.stopStatus(s.engine)).running) throw new Error('stopped seat restarted without input');
      throw new CapabilityMissing();
    }
    await type(page,n.ordinal);
    const host = await n.producer.arm(n.barrier,s.engine,null);
    o.start();
    const confirmed = await resume.isVisible();
    if (confirmed) await resume.click();
    else await page.keyboard.press('Enter');
    await expect.poll(async()=>await resume.isVisible() || (await n.producer.stopStatus(s.engine)).running,
      {timeout:15_000}).toBe(true).catch(()=>{});
    const after = await n.producer.stopStatus(s.engine);
    const woke = after.running || after.resumes>0;
    if (!confirmed && woke) o.violate('stale-action');
    if (!confirmed && after.entered) o.violate('replay');
    n.diagnostics?.({automaticWake:!confirmed && woke,entered:after.entered});
    if (confirmed && after.entered === 1 && await composer(page).isVisible()) {
      await painted(composer(page));
      o.mark('feedback');
      if (newEntry(await mounted(page),n.ordinal)) {
        await tail(page,text(n.ordinal,0));
        o.mark('displayed');
        o.effect('entered',0);
      }
    }
    return host.finish();
  }
  if (kind==='draft-race') return draft(n,s);
  if (kind!=='queued' && kind!=='queue-race') throw new Error('unknown terminal row');
  if (n.route) n.cut();
  try {
    if (n.route) await painted(main(page).locator('[data-link-phase]:visible').first());
    await type(page,n.ordinal);
    const queue = main(page).getByRole('button',{name:/^Queue on this Mac$/i});
    const primary = main(page).locator('[data-submit-state]:visible');
    if (!await queue.count() && await primary.isVisible() && await composer(page).isEditable()) throw new CapabilityMissing();
    throw new Error('new terminal queue needs an authoritative queue control');
  } finally { if (n.route) n.restore(); }
}

import type { Draft } from '../../../src/shared/ipc/schema/session';
import type { Executor } from '../../../test/support/rw/observation';

async function draft(n:Native,s:Target):Promise<Executor> {
  const {observe:o,app:{page}} = n;
  const read = () => n.host.request<Draft|null>('session.drafts.get',{appSessionId:s.id});
  await type(page,n.ordinal);
  if (n.scene) {
    const capability = await page.evaluate(async ({id,ref})=>{
      const check = await window.maws.invoke('session.drafts.get',{appSessionId:id},ref);
      return !check.ok && (check.error.issues as {refusal?:string}|undefined)?.refusal;
    },{id:s.id,ref:n.scene.b.ref});
    if (['not-offered','grade','no-target'].includes(String(capability))) throw new CapabilityMissing();
  }
  await expect.poll(async()=>!!(await read())?.updatedAt).toBe(true);
  const base = await read();
  if (!base) throw new Error('missing draft');
  if (n.route) n.cut();
  await page.keyboard.insertText('my pending edit');
  const other = n.ordinal ? null : {...base,updatedAt:new Date().toISOString(),
    doc:{type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'competing edit'}]}]}};
  await n.host.request('session.drafts.set',{appSessionId:s.id,draft:other,replaces:base.updatedAt});
  o.start();
  if (n.route) n.restore();
  const visible = await main(page).getByText(/draft.*(conflict|changed)|review.*draft/i).first()
    .waitFor({timeout:10000}).then(()=>true,()=>false);
  const t = await n.appHost?.stamp() ?? performance.now();
  const kept = JSON.stringify(await read())===JSON.stringify(other);
  const end = await n.appHost?.stamp() ?? performance.now();
  if (!kept || !(await composer(page).textContent())?.includes('my pending edit')) o.violate('lost-draft');
  else if (visible) {
    await painted(composer(page));
    o.mark('conflict');
    o.effect('preserved',0);
  }
  return {
    barrier:n.barrier,clock:'host',owner:'A',marks:kept?[['audit',0],['verified',Math.ceil(end-t)]]:[['audit',0]],
    reads:1,repeated:0,result:kept?'preserved':'unknown',
    hops:{bridge:'na',inbox:'na',endpoint:n.scene?'real':'na',daemon:n.scene?'skipped':'na',uplink:n.scene?'skipped':'na'},
  };
}
