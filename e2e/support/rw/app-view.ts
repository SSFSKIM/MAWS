import { setTimeout as wait } from 'node:timers/promises';
import { expect, type Locator, type Page } from '@playwright/test';
import { feedCoverage, liveMarker, record, replacement, streamText, viewProof } from '../../../test/support/rw/app';
import { olderEnd } from '../../../test/support/rw/observation';
import { deadline, streamMarkers } from '../../../test/support/rw/scenarios';
import { currentMatch, findBar, findField, pickTranscriptRow } from '../find';
import { arm, card, create, delivered, hostOf, issue, main, message, primary, row, state, synchronized, tape, until, type Subject } from './app-session';
import { oneStrip } from '../chat';
import { activeMainTab, mainTabById } from '../shell';
import { painted, type Native } from './native';
import { auditWindow, olderWindow } from './terminal';
import { goAside, letGo } from './warm';

const scroller = (page: Page) => main(page).locator('[data-transcript-scroller]:visible').first();

// A visible parent with a clipped match is not a presented marker. Price
// only matches intersecting the scrollport in two successive frames.
async function visibleText(scope: Locator, needle: string, content: string, budget=30_000) {
  await scope.evaluate(async (root, { needle, content, budget }) => {
    const deadline = performance.now() + budget;
    function seen() {
      const viewport = root.getBoundingClientRect();
      for (const node of Array.from(root.querySelectorAll('.transcript-answer, .transcript-commentary'))) {
        if (!(node.textContent ?? '').replace(/\s/g, '').includes(content)) continue;
        const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
        for (let child = walker.nextNode(); child; child = walker.nextNode()) {
          const offset = child.textContent?.indexOf(needle) ?? -1;
          if (offset < 0) continue;
          const range = new Range();
          range.setStart(child, offset);
          range.setEnd(child, offset + needle.length);
          for (const r of Array.from(range.getClientRects())) {
            const x = (r.left + r.right) / 2;
            const y = (r.top + r.bottom) / 2;
            if (y >= viewport.top && y <= viewport.bottom && r.width && node.contains(document.elementFromPoint(x, y))) return true;
          }
        }
      }
      return false;
    }
    let frames = 0;
    while (root.isConnected && performance.now() < deadline) {
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      frames = seen() ? frames + 1 : 0;
      if (frames >= 2) return;
    }
    throw new Error('matching text not presented');
  }, { needle, content: content.replace(/\s/g, ''), budget }, {timeout:Math.max(1,Math.ceil(budget))});
}

function windowText(s: Subject, start: number, length = 32) {
  return Array.from({length}, (_, i) => record(s.ordinal, start + i)).join('');
}

async function windowAt(page: Page, s: Subject, start = s.size - 32) {
  const last = record(s.ordinal, start + 31).trim();
  await visibleText(scroller(page), last.slice(0, 16), last);
}

export async function select(n: Native, s: Subject, page = n.app.page) {
  await (await row(n, s, page)).click();
  await painted(main(page).locator(`[data-composer="${s.address}"]:visible`));
  await windowAt(page, s);
}

export async function openApp(n: Native) {
  const s = await create(n);
  await select(n, s);
  return s.id;
}

// What a person presses to go back to an open session: its tab in an older build's strip, else its row.
const wayBack = async (n: Native, s: Subject) => await oneStrip(n.app.page) ? mainTabById(n.app.page,'session:'+s.address) : row(n, s);

async function place(page:Page) {
  const panel = page.locator('[data-region="panel"]:visible [role="tab"][aria-selected="true"]').first();
  const tool = (await panel.count()) ? await panel.getAttribute('data-tab-id') : null;
  const anchor = await scroller(page).evaluate(node => {
    const top = node.getBoundingClientRect().top;
    const row = Array.from(node.querySelectorAll('[data-row-id]')).find(item => item.getBoundingClientRect().bottom > top);
    return row && {id:row.getAttribute('data-row-id'), offset:row.getBoundingClientRect().top-top};
  });
  return {tool,anchor};
}

