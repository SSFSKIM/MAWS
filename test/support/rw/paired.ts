// Paired X1 uses two separately prepared manifests. A client's manifest
// neither names a remote path nor authorizes a target application.
import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { arch, cpus, release, totalmem } from 'node:os';
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { isIPv4, isIPv6 } from 'node:net';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { canonicalize, LISTING_GONE } from 'org-protocol';
import { MachineRefSchema } from '../../../src/shared/machine/ref.ts';
import { paths } from './scenarios.ts';
import { verifyPin, type control } from './x2.ts';

const pin = z.string().regex(/^[0-9a-f]{40}$/);
const id = z.string().regex(/^[A-Za-z0-9_:-]{1,128}$/);
const root = z.string().refine(s => isAbsolute(s) && s === resolve(s) && s !== '/');
const scratch = root.refine(s => /^\/(private\/)?tmp\/rw-[a-zA-Z0-9_-]{6,20}$/.test(s));
const machine = z.strictObject({name:z.string().regex(/^[A-Za-z0-9_-]+$/),ref:MachineRefSchema,pub:id,platform:z.enum(['macos','linux'])});
export function tailAddress(ip:string) {
  return (isIPv4(ip) && ip.startsWith('100.') && +ip.split('.')[1] >= 64 && +ip.split('.')[1] < 128) ||
    (isIPv6(ip) && ip.startsWith('fd7a:115c:a1e0:'));
}
const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
const common = z.strictObject({
  hub:sha256.optional(), // digest of the separate test hub's file (stagedHub); absent, the pinned staging.json
  initiator:machine.optional(), silent:MachineRefSchema.optional(), calibration:z.literal(true).optional(),
  generation:z.string().regex(/^[a-f0-9]{32}$/),
  harness:pin, product:pin, sminos:pin,
  member:id, ref:MachineRefSchema, name:z.string().regex(/^[A-Za-z0-9_][A-Za-z0-9_-]{0,63}$/),
  platform:z.enum(['macos','linux']), head:id, pub:id,
  address:z.string().refine(ip => isIPv4(ip) && tailAddress(ip)),
  alternates:z.array(z.string().refine(tailAddress)).optional(),
  port:z.int().min(1024).max(65535),
});
const base = {
  version:z.literal('rw-paired.1'), pair:common,
  roots:z.strictObject({scratch,harness:root,product:root,sminos:root}),
  out:sha256,
  hub:root.optional(),
};
const client = z.strictObject({...base,role:z.literal('client'),alias:z.string().regex(/^rw-[a-z0-9][-a-z0-9]{1,48}$/),
  old:z.strictObject({root,pin,out:base.out}).optional(),
  initiatorAlias:z.string().regex(/^rw-[a-z0-9][-a-z0-9]{1,48}$/).optional(),device:id, control:id.optional(), responder:id.optional()});
const target = z.strictObject({...base,role:z.literal('target'),asInitiator:z.literal(true).optional()});
export type Client = z.infer<typeof client>;
export type Target = z.infer<typeof target>;
export type Manifest = Client | Target;
type Pair = Manifest['pair'];
export type Stage = {host:string;org:{id:string};orgGenesis:string};

export function check(ok:unknown):asserts ok {
  if (!ok) throw new Error('paired scratch binding refused');
}
export function privatePath(file:string,dir=false) {
  const s = lstatSync(file);
  check(isAbsolute(file) && file === realpathSync(file) && s.uid === process.getuid!() && (s.mode & 0o077) === 0 &&
    (dir ? s.isDirectory() : s.isFile() && s.nlink === 1));
}
// A separate, temporary test hub: a private file each actor holds, bound by its digest in the pair.
// Only the host is written, so https on its own origin is all it can mean.
const testHub = z.strictObject({
  host:z.string().regex(/^[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/), worker:z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/),
  org:id, orgGenesis:z.string().regex(/^[A-Za-z0-9_-]{43}$/),
});
const deployment = z.object({host:z.string(),worker:z.string(),org:z.object({id:z.string()}),orgGenesis:z.string()});

