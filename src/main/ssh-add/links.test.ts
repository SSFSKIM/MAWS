// The links and the Update mawsd mark (board ticket 934, docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, M5,
// A32 and §10, Interfaces 7; the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990).
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openLinks, recordedStanding, type LinkRecord } from './links';

const REF = 'r'.repeat(22);
const OTHER = 'o'.repeat(22);
const APP = 'a'.repeat(40);
const NEWER = 'b'.repeat(40);

let dir: string | null = null;
afterEach(() => {
  if (dir !== null) rmSync(dir, { recursive: true, force: true });
  dir = null;
});
const scratch = () => (dir = mkdtempSync(join(tmpdir(), 'maws-links-')));

const link = (patch: Partial<LinkRecord> = {}): LinkRecord => ({ ref: REF, host: { alias: 'build-box' }, platform: 'linux', arch: 'x64', mawsd: { sha: APP, stands: 'same', against: APP }, ...patch });

describe('the links file', () => {
  it('is written whole, 0600, read back, and dropped for a ref the org no longer lists', () => {
    const file = join(scratch(), 'ssh-machines.json');
    const logs: string[] = [];
    const links = openLinks({ file, log: (line) => void logs.push(line) });
    let told = 0;
    links.onChanged(() => void told++);
    expect(links.read(null)).toEqual([]);
    links.record(link());
    links.record(link({ ref: OTHER, host: { typed: 'dev@gpu-1:2222' }, arch: 'arm64', mawsd: null }));
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ version: 1, machines: [{ ref: REF }, { ref: OTHER }] });
    expect(told).toBe(2);
    expect(links.read(null)).toHaveLength(2);
    // with no head held, nothing is dropped; a head that lists only REF drops the other, on disk too
    expect(links.read((ref) => ref === REF)).toEqual([link()]);
    expect(openLinks({ file, log: () => {} }).read(null)).toEqual([link()]);
    expect(logs.join('\n')).toMatch(/dropped 1 link/);
  });

  it('keeps one link per host and one per ref: a host recorded for another ref takes the link over', () => {
    const links = openLinks({ file: join(scratch(), 'ssh-machines.json'), log: () => {} });
    links.record(link());
    links.record(link({ ref: OTHER }));
    expect(links.read(null)).toEqual([link({ ref: OTHER })]);
    links.record(link({ ref: OTHER, host: { alias: 'gpu-1' } }));
    expect(links.read(null)).toEqual([link({ ref: OTHER, host: { alias: 'gpu-1' } })]);
  });

  it('a file that does not read is logged and read as empty', () => {
    const file = join(scratch(), 'ssh-machines.json');
    writeFileSync(file, '{"version": 2}');
    const logs: string[] = [];
    expect(openLinks({ file, log: (line) => void logs.push(line) }).read(null)).toEqual([]);
    expect(logs.join('\n')).toMatch(/is not a links file/);
  });
});

describe('what a run found out of a build', () => {
  it('is told of that very build and this very app, and of nothing else', () => {
    const there = NEWER.slice(0, 9);
    for (const stands of ['newer', 'incomparable'] as const) expect(recordedStanding(link({ mawsd: { sha: NEWER, stands, against: APP } }), there, APP)).toBe(stands);
    expect(recordedStanding(link({ mawsd: { sha: null, stands: 'unknown', against: APP } }), there, APP)).toBeNull(); // it names no build
    expect(recordedStanding(link({ mawsd: { sha: null, stands: 'unknown', against: APP, build: there.slice(0, 7) } }), there, APP)).toBe('unknown');
    expect(recordedStanding(link({ mawsd: { sha: NEWER, stands: 'newer', against: APP } }), 'c'.repeat(9), APP)).toBeNull();
    expect(recordedStanding(link({ mawsd: { sha: NEWER, stands: 'newer', against: 'c'.repeat(40) } }), there, APP)).toBeNull();
    expect(recordedStanding(link({ mawsd: null }), there, APP)).toBeNull();
  });
});
