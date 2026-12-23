import { createHash, generateKeyPairSync } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { canonicalize } from 'org-protocol';
import { approvedSsh, checkProfile, issueSeat, acceptSeat, fixtureRequest, readManifest } from './paired';

const roots: string[] = [];
function scratch() {
  const root = realpathSync(mkdtempSync('/tmp/rw-'));
  roots.push(root);
  return root;
}
afterEach(() => { for (const root of roots.splice(0)) rmSync(root,{recursive:true,force:true}); });

const pair = {
  generation:'1'.repeat(32), harness:'2'.repeat(40), product:'3'.repeat(40), sminos:'4'.repeat(40),
  member:'fixture-member', ref:'abcdefghijklmnop', name:'rw-machine', platform:'linux',
  head:'x'.repeat(43), pub:'y'.repeat(43), address:'100.64.1.7', port:5678,
};
const stage = {host:'stage.invalid',org:{id:'test-org'},orgGenesis:'genesis'};
const member = {id:pair.member,role:'member',devices:[{id:'fixture-device',class:'native-mac'}]};
const machine = {ref:pair.ref,name:pair.name,pub:pair.pub,owners:[pair.member]};
function makeManifest() {
  const state = {org:stage.org.id,members:[member],machines:[machine]};
  const bound = {...pair,head:createHash('sha256').update(canonicalize(state)).digest('base64url')};
  const root = scratch();
  const write = (p:string, data:unknown) => writeFileSync(join(root,p),JSON.stringify(data),{mode:0o600});
  const file = join(root,'manifest.json');
  const manifest = {version:'rw-paired.1',role:'client',pair:bound,alias:'rw-example',device:'fixture-device',
    roots:{scratch:root,harness:'/build/rw',product:'/build/product',sminos:'/build/producer'},out:'a'.repeat(64)};
  write('manifest.json',manifest);
  write('binding.json',{generation:pair.generation,role:'client'});
  const org = join(root,'p/org');
  mkdirSync(org,{recursive:true,mode:0o700});
  mkdirSync(join(root,'p/device'),{mode:0o700});
  write('p/device/keys.json',{});
  write('p/org/access.json',{version:1,kind:'access',token:'synthetic',hub:'https://stage.invalid',expires:'2099-01-01T00:00:00Z'});
  const registration = {version:1,signedOut:false,hub:'https://stage.invalid',org:'test-org',member:{id:pair.member},
    device:manifest.device, anchor:{genesis:'genesis',head:bound.head}};
  write('p/org/registration.json',registration);
  write('p/org/chain.json',{chain:[{state}]});
  return {root,file,write,registration};
}

test('the staged device, owner, generation, signed target and staging origin must agree before launch', () => {
  const {root,file,write,registration} = makeManifest();
  const m = readManifest(file,'client');
  expect(checkProfile(m,stage)).toBe(join(root,'p'));
  for (const patch of [{hub:'https://other.invalid'},{signedOut:true},{device:'wrong'},{member:{id:'wrong'}},{anchor:{head:'stale'}}]) {
    write('p/org/registration.json',{...registration,...patch});
    expect(() => checkProfile(m,stage)).toThrow();
  }
  write('p/org/registration.json',registration);
  write('binding.json',{generation:'0'.repeat(32),role:'client'});
  expect(() => checkProfile(m,stage)).toThrow();
  write('binding.json',{generation:pair.generation,role:'client'});
  symlinkSync('/tmp',join(root,'p/claude-config'));
  expect(() => checkProfile(m,stage)).toThrow();
});

test('SSH is fixed stdio control on an approved alias, not a manifest command or fallback DNS input', () => {
  const {root,file} = makeManifest();
  const m = readManifest(file,'client');
  const config = join(root,'ssh_config');
  expect(() => approvedSsh(m.alias,config)).toThrow();
  writeFileSync(config,'Host rw-other\n  HostName target.invalid\n',{mode:0o600});
  expect(() => approvedSsh(m.alias,config)).toThrow();
  writeFileSync(config,'Host rw-example\n  HostName target.invalid\n  ProxyCommand env\n');
  expect(() => approvedSsh(m.alias,config)).toThrow();
  writeFileSync(config,'Host rw-example\n  HostName target.invalid\n');
  expect(approvedSsh(m.alias,config)).toContain('BatchMode=yes');
  expect(() => approvedSsh('-F',config)).toThrow();
});

