import { setTimeout as wait } from 'node:timers/promises';
import type { Page } from '@playwright/test';
import type { EngineSessionStatus } from '../../../src/shared/engine/status';
import { addressOf } from '../../../src/shared/machine/address';
import { delivery, type HostMarks } from '../../../test/support/rw/app';
import type { Executor } from '../../../test/support/rw/observation';
import { addressed } from '../address';
import { sidebarOf, sidebarRow, showProjectList } from '../sidebar';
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
export const notices = (page: Page, s: Subject) => sidebarOf(page).locator(`button[data-needs-you="${s.address}"]`);

export async function row(n: Native, s: Subject, page = n.app.page) {
  if (!n.scene) return sidebarRow(page, { appSessionId: s.id });
  await page.waitForFunction(async ({ ref, member, id }) => {
    const roster = await window.maws.invoke('org.rows', undefined);
    return roster.ok && roster.value.rows.some(r => r.lane === 'B' && r.machine === ref &&
      r.session === id && r.owners.includes(member));
  }, { ref: n.scene.b.ref, member: n.scene.member, id: s.id });
  await showProjectList(page);
  const key = await page.waitForFunction(async project => {
    const response = await window.maws.invoke('org.projects', undefined);
    return response.ok && response.value.keys[project];
  }, n.project);
  const group = sidebarOf(page).locator(`[data-kind="project"][data-tree-id="p:${await key.jsonValue()}"]`);
  if ((await group.getAttribute('aria-expanded')) !== 'true') await group.locator('[data-project-line]').click();
  const target = group.locator(`[data-tree-id="s:${s.address}"]`);
  if (!await target.isVisible()) {
    const more = group.locator('[data-tree-id^="more:"]').first();
    if (await more.isVisible()) await more.click();
  }
  await target.waitFor({ state: 'visible' });
  return target;
}

export async function create(n: Native, size = 32, ordinal = n.ordinal): Promise<Subject> {
  const { host } = n;
  await host.request('machineSettings.set', { patch: { gateway: { defaultRoute: 'direct' } } });
  const project = await host.request<{id:string}>('session.projects.add', { directory: n.cwd });
  const { appSessionId: id } = await host.request<{appSessionId:string}>('session.create', { projectId: project.id, location: null });
  await host.request('session.intent.patch', { appSessionId: id, patch: { gateway: 'direct' } });
  await hostOf(n).start(id);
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
  if (n.scene) await n.scene.sminos.list({ app: id, engine, project: n.project, cwd: n.cwd, owners: [n.scene.member], title: 'Session ' + ordinal });
  const address = n.scene ? addressOf(n.scene.b.ref, id) : await addressed(n.app.page, id);
  return { id, engine, address, launch, ordinal, size };
}

export async function issue(n: Native, s: Subject, content: string) {
  const result = await n.host.request<{disposition:string}>('session.send', { appSessionId: s.id, content });
  if (result.disposition !== 'sent') throw new Error('fixture turn did not start');
}

export function arm(n: Native, s: Subject, markers?: Record<number,string>) {
  return hostOf(n).arm(s.id, s.engine, n.barrier, n.ordinal, s.size > 32, markers);
}

export async function executor(n: Native, marks: HostMarks, result: string, barrier = n.barrier): Promise<Executor> {
  const counts = await hostOf(n).reads(barrier);
  return {
    clock: 'host', barrier, owner: 'B', marks, result, ...counts,
    hops: { endpoint: n.scene && n.cell.scene.effect !== 'not-sent' ? 'real' : 'na', daemon: 'na', uplink: 'na', bridge: 'na', inbox: 'na' },
  };
}

export async function delivered(n: Native, s: Subject, launch = s.launch, o = n.observe) {
  const proof = delivery(await tape(n, s), o.barrier, n.cell.scene.effect, launch);
  if (proof.violation) o.violate(proof.violation);
  return executor(n, proof.marks, proof.result, o.barrier);
}

// Check the running generation, queue and pending set without warming history.
export async function synchronized(n: Native, s: Subject, pending = false): Promise<Executor> {
  const start = await hostOf(n).stamp();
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
  const marks: HostMarks = [['receive', 0]];
  if (verified) marks.push(['snapshot', Math.ceil(await hostOf(n).stamp() - start)]);
  return executor(n, marks, verified ? n.cell.scene.effect : 'unknown');
}

// At main's normal renderer-command entry, before remote.ts can resolve or
// acquire a launch. Pausing only that invocation leaves link updates, process
// exit and the competing responder free to progress.
interface Invocation {
  seen: boolean;
  returned: boolean;
  admitted: boolean;
  release: () => void;
}
interface GateGlobal { __rwGate: Invocation }

export async function commandGate(n: Native, s: Subject, command: string, mode: 'observe' | 'hold' | 'lose') {
  const electron = n.app.app;
  await electron.evaluate(({ ipcMain }, { command, id, mode }) => {
    type Response = { ok: boolean; value?: { disposition?: string; outcome?: string } };
    type Handler = (event: unknown, input: {appSessionId:string}, ...args: unknown[]) => Promise<Response>;
    const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })._invokeHandlers;
    const channel = 'maws:cmd:session.' + command;
    const handler = handlers.get(channel);
    if (!handler) throw new Error('missing session handler');
    const gate: Invocation = { seen: false, returned: false, admitted: false, release: () => {} };
    (globalThis as unknown as GateGlobal).__rwGate = gate;
    const ready = new Promise<void>(resolve => { gate.release = resolve; });
    handlers.set(channel, async (event, input, ...args) => {
      if (input?.appSessionId !== id) return handler(event, input, ...args);
      handlers.set(channel, handler);
      gate.seen = true;
      if (mode === 'hold') await ready;
      const answer = await handler(event, input, ...args);
      if (mode === 'lose') await ready;
      gate.returned = true;
      gate.admitted = answer.ok && (command === 'answer' ? answer.value?.outcome === 'delivered' :
        command === 'send' ? answer.value?.disposition === 'sent' : true);
      return answer;
    });
  }, { command, id: s.id, mode });
  return {
    read: () => electron.evaluate(() => {
      const { seen, returned, admitted } = (globalThis as unknown as GateGlobal).__rwGate;
      return { seen, returned, admitted };
    }),
    release: () => electron.evaluate(() => (globalThis as unknown as GateGlobal).__rwGate.release()),
  };
}
