// Test control only; see docs/doperpowers/specs/2026-12-20-remote-workstation-interfaces.md.
import { execFileSync, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { join, isAbsolute } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import { requireEvidence, attemptSchema } from './evidence.ts';
import type { Observation } from './observation.ts';
import { deadline } from './scenarios.ts';

export function verifyPin(root: string, pin: string) {
  requireEvidence(isAbsolute(root) && /^[a-f0-9]{40}$/.test(pin), 'explicit checkout and pin required');
  const git = (...args:string[]) => execFileSync('git', ['-C', root, ...args],
    {encoding:'utf8', stdio:['ignore','pipe','ignore']}).trim();
  requireEvidence(git('rev-parse','HEAD') === pin && !git('status','--porcelain'), 'wrong or dirty checkout');
}

async function bounded<T>(p: Promise<T>, ms = deadline): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([p, new Promise<never>((_,reject) => {
      timer = setTimeout(() => reject(new Error('X2 timeout')), ms);
    })]);
  } finally { clearTimeout(timer); }
}

// The daemon may be in a different process group. Save children by lineage
// while the controller still owns them; never signal a recycled numeric PID.
function family(child:ChildProcessWithoutNullStreams) {
  const known = new Map<number,string>();
  function snapshot() {
    const list = execFileSync('ps',['-axo','pid=,ppid=,lstart=,stat='],
      {encoding:'utf8',env:{PATH:'/usr/bin:/bin',LC_ALL:'C'}});
    const processes = new Map<number,{ppid:number;start:string}>();
    for (const line of list.split('\n')) {
      const fields=line.trim().split(/\s+/);
      if (fields.length!==8 || fields[7].startsWith('Z')) continue;
      processes.set(+fields[0],{ppid:+fields[1],start:fields.slice(2,7).join(' ')});
    }
    return processes;
  }
  function descendants() {
    const rows=snapshot();
    const live=new Set<number>();
    if (child.pid && child.exitCode===null && child.signalCode===null && rows.has(child.pid))
      live.add(child.pid);
    for (const [pid,start] of known) if (rows.get(pid)?.start===start) live.add(pid);
    let count;
    do {
      count=live.size;
      for (const [pid,{ppid,start}] of rows) {
        if (!live.has(ppid)) continue;
        known.set(pid,start);
        live.add(pid);
      }
    } while (count!==live.size);
    return [...live].filter(pid=>pid!==child.pid);
  }
  descendants();
  return async () => {
    const until=performance.now()+3000;
    for (;;) {
      const outstanding=descendants();
      if (!outstanding.length) return;
      requireEvidence(performance.now()<until,'X2 descendants outlived control');
      for (const pid of outstanding.reverse()) {
        try { process.kill(pid,'SIGKILL'); }
        catch (e) { if ((e as NodeJS.ErrnoException).code!=='ESRCH') throw e; }
      }
      await delay(30);
    }
  };
}

