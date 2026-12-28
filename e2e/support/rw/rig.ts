import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { Observation, type Executor, type Trial } from '../../../test/support/rw/observation';
import { own } from '../../../test/support/rw/leftovers';
import { NativeRoute, transitionRoots, wireWindows } from '../../../test/support/rw/route';
import { endpointEnv, hardware, outputDigest, preflight, routeFailure, downOnly, type Client, type Hardware } from '../../../test/support/rw/paired';
import { streamMarkers, type Cell } from '../../../test/support/rw/scenarios';
import { launchMaws, REPO_ROOT, type MawsLaunch } from '../launch';
import { startProfileDaemon } from '../profile-daemon';
import { daemonPaths } from '../../../src/shared/daemon/files';
import { reachMachine } from '../../../src/mawsd/machine-client';
import { currentBuildIdOf } from '../../../src/engine-host/supervisor-files';
import { endpointOf } from '../../../test/support/rw/x2';
import { B_NAME, startRemoteScene } from '../remote-scene';
import { linkOf } from '../remote-latency-page';
import type { Native } from './native';
import { beginPressure, calibrate, link } from './route';
import type { OtherMac } from './two-macs';
import { isolated, scratchHome } from './source';

export type Driver = {
  prepare?(scratch:string, cell:Cell, barrier:string): {env:Record<string,string>;nodeArgs:string[]};
  silent?: Parameters<typeof startRemoteScene>[0]['silent'];
  warm?(n:Native): Promise<void>;
  busy?(n:Native): Promise<string>;
  run(n:Native): Promise<Executor|Executor[]>;
};
export type Slot = {
  cell: Cell; ordinal:number; collection:string;
  other?:OtherMac; // B on another Mac, over the real network (two-macs.ts); this Mac keeps the app and the hub
  diagnostics?:Native['diagnostics'];
  timing?:ReturnType<typeof import('../../../test/support/rw/collection').phases>;
  admit?:(actors?:import('../../../test/support/rw/actor-load').Actors)=>Promise<void>;
  endLoad?:()=>void;
  hardware?:(evidence:{client:Hardware;target?:Hardware;initiator?:Hardware})=>void;
  // The small run's alone (small.ts): given, a failed route is an attempt's outcome; absent, it is refused as X1 has it.
  started?:()=>void;
  witnessed?:(trials:Trial[],route:string|null)=>void;
};

async function cleanup(steps:(()=>Promise<unknown>)[]) {
  const errors:unknown[] = [];
  for (const step of steps.reverse()) {
    try { await step(); } catch(error) { errors.push(error); }
  }
  if (errors.length) throw new AggregateError(errors,'native scene cleanup failed');
}

async function ready(app:MawsLaunch, scene:NonNullable<Native['scene']>, route:NativeRoute) {
  await expect.poll(async () => {
    const m = await linkOf(app.page,scene.b.ref);
    return m?.state === 'up' && m.carrier === (route.direct ? 'direct' : 'relay');
  },{timeout:60_000,message:'requested native carrier'}).toBe(true);
}

