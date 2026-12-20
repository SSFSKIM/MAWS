import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { Observation, type Executor, type Trial } from '../../../test/support/rw/observation';
import { NativeRoute } from '../../../test/support/rw/route';
import { streamMarkers, type Cell } from '../../../test/support/rw/scenarios';
import { launchMaws, type MawsLaunch } from '../launch';
import { startProfileDaemon } from '../profile-daemon';
import { startRemoteScene } from '../remote-scene';
import { linkOf } from '../remote-latency-page';
import type { Native } from './native';
import { beginPressure, calibrate } from './route';
import { isolated, scratchHome } from './source';

export type Driver = {
  prepare?(scratch:string, cell:Cell, barrier:string): {env:Record<string,string>;nodeArgs:string[]};
  busy?(n:Native): Promise<string>;
  run(n:Native): Promise<Executor|Executor[]>;
};
export type Slot = { cell: Cell; ordinal:number; collection:string };

async function ready(app:MawsLaunch, scene:NonNullable<Native['scene']>, route:NativeRoute) {
  await expect.poll(async () => {
    const m = await linkOf(app.page,scene.b.ref);
    return m?.state === 'up' && m.carrier === (route.direct ? 'direct' : 'relay');
  },{timeout:60_000,message:'requested native carrier'}).toBe(true);
}

