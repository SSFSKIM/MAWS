// THROWAWAY (rw5-open-probe, never landed). TCP pipes with a network in them: a delay each way and a byte rate, one
// queue per direction shared by every connection of that direction (a link, not a socket), order kept. A byte is due at
// max(now, link free) + its time on the wire + the delay, so bandwidth delay adds up and the delay is pipelined.
import { connect, createServer, type AddressInfo, type Socket } from 'node:net';
import type { LoopbackPipe } from '../../../test/support/loopback-pipe';

export interface Shape { name: string; oneWayMs: number; bytesPerMs: number | null }
export const SHAPES = {
  none: { name: 'none', oneWayMs: 0, bytesPerMs: null },
  quick: { name: 'quick', oneWayMs: 20, bytesPerMs: null }, // +40 ms round trip, no rate limit
  impaired: { name: 'impaired', oneWayMs: 100, bytesPerMs: 1_250 }, // +200 ms round trip, 10 Mbit/s
} as const satisfies Record<string, Shape>;

export const clock = () => performance.timeOrigin + performance.now();
type Way = 'up' | 'down'; // up: from the app; down: towards it

export class ShapedRoute {
  readonly direct = true; // startRemoteScene: put a pipe in front of the listener too
  shape: Shape = SHAPES.none;
  private readonly free = { up: 0, down: 0 };
  readonly #log: Record<Way, { at: number; bytes: number }[]> = { up: [], down: [] }; // cumulative since mark(), as handed to the receiving side
  readonly #frames: { at: number; way: Way; bytes: number }[] = [];
  #open = 0;

  /** Starts the byte record afresh. */
  mark(): void {
    this.#log.up = [{ at: 0, bytes: 0 }];
    this.#log.down = [{ at: 0, bytes: 0 }];
    this.#frames.length = 0;
  }
  /** Bytes handed over by `at` (this Mac's epoch clock) since the last mark. */
  bytesBy(way: Way, at: number): number {
    const log = this.#log[way];
    for (let i = log.length - 1; i >= 0; i -= 1) if (log[i]!.at <= at) return log[i]!.bytes;
    return 0;
  }
  /** WebSocket data messages that entered the pipe between the two times, and how often a way's run of them began. */
  messages(from: number, to: number): { up: number; down: number; turns: number } {
    const seen = this.#frames.filter((f) => f.at >= from && f.at <= to);
    let turns = 0;
    let last: Way = 'down';
    for (const { way } of seen) {
      if (way === 'up' && last === 'down') turns += 1;
      last = way;
    }
    return { up: seen.filter((f) => f.way === 'up').length, down: seen.filter((f) => f.way === 'down').length, turns };
  }
  get connections(): number { return this.#open; }

  #due(way: Way, length: number): number {
    const now = performance.now();
    const { bytesPerMs, oneWayMs } = this.shape;
    this.free[way] = Math.max(this.free[way], now) + (bytesPerMs === null ? 0 : length / bytesPerMs);
    return this.free[way] + oneWayMs;
  }