export function stagedHub(m:Manifest,harness:string):Stage {
  const deployed = (name:string):unknown => JSON.parse(readFileSync(join(harness,'apps/desk-hub/deploy',name+'.json'),'utf8'));
  if (!m.hub && !m.pair.hub) return deployed('staging') as Stage;
  try {
    check(m.hub && m.pair.hub);
    privatePath(m.hub);
    for (let dir = dirname(m.hub);;dir = dirname(dir)) {
      check(!existsSync(join(dir,'.git')));
      if (dir === dirname(dir)) break;
    }
    const bytes = readFileSync(m.hub);
    check(createHash('sha256').update(bytes).digest('hex') === m.pair.hub);
    const {host,worker,org,orgGenesis} = testHub.parse(JSON.parse(bytes.toString('utf8')));
    check(host.split('.')[0] === worker);
    for (const name of ['config','staging']) {
      const shared = deployment.parse(deployed(name));
      // `<alias>-<worker>` is a preview alias, which reaches that Worker's own objects.
      check(host !== shared.host && worker !== shared.worker && !worker.endsWith('-' + shared.worker) &&
        org !== shared.org.id && orgGenesis !== shared.orgGenesis);
    }
    return {host,org:{id:org},orgGenesis};
  } catch {
    // Fixed text: the file's path and names stay private.
    throw new Error('expected a private test hub, separate from production and staging, with its digest in the pair');
  }
}
export function readPrivate(file:string):unknown {
  privatePath(file);
  return JSON.parse(readFileSync(file,'utf8'));
}
export function readManifest(path:string|undefined,role:'client'):Client;
export function readManifest(path:string|undefined,role:'target'):Target;
export function readManifest(path:string|undefined,role:'client'|'target'):Manifest {
  try {
    check(path && isAbsolute(path));
    return (role === 'client' ? client : target).parse(readPrivate(path));
  } catch {
    throw new Error('expected a private absolute paired ' + role + ' manifest');
  }
}

export function matchPair(expected:Pair,actual:unknown,path:string) {
  check(paths.includes(path) && path.startsWith(expected.platform + '/') && isDeepStrictEqual(expected,actual));
}

function safeTree(directory:string) {
  for (const name of readdirSync(directory)) {
    const file = join(directory,name);
    const stat = lstatSync(file);
    check(stat.uid === process.getuid!() && (stat.isDirectory() || stat.isFile() && stat.nlink === 1));
    if (stat.isDirectory()) safeTree(file);
  }
}

export function identity(m:Manifest) {
  if (m.role === 'target' && m.asInitiator) {
    const peer = m.pair.initiator;
    check(peer && peer.name !== m.pair.name && peer.ref !== m.pair.ref && peer.pub !== m.pair.pub);
    return peer;
  }
  return m.pair;
}

// Synchronous org-protocol stateHash on the complete state.
export const stateDigest = (state:unknown) => createHash('sha256').update(canonicalize(state)).digest('base64url');

// The sessions a machine's earlier slots left listed at the hub (staging.ts carries them), this machine's own only.
export function machineListings(raw:unknown,org:string,ref:string) {
  return z.record(z.string(),z.looseObject({record:z.looseObject({body:z.looseObject({
    org:z.literal(org),machine:z.literal(ref),fields:z.looseObject({state:z.string()}),
  })})})).parse(raw);
}
export const withdrawn = ({record}:{record:{body:{fields:{state:string}}}}) => record.body.fields.state === LISTING_GONE;