export async function runNative({cell, ordinal, collection}:Slot, driver:Driver) {
  if (cell.path.startsWith('linux/')) throw new Error('one-Mac rig cannot measure a Linux host');
  const streaming = cell.scene.id.endsWith('/stream');
  if (streaming && ordinal % streamMarkers.length) throw new Error('issue a whole stream');
  const stream = Array.from({length:streaming ? streamMarkers.length : 1},(_,i) => new Observation(collection,cell,ordinal+i));
  const observe = stream[0];
  const {barrier} = observe;
  return isolated(async (scratch,input) => {
    const remote = cell.path.includes('/');
    const route = remote ? new NativeRoute(cell.path) : null;
    const a = join(scratch,'p');
    const other = join(scratch,'second');
    mkdirSync(a);
    mkdirSync(other);
    const prepared = driver.prepare?.(scratch,cell,barrier);
    const env = {
      ...scratchHome(scratch,'host'), ...prepared?.env,
      ...(cell.scene.id === 'B/old-peer' && {MAWS_E2E_ENDPOINT_WITHOUT:'rl2.send-now,rl2.session-acts'}),
    };
    const opts = { buildRoot:input.buildRoot, env, nodeArgs:prepared?.nodeArgs };
    const clean: (()=>Promise<unknown>)[] = [];
    try {
      const scene = route ? await startRemoteScene({
        scratch:join(scratch,'scene'), aUserData:a, secondUserData:other, b:{...opts,root:'/tmp'},
        route, attach:input.attach,
      }) : null;
      if (scene) clean.push(scene.stop);
      const host = scene?.b ?? await startProfileDaemon({...opts,userData:a});
      if (!scene) clean.push(() => host.stop());
      const producer = scene?.producer ?? (scene ? null : await input.attach({
        userData:a,sminosHome:host.sminosHome,claudeConfigDir:host.claudeConfigDir,machine:'A',rl10Path:null,member:null,
      }));
      if (!producer) throw new Error('real producer required');
      if (!scene) clean.push(producer.close);
      const {cwd,project} = producer;
      writeFileSync(join(host.claudeConfigDir,'.claude.json'),JSON.stringify({
        hasCompletedOnboarding:true,projects:{[cwd]:{hasTrustDialogAccepted:true}},
      }));
      const clientHome = scene ? mkdtempSync('/tmp/mws-') : host.sminosHome;
      if (scene) clean.push(async () => rmSync(clientHome,{recursive:true,force:true}));
      let responder: MawsLaunch | undefined;
      let clientRoot = input.buildRoot;
      const open = async (second=false) => {
        const launch = await launchMaws({
          ...(!scene && {requireFirst:join(__dirname,'../../../test/support/rw/local-wire.cjs')}),
          root:clientRoot, userData:second ? other : a, keepConfigHome:true, hostReady:cell.scene.start !== 'launch',
          env:{
            ...(scene && route ? {...scratchHome(scratch,second ? 'responder' : 'client'),
              MAWS_DEV_ORG:scene.devOrgDir(route.direct,second ? 'second':'first')} : env),
            MAWS_MACHINE_NAME:second ? 'C' : 'A',
            ...(!second && {SMINOS_HOME:clientHome}),
          },
        });
        // Local app cleanup ends the profile processes. The local producer must close first.
        if (scene) clean.push(launch.cleanup);
        else clean.unshift(launch.cleanup);
        launch.page.setDefaultTimeout(60_000);
        return launch;
      };
      let app = await open();
      if (scene && route) await ready(app,scene,route);
      let bulk: (()=>Promise<void>) | undefined;
      let competing:string|undefined;
      let previous = 0;
      const n:Native = {
        cell,ordinal,barrier,scratch,cwd,project,session:'',scene,route,producer,host,
        get app(){ return app; },
        async second(){
          if (!scene) throw new Error('local actions use another daemon client');
          return responder ??= await open(true);
        },
        async restart(beforeLaunch){
          if (!scene) previous += await clientBytes();
          await app.app.close();
          beforeLaunch?.();
          app = await open();
          return app;
        },
        async transition(){
          if (!input.oldRoot) throw new Error('two pinned builds required');
          clientRoot = clientRoot === input.oldRoot ? input.buildRoot : input.oldRoot;
          await n.restart();
        },
        cut(){ if (!route) throw new Error('local reader has no carrier'); route.cut(); },
        restore(){ if (!route) throw new Error('local reader has no carrier'); route.restore(); },
        dropReplies(){ if (!route) throw new Error('local reader has no carrier'); route.dropReplies(); },
        observe,stream,
        async pressure(){
          if (!cell.scene.quiet) return;
          if (!competing || bulk) throw new Error('unavailable competing session');
          bulk = await beginPressure({route,page:app.page,session:competing,directory:cwd,ordinal,machine:scene?.b.ref});
        },
      };
      if (cell.scene.quiet) competing = await driver.busy?.(n);
      const calibration = new Map<string,Trial['probe']>();
      const origins = new Map<string,number>();
      let control = route;
      let peer = scene;
      let ping = app;
      const interrupt = ['launch','restore','enroll','repair'].includes(cell.scene.start) ||
        /\/(cut-before|queued|queue-race|lost-reply)$/.test(cell.scene.id);
      if (route && interrupt) {
        control = new NativeRoute(cell.path);
        const userData = join(scratch,'control');
        peer = await startRemoteScene({
          scratch:join(scratch,'matched'),aUserData:userData,route:control,
          b:{root:'/tmp',buildRoot:input.buildRoot,env:scratchHome(scratch,'matched-home')},
        });
        clean.push(peer.stop);
        ping = await launchMaws({root:input.buildRoot,userData,env:{
          ...scratchHome(scratch,'control-home'),MAWS_MACHINE_NAME:'control',MAWS_DEV_ORG:peer.devOrgDir(control.direct),
        }});
        clean.push(ping.cleanup);
        await ready(ping,peer,control);
      }
      for (const item of stream) {
        const sample = control && peer ? await calibrate(control,ping.app,peer.b.ref,item.barrier) :
          () => ({barrier:item.barrier,path:cell.path,ageMs:0,rtt:[]});
        item.onStart(() => {
          calibration.set(item.barrier,sample());
          if (route) origins.set(item.barrier,route.wireBytes);
        });
      }
      const clientBytes = async () => app.app.evaluate(() =>
        (globalThis as {__rwWire?:()=>number}).__rwWire!());
      const startBytes = route || cell.protocol === 'terminal-session' ? 0 : await clientBytes();
      let returned: Executor|Executor[];
      try { returned = await driver.run(n); }
      finally { if (bulk) await bulk(); }
      if (cell.scene.quiet && !bulk) throw new Error('missing concurrent pressure');
      const reports = Array.isArray(returned) ? returned : [returned];
      if (reports.length !== stream.length) throw new Error('incomplete host observations');
      const endBytes = route?.wireBytes ?? (cell.protocol === 'terminal-session' ? 0 : previous + await clientBytes());
      return reports.map((host,i) => {
        const o = stream[i];
        const bytes = origins.get(o.barrier) ?? startBytes;
        const until = origins.get(stream[i+1]?.barrier) ?? endBytes;
        const executor = 'wireBytes' in host ? host : {...host,wireBytes:until-bytes};
        return o.finish(executor,calibration.get(o.barrier),route ? 'real' : 'na');
      });
    } finally {
      const errors:unknown[] = [];
      for (const step of clean.reverse()) {
        try { await step(); } catch(error) { errors.push(error); }
      }
      if (errors.length) throw new AggregateError(errors,'native scene cleanup failed');
    }
  });
}
