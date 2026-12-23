import { test, expect } from 'vitest';
import { launchEnvironment } from '../../../e2e/support/scratch-env';
import { control, verifyPin, cutAfterEntry, waitForSnapshot } from './x2';
import { resolve } from 'node:path';
import { spawn, execFileSync } from 'node:child_process';

test('restart cannot inherit an ambient endpoint or service home', () => {
  const poison = { SMINOS_RL10: '/not-a-profile', SMINOS_HOME: '/inert', DAEMON_HOME: '/ignored' };
  const env = launchEnvironment(poison, '/scratch', '/s');
  expect(env.SMINOS_HOME).toBe('/s');
  expect(env.DAEMON_HOME).toBeUndefined();
  expect(launchEnvironment(env, '/scratch', '/s').SMINOS_RL10).toBeUndefined();
});

test('a different checkout cannot stand in for the declared pin', () => {
  const root = resolve(__dirname, '../../..');
  const head = execFileSync('git',['-C',root,'rev-parse','HEAD'],{encoding:'utf8'}).trim();
  expect(() => verifyPin(root, head.slice(0,8))).toThrow();
  expect(() => verifyPin(root, '0'.repeat(40))).toThrow();
});

test('serialized control rejects stale replies and drops private error text', async () => {
  const child = spawn(process.execPath, ['-e', `
    require('node:readline').createInterface({input:process.stdin}).on('line', l => {
      const {id,op}=JSON.parse(l);
      if(op === 'close') return process.exit();
      console.log(JSON.stringify({id:id+1,ok:true,error:'private'}));
    })`]);
  const c = control(child);
  try { await expect(c.ask('status')).rejects.toThrow(/^invalid X2 reply$/); }
  finally { await c.close().catch(() => {}); }
  expect(child.exitCode).not.toBeNull();
});

test('release follows the actual hold, not subscription or requested hold', async () => {
  const events:string[] = [];
  let held = false;
  await waitForSnapshot({
    status: async () => { events.push('read'); const was = held; held = true; return {held:was,entered:0}; },
    release: async () => { events.push('release'); },
  }, async () => { events.push('screen'); });
  expect(events).toEqual(['read','read','screen','release']);
});

test('loss must occur after a confirmed single entry and before releasing its reply', async () => {
  const events:string[] = [];
  const x = {
    status:async () => ({held:true,entered:1}),
    release:async () => {events.push('release');},
  };
  await cutAfterEntry(x, () => events.push('cut'));
  expect(events).toEqual(['cut','release']);
  await expect(cutAfterEntry({...x,status:async()=>({held:true,entered:2})}, () => events.push('oops'))).rejects.toThrow();
  expect(events).not.toContain('oops');
});

test('local wire witness counts both sides of a real profile socket and survives disconnect', async () => {
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { createServer } = await import('node:net');
  const root = mkdtempSync('/tmp/wire-');
  const endpoint = resolve(root,'machine.sock');
  const server = createServer(socket => socket.once('data', () => socket.end('world')));
  try {
    await new Promise<void>(ok=>server.listen(endpoint,ok));
    const child = spawn(process.execPath,['-r',resolve(__dirname,'local-wire.cjs'),'-e',`
      const net=require('node:net');
      const c=net.connect(process.argv[1],()=>c.write('abc'));
      c.resume();
      c.once('close',()=>console.log(global.__rwWire()));
    `,endpoint]);
    let data='';
    child.stdout.on('data', b=>{ data+=b; });
    await new Promise<void>(ok=>child.once('close',()=>ok()));
    expect(data.trim()).toBe('8');
  } finally {
    server.close();
    rmSync(root,{recursive:true,force:true});
  }
});

import { attachControl, endpointOf, fixture, billFinal, sameSide } from './x2';
import { roster } from './scenarios';
import { Observation } from './observation';
import example from './example.json';

test('match process identity against both the launched executable and the private socket peer',()=>{
  const actual = {pid:61,build:'12345678aa123456'};
  expect(endpointOf(actual.pid,actual.build,actual)).toEqual(actual);
  expect(()=>endpointOf(62,actual.build,actual)).toThrow();
  expect(()=>endpointOf(61,null,actual)).toThrow();
  expect(()=>endpointOf(61,'fedcba00fedcba00',actual)).toThrow();
});

test('a reached snapshot unwinds even on a failing screen while a failed cut never releases a held reply',async()=>{
  let released=0;
  const x={status:async()=>({held:true,entered:1,fault:null}),release:async()=>{released++;}};
  await expect(waitForSnapshot(x,async()=>{throw new Error('unexpected paint');})).rejects.toThrow();
  expect(released).toBe(1);
  await expect(cutAfterEntry(x,()=>{throw new Error('did not cut');})).rejects.toThrow();
  expect(released).toBe(1);
});

