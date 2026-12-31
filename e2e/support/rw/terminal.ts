import { expect, type Page } from '@playwright/test';
import { setTimeout as wait } from 'node:timers/promises';
import { addressOf, machineOf } from '../../../src/shared/machine/address';
import { newEntry, record, windowRows, reconciled, olderEnd } from '../../../test/support/rw/observation';
import { observeWitness, WitnessFault, cutAfterEntry, sameSide, type Terminal } from '../../../test/support/rw/x2';
import { addressed } from '../address';
import { oneStrip } from '../chat';
import { activeMainTab } from '../shell';
import { showView, sidebarOf, waitingRow } from '../sidebar';
import { sessionRow } from './app-session';
import { armWake, searchEarlier, wakeCoverage } from './app-view';
import { linkOf } from '../remote-latency-page';
import { armDisk } from '../../../test/support/rw/disk';
import { gone, painted, type Native } from './native';
import { goAside, letGo, openWarm } from './warm';
import { frameProof } from '../../../test/support/rw/paint';

type Target = Terminal & { id:string; address:string; size:number };
const main = (p:Page) => p.locator('[data-region="main"]');
const composer = (p:Page) => main(p).getByRole('textbox',{name:'Message',exact:true});
const scroller = (p:Page) => main(p).locator('[data-transcript-scroller]:visible').first();
const text = (o:number,i:number) => record(o,i).slice(0,-1);
const within = {timeout:60_000,intervals:[10,20,50]};

export async function target(n:Native, session:Terminal, size:number):Promise<Target> {
  const {scene,app:{page}} = n;
  if (scene) {
    const address = addressOf(scene.b.ref,session.engine);
    await expect.poll(()=>page.evaluate(async ({ref,member,id}) => {
      const r = await window.maws.invoke('org.rows',undefined);
      return r.ok && r.value.rows.some(row => row.lane === 'A' && row.machine === ref &&
        row.session === id && row.owners.includes(member));
    },{ref:scene.b.ref,member:scene.member,id:session.engine}),{...within,message:'authorized terminal listing'}).toBe(true);
    return {...session,id:session.engine,address,size};
  }
  // waitForFunction sees a truthy Promise before IPC resolves. The disk
  // record and its terminal holder can also arrive on separate passes.
  let id:string|undefined;
  await expect.poll(async()=>{
    id=await page.evaluate(async engine=>{
      const result=await window.maws.invoke('session.list',{});
      if (!result.ok) throw new Error('terminal session list unavailable');
      return result.value.sessions.find(r=>r.engineSessionId===engine &&
        (r.holder.kind==='terminal' || r.holder.kind==='background_job'))?.appId;
    },session.engine);
    return !!id;
  },{...within,message:'terminal record and holder'}).toBe(true);
  if (!id) throw new Error('terminal has no local record');
  return {...session,id,address:await addressed(page,id),size};
}

const row = (n:Native,s:Target,p=n.app.page) => sessionRow(n,s,'A',p);

async function selected(page:Page,s:Target) {
  await expect(activeMainTab(page)).toHaveAttribute('data-tab-id','session:'+s.address,within);
}

async function interactive(p:Page,s:Target) {
  await selected(p,s);
  await painted(composer(p));
  await expect.poll(()=>composer(p).isEditable(),within).toBe(true);
  await gone(main(p).locator('[data-link-phase]:visible').first());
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
    // Under Xvfb a row remeasurement repeatedly returns a programmatic scroll to the live
    // end before the 32nd row mounts. Give the list a real upward gesture to release follow.
    // This audit starts after the timed paint; keep the Mac comparison unchanged.
    if (step === 0 && process.platform === 'linux') {
      await list.hover();
      await page.mouse.wheel(0, -60);
    }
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
  if (background === undefined) await (await row(n,s)).click();
  else await openWarm(n,s,'A');
  await interactive(n.app.page,s);
  await tail(n.app.page,text(background ?? n.ordinal,31));
  return s.id;
}

async function pageReader(n:Native,s:Target,agent:string|null=null,detached=false) {
  const win=await n.app.app.browserWindow(n.app.page);
  try {
    return await win.evaluate((w,{id,machine,agent,detached})=>{
      const root = globalThis as unknown as {
        __rwReader:(page:number,app:string,machine:string,agent:string|null,detached:boolean)=>string|null|boolean;
      };
      return root.__rwReader(w.webContents.id,id,machine,agent,detached);
    },{id:s.id,machine:machineOf(s.address),agent,detached});
  } finally { await win.dispose(); }
}