test('fixture service restricts directory and engine verbs to this generated checkout and replay seats', () => {
  const cwd = '/tmp/rw2-pilot/work';
  const seats = new Set(['first']);
  const check = (name:string,input:unknown) => fixtureRequest(name,input,cwd,seats,new Set(['project']));
  expect(() => check('session.projects.add',{directory:cwd})).not.toThrow();
  expect(() => check('session.projects.add',{directory:'/outside/fixture'})).toThrow();
  expect(() => check('session.stop',{appSessionId:'foreign',reason:'stop'})).toThrow();
  expect(() => check('session.start',{appSessionId:'first',message:{content:'any',display:'any'},options:{command:'execute'}})).toThrow();
  expect(() => check('session.create',{projectId:'project',location:{kind:'directory',path:'/tmp/other'}})).toThrow();
  expect(() => check('daemon.status',undefined)).not.toThrow();
  expect(() => check('machine.identity',undefined)).not.toThrow();
  expect(() => check('daemon.endpoint',{command:'enroll'})).toThrow();
  expect(() => check('constructor',{})).toThrow();
});

test('only a destination-issued, one-use binding of this seat can authorize the paired peer', () => {
  const m = readManifest(makeManifest().file,'client');
  const pair = {...m.pair,initiator:{name:'sender',ref:'fixture-initiator' as typeof m.pair.ref,pub:'sender-pub',platform:'linux' as const}};
  const target = scratch(), initiator = scratch();
  const keys = () => generateKeyPairSync('ed25519',{privateKeyEncoding:{format:'pem',type:'pkcs8'},
    publicKeyEncoding:{format:'pem',type:'spki'}});
  const {privateKey,publicKey} = keys();
  writeFileSync(join(target,'peer-private.pem'),privateKey,{mode:0o600});
  const reset = (key:string) => writeFileSync(join(initiator,'peer-public.pem'),key,{mode:0o600});
  const barrier = 'a'.repeat(32)+':peer/open:linux/direct/quick#0';
  const data = {cwd:'/tmp/rw2-fresh/work',project:'project'};
  const declared = {id:'local-index-id',directory:data.cwd,org:{smnsId:data.project}};
  for (const patch of [{directory:'/tmp/rw2-other/work'},{org:{smnsId:'foreign'}},{org:null},{hub:false},{hidden:true}])
    expect(() => issueSeat(target,pair,stage.org.id,barrier,data,{...declared,...patch})).toThrow();
  const issued = issueSeat(target,pair,stage.org.id,barrier,data,declared);
  expect(() => issueSeat(target,pair,stage.org.id,barrier,data,declared)).toThrow();
  reset(keys().publicKey);
  const accept = () => acceptSeat(initiator,pair,stage.org.id,barrier,issued);
  expect(accept).toThrow();
  reset(publicKey);
  for (const change of [{generation:'f'.repeat(32)},{name:'replacement'},{initiator:{...pair.initiator,pub:'stale'}}])
    expect(() => acceptSeat(initiator,{...pair,...change},stage.org.id,barrier,issued)).toThrow();
  expect(() => acceptSeat(initiator,pair,stage.org.id,barrier+'1',issued)).toThrow();
  for (const patch of [{cwd:'/tmp/rw2-other/work'},{project:'foreign'}])
    expect(() => acceptSeat(initiator,pair,stage.org.id,barrier,{...issued,...patch})).toThrow();
  expect(accept()).toEqual({...data,machine:pair.name,ref:pair.ref,org:stage.org.id});
  expect(accept).toThrow();
});
