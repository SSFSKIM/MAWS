// The ledgers' names told as a channel is admitted, and what that asks of the machine: a channel by itself wakes no
// engine host that rests, once the machine has heard its ledger's name.
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RemoteChannel } from './channels';
import { LedgerNames } from './ledger-names';

const [FIRST, SECOND, MACHINE] = ['f'.repeat(22), 's'.repeat(22), 'm'.repeat(22)];
let dir: string;
beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), 'ledger-names-'))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** One start of mawsd over the same directory. `linked`: whether the engine host runs, which an ask of it brings about. */
function begin(engine: { name: string | null; linked: boolean }) {
  const asked: string[] = [];
  const ledgers: LedgerNames = new LedgerNames({
    dir: () => dir,
    engineLinked: () => engine.linked,
    log: () => {},
    dispatch: ((owner: string) => {
      asked.push(owner);
      const name = owner === 'machine' ? MACHINE : engine.name;
      const link = owner === 'engine-host' && !engine.linked;
      return Promise.resolve().then(() => {
        if (link) {
          engine.linked = true;
          ledgers.relinked();
        }
        return { t: 'res', id: 'x', ok: true, value: { state: 'not-received', ...(name === null ? {} : { ledgerName: name }) } };
      });
    }) as never,
  });
  const admit = () => {
    const told: Record<string, string | null> = {};
    ledgers.admit({ onClose: () => () => {}, send: (message: { names: object }) => void Object.assign(told, message.names) } as unknown as RemoteChannel);
    return told;
  };
  return { asked: () => asked.filter((owner) => owner === 'engine-host').length, admit, ledgers };
}
const settled = () => new Promise((resolve) => setTimeout(resolve, 5));

describe('the engine host’s ledger’s name', () => {
  it('is asked of a resting host once in the machine’s life, and told from what was kept after that', async () => {
    const engine = { name: FIRST, linked: false };
    const first = begin(engine);
    const told = first.admit();
    await settled();
    expect(told['engine-host']).toBe(FIRST);
    expect(first.asked()).toBeGreaterThan(0);

    engine.linked = false; // mawsd begun again, its engine host resting
    const again = begin(engine);
    expect(again.admit()['engine-host']).toBe(FIRST);
    await settled();
    expect(again.asked()).toBe(0);
  });

  it('is asked again as the host comes up, and another ledger’s told to who was told the kept one', async () => {
    const engine = { name: FIRST, linked: false };
    begin(engine).admit();
    await settled();
    Object.assign(engine, { linked: false, name: SECOND }); // its file was lost while nothing ran
    const again = begin(engine);
    const told = again.admit();
    expect(told['engine-host']).toBe(FIRST);
    engine.linked = true;
    again.ledgers.relinked();
    await settled();
    expect(told['engine-host']).toBe(SECOND);
  });

  it('is asked of a host that runs, whatever was kept', async () => {
    const engine = { name: FIRST, linked: false };
    begin(engine).admit();
    await settled();
    engine.name = SECOND;
    const told = begin({ name: SECOND, linked: true }).admit();
    await settled();
    expect(told['engine-host']).toBe(SECOND);
  });

  it('is kept for this user alone, and asked anew where the file can’t be read or the ledger names none', async () => {
    const engine = { name: FIRST as string | null, linked: false };
    begin(engine).admit();
    await settled();
    const file = join(dir, 'ledger-names.json');
    expect(statSync(file).mode & 0o777).toBe(0o600);
    writeFileSync(file, '{"engine-host":', { mode: 0o600 });
    engine.linked = false;
    const torn = begin(engine);
    torn.admit();
    await settled();
    expect(torn.asked()).toBeGreaterThan(0);

    torn.ledgers.heard('engine-host', null);
    engine.linked = false;
    const none = begin(engine);
    none.admit();
    await settled();
    expect(none.asked()).toBeGreaterThan(0);
  });
});
