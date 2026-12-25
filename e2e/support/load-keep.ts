// The load diagnostics' and the counted scene's lines kept past the scene root's removal: each launch's probe lines (numbers, counter names and
// session tags only, DL-12) and, off GitHub Actions, its engine host's and mawsd's logs, copied into the run's output
// before the root goes, so a reading the summaries cannot place (which read waited, and on what) can be placed from the
// lines themselves.
// Of the probe directory only the line files are kept, by name (an allowlist): it also holds what a process's heap,
// profile and memory requests wrote (src/shared/perf/load-probe.ts: `<role>-<pid>-<n>.heapsnapshot`, `.cpuprofile`,
// `.memory.json`, each first a `.partial`, which a capture cut short can leave behind) and the request files, and a
// heap snapshot holds what a transcript holds; a run's output may be uploaded where the public can read it.
// Best-effort: a launch or a file that is not there is skipped, and a copy that fails stops nothing.
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { daemonPaths } from '@shared/daemon/files';
import type { LoadProbeRole } from '@shared/perf/counters';

// every role (a record, so a role added to the probe fails the typecheck here rather than going unkept)
const PROBE_ROLES: Record<LoadProbeRole, true> = { main: true, mawsd: true, 'engine-host': true, 'pty-host': true, 'render-host': true };
const LINE_FILE = new RegExp(`^(?:${Object.keys(PROBE_ROLES).join('|')})-[1-9][0-9]*\\.jsonl$`);

/** Whether `name` is a probe's line file, `<role>-<pid>.jsonl` (src/shared/perf/load-probe.ts `start`). */
export function isProbeLines(name: string): boolean {
  return LINE_FILE.test(name);
}

export function keepSceneLines(root: string, out: string): void {
  let launches: string[];
  try {
    launches = readdirSync(root).filter((name) => existsSync(join(root, name, 'ud')) && statSync(join(root, name)).isDirectory());
  } catch {
    return;
  }
  for (const label of launches) {
    const dir = join(root, label);
    const kept = join(out, 'kept', label);
    const copy = (from: string, to: string) => {
      try {
        if (!existsSync(from)) return;
        mkdirSync(kept, { recursive: true });
        copyFileSync(from, join(kept, to));
      } catch {
        // best-effort: the run's readings stand without the lines
      }
    };
    // the probe's line files, each a regular file under its own name (never a link, which could reach a capture)
    const probe = join(dir, 'probe');
    let names: string[] = [];
    try {
      names = readdirSync(probe).filter(isProbeLines);
    } catch {
      // no probe directory: nothing to keep from it
    }
    for (const name of names) {
      try {
        if (!lstatSync(join(probe, name)).isFile()) continue;
        mkdirSync(join(kept, 'probe'), { recursive: true });
        copyFileSync(join(probe, name), join(kept, 'probe', name));
      } catch {
        // best-effort: the run's readings stand without the lines
      }
    }
    // the daemons' logs carry machine-local paths and ids, and a GitHub Actions run uploads its output where the public
    // can read it: they are kept only off Actions (the measured lane runs on its host, outside Actions)
    if (process.env.GITHUB_ACTIONS === 'true') continue;
    const supervisor = join(dir, 'ud', 'supervisor');
    try {
      for (const name of readdirSync(supervisor)) if (name.startsWith('host.log')) copy(join(supervisor, name), name);
    } catch {
      // no supervisor directory: nothing to keep from it
    }
    const mawsdLog = daemonPaths(join(dir, 'ud')).log;
    copy(mawsdLog, 'mawsd.log');
    copy(`${mawsdLog}.1`, 'mawsd.log.1');
  }
}
