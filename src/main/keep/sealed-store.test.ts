import { createHash } from 'node:crypto';
import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ConnectorOAuthSealer } from '@shared/connectors/sealer';
import type { MachineRef } from '@shared/machine/ref';
import { keychainOver } from './keychain';
import { createKeptStore, type KeptAddress, type KeptHeader, type KeptStoreDeps, type Stands } from './sealed-store';

const X = 'MachineRef0000000001' as MachineRef;
const Y = 'MachineRef0000000002' as MachineRef;
const WORDS = 'the words nobody else may read';
const under = { mark: 'm1', binding: 'b1' };
const of = (session = 's1', id = 'i1', machine = X): KeptAddress => ({ kind: 'message', machine, session, lane: 'B', id });

/** A Keychain of this file's: its key can be replaced, denied, or left out (`clear`: what safeStorage calls basic text). */
class FakeKeychain implements ConnectorOAuthSealer {
  readonly format = 'fake/1';
  key = 7;
  denied = false;
  clear = false;
  asked = 0;
  gate: Promise<void> | null = null;
  available = async () => (this.asked++, !this.denied);
  seal = async (text: string) => {
    await this.gate;
    return this.clear ? Buffer.from(text) : Buffer.concat([Buffer.from([this.key]), Buffer.from(text).map((byte) => byte ^ this.key)]);
  };
  open = async (sealed: Buffer) => {
    if (this.denied) throw new Error('denied');
    if (!this.clear && sealed[0] !== this.key) throw new Error('another key');
    return { text: Buffer.from(this.clear ? sealed : sealed.subarray(1).map((byte) => byte ^ this.key)).toString(), reseal: false };
  };
}

let dir: string;
let says: (header: Pick<KeptHeader, 'machine' | 'session' | 'mark' | 'binding'>) => Stands;
let lost: string[];
let keychain: FakeKeychain;
beforeEach(() => {
  dir = join(mkdtempSync(join(tmpdir(), 'maws-kept-')), 'kept');
  says = () => 'yes';
  lost = [];
  keychain = new FakeKeychain();
});
afterEach(() => rmSync(join(dir, '..'), { recursive: true, force: true }));
const store = (over: Partial<KeptStoreDeps> = {}) =>
  createKeptStore({ dir, ensure: async () => (await mkdir(dir, { recursive: true, mode: 0o700 }), true), keychain: keychainOver(keychain, () => {}), stands: (header) => says(header), lost: (header) => void lost.push(header.id), now: () => 1, log: () => {}, ...over });
const files = () => readdirSync(dir).filter((name) => name !== 'key');
const text = async (kept: ReturnType<typeof store>, address = of()) => {
  const read = await kept.read(address);
  return read.is === 'held' ? read.value.toString() : read.is;
};

it('gives the words to the next run of the app, and has them nowhere on the disk', async () => {
  expect(await store().put(of(), under, Buffer.from(WORDS))).toBe(true);
  for (const name of readdirSync(dir)) expect(readFileSync(join(dir, name)).includes(WORDS)).toBe(false);
  expect(await text(store())).toBe(WORDS);
});

it('keeps nothing, and leaves nothing, without a Keychain that seals', async () => {
  keychain.denied = true;
  expect(await store().put(of(), under, Buffer.from(WORDS))).toBe(false);
  keychain.denied = false;
  keychain.clear = true;
  const kept = store();
  expect(await kept.usable()).toBe(false);
  expect(await kept.put(of(), under, Buffer.from(WORDS))).toBe(false);
  expect(readdirSync(dir)).toEqual([]);
});

it('keeps what it can’t open while the Keychain is denied, and lets go what a replaced key left behind', async () => {
  await store().put(of(), under, Buffer.from(WORDS));
  keychain.denied = true;
  expect(await text(store())).toBe('locked');
  expect(files()).toHaveLength(1);
  keychain.denied = false;
  keychain.key = 8;
  expect(await text(store())).toBe('gone');
  expect(readdirSync(dir)).toEqual([]);
  expect(lost).toEqual(['i1']);
});