export function control(child: ChildProcessWithoutNullStreams, graceMs=25_000) {
  // Drain without logging or retaining service paths or any test input.
  child.stderr.resume();
  child.stdin.on('error', () => child.stdin.destroy());
  const done = new Promise<number | null>(resolve => {
    child.once('error', () => resolve(null));
    child.once('close', resolve);
  });
  const replies = createInterface({input:child.stdout,crlfDelay:Infinity})[Symbol.asyncIterator]();
  let seq = 0;
  let pending = false;
  let broken = false;
  async function ask(op: string, params: Record<string,unknown> = {}) {
    requireEvidence(!pending && !broken, 'unavailable X2 control');
    pending = true;
    try {
      const id = ++seq;
      child.stdin.write(JSON.stringify({...params,id,op}) + '\n');
      const timeout=op==='close' ? graceMs : ['trigger','enroll'].includes(op) ? deadline+30_000 : deadline;
      const line = await bounded(replies.next(),timeout);
      requireEvidence(!line.done, 'missing X2 reply');
      const reply: unknown = JSON.parse(line.value);
      const data = z.looseObject({id:z.literal(id),ok:z.literal(true)}).safeParse(reply);
      requireEvidence(data.success, 'invalid X2 reply');
      return data.data;
    } catch {
      broken = true;
      throw new Error('invalid X2 reply');
    } finally { pending = false; }
  }
  return {
    ask,
    async close() {
      const reap=family(child);
      let failure:unknown;
      if (!broken && !pending) {
        try { await ask('close'); } catch (error) { failure=error; }
      }
      child.stdin.end();
      try { requireEvidence(await bounded(done,graceMs) === 0, 'X2 teardown failed'); }
      catch (error) {
        failure ??= error;
        child.kill('SIGTERM');
        try { await bounded(done,Math.min(graceMs,3000)); }
        catch {
          // Stop the controller last so the last descendant scan still has a root.
          try { await reap(); } finally { child.kill('SIGKILL'); }
          await bounded(done,3000);
        }
      }
      if (failure) {
        await reap();
        throw failure;
      }
    },
  };
}

export class WitnessFault extends Error {}
type Hold = {
  status(): Promise<{held:boolean;entered:number;fault?:string|null}>;
  release(): Promise<void>;
};
async function held(x:Hold) {
  const until = performance.now() + deadline;
  do {
    const s = await x.status();
    if (s.fault) throw new WitnessFault('X2 witness fault');
    if (s.held) return s;
    await delay(20);
  } while (performance.now() < until);
  throw new WitnessFault('X2 did not reach hold');
}

export async function cutAfterEntry(x:Hold, cut:()=>void) {
  if ((await held(x)).entered !== 1) throw new WitnessFault('expected one entry before loss');
  cut();
  await x.release();
}

import { exportCatalog } from './run.ts';

const label = z.string().min(1);
const count = z.int().nonnegative();
const terminal = z.object({engine:label,project:label,cwd:label,alias:label});
export type Terminal = z.infer<typeof terminal>;
const fault = z.enum(['witness','generation','ambiguous']).nullable();
const finalSchema = z.strictObject({entered:count,normalized:count,fault});
export type Endpoint = {pid:number; build:string; descriptor?:string};

// The machine socket still identifies the daemon by its file digest. RL10 used to repeat that digest;
// now its descriptor and welcome name the version+commit of the same process, read independently on machine.sock.
export async function rl10Pin(endpoint: Endpoint, path: string, request: (name: string) => Promise<unknown>, read = (file: string) => readFileSync(file, 'utf8')): Promise<Endpoint> {
  const info = JSON.parse(read(path));
  requireEvidence(info.pid === endpoint.pid, 'wrong RL10 process');
  if (info.build === endpoint.build) return endpoint;
  const { pid, build } = z.object({ pid: z.number(), build: z.object({
    version: z.string().min(1), commit: z.string().min(1), buildId: z.string(),
  }) }).parse(await request('daemon.status'));
  const descriptor = build.version + '+' + build.commit;
  requireEvidence(pid === endpoint.pid && build.buildId === endpoint.build && info.build === descriptor, 'wrong RL10 build');
  return { ...endpoint, descriptor };
}
export function endpointOf(pid:number, build:string|null, welcome:Endpoint):Endpoint {
  requireEvidence(pid>0 && build && /^[a-f0-9]{16}$/.test(build) && welcome.pid===pid && welcome.build===build,
    'unexpected endpoint launch');
  return {pid,build};
}

// What a switch comes back to: the reader the page kept open, or one it has to open. The two never supply one attempt.
const readerSide = z.enum(['attached','detached']);
// A page still on the reader it said it had closed is the rig's fault. One that replaced a reader it had kept lost it
// during the switch: that attempt failed, whatever the new reader then painted.
export function sameSide(o:Observation,armed:z.infer<typeof readerSide>,prior:string,current:string|null) {
  requireEvidence(armed === 'attached' || current !== prior,'the switch ended on the reader it was armed to replace');
  if (armed === 'attached' && current !== null && current !== prior) o.unproven('current');
}

