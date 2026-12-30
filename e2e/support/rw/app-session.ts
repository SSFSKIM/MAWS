import { setTimeout as wait } from 'node:timers/promises';
import type { Page } from '@playwright/test';
import type { EngineSessionStatus } from '../../../src/shared/engine/status';
import { addressOf } from '../../../src/shared/machine/address';
import { delivery, listingFilter, viewProof, type HostMarks } from '../../../test/support/rw/app';
import type { Executor } from '../../../test/support/rw/observation';
import { addressed } from '../address';
import { sidebarOf, waitingRow } from '../sidebar';
import { appHost } from './app-host';
import type { Native } from './native';

export const hostOf = (n:Native) => n.appHost ?? appHost(n.scratch, n.host.claudeConfigDir);

export async function until(read: () => Promise<boolean> | boolean, ms = 30_000) {
  const by = performance.now() + ms;
  while (!(await read())) {
    if (performance.now() > by) throw new Error('app-session witness missing');
    await wait(12);
  }
}

export const main = (page: Page) => page.locator('[data-region="main"]');
export const message = (page: Page) => main(page).getByRole('textbox', { name: 'Message', exact: true });
export const primary = (page: Page) => main(page).locator('[data-submit-state]:visible');
export const card = (page: Page) => main(page).getByRole('group', { name: 'Approval needed', exact: true });
export const approve = (page: Page) => card(page).getByRole('button', { name: 'Allow once', exact: true });

export interface Subject { id: string; engine: string; address: string; launch: string; ordinal: number; size: number }

export const state = (n: Native, s: Pick<Subject, 'id'>) => n.host.request<EngineSessionStatus>('session.status', { appSessionId: s.id });
export const tape = (n: Native, s: Subject) => hostOf(n).trace(s.engine);
// The session's row while something in it waits, in whichever view lists it: the Attention view, which `supervise` shows, always does.
export const notices = (page: Page, s: Subject) => waitingRow(page, s.address);

// A project folds its quiet and completed sessions and caps the rest. Sidebar search draws all
// matches without picking, hovering or subscribing to a session. Titles
// only filter; the addressed tree item alone selects the intended seat.
export async function sessionRow(n:Native,s:{id:string;address:string},lane:'A'|'B',page=n.app.page) {
  const tree = sidebarOf(page);
  const box = tree.getByRole('searchbox',{name:'Search projects and sessions',exact:true});
  const target = tree.locator(`[role="treeitem"][data-menu="session:${s.address}"]`);
  const scene = n.scene;
  let filter = '';
  await until(async()=>{
    if (scene) {
      const rows = await page.evaluate(async()=>{
        const roster = await window.maws.invoke('org.rows',undefined);
        return roster.ok ? roster.value.rows : [];
      });
      filter = listingFilter(rows,scene.b.ref,scene.member,lane,s.id)??'';
    } else {
      filter = await page.evaluate(async id=>{
        const list = await window.maws.invoke('session.list',{});
        const record = list.ok && list.value.sessions.find(r=>r.appId===id);
        return record ? record.directory || record.title.text : '';
      },s.id);
    }
    return !!filter;
  },60_000);
  if (await target.isVisible()) return target;
  // A previously opened listed row may already be drawn as its hydrated
  // record, matched on its checkout rather than the listing's title.
  const queries = scene ? [filter,n.cwd] : [filter];
  let next = 0;
  await until(async()=>{
    await box.fill(queries[next++ % queries.length]);
    return target.waitFor({state:'visible',timeout:1000}).then(()=>true,()=>false);
  },60_000);
  return target;
}

export const row = (n:Native,s:Subject,page=n.app.page) => sessionRow(n,s,'B',page);

