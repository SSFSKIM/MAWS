// The machine half of the settings (P5 O3-A; docs/doperpowers/plans/2026-10-28-p5-o3-spine.md §3, contract O3X3): the
// fields every launch on the machine reads and `mawsd` reads with no app (the engine, the gateway, the auto fallback,
// the to-human switch, the idle time, the design-system defaults, the sweep), in `<profile>/machine-settings.json`, on a
// version line of its own. Electron-free and part of the spine: it runs in main until O3-D moves it into `mawsd`, and
// it is written only by the process that holds `spine.lock` (§2). In a run refused the spine it is read, never written.
// Main's client settings service (src/main/client/settings.ts) composes it with the client file into the renderer's one
// `Settings` and routes each field of a patch here or there.
// P5 O7 M9 (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, M9 "The default, without a v2"): and the machine's
// default route, in `machine-route.json` beside it, under the same writer and the same refusal.
// Board ticket 421 (docs/doperpowers/plans/2026-11-23-tool-choice.md, D4 and Interfaces §G): and the machine's default set
// of MAWS's tools, in `machine-session-defaults.json` beside it, under the same writer and the same refusal.
// Perf-under-load M14 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, Design §3 "One clock", DL-17): the
// file's migrations (MACHINE_SETTINGS_MIGRATIONS) run at open, rewriting it at version 1 when one changes it, and
// `machine-migrations.json` beside it records them applied.
import { customize } from './customize';
import { dirname, join } from 'node:path';
import type { LegacyRoute, Route } from '@shared/engine/route';
import { MACHINE_MIGRATIONS_VERSION, MACHINE_ROUTE_VERSION, MACHINE_SESSION_DEFAULTS_VERSION, MachineMigrationsSchema, MachineRouteSchema, MachineSessionDefaultsSchema, MachineSettingsSchema, type MachineMigrations, type MachineRoute, type MachineSessionDefaults, type MachineSettings } from '@shared/ipc/schema/settings';
import { applyMachinePatch, legacyDefaultRoute, MACHINE_SETTINGS_MIGRATIONS, machineSettingsDefaults, migrateMachineMigrations, migrateMachineRoute, migrateMachineSessionDefaults, migrateMachineSettings, migrateMachineSettingsFrom, resolveDefaultRoute, resolveMawsTools } from '@shared/settings/defaults';
import { openSettingsFile, type SettingsFileRules, type SettingsFileStore } from '@shared/settings/file-store';
import { SETTINGS_FILES } from '@shared/settings/paths';
import type { MachineSettingsService } from '@shared/spine/machine-settings';

export const machineSettingsRules: SettingsFileRules<MachineSettings> = {
  read: (raw) => ({ value: migrateMachineSettings(raw) }),
  defaults: machineSettingsDefaults,
  validate: (value) => MachineSettingsSchema.parse(value),
};

// P5 O7 M9: null while the file is absent (or unreadable, or a version this build does not know, which also refuses its
// writes): the default is then the rule's over the machine file
export const machineRouteRules: SettingsFileRules<MachineRoute | null> = {
  read: (raw) => ({ value: migrateMachineRoute(raw) }),
  defaults: () => null,
  validate: (value) => MachineRouteSchema.parse(value),
};

// Board ticket 421: null while the file is absent (or unreadable, or a version this build does not know, which also
// refuses its writes): the default is then the full set. Loose: a later build's keys are kept across a write.
export const machineSessionDefaultsRules: SettingsFileRules<MachineSessionDefaults | null> = {
  read: (raw) => ({ value: migrateMachineSessionDefaults(raw) }),
  defaults: () => null,
  validate: (value) => MachineSessionDefaultsSchema.parse(value),
};

// Perf-under-load M14: null while the file is absent (no migration marked); a file this build cannot read stops the
// migrations, since it may mark more than this build knows
export const machineMigrationsRules: SettingsFileRules<MachineMigrations | null> = {
  read: (raw) => ({ value: migrateMachineMigrations(raw) }),
  defaults: () => null,
  validate: (value) => MachineMigrationsSchema.parse(value),
};

export interface MachineSettingsOptions {
  refused: string | null;
  unsplit?: MachineSettings | null;
  // P5 O7 M9: the machine route's legacy route at a set of `machine` (src/shared/engine/route.ts's legacyRouteOf over the
  // machine's effective base URL); absent, a set of `machine` is refused, since no guess would tell an older build on this
  // machine which inference the machine uses
  legacyOfMachine?: () => Promise<LegacyRoute>;
}

