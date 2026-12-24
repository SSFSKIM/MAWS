// The Keychain custody the OAuth fixture's scene-side support keeps of an engine's sign-in (e2e/support/connector-oauth.ts).
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { engineApiKeyService, engineKeychainCustody, engineKeychainService } from '../../e2e/support/connector-oauth';

// P4-AGG M1: the Keychain custody of an engine's sign-in (the spec's acceptance 9, fact 2): the items the engine's
// secure storage names for a scratch CLAUDE_CONFIG_DIR, named exactly, required absent before, deleted by that exact
// name only after every engine is gone, and verified gone. A fake `security` stands in for the Keychain here.
// fixB: two of the keychain conditions the Mac lane runs under (the mini's login keychain holds the owner's real
// credential): (a) only names derived from the run's own scratch directory are ever deleted, never the bare one;
// (b) nothing reads an item that existed before the run (existence lookups of the run's own names alone, no password
// or attribute printed).
describe('the engine Keychain custody', () => {
  const ROOT = '/tmp/maws-e2e-abc';
  const CONFIG = `${ROOT}/claude-config`;
  const HASH = createHash('sha256').update(CONFIG.normalize('NFC')).digest('hex').slice(0, 8);
  const SERVICE = `Claude Code-credentials-${HASH}`;
  const API_KEY = `Claude Code-${HASH}`;
  const ENV = { CLAUDE_CONFIG_DIR: CONFIG };
  const OWNER = 'Claude Code-credentials';
  // A Keychain of service names; `security` exits 0 when it finds (or deletes) the exact name, 44 when it does not.
  function keychain(present: string[]) {
    const items = new Set(present);
    const calls: string[][] = [];
    const security = (args: readonly string[]) => {
      calls.push([...args]);
      const [verb, flag, service] = args;
      if (flag !== '-s' || args.length !== 3) throw new Error(`unexpected security call: ${args.join(' ')}`);
      if (verb === 'find-generic-password') return items.has(service!) ? 0 : 44;
      if (verb === 'delete-generic-password') return items.delete(service!) ? 0 : 44;
      throw new Error(`unexpected security verb: ${verb}`);
    };
    return { items, calls, security };
  }
  const custodyOf = (k: { security: (args: readonly string[]) => number }, over: Partial<Parameters<typeof engineKeychainCustody>[1]> = {}) =>
    engineKeychainCustody(CONFIG, { scratchRoot: ROOT, engineEnv: ENV, security: k.security, alive: () => false, promptPending: () => false, ...over });

  it('names the items the engine derives from the configuration directory as given, NFC', () => {
    expect(engineKeychainService(CONFIG)).toBe(SERVICE);
    expect(engineApiKeyService(CONFIG)).toBe(API_KEY);
    expect(engineKeychainService('/tmp/café')).toBe(engineKeychainService('/tmp/café'));
  });

  it('refuses an engine environment under which the engine would name another item', () => {
    expect(() => engineKeychainService(CONFIG, { CLAUDE_SECURESTORAGE_CONFIG_DIR: '/elsewhere' })).toThrow(/CLAUDE_SECURESTORAGE_CONFIG_DIR/);
    expect(() => engineKeychainService(CONFIG, { CLAUDE_CODE_CUSTOM_OAUTH_URL: 'https://claude.fedstart.com' })).toThrow(/CLAUDE_CODE_CUSTOM_OAUTH_URL/);
    expect(() => engineKeychainService('')).toThrow(/configuration directory/);
    const k = keychain([]);
    expect(() => custodyOf(k, { engineEnv: { CLAUDE_CONFIG_DIR: CONFIG, CLAUDE_SECURESTORAGE_CONFIG_DIR: '' } })).toThrow(/CLAUDE_SECURESTORAGE_CONFIG_DIR/);
    expect(() => custodyOf(k, { engineEnv: {} })).toThrow(/CLAUDE_CONFIG_DIR=\(unset/); // the engine would use ~/.claude: the owner's item
    expect(() => custodyOf(k, { engineEnv: { CLAUDE_CONFIG_DIR: `${ROOT}/other` } })).toThrow(/not the scratch/);
    expect(k.calls).toEqual([]);
  });

  it('(a) takes custody only of a directory inside the run’s own scratch, never the owner’s configuration', () => {
    const k = keychain([]);
    expect(() => custodyOf(k, { scratchRoot: '/tmp/maws-e2e-other' })).toThrow(/not inside the run's scratch/);
    expect(() => custodyOf(k, { scratchRoot: CONFIG })).toThrow(/not inside the run's scratch/); // the root itself
    const home = homedir();
    expect(() => engineKeychainCustody(join(home, '.claude'), { scratchRoot: home, engineEnv: { CLAUDE_CONFIG_DIR: join(home, '.claude') }, security: k.security, promptPending: () => false })).toThrow(/owner's configuration/);
    expect(k.calls).toEqual([]);
  });

  it('(a)(b) names to security only its own derived items, by -s alone: never the bare owner item, never -w or -g', () => {
    const k = keychain([OWNER, 'Claude Code-credentials-00000000']);
    const custody = custodyOf(k);
    custody.claim();
    k.items.add(SERVICE); // the engine signed in
    custody.release({ enginePids: [] });
    expect(k.items.has(OWNER)).toBe(true);
    expect(k.calls.length).toBeGreaterThan(0);
    for (const args of k.calls) {
      expect(args).toHaveLength(3);
      expect(['find-generic-password', 'delete-generic-password']).toContain(args[0]);
      expect(args[1]).toBe('-s');
      expect([SERVICE, API_KEY]).toContain(args[2]);
    }
    expect(k.calls.filter((args) => args[0] === 'delete-generic-password').map((args) => args[2])).toEqual([SERVICE]);
  });

  it('(b) claims only when every item the engine would read is absent, so the engine never reads one from before the run', () => {
    for (const before of [SERVICE, API_KEY]) {
      const taken = keychain([before]);
      expect(() => custodyOf(taken).claim()).toThrow(/exists before the run/);
      expect(taken.items.has(before)).toBe(true);
      expect(taken.calls.filter((args) => args[0] === 'delete-generic-password')).toEqual([]);
    }
    const free = keychain([OWNER, 'Claude Code-credentials-00000000']);
    const custody = custodyOf(free);
    custody.claim();
    expect(custody.service).toBe(SERVICE);
    expect(custody.services).toEqual([SERVICE, API_KEY]);
    expect(free.calls).toEqual([['find-generic-password', '-s', SERVICE], ['find-generic-password', '-s', API_KEY]]);
  });

  // Fail closed: only `security`'s item-not-found status (44) means absent; any other lookup failure establishes nothing.
  it('refuses a claim when the lookup fails other than by not finding the item', () => {
    const custody = custodyOf({ security: (args) => (args[0] === 'find-generic-password' ? 51 : 0) });
    expect(() => custody.claim()).toThrow(/could not look up the Keychain item .* \(security exited 51\)/);
    expect(() => custody.release({ enginePids: [] })).toThrow(/never claimed/);
  });
});
