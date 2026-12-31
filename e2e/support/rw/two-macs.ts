// RW8's two-Mac check, the app's side: the one-Mac rig (rig.ts) with B's daemon and terminal producer on another Mac.
// The app, the hub and the clock are here. The other Mac's helper (test/support/rw/two-macs-host.ts) is reached over a
// private Unix socket that scripts/rw-two-macs.sh brings here through SSH; B reaches this hub through the same SSH
// connection, and the app dials B's direct listener at its real tailnet address.
import { spawn } from 'node:child_process';
import { z } from 'zod';
import type { ProfileDaemon } from '../profile-daemon';
import type { Elsewhere } from '../remote-scene';
import type { AppHost } from '../../../test/support/rw/app-host';
import type { DepthReply } from '../../../test/support/rw/depth-paired';
import { serialControl } from '../../../test/support/rw/paired';
import type { Pressure } from '../../../test/support/rw/route-transfer';
import type { RunFile } from '../../../test/support/rw/two-macs';
import { attachControl, control, type Binding, type Producer } from '../../../test/support/rw/x2';
import type { Native } from './native';

export interface OtherMac {
  elsewhere: Elsewhere;
  attach(binding: Binding): Promise<Producer>;
  appHost: NonNullable<Native['appHost']>;
  depth: NonNullable<Native['depth']>;
  pressure: Pressure;
  load(): Promise<number>;
  freeze(): Promise<void>;
  thaw(): Promise<void>;
}

const booted = z.strictObject({
  pid: z.int().min(2), build: z.string(), userData: z.string(), sminosHome: z.string(), claudeConfigDir: z.string(),
});
const ran = z.strictObject({ status: z.int().nullable(), stdout: z.string(), stderr: z.string() });

type Ask = (op:string,input?:Record<string,unknown>)=>Promise<Record<string,unknown>>;
/** What a driver asks of B's host, each a request to the other Mac. */
function controls(ask:Ask) {
  async function value<T>(op:string,input?:Record<string,unknown>) {
    return (await ask(op,input)).value as T;
  }
  function app<K extends keyof AppHost>(method:K) {
    return (...args:Parameters<AppHost[K]>) => value<Awaited<ReturnType<AppHost[K]>>>('application',{method,args});
  }
  const appHost:AppHost = {
    stamp:app('stamp'),start:app('start'),trace:app('trace'),arm:app('arm'),reads:app('reads'),emit:app('emit'),
  };
  const host:Native['host'] = {
    claudeConfigDir:'', // on the other Mac, which writes there itself
    request:<T>(name:string,params?:unknown) => value<T>('request',{name,params}),
  };
  const depth:NonNullable<Native['depth']> = command => value<DepthReply>('depth',command);
  const pressure:Pressure = {
    async prepare() {
      return z.object({stem:z.string().regex(/^rw-diff-[0-9a-f-]{36}$/),port:z.int().min(1024).max(65535)})
        .parse(await value('bulk-start'));
    },
    async verify(session,name,length,index=0) { return await value('bulk-verify',{session,name,length,index}) === true; },
    async close() { await ask('bulk-stop'); },
  };
  return {appHost,host,depth,pressure};
}

/** One slot's use of the other Mac. `elsewhere.start` opens it and the daemon's `stop` ends all of it there. */
export function otherMac(run: RunFile, slot: { key: string; ordinal: number; collection: string }): OtherMac {
  let transport: ReturnType<typeof serialControl> | undefined;
  const ask = async (op: string, input: Record<string, unknown> = {}) => {
    if (!transport) throw new Error('the other Mac is not started');
    return transport.ask(op, { input });
  };
  const { host, appHost, depth, pressure } = controls(async (op, input) => {
    const reply = await ask(op, input);
    if (reply.refused !== undefined) throw new Error(String(reply.refused)); // as the daemon on this Mac says no
    return reply;
  });
  return {
    appHost, depth, pressure,
    async freeze() { await ask('freeze'); },
    async thaw() { await ask('thaw'); },
    async load() { return z.number().parse((await ask('load')).load); },
    attach: (binding) => attachControl({
      ask: (name, params = {}) => name === 'start' ? ask('start', params) : ask('x2', { name, params }),
      close: async () => {}, // the helper ends its producer with the rest, at the daemon's stop
    }, binding),
    elsewhere: {
      ...(process.platform === 'linux' && run.rehearsal && { dial: 'http://127.0.0.1:' + run.port }),
      hubPort: run.hubPort, address: run.address, port: run.port,
      async start(): Promise<ProfileDaemon> {
        // Its end waits for the daemon, its hosts and the producer there, on a Mac that may be loaded.
        const client = process.platform === 'linux'
          ? spawn(process.execPath, ['-e', "const s=require('node:net').connect(process.argv[1]);process.stdin.pipe(s).pipe(process.stdout);s.on('close',()=>process.exit())", run.socket])
          : spawn('/usr/bin/nc', ['-U', run.socket]);
        transport = serialControl(control(client, 90_000));
        const close = transport.close;
        try {
          const { value } = await ask('boot', slot);
          const { pid, build, ...paths } = booted.parse(value);
          return {
            ...paths, pid, welcome: { pid, build }, readyAt: Date.now(),
            request: (name, input) => host.request(name, input),
            async cli([command], input = '') {
              const answer = command === 'enroll' ? await ask('enroll', { code: input }) : await ask('status');
              return ran.parse(answer.value);
            },
            log: () => "(the other Mac's own log)",
            restart: () => Promise.reject(new Error('no restart on the other Mac')),
            async stop() { await close(); return { exitedAt: Date.now(), code: 0 }; },
          };
        } catch (error) {
          await close().catch(() => undefined);
          throw error;
        }
      },
    },
  };
}