  #forward(from: Socket, to: Socket, way: Way): () => void {
    const queue: { due: number; chunk: Buffer }[] = [];
    let pending = 0;
    let timer: NodeJS.Timeout | undefined;
    let blocked = false;
    let ended = false;
    const frames = frameReader((bytes) => this.#frames.push({ at: clock(), way, bytes }));
    // held here at most: 512 KB on a limited link (the 125 KB its delay holds, and a queue of about 300 ms at 10 Mbit/s),
    // else ample; read on again as soon as a little of it is gone, so the link never runs dry while there is more
    const most = () => (this.shape.bytesPerMs === null ? 16 * 1024 * 1024 : 512 * 1024);
    const pump = () => {
      timer = undefined;
      if (blocked) return;
      while (queue.length > 0) {
        const wait = queue[0]!.due - performance.now();
        if (wait > 0.5) {
          timer = setTimeout(pump, wait);
          return;
        }
        const { chunk } = queue.shift()!;
        pending -= chunk.length;
        const log = this.#log[way];
        log.push({ at: clock(), bytes: (log.at(-1)?.bytes ?? 0) + chunk.length });
        if (!to.write(chunk)) {
          blocked = true;
          to.once('drain', () => { blocked = false; pump(); });
          break;
        }
      }
      if (pending < most() - 32 * 1024) from.resume();
      if (ended && queue.length === 0) to.end();
    };
    from.on('data', (chunk: Buffer) => {
      frames(chunk);
      // a chunk is at most 16 KB on the link, so a large write is not one lump
      for (let at = 0; at < chunk.length; at += 16_384) {
        const part = chunk.subarray(at, at + 16_384);
        queue.push({ due: this.#due(way, part.length), chunk: part });
      }
      pending += chunk.length;
      if (pending >= most()) from.pause();
      if (timer === undefined) pump();
    });
    from.on('end', () => { ended = true; if (timer === undefined) pump(); });
    return () => { clearTimeout(timer); queue.length = 0; };
  }

  async pipe(_way: 'direct' | 'relay', target: string): Promise<LoopbackPipe> {
    const port = Number(new URL(target).port);
    let refusing = false;
    const live = new Set<() => void>();
    const server = createServer({ allowHalfOpen: true }, (client) => {
      if (refusing) return void client.destroy();
      const host = connect({ host: '127.0.0.1', port, allowHalfOpen: true });
      client.setNoDelay(true);
      host.setNoDelay(true);
      this.#open += 1;
      const stops = [this.#forward(client, host, 'up'), this.#forward(host, client, 'down')];
      const end = () => {
        if (!live.delete(end)) return;
        this.#open -= 1;
        for (const stop of stops) stop();
        client.destroy();
        host.destroy();
      };
      live.add(end);
      for (const socket of [client, host]) {
        socket.on('error', end);
        socket.once('close', end);
      }
    });
    await new Promise<void>((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok); });
    const endAll = () => {
      for (const end of [...live]) end();
      this.free.up = 0;
      this.free.down = 0;
    };
    const no = () => { throw new Error('open-probe: not a state this pipe has'); };
    return {
      url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      cut: () => { refusing = true; endAll(); },
      restore: () => { refusing = false; },
      stall: no,
      hold: no,
      requests: () => [],
      close: () => new Promise<void>((done) => { refusing = true; endAll(); server.close(() => done()); }),
    };
  }
}

// Counts one side's WebSocket data messages (after its HTTP head); anything else leaves it silent.
function frameReader(said: (bytes: number) => void): (chunk: Buffer) => void {
  let head: Buffer | null = Buffer.alloc(0);
  let hold = Buffer.alloc(0);
  let skip = 0;
  let total = 0;
  let off = false;
  return (input) => {
    if (off) return;
    let chunk = input;
    if (head !== null) {
      head = Buffer.concat([head, chunk]);
      const end = head.indexOf('\r\n\r\n');
      if (end < 0) { off = head.length > 16_384; return; }
      const text = head.subarray(0, end).toString('latin1');
      if (!/upgrade: websocket/i.test(text)) { off = true; return; }
      chunk = head.subarray(end + 4);
      head = null;
    }
    for (;;) {
      if (skip > 0) {
        const taken = Math.min(skip, chunk.length);
        skip -= taken;
        chunk = chunk.subarray(taken);
        if (skip > 0) return;
      }
      if (hold.length > 0) { chunk = Buffer.concat([hold, chunk]); hold = Buffer.alloc(0); }
      if (chunk.length < 2) { hold = Buffer.from(chunk); return; }
      const masked = (chunk[1]! & 0x80) !== 0;
      let length = chunk[1]! & 0x7f;
      let size = 2;
      if (length === 126) size = 4;
      else if (length === 127) size = 10;
      if (chunk.length < size) { hold = Buffer.from(chunk); return; }
      if (length === 126) length = chunk.readUInt16BE(2);
      else if (length === 127) length = Number(chunk.readBigUInt64BE(2));
      const opcode = chunk[0]! & 0x0f;
      if (opcode <= 2) {
        total += length;
        if ((chunk[0]! & 0x80) !== 0) { said(total); total = 0; }
      }
      skip = size + (masked ? 4 : 0) + length;
    }
  };
}

/** The pipe alone: a byte there and back, and `bytes` from the far side, through this shape. */
export async function checkShape(shape: Shape, bytes: number): Promise<{ shape: string; echoMs: number[]; transferBytes: number; transferMs: number; mbit: number }> {
  const far = createServer((socket) => {
    socket.setNoDelay(true);
    socket.on('error', () => undefined);
    socket.on('data', (chunk) => (chunk[0] === 1 ? socket.write(Buffer.from([1])) : void socket.write(Buffer.alloc(bytes, 7))));
  });
  await new Promise<void>((ok) => far.listen(0, '127.0.0.1', ok));
  const route = new ShapedRoute();
  route.shape = shape;
  const pipe = await route.pipe('direct', `http://127.0.0.1:${(far.address() as AddressInfo).port}`);
  const near = connect({ host: '127.0.0.1', port: Number(new URL(pipe.url).port) });
  await new Promise<void>((ok) => near.once('connect', ok));
  near.setNoDelay(true);
  const ask = (code: number, want: number) => new Promise<number>((done) => {
    const at = performance.now();
    let got = 0;
    const on = (chunk: Buffer) => { got += chunk.length; if (got >= want) { near.off('data', on); done(performance.now() - at); } };
    near.on('data', on);
    near.write(Buffer.from([code]));
  });
  const echoMs: number[] = [];
  for (let i = 0; i < 5; i += 1) echoMs.push(Math.round((await ask(1, 1)) * 10) / 10);
  const transferMs = await ask(2, bytes);
  near.destroy();
  await pipe.close();
  await new Promise<void>((done) => far.close(() => done()));
  return { shape: shape.name, echoMs, transferBytes: bytes, transferMs: Math.round(transferMs), mbit: Math.round((bytes * 8) / transferMs / 100) / 10 };
}
