// fixB keychain conditions (a)(b), pinned at the places the e2e reaches the login keychain from (on the Mac lane, the one
// holding the owner's real credential): the one `security` caller is the custody (e2e/support/connector-oauth.ts), and no
// spec names the owner's own item.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO = join(__dirname, '../..');
const read = (path: string) => readFileSync(join(REPO, path), 'utf8');
const e2eFiles = () => [...readdirSync(join(REPO, 'e2e')).filter((f) => f.endsWith('.ts')).map((f) => `e2e/${f}`), ...readdirSync(join(REPO, 'e2e/support')).filter((f) => /\.(ts|mts|mjs)$/.test(f)).map((f) => `e2e/support/${f}`)];

describe('the discover e2e’s keychain reach', () => {
  it('(a)(b) has one security caller, the custody, which never prints a password or attributes', () => {
    const callers = e2eFiles().filter((f) => /\/usr\/bin\/security|['"`]security['"`]\s*,/.test(read(f)));
    expect(callers).toEqual(['e2e/support/connector-oauth.ts']);
    for (const f of e2eFiles()) expect(read(f), f).not.toMatch(/generic-password['"`][^\n]*['"`]-[wg]['"`]/);
  });

  it('(a) names no bare owner item to delete anywhere in the e2e', () => {
    for (const f of e2eFiles()) expect(read(f), f).not.toMatch(/['"`]Claude Code-credentials['"`]/);
  });
});
