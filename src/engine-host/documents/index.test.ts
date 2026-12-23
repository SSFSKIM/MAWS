import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDocuments } from './index';

let dir: string;
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('openDocuments (the engine host register’s store)', () => {
  it('answers null and logs when the store cannot be opened, so the host still serves its sessions', () => {
    dir = mkdtempSync(join(tmpdir(), 'maws-docs-open-'));
    mkdirSync(join(dir, 'artifacts', 'store.sqlite'), { recursive: true }); // a directory where the file goes: no database opens
    const lines: string[] = [];
    expect(openDocuments(dir, (line) => lines.push(line))).toBeNull();
    expect(lines.join('\n')).toMatch(/artifact store/);
  });
});
