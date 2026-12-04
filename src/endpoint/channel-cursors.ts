// A channel entry's id as it leaves the endpoint (P5 O8 M7b fix wave, R5): the journal's id is table-wide (an SQLite row
// id across every project), so handed out as it is it shows the gaps other projects' and hidden sessions' entries leave,
// and a `before` naming any id is an oracle for whether that entry exists. Every entry a member is given (history's,
// the feed's) carries an opaque cursor instead, which `channel.history` takes back as its `before`.
//
// A cursor is sealed deterministically (SIV): its nonce is an HMAC-SHA256 of the project and the plaintext under one half
// of the key, and the plaintext (the journal id zero-padded to ID_DIGITS, so a cursor's length tells nothing of it; the
// entry's lane and its session's id) is sealed with AES-256-GCM
// under the other half, the project as associated data. The same entry always seals to the same cursor, so a device
// dedupes the feed's entries against history's by it, across restarts; a cursor opens only for its own project, and
// nothing the endpoint did not seal opens at all. The session it carries lets a `before` be ranked (a member pages only
// from an entry they view) without a read of the journal. A sheet entry's carries its pair's session too, since a sheet
// entry is ranked by its pair (the question sheet's C7, channel-view.ts), and so does an entry whose session id holds a
// newline (the host schema and RL10 allow one), in a form of its own: FORM first (no journal id's twenty digits), then the
// id, the lane, and a JSON array of the session (and the pair's session), so no session id can make one form read as the
// other. Every other entry's is exactly three fields, as it always was, and a token of three fields whose session would
// hold a newline (more fields) opens to nothing; each sheet entry's cursor changed once with its form.
//
// The key is 64 random bytes, `cursor-key` in the endpoint's state (its `channel/` subdirectory, 0600), made at the first
// seal and kept: never in the journal, which the machine's other readers hold.
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { sheetOfSrc, type HostEntry } from '@shared/ipc/schema/channel';
import { isSheetSession } from '@shared/sheet/model';
import { readPrivateText, writeAtomic } from './state/files';

/**
 * What a cursor names: its entry's journal id, and the entry's lane and session (lane A's engine session, lane B's app
 * session); and a sheet entry's pair session (`sheet`, its src's).
 */
export type CursorAt = { id: string; lane: 'A' | 'B'; session: string; sheet?: string };

const KEY_FILE = 'cursor-key';
/** The first line of a cursor in the question sheet's C7 form (a sheet entry's, or one whose session holds a newline): its name and version. */
const FORM = 'c2';
/** A journal id's digits as sealed: an SQLite row id (a signed 64-bit integer) has at most 19. */
const ID_DIGITS = 20;
const NONCE = 12;
const TAG = 16;
/** The longest session id a cursor carries whole (the endpoint's ids: `isId`), in UTF-16 units. */
const SESSION_MAX = 512;
/**
 * The longest token `seal` makes, so `open` refuses only a longer one: FORM's plaintext at its longest (the form's line,
 * the id, the lane, and a JSON array of a session id whose every unit escapes to six bytes, `\uXXXX`, and a sheet session's
 * 36), past the legacy form's longest (a session id of three-byte units); sealed with its nonce and tag, in base64url.
 */
const PLAIN_MAX = Math.max(ID_DIGITS + 1 + 1 + 1 + 3 * SESSION_MAX, FORM.length + 1 + ID_DIGITS + 1 + 1 + 1 + `["","${'0'.repeat(36)}"]`.length + 6 * SESSION_MAX);
const CURSOR_MAX = Math.ceil(((NONCE + PLAIN_MAX + TAG) * 4) / 3);

export class ChannelCursors {
  readonly #dir: () => string;
  #key: { seal: Buffer; nonce: Buffer } | null = null;

  /** `dir`: the endpoint's state subdirectory the key is kept in (throws while there is none). */
  constructor(dir: () => string) {
    this.#dir = dir;
  }