// A missing preload is invalid setup. A written result that never arrives
// at this window is a lost delivery: retain the independent host evidence.
function pageFinish(n:Native,s:Target,host:Awaited<ReturnType<Native['producer']['arm']>>,prior?:string,agent?:string,afterCurrent?:()=>ReturnType<typeof armDisk>|undefined) {
  const kind=n.cell.scene.id.split('/')[1];
  const disk=!n.scene && ['older','child','search'].includes(kind) ?
    armDisk(n.scratch,n.barrier,s.id,s.engine,kind,n.ordinal,agent) : null;
  return async()=>{
    const result=await host.finish();
    if (host.reader && prior && n.observe.started) {
      const current=await pageReader(n,s);
      sameSide(n.observe,host.reader,prior,typeof current==='string' ? current : null);
      // The page still on a reader the host says closed is the rig's disagreement. Any other loss of it is the attempt's failure.
      if (host.reader==='attached' && current===prior && result.final.fault==='ambiguous') throw new Error('page and host disagree on the kept reader');
    }
    const read=disk??afterCurrent?.();
    const executor=read ? read(result.executor) : result.executor;
    if (n.observe.started && (kind==='long-drop' || kind==='older') &&
        !(read ? read.proven() : result.olderComplete)) n.observe.unproven('page');
    if (executor.result==='observed' && n.observe.started) {
      const current=await pageReader(n,s,n.scene ? agent??null : null);
      const marks=n.cell.scene.marks;
      const fresh=marks.includes('current') ? 'current' : marks.at(-1)!;
      const missing=n.observe.nextMark && marks.indexOf(n.observe.nextMark)<=marks.indexOf(fresh);
      if (current===null || missing) n.observe.unproven(fresh);
      else {
        if (!result.reader || result.reader!==current) throw new Error('X2 reader not proven on this page');
        if (prior && !host.reader && (kind!=='short-drop' || !n.scene) && current===prior) throw new Error('wrong X2 reader generation');
      }
    }
    return {...result,executor};
  };
}

async function cold(n:Native,s:Target) {
  const {observe:o,app:{page}} = n;
  const listing = await row(n,s);
  const marker = text(n.ordinal,s.size-1);
  const host = await n.producer.arm(n.barrier,s.engine,null);
  return observeWitness(o, pageFinish(n,s,host), async () => {
    o.start();
    await listing.click();
    o.mark('callback');
    await tail(page,marker);
    await interactive(page,s);
    o.mark('cold');
    const witness = await host.status();
    if (!witness.snapshots) throw new WitnessFault('unconfirmed snapshot');
    if (!await auditWindow(page,n.ordinal,s.size-1)) throw new WitnessFault('incomplete terminal page');
    o.effect('observed',8192);
  }, n.diagnostics);
}

async function type(page:Page,ordinal:number) {
  const box = composer(page);
  await box.click();
  await page.keyboard.insertText(text(ordinal,0));
  await page.keyboard.press('Shift+Enter');
  if (!(await box.textContent())?.includes(text(ordinal,0))) throw new Error('composer mismatch');
}

async function freshEntry(page:Page,ordinal:number,before:string[]) {
  let id = '';
  await expect.poll(async()=>{
    const rows = await mounted(page);
    if (!newEntry(rows,ordinal,before)) return false;
    id = rows.findLast(r=>r.text===text(ordinal,0))!.id;
    return !!id;
  },within).toBe(true);
  await painted(scroller(page).locator('[data-row-id='+JSON.stringify(id)+']').filter({hasText:text(ordinal,0)}));
  return id;
}

async function sends(n:Native,s:Target) {
  return n.app.app.evaluate((_,{id,ref})=>
    (globalThis as unknown as {__rwSends:(id:string,ref:string)=>number}).__rwSends(id,ref),
    {id:s.id,ref:machineOf(s.address)});
}

