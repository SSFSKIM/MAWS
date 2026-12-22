// A Claude Code config directory made for one live run, so the run's sessions never write the person's own config
// (C3's live rule: the owner's config is read-only). `claude --bg` refuses a directory whose trust prompt was never
// accepted ("Workspace not trusted"), and trust is kept in the config's `.claude.json`: here it is written into a config
// the run made, which goes with the run's scratch directory, so an interrupted teardown leaves nothing behind in the
// person's.
//
// The engine keys everything a run touches on its config directory (Claude Code 2.1.337, read from its build): its
// background supervisor's control socket and state, session records, transcripts, settings and installed plugins. So
// `claude --bg` under this directory starts a supervisor of its own from the launching environment, and the seats it
// claims run under it. The person's sign-in is the one thing kept: CLAUDE_SECURESTORAGE_CONFIG_DIR names the config
// whose keychain entry the engine signs in with, set but empty for the default one. Nothing is read or copied by this
// module; the engine reads its own credential store as it would for the person (a fresh directory without the variable
// reports no sign-in; with it, the person's).
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface ScratchEngine {
  configDir: string;
  // What a process launching the run's sessions adds to its environment.
  env: { CLAUDE_CONFIG_DIR: string; CLAUDE_SECURESTORAGE_CONFIG_DIR: string };
}

// Makes `configDir`, which must not exist yet (an existing directory, the person's config among them, is refused before
// anything is written), with `trusted` (real paths, as the engine keys them) trusted and onboarded, and `settings` as its
// user settings. `owner` is the person's environment, whose config directory names the sign-in kept.
export function scratchEngineConfig(configDir: string, opts: { trusted: string[]; settings: Record<string, unknown>; owner: Record<string, string | undefined> }): ScratchEngine {
  mkdirSync(configDir, { mode: 0o700 });
  const projects = Object.fromEntries(opts.trusted.map((dir) => [dir, { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true }]));
  writeFileSync(join(configDir, '.claude.json'), `${JSON.stringify({ hasCompletedOnboarding: true, projects }, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
  writeFileSync(join(configDir, 'settings.json'), `${JSON.stringify(opts.settings, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
  const signIn = opts.owner.CLAUDE_SECURESTORAGE_CONFIG_DIR ?? opts.owner.CLAUDE_CONFIG_DIR ?? '';
  return { configDir, env: { CLAUDE_CONFIG_DIR: configDir, CLAUDE_SECURESTORAGE_CONFIG_DIR: signIn } };
}