  /** `entry`'s cursor. */
  seal(entry: HostEntry): string {
    const session = (entry.lane === 'A' ? entry.engineSessionId : entry.appSessionId) ?? '';
    const pair = sheetOfSrc(entry.src)?.engineSessionId;
    const sheet = pair !== undefined && isSheetSession(pair) ? pair : undefined; // any other's row is nobody's: no cursor of it is given
    const id = entry.id.padStart(ID_DIGITS, '0');
    const plain = Buffer.from(sheet === undefined && !session.includes('\n') ? `${id}\n${entry.lane}\n${session}` : `${FORM}\n${id}\n${entry.lane}\n${JSON.stringify(sheet === undefined ? [session] : [session, sheet])}`, 'utf8');
    const key = this.#keys();
    const nonce = this.#nonce(key, entry.project, plain);
    const cipher = createCipheriv('aes-256-gcm', key.seal, nonce);
    cipher.setAAD(Buffer.from(entry.project, 'utf8'));
    const sealed = Buffer.concat([cipher.update(plain), cipher.final()]);
    return Buffer.concat([nonce, sealed, cipher.getAuthTag()]).toString('base64url');
  }

  /** What `cursor` names, when this endpoint sealed it for `project`; else null. */
  open(cursor: string, project: string): CursorAt | null {
    if (cursor.length > CURSOR_MAX || !/^[A-Za-z0-9_-]+$/.test(cursor)) return null;
    const bytes = Buffer.from(cursor, 'base64url');
    if (bytes.length <= NONCE + TAG) return null;
    const key = this.#keys();
    const nonce = bytes.subarray(0, NONCE);
    let plain: Buffer;
    try {
      const decipher = createDecipheriv('aes-256-gcm', key.seal, nonce);
      decipher.setAAD(Buffer.from(project, 'utf8'));
      decipher.setAuthTag(bytes.subarray(bytes.length - TAG));
      plain = Buffer.concat([decipher.update(bytes.subarray(NONCE, bytes.length - TAG)), decipher.final()]);
    } catch {
      return null;
    }
    if (!this.#nonce(key, project, plain).equals(nonce)) return null;
    const fields = plain.toString('utf8').split('\n');
    const formed = fields[0] === FORM;
    const [padded, lane, session] = formed ? fields.slice(1) : fields;
    if (fields.length !== (formed ? 4 : 3) || (lane !== 'A' && lane !== 'B') || padded === undefined || !new RegExp(`^[0-9]{${ID_DIGITS}}$`).test(padded) || session === undefined) return null;
    const id = padded.replace(/^0+(?=[0-9])/, '');
    if (!formed) return { id, lane, session };
    const sessions = sessionsOf(session);
    if (sessions === null) return null;
    return sessions.length === 1 ? { id, lane, session: sessions[0] } : { id, lane, session: sessions[0], sheet: sessions[1] };
  }

  #nonce(key: { nonce: Buffer }, project: string, plain: Buffer): Buffer {
    return createHmac('sha256', key.nonce).update(project, 'utf8').update(Buffer.of(0)).update(plain).digest().subarray(0, NONCE);
  }

  #keys(): { seal: Buffer; nonce: Buffer } {
    if (this.#key !== null) return this.#key;
    const dir = this.#dir();
    let text = readPrivateText(join(dir, KEY_FILE));
    if (text === null) {
      text = randomBytes(64).toString('base64');
      writeAtomic(dir, KEY_FILE, text);
    }
    const bytes = Buffer.from(text.trim(), 'base64');
    if (bytes.length !== 64) throw new Error(`the channel's cursor key (${join(dir, KEY_FILE)}) is not 64 bytes`);
    this.#key = { seal: bytes.subarray(0, 32), nonce: bytes.subarray(32) };
    return this.#key;
  }
}

// A FORM cursor's last field: its entry's session, and a sheet entry's pair's, as a JSON array of strings; null for anything else.
function sessionsOf(text: string): [string] | [string, string] | null {
  try {
    const value: unknown = JSON.parse(text);
    if (!Array.isArray(value) || !value.every((part): part is string => typeof part === 'string')) return null;
    return value.length === 1 ? [value[0]] : value.length === 2 ? [value[0], value[1]] : null;
  } catch {
    return null;
  }
}