async function current(page: Page, s: Subject) {
  if (await activeMainTab(page).getAttribute('data-tab-id') !== 'session:'+s.address) throw new Error('wrong selected session');
  await painted(main(page).locator(`[data-composer="${s.address}"]:visible`));
  await main(page).locator('[data-link-phase]:visible').waitFor({ state: 'hidden' });
  await painted(message(page));
  if (!await message(page).isEditable() || await card(page).isVisible() || (await primary(page).getAttribute('data-submit-state')) !== 'send') {
    throw new Error('view is not controllable');
  }
}

interface Reader {seq:number; answer:number; cut:boolean; missing:boolean; snapshot:boolean; reopened:boolean}
type ReaderWindow = {__rwReader:Reader};
const reader = (page:Page) => page.evaluate(()=>(window as unknown as ReaderWindow).__rwReader);

// Observe the actual full reader. A reconnect to 'live' by itself can be a
// replay hit. 'missing' followed by the replacement state must be new.
async function watchReader(page:Page,s:Subject) {
  await page.evaluate(address=>{
    const r:Reader = {seq:0,answer:0,cut:false,missing:false,snapshot:false,reopened:false};
    (window as unknown as ReaderWindow).__rwReader = r;
    const same = (id:string,machine?:string)=>(machine??window.maws.localMachine)+'/'+id===address;
    window.maws.on('session.eventBatch',(batch,machine)=>{
      if (same(batch.appSessionId,machine) && !r.cut) for (const e of batch.events) r.seq = Math.max(r.seq,e.seq??0);
    });
    window.maws.on('remote.session',(event,machine)=>{
      if (!same(event.address,machine) || !event.answer) return;
      if (!r.cut) { r.answer = event.answer.n; return; }
      if (event.answer.n>r.answer) r.reopened = true;
      if (event.answer.n>r.answer && event.answer.mode==='missing') {
        if (r.missing && event.stream==='live') r.snapshot = true;
        r.missing = true;
      }
    });
  },s.address);
}

// Use the same host anchor on a failed paint as on a completed view.
// Cached content needs the fresh follow-up, not the original seed.
export function viewIndex(kind:string,s:Subject) {
  if (kind==='older') return olderEnd;
  if (kind==='search') return 7;
  if (kind==='child') return 3;
  if (['switch','reattach','launch','reopen'].includes(kind)) return -1;
  return s.size-1;
}

export async function searchEarlier(page:Page,query:string,o:Native['observe']) {
  await page.keyboard.insertText(query);
  await findBar(main(page)).getByRole('button',{name:'Search earlier messages'}).click();
  // Walking the long history can take seconds. Charge input time too, and
  // keep sampling near frame cadence so poll backoff does not price the hit.
  const timeout = deadline-o.elapsed();
  if (timeout<=0) throw new Error('earlier search expired');
  await expect.poll(async()=>{
    const seen = await currentMatch(page);
    return seen?.text===query && !seen.outside.length;
  },{timeout,intervals:[16,32],message:'the earlier match is in view'}).toBe(true);
}

