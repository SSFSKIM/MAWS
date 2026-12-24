// P3-HD M3a: the sealed OAuth store (./oauth-store.ts). Scratch directories and an injected sealer
// stand in for userData and Electron's safeStorage; no keychain is touched. A second store over the same directory is
// the relaunch.
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ConnectorOAuthGrant, ConnectorOAuthIdentity } from '@shared/connectors/oauth-types';
import { SEALED_FORMAT_V1, SEALED_FORMAT_V2, type ConnectorOAuthSealer } from '@shared/connectors/sealer';
import { fileKeyCustody } from './custody';
import { createConnectorOAuthStore } from './oauth-store';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const ACCESS = 'at-secret-5a1e';
const REFRESH = 'rt-secret-77c0';
const CLIENT_SECRET = 'cs-secret-91d2';

const identity = (patch: Partial<ConnectorOAuthIdentity> = {}): ConnectorOAuthIdentity => ({
  requestUrl: 'https://mcp.example.com/mcp?tenant=7', server: 'metrics', scope: 'user', configPath: '/home/o/.claude.json', entryPath: ['mcpServers', 'metrics'], ...patch,
});
const grant = (patch: Partial<ConnectorOAuthGrant> = {}): ConnectorOAuthGrant => ({
  issuer: 'https://auth.example.com',
  resource: 'https://mcp.example.com',
  redirectUri: 'http://127.0.0.1:53100/callback',
  authorizationServer: {
    issuer: 'https://auth.example.com', authorization_endpoint: 'https://auth.example.com/authorize', token_endpoint: 'https://auth.example.com/token',
    registration_endpoint: 'https://auth.example.com/register', revocation_endpoint: 'https://auth.example.com/revoke', response_types_supported: ['code'],
    code_challenge_methods_supported: ['S256'], grant_types_supported: ['authorization_code', 'refresh_token'], token_endpoint_auth_methods_supported: ['none'],
  },
  client: { client_id: 'client-1', client_secret: CLIENT_SECRET, client_secret_expires_at: 0, redirect_uris: ['http://127.0.0.1:53100/callback'], token_endpoint_auth_method: 'none' },
  tokens: { accessToken: ACCESS, refreshToken: REFRESH, tokenType: 'Bearer', grantedScope: 'metrics:read', expiresAt: 1_700_000_060_000, obtainedAt: 1_700_000_000_000 },
  ...patch,
});

// A reversible stand-in for safeStorage: the bytes on disk are not the plaintext. `gate` holds the next seal until released.
class FakeSealer implements ConnectorOAuthSealer {
  format = SEALED_FORMAT_V1;
  isAvailable = true;
  failOpen = false;
  private held: Promise<void>[] = [];
  holdNextSeal(): () => void {
    let release!: () => void;
    this.held.push(new Promise<void>((resolve) => { release = resolve; }));
    return release;
  }
  async available() { return this.isAvailable; }
  async seal(text: string) {
    const gate = this.held.shift();
    if (gate) await gate;
    if (!this.isAvailable) throw new Error('keychain denied');
    return Buffer.from(Buffer.from(text, 'utf8').map((byte) => byte ^ 0x5a));
  }
  async open(sealed: Buffer) {
    if (this.failOpen) throw new Error('decrypt failed');
    return { text: Buffer.from(sealed.map((byte) => byte ^ 0x5a)).toString('utf8'), reseal: false };
  }
}

let root: string;
let dir: string;
let sealer: FakeSealer;
const store = () => createConnectorOAuthStore({ directory: dir, sealer, now: () => 1_700_000_100_000 });
const mode = (path: string) => statSync(path).mode & 0o777;
const sealedFiles = () => readdirSync(dir).filter((name) => name.endsWith('.sealed'));

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'maws-oauth-store-'));
  dir = join(root, 'connectors', 'oauth');
  sealer = new FakeSealer();
});
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

