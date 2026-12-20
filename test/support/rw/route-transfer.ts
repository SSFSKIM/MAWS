// X1 pressure fixture, not a witness of a browser paint. The sender calls
// MAWS through its preload; the other end owns the scratch Git session's cwd.
import { createServer, type ClientRequest, get } from 'node:http';
import { type AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import { readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { record } from './observation';
import { deadline } from './scenarios';
import type { NativeRoute } from './route';

export interface Transfer {
  machine?: string;
  pressure?: Pressure;
  session: string;
  ordinal: number;
  directory: string;
  invoke(name: string, input: unknown): Promise<unknown>;
}

export function uploadBytes(ordinal: number) {
  return Buffer.from(Array.from({ length: 32_768 }, (_, i) => record(ordinal, i)).join(''));
}

export async function uploadFile(t: Transfer, bytes:Buffer = uploadBytes(t.ordinal)) {
  const answer = await t.invoke('files.upload', {
    appSessionId: t.session, files: [{ name: 'bulk.txt', bytes: bytes.toString('base64') }],
  }) as {status: string; paths: string[]};
  if (answer.status !== 'ok' || answer.paths.length !== 1 ||
      dirname(answer.paths[0]) !== join(t.directory, '.claude', 'desk-uploads', t.session) ||
      !(t.pressure ? await t.pressure.verify(t.session,basename(answer.paths[0]),bytes.length) :
        (await readFile(answer.paths[0])).equals(bytes))) throw new Error('upload not verified at host');
}

// Frame sequence on a single open HTTP response. Do not issue one request
// per frame: even at zero queue depth the impaired RTT would cap this at 5 fps.
const rgbaBytes = 128 * 64 * 4;
const frame = (n: number) => {
  const bytes = Buffer.alloc(rgbaBytes, n % 256);
  bytes.writeUInt32BE(n);
  return bytes;
};

function partsOf(bytes:Buffer) {
  const parts = [bytes.subarray(0,prefix)];
  for (let start = prefix;start < bytes.length;start += page) parts.push(bytes.subarray(start,start+page));
  return parts;
}

export type Pressure = ReturnType<typeof pressureHost>;

export function pressureHost(cwd:string,ordinal:number,local?:Buffer) {
  const created:string[] = [];
  const stem = 'rw-diff-' + randomUUID();
  let source:Awaited<ReturnType<typeof frames>> | undefined;
  let bytes:Buffer | undefined;
  return {
    async prepare() {
      if (bytes) throw new Error('pressure already prepared');
      bytes = local ?? uploadBytes(ordinal);
      for (const [i,part] of partsOf(bytes).entries()) {
        const path = join(cwd,stem + '-' + i + '.txt');
        await writeFile(path,part,{flag:'wx'});
        created.push(path);
      }
      source = await frames();
      return {stem,port:source.port};
    },
    async verify(session:string,name:string,length:number) {
      if (!bytes || !/^[a-zA-Z0-9_-][a-zA-Z0-9_.:-]*$/.test(session) ||
        !/^[a-zA-Z0-9_-][a-zA-Z0-9_. ()-]*$/.test(name) || ![prefix,bytes.length-prefix].includes(length))
        throw new Error('invalid paired bulk binding');
      const path = join(cwd,'.claude','desk-uploads',session,name);
      if (await realpath(path) !== path) throw new Error('foreign upload');
      return (await readFile(path)).equals(length === prefix ? bytes.subarray(0,prefix) : bytes.subarray(prefix));
    },
    async close() {
      await source?.close();
      await Promise.all(created.splice(0).map(file => rm(file,{force:true})));
    },
  };
}

async function frames() {
  let written = 0;
  const server = createServer((_req, response) => {
    response.writeHead(200, { 'Content-Type': 'application/octet-stream' });
    const send = () => response.write(frame(written++));
    send();
    const timer = setInterval(send, 100);
    response.once('close', () => clearInterval(timer));
  });
  await new Promise<void>((ok, fail) => {
    server.once('error', fail);
    server.listen(0, '127.0.0.1', ok);
  });
  const port = (server.address() as AddressInfo).port;
  return {port,async close(){
    server.closeAllConnections();
    await new Promise<void>(ok => server.close(() => ok()));
  }};
}

async function preview(t:Transfer,port:number) {
  let seen = 0;
  let failed = false;
  let request: ClientRequest | undefined;
  const target = { port, machine: t.machine };
  let forwarded = false;
  const close = async () => {
    request?.destroy();
    if (forwarded) await t.invoke('remote.forward.close', target);
  };
  const wait = async (after: number) => {
    const start = performance.now();
    while (seen <= after && !failed && performance.now() - start < deadline) await delay(5);
    if (seen <= after || failed) throw new Error('preview stream interrupted');
  };
  try {
    let localPort = port;
    if (t.machine !== undefined) {
      const grant = await t.invoke('remote.forward.open', target) as { localPort: number };
      localPort = grant.localPort;
      forwarded = true;
      if (!t.pressure && localPort === port) throw new Error('preview bypassed forward');
    }
    request = get({ host: '127.0.0.1', port: localPort, agent: false }, response => {
      let pending = Buffer.alloc(0);
      response.on('data', chunk => {
        pending = Buffer.concat([pending, chunk]);
        while (pending.length >= rgbaBytes) {
          if (!pending.subarray(0, rgbaBytes).equals(frame(seen))) failed = true;
          seen++;
          pending = pending.subarray(rgbaBytes);
        }
      });
      response.once('error', () => { failed = true; });
      response.once('close', () => { failed = true; });
    });
    request.once('error', () => { failed = true; });
    await wait(0);
    return { close, count: () => seen, wait };
  } catch (error) {
    await close();
    throw error;
  }
}

const prefix = 64 * 1024;
const page = 1024 * 1024;

// Split the 8 MiB diff into distinct untracked files, below the RL2 message
// ceiling. Verify every added line, excluding patch headers from logical bytes.
// The first 64 KiB each way are a separate pair, so preview/heartbeat traffic
// cannot release the action. The remaining upload still uses real RL2 parts.
export async function beginTransfers(t: Transfer, route: NativeRoute | null) {
  if (!!route !== (t.machine !== undefined)) throw new Error('pressure route mismatch');
  const bytes = uploadBytes(t.ordinal);
  // GitService.status uses --untracked-files=normal: a new subdirectory
  // appears as one directory, not the individual files diff can read.
  const fixture = t.pressure ?? pressureHost(t.directory,t.ordinal,bytes);
  let stem:string;
  const parts = partsOf(bytes);
  const file = (i: number) => join(t.directory, stem + '-' + i + '.txt');
  async function download(i: number) {
    const { patch } = await t.invoke('git.diff', {
      directory: t.directory, scope: 'untracked', path: relative(t.directory, file(i)),
    }) as { patch: string };
    const expected = parts[i].toString().replace(/^(?=.)/gm, '+');
    if (!patch.endsWith('\n' + expected)) throw new Error('bulk diff mismatch');
  }
  let stream: Awaited<ReturnType<typeof preview>> | undefined;
  const release = route?.claimPressure();
  const close = async () => {
    try {
      try { await stream?.close(); }
      finally { await fixture.close(); }
    } finally { release?.(); }
  };
  try {
    const ready = await fixture.prepare();
    stem = ready.stem;
    stream = await preview(t,ready.port);
    const first = await Promise.allSettled([uploadFile(t, parts[0]), download(0)]);
    if (first.some(result => result.status === 'rejected')) throw new Error('pressure not established');
    const before = route?.traffic;
    let ended = false;
    const complete = () => { ended = true; };
    const bulk = Promise.allSettled([
      uploadFile(t, bytes.subarray(prefix)).finally(complete),
      (async () => { for (let i = 1; i < parts.length; i++) await download(i); })().finally(complete),
    ]);
    // An IPC invocation can take appreciable time just to serialize. On a
    // remote run require both streams back on the carrier before pressing.
    if (before && route) {
      const start = performance.now();
      while (!ended && (route.traffic.up - before.up < prefix || route.traffic.down - before.down < prefix)) {
        if (performance.now() - start >= deadline) break;
        await delay(5);
      }
      if (ended || performance.now() - start >= deadline) {
        await bulk;
        throw new Error('no simultaneous pressure on carrier');
      }
    }
    const seen = stream.count();
    const armed = route?.traffic;
    return async () => {
      try {
        const results = await bulk;
        if (results.some(result => result.status === 'rejected')) throw new Error('incomplete bulk transfer');
        await stream!.wait(seen);
        if (before && armed && route) {
          const after = route.traffic;
          if (after.up <= armed.up || after.down <= armed.down) throw new Error('transfer stopped at action');
          if (after.up - before.up < bytes.length - prefix || after.down - before.down < bytes.length - prefix)
            throw new Error('bulk bypassed shaped carrier');
        }
      } finally { await close(); }
    };
  } catch (error) {
    await close();
    throw error;
  }
}
