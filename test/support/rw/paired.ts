// Paired X1 uses two separately prepared manifests. A client's manifest
// neither names a remote path nor authorizes a target application.
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { isIPv4, isIPv6 } from 'node:net';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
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
const common = z.strictObject({
  initiator:machine.optional(), silent:MachineRefSchema.optional(),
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
  out:z.string().regex(/^[a-f0-9]{64}$/),
};
const client = z.strictObject({...base,role:z.literal('client'),alias:z.string().regex(/^rw-[a-z0-9][-a-z0-9]{1,48}$/),
  old:z.strictObject({root,pin,out:base.out}).optional(),
  initiatorAlias:z.string().regex(/^rw-[a-z0-9][-a-z0-9]{1,48}$/).optional(),device:id, control:id.optional(), responder:id.optional()});
const target = z.strictObject({...base,role:z.literal('target'),asInitiator:z.literal(true).optional()});
export type Client = z.infer<typeof client>;
export type Target = z.infer<typeof target>;
type Manifest = Client | Target;
type Pair = Manifest['pair'];
type Stage = {host:string;org:{id:string};orgGenesis:string};

export function check(ok:unknown):asserts ok {
  if (!ok) throw new Error('paired scratch binding refused');
}
function privatePath(file:string,dir=false) {
  const s = lstatSync(file);
  check(isAbsolute(file) && file === realpathSync(file) && s.uid === process.getuid!() && (s.mode & 0o077) === 0 &&
    (dir ? s.isDirectory() : s.isFile() && s.nlink === 1));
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

// Only enrollment/registration at entry: no supervisor, app cache, layout, replay executable or symlinks.
export function checkProfile(m:Manifest,stage:Stage,role:'p'|'control'|'responder'='p') {
  try {
    const {pair,roots} = m;
    const actor = identity(m);
    const p = join(roots.scratch,role);
    privatePath(roots.scratch,true);
    check(isDeepStrictEqual(readPrivate(join(roots.scratch,'binding.json')),{generation:pair.generation,role:m.role}));
    privatePath(p,true);
    safeTree(p);
    const hub = 'https://' + stage.host;
    const org = stage.org.id;
    const members = z.object({state:z.object({org:z.literal(org),machines:z.array(z.object({
      name:z.string(),ref:z.string(),pub:z.string(),owners:z.union([z.literal('org'),z.array(z.string())]),
    }))})});
    const owned = (record:unknown) => {
      const {machines} = members.parse(record).state;
      for (const expected of [pair,pair.initiator]) {
        if (expected) check(machines.some(machine => machine.name === expected.name && machine.ref === expected.ref &&
          machine.pub === expected.pub && (machine.owners === 'org' || machine.owners.includes(pair.member))));
      }
      if (pair.silent) check(pair.silent !== pair.ref && pair.silent !== pair.initiator?.ref &&
        machines.some(machine => machine.ref === pair.silent));
    };
    if (m.role === 'client') {
      check(readdirSync(p).every(name => name === 'org' || name === 'device'));
      const device = role === 'p' ? m.device : m[role];
      check(device);
      const read = (name:string) => readPrivate(join(p,'org',name+'.json'));
      privatePath(join(p,'device','keys.json'));
      z.object({version:z.literal(1), signedOut:z.literal(false),hub:z.literal(hub),org:z.literal(org),
        device:z.literal(device),member:z.object({id:z.literal(pair.member)}),
        anchor:z.object({genesis:z.literal(stage.orgGenesis),head:z.literal(pair.head)})}).parse(read('registration'));
      const {expires} = z.object({version:z.literal(1),kind:z.literal('access'),hub:z.literal(hub),token:z.string().min(1),expires:z.string()}).parse(read('access'));
      check(Date.parse(expires) > Date.now() + 120_000);
      owned(z.object({chain:z.array(z.unknown())}).parse(read('chain')).chain.at(-1));
    } else {
      check(role === 'p' && readdirSync(p).every(name => name === 'machine.json' || name === 'mawsd'));
      check(isDeepStrictEqual(readdirSync(join(p,'mawsd')),['endpoint']));
      z.object({ref:z.literal(actor.ref)}).parse(readPrivate(join(p,'machine.json')));
      const endpoint = join(p,'mawsd','endpoint');
      const read = (name:string) => readPrivate(join(endpoint,name+'.json'));
      z.object({state:z.literal('org-listed'),hub:z.literal(hub),org:z.literal(org),ref:z.literal(actor.ref),
        name:z.literal(actor.name)}).parse(read('enrollment'));
      const {head,hashes} = z.object({org:z.literal(org),head:members,hashes:z.array(z.string())}).parse(read('org'));
      check(hashes[0] === stage.orgGenesis && hashes.at(-1) === pair.head);
      owned(head);
      privatePath(join(endpoint,'machine-key.json'));
      privatePath(join(endpoint,'grants.json'));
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
  const stage:Stage = JSON.parse(readFileSync(join(harness,'apps/desk-hub/deploy/staging.json'),'utf8'));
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
export function verifyAttempt(path:string,before:Meter,after:Meter & {carrier:string|null;stable:boolean}) {
  check(after.stable && after.revision === before.revision && after.carrier === path.split('/')[1] &&
    after.up > before.up && after.down > before.down);
  return after.up + after.down - before.up - before.down;
}

type Cleanup = () => Promise<unknown>;
export async function withCleanup<T>(body:(add:(step:Cleanup)=>void)=>Promise<T>) {
  const steps:Cleanup[] = [];
  try { return await body(step => { steps.push(step); }); }
  finally {
    const failures:unknown[] = [];
    for (const close of steps.reverse()) {
      try { await close(); } catch (error) { failures.push(error); }
    }
    if (failures.length) throw new AggregateError(failures,'paired fixture cleanup failed');
  }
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