export async function views(n: Native, kind: string, s: Subject) {
  let page = n.app.page;
  const o = n.observe;
  const cold = kind.startsWith('cold-');
  const long = kind==='long-drop';
  let cursor:number|undefined;
  let replaced = false;
  const returning = kind==='switch' && !!n.scene;
  if (long || returning) await watchReader(page,s);
  let saved: Awaited<ReturnType<typeof place>> | undefined;
  const start = async () => { await arm(n, s); o.start(); };
  if (cold) {
    const target = await row(n, s);
    await start();
    await target.click();
  } else {
    await select(n, s);
    if (['switch','reattach','launch','reopen'].includes(kind)) {
      await message(page).click();
      await page.keyboard.insertText('RW draft');
      saved = await place(page);
    }
    if (kind === 'launch' || kind === 'reopen') {
      await arm(n,s);
      page = (await n.restart(() => o.start())).page;
      await painted(main(page));
      o.mark('window');
    } else if (kind === 'switch') {
      await goAside(n, s);
      const target = await wayBack(n, s);
      if (returning) {
        // A stream answered after this is one the page had to open again.
        await until(async()=>(await reader(page)).answer>0);
        await page.evaluate(()=>{ (window as unknown as ReaderWindow).__rwReader.cut=true; });
        // Read before the app closes, so a switch that failed says it too; the one-Mac rig asks sooner, to judge the route.
        let said=false;
        n.saySide=async()=>{
          const seen=said ? null : await reader(page).catch(()=>null);
          if (!seen) return;
          said=true;
          n.diagnostics?.({reader:seen.reopened ? 'detached' : 'attached'});
        };
        n.defer?.(n.saySide);
      }
      await start();
      await target.click();
    } else if (kind === 'reattach') {
      await letGo(n, s);
      const target = await row(n, s);
      await start();
      await target.click();
    } else if (kind === 'older') {
      await start();
      await olderWindow(page,s.ordinal);
    } else if (kind === 'search') {
      await pickTranscriptRow(n.app.app, 'transcript.find');
      const field = findField(findBar(main(page)));
      const query = record(s.ordinal, 7).slice(0, 16);
      await field.focus();
      await start();
      await searchEarlier(page,query,o);
      await painted(scroller(page).locator('[data-kind="assistant_text"]').filter({hasText:record(s.ordinal, 7).trim()}).first());
    } else if (kind === 'child') {
      await issue(n, s, 'rw child ' + n.ordinal);
      const open = main(page).locator('[data-kind="subagent"]').getByRole('button', { name: /^Read and report one/ });
      if (!await open.isVisible()) {
        const line = scroller(page).locator('.transcript-disclosure[aria-expanded="false"]').last();
        if (await line.isVisible()) await line.click();
      }
      // agents started together that have all ended are a closed list: opened onto their names
      const agents = main(page).locator('[data-kind="subagent"] .transcript-run-line[aria-expanded="false"]').last();
      await open.or(agents).last().waitFor();
      if (!await open.isVisible()) await agents.click();
      await open.waitFor();
      await start();
      await open.click();
      const child = page.locator('[data-transcript-scroller]:visible').filter({hasText:record(n.ordinal, 3).trim()})
        .filter({hasNotText:record(n.ordinal, 31).trim()}).last();
      await visibleText(child, record(n.ordinal, 3).slice(0, 16), windowText(s, 0, 4));
    } else {
      let gap:{launchId:string;seq:number}|undefined;
      if (long) {
        // Make the reader cross a known live boundary before disconnecting.
        // status.lastEventSeq alone isn't evidence the client reached it.
        await issue(n,s,'rw advance');
        await visibleText(scroller(page),'RW ready','RW ready');
        await until(async()=>!(await state(n,s)).turn);
        const status = await state(n,s);
        await until(async()=>{
          const r = await reader(page);
          return r.seq>0 && (!n.scene || r.answer>0);
        });
        cursor = await page.evaluate(()=>{
          const r = (window as unknown as ReaderWindow).__rwReader;
          r.cut=true;
          return r.seq;
        });
        gap = {launchId:status.launchId,seq:cursor};
      }
      const short = kind==='short-drop' && !!n.scene;
      let restored = false;
      let restore:Promise<void>|undefined;
      if (short) await arm(n,s);
      const outage = async () => {
        const down = performance.now();
        if (long) {
          await issue(n,s,'rw gap '+n.ordinal);
          await until(async()=>(await tape(n,s)).some(t=>t.kind==='burst-finished') && !(await state(n,s)).turn);
        }
        await issue(n,s,`rw seed ${s.ordinal} 32 ${s.size}`);
        s.size += 32;
        await until(async()=>(await tape(n,s)).filter(t=>t.kind==='seeded').length>=2 && !(await state(n,s)).turn);
        if (kind==='upgrade' || kind==='rollback') await n.transition();
        if (short) {
          if (restored) throw new Error('short-drop preparation missed the window');
          return;
        }
        await arm(n,s,undefined,gap);
        if (long) {
          await wait(Math.max(0,115_000-(performance.now()-down)));
          await n.recalibrate?.();
        }
        if (kind!=='upgrade' && kind!=='rollback') await wait(Math.max(0,(long ? 120_000 : 2_000)-(performance.now()-down)));
      };
      if (long && !n.scene) {
        // Closing just a tab can leave the app's live local follower intact.
        const old = n.app.app.process();
        page = (await n.restart(async()=>{
          if (old.exitCode===null && old.signalCode===null) throw new Error('local follower still running');
          await outage();
          o.start();
        })).page;
        replaced = n.app.app.process()!==old;
      } else if (short) {
        n.cut();
        restore = wait(2000).then(()=>{ restored=true; o.start(); n.restore(); });
        try { await outage(); } finally { await restore; }
      } else {
        if (n.scene) n.cut();
        else await letGo(n,s);
        await outage();
        const target = n.scene ? null : await row(n,s);
        o.start();
        if (target) await target.click();
        else n.restore();
        page = n.app.page;
      }
    }
  }
  const index = viewIndex(kind,s);
  let updated:Promise<boolean>|undefined;
  let pageSeen = !long;
  if (['older','search','child'].includes(kind)) {
    o.mark(n.cell.scene.marks[0]!);
    o.effect('observed',n.cell.scene.bytes);
  } else {
    await windowAt(page,s);
    o.effect('unknown',n.cell.scene.bytes);
    if (saved || long) o.mark(kind==='switch' ? 'warm' : kind==='reopen' ? 'recent' : 'readable');
    if (saved) {
      const now = await place(page);
      if (!now.anchor || !saved.anchor || saved.anchor.id!==now.anchor.id ||
        Math.abs(saved.anchor.offset-now.anchor.offset)>2 || saved.tool!==now.tool) o.violate('jump');
      // A cached page and a ready composer cannot prove the stream resumed.
      // The inserted row is distinct from all content available at selection.
      updated = issue(n,s,'rw fresh').then(()=>true,()=>false);
      const text = 'RW current '+n.barrier;
      await visibleText(scroller(page),'RW current',text);
    }
    await current(page,s);
    o.mark(cold ? 'cold' : kind==='short-drop' ? 'controllable' : 'current');
    // B keeps the draft: it is back a round trip after the rows, and by the time the page follows B again
    if (saved && !(await message(page).textContent())?.includes('RW draft')) o.violate('lost-draft');
    if (!await auditWindow(page,s.ordinal,s.size-1)) o.violate('gap');
    if (long) {
      try {
        await arm(n,s);
        await olderWindow(page,s.ordinal);
        o.mark('page');
        pageSeen = true;
      } catch {
        // Keep independently witnessed 'current' when only paging fails.
        o.violate('gap');
        o.fail();
      }
    }
  }
  if (pageSeen && (long || kind==='older')) {
    // Freeze the acquisition before the audit can bring more rows in.
    const proof = viewProof(await tape(n,s),n.barrier,s.launch,olderEnd);
    if (!proof.length || !await auditWindow(page,s.ordinal,olderEnd)) o.unproven('page');
  }
  if (updated && !await updated) throw new Error('freshness input failed');
  const witness = long && n.scene ? await reader(page) : {seq:cursor??0,missing:replaced,snapshot:replaced};
  if (kind!=='older') o.effect('observed',n.cell.scene.bytes);
  return synchronized(n,s,index,events=>{
    if (!long || replacement(events,witness,index)) return true;
    o.violate('replay');
    return false;
  });
}

