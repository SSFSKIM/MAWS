// A channel entry's id as it leaves the endpoint (P5 O8 M7b fix wave, R5): an opaque cursor sealed under a key of the
// endpoint's own state, never the journal's table-wide id, so a member learns neither the gaps between entries nor
// whether an id they never saw exists. The same entry always seals to the same cursor (a device dedupes by it, across
// restarts), and a cursor opens only for the project it was sealed in.
import { createCipheriv, createHmac } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { sheetSrc, type HostEntry } from '@shared/ipc/schema/channel';
import { ChannelCursors } from '../../src/endpoint/channel-cursors';

/** A token sealed as ChannelCursors seals one, of any plaintext, under the key kept in `state` (a form it no longer seals). */
function sealedAs(state: string, project: string, text: string): string {
  const key = Buffer.from(readFileSync(join(state, 'cursor-key'), 'utf8').trim(), 'base64');
  const plain = Buffer.from(text, 'utf8');
  const nonce = createHmac('sha256', key.subarray(32)).update(project, 'utf8').update(Buffer.of(0)).update(plain).digest().subarray(0, 12);
  const cipher = createCipheriv('aes-256-gcm', key.subarray(0, 32), nonce);
  cipher.setAAD(Buffer.from(project, 'utf8'));
  const sealed = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([nonce, sealed, cipher.getAuthTag()]).toString('base64url');
}

const dirs: string[] = [];
const dir = () => {
  const path = mkdtempSync(join(tmpdir(), 'channel-cursors-'));
  dirs.push(path);
  return path;
};
afterEach(() => {
  for (const path of dirs.splice(0)) rmSync(path, { recursive: true, force: true });
});

const entry = (id: string, fields: Partial<HostEntry> = {}): HostEntry => ({
  id,
  project: 'proj-1',
  appSessionId: 'app-1' as never,
  engineSessionId: 'eng-1' as never,
  lane: 'B',
  kind: 'message',
  text: 'hello',
  at: '2026-11-06T10:00:00.000Z',
  src: `proj-1/lane-b/app-1/${id}`,
  ...fields,
});

