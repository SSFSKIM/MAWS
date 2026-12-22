// Prove RW1 admission against the actual files the endpoint writes, without a login or live hub.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { generateSigningKey, NO_CERTIFICATES, stateHash } from 'org-protocol';
import { genesis, memberId, newDevice, successor } from './org-fixtures';
import { writeEnrollment, promoteIfListed, type EnrollContext } from '../../src/endpoint/enroll';
import { EndpointOrg } from '../../src/endpoint/org-sync';
import { readOrMintMachineRef } from '../../src/shared/machine/identity-file';
import { EndpointState } from '../../src/endpoint/state/store';
import { checkProfile, readManifest, readPrivate } from '../support/rw/paired';

const dirs:string[]=[];
function scratch() {
  const root = realpathSync(mkdtempSync('/tmp/rw-'));
  dirs.push(root);
  return root;
}
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir,{recursive:true,force:true}); });

test('target preflight accepts a fresh enrollment but not a different authority, key or pending work', async () => {
  const pair = {generation:'1'.repeat(32),harness:'2'.repeat(40),product:'3'.repeat(40),sminos:'4'.repeat(40),
    name:'rw-machine',platform:'linux',address:'100.64.1.7',port:5678};
  const stage = {host:'stage.invalid',org:{id:'test-org'}};
  const root = scratch();
  const write = (p:string, data:unknown) => writeFileSync(join(root,p),JSON.stringify(data),{mode:0o600});
  const endpoint = 'p/mawsd/endpoint/';
  mkdirSync(join(root,endpoint),{mode:0o700,recursive:true});
  const ref = readOrMintMachineRef(join(root,'p'));
  const owner = memberId(), admin = await newDevice('fixture-admin');
  const key = await generateSigningKey(true);
  const first = await genesis(stage.org.id,owner,admin,await generateSigningKey());
  const head = await successor(first,[admin],s => {
    s.machines.push({name:pair.name,ref,pub:key.pub,owners:[owner]});
    s.machineNames.push({name:pair.name,ref});
  });
  const expected = {...stage,orgGenesis:await stateHash(first.state)};
  const bound = {...pair,ref,member:owner,pub:key.pub,head:await stateHash(head.state)};
  write('target.json',{version:'rw-paired.1',role:'target',pair:bound,out:'a'.repeat(64),
    roots:{scratch:root,harness:'/build/rw',product:'/build/product',sminos:'/build/producer'}});
  write('binding.json',{generation:pair.generation,role:'target'});
  const state = EndpointState.open(join(root,endpoint));
  const log = () => {};
  const org = new EndpointOrg(state,{log});
  const ctx:EnrollContext = {state,org,ref,log,recordsMoved(){},keyChanged(){},lifecycle:run=>run(),
    deps:{now:Date.now,fetch:async()=>{throw new Error('no network');},sleep:async()=>{}}};
  const hub = 'https://stage.invalid';
  const {keys:roots,recoveryPub} = first.state.root;
  await writeEnrollment(ctx,key,false,{version:1,state:'hub-confirmed',org:stage.org.id,hub,ref,name:pair.name,
    enrollment:'synthetic',credentials:{clientId:'fixture',clientSecret:'fixture'},at:first.state.issued},{roots,recoveryPub});
  await org.sync(async since => ({head,chain:[first,head].slice(since),transitions:[],certificates:NO_CERTIFICATES,more:false}));
  expect(await promoteIfListed(ctx)).toBe(true);
  const m = readManifest(join(root,'target.json'),'target');
  const checkTarget = () => checkProfile(m,expected);
  expect(checkTarget()).toBe(join(root,'p'));
  // A crash can leave a valid successor on disk before the registration
  // anchor advances. The app will adopt it even if the owners didn't change.
  const next = await successor(head,[admin]);
  write(endpoint+'org.json',{...state.org,head:next});
  expect(checkTarget).toThrow();
  write(endpoint+'org.json',state.org);
  const client = scratch();
  const device = admin.device.id;
  const local = (name:string, data:unknown) => writeFileSync(join(client,name),JSON.stringify(data),{mode:0o600});
  mkdirSync(join(client,'p/device'),{mode:0o700,recursive:true});
  mkdirSync(join(client,'p/org'),{mode:0o700});
  local('binding.json',{generation:bound.generation,role:'client'});
  local('p/device/keys.json',{});
  local('p/org/access.json',{version:1,hub,kind:'access',token:'synthetic',expires:'2099-01-01T00:00:00Z'});
  local('p/org/registration.json',{version:1,hub,signedOut:false,org:stage.org.id,member:{id:owner},device,
    anchor:{genesis:expected.orgGenesis,head:bound.head,version:head.state.version}});
  const checkClient = () => checkProfile({version:m.version,role:'client',roots:{...m.roots,scratch:client},
    alias:'rw-example',device,pair:m.pair,out:m.out},expected);
  local('p/org/chain.json',{chain:[first,head]});
  expect(checkClient()).toBe(join(client,'p'));
  local('p/org/chain.json',{chain:[first,head,next]});
  expect(checkClient).toThrow();
  const marker = endpoint+'records-authority.json';
  const actual = {version:1,org:stage.org.id,hub,recoveryPub};
  expect(readPrivate(join(root,marker))).toEqual(actual);
  for (const patch of [{org:'other'},{hub:'https://other.invalid'},{recoveryPub:'other'},{version:2}]) {
    write(marker,{...actual,...patch});
    expect(checkTarget).toThrow();
  }
  rmSync(join(root,marker));
  expect(checkTarget).toThrow();
  write(marker,actual);
  write(endpoint+'org.json',{...state.org,head:{...head,state:{...head.state,root:{...head.state.root,recoveryPub:'other'}}}});
  expect(checkTarget).toThrow();
  write(endpoint+'org.json',{...state.org,pinned:{roots,recoveryPub:'other'}});
  expect(checkTarget).toThrow();
  write(endpoint+'org.json',state.org);
  expect(() => checkProfile({...m,pair:{...m.pair,pub:'different'}},expected)).toThrow();
  write(endpoint+'enrollment.json',{...state.enrollment,hub:'https://prod.invalid'});
  expect(checkTarget).toThrow();
  write(endpoint+'enrollment.json',state.enrollment);
  expect(checkTarget()).toBe(join(root,'p'));
  for (const name of ['provisioning.json','retirement.json','handoff.json','rl10.json']) {
    write(endpoint+name,{version:1});
    expect(checkTarget).toThrow();
    rmSync(join(root,endpoint+name));
  }
  mkdirSync(join(root,'p/supervisor'));
  expect(checkTarget).toThrow();
});
