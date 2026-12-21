import { describe, expect, it } from 'vitest';
import { isTemporaryFolder } from './temporary-folder';

describe('isTemporaryFolder', () => {
  it.each(['/tmp', '/tmp/a', '/private/tmp/a', '/var/folders/x/T/a', '/private/var/folders/x', '/Users/ann/.local/share/probe', '/home/ann/.local/share/probe', '/root/.local/share/x'])('%s is', (path) => {
    expect(isTemporaryFolder(path)).toBe(true);
  });
  it.each(['/Users/ann/code', '/tmpfiles/a', '/Users/ann/code/tmp', '/Users/ann/.local/bin', '/var/www', '/Users/ann/MAWS/2026-12-22-ab2c'])('%s is not', (path) => {
    expect(isTemporaryFolder(path)).toBe(false);
  });
});
