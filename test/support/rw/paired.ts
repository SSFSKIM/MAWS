// The guards and fixtures of the peer checks and of the check between two Macs: what the other side may be asked, and
// what an attempt's route did.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { isIPv4, isIPv6 } from 'node:net';
import { z } from 'zod';
import type { control } from './x2.ts';

const id = z.string().regex(/^[A-Za-z0-9_:-]{1,128}$/);

export function tailAddress(ip:string) {
  return (isIPv4(ip) && ip.startsWith('100.') && +ip.split('.')[1] >= 64 && +ip.split('.')[1] < 128) ||
    (isIPv6(ip) && ip.startsWith('fd7a:115c:a1e0:'));
}

export function check(ok:unknown):asserts ok {
  if (!ok) throw new Error('paired scratch binding refused');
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

type Meter = {revision:number;up:number;down:number};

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

export function endpointEnv(scene:string):Record<string,string> {
  if (scene === 'A/old-peer') return {MAWS_E2E_ENDPOINT_WITHOUT:'rl2.agent-scope'};
  if (scene === 'B/old-peer') return {MAWS_E2E_ENDPOINT_WITHOUT:'rl2.send-now,rl2.session-acts'};
  return {};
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

export function pairedEndpoint(pid:number|undefined,welcome:{pid:number;build:string},build:string|null) {
  check(pid && pid > 1 && build && /^[a-f0-9]{16}$/.test(build) && welcome.pid === pid && welcome.build === build);
  return {pid,build};
}
