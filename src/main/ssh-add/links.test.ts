// The links and the Update mawsd mark (board ticket 934, docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, M5,
// A32 and §10, Interfaces 7; the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990).
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildCommit, openLinks, updateOffered, type LinkRecord } from './links';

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

describe('Update mawsd (§10)', () => {
  const app = { sha: APP, commit: APP.slice(0, 9) };
  const up = (commit: string) => ({ state: 'up', build: `0.0.0+${commit.slice(0, 9)}` });

  it("reads a handshake's build text", () => {
    expect(buildCommit('0.0.0+abcdef012')).toBe('abcdef012');
    expect(buildCommit('0.0.0+dev')).toBeNull();
    expect(buildCommit(undefined)).toBeNull();
  });

  it('is offered for a linked Linux machine whose endpoint names another build than the app', () => {
    expect(updateOffered({ link: link({ mawsd: { sha: 'c'.repeat(40), stands: 'older', against: APP } }), machine: up('c'.repeat(40)), certified: false, app })).toBe(true);
  });

  it('is not offered for the same build, a machine not up, a Mac, a certified machine, or one whose build is unknown', () => {
    expect(updateOffered({ link: link(), machine: up(APP), certified: false, app })).toBe(false);
    expect(updateOffered({ link: link(), machine: { state: 'down' }, certified: false, app })).toBe(false);
    expect(updateOffered({ link: link(), machine: null, certified: false, app })).toBe(false);
    expect(updateOffered({ link: link({ platform: 'darwin' }), machine: up(NEWER), certified: false, app })).toBe(false);
    expect(updateOffered({ link: link(), machine: up(NEWER), certified: true, app })).toBe(false);
    expect(updateOffered({ link: link(), machine: { state: 'up' }, certified: false, app })).toBe(false);
  });

  it('hides it while this app build recorded that very build as newer or not orderable; a record that identified no build hides none', () => {
    for (const stands of ['newer', 'incomparable'] as const) {
      expect(updateOffered({ link: link({ mawsd: { sha: NEWER, stands, against: APP } }), machine: up(NEWER), certified: false, app })).toBe(false);
    }
    expect(updateOffered({ link: link({ mawsd: { sha: null, stands: 'unknown', against: APP } }), machine: up(NEWER), certified: false, app })).toBe(true);
    // another build there now than the one recorded: offered again
    expect(updateOffered({ link: link({ mawsd: { sha: NEWER, stands: 'newer', against: APP } }), machine: up('c'.repeat(40)), certified: false, app })).toBe(true);
  });

  it('a record names its build by the full commit when it has one, and by the commit seen running only when it has none', () => {
    const seen = 'e'.repeat(8);
    const withSha = link({ mawsd: { sha: NEWER, stands: 'newer', against: APP, build: seen } });
    expect(updateOffered({ link: withSha, machine: up(seen.padEnd(40, 'e')), certified: false, app })).toBe(true);
    expect(updateOffered({ link: withSha, machine: up(NEWER), certified: false, app })).toBe(false);
    const unread = link({ mawsd: { sha: null, stands: 'unknown', against: APP, build: seen } });
    expect(updateOffered({ link: unread, machine: up(seen.padEnd(40, 'e')), certified: false, app })).toBe(false);
    expect(updateOffered({ link: unread, machine: up(NEWER), certified: false, app })).toBe(true);
  });

  it('a record made by another build of the app says nothing to this one', () => {
    const record = link({ mawsd: { sha: NEWER, stands: 'newer', against: 'd'.repeat(40) } });
    expect(updateOffered({ link: record, machine: up(NEWER), certified: false, app })).toBe(true);
  });
});
