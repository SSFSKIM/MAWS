// P4-AGG M1 (docs/doperpowers/specs/2026-10-24-plugin-aggregator-design.md, M1 Touches): the real engine the Discover e2e
// group runs, every plugin listing and mutation of its acceptance being the unmodified CLI's own. The binary is
// MAWS_E2E_ENGINE_BIN, which the job's provisioning step (scripts/provision-engine.sh) exports, else the installed
// ~/.local/share/claude/versions/2.1.309. Provisioning and this check are two steps on purpose: a job that skipped
// provisioning, or a machine holding another release, fails here at test time with the command that provisions it,
// never a skip (B1). The replay pin of the other groups (test/support/engine-pin) is not this.
import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const REAL_ENGINE_VERSION = '2.1.309';
// A custom connector's add needs a Claude Code that reads the entry from standard input (ADD_JSON_STDIN_VERSION), which
// the group's pinned one is not: that case runs this one, provisioned beside it.
export const ENTRY_ENGINE_VERSION = '2.1.337';
type Pinned = typeof REAL_ENGINE_VERSION | typeof ENTRY_ENGINE_VERSION;
const VARIABLE = { [REAL_ENGINE_VERSION]: 'MAWS_E2E_ENGINE_BIN', [ENTRY_ENGINE_VERSION]: 'MAWS_E2E_ENTRY_ENGINE_BIN' } as const;

export interface RealEngine {
  bin: string;
  version: string; // the version token the binary reports
}

function versionOf(bin: string): string | null {
  try {
    return execFileSync(bin, ['--version'], { encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return null;
  }
}

function verified(pinned: Pinned): RealEngine {
  const variable = VARIABLE[pinned];
  const bin = process.env[variable] || join(homedir(), '.local/share/claude/versions', pinned);
  const version = /\d+\.\d+\.\d+\S*/.exec(versionOf(bin) ?? '')?.[0] ?? null;
  if (version === pinned) return { bin, version };
  throw new Error(`The Discover e2e group runs the real engine ${pinned} here, and ${version === null ? `no engine answers --version at ${bin}` : `${bin} is ${version}`}. Provision it from the repository root with eval "$(scripts/provision-engine.sh ${pinned} ${variable})", or set ${variable} to a ${pinned} binary.`);
}

// Resolved and verified once per worker, when a test first asks (never at import, so collecting a spec costs nothing).
const resolved = new Map<Pinned, RealEngine>();
export function realEngine(pinned: Pinned = REAL_ENGINE_VERSION): RealEngine {
  if (!resolved.has(pinned)) resolved.set(pinned, verified(pinned));
  return resolved.get(pinned)!;
}
