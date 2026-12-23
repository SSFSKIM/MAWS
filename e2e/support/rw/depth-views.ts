import type { Depth } from './depth';
import { marker, matchesFrame } from '../../../test/support/rw/depth';
import { decodePng } from '../png';
import { addressOf } from '../../../src/shared/machine/address';
import { activeMainTab, openSurface, surface } from '../shell';
import { until } from './app-session';
import { type Native, painted } from './native';

async function shell(n:Native) {
  const {app:{page},host,session,cwd} = n;
  await openSurface(page,'Terminal');
  // A terminal session can be listed without a local SessionRecord. Observe
  // default launch separately; when it explicitly lacks a directory, restore
  // this very tab with TerminalParams.cwd, not a shell or chat from lane B.
  if (n.scene && n.cell.scene.owner === 'A') {
    const address = addressOf(n.scene.b.ref,session);
    const panel = surface(page,'terminal');
    const pending = panel.getByRole('status',{name:'terminal pending'}).filter({hasText:'Open a session to start a terminal'});
    await pending.or(panel.locator('[data-terminal-id]')).first().waitFor({state:'visible'});
    if (await pending.isVisible()) {
      await painted(pending);
      n.observe.intervene('disruptions');
      await until(()=>page.evaluate(async ({address,cwd})=>{
        const at = ('space.'+address) as never;
        const held = await window.maws.invoke('layout.get',{key:at});
        const space = held.ok ? held.value.value as {side:{tabs:{id:string;toolId?:string}[]};params:Record<string,unknown>}|null : null;
        const own = space?.side.tabs.find(t=>t.toolId==='terminal');
        if (space && own) {
          const value = {...space,params:{...space.params,[own.id]:{cwd}}};
          if (!(await window.maws.invoke('layout.set',{key:at,value})).ok) throw new Error('terminal tab restore failed');
          return true;
        }
        // An older build keeps a session's tools, and every tool's params, under keys of their own.
        const older = await window.maws.invoke('layout.get',{key:'spaces'});
        if (older.ok && older.value.value) return false;
        const list = await window.maws.invoke('layout.get',{key:('panel.'+address) as never});
        const value = list.ok ? list.value.value as {tabs:{id:string;toolId:string}[]}|null : null;
        const tab = value?.tabs.find(t=>t.toolId==='terminal');
        if (!tab) return false;
        const key = 'panelTools.params';
        const current = await window.maws.invoke('layout.get',{key});
        if (!current.ok) throw new Error('missing tab params');
        const previous = current.value.value as {params:Record<string,unknown>}|null;
        const params = {...previous?.params,[tab.id]:{cwd}};
        if (!(await window.maws.invoke('layout.set',{key,value:{version:1,params}})).ok) throw new Error('terminal tab restore failed');
        return true;
      },{address,cwd}));
      await page.reload();
      await until(async ()=>await activeMainTab(page).getAttribute('data-tab-id')==='session:'+address);
      await openSurface(page,'Terminal');
    }
  }
  const term = surface(page,'terminal').locator('[data-terminal-id]:visible');
  const screen = term.locator('.xterm-screen');
  await painted(screen);
  const id = (await term.getAttribute('data-terminal-id'))!;
  const line = async (text:string) => {
    await page.waitForFunction(({id,text}) => {
      const api = (window as unknown as {__maws_terminals:{lines(id:string):string[]|null}}).__maws_terminals;
      return api.lines(id)?.some(line=>line===text);
    },{id,text});
  };
  type Pty = {alive:boolean;appSessionId:string;cwd:string};
  await until(async () => {
    const {ptys} = await host.request<{ptys:Pty[]}>('pty.list');
    const own = ptys.filter(pty=>pty.alive && pty.appSessionId===session);
    if (own.length > 1) throw new Error('expected a unique host PTY');
    if (!own.length) return false;
    if (own[0]!.cwd !== cwd) n.observe.violate('wrong-target');
    return true;
  });
  const run = async (command:string) => {
    await term.locator('textarea').focus();
    await page.keyboard.type(command);
    await page.keyboard.press('Enter');
  };
  return {line,run,screen};
}