type Claim={writer:string;seq:number};
async function followClaim(n:Native,s:Target) {
  const previous=await state(n,s);
  if (!previous || previous.deliveries.length || await sends(n,s)) throw new Error('occupied sender');
  const page=n.app.page;
  await page.evaluate(({app,ref})=>{
    const keys:Claim[]=[];
    Object.assign(window,{__rwClaims:keys});
    window.maws.on('laneA.changed',(event,machine)=>{
      if (event.appSessionId!==app || machine!==ref) return;
      for (const {key} of event.state?.deliveries??[]) {
        if (!keys.some(k=>k.writer===key.writer && k.seq===key.seq)) keys.push(key);
      }
    });
  },{app:s.id,ref:machineOf(s.address)});
  return ()=>page.evaluate(()=>(window as unknown as {__rwClaims:Claim[]}).__rwClaims);
}

async function enter(n:Native,s:Target,lose:boolean) {
  let {page} = n.app;
  const {observe:o} = n;
  const before = (await mounted(page)).map(r=>r.id);
  await type(page,n.ordinal);
  const old=n.app.app.process();
  const collect=lose ? await followClaim(n,s) : null;
  let claims:Claim[]=[];
  let exited=false;
  const host = await n.producer.arm(n.barrier,s.engine,lose?'reply':null);
  return observeWitness(o, host.finish, async () => {
    await n.pressure();
    if (lose && n.route) n.dropReplies();
    if (lose && !n.route) await intercept(n,s,'reply');
    o.start();
    await page.keyboard.press('Enter');
    o.mark('callback');
    const feedback = async (page:Page) => {
      const response = main(page).locator('[data-intent]').first();
      await expect.poll(async () => (await response.isVisible()) || (await composer(page).textContent()) === '',
        {timeout:lose ? 1400 : 60_000,intervals:[5,10,20]}).toBe(true);
      // Whichever shows by then: over a quick network the line is gone again before it could be asked for alone.
      await painted(response.or(composer(page)).first());
      o.mark('feedback');
    };
    if (lose) {
      const seen = feedback(page).then(()=>true,()=>false);
      let restore:Promise<void>|undefined;
      try {
        await cutAfterEntry(host,() => {
          if (!n.route) return;
          n.cut();
          restore=wait(2000).then(()=>{
            exited=old.exitCode!==null || old.signalCode!==null;
            n.restore();
          });
        });
        claims=await collect!();
        page=(await n.restart()).page;
        if (!n.route) exited=old.exitCode!==null || old.signalCode!==null;
        const recovery=main(page).getByText(/checking whether|can’t say whether/i).first();
        if (await seen && await recovery.isVisible()) {
          await painted(recovery);
          o.mark('recovering');
        }
      } finally { await restore; }
      await interactive(page,s);
    } else await feedback(page);

    await freshEntry(page,n.ordinal,before);
    if (!lose) o.mark('receipt');
    if (lose) {
      const resolved=await state(n,s);
      const unique=exited && n.app.app.process()!==old && !(await sends(n,s));
      if (!reconciled(claims,resolved?.deliveries??[],unique) || o.nextMark!=='displayed') {
        o.violate(unique?'ambiguous':'replay');
        o.fail();
      } else o.mark('displayed');
    } else o.mark('displayed');
    const status = await host.status();
    if (status.fault || status.entered!==1) throw new WitnessFault('entry witness unavailable');
    o.effect('entered',0);
  }, n.diagnostics);
}

export async function runTerminal(n:Native) {
  const kind = n.cell.scene.id.split('/')[1].replace(/-bulk$/,'');
  const large = ['cold-long','long-drop','older','search'].includes(kind);
  const ordinal = kind==='stream' ? n.ordinal/streamMarkers.length : n.ordinal;
  const session = kind === 'open' || kind === 'resume-send' ? await n.producer.peer(n.ordinal,kind==='open'?'open':'resume') :
    await n.producer.terminal(ordinal,large?'long':'small');
  const s = await target(n,session,large?32768:32);
  if (kind==='first-wake' || kind==='release') {
    if (!await n.producer.releaseProbe(s.engine)) throw new CapabilityMissing();
    throw new Error('unsupported harness: bind terminal idle expiry and first wake before measurement');
  }
  if (['notice','wake-attention','settle'].includes(kind)) return supervise(n,s,kind);
  if (kind.startsWith('cold-') || kind === 'open') return cold(n,s);
  const agent = (kind==='child' || !!n.scene && kind==='old-peer') ? await n.producer.child(s.engine) : undefined;
  await (await row(n,s)).click();
  await interactive(n.app.page,s);
  await tail(n.app.page,text(ordinal,s.size-1));
  if (kind==='stream') return train(n,s);
  if (!n.scene && kind==='old-peer') return rejectQueue(n,s);
  if (['stop','steer','answer'].includes(kind)) return command(n,s,kind);
  if (['launch','reopen','switch','reattach','short-drop','long-drop','rollback','upgrade'].includes(kind)) return view(n,s,kind);
  if (['older','search','child','old-peer'].includes(kind)) return history(n,s,kind,agent);
  if (kind==='cut-before' || kind==='revoked') return safety(n,s,kind);
  if (kind==='send' || kind==='lost-reply') return enter(n,s,kind==='lost-reply');
  return localPolicy(n,s,kind);
}