describe('ConnectorOAuthStore', () => {
  it('a saved grant reads back whole after a relaunch, sealed on disk, owner-only', async () => {
    const origin = identity();
    const first = store();
    const saved = await first.save(first.claim(A), origin, grant());
    expect(saved).toMatchObject({ connectionId: A, savedAt: 1_700_000_100_000 });

    const relaunched = store();
    expect(await relaunched.read(A)).toEqual({ ...grant(), connectionId: A, identity: origin, savedAt: 1_700_000_100_000 });
    expect(sealedFiles()).toEqual([`${A}.sealed`]);
    const onDisk = readFileSync(join(dir, `${A}.sealed`), 'utf8');
    for (const secret of [ACCESS, REFRESH, CLIENT_SECRET, 'tenant=7', '.claude.json']) expect(onDisk).not.toContain(secret);
    expect(mode(dir)).toBe(0o700);
    expect(mode(join(dir, `${A}.sealed`))).toBe(0o600);
  });

  it('tightens a wider existing directory before writing into it', async () => {
    mkdirSync(dir, { recursive: true });
    chmodSync(dir, 0o755);
    const s = store();
    await s.save(s.claim(A), identity(), grant());
    expect(mode(dir)).toBe(0o700);
  });

  it('lists saved identities without any secret, and keeps exact identities apart', async () => {
    const s = store();
    await s.save(s.claim(A), identity(), grant());
    await s.save(s.claim(B), identity({ requestUrl: 'https://mcp.example.com/mcp?tenant=7/' }), grant({ tokens: { accessToken: 'x', tokenType: 'Bearer', obtainedAt: 1 } }));
    const listed = await store().list();
    expect(listed).toHaveLength(2);
    expect(listed).toContainEqual({ state: 'sealed', connectionId: A, identity: identity(), issuer: 'https://auth.example.com', resource: 'https://mcp.example.com', savedAt: 1_700_000_100_000, expiresAt: 1_700_000_060_000, refreshable: true });
    expect(listed).toContainEqual(expect.objectContaining({ connectionId: B, refreshable: false, identity: identity({ requestUrl: 'https://mcp.example.com/mcp?tenant=7/' }) }));
    for (const secret of [ACCESS, REFRESH, CLIENT_SECRET]) expect(JSON.stringify(listed)).not.toContain(secret);
  });

  it('fails closed when safeStorage is unavailable: no save, no read, never plaintext', async () => {
    sealer.isAvailable = false;
    const s = store();
    await expect(s.save(s.claim(A), identity(), grant())).rejects.toMatchObject({ code: 'unavailable' });
    expect(() => readdirSync(dir)).toThrow(); // nothing was created
    sealer.isAvailable = true;
    await s.save(s.claim(A), identity(), grant());
    sealer.isAvailable = false;
    await expect(store().list()).rejects.toMatchObject({ code: 'unavailable' });
    await expect(store().read(A)).rejects.toMatchObject({ code: 'unavailable' });
  });

  it('a record that does not decrypt or does not validate is unreadable, listed by id and still removable', async () => {
    const s = store();
    await s.save(s.claim(A), identity(), grant());
    sealer.failOpen = true;
    await expect(store().read(A)).rejects.toMatchObject({ code: 'unreadable' });
    expect(await store().list()).toEqual([{ state: 'unreadable', connectionId: A }]);
    expect(await store().remove(A)).toBe(true);
    expect(sealedFiles()).toEqual([]);

    sealer.failOpen = false;
    mkdirSync(dir, { recursive: true });
    const forged = Buffer.from(Buffer.from(JSON.stringify({ version: 1, connectionId: B, identity: identity() }), 'utf8').map((byte) => byte ^ 0x5a));
    writeFileSync(join(dir, `${B}.sealed`), `maws-connector-oauth/1\n${forged.toString('base64')}\n`, { mode: 0o600 });
    await expect(store().read(B)).rejects.toMatchObject({ code: 'unreadable' });
  });

  it('a record whose sealed id differs from its file name is unreadable', async () => {
    const s = store();
    await s.save(s.claim(A), identity(), grant());
    const text = readFileSync(join(dir, `${A}.sealed`));
    writeFileSync(join(dir, `${B}.sealed`), text, { mode: 0o600 });
    await expect(store().read(B)).rejects.toMatchObject({ code: 'unreadable' });
  });

  it("lists its own records sealed and another sealer's unreadable, side by side", async () => {
    const s = store();
    await s.save(s.claim(A), identity(), grant());
    writeFileSync(join(dir, `${B}.sealed`), `maws-connector-oauth/0\n${Buffer.from('older').toString('base64')}\n`, { mode: 0o600 });
    const listed = await store().list();
    expect(listed).toEqual(expect.arrayContaining([expect.objectContaining({ state: 'sealed', connectionId: A }), { state: 'unreadable', connectionId: B }]));
    expect(listed).toHaveLength(2);
    sealer.isAvailable = false; // one record of its own is enough to need the sealer: fails closed as before
    await expect(store().list()).rejects.toMatchObject({ code: 'unavailable' });
  });

  it('a save still encrypting when its connection is removed never lands (no resurrection)', async () => {
    const s = store();
    const claim = s.claim(A);
    const release = sealer.holdNextSeal();
    const late = s.save(claim, identity(), grant());
    const removed = s.remove(A); // Disconnect while the save waits on safeStorage
    release();
    await expect(late).rejects.toMatchObject({ code: 'stale' });
    expect(await removed).toBe(false);
    expect(sealedFiles()).toEqual([]);
    expect(await store().read(A)).toBeNull();
  });

  it('refuses a malformed connection id rather than naming a path with it', async () => {
    const s = store();
    expect(() => s.claim('../escape')).toThrow();
    await expect(s.read('../escape')).rejects.toThrow();
  });
});