export type Profile = 'p'|'control'|'responder';
// Only enrollment/registration at entry: no supervisor, app cache, layout, replay executable or symlinks.
// `root` is the scratch root, or a master snapshot (staging.ts), which is bound to no generation.
export function checkProfile(m:Manifest,stage:Stage,role:Profile='p',root=m.roots.scratch) {
  try {
    const {pair} = m;
    const actor = identity(m);
    const p = join(root,role);
    privatePath(root,true);
    if (root === m.roots.scratch) check(isDeepStrictEqual(readPrivate(join(root,'binding.json')),{generation:pair.generation,role:m.role}));
    privatePath(p,true);
    safeTree(p);
    const hub = 'https://' + stage.host;
    const org = stage.org.id;
    const member = z.object({id:z.string(),role:z.enum(['admin','member']),
      devices:z.array(z.object({id:z.string(),class:z.string()}))});
    const members = z.object({state:z.object({org:z.literal(org),members:z.array(member),machines:z.array(z.object({
      name:z.string(),ref:z.string(),pub:z.string(),owners:z.union([z.literal('org'),z.array(z.string())]),
    }))})});
    const owned = (record:unknown,device?:string) => {
      // The complete state, before parsing a subset. The app can advance a stale anchor at startup.
      check(stateDigest(z.object({state:z.unknown()}).parse(record).state) === pair.head);
      const {machines,members:roster} = members.parse(record).state;
      const owner = roster.find(item => item.id === pair.member);
      check(owner);
      if (device) check(owner.devices.some(d => d.id === device && d.class === 'native-mac'));
      for (const expected of [pair,pair.initiator]) {
        if (expected) check(machines.some(machine => machine.name === expected.name && machine.ref === expected.ref &&
          machine.pub === expected.pub && (machine.owners === 'org' ? owner.role === 'admin' : machine.owners.includes(pair.member))));
      }
      if (pair.silent) check(pair.silent !== pair.ref && pair.silent !== pair.initiator?.ref &&
        machines.some(machine => machine.ref === pair.silent));
    };
    if (m.role === 'client') {
      check(readdirSync(p).every(name => name === 'org' || name === 'device'));
      const device = role === 'p' ? m.device : m[role];
      check(device);
      const read = (name:string) => readPrivate(join(p,'org',name+'.json'));
      check(isDeepStrictEqual(readdirSync(join(p,'device')),['keys.json']));
      privatePath(join(p,'device','keys.json'));
      const files = readdirSync(join(p,'org'));
      check(files.every(file => ['registration.json','chain.json','access.json','signing.json','grants.json'].includes(file)));
      // Even a valid registration can finish an earlier rekey or replay
      // account mutations at launch. Only settled stores are inert.
      const registration = z.object({
        rekey:z.never().optional(),signing:z.literal(true).optional(),grants:z.literal(true).optional(),
      }).parse(read('registration'));
      if (registration.signing || files.includes('signing.json')) {
        const empty = z.array(z.never()).length(0);
        z.object({version:z.literal(1),pending:z.null(),deliveries:empty,abandoned:empty}).parse(read('signing'));
      }
      if (registration.grants || files.includes('grants.json')) {
        const settled = z.union([z.literal('done'),z.strictObject({refused:z.string().min(1)})]);
        z.object({version:z.literal(1),issued:z.array(z.object({delivered:settled}))}).parse(read('grants'));
      }
      z.object({version:z.literal(1), signedOut:z.literal(false),hub:z.literal(hub),org:z.literal(org),
        device:z.literal(device),member:z.object({id:z.literal(pair.member)}),
        anchor:z.object({genesis:z.literal(stage.orgGenesis),head:z.literal(pair.head)})}).parse(read('registration'));
      const {expires} = z.object({version:z.literal(1),kind:z.literal('access'),hub:z.literal(hub),token:z.string().min(1),expires:z.string()}).parse(read('access'));
      check(Date.parse(expires) > Date.now() + 120_000);
      owned(z.object({chain:z.array(z.unknown())}).parse(read('chain')).chain.at(-1),device);
    } else {
      check(role === 'p' && readdirSync(p).every(name => name === 'machine.json' || name === 'mawsd'));
      check(isDeepStrictEqual(readdirSync(join(p,'mawsd')),['endpoint']));
      z.object({ref:z.literal(actor.ref)}).parse(readPrivate(join(p,'machine.json')));
      const endpoint = join(p,'mawsd','endpoint');
      const inert = ['org.json','enrollment.json','machine-key.json','grants.json','legacy.json','policy.json','records-authority.json',
        'listings.json','notified.json'];
      check(readdirSync(endpoint).every(name => inert.includes(name)));
      const read = (name:string) => readPrivate(join(endpoint,name+'.json'));
      z.object({state:z.literal('org-listed'),hub:z.literal(hub),org:z.literal(org),ref:z.literal(actor.ref),
        name:z.literal(actor.name)}).parse(read('enrollment'));
      // A fresh enrollment writes this marker before its key and ledger. A
      // different authority must not bring an earlier enrollment into a run.
      const {recoveryPub} = z.strictObject({version:z.literal(1),org:z.literal(org),hub:z.literal(hub),
        recoveryPub:z.string().min(1)}).parse(read('records-authority'));
      const recovery = z.object({recoveryPub:z.literal(recoveryPub)});
      const {head,hashes} = z.object({org:z.literal(org),pinned:recovery,hashes:z.array(z.string()),
        head:z.unknown()}).parse(read('org'));
      z.object({state:z.object({root:recovery})}).parse(head);
      check(hashes[0] === stage.orgGenesis && hashes.at(-1) === pair.head);
      owned(head);
      privatePath(join(endpoint,'machine-key.json'));
      privatePath(join(endpoint,'grants.json'));
      if (existsSync(join(endpoint,'listings.json'))) machineListings(read('listings'),org,actor.ref);
    }
    return p;
  } catch {
    throw new Error('paired staging profile, login or generation missing or mismatched');
  }
}

