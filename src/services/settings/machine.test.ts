// The machine's default route on disk (P5 O7 M9; docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, M9 "The
// default, without a v2"): through the real file store, `machine-route.json` beside an unchanged `machine-settings.json`.
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LegacyRoute, Route } from '@shared/engine/route';
import { machineSettingsDefaults, SETTINGS_DEFAULTS_V21 } from '@shared/settings/defaults';
import { settingsPaths, SETTINGS_FILES } from '@shared/settings/paths';
import { startMachineSettings } from './machine';
import { splitSettingsFiles } from './split';
import { FULL_MAWS_TOOL_SET, type MawsToolSet } from '@shared/maws/tool-set'; // board ticket 421
import { migrateMachineSettings as masterMigrateMachineSettings } from '../../../test/fixtures/settings/master-828114952/migrate-machine-settings.mjs';

// perf-under-load M14 (the panel's F5): every settings file this build writes, in order, and a write of the machine file
// that fails when a test asks; the writes themselves are the real ones
const written = vi.hoisted(() => ({ files: [] as string[], failMachine: false }));
vi.mock('@shared/fs/atomic-write', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@shared/fs/atomic-write')>();
  return {
    ...actual,
    atomicWriteFileSync: (file: string, text: string) => {
      if (written.failMachine && file.endsWith('machine-settings.json')) throw Object.assign(new Error('a failed write'), { code: 'EIO' });
      written.files.push(file);
      return actual.atomicWriteFileSync(file, text);
    },
  };
});

// An older build's reader: master's own `migrateMachineSettings` (src/shared/settings/defaults.ts at 828114952, the base
// M9 branched from), its executable source vendored with every refinement (test/fixtures/settings/master-828114952/)
const olderBuildReads = (text: string) => {
  try {
    masterMigrateMachineSettings(JSON.parse(text));
    return true;
  } catch {
    return false;
  }
};

let profile: string;
let paths: ReturnType<typeof settingsPaths>;
const routeFile = () => join(profile, SETTINGS_FILES.route);
const bytes = (file: string) => readFileSync(file, 'utf8');
const machineFileWith = (defaultRoute: LegacyRoute) => writeFileSync(paths.machine, JSON.stringify({ ...machineSettingsDefaults(), gateway: { ...machineSettingsDefaults().gateway, defaultRoute } }));
const open = (options: Partial<Parameters<typeof startMachineSettings>[1]> = {}) => startMachineSettings(paths.machine, { refused: null, ...options });

beforeEach(() => {
  profile = mkdtempSync(join(tmpdir(), 'maws-machine-route-'));
  paths = settingsPaths(profile);
});
afterEach(() => rmSync(profile, { recursive: true, force: true }));