import { deadline, streamMarkers } from '../../../test/support/rw/scenarios';
import { CapabilityMissing } from './native';
import { findBar, findField, pickTranscriptRow } from '../find';
import { mainTabById, openSurface, surface } from '../shell';

async function train(n:Native,s:Target) {
  const {page} = n.app;
  const id = n.ordinal/streamMarkers.length;
  const stream = await n.producer.armStream(s.engine,n.stream.map(o=>o.barrier));
  const expected = Array.from({length:5360},(_,i)=>String(id).padStart(8,'0')+String(i).padStart(8,'0')).join('');
  const zero = performance.now();
  let failure:unknown;
  try {
  await stream.emit();
  // A later full suffix cannot backfill an unseen marker. Observe the exact
  // range in the viewport, in its sampling interval, through two frames.
  const results = await Promise.allSettled(streamMarkers.map(async (marker,i) => {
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
    if (!visible) { o.violate('gap'); o.fail(); return; }
    o.mark('latest');
    o.effect('observed',16);
  }));
  results.forEach((r,i)=>{
    if (r.status==='fulfilled') return;
    if (n.stream[i].started && r.reason instanceof Error && r.reason.name==='TimeoutError') n.stream[i].fail();
    else failure ??= r.reason;
  });
  } catch (error) { failure=error; }
  const host = await stream.finish();
  if (failure) throw failure;
  if (host.executors.some(x=>x.result==='observed')) {
    const current=await pageReader(n,s);
    if (current===null || n.stream.every(o=>o.nextMark==='latest')) for (const o of n.stream) o.unproven('latest');
    else if (!host.reader || host.reader!==current) throw new Error('stream not bound to selected reader');
  }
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
  await showView(page,'Attention');
  const notice = waitingRow(page,s.address);
  if (await notice.count()) throw new Error('pre-watched request');
  const host = await n.producer.arm(n.barrier,s.engine,null);
  return observeWitness(o, host.finish, async () => {
    if (kind==='wake-attention' && n.route) n.cut();
    if (kind==='notice') o.start();
    const request = await n.producer.request(s.engine);
    if (kind==='wake-attention') {
      await armWake(n);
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
      await gone(notice);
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
      if (kind==='wake-attention' && !(await wakeCoverage(n))) o.mark('partial');
      else {
        o.mark(kind==='notice'?'attention':'coverage');
        o.effect('pending',256);
      }
    } else o.violate('gap');
  }, n.diagnostics);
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
  return n.app.app.evaluate(({ipcMain},{id,mode,ref})=>{
    type Handler = (ev:unknown,input:{appSessionId:string},...rest:unknown[])=>Promise<unknown>;
    const handlers = (ipcMain as unknown as {_invokeHandlers:Map<string,Handler>})._invokeHandlers;
    const channel = 'maws:cmd:laneA.send';
    const handler = handlers.get(channel);
    if (!handler) throw new Error('missing native send channel');
    const gate = {seen:false,cancel:()=>{}};
    Object.assign(globalThis,{__rwTerminalGate:gate});
    const release = new Promise<void>(resolve=>{gate.cancel=resolve;});
    handlers.set(channel,async (ev,input,...rest)=>{
      if (input.appSessionId!==id || (rest[0]??ref)!==ref) return handler(ev,input,...rest);
      handlers.set(channel,handler);
      gate.seen=true;
      if (mode==='reply') await handler(ev,input,...rest);
      await release;
      throw new Error('client cancelled while disconnected');
    });
  },{id:s.id,mode,ref:machineOf(s.address)});
}