describe('channel cursors', () => {
  it('seals an entry’s id into an opaque cursor that opens back to the id and its session, for its own project alone', () => {
    const cursors = new ChannelCursors(dir);
    const cursor = cursors.seal(entry('41'));
    expect(cursor).toMatch(/^[A-Za-z0-9_-]{40,}$/);
    expect(Buffer.from(cursor, 'base64url').toString('latin1')).not.toContain('41\nB\napp-1');
    expect(cursors.open(cursor, 'proj-1')).toEqual({ id: '41', lane: 'B', session: 'app-1' });
    expect(cursors.seal(entry('7', { lane: 'A', appSessionId: null, engineSessionId: 'la-2' as never }))).not.toBe(cursor);
    expect(cursors.open(cursors.seal(entry('7', { lane: 'A', appSessionId: null, engineSessionId: 'la-2' as never })), 'proj-1')).toEqual({ id: '7', lane: 'A', session: 'la-2' });
    expect(cursors.open(cursor, 'proj-2')).toBeNull();
  });

  it('seals one entry to one cursor, under a key kept 0600 in the endpoint’s state across restarts', () => {
    const state = dir();
    const first = new ChannelCursors(() => state).seal(entry('41'));
    expect(new ChannelCursors(() => state).seal(entry('41'))).toBe(first);
    expect(statSync(join(state, 'cursor-key')).mode & 0o777).toBe(0o600);
    // Another endpoint's key: its cursors open nothing here.
    expect(new ChannelCursors(dir).open(first, 'proj-1')).toBeNull();
  });

  it('tells nothing of the id by its length: every id is sealed at twenty digits', () => {
    const cursors = new ChannelCursors(dir);
    const lengths = ['7', '41', '123456', '9007199254740991'].map((id) => cursors.seal(entry(id)).length);
    expect(new Set(lengths).size).toBe(1);
    expect(cursors.open(cursors.seal(entry('7')), 'proj-1')).toEqual({ id: '7', lane: 'B', session: 'app-1' });
  });

  // The question sheet's C7: a sheet entry is ranked by its pair's session, so a `before` naming one must carry it
  it('seals a sheet entry’s pair session in a sheet cursor’s own form, and opens a cursor of three fields as before', () => {
    const cursors = new ChannelCursors(dir);
    const S = '55555555-5555-4555-8555-555555555555';
    const sheet = entry('9', { lane: 'A', appSessionId: null, engineSessionId: 'eng-w' as never, src: sheetSrc('proj-1', S, 'q1', 'answered') });
    expect(cursors.open(cursors.seal(sheet), 'proj-1')).toEqual({ id: '9', lane: 'A', session: 'eng-w', sheet: S });
    expect(cursors.open(cursors.seal({ ...sheet, src: 'proj-1/mini/9' }), 'proj-1')).toEqual({ id: '9', lane: 'A', session: 'eng-w' });
    expect(cursors.open(cursors.seal(entry('41')), 'proj-1')).toEqual({ id: '41', lane: 'B', session: 'app-1' });
  });

  // The high review's finding 6: a session id may hold a newline (the host schema's and RL10's), so a cursor of three
  // fields is read as exactly three, and a sheet entry's as its own form
  it('reads a token of three fields as exactly three, so one sealed before whose session held a newline names no sheet; a sheet entry’s session may hold one', () => {
    const state = dir();
    const cursors = new ChannelCursors(() => state);
    const S = '55555555-5555-4555-8555-555555555555';
    cursors.seal(entry('1')); // the key made
    // a token as a cursor of three fields was sealed before for a session holding a newline: it reads as four, and opens to nothing
    expect(cursors.open(sealedAs(state, 'proj-1', `${'7'.padStart(20, '0')}\nA\neng\n${S}`), 'proj-1')).toBeNull();
    expect(cursors.open(sealedAs(state, 'proj-1', `${'7'.padStart(20, '0')}\nA\neng-7`), 'proj-1')).toEqual({ id: '7', lane: 'A', session: 'eng-7' });
    const sheet = entry('8', { lane: 'A', appSessionId: null, engineSessionId: 'eng\nw' as never, src: sheetSrc('proj-1', S, 'q1', 'question') });
    expect(cursors.open(cursors.seal(sheet), 'proj-1')).toEqual({ id: '8', lane: 'A', session: 'eng\nw', sheet: S });
  });

  // The second high review's finding 6: a cursor sealed now for an entry whose session holds a newline opens again
  it('seals an entry whose session holds a newline in a form that opens again, and still reads no token of three fields that holds one', () => {
    const cursors = new ChannelCursors(dir);
    const odd = entry('9', { lane: 'B', appSessionId: 'app\none' as never, src: 'proj-1/lane-b/app/9' });
    expect(cursors.open(cursors.seal(odd), 'proj-1')).toEqual({ id: '9', lane: 'B', session: 'app\none' });
  });

  // The third high review: the bound `open` holds a token to is what `seal` can make, a session id of 512 characters at
  // its longest escaped
  it('opens a cursor for a session id whose escaped form runs past the old bound', () => {
    const cursors = new ChannelCursors(dir);
    const S = '55555555-5555-4555-8555-555555555555';
    const newlines = entry('9', { lane: 'B', appSessionId: '\n'.repeat(400) as never, src: sheetSrc('proj-1', S, 'q1', 'question') });
    expect(cursors.seal(newlines).length).toBeGreaterThan(1024);
    expect(cursors.open(cursors.seal(newlines), 'proj-1')).toEqual({ id: '9', lane: 'B', session: '\n'.repeat(400), sheet: S });
    const controls = entry('10', { lane: 'A', appSessionId: null, engineSessionId: '\u0001'.repeat(512) as never, src: 'proj-1/mini/10' });
    expect(cursors.open(cursors.seal(controls), 'proj-1')).toEqual({ id: '10', lane: 'A', session: '\u0001'.repeat(512) });
  });

  it('opens nothing it did not seal: an id, a tampered cursor, a truncated one, garbage', () => {
    const cursors = new ChannelCursors(dir);
    const cursor = cursors.seal(entry('41'));
    const flipped = `${cursor.slice(0, 20)}${cursor[20] === 'A' ? 'B' : 'A'}${cursor.slice(21)}`;
    for (const token of ['41', flipped, cursor.slice(0, -4), '', 'not a cursor!', 'A'.repeat(4096)]) expect(cursors.open(token, 'proj-1'), token.slice(0, 40)).toBeNull();
  });
});
