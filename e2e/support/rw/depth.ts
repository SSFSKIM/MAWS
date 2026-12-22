import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator } from '@playwright/test';
import { addressOf } from '../../../src/shared/machine/address';
import { addressed, localRef } from '../address';
import { row as sessionRow, until } from './app-session';
import type { Executor } from '../../../test/support/rw/observation';
import { absenceProof, checkout, depthExecutor, depthProbe } from '../../../test/support/rw/depth';
import { depthHost, type DepthRequest, type DepthReply } from '../../../test/support/rw/depth-paired';
import { oneStrip } from '../chat';
import { activeMainTab, mainTab, openSurface, surface, surfaceRow } from '../shell';
import { menu } from '../menu';
import { projectLine, projectRow, showProjectList } from '../sidebar';
import { armDepth } from '../../../test/support/rw/depth-preload';
import { CapabilityMissing, painted, type Native } from './native';
import { upload, uploadBytes } from './route';
import { echo, preview } from './depth-views';

export { prepareDepth as depthHost } from '../../../test/support/rw/depth-paired';
export type Depth = Native & {depth(command:DepthRequest):Promise<DepthReply>};

async function withDepth<T>(n:Native, run:(subject:Depth)=>Promise<T>) {
  const local = n.depth ? null : depthHost({...n,claudeConfigDir:n.host.claudeConfigDir});
  const depth = async (command:DepthRequest) => {
    const answer = await (n.depth ?? local!.depth)(command);
    if (answer.barrier !== n.barrier) throw new Error('unmatched host barrier');
    return answer;
  };
  try { return await run({...n,depth}); }
  finally { await local?.close(); }
}

export function createBrowserSession(n:Native) { return withDepth(n,createBrowser); }

async function createBrowser(n:Depth):Promise<string> {
  const {host,cwd,scene,app:{page},project} = n;
  await host.request('machineSettings.set',{patch:{gateway:{defaultRoute:'direct'}}});
  const added = await host.request<{id:string}>('session.projects.add',{directory:cwd});
  const {appSessionId:id} = await host.request<{appSessionId:string}>('session.create',{
    projectId:added.id,location:{kind:'directory',path:cwd},
  });
  await n.depth({op:'bind',session:id});
  const started = await host.request<{status:string}>('session.start',{
    appSessionId:id,message:{content:'browser',display:'browser'},options:{gateway:'direct'},
  });
  if (started.status !== 'starting') throw new Error('agent browser session unavailable');
  let engine = '';
  await until(async ()=>{
    const state = await host.request<{engineSessionId:string|null;process:string;turn:unknown}>('session.status',{appSessionId:id});
    engine = state.engineSessionId ?? '';
    return engine !== '' && state.process === 'ready' && state.turn === null && !!(await n.depth({op:'ready'})).ready;
  },60_000);
  if (scene) await scene.sminos.list({app:id,engine,project,cwd,owners:[scene.member],title:'Browser'});
  const address = scene ? addressOf(scene.b.ref,id) : await addressed(page,id);
  await (await sessionRow(n,{id,engine,address,launch:'',ordinal:n.ordinal,size:0})).click();
  return id;
}

