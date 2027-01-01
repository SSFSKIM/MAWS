// RW1: the isolated scene's actual TCP carriers, below the WebSocket and sealed RL2 traffic.
// A one-way link serializes bytes across connections, not once per socket. Propagation is
// pipelined: sleeping once per packet would silently throttle the impaired profile.
import { connect, createServer, type AddressInfo, type Socket } from 'node:net';
import { pipeTo, type LoopbackPipe } from '../loopback-pipe';
import { tailAddress } from './paired';
import { addedMs, maxCalibrationAge, paths } from './scenarios';

type Profile = 'quick' | 'impaired';
type Carrier = 'direct' | 'relay';

// Both runners verify the roots (including distinct source pins) before launch.
export function transitionRoots(scene:string, product:string, prior?:string):[string,string?] {
  if (/\/(upgrade|rollback)$/.test(scene) && (!prior || prior === product))
    throw new Error('a distinct pinned prior build is required');
  return scene.endsWith('/upgrade') ? [prior!,product] : [product,prior];
}

// Read at the event, not when the driver returns. A local Electron meter is
// asynchronous: start its request here too, then join snapshots after the run.
export function wireWindows(read:()=>number|Promise<number>) {
  const snapshot = () => Promise.resolve(read()).catch(() => Number.NaN);
  const starts:Promise<number>[] = [];
  const ends:Promise<number>[] = [];
  let audited:Promise<number> | undefined;
  async function delta(from:Promise<number>, to:Promise<number>) {
    const bytes = await to - await from;
    if (!Number.isSafeInteger(bytes) || bytes < 0) throw new Error('missing or reversed wire snapshot');
    return bytes;
  }
  return {
    start(i:number) {
      if (i !== starts.length) throw new Error('out-of-order wire window');
      starts.push(snapshot());
      if (i) ends[i-1] ??= starts[i]; // a late paint cannot double-bill the next marker
    },
    end(i:number) { ends[i] ??= snapshot(); },
    bytes(i:number) { return delta(starts[i],ends[i]); },
    audited() { audited = snapshot(); },
    async diagnostics(allPipes?:number) {
      if (!audited) throw new Error('missing driver boundary');
      const drained = snapshot();
      return {audit:await delta(ends[starts.length-1],audited),drain:await delta(audited,drained),allPipes:allPipes ?? await drained};
    },
  };
}

export class WireClock {
  private free = 0;
  private readonly bytesPerMs: number;
  readonly latency: number;
  extra = 0;
  ceiling = Infinity;

  constructor(profile: Profile | 'real') {
    this.bytesPerMs = { quick: 12_500, impaired: 1_250, real: Infinity }[profile];
    this.latency = profile === 'real' ? 0 : addedMs[profile];
  }

  due(now: number, length: number) {
    this.free = Math.max(this.free, now) + length / Math.min(this.bytesPerMs, this.ceiling);
    return this.free + this.latency + this.extra;
  }

  reset() { this.free = 0; }
}

// Keep at least one bandwidth-delay product in flight; propagate backpressure to
// the real sender rather than draining a whole transfer into the harness.
function forward(from: Socket, to: Socket, clock: WireClock, accept: (chunk: Buffer) => boolean) {
  const queue: { due: number; chunk: Buffer }[] = [];
  let pending = 0;
  let timer: NodeJS.Timeout | undefined;
  let ended = false;
  let blocked = false;

  function drain() { blocked = false; pump(); }
  function pump() {
    timer = undefined;
    while (queue.length) {
      const { due, chunk } = queue[0];
      const wait = due - performance.now();
      if (wait > 0) {
        timer = setTimeout(pump, Math.ceil(wait));
        return;
      }
      queue.shift();
      pending -= chunk.length;
      if (!to.write(chunk)) {
        blocked = true;
        from.pause();
        to.once('drain', drain);
        return;
      }
      if (pending < 256 * 1024) from.resume();
    }
    if (ended) to.end();
    else from.resume();
  }

  from.on('data', (chunk: Buffer) => {
    if (!accept(chunk)) return;
    queue.push({ due: clock.due(performance.now(), chunk.length), chunk });
    pending += chunk.length;
    if (pending >= 512 * 1024) from.pause();
    if (!timer && !blocked) pump();
  });
  from.on('end', () => {
    ended = true;
    if (!timer && !blocked) pump();
  });
  return () => {
    clearTimeout(timer);
    queue.length = 0;
    to.off('drain', drain);
  };
}

export class NativeRoute {
  private via: Carrier;
  get direct() { return this.via === 'direct'; }
  readonly switchable: boolean;
  readonly path: string;
  private readonly now: () => number;
  private readonly up: WireClock;
  private readonly down: WireClock;
  private readonly pipes = new Set<Pick<LoopbackPipe,'cut'|'restore'>>();
  private readonly targets = new Set<string>();
  private generation = 0;
  private losing = false;
  private sent = 0;
  private received = 0;
  private dropped = 0;
  private total = 0;
  private busy = false;
  private readonly real: boolean;

