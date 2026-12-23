import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DAEMON_CUA_DIR, daemonCuaSocketPath, daemonSessionSocketName } from '../browser/cua-socket';
import { cuaSocketDir, daemonPaths, RENDER_CUA_DIR, renderCuaSocketDir, socketFallbackDir } from './files';
import { defaultProfileDir } from './profile';

describe('defaultProfileDir', () => {
  it("is Electron's userData for productName MAWS on macOS", () => {
    expect(defaultProfileDir('darwin', { XDG_CONFIG_HOME: '/elsewhere' }, '/Users/o')).toBe('/Users/o/Library/Application Support/MAWS');
  });

  it('is ${XDG_CONFIG_HOME:-$HOME/.config}/MAWS on Linux', () => {
    expect(defaultProfileDir('linux', {}, '/home/o')).toBe('/home/o/.config/MAWS');
    expect(defaultProfileDir('linux', { XDG_CONFIG_HOME: '' }, '/home/o')).toBe('/home/o/.config/MAWS');
    expect(defaultProfileDir('linux', { XDG_CONFIG_HOME: '/srv/cfg' }, '/home/o')).toBe('/srv/cfg/MAWS');
    expect(defaultProfileDir('linux', { XDG_CONFIG_HOME: 'relative' }, '/home/o')).toBe('/home/o/.config/MAWS'); // the XDG spec ignores a relative one
  });
});

describe('daemonPaths', () => {
  it('keeps the three sockets in <profile>/mawsd when they fit sun_path', () => {
    const paths = daemonPaths('/tmp/p', '/var/tmp');
    expect(paths.dir).toBe('/tmp/p/mawsd');
    expect(paths.socketDir).toBe('/tmp/p/mawsd');
    expect(paths.sockets).toEqual({ 'engine-host': '/tmp/p/mawsd/engine-host.sock', 'pty-host': '/tmp/p/mawsd/pty-host.sock', machine: '/tmp/p/mawsd/machine.sock' });
    expect(paths.artifactsSocket).toBe('/tmp/p/mawsd/artifacts.sock'); // P5 O5 M2
    expect(paths.endpoint).toBe('/tmp/p/mawsd/endpoint');
    expect(paths.ptyHost).toBe('/tmp/p/mawsd/pty-host');
    expect(paths.log).toBe('/tmp/p/mawsd/mawsd.log');
  });

  it('moves all three to one per-profile tmpdir directory when the longest would pass 103 bytes', () => {
    // 103 bytes is exactly the limit: `machine.sock` would fit at this length and `engine-host.sock` would not
    const profile = `/p/${'x'.repeat(103 - '/p/'.length - '/mawsd/engine-host.sock'.length + 1)}`;
    expect(Buffer.byteLength(join(profile, 'mawsd', 'machine.sock'))).toBeLessThanOrEqual(103);
    const paths = daemonPaths(profile, '/var/tmp');
    expect(paths.socketDir).toMatch(/^\/var\/tmp\/maws-mawsd-[0-9a-f]{12}$/);
    for (const socket of [...Object.values(paths.sockets), paths.artifactsSocket]) expect(socket.startsWith(`${paths.socketDir}/`)).toBe(true); // P5 O5 M2: artifacts.sock with them
    expect(daemonPaths(profile, '/var/tmp').socketDir).toBe(paths.socketDir); // stable per profile
    expect(daemonPaths(`${profile}y`, '/var/tmp').socketDir).not.toBe(paths.socketDir);
    expect(paths.dir).toBe(join(profile, 'mawsd')); // only the sockets move
  });
});

// P5 O17 (the session sockets' names, 2026-11-03; Surprises, "the session sockets' sun_path overflow"): on a Mac the
// default profile is `/Users/<u>/Library/Application Support/MAWS` and the per-user TMPDIR is always 48 bytes, so with
// the uuid's name the render host's socket failed from a 5-character user name and the fallback never rescued either.
// Each mawsd-owned socket kind, for a 36-character session id under a 24-character user's profile, in the profile and
// in the fallback under that TMPDIR: every path fits sun_path.
describe('the session sockets on a Mac’s default profile', () => {
  const UUID = '0b6f3c1e-7d2a-4c59-9e41-2f8a6b0d5c73';
  const TMP = `/var/folders/c1/${'t'.repeat(30)}/T`; // os.tmpdir()'s form of the per-user TMPDIR
  const profile = defaultProfileDir('darwin', {}, `/Users/${'u'.repeat(24)}`);
  const kinds = [
    { kind: 'mawsd’s cua socket', dirOf: cuaSocketDir, name: DAEMON_CUA_DIR, inProfile: 72 + 24, fallback: 98 },
    { kind: 'the render host’s socket', dirOf: renderCuaSocketDir, name: RENDER_CUA_DIR, inProfile: 73 + 24, fallback: 99 },
  ];

  for (const { kind, dirOf, name, inProfile, fallback } of kinds) {
    it(`${kind}: fits in a 24-character user’s profile (${inProfile} bytes) and in the TMPDIR fallback (${fallback})`, () => {
      const dir = dirOf(profile, TMP);
      expect(dir).toBe(join(profile, 'mawsd', name));
      const path = daemonCuaSocketPath(dir, UUID);
      expect(path).toBe(join(dir, daemonSessionSocketName(UUID)));
      expect(Buffer.byteLength(path!)).toBe(inProfile);
      const fellBack = daemonCuaSocketPath(join(socketFallbackDir(profile, TMP), name), UUID);
      expect(fellBack).not.toBeNull();
      expect(Buffer.byteLength(fellBack!)).toBe(fallback);
    });

    it(`${kind}: falls back under the 48-byte TMPDIR when the user name is too long for the profile, and fits there`, () => {
      const long = defaultProfileDir('darwin', {}, `/Users/${'u'.repeat(40)}`);
      const dir = dirOf(long, TMP);
      expect(dir).toBe(join(socketFallbackDir(long, TMP), name));
      expect(Buffer.byteLength(daemonCuaSocketPath(dir, UUID)!)).toBe(fallback);
    });
  }
});