it('writes nothing while it can’t be told whether it may, and deletes nothing', async () => {
  const kept = store();
  await kept.put(of(), under, Buffer.from(WORDS));
  says = () => 'unknown';
  kept.look();
  expect(await kept.put(of('s1', 'i2'), under, Buffer.from(WORDS))).toBe(false);
  expect(await text(kept)).toBe(WORDS);
});

it('deletes what stands no more in the step it is told, and only that', async () => {
  const kept = store();
  await kept.put(of('s1'), under, Buffer.from('a'));
  await kept.put(of('s2'), under, Buffer.from('b'));
  says = ({ session }) => (session === 's1' ? 'no' : 'yes');
  kept.look();
  expect(files()).toHaveLength(1);
  expect(lost).toEqual(['i1']);
  expect(await text(kept, of('s2'))).toBe('b');
});

it('puts nothing back from a write that was under way when the answer became no', async () => {
  const kept = store();
  await kept.put(of('s2'), under, Buffer.from('b')); // the key is there
  let asked = 0;
  // yes as the write begins, no by the time its file would take its place
  says = ({ session }) => (session === 's1' && ++asked > 1 ? 'no' : 'yes');
  expect(await kept.put(of('s1'), under, Buffer.from(WORDS))).toBe(false);
  expect(files()).toHaveLength(1);
});

it('puts nothing back from a write that a clearing overtook, its key included', async () => {
  let open!: () => void;
  keychain.gate = new Promise((resolve) => (open = resolve));
  const kept = store();
  const put = kept.put(of(), under, Buffer.from(WORDS));
  await vi.waitFor(() => expect(keychain.asked).toBe(1)); // it waits for the Keychain
  const cleared = kept.clear();
  open();
  expect(await put).toBe(false);
  await cleared;
  expect(readdirSync(dir)).toEqual([]);
});

it('begins anew after a clearing that overtook a write: what is put next opens in the next run', async () => {
  let open!: () => void;
  keychain.gate = new Promise((resolve) => (open = resolve));
  const kept = store();
  const put = kept.put(of('s1'), under, Buffer.from('a'));
  await vi.waitFor(() => expect(keychain.asked).toBe(1));
  const cleared = kept.clear();
  const next = kept.put(of('s2'), under, Buffer.from(WORDS)); // asked for after the clearing
  open();
  expect([await put, await next]).toEqual([false, true]);
  await cleared;
  expect(await text(store(), of('s2'))).toBe(WORDS);
});

it('leaves what was kept as it was when it can’t be replaced', async () => {
  const kept = store();
  await kept.put(of(), under, Buffer.from('the first words'));
  chmodSync(dir, 0o500); // nothing new can be written into it
  try {
    expect(await kept.put(of(), { mark: 'm2', binding: 'b1' }, Buffer.from('others'))).toBe(false);
  } finally {
    chmodSync(dir, 0o700);
  }
  expect((await kept.headers()).map(({ mark }) => mark)).toEqual(['m1']);
  expect(await text(kept)).toBe('the first words');
  expect(await text(store())).toBe('the first words');
});

it('deletes at the start what stands no more, and what a kill cut short', async () => {
  await store().put(of('s1', 'i1', X), under, Buffer.from('a'));
  await store().put(of('s1', 'i2', Y), under, Buffer.from('b'));
  writeFileSync(join(dir, '.half.tmp'), 'x');
  writeFileSync(join(dir, `${createHash('sha256').update('?').digest('base64url')}.kept`), 'not one of ours');
  says = ({ machine }) => (machine === X ? 'no' : 'yes');
  const next = store();
  expect((await next.headers()).map((header) => header.id)).toEqual(['i2']);
  expect(files()).toHaveLength(1);
});

it('opens nothing whose header was changed to stand under something else', async () => {
  await store().put(of(), under, Buffer.from(WORDS));
  const [name] = files();
  const bytes = readFileSync(join(dir, name!));
  writeFileSync(join(dir, name!), Buffer.from(bytes.toString('latin1').replace('"mark":"m1"', '"mark":"m2"'), 'latin1'));
  expect(await text(store())).toBe('gone');
});

it('asks the Keychain for nothing until something is to be kept or read', async () => {
  const kept = store();
  await kept.headers();
  kept.look();
  expect(keychain.asked).toBe(0);
});
