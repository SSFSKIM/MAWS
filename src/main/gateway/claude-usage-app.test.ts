import { describe, expect, it } from 'vitest';
import { createClaudeUsageApp, execRunner, type ClaudeUsageAppDeps } from './claude-usage-app';

// `run` stands in for execFile (never the real /usr/bin/open against the owner's app), scripted by each case.
const appOver = (run: ClaudeUsageAppDeps['run']) => createClaudeUsageApp({ run, relayRunning: async () => true, dataDirPresent: async () => true });
const exitError = (code: number, stderr: string) => Object.assign(new Error(`Command failed: /usr/bin/open\n${stderr}`), { code, stderr });

describe('claude-usage launcher opens by bundle id and reports not_installed', () => {
  it.each([
    ['current macOS', 'LSCopyApplicationURLsForBundleIdentifier() failed while trying to determine the application with bundle identifier com.haegi.ClaudeUsage.\n'],
    ['older macOS', 'Unable to find application with bundle identifier com.haegi.ClaudeUsage\n'],
  ])('reads the %s stderr of an unknown bundle id as not_installed', async (_, stderr) => {
    const app = appOver(async () => Promise.reject(exitError(1, stderr)));
    expect(await app.open({ intent: 'panel' })).toMatchObject({ opened: false, reason: 'not_installed' });
  });

  it('answers launch_failed for any other failure: another exit, a timeout, a missing /usr/bin/open', async () => {
    for (const error of [exitError(1, 'LSOpenURLsWithRole() failed with error -10810'), Object.assign(new Error('timed out'), { killed: true, signal: 'SIGTERM' }), Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' })]) {
      const app = appOver(async () => Promise.reject(error));
      expect(await app.open({ intent: 'panel' })).toMatchObject({ opened: false, reason: 'launch_failed' });
    }
  });
});

describe('settings.claudeUsage.status', () => {
  it('reads installed as false from an empty or failed mdfind', async () => {
    expect((await appOver(async () => ({ stdout: '\n' })).status()).installed).toBe(false);
    expect((await appOver(async () => Promise.reject(new Error('mdfind: no index'))).status()).installed).toBe(false);
  });
});

describe('execRunner', () => {
  it('answers stdout, and rejects with the exit code and stderr', async () => {
    expect(await execRunner('/bin/echo', ['hi'], 5_000)).toEqual({ stdout: 'hi\n' });
    await expect(execRunner('/bin/sh', ['-c', 'echo nope >&2; exit 3'], 5_000)).rejects.toMatchObject({ code: 3, stderr: 'nope\n' });
  });
});
