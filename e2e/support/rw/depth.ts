import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator } from '@playwright/test';
import { addressOf } from '../../../src/shared/machine/address';
import { addressed } from '../address';
import { row as sessionRow, until } from './app-session';
import type { Executor } from '../../../test/support/rw/observation';
import { checkout, depthExecutor } from '../../../test/support/rw/depth';
import { depthHost, type DepthRequest, type DepthReply } from '../../../test/support/rw/depth-paired';
import { openSurface, surface } from '../shell';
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

async function probe(n:Depth) {
  const {cell, app:{page}, scene, session} = n;
  if (!cell.absenceEligible) return;
  const folder = cell.scene.owner === 'folder';
  const api = await n.depth({op:'report'});
  if (api.workspace) return;
  // Never read a lane B checkout as an analogue. The reference endpoint places
  // files.list and Git checkout reads exclusively on B. Require the refusal on
  // the *listed, owned* A engine, not merely a disabled button or a timeout.
  const missing = await page.evaluate(async ({machine,id,member,folder,diff,cwd}) => {
    if (!folder) {
      const listing = await window.maws.invoke('org.rows',undefined);
      if (!member || !listing.ok || !listing.value.rows.some(row =>
        row.machine === machine && row.session === id && row.lane === 'A' && row.owners.includes(member))) return false;
    }
    const reply = diff && !folder
      ? await window.maws.invoke('git.diff',{directory:cwd,scope:'all'}, {machine,session:id} as never)
      : await window.maws.invoke('files.list', (folder ? {} : {appSessionId:id}) as never, machine);
    if (reply.ok) return false;
    if (folder) return reply.error.code === 'invalid_input' &&
      JSON.stringify(reply.error.issues).includes('appSessionId');
    const refusal = (reply.error.issues as {refusal?:string})?.refusal;
    return refusal === 'not-offered' || refusal === 'grade' || refusal === 'no-target';
  },{machine:scene?.b.ref,id:session,member:scene?.member,folder,diff:cell.scene.id.endsWith('/diff'),cwd:n.cwd});
  if (missing) throw new CapabilityMissing();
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
  await n.depth({op:'seed'});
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
  await probe(n);
  if (cell.scene.owner === 'folder') throw new Error('unrecognized standalone workspace API');
  try {
    if (kind.startsWith('terminal')) await echo(n);
    else if (cell.protocol === 'forward' || cell.protocol === 'agent-browser') await preview(n);
    else if (kind === 'upload') await transfer(n);
    else await workspace(n,kind);
  } catch (error) {
    // Failure after release is an attempt. A missing setup or independent
    // witness is not a benchmark observation.
    try { n.observe.elapsed(); } catch { throw error; }
    if (kind === 'browse') n.observe.violate('gap');
  }
  const {evidence:w} = await n.depth({op:'report'});
  if (!w) throw new Error('missing depth witness');
  if (w.violation) n.observe.violate(w.violation);
  return depthExecutor(cell,barrier,w);
}