  // `real`: the path crosses a real network (two-macs.ts), so the pipes only count and cut; they add no delay and no limit.
  constructor(path: string, now = () => performance.now(), real = false, switchable = false) {
    if (!paths.includes(path) || !path.includes('/')) throw new Error('expected a remote X1 path');
    this.switchable = switchable;
    this.via = path.includes('/direct/') ? 'direct' : 'relay';
    this.path = path;
    this.now = now;
    this.real = real;
    const profile = real ? 'real' : path.endsWith('/quick') ? 'quick' : 'impaired';
    this.up = new WireClock(profile);
    this.down = new WireClock(profile);
  }

  // The silent roster member also retries its own machine socket. Neither
  // its bytes nor its reconnects belong to the subject's relay generation.
  bindTarget(ref:string) { this.targets.add(encodeURIComponent(ref)); }

  // TCP payload at ingress to the shaper, including framing, retransmitted
  // application messages and replies discarded during the loss interval.
  get revision() { return this.generation; }
  get wireBytes() { return this.total; } // all pipes, including registry and discovery
  get carrierBytes() { return this.sent + this.received; }
  get traffic() { return { up: this.sent, down: this.received }; }
  get droppedBytes() { return this.dropped; }

  // Arm BEFORE the action. Wait for separate host admission, then cut both
  // paths to end the corrupted stream; never resume in the middle of a frame.
  dropReplies() { this.losing = true; }
  // The other way to lose a reply, where the action asks something first and that answer must come: replies take
  // `ms` longer, so the far end has done it well before this one hears, and a `cut` then loses the reply on its way.
  slowReplies(ms: number) { this.down.extra = ms; }
  limitUpload(bytesPerMs = Infinity) { this.up.ceiling = bytesPerMs; }
  cut() {
    for (const pipe of this.pipes) pipe.cut();
    this.down.extra = 0;
    this.up.reset();
    this.down.reset();
    this.losing = false;
  }
  restore() {
    if (this.losing) throw new Error('cut the damaged connection before restore');
    for (const pipe of this.pipes) pipe.restore();
  }

  // The night diagnostic cuts both ways first. Restore discovery regardless of
  // which way can now carry the session; gate just B's machine socket below.
  restoreOn(way: Carrier) {
    if (!this.switchable) throw new Error('fixed carrier');
    this.via = way;
    this.restore();
  }

  // Arm on the disconnected subject, not its matched calibration pair. Exactly
  // one new selected socket must carry the restore, with no channel over the
  // other route between: `switched` is the link's own word on the channels it
  // took. A dial of the other route is no switch: a reconnect races both, and
  // the one that lost carried nothing.
  afterCut(revoked = false) {
    const {generation,sent,received} = this;
    return (link:{carrier:string|null;switched:boolean} | null) => {
      if (link?.switched) throw new Error('subject switched carrier');
      // An authenticated redial is not expected after a signed revocation.
      if (revoked && !link) return;
      if (revoked || link?.carrier !== (this.direct ? 'direct' : 'relay') ||
          this.generation !== generation+1 || this.sent === sent || this.received === received)
        throw new Error('unverified restored subject carrier');
    };
  }

  // Calibrate before pressure; sample that calibration when the urgent
  // action is actually released. Do not accept a reconnect as continued load.
  claimPressure() {
    if (this.busy || this.losing) throw new Error('route already occupied');
    this.busy = true;
    const generation = this.generation;
    return () => {
      this.busy = false;
      if (generation !== this.generation || this.losing) throw new Error('route changed under pressure');
    };
  }

  async calibrate(barrier: string, ping: () => Promise<{ carrier: string; rtt: number } | null>) {
    const carrier = this.direct ? 'direct' : 'relay';
    const path = this.path;
    if (!barrier.split('#')[0].endsWith(':' + path)) throw new Error('calibration path mismatch');
    const generation = this.generation;
    const start = this.now();
    const rtt: number[] = [];
    const check = () => {
      if (generation !== this.generation || this.losing) throw new Error('route changed during calibration');
    };
    for (let i = 0; i < 5; i++) {
      check();
      if (this.busy) throw new Error('cannot calibrate under pressure');
      const { sent, received } = this;
      const pong = await ping();
      check();
      if (this.busy || pong?.carrier !== carrier || sent === this.sent || received === this.received ||
          !Number.isFinite(pong.rtt) || Math.ceil(pong.rtt) < 2 * this.up.latency - 1)
        throw new Error('unverified carrier round trip');
      rtt.push(Math.ceil(pong.rtt));
    }
    return () => {
      check();
      const ageMs = Math.ceil(this.now() - start);
      if (ageMs < 0 || ageMs > maxCalibrationAge) throw new Error('expired calibration');
      return { barrier, path, rtt, ageMs };
    };
  }

