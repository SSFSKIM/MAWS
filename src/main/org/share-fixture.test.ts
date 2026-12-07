import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { MachineState } from '@shared/ipc/schema/machines';
import type { OrgPolicy, OrgPolicySetResult, OrgRows, OrgStatus, OrgView } from '@shared/ipc/schema/org';
import type { MachineRef } from '@shared/machine/ref';
import { installShareFixture, SHARE_FIXTURE_ENV, type ShareFixtureInstall } from './share-fixture';

const LOCAL = 'LocalMacRef00000000000' as MachineRef;
const STUDIO = 'StudioMiniRef000000000' as MachineRef;
const FARM = 'RenderFarmRef000000000' as MachineRef;
const STATUS: OrgStatus = {
  state: 'registered',
  org: 'northwind',
  hub: 'https://desk.northwind.example',
  member: { id: 'a1', email: 'ana@northwind.example' },
  device: 'dev-ana-mac-0000000000',
  session: 'signed-in',
  hubAccess: 'connected',
  head: { version: 7, issued: '2026-10-28T09:00:00.000Z' },
  problem: null,
  signer: null,
  pairing: null,
  enrolling: null,
  hubRowsLeft: [],
  delegations: { creating: false, rev: 0 },
};
const VIEW: OrgView = { version: 7, issued: '2026-10-28T09:00:00.000Z', maySign: false, recoveryKid: 'k', members: [{ id: 'a1', email: 'ana@northwind.example', name: 'Ana', role: 'admin', you: true, devices: [] }], machines: [], roots: [], delegations: [], strayKeys: [], hubKeys: { at: null, failed: false } };
const ROWS: OrgRows = { machines: [STUDIO], rows: [], complete: true, pending: [], members: [], member: 'a1' };
const MACHINES: MachineState[] = [
  { ref: LOCAL, name: 'ana-mbp', local: true, state: 'up', since: '2026-10-28T09:00:00.000Z', generation: 0 },
  { ref: STUDIO, name: 'studio-mini', local: false, state: 'up', since: '2026-10-28T09:00:00.000Z', generation: 1, carrier: 'direct' },
];
const STUDIO_READ: OrgPolicy = { ok: true, machine: STUDIO, supported: true, policies: [{ session: 's1', access: 'private', shares: [], policyRev: 3 }, { session: 's2', unavailable: true }] };
const FARM_READ: OrgPolicy = { ok: true, machine: FARM, supported: false };
const SAVE: OrgPolicySetResult = { ok: true, results: [{ line: { kind: 'access', access: 'listed' }, state: 'unknown', reason: 'malformed' }], policy: null };
const FILE = { status: STATUS, view: VIEW, rows: ROWS, machines: MACHINES, policies: [STUDIO_READ, FARM_READ], saves: { [`${STUDIO}/s1`]: SAVE } };

let scratch: string | null = null;
afterEach(() => {
  if (scratch !== null) rmSync(scratch, { recursive: true, force: true });
  scratch = null;
});

function fixtureFile(body: unknown): string {
  scratch ??= mkdtempSync(join(tmpdir(), 'maws-share-fixture-'));
  const path = join(scratch, 'share.json');
  writeFileSync(path, JSON.stringify(body));
  return path;
}

type Handler = (input: unknown) => unknown;
type Tap = (payload: unknown) => void;
type Fake = ShareFixtureInstall & { handlers: Map<string, Handler>; held: string[]; said: unknown[]; taps: Set<Tap> };
function deps(env: Record<string, string>, packaged = false): Fake {
  const handlers = new Map<string, Handler>();
  const held: string[] = [];
  const said: unknown[] = [];
  const taps = new Set<Tap>();
  return {
    env,
    packaged,
    intercept: (name, handler) => {
      handlers.set(name, handler as Handler);
      return () => void handlers.delete(name);
    },
    unpublish: () => void held.push('org.changed'),
    holdRows: () => void held.push('org.rows.changed'),
    // main's emit: to the windows (`said`), then its taps, as src/main/ipc/events.ts's
    emit: (_name, payload) => {
      said.push(payload);
      for (const tap of [...taps]) tap(payload);
    },
    onEmitted: (_name, listener) => {
      taps.add(listener as Tap);
      return () => void taps.delete(listener as Tap);
    },
    handlers,
    held,
    said,
    taps,
  };
}

describe("the Share sheet's e2e fixture in main", () => {
  it('installs only under MAWS_E2E=1, unpackaged, with an absolute fixture path', () => {
    const path = fixtureFile(FILE);
    for (const [env, packaged] of [
      [{ [SHARE_FIXTURE_ENV]: path }, false],
      [{ MAWS_E2E: '1' }, false],
      [{ MAWS_E2E: '1', [SHARE_FIXTURE_ENV]: path }, true],
      [{ MAWS_E2E: '1', [SHARE_FIXTURE_ENV]: 'share.json' }, false],
    ] as const) {
      const d = deps(env, packaged);
      expect(installShareFixture(d)).toBeNull();
      expect(d.handlers.size).toBe(0);
      expect(d.held).toEqual([]);
      expect(d.taps.size).toBe(0);
    }
  });

  // As the other org fixtures: a build of main without the harness carries none of it (app.ts's guard).
  const OUT = resolve(__dirname, '../../../out');
  const plainMain = existsSync(join(OUT, 'main/index.js')) && !existsSync(join(OUT, 'renderer/harness.html'));
  it.skipIf(!plainMain)('is absent from a build of main without the harness', () => {
    const chunks = readdirSync(join(OUT, 'main'), { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.js'));
    expect(chunks.filter((name) => readFileSync(join(OUT, 'main', name), 'utf8').includes(SHARE_FIXTURE_ENV))).toEqual([]);
  });
});