// out/ is ignored by Git. Pin the actual output tree, not just its sources.
export function outputDigest(product:string) {
  const hash = createHash('sha256');
  function walk(path:string) {
    const file = join(product,path);
    const stat = lstatSync(file);
    if (stat.isDirectory()) for (const name of readdirSync(file).sort()) walk(join(path,name));
    else {
      check(stat.isFile());
      hash.update(JSON.stringify([path,stat.size])+'\n').update(readFileSync(file));
    }
  }
  walk('out');
  return hash.digest('hex');
}

export function preflight(m:Manifest,harness:string) {
  check(m.roots.harness === realpathSync(harness));
  check(process.platform === (m.role === 'client' || identity(m).platform === 'macos' ? 'darwin' : 'linux'));
  for (const key of ['harness','product','sminos'] as const) {
    check(realpathSync(m.roots[key]) === m.roots[key]);
    verifyPin(m.roots[key],m.pair[key]);
  }
  check(outputDigest(m.roots.product) === m.out);
  const stage = stagedHub(m,harness);
  const userData = checkProfile(m,stage);
  if (m.role === 'client') {
    if (m.old) {
      check(realpathSync(m.old.root) === m.old.root && m.old.pin !== m.pair.product);
      verifyPin(m.old.root,m.old.pin);
      check(outputDigest(m.old.root) === m.old.out);
    }
    const devices = [m.device,m.control,m.responder].filter(Boolean);
    check(new Set(devices).size === devices.length);
    if (m.control) checkProfile(m,stage,'control');
    if (m.responder) checkProfile(m,stage,'responder');
  }
  return {userData,host:stage.host,org:stage.org.id};
}

type Meter = {revision:number;up:number;down:number};
type Leg = Meter & {carrier:string|null;stable:boolean};
export function verifyAttempt(path:string,before:Meter,after:Leg,direction:'up'|'down'|'both'='both') {
  check(after.stable && after.revision === before.revision && after.carrier === path.split('/')[1] &&
    after.up >= before.up && after.down >= before.down &&
    (direction === 'down' || after.up > before.up) && (direction === 'up' || after.down > before.down));
  return after.up + after.down - before.up - before.down;
}

