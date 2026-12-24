// A fresh scratch root for every slot, copied from a private master taken once after enrollment.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { canonicalize } from 'org-protocol';
import { checkProfile, readManifest, stagedHub, type Client } from './paired';
import { patience, restage, restageBoth, restageTarget, snapshot } from './staging';

const dirs:string[]=[], children:ReturnType<typeof spawn>[]=[];
function scratch() {
  const dir=realpathSync(mkdtempSync('/tmp/rw-'));
  dirs.push(dir);
  return dir;
}
beforeEach(()=>{ patience.ms=0; });
afterEach(async()=>{
  for (const child of children.splice(0)) { child.kill('SIGKILL'); if (child.exitCode===null && child.signalCode===null) await once(child,'close'); }
  for (const dir of dirs.splice(0)) rmSync(dir,{recursive:true,force:true});
});

const mac=process.platform==='darwin';
const generation=(digit:string)=>digit.repeat(32);
const hash=(state:unknown)=>createHash('sha256').update(canonicalize(state)).digest('base64url');
const put=(file:string,data:unknown)=>{
  mkdirSync(dirname(file),{recursive:true,mode:0o700});
  writeFileSync(file,typeof data==='string' ? data : JSON.stringify(data),{mode:0o600});
};
const get=(file:string)=>JSON.parse(readFileSync(file,'utf8'));
const files=(dir:string)=>readdirSync(dir,{recursive:true}).map(String).filter(name=>lstatSync(join(dir,name)).isFile()).sort();

const org='fixture-org', host='stage.invalid', ref='abcdefghijklmnop', genesis='genesis';
const devices=['fixture-device','fixture-control'];
const orgState=(version=1,issued=new Date().toISOString(),role='member')=>({org,version,issued,root:{recoveryPub:'recovery'},
  members:[{id:'fixture-member',role,devices:devices.map(id=>({id,class:'native-mac'}))}],
  machines:[{name:'rw-machine',ref,pub:'y'.repeat(43),owners:['fixture-member']}]});
const listing=(session:string,state='idle',machine=ref)=>({revision:5,issued:'2026-12-23T00:00:00.000Z',hash:'h',
  record:{body:{org,machine,session,revision:5,issued:'2026-12-23T00:00:00.000Z',fields:{owners:[],project:'p',lane:'A',state,title:''}},sig:{kid:'k',value:'v'}}});

// Two enrolled profiles as an operator leaves them, each with its private manifest elsewhere.
function rig(state:ReturnType<typeof orgState>=orgState()) {
  const harness=scratch();
  for (const name of ['config','staging']) put(join(harness,'apps/desk-hub/deploy',name+'.json'),{host:name==='staging'?host:'prod.invalid',worker:name,org:{id:org},orgGenesis:genesis});
  const head=hash(state), hub='https://'+host;
  const pair={generation:generation('0'),harness:'2'.repeat(40),product:'3'.repeat(40),sminos:'4'.repeat(40),member:'fixture-member',ref,
    name:'rw-machine',platform:'macos' as const,head,pub:'y'.repeat(43),address:'100.64.1.7',port:5678};
  function side(role:'client'|'target') {
    const root=scratch(), file=join(scratch(),role+'.json');
    put(join(root,'binding.json'),{generation:pair.generation,role});
    put(file,{version:'rw-paired.1',role,pair,out:'a'.repeat(64),roots:{scratch:root,harness,product:'/build/product',sminos:'/build/producer'},
      ...(role==='client' && {alias:'rw-example',device:devices[0],control:devices[1]})});
    return {root,file,master:join(dirname(file),'master-'+role)};
  }
  const client=side('client'), target=side('target');
  function enroll(profile:string,device:string,to:ReturnType<typeof orgState>=state) {
    put(join(profile,'device/keys.json'),{secret:'key of '+device});
    put(join(profile,'org/access.json'),{version:1,kind:'access',token:'token of '+device,hub,expires:'2099-01-01T00:00:00Z'});
    put(join(profile,'org/chain.json'),{chain:[{state:to}]});
    put(join(profile,'org/registration.json'),{version:1,signedOut:false,hub,org,member:{id:'fixture-member'},device,anchor:{genesis,head:hash(to)}});
  }
  enroll(join(client.root,'p'),devices[0]);
  enroll(join(client.root,'control'),devices[1]);
  const endpoint=(root:string)=>join(root,'p/mawsd/endpoint');
  function serve(root:string,to:ReturnType<typeof orgState>=state) {
    put(join(endpoint(root),'org.json'),{org,pinned:{recoveryPub:'recovery'},hashes:[genesis,hash(to)],head:{state:to}});
  }
  put(join(target.root,'p/machine.json'),{version:1,ref,mintedAt:'then'});
  put(join(endpoint(target.root),'enrollment.json'),{state:'org-listed',hub,org,ref,name:'rw-machine',credentials:{clientSecret:'service token'}});
  put(join(endpoint(target.root),'machine-key.json'),{secret:'machine key'});
  put(join(endpoint(target.root),'grants.json'),{version:1,heldKeys:['k'],grants:{},highWater:{}});
  put(join(endpoint(target.root),'records-authority.json'),{version:1,org,hub,recoveryPub:'recovery'});
  put(join(endpoint(target.root),'policy.json'),{read_only:false,ceiling:'plan'});
  serve(target.root);
  return {harness,client,target,endpoint,enroll,serve,state,
    snap(){ snapshot(client.file,'client',harness); snapshot(target.file,'target',harness); }};
}
const rootOf=(file:string)=>get(file).roots.scratch as string;
function staged(file:string,role:'client'|'target',harness:string,digit:string) {
  const made=restage(file,role,harness,generation(digit));
  dirs.push(rootOf(file));
  return made;
}

