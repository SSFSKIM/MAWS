// The encrypted store of what a Mac keeps of other machines' sessions (src/main/keep/sealed-store.ts), in memory and with
// no Keychain: its rules of who may have something kept, for suites that run on a fake clock. `disk` outlives a run.
import type { KeptHeader, KeptStore, KeptStoreDeps } from '../../src/main/keep/sealed-store';

export type KeptDisk = { files: Map<string, { header: KeptHeader; value: Buffer }>; keychain: 'open' | 'locked'; refuses: boolean; /** Nothing can be deleted. */ stuck: boolean; /** The first inventory is still being read. */ inventory?: Promise<void>; /** What a read and a deletion wait for: the Keychain asks. */ gate: Promise<void> | null; /** What each write waits for. */ writes: Promise<void> | null };
export const keptDisk = (): KeptDisk => ({ files: new Map(), keychain: 'open', refuses: false, stuck: false, gate: null, writes: null });

export const memoryStore =
  (disk: KeptDisk) =>
  (deps: KeptStoreDeps): KeptStore => {
    let reading = disk.inventory;
    const remove = (which: (header: KeptHeader) => boolean, told: boolean) => {
      if (disk.stuck) return false;
      for (const [name, { header }] of [...disk.files]) {
        if (!which(header)) continue;
        disk.files.delete(name);
        if (told) deps.lost?.(header);
      }
      return true;
    };
    const nameOf = (at: { kind: string; machine: string; session: string; id: string }) => JSON.stringify([at.kind, at.machine, at.session, at.id]);
    const look = () => void remove((header) => deps.stands(header) === 'no', true);
    return {
      usable: async () => disk.keychain === 'open',
      async put(address, under, value, still = () => true) {
        await disk.writes;
        if (disk.keychain !== 'open' || disk.refuses || !still() || !(deps.may?.({ ...address, ...under }) ?? deps.stands({ ...address, ...under }) === 'yes')) return false;
        disk.files.set(nameOf(address), { header: { v: 1, ...address, ...under, at: deps.now(), bytes: value.byteLength }, value: Buffer.from(value) });
        return true;
      },
      async read(address) {
        if (disk.keychain === 'open') await disk.gate;
        look();
        const file = disk.files.get(nameOf(address));
        return file === undefined ? { is: 'gone' } : disk.keychain !== 'open' ? { is: 'locked' } : { is: 'held', ...file };
      },
      async headers() {
        if (reading !== undefined) {
          await reading;
          reading = undefined;
        }
        look();
        return [...disk.files.values()].map(({ header }) => header);
      },
      there: () => reading === undefined ? [...disk.files.values()].map(({ header }) => header) : [],
      drop: async (which) => (await disk.gate, remove(which, false)),
      look,
      clear: async () => void remove(() => true, true),
    };
  };