describe("the machine's default route on disk (P5 O7 M9)", () => {
  it('holds the M9 files to master’s own reader, refinements included', () => {
    const defaults = machineSettingsDefaults();
    expect(olderBuildReads(JSON.stringify(defaults))).toBe(true);
    // master's app MCP servers refuse the reserved name and a URL that is not one; a reconstructed schema did not
    expect(olderBuildReads(JSON.stringify({ ...defaults, engine: { ...defaults.engine, mcpServers: [{ name: 'maws', type: 'http', url: 'not-a-url' }] } }))).toBe(false);
    expect(olderBuildReads(JSON.stringify({ ...defaults, gateway: { ...defaults.gateway, defaultRoute: 'machine' } }))).toBe(false);
    expect(olderBuildReads(JSON.stringify({ ...defaults, route: 'machine' }))).toBe(false);
  });

  it('reads a v1 file holding gateway, the old default, as machine, and rewrites nothing', () => {
    machineFileWith('gateway');
    const before = bytes(paths.machine);
    expect(open().defaultRoute()).toBe('machine');
    expect(bytes(paths.machine)).toBe(before);
    expect(readdirSync(profile)).not.toContain(SETTINGS_FILES.route); // perf-under-load M14: machine-migrations.json is written beside it
  });

  it('reads a v1 file holding direct as direct, the owner’s choice', () => {
    machineFileWith('direct');
    expect(open().defaultRoute()).toBe('direct');
    expect(existsSync(routeFile())).toBe(false);
  });

  it.each([
    ['gateway', 'machine'],
    ['direct', 'direct'],
  ] as const)('reads a unified profile whose route was %s, split by splitSettingsFiles, as %s', (unified, expected) => {
    writeFileSync(paths.client, JSON.stringify({ ...SETTINGS_DEFAULTS_V21, version: 20, gateway: { ...SETTINGS_DEFAULTS_V21.gateway, defaultRoute: unified } }));
    const split = splitSettingsFiles(paths, undefined, () => {});
    expect(split.outcome).toBe('split');
    const machine = startMachineSettings(paths.machine, { refused: split.machineRefused, unsplit: split.unsplit });
    expect(machine.state().gateway.defaultRoute).toBe(unified); // the split copied the old choice, unchanged
    expect(machine.defaultRoute()).toBe(expected);
    expect(existsSync(routeFile())).toBe(false);
  });

  it.each([
    ['machine', 'gateway', 'gateway'],
    ['machine', 'direct', 'direct'],
    ['gateway', 'direct', 'gateway'],
    ['direct', 'gateway', 'direct'],
  ] as const)('sets %s (the machine’s legacy route %s): machine-route.json holds it, machine-settings.json %s, and a reopen reads it', async (route, machineLegacy, legacy) => {
    machineFileWith('direct');
    const machine = open({ legacyOfMachine: async () => machineLegacy });
    const told: Route[] = [];
    machine.onChange(() => void told.push(machine.defaultRoute()));
    expect(await machine.setDefaultRoute(route)).toBe(route);
    expect(told).toEqual([route]);
    expect(JSON.parse(bytes(routeFile()))).toEqual({ version: 1, defaultRoute: route });
    const written = bytes(paths.machine);
    expect(JSON.parse(written)).toEqual({ ...machineSettingsDefaults(), gateway: { ...machineSettingsDefaults().gateway, defaultRoute: legacy } });
    expect(olderBuildReads(written)).toBe(true); // an older build on this machine reads a valid file with the nearest route
    expect(open().defaultRoute()).toBe(route);
  });

  it('refuses machine, writing neither file, when nothing resolves the machine’s legacy route; gateway and direct need none', async () => {
    machineFileWith('gateway');
    const before = bytes(paths.machine);
    const machine = open();
    const told = vi.fn();
    machine.onChange(told);
    await expect(machine.setDefaultRoute('machine')).rejects.toThrow('legacy route');
    expect(bytes(paths.machine)).toBe(before);
    expect(existsSync(routeFile())).toBe(false);
    expect(told).not.toHaveBeenCalled();
    expect(await machine.setDefaultRoute('direct')).toBe('direct');
    expect(open().defaultRoute()).toBe('direct');
  });

  it('leaves the default alone when a legacy patch repeats the value the file holds (an older client re-saving its form)', async () => {
    machineFileWith('gateway'); // a v1 profile with the old default, read as machine
    const machine = open();
    await machine.update({ gateway: { defaultRoute: 'gateway', relayUnreachable: 'wait' } });
    expect(machine.defaultRoute()).toBe('machine');
    expect(existsSync(routeFile())).toBe(false);
    expect(open().defaultRoute()).toBe('machine');
  });

  it('takes a legacy patch that changes gateway.defaultRoute as a choice of the default, so an older client’s choice stands', async () => {
    machineFileWith('gateway');
    const machine = open();
    await machine.update({ gateway: { defaultRoute: 'direct' } }); // gateway → direct, chosen in an older UI
    expect(machine.defaultRoute()).toBe('direct');
    expect(JSON.parse(bytes(routeFile()))).toEqual({ version: 1, defaultRoute: 'direct' });
    await machine.update({ gateway: { defaultRoute: 'gateway' } }); // direct → gateway: not read back as machine by the rule
    expect(machine.defaultRoute()).toBe('gateway');
    expect(JSON.parse(bytes(routeFile()))).toEqual({ version: 1, defaultRoute: 'gateway' });
    await machine.update({ gateway: { relayUnreachable: 'wait' } }); // a patch that names no route chooses none
    expect(open().defaultRoute()).toBe('gateway');
  });

  it('refuses a set in a run that may not write the machine’s files, changing nothing', async () => {
    machineFileWith('gateway');
    const before = bytes(paths.machine);
    const machine = open({ refused: 'spine.lock is held by pid 4242', legacyOfMachine: async () => 'gateway' });
    const told = vi.fn();
    machine.onChange(told);
    await expect(machine.setDefaultRoute('direct')).rejects.toThrow('spine.lock is held by pid 4242');
    expect(bytes(paths.machine)).toBe(before);
    expect(existsSync(routeFile())).toBe(false);
    expect(machine.defaultRoute()).toBe('machine');
    expect(told).not.toHaveBeenCalled();
  });

  it('reads an invalid machine-route.json by the rule and refuses a set over it, writing neither file', async () => {
    machineFileWith('direct');
    const before = bytes(paths.machine);
    writeFileSync(routeFile(), JSON.stringify({ version: 2, defaultRoute: 'machine' })); // a later build's
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const machine = open();
    expect(machine.defaultRoute()).toBe('direct');
    await expect(machine.setDefaultRoute('gateway')).rejects.toThrow();
    expect(JSON.parse(bytes(routeFile()))).toEqual({ version: 2, defaultRoute: 'machine' });
    expect(bytes(paths.machine)).toBe(before);
    expect(machine.defaultRoute()).toBe('direct');
    expect(warn).toHaveBeenCalledOnce();
  });

  it('refuses a set over a machine-settings.json this build cannot own, writing no machine-route.json', async () => {
    writeFileSync(paths.machine, JSON.stringify({ ...machineSettingsDefaults(), version: 2 })); // a later build's
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const machine = open();
    await expect(machine.setDefaultRoute('direct')).rejects.toThrow();
    expect(existsSync(routeFile())).toBe(false);
  });
});