test('each slot gets a new root with preflight\'s exact layout and modes; the master is only ever copied', () => {
  const {harness,client,snap}=rig();
  const before=get(client.file);
  snap();
  const sealed=files(client.master);
  expect(sealed).toEqual(['control/device/keys.json','control/org/access.json','control/org/chain.json','control/org/registration.json',
    'p/device/keys.json','p/org/access.json','p/org/chain.json','p/org/registration.json','seal.json']);
  expect(staged(client.file,'client',harness,'1')).toEqual({carried:0,removed:false}); // the enrolled root is the operator's

  const first=rootOf(client.file);
  expect(first).not.toBe(client.root);
  expect(get(client.file)).toEqual({...before,pair:{...before.pair,generation:generation('1')},roots:{...before.roots,scratch:first}});
  expect(get(join(first,'binding.json'))).toEqual({generation:generation('1'),role:'client'});
  const m=readManifest(client.file,'client');
  for (const role of ['p','control'] as const) expect(checkProfile(m,stagedHub(m,harness),role)).toBe(join(first,role));
  for (const name of sealed.filter(name=>name!=='seal.json')) {
    const [copy,source]=[join(first,name),join(client.master,name)].map(file=>lstatSync(file));
    expect([copy.mode&0o777,copy.nlink,copy.ino===source.ino]).toEqual([0o600,1,false]);
    expect(readFileSync(join(first,name))).toEqual(readFileSync(join(client.master,name)));
  }
  for (const name of ['','p','p/org','p/device','control/org']) expect(lstatSync(join(first,name)).mode&0o777).toBe(0o700);

  // A slot runs in it; the next restage starts from the master again and drops only the root it made.
  put(join(first,'p/org/listings.json'),{used:true});
  put(join(first,'p/supervisor/host.log'),'used');
  expect(staged(client.file,'client',harness,'2')).toEqual({carried:0,removed:true});
  expect(existsSync(first)).toBe(false);
  expect(existsSync(client.root)).toBe(true);
  expect(files(join(rootOf(client.file),'p'))).toEqual(['device/keys.json','org/access.json','org/chain.json','org/registration.json']);
});