export async function runNative(slot:Slot, driver:Driver, diagnostic?:(n:Native)=>Promise<void>, peerBackground?:Client) {
  const {cell,ordinal,collection,diagnostics,timing,other:mac} = slot;
  if (cell.path.startsWith('linux/')) throw new Error('one-Mac rig cannot measure a Linux host');
  const streaming = cell.scene.id.endsWith('/stream');
  if (streaming && ordinal % streamMarkers.length) throw new Error('issue a whole stream');
  const stream = Array.from({length:streaming ? streamMarkers.length : 1},(_,i) => new Observation(collection,cell,ordinal+i));
  const observe = stream[0];
  const {barrier} = observe;
  return isolated(async (scratch,input) => {
    const remote = cell.path.includes('/');
    const [initialRoot,targetRoot] = transitionRoots(cell.scene.id,input.buildRoot,input.oldRoot);
    if (!remote && cell.scene.id === 'B/old-peer' && !targetRoot) throw new Error('local old peer requires a prior build');
    if (slot.hardware) {
      const out = outputDigest(input.buildRoot);
      const oldOut = input.oldRoot ? outputDigest(input.oldRoot) : undefined;
      if (out === oldOut) throw new Error('prior build matches candidate output');
      slot.hardware({client:hardware(out,oldOut)});
    }
    const offline = !remote && cell.scene.id.endsWith('/revoked');
    const route = remote ? new NativeRoute(cell.path,undefined,!!mac) : offline ? new NativeRoute('macos/relay/quick') : null;
    // Peer RPC runs on separate machines. Only the unmeasured background
    // launches over the previously validated, independently staged Mac profile.
    if (peerBackground && (!diagnostic || cell.key!=='machine/restart:local' || input.buildRoot!==peerBackground.roots.product))
      throw new Error('invalid paired background');
    const a = peerBackground ? preflight(peerBackground,REPO_ROOT).userData : join(scratch,'p');
    const other = join(scratch,'second');
    if (!peerBackground) mkdirSync(a);
    mkdirSync(other);
    const prepared = driver.prepare?.(scratch,cell,barrier);
    const env = {
      ...scratchHome(scratch,'host'), ...prepared?.env,
      ...endpointEnv(cell.scene.id),
    };
    const nodeArgs = [...(prepared?.nodeArgs ?? [])];
    const localWatch=!route && cell.protocol==='terminal-session';
    const transition=localWatch && /\/(upgrade|rollback)$/.test(cell.scene.id);
    const probes=join(__dirname,'../../../test/support/rw');
    const preload=join(probes,'watch-host.cjs');
    if (localWatch) nodeArgs.push('--require',preload);
    const opts = { buildRoot:transition ? initialRoot : input.buildRoot, env, nodeArgs };
    const clean: (()=>Promise<unknown>)[] = [];
    try {
      const scene = route ? await startRemoteScene({
        scratch:join(scratch,'scene'), aUserData:a, secondUserData:other, b:{...opts,root:'/tmp'},
        route, silent:driver.silent, attach:mac?.attach ?? input.attach, elsewhere:mac?.elsewhere,
      }) : null;
      if (scene) { clean.push(scene.stop); route!.bindTarget(scene.b.ref); }
      const host = scene?.b ?? await startProfileDaemon({...opts,userData:a});
      if (!scene) clean.push(() => host.stop());
      const marker=()=>Number(readFileSync(join(a,'rw-watch.pid'),'utf8'));
      if (localWatch) endpointOf(marker(),currentBuildIdOf(join(opts.buildRoot,'out/main/mawsd.js')),host.welcome);
      const producer = scene?.producer ?? (scene ? null : await input.attach({
        userData:a,sminosHome:host.sminosHome,claudeConfigDir:host.claudeConfigDir,machine:'A',rl10Path:null,member:null,
      }));
      if (!producer) throw new Error('real producer required');
      if (!scene) clean.push(producer.close);
      const {cwd,project} = producer;
      if (!mac) writeFileSync(join(host.claudeConfigDir,'.claude.json'),JSON.stringify({ // the other Mac writes its own
        hasCompletedOnboarding:true,projects:{[cwd]:{hasTrustDialogAccepted:true}},
      }));
      const clientHome = scene ? own(mkdtempSync('/tmp/mws-')) : host.sminosHome;
      if (scene) clean.push(async () => rmSync(clientHome,{recursive:true,force:true}));
      const devOrg = scene && route ? scene.devOrgDir(route.direct) : null;
      let responder: MawsLaunch | undefined;
      let clientRoot = initialRoot;
      const open = async (second=false,watched=false) => {
        let requireFirst=join(probes,!scene || offline ? 'local-wire.cjs' : 'watch-main.cjs');
        if (transition) {
          const config={entry:join(clientRoot,'out/main/mawsd.js'),userData:a,preload};
          const hook=join(scratch,'rw-main.cjs');
          writeFileSync(hook,'require('+JSON.stringify(requireFirst)+'); require('+JSON.stringify(join(probes,'watch.cjs'))+
            ').replacements(require("node:child_process"),{executable:process.execPath,...'+JSON.stringify(config)+'});\n',{mode:0o600});
          requireFirst=hook;
        }
        const launch = await launchMaws({
          requireFirst,
          root:clientRoot, privateEvidence:true, userData:second ? other : a, keepConfigHome:true, hostReady:cell.scene.start !== 'launch',
          env:{
            ...(scene && route ? {...scratchHome(scratch,second ? 'responder' : 'client'),
              MAWS_DEV_ORG:second ? scene.devOrgDir(route.direct,'second') : devOrg!} : env),
            MAWS_MACHINE_NAME:second ? 'C' : 'A',
            ...(peerBackground && {MAWS_E2E_REMOTE_CARRIER:'relay'}),
            ...(watched && {RW_WATCH_LINKS:'1'}), // the restore is judged by the channels it takes from its start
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
      let bulk: Awaited<ReturnType<typeof beginPressure>> | undefined;
      let competing:string|undefined;
      let previous = 0;
      let closed = false;
      const clientBytes = () => app.app.evaluate(() =>
        (globalThis as {__rwWire?:()=>number}).__rwWire!());
      const wire = wireWindows(() => {
        if (remote) return route!.carrierBytes;
        const offset = previous;
        return closed ? offset : clientBytes().then(bytes => offset + bytes);
      });
      let cut = false;
      let restored:ReturnType<NativeRoute['afterCut']> | undefined;
      let confirmed:Promise<boolean> | undefined;
      let reader:'attached'|'detached'|undefined;
      const n:Native = {
        cell,ordinal,barrier,scratch,cwd,project,session:'',scene,route,producer,host,localHost:host,localScene:scene ?? undefined,
        appHost:mac?.appHost,depth:mac?.depth,
        diagnostics(d){ reader ??= d.reader; diagnostics?.(d); },
        defer(step){ clean.push(step); },
        get app(){ return app; },
        async second(){
          if (!scene) throw new Error('local actions use another daemon client');
          if (!responder) {
            responder = await open(true);
            await ready(responder,scene,route!);
          }
          return responder;
        },
        async restart(beforeLaunch){
          if (!scene || offline) previous += await clientBytes();
          await app.app.close();
          closed = true;
          await beforeLaunch?.();
          app = await open(false,cut || !!restored);
          closed = false;
          return app;
        },
        async transition(){
          if (!targetRoot || targetRoot === clientRoot) throw new Error('unexpected build transition');
          clientRoot = targetRoot;
          await n.restart();
          if (transition) {
            const target=currentBuildIdOf(join(clientRoot,'out/main/mawsd.js'));
            if (!target || target===host.welcome.build) throw new Error('expected a distinct replacement build');
            await expect.poll(async()=>{
              const reached=await reachMachine(daemonPaths(a),{build:'rw-watch-observer'});
              if (!reached.ok) return false;
              try {
                const {pid,build}=reached.link.welcome;
                return pid!==host.pid && build===target && marker()===pid;
              } finally { reached.link.close(); }
            },{timeout:60_000,message:'watch observer on the replacement daemon'}).toBe(true);
          }
        },
        cut(){
          if (!route || cut || restored) throw new Error('unexpected route cut');
          route.cut();
          cut = true;
        },
        restore(){
          if (!route) throw new Error('local reader has no carrier');
          if (!cut) return; // a driver may also restore unconditionally during cleanup
          restored = route.afterCut(cell.scene.id.endsWith('/revoked'));
          route.restore();
          cut = false;
        },
        dropReplies(){ if (!route) throw new Error('local reader has no carrier'); route.dropReplies(); },
        observe,stream,
        async pressure(){
          if (!cell.scene.quiet) return;
          if (!competing || bulk) throw new Error('unavailable competing session');
          bulk = await beginPressure({route,page:app.page,session:competing,directory:cwd,ordinal,machine:scene?.b.ref,
            pressure:mac?.pressure});
        },
      };
      if (diagnostic) { await diagnostic(n); return []; }
      await driver.warm?.(n);
      if (cell.scene.quiet) competing = await driver.busy?.(n);
      // The responder shares the subject's shaper. A late dial would
      // invalidate the calibrated generation just before other-answer.
      if (scene && cell.scene.id.endsWith('/settle')) await n.second();
      const calibration = new Map<string,Trial['probe']>();
      let control = route;
      let peer = scene;
      let ping = responder ?? app;
      const interrupt = ['launch','restore','enroll','repair'].includes(cell.scene.start) ||
        /\/(cut-before|queued|queue-race|lost-reply)$/.test(cell.scene.id);
      if (route && !offline && interrupt && !mac) {
        control = new NativeRoute(cell.path);
        const userData = join(scratch,'control');
        peer = await startRemoteScene({
          scratch:join(scratch,'matched'),aUserData:userData,route:control,
          b:{root:'/tmp',buildRoot:input.buildRoot,env:scratchHome(scratch,'matched-home')},
        });
        clean.push(peer.stop);
        control.bindTarget(peer.b.ref);
        const calibrationRoot = cell.scene.id.endsWith('/rollback') ? targetRoot : input.buildRoot;
        ping = await launchMaws({root:calibrationRoot,privateEvidence:true,userData,env:{
          ...scratchHome(scratch,'control-home'),MAWS_MACHINE_NAME:'control',MAWS_DEV_ORG:peer.devOrgDir(control.direct),
        }});
        clean.push(ping.cleanup);
        await ready(ping,peer,control);
      }
      let sample: (()=>Trial['probe'])|undefined;
      n.recalibrate = async () => {
        if (offline || !control || !peer) return;
        sample = await calibrate(control,ping.app,peer.b.ref,barrier);
        if (!mac || !interrupt) return;
        // One pair has no matched second route to ask during the cut: the subject's own, asked just before it.
        const held = sample()!, at = performance.now();
        sample = () => ({...held,ageMs:held.ageMs+Math.ceil(performance.now()-at)});
      };
      await slot.admit?.();
      await n.recalibrate();
      // For the small run, what its route did after the action is read as the paired runner reads it.
      const carried = scene && route ? {ref:scene.b.ref,name:B_NAME} : null;
      const subject = slot.witnessed ? carried : null;
      const meter = () => ({...route!.traffic,revision:route!.revision});
      let origin:ReturnType<typeof meter>|undefined;
      let final:ReturnType<typeof meter>|undefined;
      let endLink:ReturnType<typeof link>|undefined;
      if (carried) await expect.poll(async () => (await link(app,carried,true))?.carrier === (route!.direct ? 'direct' : 'relay'),
        {timeout:60_000,message:'subject carrier before its action'}).toBe(true);
      // All ten barriers are registered before the train is emitted. They
      // share one matching five-ping calibration, not fifty independent pings.
      let remaining = stream.length;
      for (const [i,item] of stream.entries()) {
        item.onStart(() => {
          const probe = sample?.() ?? {path:cell.path,ageMs:0,rtt:[]}; // a stale one is refused before the action
          bulk?.trigger(); // refuses here, before the action, when its transfer is already over
          slot.started?.();
          calibration.set(item.barrier,{...probe,barrier:item.barrier});
          if (subject) origin ??= meter();
          wire.start(i);
        });
        item.onEnd(() => {
          wire.end(i);
          if (subject) {
            final = meter();
            endLink = link(app,subject).catch(() => null);
          }
          if (remote && restored && route && carried) {
            const revision = route.revision;
            confirmed = link(app,carried).then(restored)
              .then(() => route.revision === revision, () => false);
          }
          remaining--;
          if (!remaining) slot.endLoad?.();
        });
      }
      let returned: Executor|Executor[]|undefined;
      let died: {error:unknown}|undefined;
      try {
        returned = await driver.run(n);
        for (const item of stream) item.stop();
        wire.audited();
      } catch (error) {
        // After the action this may be the route's doing; its witnesses decide below.
        if (!subject || !stream.every(item => item.started)) throw error;
        died = {error};
        for (const item of stream) item.stop();
        wire.audited();
      } finally { if (bulk) await bulk(); }
      const recovered = restored && await confirmed === true;
      if (cut || (!subject && recovered === false)) throw new Error('unverified post-cut subject');
      if (subject) await n.saySide?.();
      const failure = subject ? routeFailure(cell.path,{before:origin!,after:final!,link:await endLink ?? null,
        downOnly:downOnly(cell.scene.id,reader),...(recovered !== undefined && {recovered})}) : null;
      if (died && !failure) throw died.error;
      if (cell.scene.quiet && !bulk) throw new Error('missing concurrent pressure');
      const reports = died ? stream.map(item => item.lost()) : Array.isArray(returned) ? returned : [returned!];
      if (reports.length !== stream.length) throw new Error('incomplete host observations');
      if (remote || reports.every(host => !('wireBytes' in host)))
        diagnostics?.({wire:await wire.diagnostics(remote ? route!.wireBytes : undefined)});
      const trials = await Promise.all(reports.map(async (host,i) => {
        const o = stream[i];
        // Only a local independent observer can supply its own byte count.
        const executor = !remote && 'wireBytes' in host ? host : {...host,wireBytes:await wire.bytes(i)};
        return o.finish(executor,calibration.get(o.barrier),remote ? (subject && !(mac && route!.direct) ? 'standin' : 'real') : 'na',failure ? 'failed' : undefined);
      }));
      slot.witnessed?.(trials,failure);
      trials.forEach((trial,i)=>timing?.observe(stream[i].startedAt,trial.end));
      timing?.collected();
      return trials;
    } finally { await cleanup(clean); }
  });
}
