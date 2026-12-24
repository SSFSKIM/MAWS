import { createHash, generateKeyPairSync } from 'node:crypto';
import { chmodSync, mkdirSync, mkdtempSync, existsSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, linkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { canonicalize } from 'org-protocol';
import { approvedSsh, checkProfile, issueSeat, acceptSeat, routeFailure, downOnly, fixtureRequest, matchPair, producerPython, readManifest, stagedHub } from './paired';

const roots: string[] = [];
function scratch() {
  const root = realpathSync(mkdtempSync('/tmp/rw-'));
  roots.push(root);
  return root;
}
afterEach(() => { vi.unstubAllEnvs(); });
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
  return {root,file,manifest,write,registration};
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

// The shared deployments of a pretend harness checkout, and a separate test hub beside the manifests.
const deployed = (worker:string) => ({worker,host:worker+'.example-account.workers.dev',org:{id:worker+'-org'},orgGenesis:worker.padEnd(43,'x')});
const shared = [deployed('fake-hub'),deployed('fake-hub-staging')];
const separate = {host:'rw-fixture.example-account.workers.dev',worker:'rw-fixture',org:'rw-fixture-org',orgGenesis:'g'.repeat(43)};
function hubFixture() {
  const harness = scratch();
  const deploy = join(harness,'apps/desk-hub/deploy');
  mkdirSync(deploy,{recursive:true});
  for (const [i,name] of ['config','staging'].entries()) writeFileSync(join(deploy,name+'.json'),JSON.stringify(shared[i]));
  const {file,manifest,write,registration,root} = makeManifest();
  const hub = join(scratch(),'hub.json');
  const digest = () => createHash('sha256').update(readFileSync(hub)).digest('hex');
  const put = (data:unknown) => writeFileSync(hub,JSON.stringify(data),{mode:0o600});
  put(separate);
  const manifestFor = (patch:object={},pairPatch:object={hub:digest()}) => {
    write('manifest.json',{...manifest,hub,...patch,pair:{...manifest.pair,...pairPatch}});
    return readManifest(file,'client');
  };
  return {harness,hub,put,manifestFor,write,registration,root,plain:() => { write('manifest.json',manifest); return readManifest(file,'client'); }};
}

test('without a named test hub the pinned staging file is still the one read', () => {
  const {harness,plain} = hubFixture();
  expect(stagedHub(plain(),harness)).toEqual(shared[1]);
});

test('a named test hub replaces staging, and a profile of either hub is refused at the other', () => {
  const {harness,manifestFor,write,registration,root} = hubFixture();
  const m = manifestFor();
  const named = stagedHub(m,harness);
  expect(named).toEqual({host:separate.host,org:{id:separate.org},orgGenesis:separate.orgGenesis});
  expect(() => checkProfile(m,named)).toThrow(); // enrolled at stage.invalid
  const hub = 'https://'+separate.host;
  const state = {org:separate.org,members:[member],machines:[machine]};
  const head = createHash('sha256').update(canonicalize(state)).digest('base64url');
  write('p/org/registration.json',{...registration,hub,org:separate.org,anchor:{genesis:separate.orgGenesis,head}});
  write('p/org/access.json',{version:1,kind:'access',token:'synthetic',hub,expires:'2099-01-01T00:00:00Z'});
  write('p/org/chain.json',{chain:[{state}]});
  const enrolled = {...m,pair:{...m.pair,head}};
  expect(checkProfile(enrolled,named)).toBe(join(root,'p'));
  expect(() => checkProfile(enrolled,stagedHub({...enrolled,hub:undefined,pair:{...enrolled.pair,hub:undefined}},harness))).toThrow();
});

test('client and target cannot disagree: the digest is in the pair both compare, and one half alone never means staging', () => {
  const {harness,put,manifestFor} = hubFixture();
  const m = manifestFor();
  expect(() => matchPair(m.pair,{...m.pair},'linux/direct/quick')).not.toThrow();
  for (const hub of ['0'.repeat(64),undefined]) expect(() => matchPair(m.pair,{...m.pair,hub},'linux/direct/quick')).toThrow();
  const refused = (other:typeof m) => expect(() => stagedHub(other,harness)).toThrow('expected a private test hub');
  refused(manifestFor({hub:undefined}));
  refused(manifestFor({},{}));
  put({...separate,org:'another-org'}); // the file changed after both manifests were written
  refused(m);
});

test('the test hub is a private file outside any repository: canonical, 0600, one link, nothing but the four fields', () => {
  const {harness,hub,put,manifestFor} = hubFixture();
  const accepted = (m=manifestFor()) => stagedHub(m,harness);
  const refused = (m=manifestFor()) => expect(() => accepted(m)).toThrow('expected a private test hub');
  chmodSync(hub,0o640);
  refused();
  chmodSync(hub,0o600);
  symlinkSync(hub,hub+'.alias');
  refused(manifestFor({hub:hub+'.alias'}));
  linkSync(hub,hub+'.second');
  refused();
  rmSync(hub+'.second');
  accepted();
  const repository = join(dirname(hub),'.git');
  writeFileSync(repository,'gitdir: elsewhere'); // a worktree's .git is a file
  refused();
  rmSync(repository);
  for (const extra of [{account:'fake'},{ownerEmail:'nobody@example.invalid'},{orgGenesis:undefined}]) {
    put({...separate,...extra});
    refused();
  }
});

test('a test hub naming production or shared staging, by host, Worker, alias, org or genesis, is refused', () => {
  const {harness,put,manifestFor} = hubFixture();
  const refused = (patch:object) => {
    put({...separate,...patch});
    expect(() => stagedHub(manifestFor(),harness),JSON.stringify(patch)).toThrow('expected a private test hub');
  };
  for (const {worker,host,org,orgGenesis} of shared) {
    for (const patch of [{worker,host},{worker,host:worker+'.other-account.workers.dev'},{worker},{host},{org:org.id},{orgGenesis},
      {worker:'preview-'+worker,host:'preview-'+worker+'.example-account.workers.dev'}]) refused(patch);
  }
  // Only the host's own https origin can be meant: no scheme, port, path, credentials, other domain or loopback.
  for (const host of ['http://'+separate.host,'https://'+separate.host,separate.host+':8443',separate.host+'/api','user@'+separate.host,
    'rw-fixture.example.invalid','RW-fixture.example-account.workers.dev','rw-fixture','127.0.0.1','localhost']) refused({host});
  refused({worker:'rw-other'}); // not the Worker its host names
});

test('the refusal reads the checkout\'s own deployments', () => {
  const {put,manifestFor} = hubFixture();
  const repo = join(__dirname,'../../..');
  expect(() => stagedHub(manifestFor(),repo)).not.toThrow();
  for (const name of ['config','staging']) {
    const {worker,host,org,orgGenesis} = JSON.parse(readFileSync(join(repo,'apps/desk-hub/deploy',name+'.json'),'utf8'));
    put({worker,host,org:org.id,orgGenesis});
    expect(() => stagedHub(manifestFor(),repo)).toThrow('expected a private test hub');
  }
});

test('what a route did after the action is named: down, switched, redialed, silent, or not recovered', () => {
  const path='macos/direct/quick';
  const before={revision:3,up:10,down:20};
  const after={revision:3,up:11,down:28};
  const link={carrier:'direct' as string|null,stable:true,switched:false};
  expect(routeFailure(path,{before,after,link})).toBeNull();
  expect(routeFailure(path,{before,after,link:null})).toBe('link down');
  expect(routeFailure(path,{before,after,link:{...link,carrier:'relay'}})).toBe('carrier switched');
  expect(routeFailure(path,{before,after,link:{...link,switched:true}})).toBe('carrier switched');
  expect(routeFailure(path,{before,after,link:{...link,stable:false}})).toBe('redialed');
  expect(routeFailure(path,{before,after:{...after,revision:5},link})).toBe('redialed');
  expect(routeFailure(path,{before,after:{...after,down:20},link})).toBe('no traffic');
  // After a deliberate cut a new generation is what recovery is.
  const redialed={...after,revision:6};
  expect(routeFailure(path,{before,after:redialed,link:{...link,stable:false},recovered:true})).toBeNull();
  expect(routeFailure(path,{before,after:redialed,link,recovered:false})).toBe('recovery unconfirmed');
  expect(routeFailure(path,{before,after,link,recovered:true})).toBe('no traffic');
  expect(routeFailure(path,{before,after:redialed,link:null,recovered:false})).toBe('link down');
});

test('only a switch back to a reader the app kept may finish with nothing sent up, and it still needs its update down', () => {
  const path='macos/direct/quick';
  const before={revision:3,up:10,down:20};
  const link={carrier:'direct' as string|null,stable:true,switched:false};
  const down={revision:3,up:10,down:28}, up={revision:3,up:11,down:20};
  expect(downOnly('A/switch','attached')).toBe(true);
  expect(downOnly('B/switch','attached')).toBe(true);
  for (const [scene,reader] of [['A/switch','detached'],['A/switch',undefined],['A/short-drop','attached'],['B/send','attached']] as const)
    expect(downOnly(scene,reader)).toBe(false);
  expect(routeFailure(path,{before,after:down,link})).toBe('no traffic');
  expect(routeFailure(path,{before,after:down,link,downOnly:true})).toBeNull();
  expect(routeFailure(path,{before,after:up,link,downOnly:true})).toBe('no traffic');
  expect(routeFailure(path,{before,after:{...down,revision:4},link,downOnly:true})).toBe('redialed');
});

// Stand-ins answer the version probe only; each sits in its own directory, as `python3`.
function interpreter(dir:string,body:string) {
  mkdirSync(dir);
  writeFileSync(join(dir,'python3'),'#!/bin/sh\n'+body+'\n',{mode:0o700});
  return join(dir,'python3');
}

test('the producer interpreter is the first fixed candidate that really is Python 3.12', () => {
  const root = scratch();
  const wrong = interpreter(join(root,'wrong'),'echo 3 14');
  const good = interpreter(join(root,'good'),'echo 3 12');
  const later = interpreter(join(root,'later'),'echo 3 12');
  expect(producerPython([good,later])).toBe(good);
  expect(producerPython([wrong,good])).toBe(good);
  expect(producerPython([join(root,'absent/python3'),good])).toBe(good);
});

test('a wrong, failing or missing interpreter is refused, and the probe writes nothing', () => {
  const root = scratch();
  const older = interpreter(join(root,'older'),'echo 3 11');
  const newer = interpreter(join(root,'newer'),'echo 3 14');
  const failing = interpreter(join(root,'failing'),'echo 3 12; exit 1');
  const before = readdirSync(root,{recursive:true}).sort();
  for (const candidate of [older,newer,failing,join(root,'absent/python3')])
    expect(() => producerPython([candidate])).toThrow(/Python 3\.12/);
  expect(readdirSync(root,{recursive:true}).sort()).toEqual(before);
});

const framework = '/Library/Frameworks/Python.framework/Versions/3.12/bin/python3';
test('`python3` on the helper PATH is kept when it is 3.12', () => {
  const root = scratch();
  interpreter(join(root,'bin'),'echo 3 12');
  vi.stubEnv('PATH',join(root,'bin'));
  expect(producerPython()).toBe('python3');
});

test.skipIf(process.platform !== 'darwin' || !existsSync(framework))(
  'a newer `python3` on the helper PATH gives way to the installed macOS 3.12', () => {
    const root = scratch();
    interpreter(join(root,'bin'),'echo 3 14');
    vi.stubEnv('PATH',join(root,'bin'));
    expect(producerPython()).toBe(framework);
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