// Board ticket 421 (docs/doperpowers/plans/2026-11-23-tool-choice.md, D4, Interfaces §G and "The settings migration"): the
// machine's default set of MAWS's tools, in `machine-session-defaults.json` beside an unchanged `machine-settings.json`,
// read loosely, under the machine file's writer and refusal
describe("the machine's default set of MAWS's tools on disk (board ticket 421)", () => {
  const PARTIAL: MawsToolSet = { artifacts: false, documents: false, dashboards: false, auxiliary: true, question: 'engine' };
  const defaultsFile = () => join(profile, SETTINGS_FILES.sessionDefaults);

  it('is the full set with no file, writing nothing', () => {
    machineFileWith('gateway');
    const before = bytes(paths.machine);
    expect(open().mawsTools()).toEqual(FULL_MAWS_TOOL_SET);
    expect(existsSync(defaultsFile())).toBe(false);
    expect(bytes(paths.machine)).toBe(before);
  });

  it('writes a set to machine-session-defaults.json alone, tells the listeners, and a reopen reads it; the full set is written too', async () => {
    machineFileWith('gateway');
    const before = bytes(paths.machine);
    const machine = open();
    const told: MawsToolSet[] = [];
    machine.onChange(() => void told.push(machine.mawsTools()));
    expect(await machine.setMawsTools(PARTIAL)).toEqual(PARTIAL);
    expect(told).toEqual([PARTIAL]);
    expect(JSON.parse(bytes(defaultsFile()))).toEqual({ version: 1, mawsTools: PARTIAL });
    expect(bytes(paths.machine)).toBe(before); // the machine file gains nothing
    expect(open().mawsTools()).toEqual(PARTIAL);
    expect(await machine.setMawsTools(FULL_MAWS_TOOL_SET)).toEqual(FULL_MAWS_TOOL_SET);
    expect(JSON.parse(bytes(defaultsFile()))).toEqual({ version: 1, mawsTools: FULL_MAWS_TOOL_SET }); // the person chose it
  });

  it('keeps a key a later build wrote across its own write', async () => {
    writeFileSync(defaultsFile(), JSON.stringify({ version: 1, mawsTools: PARTIAL, laterDefault: { on: true } }));
    const machine = open();
    expect(machine.mawsTools()).toEqual(PARTIAL);
    await machine.setMawsTools({ ...PARTIAL, question: 'maws' });
    expect(JSON.parse(bytes(defaultsFile()))).toEqual({ version: 1, mawsTools: { ...PARTIAL, question: 'maws' }, laterDefault: { on: true } });
  });

  it.each([
    ['unreadable', '{"version":1,'],
    ['of a version this build does not know', JSON.stringify({ version: 2, mawsTools: { artifacts: false, documents: false, dashboards: false, auxiliary: false, question: 'engine' } })],
    ['holding a set this build refuses', JSON.stringify({ version: 1, mawsTools: { artifacts: false, documents: true, dashboards: false, auxiliary: true, question: 'maws' } })],
  ])('reads a file %s as the full set and refuses a write over it, leaving it as it was', async (_, text) => {
    writeFileSync(defaultsFile(), text);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const machine = open();
    const told = vi.fn();
    machine.onChange(told);
    expect(machine.mawsTools()).toEqual(FULL_MAWS_TOOL_SET);
    await expect(machine.setMawsTools(PARTIAL)).rejects.toThrow();
    expect(bytes(defaultsFile())).toBe(text);
    expect(machine.mawsTools()).toEqual(FULL_MAWS_TOOL_SET);
    expect(told).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledOnce();
  });

  it('refuses a write in a run that may not write the machine’s files, writing nothing', async () => {
    const machine = open({ refused: 'spine.lock is held by pid 4242' });
    const told = vi.fn();
    machine.onChange(told);
    await expect(machine.setMawsTools(PARTIAL)).rejects.toThrow('spine.lock is held by pid 4242');
    expect(readdirSync(profile)).toEqual([]);
    expect(machine.mawsTools()).toEqual(FULL_MAWS_TOOL_SET);
    expect(told).not.toHaveBeenCalled();
  });

  it('refuses a set the schema refuses, writing nothing', async () => {
    const machine = open();
    await expect(machine.setMawsTools({ ...PARTIAL, documents: true })).rejects.toThrow();
    expect(existsSync(defaultsFile())).toBe(false);
  });
});