// P5 O4 M1: the store over the machine's file key (./custody.ts, Interfaces §A); the backup exclusion is a fake.
describe('the store over the file key', () => {
  const fileKeyStore = () => createConnectorOAuthStore({ directory: dir, sealer: fileKeyCustody(dir, { excludeFromBackup: async () => true }), now: () => 1_700_000_100_000 });

  it('writes format 2 and reads the record back after a relaunch', async () => {
    const first = fileKeyStore();
    await first.save(first.claim(A), identity(), grant());
    expect(readFileSync(join(dir, `${A}.sealed`), 'utf8').split('\n')[0]).toBe(SEALED_FORMAT_V2);
    expect(await fileKeyStore().read(A)).toEqual({ ...grant(), connectionId: A, identity: identity(), savedAt: 1_700_000_100_000 });
  });
});

// P5 O4 M2 (Interfaces §B, D23): the adoption's commit. A format 1 file the Electron-shaped fake wrote is re-sealed
// under the file key and replaces the file only while it is still that format 1 file nobody forgot or saved over.
describe('the adoption of a format 1 record', () => {
  const fileKeyStore = () => createConnectorOAuthStore({ directory: dir, sealer: fileKeyCustody(dir, { excludeFromBackup: async () => true }), now: () => 1_700_000_200_000 });
  const opened = { ...grant(), connectionId: A, identity: identity(), savedAt: 1_700_000_100_000 };
  const plantLegacy = async () => {
    const legacy = store(); // format 1
    await legacy.save(legacy.claim(A), identity(), grant());
  };

  it('answers present when the file is no longer format 1, and leaves it', async () => {
    const s = fileKeyStore();
    await s.save(s.claim(A), identity(), grant({ issuer: 'https://newer.example.com' }));
    const fresh = fileKeyStore(); // another process's save: no commit in this one
    expect(await fresh.adoptSealed(fresh.claim(A), await fresh.sealText(opened), SEALED_FORMAT_V1)).toBe('present');
    expect((await fileKeyStore().read(A))?.issuer).toBe('https://newer.example.com');
  });

  it('answers stale after a save in this process since the claim, and keeps the save', async () => {
    await plantLegacy();
    const s = fileKeyStore();
    const claim = s.claim(A);
    await s.save(s.claim(A), identity(), grant({ issuer: 'https://newer.example.com' }));
    expect(await s.adoptSealed(claim, await s.sealText(opened), SEALED_FORMAT_V1)).toBe('stale');
    expect((await s.read(A))?.issuer).toBe('https://newer.example.com');
  });
});