// The local control is the actual unsupported after-turn command, not a
// remote-only subagent capability downgrade on a locally readable child.
async function queueRefusal(n:Native,s:Target) {
  await n.producer.stream(s.engine);
  await painted(main(n.app.page).getByRole('button',{name:'Stop',exact:true}));
  await type(n.app.page,n.ordinal);
  return n.app.page.getByText('A terminal session takes a message at its next step; MAWS cannot hold one for after the turn',{exact:true});
}

async function rejectQueue(n:Native,s:Target) {
  const {observe:o,app:{page}}=n;
  const refusal=await queueRefusal(n,s);
  if (await refusal.isVisible()) throw new Error('stale refusal');
  const host=await n.producer.arm(n.barrier,s.engine,null);
  return observeWitness(o,host.finish,async()=>{
    o.start();
    await page.keyboard.press('Meta+Enter');
    await painted(refusal);
    o.mark('feedback');
    await painted(composer(page));
    o.mark('unavailable');
    const pending=await state(n,s);
    if (!pending || pending.deliveries.length || pending.acts?.length || await sends(n,s)) o.violate('replay');
    else if (!(await composer(page).textContent())?.includes(text(n.ordinal,0))) o.violate('lost-draft');
    else o.effect('refused',0);
  },n.diagnostics);
}

async function command(n:Native,s:Target,kind:string) {
  const {observe:o,app:{page}}=n;
  const before = (await mounted(page)).map(r=>r.id);
  const answer = kind==='answer' ? await n.producer.request(s.engine) : null;
  const stop = main(page).getByRole('button',{name:'Stop',exact:true});
  if (answer) await painted(approval(page,answer));
  else {
    await n.producer.stream(s.engine);
    await painted(stop);
    if (kind==='steer') await type(page,n.ordinal);
  }
  const host = await n.producer.arm(n.barrier,s.engine,null);
  return observeWitness(o, host.finish, async () => {
    await n.pressure();
    o.start();
    if (answer) await approval(page,answer).click();
    else if (kind==='stop') await stop.click();
    else await page.keyboard.press('Enter');
    o.mark('callback');
    try {
      if (answer) await gone(approval(page,answer));
      else if (kind==='stop') await gone(stop);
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
      if (kind==='steer') await freshEntry(page,n.ordinal,before);
      else await interactive(page,s);
      o.mark('receipt');
      o.mark('displayed');
      o.effect(n.cell.scene.effect,0);
    } catch(error) { o.violate('false-state'); throw error; }
  }, n.diagnostics);
}

// The native pager restores the previous anchor after every prepend. A
// wheel yields that hold to the reader; assigning scrollTop fights it.
export async function olderWindow(page:Page,ordinal:number) {
  const list=scroller(page);
  const marker=text(ordinal,olderEnd);
  const target=list.locator('[data-row-id]').filter({hasText:marker}).last();
  const until=performance.now()+deadline;
  await list.hover();
  let bracketed=false;
  let low=0,high=Infinity;
  while (performance.now()<until) {
    const view=await list.evaluate(async (root,marker)=>{
      await new Promise<void>(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r())));
      const rows=Array.from(root.querySelectorAll('[data-row-id]'));
      const prefix=marker.slice(0,8);
      const numbers=rows.flatMap(row=>{
        const match=row.textContent?.match(/\d{16}[A-Z]{239}/)?.[0];
        return match?.startsWith(prefix) ? [Number(match.slice(8,16))] : [];
      });
      if (!numbers.length) return null;
      const hit=rows.find(row=>row.textContent?.includes(marker))?.getBoundingClientRect();
      const viewport=root.getBoundingClientRect();
      const center=hit ? (hit.top+hit.bottom-viewport.top-viewport.bottom)/2 : null;
      return {first:Math.min(...numbers),top:root.scrollTop,max:root.scrollHeight-root.clientHeight,
        height:root.clientHeight,center};
    },marker);
    if (!view) continue;
    const {first,top,max,height,center}=view;
    // A split target can show its last marker one page too early. Reach
    // the leading edge first, then bisect by actual mounted ordinals.
    if (first<=olderEnd-31) bracketed=true;
    if (!bracketed) {
      if (top>0) await page.mouse.wheel(0,-Math.ceil(top));
      continue;
    }
    if (center!==null) {
      if (Math.abs(center)>height/4) await page.mouse.wheel(0,Math.round(center));
      else if (await target.evaluate(frameProof,undefined,{timeout:Math.max(1,Math.ceil(until-performance.now()))})) return;
      continue;
    }
    if (first>olderEnd) high=top;
    else low=top;
    // A prepend can move both bounds while the virtualizer measures.
    if (Math.min(high,max)-low<2) { low=0; high=max; }
    const delta=Math.round((low+Math.min(high,max))/2-top);
    if (delta) await page.mouse.wheel(0,delta);
  }
  throw new WitnessFault('older range not presented');
}

