// The ten sessions a journey's window has open beside its subject (session tabs, 2026-12-22). This build shows each in
// its own space and follows the shown one and the eight shown last; an older build under the same journeys keeps all ten
// in one strip, where a press on a tab goes to a session and closing the tab lets go of it.
import { expect } from '@playwright/test';
import { oneStrip } from '../chat';
import { activeMainTab, mainTabById, mainTabs } from '../shell';
import { sessionRow } from './app-session';
import type { Native } from './native';

type Seat = {id:string;address:string;lane:'A'|'B'};
const seats = new WeakMap<Native,Seat[]>();
export const OPEN = 10;
const within = {timeout:60_000,intervals:[10,20,50]};
const strip = (n:Native) => mainTabs(n.app.page).locator('[role="tab"][data-tab-id^="session:"]');

export async function openWarm(n:Native,s:Omit<Seat,'lane'>,lane:Seat['lane']) {
  const modifiers:'Meta'[] = await oneStrip(n.app.page) ? ['Meta'] : [];
  await (await sessionRow(n,s,lane)).click({modifiers});
  await expect(activeMainTab(n.app.page)).toHaveAttribute('data-tab-id','session:'+s.address,within);
  seats.set(n,[...seats.get(n)??[],{id:s.id,address:s.address,lane}]);
}

export async function warmed(n:Native) {
  if (await oneStrip(n.app.page)) return expect(strip(n)).toHaveCount(OPEN);
  await expect.poll(()=>n.app.page.evaluate(async()=>{
    const r = await window.maws.invoke('layout.get',{key:'spaces'});
    return r.ok ? (r.value.value as {recent:string[]}|null)?.recent.slice(0,10)??[] : [];
  }),within).toEqual((seats.get(n)??[]).map(s=>s.address).reverse());
  expect(seats.get(n)).toHaveLength(OPEN);
}

async function show(n:Native,s:Seat) {
  await (await sessionRow(n,s,s.lane)).click();
  await expect(activeMainTab(n.app.page)).toHaveAttribute('data-tab-id','session:'+s.address,within);
}
const others = (n:Native,address:string) => (seats.get(n)??[]).filter(s=>s.address!==address).reverse();

// Another open session shown, `s` still open behind it.
export async function goAside(n:Native,s:{address:string}) {
  if (!await oneStrip(n.app.page)) {
    const other = others(n,s.address)[0];
    if (!other) throw new Error('no other open session');
    return show(n,other);
  }
  await strip(n).and(n.app.page.locator('[aria-selected=false]')).first().click();
  if (await strip(n).count()!==OPEN) throw new Error('switch lost the warm tab roster');
}

// `s` no longer open: its tab closed, or, where its chat has no way to close, nine others shown since.
export async function letGo(n:Native,s:{address:string}) {
  const {page} = n.app;
  if (await oneStrip(page)) {
    const tab = mainTabById(page,'session:'+s.address);
    await tab.click({button:'middle'});
    await tab.waitFor({state:'detached'});
    return;
  }
  const since = others(n,s.address).slice(0,9);
  if (since.length<9) throw new Error('too few other sessions to let one go');
  for (const other of since) await show(n,other);
}
