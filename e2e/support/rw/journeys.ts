// Keep visible tabs distinct from the unselected target: opening the subject
// for setup would invalidate a cold observation.
import { join } from 'node:path';
import { expect } from '@playwright/test';
import type { Cell } from '../../../test/support/rw/scenarios';
import { activeMainTab, mainTabs } from '../shell';
import { openApp, prepareApp, runApp } from './app';
import { create, row } from './app-session';
import { createBrowserSession, depthHost, runDepth } from './depth';
import { openTerminal, runTerminal } from './terminal';
import type { Native } from './native';
import { revokedOffline } from './revoked';
import { enrollSilent } from './machine-silent';
import type { Driver } from './rig';

export function prepare(scratch:string,cell:Cell,barrier:string) {
  const disk = cell.path==='local' && /^A\/(older|long-drop|search|child)$/.test(cell.scene.id)
    ? join(__dirname,'../../../test/support/rw/disk.cjs') : undefined;
  const app = prepareApp(scratch,cell,disk);
  const depth = depthHost(scratch,cell,barrier);
  return {
    env:{...app.env,...depth.env},
    nodeArgs:[...app.nodeArgs,...(depth.preload ? ['--require',depth.preload] : [])],
  };
}

const busy = new WeakMap<Native,string>();

export async function warm(n:Native) {
  const {cell,app:{page}} = n;
  const kind = cell.scene.id.split('/')[1];
  const terminal = cell.scene.owner === 'A' || cell.scene.id === 'peer/open';
  const sessionless = cell.scene.owner === 'folder' || cell.protocol === 'machine' && kind !== 'upload';
  const aCount = 10 - Number(terminal);
  const extra = ['notice','wake-attention','settle'].includes(kind);
  const bCount = 10 - Number(!terminal && !sessionless) - Number(extra && !terminal);
  const tabs = mainTabs(page).locator('[role="tab"][data-tab-id^="session:"]');
  const openA = cell.protocol === 'agent-browser' ? 10 : 5;
  const engines = new Set<string>();
  for (let i=0;i<aCount;i++) {
    const ordinal = (n.ordinal+1+i)%40;
    const id = i<openA ? await openTerminal(n,ordinal) : (await n.producer.terminal(ordinal,'small')).engine;
    engines.add(id);
  }
  for (let i=0;i<bCount;i++) {
    if (cell.protocol === 'agent-browser') {
      const {id} = await n.host.request<{id:string}>('session.projects.add',{directory:n.cwd});
      const added = await n.host.request<{appSessionId:string}>('session.create',{projectId:id,location:null});
      engines.add(added.appSessionId);
      continue;
    }
    const s = await create(n,32,200+i);
    engines.add(s.id);
    if (i === 0) busy.set(n,s.id);
    if (i < 10-openA) {
      await (await row(n,s)).click({modifiers:['Meta']});
      await expect(activeMainTab(page)).toHaveAttribute('data-tab-id','session:'+s.address);
    }
  }
  await expect(tabs).toHaveCount(10);
  if (engines.size !== aCount+bCount) throw new Error('overlapping background sessions');
}

export const journeys:Driver = {
  prepare,warm,silent:enrollSilent,
  async busy(n) {
    const id = busy.get(n);
    if (!id) throw new Error('missing separate B pressure session');
    return id;
  },
  async run(n) {
    const {protocol,scene} = n.cell;
    if (scene.id.endsWith('/revoked') && n.cell.path==='local') return revokedOffline(n);
    if (protocol === 'terminal-session') return runTerminal(n);
    if (protocol === 'app-session') return runApp(n);
    if (protocol === 'machine' && scene.id !== 'machine/upload') throw new Error('machine runner required');
    if (scene.owner !== 'folder') {
      n.session = protocol === 'agent-browser' ? await createBrowserSession(n) :
        scene.owner === 'A' ? await openTerminal(n) : await openApp(n);
    }
    return runDepth(n);
  },
};