async function probe(n:Depth,kind:string) {
  const {cell, app:{app,page}, scene, session} = n;
  if (!cell.absenceEligible) return;
  const standalone = cell.scene.owner === 'folder';
  const api = await n.depth({op:'report'});
  const cwd = standalone ? (await n.depth({op:'folder'})).folder : n.cwd;
  if (!cwd || (standalone && cwd!==join(n.cwd,'rw-folder-'+n.ordinal)))
    throw new Error('missing isolated workspace');
  if (standalone && api.workspace!==false)
    throw new Error('new folder API needs verified '+kind+' coverage');
  if (standalone && kind==='chat' && !scene) return cwd;
  if (standalone && kind.startsWith('terminal')) await n.depth({op:'echo'});
  const probe = depthProbe(kind,cwd,n.ordinal,standalone ? undefined : session);
  if (standalone && probe.name==='browser.tabs.open') {
    const {url} = await n.depth({op:'preview'});
    if (!url || !/^http:\/\/127\.0\.0\.1:\d{1,5}\/[a-f0-9]{12}\/$/.test(url))
      throw new Error('invalid preview probe');
    probe.input.url = url;
  }
  const reply = await page.evaluate(async ({machine,id,member,standalone,probe}) => {
    if (!standalone) {
      const listing = await window.maws.invoke('org.rows',undefined);
      if (!member || !listing.ok || !listing.value.rows.some(row =>
        row.machine === machine && row.session === id && row.lane === 'A' && row.owners.includes(member)))
        throw new Error('probe needs an owned, listed A checkout');
    }
    const target = probe.session ? {machine,session:probe.session} : machine;
    const answer = await window.maws.invoke(probe.name,probe.input as never,target as never);
    if (!answer.ok) return {ok:false,error:answer.error};
    if (probe.name==='files.watch') {
      const off = await window.maws.invoke('files.unwatch',probe.input as never,machine);
      if (!off.ok) throw new Error('could not remove probe watch');
    }
    return {ok:true};
  },{machine:scene?.b.ref,id:session,member:scene?.member,standalone,probe});
  if (api.workspace===false && absenceProof(probe,reply)) throw new CapabilityMissing();
  if (!standalone) {
    if (!reply.ok && !api.workspace) throw new Error('inconclusive A checkout probe: '+kind);
    return;
  }
  if (!scene && kind==='diff' && reply.ok && api.workspace===false) {
    // A local path-only Git RPC exists. The reference Review surface, in
    // contrast, is explicitly disabled where no session is shown: on a
    // tab without one in an older build's strip, else in the home space.
    if (!await oneStrip(page)) {
      await until(()=>page.evaluate(async()=>{
        const held = await window.maws.invoke('layout.get',{key:'spaces'});
        if (!held.ok || !held.value.value) return false;
        const value = {...held.value.value as object,shown:null,recent:[]};
        return (await window.maws.invoke('layout.set',{key:'spaces',value})).ok;
      }));
      await page.reload();
      await page.locator('[data-region="main"]').waitFor();
    }
    await menu(app,'diagnostics.open');
    await until(async()=>await mainTab(page,'Diagnostics').getAttribute('aria-selected')==='true');
    let review = surfaceRow(page).getByRole('button',{name:'Review',exact:true});
    if (!await review.count()) {
      await surfaceRow(page).getByRole('button',{name:'More surfaces',exact:true}).click();
      review = page.getByRole('menuitem',{name:'Review',exact:true});
    }
    await painted(review);
    if (await review.isDisabled()) throw new CapabilityMissing();
  }
  // The old per-session UI cannot drive an independently authorized X7
  // resource. Do not invent a session, or call a new API an old absence.
  throw new Error('standalone '+kind+' needs a verified folder action and host witness');
}

async function folderChat(n:Depth,cwd:string) {
  const {app:{page},observe:o} = n;
  const project = await n.host.request<{id:string;name:string;directory:string}>('session.projects.add',{directory:cwd});
  if (project.directory!==cwd) throw new Error('wrong chat project');
  const ref = await localRef(page);
  await showProjectList(page);
  const target = projectRow(page,project.name);
  await projectLine(target).hover();
  const button = target.getByRole('button',{name:'New chat in '+project.name,exact:true});
  await painted(button);
  const previous = await activeMainTab(page).getAttribute('data-tab-id');
  armDepth(n.scratch,{project:project.id,cwd,ordinal:n.ordinal});
  o.start();
  await button.click();
  await until(async()=>{
    const tab = await activeMainTab(page).getAttribute('data-tab-id');
    return !!tab && tab!==previous && tab.startsWith('session:'+ref+'/');
  });
  const tab = await activeMainTab(page).getAttribute('data-tab-id');
  const address = tab!.slice('session:'.length);
  const composer = page.locator('[data-region="main"] [data-composer='+JSON.stringify(address)+']');
  await Promise.all([
    painted(composer.getByRole('button',{name:'Project '+project.name,exact:true})),
    painted(composer.getByRole('textbox',{name:'Message',exact:true})),
  ]);
  signal(n);
  const {evidence} = await n.depth({op:'report'});
  if (!evidence?.created || addressOf(ref,evidence.created)!==address) {
    o.violate('wrong-target');
    o.fail();
  }
}