async function view(n:Native,s:Target,kind:string) {
  const {observe:o} = n;
  let {page} = n.app;
  const prior=await pageReader(n,s);
  if (typeof prior!=='string') throw new Error('missing initial page reader');
  const launch = kind==='launch' || kind==='reopen';
  const detach = kind==='reattach' || !n.scene && kind.endsWith('-drop');
  const switching = kind==='switch';
  let kept:string|undefined;
  if (launch) {
    await composer(page).click();
    await page.keyboard.insertText('Draft for return');
  } else if (switching) {
    await goAside(n,s);
    // Whether leaving closed the page's reader is the app's to say. Give it a second, longer than a tab takes to let go.
    await expect(activeMainTab(page)).not.toHaveAttribute('data-tab-id','session:'+s.address,within);
    kept=await expect.poll(()=>pageReader(n,s,null,true),{timeout:1000,intervals:[10,20,50]}).toBe(true).then(()=>undefined,()=>prior);
  } else if (detach) {
    await letGo(n,s);
    await expect.poll(()=>pageReader(n,s,null,true),within).toBe(true);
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
      const overflow = n.scene ? await n.producer.overflow(s.engine) : null;
      if (overflow && (!overflow.success || overflow.bytes<=2*1024*1024 || overflow.reader!==prior)) throw new Error('replay window still present');
    }
    await wait(Math.max(0,(kind==='long-drop'?120000:2000)-(performance.now()-gap)));
    if (kind==='long-drop') await n.recalibrate?.();
    page = n.app.page;
  }
  const current = ['upgrade','rollback'].includes(kind) ? await pageReader(n,s) : null;
  const sub=switching ? kept : typeof current==='string' && current!==prior ? current : undefined;
  const host = await n.producer.arm(n.barrier,s.engine,null,sub);
  if (host.reader) {
    if (await pageReader(n,s,null,true)!==!kept) throw new Error('the page changed sides while the switch was armed');
    n.diagnostics?.({reader:host.reader});
  }
  let pageRead:ReturnType<typeof armDisk>|undefined;
  return observeWitness(o, pageFinish(n,s,host,prior,undefined,()=>pageRead), async () => {
    const next = text(n.ordinal,s.size);
    const select = !detach && !switching ? null : switching && await oneStrip(page) ?
      mainTabById(page,'session:'+s.address) : await row(n,s);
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
        throw new WitnessFault('long gap did not miss replay');
      o.effect('observed',8192);
      if (!n.scene) pageRead=armDisk(n.scratch,n.barrier,s.id,s.engine,kind,n.ordinal);
      await olderWindow(page,n.ordinal);
      o.mark('page');
    }
    if (!await auditWindow(page,n.ordinal,kind==='long-drop'?olderEnd:s.size)) {
      if (kind==='long-drop') o.unproven('page');
      else o.violate('gap');
    } else o.effect('observed',8192);
  }, n.diagnostics);
}

