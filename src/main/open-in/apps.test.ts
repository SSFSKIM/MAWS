// "Open in"'s rows and how each is handed a file or a folder (UX wave U6b-4a,
// docs/doperpowers/plans/2026-11-18-ux-wave-U6b-4a-open-in.md, decision 2).
import { describe, expect, it } from 'vitest';
import { OPEN_IN_APP_IDS } from '@shared/ipc/schema/layout';
import { appSpec, fileUrl, installedApps, launchCommand, type OpenInTarget } from './apps';

const FILE: OpenInTarget = { kind: 'file', path: '/work/app/src/main.ts', line: 42 };
const FOLDER: OpenInTarget = { kind: 'folder', path: '/work/app' };

describe('the rows', () => {
  it('counts a lookup that fails as not installed', async () => {
    expect(await installedApps(async (bundleId) => (bundleId === 'dev.zed.Zed' ? Promise.reject(new Error('mdfind: no index')) : bundleId === 'com.apple.dt.Xcode'))).toEqual(['xcode', 'terminal', 'finder']);
  });
});

describe('a file URL', () => {
  it('is `<scheme>://file<path>:<line>` with each segment percent-encoded', () => {
    expect(fileUrl('vscode', '/work/app/src/main.ts', 42)).toBe('vscode://file/work/app/src/main.ts:42');
    expect(fileUrl('zed', '/work/my app/#notes?.md', 3)).toBe('zed://file/work/my%20app/%23notes%3F.md:3');
    expect(fileUrl('cursor', '/work/100%/a.ts', 1)).toBe('cursor://file/work/100%25/a.ts:1');
  });

  it('is none for a path it cannot carry whole: a colon, a control character, a relative path', () => {
    expect(fileUrl('vscode', '/work/a:12.ts', 5)).toBeNull();
    expect(fileUrl('vscode', '/work/a\nb.ts', 5)).toBeNull();
    expect(fileUrl('vscode', 'work/a.ts', 5)).toBeNull();
  });
});

describe('the launch', () => {
  const command = (id: (typeof OPEN_IN_APP_IDS)[number], target: OpenInTarget) => launchCommand(appSpec(id), target);

  it('hands an editor a file at its line through its own bundle id, and a folder as a path', () => {
    expect(command('vscode', FILE)).toEqual({ file: '/usr/bin/open', args: ['-b', 'com.microsoft.VSCode', 'vscode://file/work/app/src/main.ts:42'] });
    expect(command('zed', FOLDER)).toEqual({ file: '/usr/bin/open', args: ['-b', 'dev.zed.Zed', '/work/app'] });
  });

  it('hands an editor a file with no line, or one its URL cannot carry, as a path', () => {
    expect(command('vscode', { ...FILE, line: null })).toEqual({ file: '/usr/bin/open', args: ['-b', 'com.microsoft.VSCode', '/work/app/src/main.ts'] });
    expect(command('vscode', { kind: 'file', path: '/work/a:b.ts', line: 7 })).toEqual({ file: '/usr/bin/open', args: ['-b', 'com.microsoft.VSCode', '/work/a:b.ts'] });
  });

  it('hands a terminal the folder, and for a file the file’s folder, never the file', () => {
    expect(command('terminal', FOLDER)).toEqual({ file: '/usr/bin/open', args: ['-b', 'com.apple.Terminal', '/work/app'] });
    expect(command('terminal', FILE)).toEqual({ file: '/usr/bin/open', args: ['-b', 'com.apple.Terminal', '/work/app/src'] });
    expect(command('iterm', FILE)).toEqual({ file: '/usr/bin/open', args: ['-b', 'com.googlecode.iterm2', '/work/app/src'] });
    expect(command('ghostty', { kind: 'file', path: '/work/app/run.sh', line: 1 })).toEqual({ file: '/usr/bin/open', args: ['-b', 'com.mitchellh.ghostty', '/work/app'] });
  });
});