test('the listings the machine has at the hub go forward, a withdrawn one for three slots; other state does not', () => {
  const {harness,target,endpoint,snap}=rig();
  snap();
  staged(target.file,'target',harness,'1');
  const used=endpoint(rootOf(target.file));
  put(join(used,'listings.json'),{a:listing('a'),b:listing('b'),c:listing('c','gone')});
  put(join(used,'notified.json'),{a:{project:'p',pending:1}});
  for (const name of ['projects.json','ops.jsonl','rl10.json']) put(join(used,name),{});
  put(join(used,'signatures/p.jsonl'),'');
  expect(staged(target.file,'target',harness,'2')).toEqual({carried:3,removed:true});
  const next=endpoint(rootOf(target.file));
  expect(readdirSync(next).sort()).toEqual(['enrollment.json','grants.json','listings.json','machine-key.json','notified.json','org.json','policy.json','records-authority.json']);
  expect(Object.keys(get(join(next,'listings.json')))).toEqual(['a','b','c']);
  expect(get(join(next,'notified.json'))).toEqual({a:{project:'p',pending:1}});
  const m=readManifest(target.file,'target');
  expect(()=>checkProfile(m,stagedHub(m,harness))).not.toThrow();
  // Owed until a slot withdraws them. A withdrawal may have been written with the hub's link down, so it goes on, bounded.
  for (const [digit,carried] of [['3',3],['5',3],['6',2]] as const)
    expect(staged(target.file,'target',harness,digit)).toEqual({carried,removed:true});
  expect(Object.keys(get(join(endpoint(rootOf(target.file)),'listings.json')))).toEqual(['a','b']);
  // Another machine's records are not this one's to withdraw.
  put(join(endpoint(rootOf(target.file)),'listings.json'),{a:listing('a','idle','other-machine-ref')});
  expect(()=>restage(target.file,'target',harness,generation('4'))).toThrow(/listings/);
});

test('a master that changed, is missing, or was never settled is refused', () => {
  const {harness,client,target,endpoint,snap}=rig();
  expect(()=>restage(client.file,'client',harness,generation('1'))).toThrow(/no master snapshot/);
  // A pending obligation is not copied away.
  for (const name of ['provisioning.json','retirement.json','delegation.json']) {
    put(join(endpoint(target.root),name),{});
    expect(()=>snapshot(target.file,'target',harness)).toThrow(/pending/);
    rmSync(join(endpoint(target.root),name));
  }
  put(join(client.root,'control/device/keys.next.json'),{});
  expect(()=>snapshot(client.file,'client',harness)).toThrow(/pending/);
  rmSync(join(client.root,'control/device/keys.next.json'));
  expect(existsSync(client.master) || existsSync(target.master)).toBe(false);
  snap();
  expect(()=>snapshot(client.file,'client',harness)).toThrow(/already/);

  const manifest=readFileSync(client.file,'utf8');
  const token=join(client.master,'p/org/access.json'), bytes=readFileSync(token);
  const refused=()=>{
    expect(()=>restage(client.file,'client',harness,generation('1'))).toThrow(/changed since/);
    expect(readFileSync(client.file,'utf8')).toBe(manifest);
  };
  writeFileSync(token,bytes.toString().replace('2099','2098'));
  refused();
  writeFileSync(token,bytes);
  chmodSync(join(client.master,'p/org'),0o750);
  refused();
  chmodSync(join(client.master,'p/org'),0o700);
  put(join(client.master,'p/org/listings.json'),{}); // as an app opened over it would
  refused();
  rmSync(join(client.master,'p/org/listings.json'));
  staged(client.file,'client',harness,'1');
});

