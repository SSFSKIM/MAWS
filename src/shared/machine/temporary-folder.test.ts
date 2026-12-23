import { describe, expect, it } from 'vitest';
import { isTemporaryFolder } from './temporary-folder';

describe('isTemporaryFolder', () => {
  it.each(['/tmp', '/tmp/a', '/private/tmp/a', '/var/folders/x/T/a', '/private/var/folders/x', '/Users/alice/.local/share/probe', '/home/alice/.local/share/probe', '/root/.local/share/x'])('%s is', (path) => {
    expect(isTemporaryFolder(path)).toBe(true);
  });
  it.each(['/Users/alice/code', '/tmpfiles/a', '/Users/alice/code/tmp', '/Users/alice/.local/bin', '/var/www', '/Users/alice/MAWS/2026-12-22-ab2c'])('%s is not', (path) => {
    expect(isTemporaryFolder(path)).toBe(false);
  });
});
