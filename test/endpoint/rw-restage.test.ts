// What a restaged machine (test/support/rw/staging.ts) really is to the endpoint: the same identity over a copy of its
// enrollment, whose earlier slots are still listed at the hub. Against the files and records the endpoint itself writes.
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { generateSigningKey, importSigningKey, isListingGone, NO_CERTIFICATES, stateHash, verifyListing, type Listing, type Signed } from 'org-protocol';
import { genesis, memberId, newDevice, successor } from './org-fixtures';
import { promoteIfListed, writeEnrollment, type EnrollContext } from '../../src/endpoint/enroll';
import type { HubUpFrame } from '../../src/endpoint/hub-link';
import { Listings, type SessionReport } from '../../src/endpoint/listings';
import { EndpointOrg } from '../../src/endpoint/org-sync';
import { EndpointState } from '../../src/endpoint/state/store';
import { readOrMintMachineRef } from '../../src/shared/machine/identity-file';
import { restage, snapshot } from '../support/rw/staging';

const dirs:string[]=[];
function scratch() {
  const root = realpathSync(mkdtempSync('/tmp/rw-'));
  dirs.push(root);
  return root;
}
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir,{recursive:true,force:true}); });

test('a restaged endpoint opens on the same enrollment, and withdraws at the hub what the slot before it listed', async () => {
  const harness = scratch(), root = scratch(), file = join(scratch(),'target.json');
  const write = (path:string,data:unknown) => writeFileSync(path,JSON.stringify(data),{mode:0o600});
  mkdirSync(join(harness,'apps/desk-hub/deploy'),{recursive:true});
  const stateDir = (at:string) => join(at,'p/mawsd/endpoint');
  mkdirSync(stateDir(root),{mode:0o700,recursive:true});
  const ref = readOrMintMachineRef(join(root,'p'));
  const owner = memberId(), admin = await newDevice('fixture-admin'), key = await generateSigningKey(true);
  const first = await genesis('test-org',owner,admin,await generateSigningKey());
  const head = await successor(first,[admin],s => {
    s.machines.push({name:'rw-machine',ref,pub:key.pub,owners:[owner]});
    s.machineNames.push({name:'rw-machine',ref});
  });
  write(join(harness,'apps/desk-hub/deploy/staging.json'),{host:'stage.invalid',worker:'stage',org:{id:'test-org'},orgGenesis:await stateHash(first.state)});
  write(file,{version:'rw-paired.1',role:'target',out:'a'.repeat(64),
    roots:{scratch:root,harness,product:'/build/product',sminos:'/build/producer'},
    pair:{generation:'0'.repeat(32),harness:'2'.repeat(40),product:'3'.repeat(40),sminos:'4'.repeat(40),name:'rw-machine',
      platform:'macos',address:'100.64.1.7',port:5678,ref,member:owner,pub:key.pub,head:await stateHash(head.state)}});
  const serve = async (since:number) => ({head,chain:[first,head].slice(since),transitions:[],certificates:NO_CERTIFICATES,more:false});

  // The enrollment, through the endpoint's own writers.
  const state = EndpointState.open(stateDir(root)), log = () => {};
  const org = new EndpointOrg(state,{log});
  const ctx:EnrollContext = {state,org,ref,log,recordsMoved(){},keyChanged(){},lifecycle:run=>run(),
    deps:{now:Date.now,fetch:async()=>{throw new Error('no network');},sleep:async()=>{}}};
  const {keys:roots,recoveryPub} = first.state.root;
  await writeEnrollment(ctx,key,false,{version:1,state:'hub-confirmed',org:'test-org',hub:'https://stage.invalid',ref,name:'rw-machine',
    enrollment:'synthetic',credentials:{clientId:'fixture',clientSecret:'fixture'},at:first.state.issued},{roots,recoveryPub});
  await org.sync(serve);
  expect(await promoteIfListed(ctx)).toBe(true);
  snapshot(file,'target',harness);

  // One slot's daemon over whatever root the manifest names.
  let digit = 0;
  async function slot() {
    const made = restage(file,'target',harness,String(++digit).repeat(32));
    const at = JSON.parse(readFileSync(file,'utf8')).roots.scratch as string;
    dirs.push(at);
    const state = EndpointState.open(stateDir(at));
    expect(state.refusing).toBeNull();
    expect(state.enrolled).toBe(true);
    const org = new EndpointOrg(state,{log});
    expect(await org.sync(serve)).toMatchObject({adopted:0,caughtUp:true}); // no rollback, no fork: the mark is the head's
    const machineKey = await importSigningKey(state.machineKey!.jwk);
    const sent:Signed<Listing>[] = [];
    const listings = new Listings({ref:()=>ref,key:()=>({key:machineKey,keyId:state.machineKey!.keyId}),
      head:()=>({state:org.head().state,certificates:NO_CERTIFICATES}),now:Date.now,relays:()=>true,log,
      send:(frame:HubUpFrame)=>{ if (frame.t === 'listing') sent.push(frame.record as Signed<Listing>); return true; },
      store:{read:()=>state.listings,write:next=>state.setListings(next)}});
    const report = (session:string):SessionReport => ({session,project:'p-'+digit,lane:'A',state:'idle',title:'',owners:['@machine']});
    // sminos's first restatement: what the file lists and no session answers for has left (members.ts `restated`).
    const restated = async () => { for (const session of Object.keys(state.listings)) if (!isListingGone(state.listings[session].record.body)) await listings.gone(session); };
    return {at,made,sent,listings,report,restated,state};
  }

  const one = await slot();
  expect(one.made.carried).toBe(0);
  await one.restated();
  for (const session of ['s1','s2']) await one.listings.report(one.report(session));
  const held = new Map(one.sent.map(record => [record.body.session,record.body.revision]));
  expect([...held.keys()]).toEqual(['s1','s2']);

  const two = await slot();
  expect(two.made).toEqual({carried:2,removed:true});
  await two.restated();
  expect(two.sent.map(({body}) => [body.session,body.fields.state])).toEqual([['s1','gone'],['s2','gone']]);
  for (const record of two.sent) {
    expect(record.body.revision).toBeGreaterThan(held.get(record.body.session)!); // so the hub takes it
    expect(await verifyListing(head.state,record,NO_CERTIFICATES,new Date())).toMatchObject({ok:true});
  }
  await two.listings.report(two.report('s3'));

  const three = await slot();
  expect(three.made.carried).toBe(3); // s3, and the two withdrawals, whose arrival nothing on disk proves
  await three.listings.welcome(); // a withdrawal slot two wrote with its link down leaves here
  expect(three.sent.filter(({body}) => body.fields.state === 'gone').map(({body}) => body.session)).toEqual(['s1','s2']);
  three.sent.length = 0;
  await three.restated();
  expect(three.sent.map(({body}) => body.session)).toEqual(['s3']);
});
