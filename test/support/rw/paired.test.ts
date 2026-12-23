import { createHash, generateKeyPairSync } from 'node:crypto';
import { once } from 'node:events';
import { chmodSync, mkdirSync, mkdtempSync, existsSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, linkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { connect, createServer, type AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { canonicalize } from 'org-protocol';
import { NativeRoute } from './route';
import { approvedSsh, checkProfile, issueSeat, acceptSeat, hardware, pairedEndpoint, verifySettle, pairedAdmission, requireCoverage, routeFailure, downOnly, endpointEnv, ownedDepth, checkPeer, fixtureRequest, matchPair, outputDigest, peerBinding, producerPython, readManifest, readPrivate, serialControl, stagedHub, verifyAttempt, withCleanup } from './paired';
import { pressureHost, uploadBytes, uploadFile } from './route-transfer';

const roots: string[] = [];
function scratch() {
  const root = realpathSync(mkdtempSync('/tmp/rw-'));
  roots.push(root);
  return root;
}
afterEach(() => { vi.unstubAllEnvs(); });
afterEach(() => { for (const root of roots.splice(0)) rmSync(root,{recursive:true,force:true}); });

test('a selected relay carries opaque bytes through the private shaper; a cut invalidates its generation', async () => {
  const server = createServer(socket => { socket.on('error', () => socket.destroy()); socket.pipe(socket); });
  await new Promise<void>(ok => server.listen(0,'127.0.0.1',ok));
  const path = join(scratch(),'wire');
  const route = new NativeRoute('linux/relay/quick');
  try {
    const pipe = await route.pairedPipe(path, '127.0.0.1', (server.address() as AddressInfo).port);
    const socket = connect(path);
    try {
      const opaque = Buffer.from([0x16,0x03,0x03,0x01,0x00]);
      socket.write(opaque);
      expect((await once(socket,'data'))[0]).toEqual(opaque);
      expect(route.traffic).toEqual({up:5,down:5});
      const before = route.revision;
      route.dropReplies();
      socket.write(opaque);
      await expect.poll(() => route.droppedBytes).toBe(5);
      route.cut();
      expect(route.revision).toBeGreaterThan(before);
      const rejected = connect(path);
      rejected.on('error',() => undefined);
      await once(rejected,'close');
      expect(route.traffic).toEqual({up:10,down:10});
      route.restore();
    } finally { socket.destroy(); await pipe.close(); }
  } finally { server.close(); }
});

test('only the selected product bundle receives the ws factory, and only for this endpoint', () => {
  const req = createRequire(import.meta.url);
  const root = scratch();
  const file = join(root,'client.cjs');
  writeFileSync(file,"module.exports = [require('https'),require('node:http')];");
  const original = req('https');
  const preload = req('./paired-preload.cjs');
  const hook = preload.install({bundle:root, socket:join(root,'s'), host:'stage.invalid', ref:'abcdefghijklmnop',
    address:'100.65.0.1', alternates:['fd7a:115c:a1e0::12'], port:5678, direct:false});
  try {
    const [https,http] = req(file);
    expect(req('https')).toBe(original);
    expect(https.request).not.toBe(original.request);
    const base = {host:'stage.invalid',port:443,path:'/api/machines/abcdefghijklmnop/socket',
      createConnection:() => undefined, headers:{Upgrade:'websocket'}};
    expect(preload.dial(base,true).createConnection).not.toBe(base.createConnection);
    expect(preload.dial({...base,path:'/api/machines/another/socket'},true).createConnection).toBe(base.createConnection);
    expect(preload.dial({...base,host:'different.invalid'},true).createConnection).toBe(base.createConnection);
    expect(() => preload.dial({...base,host:'fd7a:115c:a1e0::12',path:'/',port:5678},false)).toThrow();
    expect(http.request).not.toBe(req('http').request);
  } finally { hook.deregister(); }
});

const pair = {
  generation:'1'.repeat(32), harness:'2'.repeat(40), product:'3'.repeat(40), sminos:'4'.repeat(40),
  member:'fixture-member', ref:'abcdefghijklmnop', name:'rw-machine', platform:'linux',
  head:'x'.repeat(43), pub:'y'.repeat(43), address:'100.64.1.7', port:5678,
};
const stage = {host:'stage.invalid',org:{id:'test-org'},orgGenesis:'genesis'};
const member = {id:pair.member,role:'member',devices:[{id:'fixture-device',class:'native-mac'}]};
const machine = {ref:pair.ref,name:pair.name,pub:pair.pub,owners:[pair.member]};
function makeManifest(members:unknown[]=[member], owners:'org'|string[]=machine.owners) {
  const state = {org:stage.org.id,members,machines:[{...machine,owners}]};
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

test('explicit private paths only; an alias cannot be an option, command, address or arbitrary hostname', () => {
  const {root,file,manifest,write} = makeManifest();
  expect(readManifest(file,'client')).toEqual(manifest);
  expect(() => readManifest(undefined,'client')).toThrow();
  expect(() => readManifest('manifest.json','client')).toThrow();
  expect(() => readManifest(file,'target')).toThrow();
  for (const patch of [{alias:'-Ffoo'},{alias:'rw-foo;whoami'},{alias:'100.64.0.1'},{alias:'other'},
    {pair:{...pair,product:''}},{pair:{...pair,address:'127.0.0.1'}},{command:'env'},{roots:{...manifest.roots,scratch:'/tmp'}}]) {
    write('manifest.json',{...manifest,...patch});
    expect(() => readManifest(file,'client')).toThrow();
  }
  symlinkSync(file,join(root,'link'));
  expect(() => readPrivate(join(root,'link'))).toThrow();
  chmodSync(file,0o644);
  expect(() => readPrivate(file)).toThrow();
});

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

test('paired staging needs current membership, the selected native device and effective machine ownership', () => {
  const verify = (members:unknown[],owners:'org'|string[]) => {
    const {file} = makeManifest(members,owners);
    checkProfile(readManifest(file,'client'),stage);
  };
  expect(() => verify([member],'org')).toThrow();
  expect(() => verify([{...member,role:'admin'}],'org')).not.toThrow();
  for (const members of [[],[{...member,devices:[]}],[{...member,devices:[{id:'fixture-device',class:'web-cards'}]}]]) {
    expect(() => verify(members,[pair.member])).toThrow();
  }
  expect(() => verify([member],['another'])).toThrow();
});

test('a stale target, checkout, enrollment key, profile generation or incorrect OS does not bind', () => {
  const m = readManifest(makeManifest().file,'client');
  expect(() => matchPair(m.pair,m.pair,'linux/direct/quick')).not.toThrow();
  for (const patch of [{product:'a'.repeat(40)}, {ref:'other-machine-ref'}, {generation:'0'.repeat(32)}, {pub:'z'.repeat(43)}]) {
    expect(() => matchPair(m.pair,{...m.pair,...patch},'linux/direct/quick')).toThrow();
  }
  expect(() => matchPair(m.pair,m.pair,'macos/direct/quick')).toThrow();
});

test('a flag, calibration traffic or fallback cannot certify an attempt', () => {
  const before = {revision:1, up:10,down:20};
  const witness = {revision:1,up:11,down:28,carrier:'relay',stable:true};
  expect(verifyAttempt('linux/relay/quick',before,witness)).toBe(9);
  for (const change of [{up:10},{down:20},{stable:false},{carrier:'direct'},{revision:2}]) {
    expect(() => verifyAttempt('linux/relay/quick',before,{...witness,...change})).toThrow();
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

test('an unsuccessful launch still closes all owned resources in reverse acquisition order', async () => {
  const order:string[] = [];
  await expect(withCleanup(async add => {
    add(async () => {order.push('pipe');});
    add(async () => {order.push('client');throw new Error('refused');});
    throw new Error('setup');
  })).rejects.toThrow();
  expect(order).toEqual(['client','pipe']);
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

test('paired spawn uses only the trusted destination and generated target project', () => {
  const m = readManifest(makeManifest().file,'client');
  const target = {cwd:'/tmp/rw2-pilot/work',project:'scratch'};
  expect(peerBinding(m.pair,'test-org',target)).toEqual({...target,machine:pair.name,ref:pair.ref,org:'test-org'});
  expect(() => peerBinding(m.pair,'test-org',{...target,cwd:'/tmp/rw2-a/../home'})).toThrow();
  expect(() => peerBinding(m.pair,'test-org',{...target,machine:'wrong'})).toThrow();
});

test('parallel observations share one serialized pipe and one teardown', async () => {
  let pending = false;
  let closed = 0;
  const control = serialControl({
    async ask(op) {
      if (pending) throw new Error('overlap');
      pending = true;
      await Promise.resolve();
      pending = false;
      return {ok:true as const,id:1,op};
    },
    async close(){ closed++; },
  });
  const [one,two] = await Promise.all([control.ask('one'),control.ask('two'),control.close(),control.close()]);
  expect([one.op,two.op]).toEqual(['one','two']);
  expect(closed).toBe(1);
  await expect(control.ask('late')).rejects.toThrow();
});


test('paired load is generated and attested at the host, never by reading a same-named client file', async () => {
  const cwd = scratch();
  const session = 'replay-session';
  const pressure = pressureHost(cwd,0);
  const directory = join(cwd,'.claude','desk-uploads',session);
  mkdirSync(directory,{recursive:true});
  const bytes = uploadBytes(0).subarray(0,65536);
  const client = {machine:'fixture',directory:'/not-local',session,ordinal:0,pressure,
    async invoke(){ return {status:'ok',paths:['/not-local/.claude/desk-uploads/'+session+'/bulk.txt']}; }};
  try {
    const {stem} = await pressure.prepare();
    expect(readFileSync(join(cwd,stem+'-0.txt')).equals(bytes)).toBe(true);
    await expect(uploadFile(client,bytes)).rejects.toThrow();
    writeFileSync(join(directory,'bulk.txt'),bytes);
    await uploadFile(client,bytes);
    await expect(pressure.verify(session,'../bulk.txt',bytes.length)).rejects.toThrow();
    writeFileSync(join(directory,'bulk.txt'),'wrong upload');
    await expect(uploadFile(client,bytes)).rejects.toThrow();
  } finally { await pressure.close(); }
});

test('a named silent host has to be enrolled and distinct from the selected target', () => {
  const {file,manifest,write} = makeManifest();
  for (const silent of [pair.ref,'unlisted-silent-ref']) {
    write('manifest.json',{...manifest,pair:{...manifest.pair,silent}});
    expect(() => checkProfile(readManifest(file,'client'),stage)).toThrow();
  }
});

test('missing credentials or expired staging cannot launch an operator slot', () => {
  const {file,write} = makeManifest();
  const m = readManifest(file,'client');
  for (const access of [{token:'synthetic',expires:'2000-01-01T00:00:00Z'},{expires:'2099-01-01T00:00:00Z'}]) {
    write('p/org/access.json',{version:1,kind:'access',hub:'https://stage.invalid',...access});
    expect(() => checkProfile(m,stage)).toThrow();
  }
});

test('the staged output pin catches different ignored bundles and refuses symlinked files', () => {
  const root = scratch();
  const out = join(root,'out');
  mkdirSync(out);
  writeFileSync(join(out,'index.js'),'fixture');
  const first = outputDigest(root);
  writeFileSync(join(out,'index.js'),'changed');
  expect(outputDigest(root)).not.toBe(first);
  symlinkSync(join(out,'index.js'),join(out,'link'));
  expect(() => outputDigest(root)).toThrow();
});

test('preflight refuses every registration, signing or grant obligation that startup can replay', () => {
  const {root,write,file,registration} = makeManifest();
  const client = readManifest(file,'client');
  const clean = {version:1,pending:null,deliveries:[],abandoned:[],lastAsked:null,lastNotified:null};
  for (const [path,state] of [
    ['org/registration.json',{...registration,rekey:{device:'replacement'}}],
    ['device/keys.next.json',{}], ['device/keys.retired.json',{}],
    ['org/signing.json',{...clean,pending:{}}],['org/signing.json',{...clean,deliveries:[{}]}],
    ['org/signing.json',{...clean,abandoned:[{}]}],
    ['org/grants.json',{version:1,issued:[{delivered:'pending'}]}],
    ['org/grants.json',{version:1,issued:[{delivered:'sending'}]}],
  ] as const) {
    write('p/'+path,state);
    expect(() => checkProfile(client,stage)).toThrow();
    rmSync(join(root,'p',path));
    write('p/org/registration.json',registration);
  }
  write('p/org/signing.json',clean);
  write('p/org/grants.json',{version:1,issued:[]});
  expect(checkProfile(client,stage)).toBe(join(root,'p'));
});

test('restaging cannot replace the admitted pair; cold pilots need no silent observer', () => {
  const {root,file,manifest,write} = makeManifest();
  const admitted = pairedAdmission(file);
  write('manifest.json',{...manifest,alias:'rw-replaced'});
  expect(admitted.manifest.alias).toBe('rw-example');
  expect(admitted.config).toBe(join(root,'ssh_config'));
  requireCoverage('A/cold-small',admitted.manifest.pair);
  for (const scene of ['machine/restart','machine/silent','A/wake-attention','B/wake-attention']) {
    expect(() => requireCoverage(scene,admitted.manifest.pair)).toThrow();
  }
  expect(endpointEnv('A/old-peer')).toEqual({MAWS_E2E_ENDPOINT_WITHOUT:'rl2.agent-scope'});
  expect(endpointEnv('B/old-peer')).toEqual({MAWS_E2E_ENDPOINT_WITHOUT:'rl2.send-now,rl2.session-acts'});
  expect(endpointEnv('A/cold-small')).toEqual({});
});

test('a resume seat may be local on the target; peer/open cannot silently become one', () => {
  checkPeer('A/resume-send',3,{ordinal:3});
  checkPeer('peer/open',3,{ordinal:3,engine:'engine',alias:'alias'});
  expect(() => checkPeer('A/resume-send',3,{ordinal:2})).toThrow();
  expect(() => checkPeer('A/resume-send',3,{ordinal:3,engine:'engine',alias:'alias'})).toThrow();
  expect(() => checkPeer('peer/open',3,{ordinal:3})).toThrow();
  expect(() => checkPeer('A/cold-small',3,{ordinal:3})).toThrow();
});

test('a depth hook can arm only its own seat, and browser binding needs an app-created seat', () => {
  const seats = new Set(['terminal','app']);
  const app = new Set(['app']);
  ownedDepth({op:'arm',session:'terminal'},seats,app);
  ownedDepth({op:'bind',session:'app'},seats,app);
  expect(() => ownedDepth({op:'arm',session:'other'},seats,app)).toThrow();
  expect(() => ownedDepth({op:'bind',session:'terminal'},seats,app)).toThrow();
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

test('the launch, machine welcome and trusted on-disk build must all agree before X2 starts', () => {
  const welcome = {pid:123,build:'a'.repeat(16)};
  expect(pairedEndpoint(123,welcome,welcome.build)).toEqual(welcome);
  expect(() => pairedEndpoint(124,welcome,welcome.build)).toThrow();
  expect(() => pairedEndpoint(123,welcome,'b'.repeat(16))).toThrow();
  expect(() => pairedEndpoint(123,welcome,null)).toThrow();
});

test('paired settle requires the approval upstream and the observing leg downstream, counted once', () => {
  const path = 'macos/direct/quick';
  const start = {up:20,down:10,revision:5};
  const mac = {...start,down:17,stable:true,carrier:'direct'};
  const responder = {...mac,down:10,up:31};
  expect(verifySettle(path,start,mac,start,responder)).toBe(18);
  expect(() => verifySettle(path,start,mac,start,mac)).toThrow();
  expect(() => verifySettle(path,start,responder,start,responder)).toThrow();
  expect(() => verifySettle(path,start,mac,start,{...responder,revision:6})).toThrow();
  expect(() => verifySettle(path,start,mac,start,{...responder,carrier:'relay'})).toThrow();
});

test('hardware metadata is restricted to class fields and independently verified outputs', () => {
  const machine = {platform:'macos' as const,arch:'arm64' as const,cpu:'fixture',cores:8,memory:1024,release:'OS-build'};
  const out = 'a'.repeat(64),oldOut = 'b'.repeat(64);
  expect(hardware(out,oldOut,()=>machine)).toEqual({...machine,out,oldOut});
  expect(() => hardware(out,oldOut,()=>({...machine,cores:0}))).toThrow();
  expect(() => hardware(out,oldOut,()=>({...machine,hostname:'not publishable'}))).toThrow();
});
