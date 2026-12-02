// The picker's list: the aliases of ~/.ssh/config, read as files and nothing run (board ticket 934,
// docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, M3, A6, Acceptance 1; the root spec docs/charter.md, parent
// pin 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7).
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { listConfigHosts, type ConfigFs } from './config-hosts';

const HOME = '/home/dev';

// A file system double: files by absolute path, directories derived from them. It has no way to run anything, and the
// listing gets nothing else.
// `special`: paths that exist and are not regular files (a FIFO, a device, a directory); opening one is an error here.
function fsOf(files: Record<string, string>, unreadable: string[] = [], special: string[] = []): ConfigFs & { reads: string[] } {
  const reads: string[] = [];
  const error = (code: string, path: string) => Object.assign(new Error(`${code}: ${path}`), { code });
  return {
    reads,
    readFileSync(path: string) {
      reads.push(path);
      if (special.includes(path)) throw new Error(`opened ${path}, which is not a regular file: a FIFO would block main`);
      if (unreadable.includes(path)) throw error('EACCES', path);
      const text = files[path];
      if (text === undefined) throw error('ENOENT', path);
      return text;
    },
    statSync(path: string) {
      if (special.includes(path)) return { isFile: () => false };
      if (files[path] === undefined) throw error('ENOENT', path);
      return { isFile: () => true };
    },
    readdirSync(path: string) {
      const prefix = path.endsWith('/') ? path : `${path}/`;
      const names = new Set<string>();
      for (const file of Object.keys(files)) if (file.startsWith(prefix)) names.add(file.slice(prefix.length).split('/')[0]!);
      for (const file of special) if (file.startsWith(prefix)) names.add(file.slice(prefix.length).split('/')[0]!);
      if (names.size === 0) throw error('ENOENT', path);
      return [...names];
    },
  };
}

const ACCEPTANCE_1 = `# made-up hosts
Host build-box
  HostName build-box.example.com
  User dev
  Port 2222

Host gpu-1 gpu-2
  HostName 192.0.2.11

Host *.lab !bad.lab
  User lab

Match exec "touch /home/dev/marker"
  User matched

Include lab.conf

Host *
  User everyone
  ServerAliveInterval 30
`;

