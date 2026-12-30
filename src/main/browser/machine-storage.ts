// Where the in-app browser keeps what pages of another machine store (RW9 F5, docs/protocol/folder-binding.md, "Pages").
// `http://localhost:5173` is one origin whoever's machine it is on, so each machine's pages live in a Chromium partition
// of their own, `persist:maws-machine-<key>`: a cookie, a sign-in or a service worker of one machine's `localhost` is
// never another's, nor this Mac's, whose `localhost` stays in the person's profile. The partition's session reaches
// loopback hosts through that machine's proxy (machine-proxy.ts) and everything else directly.
//
// `<userData>/browser/machines.json` names each storage by a random key, with the machine and `whose` it is: this Mac's
// member, the machine's owners and its key in the org's state when it was made. A machine that has left the org, was
// enrolled anew or for others, or is seen by another member here gets a new key, and the old one's data is deleted (`settle`): what is loaded at
// once, the directory at the next start (`sweep`), since Electron can't delete a live session's. Nothing is settled while
// nobody is signed in: the org's state then says nothing of its machines.
import { randomBytes } from 'node:crypto';
import { readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { AuthInfo, Session } from 'electron';
import * as z from 'zod';
import { atomicWriteFileSync } from '@shared/fs/atomic-write';
import { MachineRefSchema, type MachineRef } from '@shared/machine/ref';
import type { NearEnd } from '../lane-b/remote-forward';
import type { Enrolled } from '../machines/remote/source';
import { startMachineProxy, type Credentials, type MachineProxy } from './machine-proxy';

const DIR_PREFIX = 'maws-machine-';
export const PARTITION_PREFIX = `persist:${DIR_PREFIX}`;
const KEY = /^[0-9a-f]{16}$/;

const FileSchema = z.object({ version: z.literal(1), storages: z.array(z.object({ key: z.string().regex(KEY), machine: MachineRefSchema, whose: z.string().nullable() })) });
type Storage = z.infer<typeof FileSchema>['storages'][number];

export interface MachineStorageDeps {
  userData: string;
  allowed(machine: MachineRef, port: number): boolean;
  connect(machine: MachineRef, port: number, near: NearEnd, opened?: () => void): void;
  log(line: string): void;
  startProxy?: typeof startMachineProxy; // tests
}

type Live = { session: Session; ready: Promise<boolean>; proxy: MachineProxy | null };

export class MachineStorage {
  readonly #file: string;
  readonly #live = new Map<string, Live>(); // by partition
  #storages: Storage[];
  #enrolled: Enrolled | null = null;
  #retired: (partition: string, machine: MachineRef) => void = () => {};

  constructor(private readonly deps: MachineStorageDeps) {
    this.#file = join(deps.userData, 'browser', 'machines.json');
    this.#storages = this.#read();
    this.#sweep();
  }

  /** The partition of the machine's pages, made when it has none. */
  partitionOf(machine: MachineRef): string {
    let storage = this.#storages.find((held) => held.machine === machine);
    if (storage === undefined) {
      storage = { key: randomBytes(8).toString('hex'), machine, whose: this.#enrolled?.get(machine) ?? null };
      this.#storages.push(storage);
      this.#write();
    }
    return `${PARTITION_PREFIX}${storage.key}`;
  }

  /** The partition of the machine's pages, when it has one. */
  existing(machine: MachineRef): string | null {
    const storage = this.#storages.find((held) => held.machine === machine);
    return storage === undefined ? null : `${PARTITION_PREFIX}${storage.key}`;
  }

  /** Every machine's partition. */
  partitions(): string[] {
    return this.#storages.map(({ key }) => `${PARTITION_PREFIX}${key}`);
  }

  /** The machine whose pages the partition holds; null for any other partition. */
  machineOf(partition: string): MachineRef | null {
    if (!partition.startsWith(PARTITION_PREFIX)) return null;
    return this.#storages.find((held) => `${PARTITION_PREFIX}${held.key}` === partition)?.machine ?? null;
  }

  /** Whether the partition is a machine's, one that is no more included. */
  isMachines(partition: string): boolean {
    return partition.startsWith(PARTITION_PREFIX);
  }

  /** A `Partitions` preparer: a machine's session is given its proxy. */
  prepare(ses: Session, partition: string): void {
    const machine = this.machineOf(partition);
    if (machine === null) return;
    const live: Live = { session: ses, proxy: null, ready: Promise.resolve(false) };
    live.ready = (async () => {
      try {
        const proxy = await (this.deps.startProxy ?? startMachineProxy)({
          allowed: (port) => this.machineOf(partition) === machine && this.deps.allowed(machine, port),
          connect: (port, near, opened) => this.deps.connect(machine, port, near, opened),
        });
        live.proxy = proxy;
        // Chromium goes to loopback hosts directly unless the rules take that back (`<-loopback>`); every other host does
        await ses.setProxy({ proxyRules: `http://127.0.0.1:${proxy.port}`, proxyBypassRules: '*;<-loopback>' });
        return true;
      } catch (error) {
        this.deps.log(`[browser] no way to the pages of ${machine}: ${error instanceof Error ? error.message : String(error)}`);
        return false;
      }
    })();
    this.#live.set(partition, live);
  }

  /** Once the partition's session goes by its proxy; false when it can't, and then nothing of it may be asked. */
  ready(partition: string): Promise<boolean> {
    return this.#live.get(partition)?.ready ?? Promise.resolve(false);
  }

  /** What Chromium answers one of these proxies; null for any other server that asks. */
  credentials(asked: Pick<AuthInfo, 'isProxy' | 'host' | 'port'>): Credentials | null {
    if (!asked.isProxy || asked.host !== '127.0.0.1') return null;
    for (const { proxy } of this.#live.values()) if (proxy?.port === asked.port) return proxy.credentials;
    return null;
  }

  /** Told of a storage that is no more, before its data goes: its pages close. */
  onRetired(listener: (partition: string, machine: MachineRef) => void): void {
    this.#retired = listener;
  }

  /** The org's state as it is now: a storage of a machine that isn't whose it was is deleted. */
  settle(enrolled: Enrolled | null): void {
    this.#enrolled = enrolled;
    if (enrolled === null) return;
    const gone: Storage[] = [];
    let changed = false;
    for (const storage of this.#storages) {
      const whose = enrolled.get(storage.machine);
      if (whose === undefined || (storage.whose !== null && storage.whose !== whose)) gone.push(storage);
      else if (storage.whose === null) {
        storage.whose = whose;
        changed = true;
      }
    }
    if (gone.length > 0) this.#storages = this.#storages.filter((storage) => !gone.includes(storage));
    if (gone.length > 0 || changed) this.#write();
    for (const { key, machine } of gone) {
      const partition = `${PARTITION_PREFIX}${key}`;
      this.deps.log(`[browser] ${machine} is no longer the machine its pages were stored for: what they stored is deleted`);
      this.#retired(partition, machine);
      const live = this.#live.get(partition);
      this.#live.delete(partition);
      if (live !== undefined) void this.#clear(live);
    }
  }

  stop(): void {
    for (const { proxy } of this.#live.values()) proxy?.close();
  }

  async #clear({ session, proxy }: Live): Promise<void> {
    proxy?.close();
    await Promise.allSettled([session.clearStorageData(), session.clearCache(), session.clearAuthCache(), session.closeAllConnections()]);
  }

  #read(): Storage[] {
    let text: string;
    try {
      text = readFileSync(this.#file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') this.deps.log(`[browser] ${this.#file} could not be read: ${(error as Error).message}`);
      return [];
    }
    try {
      return FileSchema.parse(JSON.parse(text)).storages;
    } catch {
      this.deps.log(`[browser] ${this.#file} does not read: pages of other machines start with nothing stored`);
      return [];
    }
  }

  #write(): void {
    try {
      atomicWriteFileSync(this.#file, `${JSON.stringify({ version: 1, storages: this.#storages }, null, 2)}\n`);
    } catch (error) {
      this.deps.log(`[browser] could not write ${this.#file}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** The directories of storages the file doesn't name; before any session of theirs exists. */
  #sweep(): void {
    const dir = join(this.deps.userData, 'Partitions');
    const kept = new Set(this.#storages.map(({ key }) => `${DIR_PREFIX}${key}`));
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      return; // nothing there yet
    }
    for (const name of names) {
      if (!name.startsWith(DIR_PREFIX) || kept.has(name)) continue;
      try {
        rmSync(join(dir, name), { recursive: true, force: true });
      } catch (error) {
        this.deps.log(`[browser] could not delete ${name}: ${(error as Error).message}`);
      }
    }
  }
}
