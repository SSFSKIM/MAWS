import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import { connect, createServer, type AddressInfo } from 'node:net';
import { expect, test } from 'vitest';
import { GitService } from '../../../src/services/git/service';
import { runGit } from '../git-fixture';
import { beginTransfers, pressureHost, uploadBytes, type Transfer } from './route-transfer';
import { NativeRoute, WireClock, transitionRoots, wireWindows } from './route';

test('both runners launch the old build only for upgrade, never substitute the current checkout', () => {
  for (const lane of ['A','B']) {
    expect(transitionRoots(lane+'/upgrade','candidate','prior')).toEqual(['prior','candidate']);
    expect(transitionRoots(lane+'/rollback','candidate','prior')).toEqual(['candidate','prior']);
    for (const kind of ['upgrade','rollback']) {
      expect(() => transitionRoots(lane+'/'+kind,'candidate')).toThrow();
      expect(() => transitionRoots(lane+'/'+kind,'candidate','candidate')).toThrow();
    }
  }
});

test('snapshots clip overlapping markers and exclude gaps, audit and pressure drain even for an async meter', async () => {
  let bytes = 50;
  const windows = wireWindows(async () => bytes);
  windows.start(0);
  bytes += 45;
  windows.start(1);
  bytes += 7;
  windows.end(0);
  bytes += 10;
  windows.end(1);
  bytes += 100;
  windows.start(2);
  bytes += 23;
  windows.end(2);
  bytes += 90;
  windows.audited();
  bytes += 3000;
  expect(await Promise.all([0,1,2].map(i=>windows.bytes(i)))).toEqual([45,17,23]);
  expect(await windows.diagnostics(6000)).toEqual({audit:90,drain:3000,allPipes:6000});
});

test('propagation overlaps serialization but sockets sharing a direction cannot multiply bandwidth', () => {
  const wire = new WireClock('quick');
  expect(wire.due(0, 125_000)).toBe(30);
  expect(wire.due(1, 125_000)).toBe(40);
  expect(wire.due(90, 125_000)).toBe(120);
  const slow = new WireClock('impaired');
  expect(slow.due(0, 125_000)).toBe(200);
  expect(slow.due(20, 125_000)).toBe(300);
});

const barrier = '11111111111111111111111111111111:A/send:macos/direct/quick#0';
const request = 'GET /api/machines/test/socket HTTP/1.1\r\n\r\n';