// Performance under load M14 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, Design §3 "One clock", DL-17):
// the idle time's old default, 10, becomes 15 in the machine file at the spine's open, which stays at version 1 for an
// older build, and `machine-migrations.json` records that the migration ran, so a 10 written after it (by this build, or
// by an older one during a rollback, which marks nothing) is kept at the next open
describe("the idle time's migration on disk (perf-under-load M14)", () => {
  const migrationsFile = () => join(profile, SETTINGS_FILES.migrations);
  const machineFileIdle = (idleExitMinutes: number | null) => writeFileSync(paths.machine, JSON.stringify({ ...machineSettingsDefaults(), supervisor: { idleExitMinutes } }));
  const onDisk = () => JSON.parse(bytes(paths.machine)) as ReturnType<typeof machineSettingsDefaults>;
  const FILES = [SETTINGS_FILES.migrations, SETTINGS_FILES.machine].sort();

  it('turns an earlier build’s 10 into 15 at open, at version 1 an older build still reads, and records the migration', () => {
    machineFileIdle(10);
    expect(open().state().supervisor.idleExitMinutes).toBe(15);
    expect(onDisk()).toEqual({ ...machineSettingsDefaults(), supervisor: { idleExitMinutes: 15 } });
    expect(olderBuildReads(bytes(paths.machine))).toBe(true);
    expect(JSON.parse(bytes(migrationsFile()))).toEqual({ version: 1, applied: 1 });
    expect(readdirSync(profile).sort()).toEqual(FILES);
    expect(open().state().supervisor.idleExitMinutes).toBe(15);
  });

  // the record is written before the value: an exit between the two keeps 10 (a migration missed, the safe direction),
  // where the other order would leave 15 unrecorded and an older build's later 10 migrated again at the re-upgrade
  it('writes its record before the migrated value', () => {
    machineFileIdle(10);
    written.files.length = 0;
    expect(open().state().supervisor.idleExitMinutes).toBe(15);
    expect(written.files.map((f) => f.slice(profile.length + 1))).toEqual([SETTINGS_FILES.migrations, SETTINGS_FILES.machine]);
  });

  it('takes its record back when the value cannot be written, so the next open migrates', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    machineFileIdle(10);
    written.failMachine = true;
    try {
      expect(open().state().supervisor.idleExitMinutes).toBe(10);
    } finally {
      written.failMachine = false;
    }
    expect(warn).toHaveBeenCalledOnce();
    expect(JSON.parse(bytes(migrationsFile()))).toEqual({ version: 1, applied: 0 });
    expect(open().state().supervisor.idleExitMinutes).toBe(15);
  });

  it.each([7, 30, null])('keeps a stored %s, rewriting nothing of the machine file, and records the migration', (stored) => {
    machineFileIdle(stored);
    const before = bytes(paths.machine);
    expect(open().state().supervisor.idleExitMinutes).toBe(stored);
    expect(bytes(paths.machine)).toBe(before);
    expect(JSON.parse(bytes(migrationsFile()))).toEqual({ version: 1, applied: 1 });
  });

  it('keeps a 10 an older build writes after the upgrade (a rollback, which marks nothing) across a re-upgrade', () => {
    machineFileIdle(10);
    expect(open().state().supervisor.idleExitMinutes).toBe(15); // the upgrade
    machineFileIdle(10); // the older build's write, raw
    expect(open().state().supervisor.idleExitMinutes).toBe(10); // the re-upgrade
    expect(onDisk().supervisor.idleExitMinutes).toBe(10);
  });

  it('keeps a 10 the person sets in this build across a reopen', async () => {
    machineFileIdle(10);
    await open().update({ supervisor: { idleExitMinutes: 10 } });
    expect(open().state().supervisor.idleExitMinutes).toBe(10);
    expect(onDisk().supervisor.idleExitMinutes).toBe(10);
  });

  it('turns the 10 of a unified profile split by splitSettingsFiles into 15', () => {
    writeFileSync(paths.client, JSON.stringify({ ...SETTINGS_DEFAULTS_V21, version: 20, supervisor: { idleExitMinutes: 10, keepRunningDefault: true, shape: 'daemon' } }));
    const split = splitSettingsFiles(paths, undefined, () => {});
    expect(split.outcome).toBe('split');
    expect(startMachineSettings(paths.machine, { refused: split.machineRefused, unsplit: split.unsplit }).state().supervisor.idleExitMinutes).toBe(15);
    expect(onDisk().supervisor.idleExitMinutes).toBe(15);
  });

  it('migrates and records nothing in a run that may not write the machine’s files', () => {
    machineFileIdle(10);
    const before = bytes(paths.machine);
    expect(open({ refused: 'spine.lock is held by pid 4242' }).state().supervisor.idleExitMinutes).toBe(10);
    expect(bytes(paths.machine)).toBe(before);
    expect(existsSync(migrationsFile())).toBe(false);
  });

  it('records nothing when the migration cannot be written, so the next open runs it', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    machineFileIdle(10);
    chmodSync(paths.machine, 0o400);
    chmodSync(profile, 0o500);
    try {
      expect(open().state().supervisor.idleExitMinutes).toBe(10);
    } finally {
      chmodSync(profile, 0o700);
      chmodSync(paths.machine, 0o600);
    }
    expect(existsSync(migrationsFile())).toBe(false);
    expect(warn).toHaveBeenCalledOnce();
    expect(open().state().supervisor.idleExitMinutes).toBe(15);
  });

  // the store shows defaults for a machine file it cannot read or that is invalid (file-store.ts); that file was not
  // migrated, so nothing is recorded and the next open, the file readable again, migrates it
  it.each([
    ['invalid', () => writeFileSync(paths.machine, '{"version": 1, "supervisor": '), () => machineFileIdle(10)],
    ['unreadable', () => (machineFileIdle(10), chmodSync(paths.machine, 0o000)), () => chmodSync(paths.machine, 0o600)],
  ])('records nothing over a machine file that exists but is %s, and migrates it once it reads', (_, spoil, mend) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    spoil();
    try {
      open();
    } finally {
      mend();
    }
    expect(existsSync(migrationsFile())).toBe(false);
    expect(warn).toHaveBeenCalled();
    expect(open().state().supervisor.idleExitMinutes).toBe(15);
    expect(JSON.parse(bytes(migrationsFile()))).toEqual({ version: 1, applied: 1 });
  });

  it('migrates nothing over a machine-migrations.json this build cannot read', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    machineFileIdle(10);
    writeFileSync(migrationsFile(), JSON.stringify({ version: 2, applied: 4 }));
    expect(open().state().supervisor.idleExitMinutes).toBe(10);
    expect(onDisk().supervisor.idleExitMinutes).toBe(10);
    expect(warn).toHaveBeenCalledOnce();
  });
});