export async function create(n: Native, size = 32, ordinal = n.ordinal): Promise<Subject> {
  const { host } = n;
  await host.request('machineSettings.set', { patch: { gateway: { defaultRoute: 'direct' } } });
  const project = await host.request<{id:string}>('session.projects.add', { directory: n.cwd });
  const { appSessionId: id } = await host.request<{appSessionId:string}>('session.create', { projectId: project.id, location: null });
  await host.request('session.intent.patch', { appSessionId: id, patch: { gateway: 'direct' } });
  const needsHistory = size===32768 && ['B/older','B/search','B/long-drop'].includes(n.cell.scene.id);
  if (size===32768) await hostOf(n).start(id,ordinal,needsHistory);
  else await hostOf(n).start(id);
  const seed = `rw seed ${ordinal} ${size}`;
  const started = await host.request<{status:string}>('session.start', { appSessionId: id, message: { content: seed, display: seed }, options: {} });
  if (started.status === 'needs_trust') throw new Error('scratch checkout not trusted');
  const ready = async () => {
    const status = await state(n, { id }).catch(() => null);
    return !!(status?.engineSessionId && status.process === 'ready' && !status.turn &&
      (await hostOf(n).trace(status.engineSessionId)).some(t => t.kind === 'seeded'));
  };
  await until(ready, 60_000);
  const engine = (await state(n, { id })).engineSessionId!;
  const launch = (await hostOf(n).trace(engine)).find(t => t.kind === 'launch')!.launch;
  // A live turn can end before discovery has listed its transcript. Only
  // journeys that navigate history need that listing before opening the tab.
  if (needsHistory) await until(async () => (await hostOf(n).trace(engine)).some(t => t.kind === 'listed' && t.launch === launch), 60_000);
  if (n.scene) await n.scene.sminos.list({ app: id, engine, project: n.project, cwd: n.cwd, owners: [n.scene.member], title: 'Session ' + ordinal });
  const address = n.scene ? addressOf(n.scene.b.ref, id) : await addressed(n.app.page, id);
  return { id, engine, address, launch, ordinal, size };
}

export async function issue(n: Native, s: Subject, content: string) {
  const result = await n.host.request<{disposition:string}>('session.send', { appSessionId: s.id, content });
  if (result.disposition !== 'sent') throw new Error('fixture turn did not start');
}

export function arm(n: Native, s: Subject, markers?: Record<number,string>, gap?: {launchId:string;seq:number}) {
  return hostOf(n).arm(s.id, s.engine, n.barrier, n.ordinal, s.size > 32, markers,gap);
}

export async function executor(n: Native, marks: HostMarks, result: string, barrier = n.barrier): Promise<Executor> {
  const {reads,repeated,earlyPage} = await hostOf(n).reads(barrier);
  if (earlyPage) n.observe.unproven('page');
  return {
    clock: 'host', barrier, owner: 'B', marks, result, reads, repeated,
    hops: { endpoint: n.scene && n.cell.scene.effect !== 'not-sent' ? 'real' : 'na', daemon: 'na', uplink: 'na', bridge: 'na', inbox: 'na' },
  };
}

export async function delivered(n: Native, s: Subject, launch = s.launch, o = n.observe) {
  const proof = delivery(await tape(n, s), o.barrier, n.cell.scene.effect, launch);
  if (proof.violation) o.violate(proof.violation);
  if (proof.normalized && proof.violation !== 'text-loss') o.violate('text-loss');
  return executor(n, proof.marks, proof.result, o.barrier);
}

