// The hosted store's proofs in workerd, the runtime the hub's Worker and its local runner use (acceptance 4 and 9 of
// docs/doperpowers/plans/2026-12-03-hosted-store-h0-contracts.md): the presses real browsers signed verify there, the
// largest list a machine may send is taken there, and a SQLite row holds what the store's bounds assume. The sizes and
// times it prints are the measurement the bounds were stated from; it asserts capacity alone, since a time bound
// outside a measured job is not this gate's to hold.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { STORE_CALL_MAX_BYTES, STORE_LIST_MAX_ENTRIES, STORE_OWNERS_MAX, STORE_PRIVATE_MAX, STORE_PRIVATE_NOTICES_MAX, STORE_RECORD_MAX_BYTES } from '../src/store.ts';
import { replayBrowserPresses, STORE_BROWSER, STORE_FIXTURES } from '../vectors/index.ts';

let dir: string;
let mf: Miniflare;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'org-protocol-store-'));
  const outfile = join(dir, 'worker.js');
  await build({
    entryPoints: [resolve(import.meta.dirname, 'support/store-workerd-entry.ts')],
    outfile,
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    target: 'es2024',
    conditions: ['workerd', 'worker', 'browser'],
    logLevel: 'error',
  });
  mf = new Miniflare(
    convertV4MiniflareOptions({
      workers: [{ name: 'org-protocol-store', modules: true, scriptPath: outfile, modulesRoot: dir, compatibilityDate: '2026-10-01', durableObjects: { PROBE: { className: 'Probe', useSQLite: true } } }],
    }),
  );
  await mf.ready;
});

afterAll(async () => {
  await mf?.dispose();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

const MIB = 1024 * 1024;
const stores = async (bytes: number) => ((await (await mf.dispatchFetch(`https://store.test/row?bytes=${bytes}`)).json()) as { stored: boolean }).stored;

describe('the hosted store in workerd', () => {
  it('verifies the presses real browsers signed, as Node does', async () => {
    const answer = (await (await mf.dispatchFetch('https://store.test/browser')).json()) as { presses: number; failures: string[] };
    expect(answer).toEqual({ presses: STORE_BROWSER.presses.length, failures: await replayBrowserPresses(STORE_BROWSER.presses) });
    expect(answer.failures).toEqual([]);
  });

  it('holds a call’s worth of text in one SQLite row, and says how much more a row takes', async () => {
    expect(await stores(STORE_RECORD_MAX_BYTES)).toBe(true);
    expect(await stores(STORE_CALL_MAX_BYTES)).toBe(true);
    // The largest text a row takes, sought by doubling to 32 MiB and then by halves to 64 KiB.
    let taken = STORE_CALL_MAX_BYTES;
    let refused = 0;
    for (let size = 2 * MIB; size <= 32 * MIB && refused === 0; size *= 2) {
      if (await stores(size)) taken = size;
      else refused = size;
    }
    while (refused !== 0 && refused - taken > 64 * 1024) {
      const middle = Math.floor((taken + refused) / 2);
      if (await stores(middle)) taken = middle;
      else refused = middle;
    }
    console.log(`store-bounds: the largest row text the runner took is ${taken} bytes${refused === 0 ? ' (the search stopped there: none was refused)' : `; ${refused} was refused`}`);
    expect(taken).toBeGreaterThanOrEqual(2 * STORE_RECORD_MAX_BYTES);
  });

  it('takes the largest list a machine may send, within a call', async () => {
    const member = (n: number) => n.toString(16).padStart(32, '0');
    const status = {
      on: true,
      readOnly: false,
      set: Number.MAX_SAFE_INTEGER,
      private: Array.from({ length: STORE_PRIVATE_MAX }, (_, g) => ({
        owners: Array.from({ length: STORE_OWNERS_MAX }, (_, i) => member(g * STORE_OWNERS_MAX + i)),
        count: Number.MAX_SAFE_INTEGER,
        notices: Array.from({ length: STORE_PRIVATE_NOTICES_MAX }, (_, i) => `${'n'.repeat(120)}-${String(g).padStart(2, '0')}-${String(i).padStart(4, '0')}`),
      })),
    };
    const entries = Array.from({ length: STORE_LIST_MAX_ENTRIES }, (_, i) => ({ id: `${'x'.repeat(200 - String(i).length)}${i}`, digest: 'a'.repeat(64), whose: 'b'.repeat(64) }));
    const body = JSON.stringify({ ...STORE_FIXTURES.wholeList, status, entries });
    const times: number[] = [];
    let answer = { bytes: 0, taken: false };
    for (let run = 0; run < 3; run++) {
      const start = performance.now();
      answer = (await (await mf.dispatchFetch('https://store.test/list', { method: 'POST', body })).json()) as { bytes: number; taken: boolean };
      times.push(Math.round(performance.now() - start));
    }
    console.log(`store-bounds: the largest whole list is ${answer.bytes} bytes; workerd read and checked it in ${times.join(', ')} ms (three runs, the request included)`);
    expect(answer.taken).toBe(true);
    expect(answer.bytes).toBeLessThan(STORE_CALL_MAX_BYTES);
  });
});