test('a status fault stays collectable; duplicates after status come from the final drain',async()=>{
  const {key,collection,trial} = example;
  const barrier=trial.sender.barrier;
  const seen:string[]=[];
  const p=await attachControl({
    ask:async(op,params)=>{
      seen.push(op);
      const ok={id:seen.length,ok:true as const};
      if (op==='start') return {...ok,version:fixture,generation:1,cwd:'/scratch',project:'work'};
      if (op==='status') return {...ok,barrier,generation:1,entered:1,normalized:0,snapshots:0,held:true,fault:'witness'};
      if (op==='finish') {
        const {wireBytes,...executor}=trial.executor;
        expect(wireBytes).toBeGreaterThan(0);
        return {...ok,executor,reader:null,olderComplete:false,final:{entered:2,normalized:0,fault:'witness'}};
      }
      if (op==='arm') expect(params?.barrier).toBe(barrier);
      return ok;
    },
    close:async()=>{},
  },{userData:'/scratch',claudeConfigDir:'/scratch/claude-config',sminosHome:'/service',machine:'target',
      rl10Path:'/scratch/mawsd/endpoint/rl10.json',member:'member',endpoint:{pid:61,build:'12345678aa123456'}});
  const witness=await p.arm(barrier,'session','reply');
  await expect(cutAfterEntry(witness,()=>{throw new Error('no cut');})).rejects.toThrow(/fault/);
  const o=new Observation(collection,roster.find(c=>c.key===key)!,0);
  o.start();
  const result=await witness.finish();
  expect(result.olderComplete).toBe(false);
  billFinal(o,result.final);
  const report=o.finish({...result.executor,wireBytes:555},trial.probe,'real');
  expect(report.outcome).toBe('failed');
  expect(report.violations).toContain('duplicate');
  expect(seen).toEqual(['start','arm','status','finish']);
});

test('a stalled controller cannot leave a helper in its own session', async()=>{
  const child=spawn(process.execPath,['-e',`
    const helper=require('node:child_process').spawn(process.execPath,['-e','setTimeout(()=>{},8000)'],{detached:true,stdio:'ignore'});
    process.on('SIGTERM',()=>{});
    require('node:readline').createInterface({input:process.stdin}).on('line',l=>{
      const {id,op}=JSON.parse(l);
      if (op==='pid') console.log(JSON.stringify({id,ok:true,pid:helper.pid}));
    });
    setTimeout(()=>process.exit(1),1700);
  `]);
  const c=control(child,120);
  const id=Number((await c.ask('pid')).pid);
  try {
    expect(id).toBeGreaterThan(1);
    await expect(c.close()).rejects.toThrow();
    await expect.poll(()=>{
      try { process.kill(id,0); return false; } catch { return true; }
    },{timeout:1800}).toBe(true);
  } finally {
    child.kill('SIGKILL');
    if (id>1) try { process.kill(id,'SIGKILL'); } catch { /* already reaped */ }
  }
},6_000);

import { observeWitness, WitnessFault } from './x2';

test('a failed paint preserves the sender prefix, always drains the host and never downgrades a setup error',async()=>{
  const {key,collection,trial}=example;
  const o=new Observation(collection,roster.find(c=>c.key===key)!,0);
  let drains=0;
  const finish=async()=>{
    drains++;
    return {executor:trial.executor,final:{entered:1,normalized:0,fault:null}};
  };
  const failed=await observeWitness(o,finish,async()=>{
    o.start();
    o.mark('feedback');
    throw new WitnessFault('unpainted');
  });
  const report=o.finish(failed,trial.probe,'real');
  expect(report.outcome).toBe('failed');
  expect(report.sender.marks.map(m=>m[0])).toEqual(['feedback']);
  await expect(observeWitness(new Observation(collection,o.cell,0),finish,async()=>{throw new Error('setup');}))
    .rejects.toThrow('setup');
  expect(drains).toBe(2);
});

test('a switch is attached or detached by both sides\' word, never by one alone or by its name',async()=>{
  const barrier='1'.repeat(32)+':A/switch:macos/direct/quick#0';
  const armed=async(sub:string|undefined,reader:string|undefined)=>{
    const p=await attachControl({ask:async op=>({id:1,ok:true as const,
      ...(op==='start' ? {version:fixture,generation:1,cwd:'/w',project:'p'} : {reader})}),close:async()=>{}},
      {sminosHome:'/s',userData:'/u',claudeConfigDir:'/u/claude-config',machine:'B',rl10Path:'/u/rl10',member:'m',endpoint:{pid:2,build:'1'.repeat(16)}});
    return (await p.arm(barrier,'engine',null,sub)).reader;
  };
  expect(await armed('old','attached')).toBe('attached');
  expect(await armed(undefined,'detached')).toBe('detached');
  for (const [sub,reader] of [['old','detached'],[undefined,'attached'],['old',undefined],[undefined,undefined]] as const)
    await expect(armed(sub,reader)).rejects.toThrow(/disagree/);
});

test('a kept reader the page then replaced is the attempt\'s failure; a closed one still current is the rig\'s fault',()=>{
  const {collection,trial}=example;
  const cell=roster.find(c=>c.key==='A/switch:macos/direct/quick')!;
  // The page painted the update and the host wrote it, so only the reader says which kind of switch this was.
  const ended=(armed:'attached'|'detached',current:string|null)=>{
    let now=0;
    const o=new Observation(collection,cell,0,()=>now+=50);
    o.start();
    o.mark('warm');
    o.effect('observed',cell.scene.bytes);
    o.mark('current');
    sameSide(o,armed,'old',current);
    const {barrier}=o;
    return o.finish({barrier,clock:'host',owner:'A',result:'observed',reads:1,repeated:0,wireBytes:9000,marks:[['receive',900],['snapshot',904]],
      hops:{endpoint:'real',daemon:'real',bridge:'real',uplink:'real',inbox:'na'}},{...trial.probe,barrier,path:cell.path},'standin');
  };
  expect(ended('attached','old')).toMatchObject({outcome:'ok',violations:[]});
  expect(ended('detached','new')).toMatchObject({outcome:'ok',violations:[]});
  const replaced=ended('attached','new');
  expect(replaced).toMatchObject({outcome:'failed',violations:['gap']});
  expect(replaced.sender.marks.map(m=>m[0])).toEqual(['warm']);
  expect(ended('attached',null)).toMatchObject({outcome:'ok'}); // no reader left: judged with the host's word, elsewhere
  expect(()=>ended('detached','old')).toThrow(/reader/);
});
