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
async function auditWindow(page:Page, ordinal:number, last:number) {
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

export async function openTerminal(n:Native) {
  const session = await n.producer.terminal(n.ordinal,'small');
  const s = await target(n,session,32);
  await (await row(n,s)).click();
  await interactive(n.app.page,s);
  await tail(n.app.page,text(n.ordinal,31));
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
  const session = kind === 'open' ? await n.producer.peer(n.ordinal) :
    await n.producer.terminal(n.ordinal,large?'long':'small');
  const s = await target(n,session,large?32768:32);
  if (kind.startsWith('cold-') || kind === 'open') return cold(n,s,hold);
  await (await row(n,s)).click();
  await interactive(n.app.page,s);
  await tail(n.app.page,text(n.ordinal,s.size-1));
  if (kind === 'send' || kind === 'lost-reply') return enter(n,s,kind==='lost-reply');
  throw new Error('unexpected terminal scenario');
}
