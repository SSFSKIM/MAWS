// The question sheet's C6.3 (V17): `sheet-counted.json` in the endpoint's state directory: kept and read back whole; a
// file that is absent or does not hold its shape is nothing kept, and refuses nothing of the state. With
// `rl2.sheet-cards` withheld (V10) an endpoint handed the sheet seam builds no source, starts no watch and writes no
// such file: its notifier is master's.
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createEndpoint, type Endpoint, type SheetWaitingSource } from '../../src/endpoint';
import { EndpointState, FILES, type SheetCountedFile } from '../../src/endpoint/state/store';
import { fakeServices } from './fake-services';

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(join(tmpdir(), 'endpoint-sheet-counted-'));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const FILE: SheetCountedFile = {
  v: 1,
  sheets: { 'e0ad139c-18bc-45bd-9489-be8653145f80': { listing: 'e0ad139c-18bc-45bd-9489-be8653145f80', told: 2, sum: 3, ids: ['q1', 'q2'], stamp: '12:1|0:1' } },
  retry: { of: 'digest', at: 1_000, tries: 2 },
};

describe('sheet-counted.json', () => {
  it('is nothing kept when absent, and is read back whole once written', () => {
    const state = EndpointState.open(dir);
    expect(state.refusing).toBeNull();
    expect(state.sheetCounted).toBeNull();
    state.setSheetCounted(FILE);
    expect(EndpointState.open(dir).sheetCounted).toEqual(FILE);
    expect(fs.statSync(join(dir, FILES.sheetCounted)).mode & 0o777).toBe(0o600);
  });

  it('is nothing kept, and refuses nothing, when it does not hold its shape or is not JSON', () => {
    for (const text of ['{', JSON.stringify({ v: 2, sheets: {}, retry: null }), JSON.stringify({ ...FILE, extra: true })]) {
      fs.writeFileSync(join(dir, FILES.sheetCounted), text, { mode: 0o600 });
      const state = EndpointState.open(dir);
      expect(state.refusing, text).toBeNull();
      expect(state.sheetCounted, text).toBeNull();
    }
  });
});

describe('the count by what the endpoint offers (V10)', () => {
  /** An endpoint handed a sheet seam whose watch counts its starts, started over fake services, `rl2.sheet-cards` withheld or not. */
  async function started(withheld: boolean) {
    const services = fakeServices();
    let watches = 0;
    const sheets: SheetWaitingSource = { all: () => null, of: () => null, onInventory: () => () => {}, watch: () => ((watches += 1), () => {}), load: () => {} };
    const env = withheld ? { MAWS_E2E: '1', MAWS_E2E_ENDPOINT_WITHOUT: 'rl2.sheet-cards' } : {};
    const endpoint: Endpoint = createEndpoint({ build: 'c6-3-m3-offer', env, sheets });
    await endpoint.start(services);
    endpoint.notifier.sheetSet(new Set()); // a baseline taken over no sheet: the file is written where the count runs
    const written = fs.existsSync(join(services.machine.stateDir, FILES.sheetCounted));
    const source = endpoint.sheetCount;
    await endpoint.stop();
    services.cleanup();
    return { source, written, watches };
  }

  it('builds no source and writes no sheet-counted.json with `rl2.sheet-cards` withheld; builds one and writes it where offered', async () => {
    const withheld = await started(true);
    expect(withheld.source).toBeNull();
    expect(withheld.written).toBe(false);
    expect(withheld.watches).toBe(0);
    const offered = await started(false);
    expect(offered.source).not.toBeNull();
    expect(offered.written).toBe(true);
  });
});