describe('listConfigHosts (A6)', () => {
  it('lists the aliases in file order through an Include, skipping patterns and Match, and runs nothing to do it', () => {
    const fs = fsOf({ '/home/dev/.ssh/config': ACCEPTANCE_1, '/home/dev/.ssh/lab.conf': 'Host jump-1\n  HostName 192.0.2.30\n' });
    expect(listConfigHosts({ fs, home: HOME })).toEqual({
      hosts: [
        { alias: 'build-box', literal: { user: 'dev', hostname: 'build-box.example.com', port: 2222 } },
        { alias: 'gpu-1', literal: { user: null, hostname: '192.0.2.11', port: null } },
        { alias: 'gpu-2', literal: { user: null, hostname: '192.0.2.11', port: null } },
        { alias: 'jump-1', literal: { user: null, hostname: '192.0.2.30', port: null } },
      ],
      problem: null,
    });
    expect(fs.reads).toEqual(['/home/dev/.ssh/config', '/home/dev/.ssh/lab.conf']);
  });

  it('shows only what the alias’s own block writes literally: no % token, no default from Host * or Match, the first value', () => {
    const config = [
      'Match host build-box',
      '  User from-match',
      'Host build-box',
      '  hostname=%h.example.com',
      '  USER "dev"',
      '  Port 22',
      '  User second',
      'Host gpu-1',
      '  Port ssh',
      'Host build-box',
      '  HostName late.example.com',
      'Host *',
      '  HostName everyone.example.com',
    ].join('\n');
    expect(listConfigHosts({ fs: fsOf({ '/home/dev/.ssh/config': config }), home: HOME }).hosts).toEqual([
      { alias: 'build-box', literal: { user: 'dev', hostname: null, port: 22 } }, // ssh takes the first value, a token here
      { alias: 'gpu-1', literal: { user: null, hostname: null, port: null } },
    ]);
  });

  it('follows Include as ssh does: ~ and absolute paths, globs in sorted order, hidden files unmatched, missing files ignored', () => {
    const fs = fsOf({
      '/home/dev/.ssh/config': 'Include ~/.ssh/conf.d/*.conf /etc/ssh/extra.conf missing.conf\nHost build-box\n',
      '/home/dev/.ssh/conf.d/b.conf': 'Host gpu-2\n',
      '/home/dev/.ssh/conf.d/a.conf': 'Host gpu-1\n',
      '/home/dev/.ssh/conf.d/.hidden.conf': 'Host hidden\n',
      '/home/dev/.ssh/conf.d/c.txt': 'Host not-conf\n',
      '/etc/ssh/extra.conf': 'Host jump-1\nHost gpu-1\n',
    });
    expect(listConfigHosts({ fs, home: HOME })).toEqual({
      hosts: ['gpu-1', 'gpu-2', 'jump-1', 'build-box'].map((alias) => ({ alias, literal: { user: null, hostname: null, port: null } })),
      problem: null,
    });
  });

  it('stops at ssh’s own include depth and says so', () => {
    const result = listConfigHosts({ fs: fsOf({ '/home/dev/.ssh/config': 'Host build-box\nInclude config\n' }), home: HOME });
    expect(result.hosts.map((host) => host.alias)).toEqual(['build-box']);
    expect(result.problem).toMatch(/include/i);
  });

  it('reads no config as no hosts, and an unreadable one as a problem', () => {
    expect(listConfigHosts({ fs: fsOf({}), home: HOME })).toEqual({ hosts: [], problem: null });
    const unreadable = listConfigHosts({ fs: fsOf({ '/home/dev/.ssh/config': 'Host build-box\n' }, ['/home/dev/.ssh/config']), home: HOME });
    expect(unreadable.hosts).toEqual([]);
    expect(unreadable.problem).toMatch(/EACCES/);
  });

  it('reads single-quoted values as ssh does', () => {
    const config = "Host 'build-box' \"gpu-1\"\n  HostName 'build-box.example.com'\n  User 'dev'\nInclude 'lab.conf'\n";
    const fs = fsOf({ '/home/dev/.ssh/config': config, '/home/dev/.ssh/lab.conf': 'Host jump-1\n' });
    expect(listConfigHosts({ fs, home: HOME })).toEqual({
      hosts: [
        { alias: 'build-box', literal: { user: 'dev', hostname: 'build-box.example.com', port: null } },
        { alias: 'gpu-1', literal: { user: 'dev', hostname: 'build-box.example.com', port: null } },
        { alias: 'jump-1', literal: { user: null, hostname: null, port: null } },
      ],
      problem: null,
    });
  });

  it('skips an Include pattern it cannot read as a glob, says so, and reads the rest', () => {
    const fs = fsOf({
      '/home/dev/.ssh/config': 'Include conf.d/[z-a].conf conf.d/[ok.conf conf.d/*.conf\nHost build-box\n',
      '/home/dev/.ssh/conf.d/a.conf': 'Host gpu-1\n',
    });
    const result = listConfigHosts({ fs, home: HOME });
    expect(result.hosts.map((host) => host.alias)).toEqual(['gpu-1', 'build-box']);
    expect(result.problem).toMatch(/\[z-a\]/);
  });

  it('opens only regular files: an Include that matches a FIFO, a device or a directory is not read, and says so', () => {
    const fs = fsOf({ '/home/dev/.ssh/config': 'Include conf.d/*\nHost build-box\n', '/home/dev/.ssh/conf.d/a.conf': 'Host gpu-1\n' }, [], ['/home/dev/.ssh/conf.d/pipe']);
    const result = listConfigHosts({ fs, home: HOME });
    expect(result.hosts.map((host) => host.alias)).toEqual(['gpu-1', 'build-box']);
    expect(fs.reads).not.toContain('/home/dev/.ssh/conf.d/pipe');
    expect(result.problem).toBe('~/.ssh/conf.d/pipe: not a regular file');
  });

  // A real FIFO with no writer would block main at its open. A writer comes after 2 s, so a listing that opens it fails
  // (late, and with the writer's host) instead of hanging the test.
  it.skipIf(process.platform === 'win32')('lists a real config beside a FIFO at once, never opening it', () => {
    const home = mkdtempSync(join(tmpdir(), 'maws-config-fifo-'));
    const conf = join(home, '.ssh', 'conf.d');
    mkdirSync(conf, { recursive: true });
    writeFileSync(join(home, '.ssh', 'config'), 'Include conf.d/*\nHost build-box\n');
    writeFileSync(join(conf, 'a.conf'), 'Host gpu-1\n');
    expect(spawnSync('mkfifo', [join(conf, 'pipe')]).status).toBe(0);
    const writer = spawn('/bin/sh', ['-c', 'sleep 2; echo "Host fifo-host" > "$1"', 'sh', join(conf, 'pipe')], { stdio: 'ignore' });
    try {
      const started = Date.now();
      const result = listConfigHosts({ fs: { readFileSync, readdirSync, statSync }, home });
      expect(Date.now() - started).toBeLessThan(1_000);
      expect(result.hosts.map((host) => host.alias)).toEqual(['gpu-1', 'build-box']);
    } finally {
      writer.kill('SIGKILL');
      rmSync(home, { recursive: true, force: true });
    }
  });
});