function signal(n:Native) {
  n.observe.mark(n.cell.scene.marks[0]!);
  n.observe.effect(n.cell.scene.effect,n.cell.scene.bytes);
}

const row = (n:Native, path:string) => surface(n.app.page,'files')
  .locator('[role="treeitem"][data-kind][data-path='+JSON.stringify(path)+']');

async function expand(item:Locator) {
  await item.waitFor({state:'visible'});
  if (await item.getAttribute('aria-expanded') !== 'true') await item.click();
}

async function workspace(n:Depth, kind:string) {
  const {app:{page},cwd,ordinal,observe:o} = n;
  const f = checkout(cwd,ordinal);
  const begin = async () => {
    await n.depth({op:'arm',session:n.session});
    o.start();
  };
  const lines = f.body.slice(0,4096).trimEnd().split('\n');
  if (kind === 'diff') {
    await begin();
    await openSurface(page,'Review');
    const block = surface(page,'review').locator('[data-review-file="'+f.names[1]+'"] [data-review-block]');
    await page.waitForFunction(({selector,lines}) => {
      const text = document.querySelector(selector)?.textContent;
      return text && lines.every(line=>text.includes(line));
    },{selector:'[data-review-file="'+f.names[1]+'"] [data-review-block]',lines});
    await painted(block.locator('tr').filter({hasText:lines[0]!}).first());
    signal(n);
    return;
  }
  if (kind === 'browse') await begin();
  await openSurface(page,'Files');
  await expand(row(n,cwd));
  const item = row(n,f.file);
  if (kind === 'browse') {
    // The list is virtual. Require the first useful paint, then actually traverse
    // it, auditing all 128 names without charging scrolling against first paint.
    await painted(item);
    signal(n);
    const remaining = new Set(f.names.map(name => join(cwd,name)));
    const tree = surface(page,'files').locator('[role="tree"]');
    await item.hover();
    for (let i=0;i<128 && remaining.size;i++) {
      const paths = await tree.locator('[data-kind="file"]').evaluateAll(rows=>rows.map(node=>node.getAttribute('data-path')!));
      for (const path of paths) remaining.delete(path);
      if (remaining.size) {
        await page.mouse.wheel(0,140);
        await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
      }
    }
    if (remaining.size) o.violate('gap');
    return;
  }
  await item.waitFor({state:'visible'});
  if (kind === 'file') await begin();
  await item.click();
  const viewer = page.locator('[data-file-viewer][data-path='+JSON.stringify(f.file)+']');
  const line = viewer.locator('.cm-content .cm-line').first();
  await painted(line.filter({hasText:lines[0]!}));
  if (kind === 'file') {
    const correct = await viewer.locator('.cm-content .cm-line').evaluateAll((els,expected)=>
      expected.every((s,i)=>els[i]?.textContent === s),lines);
    if (!correct) { o.mark('partial'); return; }
    signal(n);
    return;
  }
  if (kind === 'watch') {
    await begin();
    await n.depth({op:'change'});
    await painted(line.filter({hasText:f.rival.slice(0,255)}));
    signal(n);
    return;
  }
  await line.click({position:{x:3,y:4}});
  await page.keyboard.press('Home');
  await page.keyboard.press('x');
  await painted(line.filter({hasText:'x'+lines[0]!}));
  const race = kind === 'save-race';
  // Both orders: conflict already noticed before pressing Save, or a writer
  // winning only after the service received the save (depth-service).
  if (race && ordinal === 0) {
    await n.depth({op:'change'});
    await painted(viewer.locator('[data-theirs-notice="notice"]'));
  }
  const save = viewer.locator('[data-editor-controls]').getByRole('button',{name:'Save',exact:true});
  await save.waitFor({state:'visible'});
  await begin();
  await save.click();
  if (race) {
    await painted(viewer.locator('[data-theirs-notice="merge"]'));
    if (await viewer.getAttribute('data-dirty') !== 'true' ||
      !await viewer.locator('.cm-line').filter({hasText:'x'+lines[0]!}).count()) o.violate('lost-draft');
  } else {
    await painted(page.locator('[data-file-viewer][data-dirty="false"][data-path='+JSON.stringify(f.file)+']'));
  }
  signal(n);
}