// What the subject's route did between the action and its last observation, or null. `recovered` is given only after a
// deliberate cut or relaunch, where a new generation is the expected recovery and `false` an unconfirmed one.
export function routeFailure(path:string,{before,after,link,recovered,downOnly=false}:{
  before:Meter;after:Meter;link:{carrier:string|null;stable:boolean;switched:boolean}|null;recovered?:boolean;downOnly?:boolean;
}) {
  if (!link) return 'link down';
  if (link.switched || link.carrier !== path.split('/')[1]) return 'carrier switched';
  if (recovered === false) return 'recovery unconfirmed';
  if (recovered === undefined && (!link.stable || after.revision !== before.revision)) return 'redialed';
  const carried = (downOnly || after.up > before.up) && after.down > before.down && (!recovered || after.revision > before.revision);
  return carried ? null : 'no traffic';
}

// A switch back to a reader the app kept open sends nothing: it only has its update come down, as settle's observer does.
export const downOnly = (scene:string,reader?:'attached'|'detached') => scene.endsWith('/switch') && reader === 'attached';

export function verifySettle(path:string,observer:Meter,paint:Leg,responder:Meter,answer:Leg) {
  return verifyAttempt(path,observer,paint,'down') + verifyAttempt(path,responder,answer,'up');
}

type Cleanup = () => Promise<unknown>;
export async function withCleanup<T>(body:(add:(step:Cleanup)=>void)=>Promise<T>) {
  const steps:Cleanup[] = [];
  let result:{ok:true;value:T}|{ok:false;error:unknown};
  try { result = {ok:true,value:await body(step => { steps.push(step); })}; }
  catch (error) { result = {ok:false,error}; }
  const failures:unknown[] = [];
  for (const close of steps.reverse()) {
    try { await close(); } catch (error) { failures.push(error); }
  }
  if (failures.length) throw new AggregateError(failures,'paired fixture cleanup failed');
  if (!result.ok) throw result.error;
  return result.value;
}

export function pairedAdmission(filename:string|undefined) {
  check(filename);
  return {manifest:readManifest(filename,'client'),config:join(dirname(filename),'ssh_config')};
}

export function requireCoverage(scene:string,pair:Pair) {
  if (['machine/restart','machine/silent'].includes(scene) || scene.endsWith('/wake-attention'))
    check(pair.silent && pair.silent !== pair.ref);
}

export function endpointEnv(scene:string):Record<string,string> {
  if (scene === 'A/old-peer') return {MAWS_E2E_ENDPOINT_WITHOUT:'rl2.agent-scope'};
  if (scene === 'B/old-peer') return {MAWS_E2E_ENDPOINT_WITHOUT:'rl2.send-now,rl2.session-acts'};
  return {};
}

export function checkPeer(scene:string,ordinal:number,params:unknown) {
  const local = z.strictObject({ordinal:z.literal(ordinal)});
  if (scene === 'A/resume-send') return local.parse(params);
  check(scene === 'peer/open');
  return local.extend({engine:id,alias:id}).parse(params);
}

export function ownedDepth(input:Record<string,unknown>,seats:Set<string>,apps:Set<string>) {
  if (input.op === 'arm' || input.op === 'bind')
    check(typeof input.session === 'string' && (input.op === 'bind' ? apps : seats).has(input.session));
}

// The producer is Python 3.12, and puts its interpreter's directory first on its children's PATH, so
// each candidate is a `python3`. The names are fixed (the helper PATH's own, then on macOS the python.org
// install); no manifest or control frame can supply one.
export function producerPython(candidates: readonly string[] = ['python3',
  ...(process.platform === 'darwin' ? ['/Library/Frameworks/Python.framework/Versions/3.12/bin/python3'] : [])]) {
  for (const python of candidates) {
    try {
      const version = execFileSync(python,['-I','-B','-S','-c','import sys;print(*sys.version_info[:2])'],
        {encoding:'utf8',env:{PATH:process.env.PATH},stdio:['ignore','pipe','ignore'],timeout:10_000});
      if (version.trim() === '3 12') return python;
    } catch { /* Absent or failing: only the next fixed candidate. */ }
  }
  // Fixed text: the control channel carries no private paths or device details.
  throw new Error('paired target needs Python 3.12: no usable interpreter');
}

