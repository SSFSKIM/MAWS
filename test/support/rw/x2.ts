// Test control only; see docs/doperpowers/specs/2026-12-20-remote-workstation-interfaces.md.
import { execFileSync, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { join, isAbsolute } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import { requireEvidence, attemptSchema } from './evidence.ts';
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

export function control(child: ChildProcessWithoutNullStreams) {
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
      const line = await bounded(replies.next());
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
      try { if (!broken && !pending) await ask('close'); }
      finally {
        child.stdin.end();
        try { requireEvidence(await bounded(done, 25000) === 0, 'X2 teardown failed'); }
        catch (error) {
          child.kill('SIGKILL');
          await done;
          throw error;
        }
      }
    },
  };
}

type Hold = {
  status(): Promise<{held:boolean;entered:number}>;
  release(): Promise<void>;
};
async function held(x:Hold) {
  const until = performance.now() + deadline;
  do {
    const s = await x.status();
    if (s.held) return s;
    await delay(20);
  } while (performance.now() < until);
  throw new Error('X2 did not reach hold');
}

export async function waitForSnapshot(x:Hold, checkScreen:()=>Promise<void>) {
  await held(x);
  await checkScreen();
  await x.release();
}

export async function cutAfterEntry(x:Hold, cut:()=>void) {
  requireEvidence((await held(x)).entered === 1, 'expected one entry before loss');
  cut();
  await x.release();
}

import { exportCatalog } from './run.ts';

const label = z.string().min(1);
const count = z.int().nonnegative();
const terminal = z.object({engine:label,project:label,cwd:label,alias:label});
export type Terminal = z.infer<typeof terminal>;
export type Binding = {
  peerTarget?:{machine:string;ref:string;org:string;cwd:string;project:string};
  sminosHome:string; userData:string; claudeConfigDir:string; machine:string;
} & ({rl10Path:string;member:string} | {rl10Path:null;member:null});
export const fixture = 'rw-x2.1';

export async function startProducer(root:string, pin:string, binding:Binding) {
  verifyPin(root,pin);
  const {sminosHome, userData, claudeConfigDir, rl10Path, member} = binding;
  const local = rl10Path === null;
  requireEvidence(local === (member === null) && (local || rl10Path === join(userData,'mawsd','endpoint','rl10.json'))
    && claudeConfigDir === join(userData,'claude-config'), 'inconsistent scratch binding');
  const child = spawn('python3',['-B',join(root,'sminos/tests/rw2/producer.py')], {
    cwd: userData, env: { PATH:process.env.PATH, HOME:sminosHome, TMPDIR:userData, PYTHONNOUSERSITE:'1' },
  });
  return attachProducer(child,binding);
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
      async peer(ordinal:number) {
        const spawned = await spawnPeer?.({cwd,project});
        const session = terminal.parse(await ask('peer',{ordinal,...spawned}));
        requireEvidence(session.project === project && session.cwd === cwd &&
          (!spawned || (session.engine === spawned.engine && session.alias === spawned.alias)),'foreign peer listing');
        listed.add(session.engine);
        return session;
      },
      async overflow(engine:string) {
        return z.object({success:z.boolean(),count,bytes:count}).parse(await ask('overflow',{engine}));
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
              count,verified:z.boolean(),lagMs:z.array(z.number().nullable()).length(barriers.length),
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
      async reconnected() {
        const next = await ask('reconnected',{generation});
        requireEvidence(!local && count.parse(next.generation) > generation,'stale producer');
        generation = count.parse(next.generation);
      },
      async arm(barrier:string,engine:string,hold:'snapshot'|'reply'|null) {
        await ask('arm',{barrier,engine,hold});
        return {
          async status() {
            return z.object({barrier:z.literal(barrier),generation:z.literal(generation),held:z.boolean(),
              entered:count,normalized:count,snapshots:count}).parse(await ask('status',{barrier}));
          },
          async release() { await ask('release',{barrier}); },
          async finish() {
            const result = await ask('finish',{barrier});
            const host = attemptSchema.shape.executor;
            const witness = (local ? host : host.omit({wireBytes:true})).parse(result.executor);
            requireEvidence(witness.barrier === barrier,'wrong executor barrier');
            return witness;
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
