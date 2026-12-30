// What pages of another machine store (machine-storage.ts): whose it is, across a restart, and when it is deleted.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Session } from 'electron';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MachineRef } from '@shared/machine/ref';
import { MachineStorage } from './machine-storage';

const B = 'OtherMachineRef0000' as MachineRef;
const C = 'ThirdMachineRef0000' as MachineRef;
const ME = '["org","me",["me"]]';

let userData: string;
beforeEach(() => {
  userData = mkdtempSync(join(tmpdir(), 'maws-machine-storage-'));
  mkdirSync(join(userData, 'browser'));
});
afterEach(() => rmSync(userData, { recursive: true, force: true }));

let proxies = 0;
const start = () =>
  new MachineStorage({ userData, allowed: () => true, connect: () => {}, log: () => {}, startProxy: async () => ({ port: 40000 + ++proxies, credentials: { username: 'maws', password: `secret-${proxies}` }, close: vi.fn() }) });
const session = () => ({ setProxy: vi.fn(async () => {}), clearStorageData: vi.fn(async () => {}), clearCache: vi.fn(async () => {}), clearAuthCache: vi.fn(async () => {}), closeAllConnections: vi.fn(async () => {}) });
const enrolled = (...of: [MachineRef, string][]) => new Map(of);
const dirOf = (partition: string) => join(userData, 'Partitions', partition.slice('persist:'.length));

describe('the storage of another machine’s pages', () => {
  it('is that machine’s alone, and the same after a restart', () => {
    const first = start();
    const [b, c] = [first.partitionOf(B), first.partitionOf(C)];
    expect(b).toMatch(/^persist:maws-machine-[0-9a-f]{16}$/);
    expect(b).not.toBe(c);
    expect([first.machineOf(b), first.machineOf(c), first.machineOf('persist:maws-browser')]).toEqual([B, C, null]);
    for (const partition of [b, c]) mkdirSync(dirOf(partition), { recursive: true });
    const again = start();
    expect([again.partitionOf(B), again.partitionOf(C)]).toEqual([b, c]);
    expect(existsSync(dirOf(b))).toBe(true);
  });

  it.each([
    ['left the org', enrolled([C, ME])],
    ['was enrolled for others', enrolled([B, '["org","me",["you"]]'], [C, ME])],
    ['was enrolled anew, with another key', enrolled([B, '["org","me",["me"],["new"]]'], [C, ME])],
    ['is seen by another member', enrolled([B, '["org","you",["me"]]'], [C, ME])],
  ])('is deleted when the machine %s: its pages close, what is loaded is cleared, and its directory goes at the next start', async (_what, now) => {
    const first = start();
    first.settle(enrolled([B, ME], [C, ME]));
    const old = first.partitionOf(B);
    const other = first.partitionOf(C);
    for (const partition of [old, other]) mkdirSync(dirOf(partition), { recursive: true });
    mkdirSync(join(userData, 'Partitions', 'maws-browser'));
    const ses = session();
    first.prepare(ses as unknown as Session, old);
    await first.ready(old);
    const retired: string[] = [];
    first.onRetired((partition) => void retired.push(partition));
    first.settle(null); // nobody signed in: nothing is known
    expect(retired).toEqual([]);
    first.settle(now);
    expect(retired).toEqual([old]);
    expect([ses.clearStorageData, ses.clearCache, ses.clearAuthCache].map((clear) => clear.mock.calls.length)).toEqual([1, 1, 1]);
    expect(first.machineOf(old)).toBeNull();
    expect(await first.ready(old)).toBe(false);
    expect(first.partitionOf(B)).not.toBe(old);
    start();
    expect(readdirSync(join(userData, 'Partitions')).sort()).toEqual(['maws-browser', other.slice('persist:'.length)].sort());
  });

  it('takes whose it is from the org once that is known, for one made before', () => {
    const first = start();
    const made = first.partitionOf(B);
    first.settle(enrolled([B, ME]));
    expect(first.partitionOf(B)).toBe(made);
    const again = start();
    expect([again.existing(B), again.existing(C), again.partitions()]).toEqual([made, null, [made]]);
    again.settle(enrolled([B, '["org","you",["me"]]']));
    expect(again.partitionOf(B)).not.toBe(made);
  });

  it('starts with nothing stored when its file does not read', () => {
    const old = start().partitionOf(B);
    mkdirSync(dirOf(old), { recursive: true });
    writeFileSync(join(userData, 'browser', 'machines.json'), '{');
    expect(start().partitionOf(B)).not.toBe(old);
    expect(existsSync(dirOf(old))).toBe(false);
  });

  it('sends its loopback hosts to its own proxy and everything else directly, and answers that proxy alone', async () => {
    const storages = start();
    const [b, c] = [storages.partitionOf(B), storages.partitionOf(C)];
    const [forB, forC, plain] = [session(), session(), session()];
    storages.prepare(forB as unknown as Session, b);
    storages.prepare(forC as unknown as Session, c);
    storages.prepare(plain as unknown as Session, 'persist:maws-browser');
    expect([await storages.ready(b), await storages.ready(c), await storages.ready('persist:maws-browser')]).toEqual([true, true, false]);
    expect(plain.setProxy).not.toHaveBeenCalled();
    const [rules] = forB.setProxy.mock.calls[0] as unknown as [{ proxyRules: string; proxyBypassRules: string }];
    expect(rules.proxyBypassRules).toBe('*;<-loopback>');
    const port = Number(rules.proxyRules.split(':').at(-1));
    const asked = { isProxy: true, host: '127.0.0.1', port, scheme: 'basic', realm: 'maws' };
    expect(storages.credentials(asked)?.password).toMatch(/^secret-/);
    expect(storages.credentials(asked)).not.toEqual(storages.credentials({ ...asked, port: port + 1 }));
    expect([storages.credentials({ ...asked, isProxy: false }), storages.credentials({ ...asked, port: 1 }), storages.credentials({ ...asked, host: 'proxy.example' })]).toEqual([null, null, null]);
  });
});