// Real loopback connections, no elapsed-time assertions. Each write waits for the previous echo.
async function rig(path = 'macos/direct/quick', relay = false) {
  let now = 100;
  const route = new NativeRoute(path, () => now);
  route.bindTarget('test');
  const server = createServer(socket => {
    socket.on('error', () => socket.destroy());
    socket.pipe(socket);
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const pipe = await route.pipe(route.direct && !relay ? 'direct' : 'relay', 'http://127.0.0.1:' + (server.address() as AddressInfo).port);
  const dial = () => connect(Number(new URL(pipe.url).port), '127.0.0.1');
  const client = dial();
  const echo = async (msg: string) => {
    client.write(msg);
    expect((await once(client, 'data'))[0].toString()).toBe(msg);
  };
  return {
    route, client, echo, dial, advance: (ms: number) => { now += ms; },
    async close() {
      client.destroy();
      await pipe.close();
      await new Promise<void>(resolve => server.close(() => resolve()));
    },
  };
}

test('five fresh echoes must use the shaped carrier; count both directions once and expire at the barrier', async () => {
  const r = await rig();
  try {
    await r.echo(request);
    let n = 0;
    const ping = async () => {
      await r.echo('p');
      r.advance(41);
      return { carrier: 'direct', rtt: 40.1 + n++ };
    };
    const sample = await r.route.calibrate(barrier, ping);
    expect(sample()).toEqual({ barrier, path: r.route.path, rtt: [41,42,43,44,45], ageMs: 205 });
    expect(r.route.wireBytes).toBe(2 * (request.length + 5));
    expect(r.route.carrierBytes).toBe(2 * (request.length + 5));
    await expect(r.route.calibrate(barrier, async () => ({ carrier: 'direct', rtt: 60 }))).rejects.toThrow();
    await expect(r.route.calibrate(barrier, async () => ({ ...await ping(), carrier: 'relay' }))).rejects.toThrow();
    await expect(r.route.calibrate(barrier, async () => ({ ...await ping(), rtt: 4 }))).rejects.toThrow();
    r.advance(60_000);
    expect(() => sample()).toThrow();
    const fresh = await r.route.calibrate(barrier, ping);
    r.route.cut();
    r.route.restore();
    expect(() => fresh()).toThrow();
  } finally { await r.close(); }
});

test('reply suppression still lets the request reach the host; a cut resets the socket and never replays', async () => {
  const r = await rig('macos/relay/quick');
  try {
    await r.echo(request);
    r.route.dropReplies();
    const received: Buffer[] = [];
    r.client.on('data', data => received.push(data));
    r.client.write('intent');
    await expect.poll(() => r.route.droppedBytes).toBe(6);
    const closed = once(r.client, 'close');
    r.route.cut();
    await closed;
    expect(received).toHaveLength(0);
    r.route.restore();
    const next = r.dial();
    next.write(request);
    expect((await once(next, 'data'))[0].toString()).toBe(request);
    next.destroy();
  } finally { await r.close(); }
});

test('a calibration cannot be relabelled as a different profile', async () => {
  const r = await rig();
  try {
    await r.echo(request);
    await expect(r.route.calibrate(barrier.replace('/quick', '/impaired'), async () => {
      await r.echo('p');
      return { carrier: 'direct', rtt: 220 };
    })).rejects.toThrow();
  } finally { await r.close(); }
});

test('relay bytes cannot stand in for a probe on the selected direct path', async () => {
  const r = await rig('macos/direct/quick', true);
  try {
    await r.echo(request);
    await expect(r.route.calibrate(barrier, async () => {
      await r.echo('p');
      return { carrier: 'direct', rtt: 42 };
    })).rejects.toThrow();
  } finally { await r.close(); }
});

test('a multi-window stream survives backpressure, in order and without repeated wire counts', async () => {
  const r = await rig();
  try {
    const source = Buffer.alloc(1024 * 1024);
    for (let i = 0; i < source.length; i += 4) source.writeUInt32BE(i, i);
    const pieces: Buffer[] = [];
    await new Promise<void>((ok, fail) => {
      let count = 0;
      r.client.on('error', fail);
      r.client.on('data', data => {
        pieces.push(data);
        count += data.length;
        if (count >= source.length) ok();
      });
      r.client.write(source);
    });
    expect(Buffer.concat(pieces).equals(source)).toBe(true);
    expect(r.route.wireBytes).toBe(2 * source.length);
  } finally { await r.close(); }
});

test('load requires both verified prefixes before release, exact final bytes and a live preview', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'rw-pressure-'));
  const service = new GitService({ env: { PATH: process.env.PATH, HOME: directory } });
  const root = join(directory, '.claude', 'desk-uploads', 'fixture');
  mkdirSync(root, { recursive: true });
  const uploaded: Buffer[] = [];
  const downloaded: Buffer[] = [];
  const fixture: Transfer = {
    directory, ordinal: 12, session: 'fixture',
    async invoke(name, input) {
      if (name === 'files.upload') {
        const file = (input as {files: {bytes: string}[]}).files[0];
        const path = join(root, 'part-' + uploaded.length);
        const bytes = Buffer.from(file.bytes, 'base64');
        uploaded.push(bytes);
        writeFileSync(path, bytes);
        return { status: 'ok', paths: [path] };
      }
      if (name !== 'git.diff') throw new Error('unexpected local forwarding');
      const body = readFileSync(join(directory, (input as {path:string}).path));
      downloaded.push(body);
      return service.diff(input as Parameters<GitService['diff']>[0]);
    },
  };
  try {
    await runGit(directory, ['init', '-q']);
    // A healthy preview and completed prefixes must not release the action
    // if the first remainder in either direction cannot be verified.
    for (const broken of ['git.diff','files.upload']) for (const at of [2,3]) {
      let calls = 0;
      let released = false;
      const attempt = async () => {
        const drain = await beginTransfers({ ...fixture, async invoke(name,input) {
          if (name === broken && ++calls === at) throw new Error('unverified remainder');
          return fixture.invoke(name,input);
        } }, null);
        released = true;
        await drain();
      };
      await expect(attempt()).rejects.toThrow();
      expect(released).toBe(false);
      uploaded.length = downloaded.length = 0;
    }
    // The in-process uploader can otherwise drain while Git spawns. Hold
    // each third response across the trigger, independent of host speed.
    let proceed!:()=>void;
    const inFlight = new Promise<void>(resolve => { proceed = resolve; });
    const done = await beginTransfers({...fixture,async invoke(name,input) {
      const bytes = name === 'files.upload' ? uploaded : downloaded;
      const answer = fixture.invoke(name,input);
      if (bytes.length === 3) await inFlight;
      return answer;
    }}, null);
    expect(uploaded[0].length).toBe(65536);
    expect(downloaded[0].length).toBe(65536);
    const pending = [uploaded.length,downloaded.length];
    try {
      done.trigger();
    } finally { proceed(); await done(); }
    // Prefix, independently verified remainder progress, another outstanding request,
    // and new work in each direction issued only after pressure release.
    expect(Math.min(...pending)).toBeGreaterThanOrEqual(3);
    expect(uploaded.length).toBeGreaterThan(pending[0]);
    expect(downloaded.length).toBeGreaterThan(pending[1]);
    const payload = uploadBytes(12);
    expect(payload.length).toBe(8 * 1024 * 1024);
    expect(payload.subarray(-256, -240).toString()).toBe('0000001200032767');
    expect(Buffer.concat(uploaded).equals(payload)).toBe(true);
    expect(Buffer.concat(downloaded).equals(payload)).toBe(true);

    await expect(beginTransfers({ ...fixture, async invoke(name, input) {
      if (name === 'git.diff') return { patch: 'wrong'.repeat(20000) };
      return fixture.invoke(name, input);
    } }, null)).rejects.toThrow();
  } finally { service.dispose(); rmSync(directory, { recursive: true, force: true }); }
});

