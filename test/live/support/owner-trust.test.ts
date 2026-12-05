// The live wake's trust of its scratch directory in a Claude Code config (owner-trust.ts), over a scratch copy of the
// file: spawns nothing and reads no owner file.
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { trustScratch, untrustScratch } from './owner-trust';

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function setup(projects: Record<string, unknown> = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-owner-trust-')));
  made.push(root);
  const file = join(root, '.claude.json');
  writeFileSync(file, JSON.stringify({ hasCompletedOnboarding: true, oauthAccount: { kept: 1 }, projects }), { mode: 0o600 });
  const dir = join(root, 'work');
  mkdirSync(dir);
  return { root, file, dir, read: () => JSON.parse(readFileSync(file, 'utf8')) as { projects: Record<string, Record<string, unknown>> } & Record<string, unknown> };
}

describe('a scratch directory trusted for one live run', () => {
  it('adds the one key and keeps the rest of the file, its mode included', () => {
    const s = setup({ '/Users/someone/repo': { hasTrustDialogAccepted: true, lastCost: 3 } });
    expect(trustScratch(s.file, s.dir)).toBe(true);
    const doc = s.read();
    expect(doc.projects[s.dir]).toEqual({ hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true });
    expect(doc.projects['/Users/someone/repo']).toEqual({ hasTrustDialogAccepted: true, lastCost: 3 });
    expect(doc.oauthAccount).toEqual({ kept: 1 });
    expect(statSync(s.file).mode & 0o777).toBe(0o600);
  });

  it('writes nothing when the key is already trusted, and trusts a key the engine added untrusted, keeping what it recorded', () => {
    const s = setup();
    trustScratch(s.file, s.dir);
    expect(trustScratch(s.file, s.dir)).toBe(false);
    const doc = s.read();
    doc.projects[s.dir] = { lastCost: 1 };
    writeFileSync(s.file, JSON.stringify(doc));
    expect(trustScratch(s.file, s.dir)).toBe(true);
    expect(s.read().projects[s.dir]).toEqual({ lastCost: 1, hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true });
  });

  it('removes the key whole at the end, with what the engine recorded under it, and nothing else', () => {
    const s = setup({ '/Users/someone/repo': { hasTrustDialogAccepted: true } });
    trustScratch(s.file, s.dir);
    untrustScratch(s.file, s.dir);
    expect(s.read().projects).toEqual({ '/Users/someone/repo': { hasTrustDialogAccepted: true } });
  });

  it('follows a symlinked config and leaves the link in place', () => {
    const s = setup();
    const link = join(s.root, 'linked.json');
    symlinkSync(s.file, link);
    trustScratch(link, s.dir);
    expect(s.read().projects[s.dir]?.hasTrustDialogAccepted).toBe(true);
    expect(realpathSync(link)).toBe(s.file);
  });

  it('refuses a directory that is not a real path under the temp directory', () => {
    const s = setup();
    for (const dir of [homedir(), join(s.root, 'absent')]) {
      expect(() => trustScratch(s.file, dir)).toThrow(/refusing/);
      expect(() => untrustScratch(s.file, dir)).toThrow(/refusing/);
    }
    expect(s.read().projects).toEqual({});
  });
});
