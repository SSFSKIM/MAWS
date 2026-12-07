// MAWS #1131 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, DL-61): the sminos home of an adopted engine
// whose launch names none, which is any engine launched before Landing 4 (launch.ts `launchSminosHome`). sminos takes its
// home by its own rule (services/lane-a/discovery.ts `sminosHome`): SMINOS_HOME, else DAEMON_HOME, else
// `~/.claude/sminos`. Such an engine is proven to be in that default home only where no source could have named
// another, and only where it is the home MAWS uses, which its held reader watches:
//
// 1. its environment had neither variable: the spawn row records the exact names of the environment it was spawned
//    with (its values are never journaled), so a name's absence is proof;
// 2. its launch's `--settings` env names neither (launch.ts `launchHomeKeys`);
// 3. no settings file the engine reads for its directory names either in its `env` (services/sheet/release.ts
//    `settingsSources`; the MDM and server-managed policies are not read, docs/tech-debt-tracker.md);
// 4. the home MAWS uses (services/sheet/release.ts `releaseHome`) is that default home.
//
// Anything else, a source that cannot be read included, leaves the home unknown, and the idle release keeps the engine
// running (process-table.ts `idleDue`). A `release` that marks a session id proves a record with that id is in the home
// asked, not that the live engine registered there, so asking alone proves nothing (the review of #1131's first round).
import { launchHomeKeys, SMINOS_HOME_KEYS } from './launch';
import { settingsSources } from '../services/sheet/release';

export interface AdoptedHomeFacts {
  envKeys: readonly string[] | null; // the names of the engine's environment as it was spawned; null: not recorded
  args: readonly string[]; // its launch's argument list
  cwd: string; // the directory it was launched in, whose project and local settings it reads
}

export interface AdoptedHomeSources {
  mawsHome: string | null; // the home MAWS uses (releaseHome); null where it has none (a test runner's)
  defaultHome: string; // sminos's default: `<account home>/.claude/sminos`
  configHome: string; // the engine's config home, whose `settings.json` is the user's
  systemRoot?: string; // the tests' seam for the managed settings (release.ts)
}

/** The proven home, or what kept it from being proven, for the caller's log. */
export type AdoptedHome = { home: string } | { kept: string };

export async function adoptedSminosHome(facts: AdoptedHomeFacts, sources: AdoptedHomeSources): Promise<AdoptedHome> {
  if (facts.envKeys === null) return { kept: 'the names of its environment were not recorded' };
  const envKeys = facts.envKeys;
  const inEnvironment = SMINOS_HOME_KEYS.find((key) => envKeys.includes(key));
  if (inEnvironment !== undefined) return { kept: `${inEnvironment} is named in its environment` };
  const inLaunch = launchHomeKeys(facts.args);
  if (inLaunch === null) return { kept: 'its launch\'s settings could not be read' };
  if (inLaunch.length > 0) return { kept: `${inLaunch[0]} is named in its launch's settings` };
  if (sources.mawsHome !== sources.defaultHome) return { kept: `the home MAWS uses (${sources.mawsHome ?? 'none'}) is not sminos's default (${sources.defaultHome})` };
  let read: Awaited<ReturnType<typeof settingsSources>>;
  try {
    read = await settingsSources(sources, facts.cwd);
  } catch (error) {
    return { kept: `a settings file could not be read (${error instanceof Error ? error.message : String(error)})` };
  }
  for (const { at, settings } of read) {
    const env = isObject(settings) && Object.hasOwn(settings, 'env') ? settings.env : null;
    const named = isObject(env) ? SMINOS_HOME_KEYS.find((key) => Object.hasOwn(env, key)) : undefined;
    if (named !== undefined) return { kept: `${named} is named in the settings at ${at}` };
  }
  return { home: sources.defaultHome };
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
