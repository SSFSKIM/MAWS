// MAWS #1021: mawsd aborted in a WebCrypto AES job. Node before 24.23.0 took the errors an unrelated, earlier operation
// had left in the thread's OpenSSL queue for the job's own, and asserted there were none (`errors->Empty()`,
// crypto_cipher.h; nodejs/node#66237 is the fix), so a job that had succeeded ended the process. The pinned Electron, as
// Node, must live through it, launched as a daemon is. A refused scrypt stands in for whatever left the error in mawsd,
// which is not known: its parameter check fails before any work, throws, and leaves its error in the queue. A child
// process, so an abort fails this case and not the runner.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NO_MEMORY_POOL } from './launch-flags';

const REPO_ROOT = resolve(__dirname, '..', '..', '..');

const SCRIPT = `
const { scryptSync } = require('node:crypto');
const { subtle } = globalThis.crypto;
const refused = () => {
  try { scryptSync('password', 'salt', 64, { N: 2 ** 17 }); } catch (error) { return error.code; }
};
(async () => {
  const key = await subtle.importKey('raw', new Uint8Array(32), 'AES-GCM', false, ['encrypt', 'decrypt']);
  const algorithm = { name: 'AES-GCM', iv: new Uint8Array(12) };
  const before = [refused()];
  const sealed = await subtle.encrypt(algorithm, key, Buffer.from('a frame'));
  before.push(refused());
  const opened = await subtle.decrypt(algorithm, key, sealed);
  console.log(JSON.stringify({ before, opened: Buffer.from(opened).toString() }));
})();
`;

// macOS: the Mac's daemons run the Electron binary as Node; on Linux they run the plain Node packaging/mawsd/node.json pins
describe.skipIf(process.platform !== 'darwin')('an AES job on the pinned Electron as Node', () => {
  it('succeeds with an earlier operation’s error left in the OpenSSL queue', () => {
    const electron = join(REPO_ROOT, 'node_modules', 'electron', 'dist', readFileSync(join(REPO_ROOT, 'node_modules', 'electron', 'path.txt'), 'utf8').trim());
    const ran = spawnSync(electron, ['--disable-sigusr1', NO_MEMORY_POOL, '-e', SCRIPT], { env: { ELECTRON_RUN_AS_NODE: '1', PATH: process.env.PATH ?? '/usr/bin:/bin' }, encoding: 'utf8', timeout: 20_000 });
    expect(ran.stderr).toBe('');
    expect({ status: ran.status, signal: ran.signal }).toEqual({ status: 0, signal: null });
    const refused = 'ERR_CRYPTO_INVALID_SCRYPT_PARAMS';
    expect(JSON.parse(ran.stdout)).toEqual({ before: [refused, refused], opened: 'a frame' });
  });
});