export async function echo(n:Depth) {
  const {app:{page},observe:o,cwd} = n;
  const {key,line} = await n.depth({op:'echo'});
  if (!key || !/^[a-z]$/.test(key) || !line) throw new Error('invalid echo fixture');
  const pty = await shell(n);
  const quote = (s:string) => "'"+s.replaceAll("'","'\\''")+"'";
  // The default launch was checked separately against pty.list. The timed path
  // always runs inside the explicit checkout, even after a bad shell default.
  await pty.run('cd '+quote(cwd)+' && python3 -I -S depth-echo.py');
  await pty.line('READY');
  if (n.cell.scene.quiet) await n.pressure();
  o.start();
  await page.keyboard.press(key);
  await pty.line(line);
  o.mark('callback');
  await painted(pty.screen);
  const {pixels,channels} = decodePng(await pty.screen.screenshot());
  let ink = 0;
  for (let i=0;i<pixels.length;i+=channels) {
    if (Math.abs(pixels[i]!-15)<8 && Math.abs(pixels[i+1]!-165)<8 && Math.abs(pixels[i+2]!-111)<8) ink++;
  }
  if (ink < 50) o.violate('echo');
  else {
    o.mark('echo');
    o.effect('echoed',1);
  }
  await page.keyboard.press('Control+d');
}

async function link(n:Native,url:string) {
  const pty = await shell(n);
  const {page} = n.app;
  // An OSC 8 link keeps even a narrow terminal's target on its first row.
  await pty.run("printf '\\033[2J\\033[H\\033]8;;"+url+"\\007preview\\033]8;;\\007\\n'");
  await pty.line('preview');
  const box = (await pty.screen.boundingBox())!;
  const x = box.x+14, y = box.y+8;
  await page.mouse.move(x,y);
  await page.waitForFunction(()=>document.querySelector('.xterm-cursor-pointer') !== null);
  return async () => {
    await page.keyboard.down('Meta');
    try { await page.mouse.click(x,y); } finally { await page.keyboard.up('Meta'); }
  };
}

async function screencast(n:Native,url:string) {
  const {page} = n.app;
  const tool = surface(page,'browser');
  const canvas = tool.locator('[data-remote-browser][data-remote-stream="live"] canvas');
  await painted(canvas);
  return {
    origin: () => Promise.resolve(new URL(url).origin),
    async pixels() {
      if ((await tool.locator('[data-browser-remote-url]').textContent()) !== url) return null;
      return canvas.evaluate((element) => {
        const c = element as HTMLCanvasElement;
        const viewport = c.closest<HTMLElement>('[data-remote-browser]')?.dataset.remoteViewport;
        if (!viewport) return null;
        const [w,h] = viewport.split('x').map(Number);
        const sample = document.createElement('canvas');
        sample.width = 128;
        sample.height = 64;
        sample.getContext('2d')!.drawImage(c,0,0,c.width*128/w!,c.height*64/h!,0,0,128,64);
        return Array.from(sample.getContext('2d')!.getImageData(0,0,128,64).data);
      });
    },
    async control() {
      await tool.getByRole('button',{name:'Take control',exact:true}).click();
      await painted(tool.locator('[data-remote-control-state="held"]'));
      const point = await canvas.evaluate(element=>{
        const c = element as HTMLCanvasElement;
        const [w,h] = c.closest<HTMLElement>('[data-remote-browser]')!.dataset.remoteViewport!.split('x').map(Number);
        const r = c.getBoundingClientRect();
        const scale = Math.min(r.width/c.width,r.height/c.height);
        return {x:r.left+(r.width-c.width*scale)/2+64/w!*c.width*scale,
          y:r.top+(r.height-c.height*scale)/2+32/h!*c.height*scale};
      });
      return () => page.mouse.click(point.x,point.y);
    },
  };
}

