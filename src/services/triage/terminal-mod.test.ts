import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TerminalMod, terminalModSource } from './terminal-mod';

let root: string;
let home: string;
let folder: string;
const SOURCE = terminalModSource(resolve(__dirname, '../../..'));
const mod = (source = SOURCE) => new TerminalMod({ source, configHome: Promise.resolve(home) });
const manifest = (at: string, value: unknown) => {
  mkdirSync(join(at, '.claude-plugin'), { recursive: true });
  writeFileSync(join(at, '.claude-plugin', 'plugin.json'), JSON.stringify(value));
};
const files = (at: string) => readdirSync(at, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name).slice(at.length + 1)).sort();

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'maws-terminal-mod-'));
  home = join(root, 'claude');
  folder = join(home, 'skills', 'maws-triage');
  mkdirSync(home);
  writeFileSync(join(home, 'settings.json'), '{"theme":"light"}');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('the terminal mod', () => {
  it('sits beside the app: in Resources when packaged, in a checkout otherwise', () => {
    expect(terminalModSource('/Applications/MAWS.app/Contents/Resources/app.asar')).toBe('/Applications/MAWS.app/Contents/Resources/mods/maws-triage');
    expect(terminalModSource('/work/maws')).toBe('/work/maws/mods/maws-triage');
  });

  it('is off until asked for, copies the whole mod, and leaves nothing but the settings when it goes', async () => {
    const terminal = mod();
    expect(await terminal.status()).toEqual({ state: 'off', folder });
    expect(existsSync(folder)).toBe(false);
    expect(await terminal.set(true)).toEqual({ state: 'on', folder });
    expect(files(folder)).toEqual(files(SOURCE));
    expect(files(home)).toEqual([...files(SOURCE).map((file) => `skills/maws-triage/${file}`), 'settings.json'].sort());
    expect(await terminal.set(false)).toEqual({ state: 'off', folder });
    expect(files(home)).toEqual(['settings.json']);
    expect(readFileSync(join(home, 'settings.json'), 'utf8')).toBe('{"theme":"light"}');
  });

  it('never replaces or deletes a folder of another name, or a link', async () => {
    manifest(folder, { name: 'mine' });
    expect(await mod().status()).toEqual({ state: 'taken', folder });
    await expect(mod().set(true)).rejects.toThrow('something else');
    await expect(mod().set(false)).rejects.toThrow('something else');
    expect(files(folder)).toEqual(['.claude-plugin/plugin.json']);
    rmSync(folder, { recursive: true });
    symlinkSync(SOURCE, folder);
    await expect(mod().set(false)).rejects.toThrow('something else');
    expect(existsSync(join(SOURCE, '.claude-plugin/plugin.json'))).toBe(true);
  });

  it('brings an older copy up to this build, never a newer one down, and installs nothing by itself', async () => {
    const source = join(root, 'source');
    manifest(source, { name: 'maws-triage', version: '1.10.0' });
    await mod(source).refresh();
    expect(existsSync(folder)).toBe(false);
    manifest(folder, { name: 'maws-triage', version: '1.9.0' });
    writeFileSync(join(folder, 'gone.mjs'), '');
    await mod(source).refresh();
    expect(files(folder)).toEqual(['.claude-plugin/plugin.json']);
    expect(readFileSync(join(folder, '.claude-plugin/plugin.json'), 'utf8')).toContain('1.10.0');
    manifest(folder, { name: 'maws-triage', version: '2.0.0' });
    await mod(source).refresh();
    expect(readFileSync(join(folder, '.claude-plugin/plugin.json'), 'utf8')).toContain('2.0.0');
  });

  it('says so where this build has no mod to copy, and still takes an old copy away', async () => {
    const terminal = mod(join(root, 'none'));
    expect((await terminal.status()).state).toBe('missing');
    await expect(terminal.set(true)).rejects.toThrow('does not include');
    manifest(folder, { name: 'maws-triage', version: '1.0.0' });
    expect((await terminal.set(false)).state).toBe('missing');
    expect(existsSync(folder)).toBe(false);
  });
});
