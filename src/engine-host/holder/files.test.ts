import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sessionHostBinary } from './files';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'maws-holder-files-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('the session host binary, per shape', () => {
  it('is Resources/session-host in a packaged app', () => {
    const entry = '/Applications/MAWS.app/Contents/Resources/app.asar/out/main/index-abc.js';
    expect(sessionHostBinary(entry)).toBe('/Applications/MAWS.app/Contents/Resources/session-host/maws-session-host');
  });

  it("is the release's bin/ in mawsd's Linux pack", () => {
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'maws-mawsd', mawsd: { release: '1.0.0-abc-12345678' } }));
    expect(sessionHostBinary(join(dir, 'out', 'main', 'mawsd.js'))).toBe(join(dir, 'bin', 'maws-session-host'));
  });
});