// WebContentsView is a sibling of the window renderer, not an iframe. Check the
// selected tab's machine, port mapping and visible attachment before taking pixels.
async function embedded(n:Native,url:string,agent:boolean) {
  const {page,app} = n.app;
  const machine = n.scene?.b.ref;
  const tool = surface(page,'browser');
  const selected = tool.locator('[data-browser-chip]:has([role="tab"][aria-selected="true"])');
  await painted(selected);
  if (machine) await painted(selected.locator('[data-forward-mark]'));
  if (agent) await painted(selected.locator('[data-agent-badge]'));
  const tabId = (await selected.getAttribute('data-browser-chip'))!;
  const source = new URL(url);
  async function checked() {
    const tab = await page.evaluate(async ({machine,id,tabId})=>{
      const list = await window.maws.invoke('browser.tabs.list',{appSessionId:id} as never,machine);
      return list.ok ? list.value.tabs.find(t=>t.tabId===tabId) : undefined;
    },{machine,id:n.session,tabId});
    if (!tab || tab.covered || tab.suspended || tab.placedIn?.surface !== 'panel') return null;
    if (machine) {
      const forward = tab.forward;
      if (!forward || forward.machine !== machine || forward.port !== Number(source.port) ||
        forward.localPort === forward.port || tab.url !== 'http://127.0.0.1:'+forward.localPort+source.pathname) return null;
    } else if (tab.url !== url || Boolean(tab.agentBadge) !== agent || tab.forward) return null;
    return tab.url;
  }
  return {
    origin: async () => { const value = await checked(); return value && new URL(value).origin; },
    async pixels() {
      const origin = await checked();
      if (!origin) return null;
      return app.evaluate(async ({webContents},{origin,tabId})=>{
        const live = (globalThis as unknown as {__maws_browser:{tab(id:string):{visible:boolean;attached:boolean}|null}}).__maws_browser.tab(tabId);
        const view = webContents.getAllWebContents().find(w=>w.getURL()===origin);
        if (!live?.visible || !live.attached || !view) return null;
        const image = await view.capturePage({x:0,y:0,width:128,height:64});
        if (image.isEmpty()) return null;
        const pixels = image.resize({width:128,height:64}).toBitmap({scaleFactor:1});
        // Electron BGRA. The fixture is gray, so ordering does not affect this comparison.
        return Array.from(pixels);
      },{origin,tabId});
    },
    async control() {
      const origin = await checked();
      if (!origin) throw new Error('browser origin changed');
      return () => app.evaluate(({webContents},origin)=>{
        const view = webContents.getAllWebContents().find(w=>w.getURL()===origin);
        if (!view) throw new Error('missing preview');
        view.focus();
        for (const type of ['mouseDown','mouseUp'] as const) view.sendInputEvent({type,x:64,y:32,button:'left',clickCount:1});
      },origin);
    },
  };
}

export async function preview(n:Depth) {
  const {cell,barrier,observe:o} = n;
  const agent = cell.protocol === 'agent-browser';
  const click = cell.scene.start === 'press';
  const {url} = await n.depth({op:'preview'});
  if (!url || !/^http:\/\/127\.0\.0\.1:\d{1,5}\/[a-f0-9]{12}\/$/.test(url)) throw new Error('invalid preview link');
  const open = agent ? () => openSurface(n.app.page,'Browser') : await link(n,url);
  if (!click) o.start();
  await Promise.all([open(),n.depth({op:'release'})]);
  const view = agent && n.scene ? await screencast(n,url) : await embedded(n,url,agent);
  async function verify(after:boolean) {
    const expected = marker(barrier,after);
    const by = performance.now()+60_000;
    while (performance.now()<by) {
      const frame = await view.pixels();
      if (frame && matchesFrame(Buffer.from(frame),expected)) {
        if (agent && n.scene) {
          await painted(surface(n.app.page,'browser').locator('[data-remote-browser][data-remote-stream="live"] canvas'));
          const presented = await view.pixels();
          if (!presented || !matchesFrame(Buffer.from(presented),expected)) continue;
        }
        return;
      }
      await n.app.page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>resolve())));
    }
    throw new Error('unverified preview frame');
  }
  await verify(false);
  if (click) {
    const press = await view.control();
    o.start();
    await press();
    await verify(true);
  }
  o.mark(click ? 'updated-frame' : 'frame');
  o.effect('unknown',32768);
  if ((await n.depth({op:'report'})).origin !== await view.origin()) {
    o.violate('wrong-target');
    return;
  }
  o.effect(click ? 'applied':'observed',32768);
}
