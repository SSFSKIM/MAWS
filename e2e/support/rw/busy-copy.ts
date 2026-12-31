// One real multi-part files.upload, not a loop restarting a failed copy.
// remote.upload reports parts acknowledged by B; watch the actual socket
// bytes between those events to cut *inside* the next part.
import { dirname, join } from 'node:path';
import { expect } from '@playwright/test';
import type { AppSessionId } from '../../../src/shared/graph/ids';
import type { NativeRoute } from '../../../test/support/rw/route';
import { q, type Ground } from '../remote-folder';
import type { TwoMachines, Session } from './two-machines';

export async function moving(stage: TwoMachines, ground: Ground, destination: Session) {
  const { page, b } = stage;
  const parts = 16;
  const sample = await page.evaluateHandle(async ({ machine, session, parts }) => {
    const data = new Uint8Array(parts * 2 ** 21);
    for (let i = 0; i < data.length; i += 65536) crypto.getRandomValues(data.subarray(i, i + 65536));
    const digest = await crypto.subtle.digest('SHA-256', data);
    const hash = Array.from(new Uint8Array(digest), (c) => c.toString(16).padStart(2, '0')).join('');
    const chunks: string[] = [];
    for (let i = 0; i < data.length; i += 12288) chunks.push(btoa(String.fromCharCode(...data.subarray(i, i + 12288))));
    const ack: number[] = [];
    const file = 'quarterly.bin';
    const off = window.maws.on('remote.upload', (e, ref) => {
      if (ref === machine && e.appSessionId === session && e.name === file && e.parts === parts) ack.push(e.sent);
    });
    const start = performance.now();
    const status = { error: '' };
    const result = window.maws.invoke('files.upload', { appSessionId: session, files: [{ name: file, bytes: chunks.join('') }] }, machine)
      .then(r => {
        if (!r.ok) return { error: r.error.message };
        if (r.value.status !== 'ok') return { error: r.value.status };
        return { paths: r.value.paths, ms: Math.ceil(performance.now() - start) };
      }).catch((error: Error) => ({ error: error.message })).then(reply => {
        if ('error' in reply) status.error = reply.error ?? 'refused';
        return reply;
      });
    return { result, ack, hash, status, off };
  }, { machine: b.ref, session: destination.id as AppSessionId, parts });
  const progress = () => sample.evaluate(s => {
    if (s.status.error) throw new Error('upload after ' + s.ack.at(-1) + ' parts: ' + s.status.error);
    return s.ack.at(-1) ?? -1;
  });
  const advanced = async (after: number) => {
    await expect.poll(progress, { intervals: [20, 40], timeout: 40_000, message: 'B acknowledged another upload part' }).toBeGreaterThan(after);
    const now = await progress();
    expect(now, 'the original transfer is still active').toBeLessThan(parts);
    return now;
  };
  const busy = async (route: NativeRoute) => {
    // On the pool reproduce a part already older than the reconnect grace
    // when cut. The hosted Mac already has a second, real network hop.
    const slow = !stage.setting.busy!.far;
    if (slow) route.limitUpload(240);
    try {
      const part = await advanced(await progress());
      const start = performance.now();
      const before = route.traffic.up;
      await expect.poll(() => performance.now() - start >= (slow ? 5500 : 0) && route.traffic.up - before > 384 * 1024,
        { intervals: [10, 25], timeout: 10_000 }).toBe(true);
      expect(await progress()).toBe(part);
      console.log('RW_BUSY cut during part', part + 1, 'of', parts, Math.floor(performance.now() - start), 'ms in', route.traffic);
      return part;
    } finally {
      route.limitUpload();
    }
  };
  const complete = async () => {
    const { result, hash } = await sample.evaluate(async s => ({ result: await s.result, hash: s.hash }));
    if ('error' in result) throw new Error('upload: ' + result.error);
    // The final notification and the invoke response cross separate IPC
    // paths. Keep the progress observer through both, in either order.
    await expect.poll(progress, { timeout: 5000 }).toBe(parts);
    const ack = await sample.evaluate(s => { s.off(); return s.ack; });
    expect(ack).toEqual(Array.from({ length: parts + 1 }, (_, i) => i));
    expect(result.paths).toHaveLength(1);
    const path = result.paths[0]!;
    const directory = join(stage.producer.cwd, '.claude/desk-uploads', destination.id);
    expect(dirname(path)).toBe(directory);
    expect(ground.sh(`find ${q(directory)} -type f`)).toBe(path);
    expect(ground.sh(`sha256sum < ${q(path)}`).split(' ')[0]).toBe(hash);
    console.log('RW_BUSY 32 MiB → verified one file', result.ms, 'ms');
    await sample.dispose();
  };
  return { progress, advanced, busy, complete };
}