export async function stream(n: Native, s: Subject) {
  await select(n, s);
  const page = n.app.page;
  if (n.stream.length !== streamMarkers.length) throw new Error('expected one complete stream cluster');
  const start = Math.floor(n.ordinal / streamMarkers.length);
  const markers = Object.fromEntries(streamMarkers.map((m, i) => [m, n.stream[i]!.barrier]));
  await arm(n, s, markers);
  await issue(n, s, 'rw stream ' + start);
  await until(async () => (await tape(n, s)).some(t => t.kind === 'stream-ready'));
  const host = hostOf(n);
  const text = Array.from({length:5360}, (_, i) => streamText(start,i)).join('');
  // One trigger releases the fixed train, not one SSH exchange per delta.
  // Include the trigger transit and producer lag in every marker observation.
  const clock = performance.now();
  let failed = await host.emit(s.engine).then(() => false, () => true);
  for (const [i, index] of streamMarkers.entries()) {
    const observer = n.stream[i]!;
    const release = clock + index * 10;
    await wait(Math.max(0, Math.ceil(release - performance.now())));
    observer.startAt(release);
    const end = release+3600;
    try {
      const budget = end-performance.now();
      if (failed || budget<=0) throw new Error('marker already missed');
      await visibleText(scroller(page),streamText(start,index),text.slice(0,(index+1)*16),budget);
      if (!liveMarker(clock,index,performance.now())) throw new Error('marker expired');
      observer.mark('latest');
      observer.effect('observed',16);
    } catch {
      observer.violate('gap');
      observer.fail();
    }
  }
  if (!failed) {
    try {
      await until(async () => !(await state(n, s)).turn);
      await visibleText(scroller(page), streamText(start,5359), text);
      failed = await scroller(page).locator('.transcript-answer').last().evaluate((node, expected) => node.textContent !== expected, text);
    } catch { failed = true; }
  }
  if (failed) for (const observer of n.stream) observer.violate('text-loss');
  return Promise.all(n.stream.map(o => delivered(n, s, s.launch, o)));
}