async function history(n:Native,s:Target,kind:string,agent?:string) {
  const {app:{page},observe:o} = n;
  if (agent) {
    if (kind==='old-peer') {
      const peer=await linkOf(page,n.scene!.b.ref);
      if (peer?.state!=='up' || !peer.capabilities || peer.capabilities.includes('rl2.agent-scope'))
        throw new Error('old endpoint capability absent from fixture');
    }
    await openSurface(page,'Agents');
    const panel = surface(page,'subagents');
    const child = panel.locator(`[data-agent-row="${agent}"]`);
    await child.waitFor();
    const host = await n.producer.arm(n.barrier,s.engine,null);
    return observeWitness(o, pageFinish(n,s,host,undefined,agent), async () => {
      o.start();
      await child.click();
      const detail = panel.locator('[data-view="agent"]');
      if (kind==='old-peer') {
        await painted(detail);
        o.mark('feedback');
        await painted(detail.getByTestId('subagent-rows-gap').filter({hasText:/update MAWS/i}));
        o.mark('unavailable');
        if (await detail.getByText(text(n.ordinal,3)).count()) o.violate('access');
        else {
          const pending=await state(n,s);
          if (!pending || pending.acts?.length || pending.deliveries.length || await sends(n,s)) o.violate('replay');
          else o.effect('refused',0);
        }
      } else {
        await painted(detail.getByText(text(n.ordinal,3),{exact:false}).first());
        o.mark('child');
        for (let i=0;i<4;i++) await expect(detail).toContainText(text(n.ordinal,i));
        o.effect('observed',1024);
      }
    }, n.diagnostics);
  }
  if (kind==='search') {
    await pickTranscriptRow(n.app.app,'transcript.find');
    const field = findField(findBar(main(page)));
    await field.focus();
    const host = await n.producer.arm(n.barrier,s.engine,null);
    return observeWitness(o, pageFinish(n,s,host,undefined,agent), async () => {
      const query = text(n.ordinal,7).slice(0,16);
      o.start();
      await searchEarlier(page,query,o);
      await tail(page,text(n.ordinal,7));
      o.mark('hit');
      o.effect('observed',256);
    }, n.diagnostics);
  }
  const host = await n.producer.arm(n.barrier,s.engine,null);
  return observeWitness(o, pageFinish(n,s,host,undefined,agent), async () => {
    o.start();
    await olderWindow(page,n.ordinal);
    o.mark('page');
    if (!await auditWindow(page,n.ordinal,olderEnd)) o.unproven('page');
    else o.effect('observed',8192);
  }, n.diagnostics);
}

async function safety(n:Native,s:Target,kind:string) {
  const {app:{page},observe:o}=n;
  await type(page,n.ordinal);
  const revoked = kind==='revoked';
  const host = await n.producer.arm(n.barrier,s.engine,null);
  return observeWitness(o, host.finish, async () => {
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
      // the words are the box's or their line's, never nowhere
      const line = main(n.app.page).locator('[data-intent]').filter({hasText:text(n.ordinal,0)});
      const lined = await line.count()===1;
      if (!lined && !(await composer(n.app.page).textContent())?.includes(text(n.ordinal,0))) o.violate('lost-draft');
      else {
        await painted(lined ? line : composer(n.app.page));
        o.mark('feedback');
        o.mark('draft');
      }
    }
    const pending = await state(n,s);
    const screen = main(n.app.page).locator('[data-intent][data-stands="ready"],[data-intent][data-stands="out"],[data-intent][data-stands="taken"]');
    if ((!revoked && !pending) || pending?.acts?.length || pending?.deliveries.length || await screen.count() || await sends(n,s)) o.violate('replay');
    else if (!o.nextMark) o.effect(n.cell.scene.effect,0);
  }, n.diagnostics);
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
    return observeWitness(o, host.finish, async () => {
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
    }, n.diagnostics);
  }
  if (kind==='draft-race') return draft(n,s);
  if (kind!=='queued' && kind!=='queue-race') throw new Error('unknown terminal row');
  const queue = main(page).getByRole('button',{name:/^Queue on this Mac$/i});
  if (!n.route) {
    const refusal=await queueRefusal(n,s);
    await page.keyboard.press('Meta+Enter');
    await painted(refusal);
    const sender = await state(n,s);
    if (sender && !sender.deliveries.length && !sender.acts?.length && !await sends(n,s) &&
        !await queue.count() && (await composer(page).textContent())?.includes(text(n.ordinal,0))) throw new CapabilityMissing();
    throw new Error('unsupported harness: bind local terminal queue ownership and item identity before measurement');
  }
  n.cut();
  try {
    await painted(main(page).locator('[data-link-phase]:visible').first());
    await type(page,n.ordinal);
    const primary = main(page).locator('[data-submit-state]:visible');
    if (!await queue.count() && await primary.isVisible() && await composer(page).isEditable()) throw new CapabilityMissing();
    throw new Error('unsupported harness: bind terminal queue ownership and item identity before measurement');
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
