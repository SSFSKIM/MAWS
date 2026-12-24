// fixB (b)(c): the guard every e2e:discover step that reaches the login keychain runs under (e2e/support/keychain-guard.ts):
// a pending keychain prompt fails the step at once and stops what it started; an engine environment that would name
// another keychain item than its scratch configuration's is refused. A fake probe stands in for SecurityAgent.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertEngineKeychainEnv, guardKeychain, loginShellEnvironment } from '../../e2e/support/keychain-guard';

const never = () => new Promise<never>(() => {});

describe('the keychain prompt guard', () => {
  it('fails a step at once when a prompt appears during it, after stopping what it started', async () => {
    let pending = false;
    const onPrompt = vi.fn();
    const started = Date.now();
    const guarded = guardKeychain('the sign-in', never, { probe: () => pending, pollMs: 5, onPrompt });
    setTimeout(() => (pending = true), 20);
    await expect(guarded).rejects.toThrow(/appeared during the sign-in/);
    expect(onPrompt).toHaveBeenCalledTimes(1);
    expect(Date.now() - started).toBeLessThan(2_000); // not the step's own bound
  });

  it('stops the step when the probe cannot tell during it, then fails (fix-D#2)', async () => {
    let calls = 0;
    const probe = () => {
      if (++calls === 1) return false; // the check before the step answers
      throw new Error('pgrep timed out');
    };
    const onPrompt = vi.fn();
    await expect(guardKeychain('the sign-in', never, { probe, pollMs: 5, onPrompt })).rejects.toThrow(/pgrep timed out/);
    expect(onPrompt).toHaveBeenCalledTimes(1); // nothing keeps running unmonitored
  });
});

describe('the engine’s keychain environment', () => {
  it('names the scratch store and nothing that would rename the engine’s items', () => {
    expect(() => assertEngineKeychainEnv({ CLAUDE_CONFIG_DIR: '/s/claude-config' }, '/s/claude-config', 'here')).not.toThrow();
    expect(() => assertEngineKeychainEnv({}, '/s/claude-config', 'here')).toThrow(/unset: the owner/);
    expect(() => assertEngineKeychainEnv({ CLAUDE_CONFIG_DIR: '/s/claude-config', CLAUDE_SECURESTORAGE_CONFIG_DIR: '/x' }, '/s/claude-config', 'here')).toThrow(/CLAUDE_SECURESTORAGE_CONFIG_DIR/);
    expect(() => assertEngineKeychainEnv({ CLAUDE_CONFIG_DIR: '/s/claude-config', CLAUDE_CODE_CUSTOM_OAUTH_URL: 'https://x' }, '/s/claude-config', 'here')).toThrow(/CUSTOM_OAUTH_URL/);
  });
});

// fix-D#1: the engine host builds the engine's environment from the login shell's capture alone (src/shared/host/shell-env.ts,
// src/engine-host/launch.ts), so what the guard checks is that capture. The fake `$SHELL` below is a script run as
// `<shell> -ilc 'env -0'`.
describe('the login shell environment the host captures', () => {
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'maws-login-shell-'));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('refuses when the startup files unset the scratch CLAUDE_CONFIG_DIR, which the engine would then run without', () => {
    const shell = join(dir, 'unsets');
    writeFileSync(shell, '#!/bin/sh\nunset CLAUDE_CONFIG_DIR\nexec env -0\n');
    chmodSync(shell, 0o755);
    const captured = loginShellEnvironment({ PATH: process.env.PATH ?? '/usr/bin:/bin', SHELL: shell, CLAUDE_CONFIG_DIR: '/s/claude-config' });
    expect(captured.CLAUDE_CONFIG_DIR).toBeUndefined();
    expect(() => assertEngineKeychainEnv(captured, '/s/claude-config', 'here')).toThrow(/unset: the owner/);
  });
});