async function transfer(n:Depth) {
  const {app:{page},scratch,cwd,session,ordinal,observe:o} = n;
  const bytes = uploadBytes(ordinal);
  const directory = join(cwd,'.claude','desk-uploads',session);
  const arm = () => n.depth({op:'arm',session});
  if (n.scene) {
    const file = join(scratch,'transfer.txt');
    writeFileSync(file,bytes,{flag:'wx'});
    const main = page.locator('[data-region="main"]');
    const editor = main.getByRole('textbox',{name:'Message',exact:true});
    await editor.click();
    const box = (await editor.boundingBox())!;
    const cdp = await page.context().newCDPSession(page);
    try {
      const drop = {x:box.x+5,y:box.y+5,data:{items:[],files:[file],dragOperationsMask:1}};
      await arm();
      o.start();
      for (const type of ['dragEnter','dragOver','drop'] as const) await cdp.send('Input.dispatchDragEvent',{...drop,type});
    } finally { await cdp.detach(); }
    await painted(main.getByRole('list',{name:'attachments'}).getByText('transfer.txt'));
    o.mark('progress');
    await editor.click();
    const marker = 'transfer-'+ordinal;
    await page.keyboard.type(marker);
    await page.keyboard.press('Enter');
    await painted(main.locator('[data-kind="user"]:visible').filter({hasText:marker}).first());
  } else {
    // A local drop is a mention, not a transfer. The local control calls the
    // same files.upload service and reads the resulting file in the native tree.
    await openSurface(page,'Files');
    await arm();
    o.start();
    await upload({page,session,directory:cwd,ordinal});
    o.mark('callback');
  }
  if (!n.scene) {
    const {file} = await n.depth({op:'report'});
    if (!file) return;
    for (const at of [cwd,join(cwd,'.claude'),join(cwd,'.claude','desk-uploads'),directory]) await expand(row(n,at));
    await painted(row(n,join(directory,file)));
  }
  signal(n);
}

export function runDepth(n:Native) { return withDepth(n,run); }

async function run(n:Depth):Promise<Executor> {
  const {cell,barrier} = n;
  const kind = cell.scene.id.split('/')[1]!;
  if (cell.scene.owner!=='folder' && cell.protocol==='workspace' && !kind.startsWith('terminal'))
    await n.depth({op:'seed'});
  const folder = await probe(n,kind);
  try {
    if (folder) await folderChat(n,folder);
    else if (kind.startsWith('terminal')) await echo(n);
    else if (cell.protocol === 'forward' || cell.protocol === 'agent-browser') await preview(n);
    else if (kind === 'upload') await transfer(n);
    else await workspace(n,kind);
  } catch (error) {
    // Failure after release is an attempt. A missing setup or independent
    // witness is not a benchmark observation.
    if (!n.observe.started) throw error;
    n.observe.fail();
    if (kind === 'browse') n.observe.violate('gap');
  }
  n.observe.stop();
  const {evidence:w} = await n.depth({op:'report'});
  if (!w) throw new Error('missing depth witness');
  if (w.violation) n.observe.violate(w.violation);
  return depthExecutor(cell,barrier,w);
}
