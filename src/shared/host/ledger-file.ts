// The operation ledger's file (op-ledger.ts): how it is read, written and made anew. Apart from the ledger, since `mawsd`
// looks here whether one could write (RW11 H5) and its run path holds no org-protocol, which the ledger's rows need.
import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs';
import { join } from 'node:path';

/**
 * RW11 H5: throws where a ledger that is opened now as `dir/name` could not write: what its opening checks of the file,
 * an open for append, and a file written whole beside it as its compaction does. Nothing is written to the ledger, and
 * none is made. Asked by who doesn't own it, while its owner may be writing.
 */
export function tryLedger(dir: string, name: string): void {
  const path = join(dir, name);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (ledgerFile(path) !== null) fs.closeSync(fs.openSync(path, fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_NOFOLLOW));
  beside(path, ' '.repeat(4096), (temporary) => fs.unlinkSync(temporary)); // a block, so that a full disk can't take it into one that it has already
  syncDirectory(dir);
}

/** The ledger's file, or null where there is none; one that isn't a private regular file of this user is refused. */
export function ledgerFile(path: string): fs.Stats | null {
  const stat = lstatOrNull(path);
  if (stat !== null && (stat.isSymbolicLink() || !stat.isFile() || stat.uid !== process.getuid?.() || (stat.mode & 0o077) !== 0)) throw new Error('is not a private regular file of this user');
  return stat;
}

/** `text` in a new file beside `path`, fsynced and given to `then`; removed where either fails. */
export function beside(path: string, text: string, then: (temporary: string) => void): void {
  const temporary = `${path}.${randomBytes(6).toString('base64url')}.tmp`;
  try {
    writeAll(temporary, 'wx', text);
    then(temporary);
  } catch (error) {
    fs.rmSync(temporary, { force: true });
    throw error;
  }
}

export function lstatOrNull(path: string): fs.Stats | null {
  try {
    return fs.lstatSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

/** `text` written to `path` (opened with `flags`, created 0600) and fsynced before the file is closed. */
export function writeAll(path: string, flags: string, text: string): void {
  const fd = fs.openSync(path, flags, 0o600);
  try {
    const bytes = Buffer.from(text, 'utf8');
    let at = 0;
    while (at < bytes.length) at += fs.writeSync(fd, bytes, at, bytes.length - at);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

export function syncFile(path: string): void {
  const fd = fs.openSync(path, 'r');
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

export function syncDirectory(dir: string): void {
  const fd = fs.openSync(dir, 'r');
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}
