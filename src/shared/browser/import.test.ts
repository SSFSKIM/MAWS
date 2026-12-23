import { describe, expect, it } from 'vitest';
import { CHROME_PROFILE_DIR, EXTENSION_ID, ImportedExtensionSchema, ImportReportSchema, isWalletExtension } from './import';
import { DONE_REPORT, PROBE_EXTENSION } from '../../../test/support/import-reports';

describe('the Chrome profile directory and extension id rules', () => {
  it('admits the profile directories Chrome names and refuses paths', () => {
    for (const dir of ['Default', 'Profile 1', 'Profile 12', 'Guest Profile', 'System_Profile.2'])
      expect(CHROME_PROFILE_DIR.test(dir), dir).toBe(true);
    for (const dir of ['../x', 'a/b', '', '.', '..', ' Default', '.hidden', 'a\\b', 'x'.repeat(65), 'Profile\n1'])
      expect(CHROME_PROFILE_DIR.test(dir), JSON.stringify(dir)).toBe(false);
  });

  it('takes an extension id as 32 letters a to p', () => {
    expect(EXTENSION_ID.test('nkbihfbeogaeaoehlefnkodbefgpgknn')).toBe(true);
    for (const id of ['nkbihfbeogaeaoehlefnkodbefgpgkn', 'nkbihfbeogaeaoehlefnkodbefgpgknnn', 'NKBIHFBEOGAEAOEHLEFNKODBEFGPGKNN', 'zkbihfbeogaeaoehlefnkodbefgpgknn', '../bihfbeogaeaoehlefnkodbefgpgknn'])
      expect(EXTENSION_ID.test(id), id).toBe(false);
  });
});

describe('wallet recognition (P-21: wallets start off)', () => {
  it('recognises a wallet by its listing’s id, or by the words of its name or description', () => {
    expect(isWalletExtension({ id: 'nkbihfbeogaeaoehlefnkodbefgpgknn', name: 'Something', description: null })).toBe(true); // MetaMask, by id alone
    const id = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    expect(isWalletExtension({ id, name: 'Probe Wallet', description: null })).toBe(true);
    expect(isWalletExtension({ id, name: 'Probe', description: 'A crypto wallet for testing' })).toBe(true);
    for (const name of ['MetaMask', 'Solana Wallets', 'web3 helper', 'Bitcoin ticker', 'DeFi dashboard', 'Dapps launcher', 'Ethereum tools', 'PHANTOM'])
      expect(isWalletExtension({ id, name, description: '' }), name).toBe(true);
  });

  it('leaves words that only contain a wallet word alone', () => {
    const id = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    for (const name of ['Wallpaper Changer', 'Cryptography notes', 'Google Translate', 'Walletless reader'])
      expect(isWalletExtension({ id, name, description: 'Changes your wallpaper' }), name).toBe(false);
  });
});

describe('the import shapes (E4b Interfaces)', () => {
  it('accepts an imported extension and refuses an extra key', () => {
    expect(ImportedExtensionSchema.parse(PROBE_EXTENSION)).toEqual(PROBE_EXTENSION);
    expect(ImportedExtensionSchema.safeParse({ ...PROBE_EXTENSION, status: 'copyFailed', error: 'EACCES', background: 'none' }).success).toBe(true);
    expect(ImportedExtensionSchema.safeParse({ ...PROBE_EXTENSION, path: '/x' }).success).toBe(false);
    expect(ImportedExtensionSchema.safeParse({ ...PROBE_EXTENSION, status: 'running' }).success).toBe(false);
    // Persisted in profiles.json: a permission a later Electron gains must not make an old record unreadable.
    expect(ImportedExtensionSchema.safeParse({ ...PROBE_EXTENSION, unsupportedPermissions: ['someFuturePermission'] }).success).toBe(true);
  });

  it('refuses a report whose partition is not the profile’s own', () => {
    expect(ImportReportSchema.safeParse({ ...DONE_REPORT, partition: 'persist:maws-browser' }).success).toBe(false);
    expect(ImportReportSchema.safeParse({ ...DONE_REPORT, partition: 'persist:maws-chrome-Profile 1' }).success).toBe(false);
  });
});
