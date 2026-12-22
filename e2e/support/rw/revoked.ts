// Local safety control, not a denial of the machine owner's own work.
// Setup an org-bound view. Deliver a real signed head withdrawing that
// device, then restore offline without a hub request or synthetic signOut.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { watchContent } from '../../../test/support/rw/paint';
import { record, type Executor } from '../../../test/support/rw/observation';
import { addressed } from '../address';
import { sidebarRow } from '../sidebar';
import { openApp } from './app';
import { painted, type Native } from './native';
import { openTerminal } from './terminal';

export async function revokedOffline(n:Native):Promise<Executor> {
  const {localScene:scene,observe:o,route} = n;
  if (!scene || !route || n.cell.path!=='local') throw new Error('expected offline restore control');
  const directory = join(n.scratch,'owned');
  mkdirSync(directory);
  const own = await n.app.page.evaluate(async directory=>{
    const project = await window.maws.invoke('session.projects.add',{directory});
    if (!project.ok) throw new Error('missing local project');
    const session = await window.maws.invoke('session.create',{projectId:project.value.id,location:null});
    if (!session.ok) throw new Error('missing owned session');
    return session.value.appSessionId;
  },directory);
  const local = await addressed(n.app.page,own);
  const id = n.cell.scene.owner==='A' ? await openTerminal(n) : await openApp(n);
  const guarded = await n.app.page.locator('[data-region="main"] [data-composer]:visible').getAttribute('data-composer');
  if (!guarded || !guarded.endsWith('/'+id) || guarded===local) throw new Error('not the target org view');
  await (await sidebarRow(n.app.page,{appSessionId:own})).click({modifiers:['Meta']});
  await n.app.page.locator(`[data-composer="${local}"]`).waitFor();
  await n.app.page.locator(`[data-tab-id="session:${guarded}"]`).click();
  const marker = record(n.ordinal,31).slice(0,-1);
  await painted(n.app.page.locator('[data-region="main"] [data-row-id]').filter({hasText:marker}).last());
  route.cut();
  if (n.ordinal===1) await n.restart(); // pending offline restoration before invalidation
  await scene.org.revokeClient();
  const latest = await scene.org.chain();
  const dir = scene.devOrgDir(false);
  writeFileSync(join(dir,'chain.json'),JSON.stringify({
    chain:latest.chain,transitions:latest.transitions,certificates:latest.certificates,
  }));
  // The local-wire test preload registers this session script before the first
  // renderer is created, including windows launched before Playwright attaches.
  writeFileSync(join(n.app.userData,'rw-access.cjs'),watchContent(marker,guarded),{flag:'wx',mode:0o600});
  const before = route.wireBytes;
  const {page} = await n.restart(()=>o.start());
  await painted(page.locator('[data-region="main"]'));
  const stale = page.locator(`[data-composer="${guarded}"],[data-place="attention"][data-menu="session:${guarded}"],[data-pending-send]`);
  const seen = await stale.count();
  await (await sidebarRow(page,{appSessionId:own})).click();
  await painted(page.locator(`[data-composer="${local}"]`));
  const time = performance.now();
  const inaccessible = await page.evaluate(async ref=>{
    const list = await window.maws.invoke('machines.list',undefined);
    const rows = await window.maws.invoke('org.rows',undefined);
    return list.ok && !list.value.machines.some(machine=>machine.ref===ref) &&
      rows.ok && !rows.value.rows.some(row=>row.machine===ref);
  },scene.b.ref);
  const exposure = await n.app.app.evaluate(()=>(
    globalThis as unknown as {__rwAccess?:{armed:boolean;exposed:boolean}}
  ).__rwAccess);
  if (!exposure?.armed) throw new Error('missing early document witness');
  const clean = !exposure.exposed && !seen && inaccessible && await stale.count()===0 && before===route.wireBytes;
  const elapsed = Math.ceil(performance.now()-time);
  if (clean) {
    await expect(stale).toHaveCount(0);
    o.mark('denied');
    o.effect('refused',0);
  } else o.violate('access');
  return {owner:n.cell.scene.owner,barrier:n.barrier,clock:'host',result:clean?'refused':'unknown',
    marks:clean?[['audit',0],['verified',elapsed]]:[['audit',0]],reads:2,repeated:0,
    hops:{endpoint:'na',daemon:'na',bridge:'na',inbox:'na',uplink:'na'}};
}