// No ambient SSH configuration, DNS fallback to an unconfigured alias, agent
// forwarding, remote path or shell interpolation. Both hosts pre-stage the rig.
export function approvedSsh(alias:string,config:string) {
  privatePath(config);
  let selected = false, found = false;
  for (const line of readFileSync(config,'utf8').split('\n').map(s=>s.trim())) {
    if (!line || line.startsWith('#')) continue;
    const [name,value,...extra] = line.split(/\s+/);
    check(!extra.length && value && /^[a-zA-Z0-9._/@:-]+$/.test(value));
    if (name === 'Host') {
      check(/^rw-[a-z0-9][-a-z0-9]{1,48}$/.test(value));
      selected = value === alias;
    } else {
      check(['HostName','User','Port','IdentityFile','UserKnownHostsFile','IdentitiesOnly'].includes(name));
      if (selected && name === 'HostName') found = true;
    }
  }
  check(found);
  return ['-F',config,'-T','-a','-x','-o','BatchMode=yes','-o','StrictHostKeyChecking=yes',
    '-o','ClearAllForwardings=yes','-o','ConnectTimeout=10','-o','ServerAliveInterval=10','-o','ServerAliveCountMax=3',
    '--',alias,'cd "$HOME/.rw-paired" && exec /usr/bin/env -i PATH=/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin HOME=/var/empty node paired-target.cjs'];
}

export function serialControl(channel:ReturnType<typeof control>):ReturnType<typeof control> {
  let next = Promise.resolve();
  let closed:Promise<void>|undefined;
  return {
    async ask(name,input) {
      check(!closed);
      const reply = next.then(() => channel.ask(name,input));
      next = reply.then(() => {},()=>{});
      return reply;
    },
    close() { return closed ??= next.then(channel.close); },
  };
}

export function peerBinding(pair:Pair,org:string,target:unknown) {
  const start = z.strictObject({
    cwd:z.string().regex(/^\/(?:private\/)?tmp\/rw2-[a-z0-9_-]+\/work$/),
    project:z.string().regex(/^[A-Za-z0-9_.:-]{1,128}$/),
  }).parse(target);
  return {machine:pair.name,ref:pair.ref,org,...start};
}

export function fixtureRequest(name:string,input:unknown,cwd:string,seats:Set<string>,projects:Set<string>) {
  const seat = z.strictObject({appSessionId:id.refine(v => seats.has(v))});
  const direct = z.literal('direct');
  switch(name) {
    case 'machine.identity': case 'daemon.status': case 'attention.list': case 'pty.list': return check(input === undefined);
    case 'host.configure': return z.strictObject({idleExitMs:z.literal([1,600000])}).parse(input);
    case 'machineSettings.set':
      return z.strictObject({patch:z.strictObject({gateway:z.strictObject({defaultRoute:direct})})}).parse(input);
    case 'session.projects.add': return z.strictObject({directory:z.literal(cwd)}).parse(input);
    case 'session.create':
      return z.strictObject({projectId:id.refine(v=>projects.has(v)),location:z.strictObject({
        kind:z.literal('directory'),path:z.literal(cwd),
      }).nullable()}).parse(input);
    case 'session.status': case 'session.drafts.get': case 'session.queue.list': return seat.parse(input);
    case 'session.intent.patch': return seat.extend({patch:z.strictObject({gateway:direct})}).parse(input);
    case 'session.start': {
      const message = z.string().regex(/^(browser|rw seed \d+ (32|32768))$/);
      return seat.extend({message:z.strictObject({content:message,display:message}),options:z.strictObject({gateway:direct.optional()})}).parse(input);
    }
    case 'session.drafts.set':
      return seat.extend({draft:z.record(z.string(),z.unknown()).nullable(),replaces:z.string()}).parse(input);
    case 'session.send': return seat.extend({content:z.string().max(4096)}).parse(input);
    case 'session.acquire': return seat.extend({reason:z.literal('send')}).parse(input);
    case 'session.stop': return seat.extend({reason:z.literal('stop')}).parse(input);
    case 'session.answer':
      return seat.extend({requestId:z.string().regex(/^rw-permission-\d+$/),answer:z.strictObject({
        kind:z.literal('permission'),decision:z.literal('allow'),scope:z.literal('once'),
      })}).parse(input);
    default: throw new Error('unsupported paired control');
  }
}