test('a registry response costs wire bytes but is not a carrier round trip', async () => {
  const r = await rig('macos/relay/quick');
  try {
    const registry = 'GET /api/registry/socket HTTP/1.1\r\n\r\n';
    await r.echo(registry);
    expect(r.route.wireBytes).toBe(registry.length * 2);
    expect(r.route.carrierBytes).toBe(0);
    expect(r.route.traffic).toEqual({ up: 0, down: 0 });
  } finally { await r.close(); }
});

test('only idle pings can calibrate a busy release; a cut voids the pressure witness', async () => {
  const r = await rig();
  try {
    await r.echo(request);
    const ping = async () => {
      await r.echo('p');
      return { carrier: 'direct', rtt: 41 };
    };
    const witness = await r.route.calibrate(barrier, ping);
    const finish = r.route.claimPressure();
    expect(witness().rtt).toHaveLength(5);
    await expect(r.route.calibrate(barrier, ping)).rejects.toThrow();
    r.route.cut();
    r.route.restore();
    expect(finish).toThrow();
  } finally { await r.close(); }
});

test('the actual subject must reconnect once on the chosen carrier, not just a matched control', async () => {
  const r = await rig();
  try {
    await r.echo(request);
    r.route.cut();
    const verify = r.route.afterCut();
    const refusal = r.route.afterCut(true);
    r.route.restore();
    // With a signed revocation, a terminal denial cannot have an active link.
    expect(() => refusal(undefined)).not.toThrow();
    expect(() => refusal({state:'up',carrier:'direct'})).toThrow();
    const direct = {state:'up',carrier:'direct'};
    expect(() => verify(direct)).toThrow();
    const next = r.dial();
    try {
      next.write(request);
      await once(next,'data');
      expect(() => verify(direct)).not.toThrow();
      expect(() => verify({state:'up',carrier:'relay'})).toThrow();
      expect(() => verify({state:'down',carrier:'direct'})).toThrow();
      const extra = r.dial();
      try {
        extra.write(request);
        await once(extra,'data');
        expect(() => verify(direct)).toThrow();
      } finally { extra.destroy(); }
    } finally { next.destroy(); }
  } finally { await r.close(); }
});

test('the host verifies the specific upload page, not a different page of the same size', async () => {
  const directory = realpathSync(mkdtempSync(join(tmpdir(),'rw-host-')));
  const root = join(directory,'.claude','desk-uploads','fixture');
  mkdirSync(root,{recursive:true});
  const host = pressureHost(directory,22);
  try {
    const {stem} = await host.prepare();
    const page = readFileSync(join(directory,stem+'-2.txt'));
    writeFileSync(join(root,'chunk'),page);
    expect(await host.verify('fixture','chunk',page.length,2)).toBe(true);
    expect(await host.verify('fixture','chunk',page.length,3)).toBe(false);
  } finally { await host.close(); rmSync(directory,{recursive:true,force:true}); }
});

test('unrelated machine socket churn cannot pay for a probe, inflate bytes or invalidate the selected generation', async () => {
  const r = await rig('macos/relay/quick');
  try {
    const silent = request.replace('/test/', '/silent/');
    await r.echo(silent);
    expect(r.route.carrierBytes).toBe(0);
    expect(r.route.revision).toBe(0);
    const subject = r.dial();
    try {
      subject.write(request);
      await once(subject,'data');
      expect(r.route.revision).toBe(1);
      expect(r.route.carrierBytes).toBe(2*request.length);
    } finally { subject.destroy(); }
  } finally { await r.close(); }
});

test('a TCP reachability probe without an exchange is not another direct connection generation', async () => {
  const r = await rig();
  try {
    await r.echo(request);
    const generation = r.route.revision;
    const probe = r.dial();
    probe.end();
    await once(probe,'close');
    await r.echo('still connected');
    expect(r.route.revision).toBe(generation);
  } finally { await r.close(); }
});