export function billFinal(o:Observation,final:z.infer<typeof finalSchema>) {
  if (final.entered>1) o.violate('duplicate');
  if (final.normalized) o.violate('text-loss');
  if (final.fault || final.entered>1 || final.normalized>final.entered ||
      (['entered','steered'].includes(o.cell.scene.effect) && final.entered!==1)) o.fail();
}

export type Binding = {
  peerTarget?:{machine:string;ref:string;org:string;cwd:string;project:string};
  sminosHome:string; userData:string; claudeConfigDir:string; machine:string;
} & ({rl10Path:string;member:string;endpoint:Endpoint} | {rl10Path:null;member:null});
export const fixture = 'rw-x2.2';

export async function startProducer(root:string, pin:string, binding:Binding, spawned?:Spawn) {
  verifyPin(root,pin);
  const {sminosHome, userData, claudeConfigDir, rl10Path, member} = binding;
  const local = rl10Path === null;
  requireEvidence(local === (member === null) && (local || rl10Path === join(userData,'mawsd','endpoint','rl10.json'))
    && claudeConfigDir === join(userData,'claude-config'), 'inconsistent scratch binding');
  const child = spawn('python3',['-B',join(root,'sminos/tests/rw2/producer.py')], {
    cwd: userData, env: { PATH:process.env.PATH, HOME:sminosHome, TMPDIR:userData, PYTHONNOUSERSITE:'1' },
  });
  return attachProducer(child,binding,spawned);
}

type Spawn = (binding:{cwd:string;project:string})=>Promise<{engine:string;alias:string}>;
export async function attachProducer(child:ChildProcessWithoutNullStreams, binding:Binding, spawned?:Spawn) {
  return attachControl(control(child),binding,spawned);
}

