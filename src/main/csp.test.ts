import { describe, expect, it } from 'vitest';
import { buildCsp, PRODUCTION_CSP } from './csp';

describe('content security policy', () => {
  it('is exactly the production policy without a dev server', () => {
    expect(PRODUCTION_CSP).toBe(
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: maws-artifact:; font-src 'self' data: maws-artifact:; connect-src 'self'; frame-src 'self' maws-artifact:; media-src 'self' maws-artifact: blob:",
    );
    expect(buildCsp(null)).toBe(PRODUCTION_CSP);
  });
});