test('a snapshot behind the org, or beside a moved grant or sign-in, is refused by name; a new one is taken from the last root', () => {
  const {harness,client,target,endpoint,enroll,serve,state,snap}=rig();
  snap();
  staged(client.file,'client',harness,'1');
  staged(target.file,'target',harness,'1');
  // The last slot's app and daemon adopted a newer head from the hub.
  const next=orgState(2);
  const used=rootOf(client.file), host=rootOf(target.file);
  enroll(join(used,'p'),devices[0],next);
  serve(host,next);
  for (const [side,role] of [[client,'client'],[target,'target']] as const) {
    expect(()=>restage(side.file,role,harness,generation('2'))).toThrow(/org state moved/);
    expect(existsSync(rootOf(side.file))).toBe(true);
  }
  enroll(join(used,'control'),devices[1],next);
  snapshot(client.file,'client',harness,true);
  snapshot(target.file,'target',harness,true);
  for (const side of [client,target]) expect(get(side.file).pair.head).toBe(hash(next));
  expect(readdirSync(dirname(client.file)).sort()).toEqual(['client.json','master-client']);
  staged(client.file,'client',harness,'2');
  staged(target.file,'target',harness,'2');

  // The manifest alone moved: the snapshot is not of the state it names.
  const manifest=get(client.file);
  put(client.file,{...manifest,pair:{...manifest.pair,head:hash(state)}});
  expect(()=>restage(client.file,'client',harness,generation('3'))).toThrow(/not the one the manifest names/);
  put(client.file,manifest);

  const ledger=join(endpoint(rootOf(target.file)),'grants.json');
  put(ledger,{version:1,heldKeys:['k'],grants:{},highWater:{'fixture-member':1}});
  expect(()=>restage(target.file,'target',harness,generation('3'))).toThrow(/key, enrollment or grant/);
  const registration=join(rootOf(client.file),'p/org/registration.json');
  put(registration,{...get(registration),signedOut:true});
  expect(()=>restage(client.file,'client',harness,generation('3'))).toThrow(/signed out/);
});

test('a sign-in ending within a slot, or an admin device due to ask for the weekly signature, is refused', () => {
  const soon=rig();
  put(join(soon.client.root,'control/org/access.json'),{version:1,kind:'access',token:'t',hub:'https://'+host,expires:new Date(Date.now()+10*60_000).toISOString()});
  expect(()=>snapshot(soon.client.file,'client',soon.harness)).toThrow(/sign-in/);
  const issued=new Date(Date.now()-7*86_400_000).toISOString();
  const due=rig(orgState(1,issued,'admin'));
  expect(()=>snapshot(due.client.file,'client',due.harness)).toThrow(/weekly/);
  const member=rig(orgState(1,issued));
  expect(()=>snapshot(member.client.file,'client',member.harness)).not.toThrow();
});

test('nothing is restaged over a slot still running, and a crashed one has ended', async () => {
  const {harness,client,snap}=rig();
  snap();
  staged(client.file,'client',harness,'1');
  const root=rootOf(client.file), manifest=readFileSync(client.file,'utf8');
  const refused=()=>{
    expect(()=>restage(client.file,'client',harness,generation('2'))).toThrow(/still running/);
    expect(readFileSync(client.file,'utf8')).toBe(manifest);
    expect(existsSync(root)).toBe(true);
  };
  const hold=(...args:string[])=>{
    const child=spawn(process.execPath,['-e','setInterval(()=>{},1000)','--',...args],{stdio:'ignore'});
    children.push(child);
    return child;
  };
  const daemon=hold('--dir',join(root,'p/mawsd')); // any process that names the root
  refused();
  daemon.kill('SIGKILL');
  await once(daemon,'close');
  const runner=hold('playwright'); // the runner itself names no root until it launches something
  put(join(root,'run/pid'),String(runner.pid));
  refused();
  runner.kill('SIGKILL');
  await once(runner,'close');
  // One still tearing down, as a helper is when its connection was lost, is waited for.
  patience.ms=30_000;
  const leaving=spawn(process.execPath,['-e','setTimeout(()=>{},1500)','--',join(root,'p/mawsd')],{stdio:'ignore'});
  children.push(leaving);
  expect(staged(client.file,'client',harness,'2')).toEqual({carried:0,removed:true});
  expect(existsSync(root)).toBe(false);
});

test('only a root this tool made, still the one it made, is removed; one that is gone stops nothing', () => {
  const {harness,client,snap}=rig();
  snap();
  staged(client.file,'client',harness,'1');
  const root=rootOf(client.file);
  put(join(root,'binding.json'),{generation:generation('9'),role:'client'}); // restaged by hand since
  expect(staged(client.file,'client',harness,'2')).toEqual({carried:0,removed:false});
  expect(existsSync(root)).toBe(true);
  rmSync(rootOf(client.file),{recursive:true});
  expect(staged(client.file,'client',harness,'3')).toEqual({carried:0,removed:false});
});