  // The peer's preload picked the exact ws dial before TLS. No HTTP
  // recorder here: relay traffic remains opaque to both ends of this pipe.
  async pairedPipe(path:string, host:string, port:number) {
    let blocked = false;
    const live = new Set<() => void>();
    const server = createServer({allowHalfOpen:true}, client => {
      if (blocked) return void client.destroy();
      const upstream = connect({host,port,allowHalfOpen:true});
      this.generation++;
      const send = forward(client,upstream,this.up, chunk => {
        this.sent += chunk.length;
        this.total += chunk.length;
        return true;
      });
      const receive = forward(upstream,client,this.down,chunk => {
        this.received += chunk.length;
        this.total += chunk.length;
        if (!this.losing) return true;
        this.dropped += chunk.length;
        return false;
      });
      const close = () => {
        if (!live.delete(close)) return;
        this.generation++;
        send();
        receive();
        client.destroy();
        upstream.destroy();
      };
      live.add(close);
      for (const socket of [client,upstream]) {
        socket.on('error',close);
        socket.once('close',close);
      }
    });
    await new Promise<void>((resolve,reject) => {
      server.once('error',reject);
      server.listen(path,resolve);
    });
    const pipe = {
      cut: () => {
        blocked = true;
        this.generation++;
        for (const close of live) close();
      },
      restore: () => { blocked = false; },
      close: async () => {
        this.pipes.delete(pipe);
        pipe.cut();
        await new Promise<void>(resolve => server.close(() => resolve()));
      },
    };
    this.pipes.add(pipe);
    return pipe;
  }

  // Keep loopback-pipe's cut/stall/hold semantics. Its upstream is our shaper;
  // reset also cancels bytes still in flight at the instant of the cut.
  async pipe(way: Carrier, target: string): Promise<LoopbackPipe> {
    const url = new URL(target);
    const elsewhere = this.real && way === 'direct' && tailAddress(url.hostname);
    if ((url.hostname !== '127.0.0.1' && !elsewhere) || !url.port) throw new Error('loopback target required');
    const live = new Set<() => void>();
    const server = createServer({ allowHalfOpen: true }, client => {
      if (this.switchable && !this.direct && way === 'direct') return void client.destroy();
      const host = connect({ host: url.hostname, port: Number(url.port), allowHalfOpen: true });
      let carrier = false;
      let header: string | null = '';
      const selected = () => carrier && this.direct === (way === 'direct');
      const send = forward(client, host, this.up, chunk => {
        this.total += chunk.length;
        let length = chunk.length;
        // Empty direct reachability probes are not a generation. On the hub
        // classify only the request line; no addresses appear in evidence.
        if (header !== null) {
          if (way === 'direct') carrier = true;
          else {
            length += header.length;
            header += chunk.subarray(0, 1024).toString('latin1');
            if (!header.includes('\n') && header.length < 1024) return true;
            const match = /^GET \/api\/machines\/([^/? ]+)\/socket[? ]/.exec(header);
            carrier = !!match && this.targets.has(match[1]);
            if (carrier && this.switchable && this.direct) {
              client.destroy();
              return false;
            }
          }
          if (selected()) this.generation++;
          header = null;
        }
        if (selected()) this.sent += length;
        return true;
      });
      const receive = forward(host, client, this.down, chunk => {
        this.total += chunk.length;
        if (selected()) this.received += chunk.length;
        if (!this.losing || !carrier) return true;
        this.dropped += chunk.length;
        return false;
      });
      const reset = () => {
        if (!live.delete(reset)) return;
        if (selected()) this.generation++;
        send();
        receive();
        client.destroy();
        host.destroy();
      };
      live.add(reset);
      for (const socket of [client, host]) {
        socket.on('error', reset);
        socket.once('close', reset);
      }
    });
    await new Promise<void>((ok, fail) => {
      server.once('error', fail);
      server.listen(0, '127.0.0.1', ok);
    });
    const front = await pipeTo('http://127.0.0.1:' + (server.address() as AddressInfo).port)
      .catch(error => { server.close(); throw error; });
    const reset = () => {
      this.generation++;
      for (const close of live) close();
    };
    const pipe: LoopbackPipe = {
      ...front,
      cut: () => { front.cut(); reset(); },
      stall: () => { front.stall(); reset(); },
      hold: () => { front.hold(); reset(); },
      close: async () => {
        this.pipes.delete(pipe);
        reset();
        await front.close();
        await new Promise<void>(resolve => server.close(() => resolve()));
      },
    };
    this.pipes.add(pipe);
    return pipe;
  }
}
