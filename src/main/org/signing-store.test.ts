// The signing store (P5 O8 M3, signing-store.ts): signing.json's one writer, over a commit queue. A file that would not
// read back is refused; a failed write is read back rather than trusted; and a slot's hash is computed from its state.
// The registration's flag, the first write and the damaged file are signer.test.ts's.
import { readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { generateSigningKey, keyId, signOrgState, stateHash, type OrgState, type SignedOrgState } from '../../../apps/org-protocol/src/index.ts';
import { orgFiles, SIGNING_FILE, type OrgFiles, type SigningFile } from './files';
import { createSigningStore, emptySigningFile } from './signing-store';

const profiles: string[] = [];
afterEach(async () => {
  await Promise.all(profiles.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function profile() {
  const dir = await mkdtemp(join(tmpdir(), 'maws-signing-'));
  profiles.push(dir);
  const files = orgFiles({ userData: dir, log: () => {} });
  await files.ensure();
  const order: string[] = [];
  const registration: { signing?: true } = {};
  let failWrites = false;
  const recorded: OrgFiles = {
    ...files,
    write: async (name, value) => {
      if (failWrites) throw new Error('disk full');
      order.push(name);
      return files.write(name, value);
    },
  };
  let commits: Promise<unknown> = Promise.resolve();
  const open = () =>
    createSigningStore({
      files: recorded,
      commit: <T>(body: () => Promise<T>) => {
        const turn = commits.then(body);
        commits = turn.catch(() => {});
        return turn;
      },
      registration: () => registration,
      markRegistration: async () => {
        await recorded.write('registration.json', { signing: true });
        registration.signing = true;
      },
    });
  const path = join(dir, 'org', SIGNING_FILE);
  return { dir, path, order, registration, open, failing: (on: boolean) => void (failWrites = on), disk: () => JSON.parse(readFileSync(path, 'utf8')) as SigningFile };
}

async function signed(version: number): Promise<SignedOrgState> {
  const key = await generateSigningKey();
  const recovery = await generateSigningKey();
  const state: OrgState = {
    org: 'org-exposure',
    version,
    prev: null,
    issued: '2026-10-28T12:00:00.000Z',
    root: { keys: [await keyId(key.pub)], recoveryPub: recovery.pub },
    members: [],
    machines: [],
    machineNames: [],
    retired: [],
    revoked: [],
    delegations: [],
    projects: [],
  };
  return signOrgState(state, [key]);
}

const asked = (at: string) => (file: SigningFile) => ((file.lastAsked = at), { next: file, value: undefined });

describe('the signing store', () => {
  it('refuses to write a file that would not read back, writing nothing', async () => {
    const p = await profile();
    const store = await p.open();
    await expect(store.update((file) => ({ next: { ...file, lastAsked: 7 } as unknown as SigningFile, value: undefined }))).rejects.toThrow(TypeError);
    expect(p.order).toEqual([]);
    expect(store.get()).toEqual(emptySigningFile());
  });

  it('after a failed write holds what reads back from disk, never what it meant to write', async () => {
    const p = await profile();
    const store = await p.open();
    await store.update(asked('2026-10-28T12:00:00.000Z'));
    p.failing(true);
    await expect(store.update(asked('2026-10-29T12:00:00.000Z'))).rejects.toThrow('disk full');
    expect(store.get()).toMatchObject({ lastAsked: '2026-10-28T12:00:00.000Z' });
  });
});

describe('the pending slot\'s hash', () => {
  it('is the package\'s stateHash of the slot\'s state: computed at load for a slot kept without one, and again over a stored one', async () => {
    const p = await profile();
    p.registration.signing = true;
    const kept = await signed(2);
    const hash = await stateHash(kept.state);
    // A slot written before the hash was kept.
    writeFileSync(p.path, JSON.stringify({ ...emptySigningFile(), pending: { signed: kept, parent: 'p', exposed: { hub: true, machines: [] } } }), { mode: 0o600 });
    let store = await p.open();
    expect(store.get()).not.toBe('damaged');
    expect((store.get() as SigningFile).pending).toEqual({ signed: kept, parent: 'p', hash, exposed: { hub: true, machines: [] }, unsent: null });
    // The next write keeps it.
    await store.update(asked('2026-10-28T12:00:00.000Z'));
    expect(p.disk().pending!.hash).toBe(hash);

    // A stored hash is never trusted over the state it names.
    writeFileSync(p.path, JSON.stringify({ ...p.disk(), pending: { ...p.disk().pending, hash: 'not-its-hash' } }));
    store = await p.open();
    expect((store.get() as SigningFile).pending!.hash).toBe(hash);
  });
});