export async function attachControl({ask,close}:ReturnType<typeof control>,binding:Binding,spawnPeer?:Spawn) {
  const local = binding.rl10Path === null;
  try {
    const start = await ask('start',{...binding,version:fixture,catalog:exportCatalog()});
    const {cwd,project} = z.object({version:z.literal(fixture),generation:z.literal(local ? 0 : 1),cwd:label,project:label}).parse(start);
    let generation = local ? 0 : 1;
    const listed = new Set<string>();
    return {
      cwd,project,listed,close,
      async terminal(ordinal:number,size:'small'|'long') {
        const session = terminal.parse(await ask('terminal',{ordinal,size}));
        requireEvidence(session.project === project && session.cwd === cwd, 'terminal not in fixture');
        listed.add(session.engine);
        return session;
      },
      async spawnOn(input:{caller:string;machine:string;ref:string;cwd:string;project:string}) {
        return z.object({engine:label,alias:label}).parse(await ask('spawnOn',input));
      },
      async peer(ordinal:number,purpose:'open'|'resume') {
        const spawned = purpose==='open' ? await spawnPeer?.({cwd,project}) : undefined;
        const session = terminal.parse(await ask('peer',{ordinal,...spawned}));
        requireEvidence(session.project === project && session.cwd === cwd &&
          (!spawned || (session.engine === spawned.engine && session.alias === spawned.alias)),'foreign peer listing');
        listed.add(session.engine);
        return session;
      },
      async overflow(engine:string) {
        return z.object({success:z.boolean(),count,bytes:count,reader:label.nullable()}).parse(await ask('overflow',{engine}));
      },
      async stopProbe(engine:string) {
        return z.object({stopped:z.literal(true),eligible:z.boolean()}).parse(await ask('stopProbe',{engine}));
      },
      async stopStatus(engine:string) {
        return z.object({running:z.boolean(),entered:count,resumes:count}).parse(await ask('stopStatus',{engine}));
      },
      async child(engine:string) { return label.parse((await ask('child',{engine})).agent); },
      async releaseProbe(engine:string) { return z.boolean().parse((await ask('releaseProbe',{engine})).released); },
      async request(engine:string) { return label.parse((await ask('request',{engine})).request); },
      async update(engine:string) { await ask('update',{engine}); },
      async stream(engine:string) { await ask('stream',{engine}); },
      async endStream(engine:string) { await ask('endStream',{engine}); },
      async armStream(engine:string, barriers:string[]) {
        await ask('armStream',{engine,barriers});
        return {
          async emit() { await ask('emit',{engine}); },
          async finish() {
            const host = attemptSchema.shape.executor;
            const result = z.object({
              executors:z.array(local ? host : host.omit({wireBytes:true})).length(barriers.length),
              reader:label.nullable(),count,verified:z.boolean(),lagMs:z.array(z.number().nullable()).length(barriers.length),
            }).parse(await ask('finishStream',{engine}));
            requireEvidence(result.executors.every((e,i) => e.barrier === barriers[i]),'stream barrier mismatch');
            return result;
          },
        };
      },
      async member(engine:string,app:string) {
        await ask('member',{engine,app,cwd});
        listed.add(app);
      },
      async reconnected(endpoint:Endpoint) {
        const next = await ask('reconnected',{generation,endpoint});
        requireEvidence(!local && count.parse(next.generation) > generation,'stale producer');
        generation = count.parse(next.generation);
      },
      async arm(barrier:string,engine:string,hold:'snapshot'|'reply'|null,sub?:string) {
        const {reader} = z.object({reader:readerSide.optional()}).parse(await ask('arm',{barrier,engine,hold,...(sub && {sub})}));
        requireEvidence(!barrier.includes(':A/switch:') || reader === (sub ? 'attached' : 'detached'),'page and host disagree on the switch');
        return {
          reader,
          async status() {
            return z.object({barrier:z.literal(barrier),generation:z.literal(generation),held:z.boolean(),
              entered:count,normalized:count,snapshots:count,fault}).parse(await ask('status',{barrier}));
          },
          async release() { await ask('release',{barrier}); },
          async finish() {
            const result = await ask('finish',{barrier});
            const host = attemptSchema.shape.executor;
            const witness = (local ? host : host.omit({wireBytes:true})).parse(result.executor);
            requireEvidence(witness.barrier === barrier,'wrong executor barrier');
            const olderComplete=z.boolean().parse(result.olderComplete);
            requireEvidence(!olderComplete || (!local && /:A\/(older|long-drop):/.test(barrier)), 'irrelevant page proof');
            return {executor:witness,olderComplete,reader:label.nullable().parse(result.reader),final:finalSchema.parse(result.final)};
          },
        };
      },
    };
  } catch(error) {
    await close();
    throw error;
  }
}
export type Producer = Awaited<ReturnType<typeof startProducer>>;

// Keep protocol, binding, launch and fixture failures out of product data.
// A reached witness must nevertheless finish in every branch: finish is the
// controller's cancellation of a held reply, never an implicit release.
export async function observeWitness<T>(o:Observation,finish:()=>Promise<{
  executor:T;final:z.infer<typeof finalSchema>;
}>,exercise:()=>Promise<void>,diagnostics?:(summary:{normalized:number})=>void) {
  let error:unknown;
  try { await exercise(); }
  catch (failure) {
    const observed = failure instanceof WitnessFault ||
      (failure instanceof Error && (failure.name==='TimeoutError' || 'matcherResult' in failure ||
        /^((locator|page)\..*Timeout|Timeout .*exceeded|expect\()/s.test(failure.message)));
    if (o.started && observed) o.fail();
    else error = failure;
  }
  o.stop();
  const result = await finish();
  if (error) throw error;
  billFinal(o,result.final);
  diagnostics?.({normalized:result.final.normalized});
  return result.executor;
}
