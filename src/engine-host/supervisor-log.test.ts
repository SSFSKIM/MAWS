import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openSupervisorLog } from './supervisor-log';

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'maws-log-'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('the supervisor log', () => {
  // P5 O2 M4: the log is opened before the start checks the directory, so it must not correct a directory the check
  // refuses (P5 O2 M3: refused, not corrected; acceptance 9)
  it('leaves an existing directory’s mode as it is', () => {
    const dir = join(root, 'wide');
    mkdirSync(dir);
    chmodSync(dir, 0o755);
    openSupervisorLog(dir)('line');
    expect(statSync(dir).mode & 0o777).toBe(0o755);
  });

  it('rotates to host.log.1 past the size cap, keeping one previous generation', () => {
    const log = openSupervisorLog(root, 100);
    for (let i = 0; i < 12; i++) log(`line ${String(i).padStart(2, '0')} ${'x'.repeat(10)}`);
    const current = readFileSync(join(root, 'host.log'), 'utf8');
    const previous = readFileSync(join(root, 'host.log.1'), 'utf8');
    expect(Buffer.byteLength(current)).toBeLessThanOrEqual(100);
    expect(current).toContain('line 11');
    expect(previous).not.toContain('line 11');
    expect(existsSync(join(root, 'host.log.2'))).toBe(false);
  });
});