// `refused`: why this run may not write the machine's files (src/services/settings/spine-lock.ts), or why the split could
// not hand this file its fields (src/services/settings/split.ts). `unsplit`: the unified file's machine fields the split
// could not write, held in memory for this run in place of the absent file.
export function startMachineSettings(file: string, { refused, unsplit = null, legacyOfMachine }: MachineSettingsOptions): MachineSettingsService {
  const rules = unsplit === null ? machineSettingsRules : { ...machineSettingsRules, defaults: () => structuredClone(unsplit) };
  const store = openSettingsFile(file, rules, { refused });
  const routeStore = openSettingsFile(join(dirname(file), SETTINGS_FILES.route), machineRouteRules, { refused });
  const sessionDefaults = openSettingsFile(join(dirname(file), SETTINGS_FILES.sessionDefaults), machineSessionDefaultsRules, { refused }); // board ticket 421
  migrateAtOpen(file, store, refused); // perf-under-load M14
  const listeners = new Set<(state: MachineSettings) => void>();
  const tell = () => {
    for (const listener of listeners) listener(store.value);
    return store.value;
  };
  return {
    state: () => store.value,
    customize: (key, item) => {
      const end = customize(key, item, store, sessionDefaults);
      if (end.is === 'done') tell();
      return end;
    },
    // P5 O3-D M5b (Interfaces §G): persisted and told synchronously, as before; the promise settles at once
    // P5 O7 M9: a patch that changes `gateway.defaultRoute` from what the file holds is a choice made in a form that knows
    // only the legacy field (an older client's, or this build's before the route's own control); one that repeats it (a
    // form re-saved whole) chooses nothing, so the resolved default stands
    update: async (patch) => {
      const legacy = patch.gateway?.defaultRoute;
      choose(store, routeStore, (current) => ({ next: applyMachinePatch(current, patch), route: legacy !== undefined && legacy !== current.gateway.defaultRoute ? legacy : null }));
      return tell();
    },
    onChange: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    defaultRoute: () => resolveDefaultRoute(routeStore.value, store.value.gateway.defaultRoute),
    setDefaultRoute: async (route) => {
      if (refused !== null) throw new Error(`${file} is not written this run: ${refused}`); // before asking the legacy route
      if (route === 'machine' && !legacyOfMachine) throw new Error('The machine route is not set as the default in this run: nothing resolves its legacy route, which an older build on this machine would launch.');
      const machineLegacy = route === 'machine' ? await legacyOfMachine!() : route;
      choose(store, routeStore, (current) => ({ next: applyMachinePatch(current, { gateway: { defaultRoute: legacyDefaultRoute(route, machineLegacy) } }), route }));
      tell();
      return route;
    },
    // Board ticket 421: the file read again for the write, so a key a later build wrote since is kept
    mawsTools: () => resolveMawsTools(sessionDefaults.value),
    setMawsTools: async (set) => {
      sessionDefaults.update((current) => ({ ...current, version: MACHINE_SESSION_DEFAULTS_VERSION, mawsTools: set }));
      tell();
      return resolveMawsTools(sessionDefaults.value);
    },
  };
}

// Perf-under-load M14: the migrations not yet applied run on the file at the spine's open, recorded applied in
// `machine-migrations.json` first and then written to a file one changes, so a value written later (by this build, or by
// an older one during a rollback, which marks nothing) is never migrated. The record goes first so that an exit between
// the two writes misses a migration (the file keeps its 10, the safe direction) rather than leaving 15 unrecorded, where
// an older build's later 10 would be migrated again. Nothing runs in a run refused the machine's files, over a
// `machine-migrations.json` this build cannot read, or over a machine file that exists but could not be read or was
// invalid (the store shows defaults for it, which are not the file's). A value that cannot be written takes its record
// back, so the next start runs it again; either failure is logged. A missing file (a first run) has nothing to migrate.
function migrateAtOpen(file: string, store: SettingsFileStore<MachineSettings>, refused: string | null): void {
  const marks = openSettingsFile(join(dirname(file), SETTINGS_FILES.migrations), machineMigrationsRules, { refused });
  const readable = marks.opened !== 'defaults';
  const applied = marks.value?.applied ?? 0;
  if (refused !== null || !readable || applied >= MACHINE_SETTINGS_MIGRATIONS.length || store.opened === 'defaults') return;
  const record = (count: number) => marks.update((current) => ({ ...current, version: MACHINE_MIGRATIONS_VERSION, applied: count }));
  let recorded = false;
  try {
    record(MACHINE_SETTINGS_MIGRATIONS.length);
    recorded = true;
    if (store.opened === 'file' && migrateMachineSettingsFrom(store.value, applied) !== store.value) store.update((current) => migrateMachineSettingsFrom(current, applied));
  } catch (error) {
    if (recorded) {
      try {
        record(applied);
      } catch {
        // the record stands and the file keeps its value: a migration missed, the safe direction
      }
    }
    console.warn(`[settings] cannot migrate ${file}; the migration is tried again at the next start`, error);
  }
}

// One write of the machine file and, when `change` chooses a route, of the route file: both or neither as far as the
// files' own rules can tell. The machine file is read for its update first, then the route file is written inside that
// update, so a file either store refuses (refused, invalid, a version this build does not know) fails the choice before
// anything is written. Only a failed write of the machine file itself, after the route file's, leaves the route chosen
// here with the legacy field as it was.
function choose(store: SettingsFileStore<MachineSettings>, routeStore: SettingsFileStore<MachineRoute | null>, change: (current: MachineSettings) => { next: MachineSettings; route: Route | null }): void {
  store.update((current) => {
    const { next, route } = change(current);
    if (route !== null) routeStore.update(() => ({ version: MACHINE_ROUTE_VERSION, defaultRoute: route }));
    return next;
  });
}