test('a target whose last root is gone is refused until the operator says lost', () => {
  const {harness,target,snap}=rig();
  snap();
  staged(target.file,'target',harness,'1');
  rmSync(rootOf(target.file),{recursive:true});
  const before=readFileSync(target.file,'utf8');
  expect(()=>restage(target.file,'target',harness,generation('2'))).toThrow(/sessions it left at the hub/);
  expect(readFileSync(target.file,'utf8')).toBe(before);
  expect(restage(target.file,'target',harness,generation('2'),true)).toEqual({carried:0,removed:false});
  dirs.push(rootOf(target.file));
});

test('one client command restages both sides under one generation, and says nothing private', async () => {
  const {harness,client,target,snap}=rig();
  snap();
  const frames:string[]=[];
  let closed=0;
  const connect=()=>({
    async ask(op:string,{input}:{input:unknown}) {
      frames.push(JSON.stringify({op,input}));
      const reply=restageTarget(target.file,harness,input);
      frames.push(JSON.stringify(reply));
      return {ok:true as const,id:1,...reply};
    },
    async close(){ closed++; },
  });
  const both=async()=>{
    const result=await restageBoth(client.file,harness,connect);
    for (const side of [client,target]) dirs.push(rootOf(side.file));
    return result;
  };
  const said=await both();
  const [mine,theirs]=[client,target].map(side=>get(side.file));
  expect(said).toEqual({client:{carried:0,removed:false},target:{carried:0,removed:false}});
  expect(mine.pair.generation).toMatch(/^[0-9a-f]{32}$/);
  expect(mine.pair.generation).not.toBe(generation('0'));
  expect(theirs.pair).toEqual(mine.pair);
  expect(closed).toBe(1);
  for (const secret of ['key of','token of','machine key','service token',theirs.roots.scratch]) expect(frames.join()).not.toContain(secret);

  // The target refused, or the two manifests differ: the client keeps the root and manifest it had.
  const manifest=readFileSync(client.file,'utf8');
  const kept=async(reason:RegExp)=>{
    const before=readdirSync(dirname(rootOf(client.file))).length;
    await expect(restageBoth(client.file,harness,connect)).rejects.toThrow(reason);
    expect(readFileSync(client.file,'utf8')).toBe(manifest);
    expect(existsSync(rootOf(client.file))).toBe(true);
    return before;
  };
  put(target.file,{...theirs,pair:{...theirs.pair,port:5679}});
  await kept(/target: the two manifests/);
  put(target.file,theirs);
  put(join(target.master,'p/extra'),'');
  await kept(/target: .*changed since/);
  rmSync(join(target.master,'p/extra'));
  await expect(restageBoth(client.file,harness,()=>({...connect(),async ask(){ throw new Error('/private/path'); }}))).rejects.toThrow(/^target: no answer/);
  // One side alone went on (the client died after the target answered): the next run brings them together again.
  restageTarget(target.file,harness,{pair:mine.pair,generation:generation('7')});
  await both();
  expect(get(client.file).pair).toEqual(get(target.file).pair);
});

test('a peer-RPC pair is not restaged: its one-use seat keys are staged by hand', async () => {
  const {harness,client,snap}=rig();
  snap();
  const manifest=get(client.file);
  put(client.file,{...manifest,initiatorAlias:'rw-other',pair:{...manifest.pair,initiator:{name:'sender',ref:'ponmlkjihgfedcba',pub:'z'.repeat(43),platform:'macos'}}} satisfies Client);
  await expect(restageBoth(client.file,harness,()=>{ throw new Error('no connection'); })).rejects.toThrow(/seat/);
});

test.runIf(mac)('a new root is where the runner accepts one', () => {
  const {harness,client,snap}=rig();
  snap();
  staged(client.file,'client',harness,'1');
  expect(rootOf(client.file)).toMatch(/^\/private\/tmp\/rw-[A-Za-z0-9]{6}$/);
});
