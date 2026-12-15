// The load diagnostics' lines kept past the scene root's removal: each launch's probe directory (numbers, counter names
// and session tags only, DL-12) and, off GitHub Actions, its engine host's and mawsd's logs, copied into the run's output
// before the root goes, so a reading the summaries cannot place (which read waited, and on what) can be placed from the
// lines themselves.
// Best-effort: a launch or a file that is not there is skipped, and a copy that fails stops nothing.
import { cpSync, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { daemonPaths } from '@shared/daemon/files';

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
        cpSync(from, join(kept, to), { recursive: true });
      } catch {
        // best-effort: the run's readings stand without the lines
      }
    };
    copy(join(dir, 'probe'), 'probe');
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