export const hardwareSchema = z.strictObject({
  platform:z.enum(['linux','macos']), arch:id, cpu:z.string().trim().min(1).max(256),
  cores:z.int().positive(), memory:z.int().positive(), release:z.string().trim().min(1).max(128),
  out:base.out, oldOut:base.out.optional(),
});
export type Hardware = z.infer<typeof hardwareSchema>;
function hostClass() {
  const mac = process.platform === 'darwin';
  check(mac || process.platform === 'linux');
  const processors = cpus();
  return {
    platform:mac ? 'macos':'linux',arch:arch(),cpu:processors[0]?.model,cores:processors.length,memory:totalmem(),
    release:release() + (mac ? '/' + execFileSync('/usr/bin/sw_vers',['-buildVersion'],{encoding:'utf8'}).trim() : ''),
  };
}
export function hardware(out:string,oldOut?:string,read=hostClass):Hardware {
  return hardwareSchema.parse({...read(),out,...(oldOut && {oldOut})});
}

export function pairedEndpoint(pid:number|undefined,welcome:{pid:number;build:string},build:string|null) {
  check(pid && pid > 1 && build && /^[a-f0-9]{16}$/.test(build) && welcome.pid === pid && welcome.build === build);
  return {pid,build};
}

type Seat = {cwd:string;project:string};
function seatMessage(pair:Pair,org:string,barrier:string,seat:Seat) {
  const initiator = pair.initiator;
  check(initiator && initiator.ref !== pair.ref && initiator.name !== pair.name && initiator.pub !== pair.pub);
  const {cwd,project} = peerBinding(pair,org,seat);
  // A control and its cold subject deliberately share an X1 barrier.
  const purpose = pair.calibration ? 'rw-peer/calibration.1' : 'rw-peer/open.1';
  return Buffer.from(JSON.stringify([purpose,barrier,pair.generation,org,pair.head,pair.member,
    pair.ref,pair.name,pair.pub,initiator.ref,initiator.name,initiator.pub,cwd,project]));
}
function claim(root:string) {
  // Remains with the staged enrollment. Retrying an interrupted setup
  // requires fresh staging rather than a second use of a signed seat.
  writeFileSync(join(root,'peer-claimed'),'',{flag:'wx',mode:0o600});
}

export function issueSeat(root:string,pair:Pair,org:string,barrier:string,seat:Seat,declared:unknown) {
  // An index UUID or a known project alone is not a published location.
  // Require the declaration's canonical checkout and sminos identity.
  z.object({
    directory:z.literal(seat.cwd),org:z.object({smnsId:z.literal(seat.project)}),
    hidden:z.literal(false).optional(),hub:z.literal(true).optional(),
  }).parse(declared);
  const path = join(root,'peer-private.pem');
  privatePath(path);
  const key = createPrivateKey(readFileSync(path));
  check(key.asymmetricKeyType === 'ed25519');
  const proof = sign(null,seatMessage(pair,org,barrier,seat),key).toString('base64url');
  claim(root);
  return {...seat,proof};
}

export function acceptSeat(root:string,pair:Pair,org:string,barrier:string,input:unknown) {
  const path = join(root,'peer-public.pem');
  privatePath(path);
  const publicKey = readFileSync(path,'utf8');
  check(publicKey.startsWith('-----BEGIN PUBLIC KEY-----'));
  const key = createPublicKey(publicKey);
  const {proof,...seat} = z.strictObject({proof:z.string().regex(/^[A-Za-z0-9_-]{86}$/),cwd:z.string(),project:z.string()}).parse(input);
  check(key.asymmetricKeyType === 'ed25519' && verify(null,seatMessage(pair,org,barrier,seat),key,Buffer.from(proof,'base64url')));
  claim(root);
  return peerBinding(pair,org,seat);
}
