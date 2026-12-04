// The hosted store as the suites load it (worker-under-test.ts re-exports both): the deployed `Store` with the suites'
// seams, each reached through its own fetch at a `/__test/…` path (STORE_*_PATH), and the Worker's bucket with one.
//   - The `Store`'s clock is moved on, and its alarm is run by the suite (the runtime's then does nothing, so only what
//     the suite does acts on the moved times). It answers what it holds and shows, and purges on the suite's word.
//   - It holds a call at a gate until released (`StoreHold`): its next relay check's answer (`link`), its next `holds`
//     answer (`holds`), its next upload leave once given (`admit`), its next `bytesHeld` before it is judged
//     (`confirm`), its next bucket deletion, its own or the Worker's (`delete`), and its next purge before it begins
//     (`purge`). A gate armed and not yet reached can be disarmed.
//   - It fails its next `bytesHeld` or bucket deletion.
//   - The Worker's bucket write fails, retryable, once it has read the body's first chunk, for a request that carries
//     `BUCKET_FAULT_HEADER: put`, as the bucket failing mid-stream would; its deletions pass the `Store`'s gate.
import { Store as DeployedStore, storeObjectName } from '../../src/objects/store';
import type { Env } from '../../src/env';
import {
  BUCKET_FAULT_HEADER,
  STORE_ALARM_PATH,
  STORE_CLOCK_PATH,
  STORE_FAULT_PATH,
  STORE_GATE_PATH,
  STORE_HOLD_PATH,
  STORE_PURGE_PATH,
  STORE_VIEW_PATH,
  type StoreHold,
} from './send-fault';

/** A gate the suite holds a call at: armed, the next call waits until the suite releases it. */
type Hold = { armed: boolean; release?: () => void };

/** The hosted store's object for one machine, with the suites' clock, alarm, holds and faults. */
export class Store extends DeployedStore {
  private readonly holds_ = new Map<StoreHold, Hold>();

  protected now(): number {
    return Date.now() + (this.ctx.storage.kv.get<number>('clock-ahead') ?? 0);
  }

  /** Waits at `name`'s gate when it is armed, once. */
  private async gate(name: StoreHold): Promise<void> {
    const hold = this.holds_.get(name);
    if (!hold?.armed) return;
    hold.armed = false;
    await new Promise<void>((resolve) => (hold.release = resolve));
  }

  protected async relayLink(): Promise<number | null> {
    const link = await super.relayLink();
    await this.gate('link');
    return link;
  }

  async holds(): ReturnType<DeployedStore['holds']> {
    const holds = await super.holds();
    await this.gate('holds');
    return holds;
  }

  async admitBytes(...args: Parameters<DeployedStore['admitBytes']>): ReturnType<DeployedStore['admitBytes']> {
    const admitted = await super.admitBytes(...args);
    if (admitted.ok) await this.gate('admit');
    return admitted;
  }

  async bytesHeld(...args: Parameters<DeployedStore['bytesHeld']>): ReturnType<DeployedStore['bytesHeld']> {
    await this.gate('confirm');
    if (this.ctx.storage.kv.delete('fault-held')) throw new Error('a failure the suite injected into bytesHeld');
    return super.bytesHeld(...args);
  }

  async purge(): Promise<void> {
    await this.gate('purge');
    return super.purge();
  }

  /** The bucket, its deletions held or failed when the suite armed them. */
  protected bucket(): R2Bucket | undefined {
    const real = super.bucket();
    if (!real) return real;
    return {
      list: (options?: R2ListOptions) => real.list(options),
      delete: async (keys: string | string[]) => {
        await this.gate('delete');
        if (this.ctx.storage.kv.delete('fault-bucket')) throw new Error('a failure the suite injected into a bucket deletion');
        return real.delete(keys);
      },
    } as unknown as R2Bucket;
  }

  /** Once the suite drives the clock or the alarm, the runtime's alarm does nothing: only what the suite does acts. */
  async alarm(): Promise<void> {
    if (this.ctx.storage.kv.get<boolean>('alarm-by-suite')) return;
    return super.alarm();
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const body = request.method === 'POST' ? ((await request.json()) as Record<string, unknown>) : {};
    const view = async () => {
      this.copy.due(this.now());
      const alarm = await this.ctx.storage.getAlarm();
      return Response.json({ ...this.viewCopy(), now: this.now(), alarm: alarm === null ? null : alarm - Date.now() + this.now() });
    };
    if (url.pathname === STORE_VIEW_PATH) return view();
    if (url.pathname === STORE_CLOCK_PATH) {
      this.ctx.storage.kv.put('alarm-by-suite', true);
      this.ctx.storage.kv.put('clock-ahead', (this.ctx.storage.kv.get<number>('clock-ahead') ?? 0) + (body.ms as number));
      return Response.json({ now: this.now() });
    }
    if (url.pathname === STORE_ALARM_PATH) {
      this.ctx.storage.kv.put('alarm-by-suite', true);
      await super.alarm();
      return view();
    }
    if (url.pathname === STORE_HOLD_PATH) {
      if (typeof body.hold === 'string') {
        this.holds_.set(body.hold as StoreHold, { armed: true });
        return new Response('armed');
      }
      if (typeof body.disarm === 'string') {
        this.holds_.delete(body.disarm as StoreHold);
        return new Response('disarmed');
      }
      const name = (body.release ?? body.held) as StoreHold;
      const hold = this.holds_.get(name);
      if (body.held !== undefined) return new Response(hold?.release ? 'held' : 'none');
      const release = hold?.release;
      if (hold) hold.release = undefined;
      release?.();
      return new Response(release ? 'released' : 'none');
    }
    if (url.pathname === STORE_GATE_PATH) {
      await this.gate(body.gate as StoreHold);
      return new Response('passed');
    }
    if (url.pathname === STORE_FAULT_PATH) {
      this.ctx.storage.kv.put(`fault-${body.fault as string}`, true);
      return new Response('armed');
    }
    if (url.pathname === STORE_PURGE_PATH) {
      this.ctx.storage.kv.put('alarm-by-suite', true);
      await this.purge();
      return view();
    }
    return new Response('not found', { status: 404 });
  }
}

/** The Worker, its bucket wrapped on the store's routes: a deletion of the Worker's passes the `Store`'s `delete` gate
 * first, and a request with `BUCKET_FAULT_HEADER: put` has its write fail midway. */
export function withStoreBucket(worker: ExportedHandler<Env>): ExportedHandler<Env> {
  return {
    ...worker,
    fetch(request, env, ctx) {
      const real = env.STORE_BYTES;
      if (!real || !new URL(request.url).pathname.startsWith('/machine/store/')) return worker.fetch!(request, env, ctx);
      const failPut = request.headers.get(BUCKET_FAULT_HEADER) === 'put';
      const bucket = {
        put: async (key: string, value: ReadableStream | Uint8Array, options?: R2PutOptions) => {
          if (!failPut) return real.put(key, value, options);
          if (value instanceof ReadableStream) await value.getReader().read();
          throw Object.assign(new Error('a failure the suite injected into a bucket write'), { retryable: true });
        },
        delete: async (keys: string | string[]) => {
          for (const key of [keys].flat()) {
            const [org, ref] = key.split('/');
            const store = env.STORE.get(env.STORE.idFromName(storeObjectName(org, ref)));
            await store.fetch(`http://seam${STORE_GATE_PATH}`, { method: 'POST', body: JSON.stringify({ gate: 'delete' }) });
          }
          return real.delete(keys);
        },
      } as unknown as R2Bucket;
      return worker.fetch!(request, { ...env, STORE_BYTES: bucket }, ctx);
    },
  };
}