// Audit after paint. The executor interval is the actual page/request event,
// never the time it takes the observer to inspect the owner over SSH.
export async function synchronized(n: Native, s: Subject, index:number|'pending', check?:(events:Awaited<ReturnType<typeof tape>>)=>boolean): Promise<Executor> {
  const pending = index==='pending';
  const [status, queue, requests] = await Promise.all([
    state(n, s), n.host.request<{entries:{state:string}[]}>('session.queue.list', { appSessionId: s.id }),
    n.host.request<{appSessionId:string;state:string}[]>('attention.list'),
  ]);
  const count = requests.filter(r => r.appSessionId === s.id && r.state === 'pending').length;
  const events = await tape(n, s);
  const verified = status.process === 'ready' && status.engineSessionId === s.engine && !!status.turn === pending &&
    count === Number(pending) && queue.entries.every(e => e.state === 'released') &&
    (!pending || events.some(e => e.kind === 'pending' && e.barrier === n.barrier && e.launch === s.launch)) &&
    events.filter(t => t.kind === 'launch').at(-1)?.launch === s.launch;
  const observed = events.filter(e=>e.barrier===n.barrier && e.launch===s.launch);
  const request = observed.find(e=>e.kind==='pending');
  const marks:HostMarks = index==='pending' ? request?.since===undefined ? [] :
    [['receive',0],['snapshot',Math.ceil(request.since)]] : viewProof(observed,n.barrier,s.launch,index);
  const proven = verified && marks.length===2 && (!check || check(observed));
  return executor(n, marks, proven ? n.cell.scene.effect : 'unknown');
}

// At main's normal renderer-command entry, before remote.ts can resolve or
// acquire a launch. Pausing only that invocation leaves link updates, process
// exit and the competing responder free to progress.
interface Invocation {
  seen: boolean;
  returned: boolean;
  admitted: boolean;
  refused?: string; // what the command said, where it did not do it
  release: () => void;
}
interface GateGlobal { __rwGate: Invocation }

export async function commandGate(n: Pick<Native, 'app'>, s: Pick<Subject, 'id' | 'address'>, command: string, mode: 'observe' | 'hold' | 'lose') {
  const electron = n.app.app;
  await electron.evaluate(({ ipcMain }, { command, id, address, mode }) => {
    type Response = { ok: boolean; value?: { disposition?: string; outcome?: string; reason?: string }; error?: { message?: string } };
    type Input = {appSessionId?:string; name?:string; input?:{appSessionId?:string}};
    type Handler = (event: unknown, input: Input, ...args: unknown[]) => Promise<Response>;
    const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })._invokeHandlers;
    // RW6: a person's message goes as main's record of it, which names the command and answers with that command's result.
    const message = command === 'send' || command === 'steer' || command === 'laneA.send';
    const name = command === 'laneA.send' ? command : 'session.' + command;
    const channel = 'maws:cmd:' + (message ? 'intent.send' : 'session.' + command);
    const handler = handlers.get(channel);
    if (!handler) throw new Error('missing session handler');
    const gate: Invocation = { seen: false, returned: false, admitted: false, release: () => {} };
    (globalThis as unknown as GateGlobal).__rwGate = gate;
    const ready = new Promise<void>(resolve => { gate.release = resolve; });
    handlers.set(channel, async (event, input, ...args) => {
      const to = message ? input?.input?.appSessionId : input?.appSessionId;
      if ((to !== id && to !== address) || (message && input.name !== name)) return handler(event, input, ...args);
      handlers.set(channel, handler);
      gate.seen = true;
      if (mode === 'hold') await ready;
      const answer = await handler(event, input, ...args);
      if (mode === 'lose') await ready;
      gate.returned = true;
      // main's record answers with the command's own result inside its own
      const result = message && answer.ok ? answer.value as unknown as Response : answer;
      gate.admitted = result.ok && (command === 'answer' ? result.value?.outcome === 'delivered' :
        command === 'send' ? result.value?.disposition === 'sent' : true);
      if (!gate.admitted) gate.refused = result.ok ? JSON.stringify(result.value) : result.error?.message;
      return answer;
    });
  }, { command, id: s.id, address:s.address, mode });
  return {
    read: () => electron.evaluate(() => {
      const { seen, returned, admitted, refused } = (globalThis as unknown as GateGlobal).__rwGate;
      return { seen, returned, admitted, refused };
    }),
    release: () => electron.evaluate(() => (globalThis as unknown as GateGlobal).__rwGate.release()),
  };
}