type Wake = {machines:{ref:string;local:boolean;name:string}[];feeds:string[];prior:Map<Element,string>};
type WakeWindow = {__rwWake:Wake};

// Capture identities before wake. Link health and an old grey partition
// cannot stand in for a newly reported attention feed.
export async function armWake(n:Native) {
  await n.app.page.evaluate(async()=>{
    const roster = await window.maws.invoke('machines.list',undefined);
    if (!roster.ok) throw new Error('wake roster missing');
    const prior = new Map(Array.from(document.querySelectorAll('[role=status]'),el=>[el,el.textContent??''] as const));
    const wake:Wake = {machines:roster.value.machines,feeds:[],prior};
    (window as unknown as WakeWindow).__rwWake = wake;
    window.maws.on('remote.attention',({machine,greyed})=>{
      wake.feeds = wake.feeds.filter(ref=>ref!==machine);
      if (!greyed) wake.feeds.push(machine);
    });
    window.maws.on('laneA.changed',({state},machine)=>{
      if (machine && state?.bridge==='live' && !wake.feeds.includes(machine)) wake.feeds.push(machine);
    });
  });
}

export async function wakeCoverage(n:Native) {
  const page = n.app.page;
  const target = n.scene?.b.ref??null;
  const silent = n.scene?.silent??null;
  const status = page.getByRole('status');
  const {machines,results} = await page.evaluate(async({lane,remote})=>{
    const wake = (window as unknown as WakeWindow).__rwWake;
    const local = wake.machines.find(m=>m.local);
    const notice = (id:string) => Array.from(document.querySelectorAll('[data-region="sidebar"] [data-place="attention"]')).some(row=>row.getAttribute('data-menu')==='session:'+local?.ref+'/'+id);
    const feed = lane==='A' ? await window.maws.invoke('laneA.list',undefined) : await window.maws.invoke('attention.list',undefined);
    const results = wake.feeds.slice();
    if (local && feed.ok && (remote || (Array.isArray(feed.value) ?
      feed.value.some(item=>item.state==='pending' && notice(item.appSessionId)) :
      feed.value.states.some(state=>state.pending.length && notice(state.appSessionId))))) results.push(local.ref);
    return {machines:wake.machines,results};
  },{lane:n.cell.scene.owner,remote:!!target});
  if (!target) return feedCoverage(machines,null,null,results,null);
  if (!silent || !feedCoverage(machines,target,silent,results,silent)) return false;
  for (const machine of machines) {
    const match = status.filter({hasText:machine.ref===silent ? /missing|not checked|not reported|unreachable/i :
      /reported|checked|up to date|nothing pending|needs you/i});
    const uniqueName = !!machine.name && machines.filter(m=>m.name===machine.name).length===1;
    const index = await match.evaluateAll((elements,{ref,name,missing})=>elements.findIndex(el=>{
      const text = el.textContent??'';
      if (!missing && /missing|not checked|not reported|unreachable/i.test(text)) return false;
      const prior = (window as unknown as WakeWindow).__rwWake.prior;
      const words = text.split(/[^a-zA-Z0-9_-]+/);
      const identity = el.getAttribute('data-machine') ?? el.getAttribute('data-machine-ref');
      return prior.get(el)!==text && (identity ? identity===ref : words.includes(ref) || (!!name && words.includes(name)));
    }),{ref:machine.ref,name:uniqueName ? machine.name : '',missing:machine.ref===silent});
    if (index<0) return false;
    await painted(match.nth(index));
  }
  return true;
}
