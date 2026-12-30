// RL2's channel messages as each side reads the other's: what `readMessage` refuses as malformed.
import { describe, expect, it } from 'vitest';
import { readMessage } from '../src/messages.ts';

const OP = 'op-0000000000000001';

// P5 O7 M4: a call may name the session a path-class read is made from (`rl2.call-session`), and a `sub` may name a feed
// (`rl2.feeds`): `checkout` with its session, `attention` with none, each with an `(epoch, seq)` cursor and no view.
describe('call.session and sub.feed', () => {
  const call = (fields: Record<string, unknown> = {}) => ({ t: 'call', id: 'c1', name: 'git.status', input: { directory: '/w' }, ...fields });
  const sub = (fields: Record<string, unknown>) => ({ t: 'sub', sub: 's1', cursor: null, credit: 1024, ...fields });
  const B = { lane: 'B', id: 'app-1' };

  it('a first answer requires a light subscription; a build binds its resume only', () => {
    const first = { session: B, light: true, first: true };
    expect(readMessage('device', sub(first)).kind).toBe('message');
    expect(readMessage('device', sub({ ...first, build: 'b' })).kind).toBe('message');
    for (const fields of [{ session: B, first: true }, { feed: 'attention', first: true }, { session: B, light: true, build: 'b' }, { ...first, build: '' }]) {
      expect(readMessage('device', sub(fields)).kind).toBe('malformed');
    }
  });

  it('reads a call with or without a session, and refuses one whose session is no session reference', () => {
    expect(readMessage('device', call()).kind).toBe('message');
    expect(readMessage('device', call({ session: B })).kind).toBe('message');
    for (const session of [null, 'app-1', { lane: 'C', id: 'x' }, { lane: 'B', id: '' }]) expect(readMessage('device', call({ session })).kind).toBe('malformed');
  });

  // P5 O8 M7b (`rl2.channel`, RL2 1.12): the machine's `channel` feed names the project whose to-human entries it carries,
  // and no session; no other feed names a project
  it('reads a channel feed with its project, and refuses one with none, with a session or a view, and a project on any other feed', () => {
    expect(readMessage('device', sub({ feed: 'channel', project: 'proj-1' })).kind).toBe('message');
    expect(readMessage('device', sub({ feed: 'channel', project: 'proj-1', cursor: { epoch: 'channel:boot', seq: 3 } })).kind).toBe('message');
    for (const project of [undefined, '', 7, 'p'.repeat(513)]) expect(readMessage('device', sub({ feed: 'channel', ...(project === undefined ? {} : { project }) })).kind).toBe('malformed');
    expect(readMessage('device', sub({ feed: 'channel', project: 'proj-1', session: B })).kind).toBe('malformed');
    expect(readMessage('device', sub({ feed: 'channel', project: 'proj-1', view: 'full' })).kind).toBe('malformed');
    expect(readMessage('device', sub({ feed: 'attention', project: 'proj-1' })).kind).toBe('malformed');
    expect(readMessage('device', sub({ feed: 'checkout', session: B, project: 'proj-1' })).kind).toBe('malformed');
    expect(readMessage('device', sub({ session: B, project: 'proj-1' })).kind).toBe('malformed');
  });

  it('refuses a feed it does not name, a checkout feed with no session, an attention feed with one, a feed with a view or an idx', () => {
    expect(readMessage('device', sub({ feed: 'git', session: B })).kind).toBe('malformed');
    expect(readMessage('device', sub({ feed: 'checkout' })).kind).toBe('malformed');
    expect(readMessage('device', sub({ feed: 'attention', session: B })).kind).toBe('malformed');
    expect(readMessage('device', sub({ feed: 'checkout', session: B, view: 'full' })).kind).toBe('malformed');
    expect(readMessage('device', sub({ feed: 'checkout', session: B, cursor: { epoch: 'e', seq: 1, idx: 0 } })).kind).toBe('malformed');
  });
});

// 2026-11-06 (`rl2.agent-scope`, RL2 1.11): a lane A session's `full` stream may name one subagent's transcript
// (`agentId`, as sminos spells an agent id) in place of the main one; nothing else names an agent.
describe('sub.agentId', () => {
  const sub = (fields: Record<string, unknown>) => ({ t: 'sub', sub: 's1', cursor: null, credit: 1024, ...fields });
  const A = { lane: 'A', id: 'la-1' };

  it('reads a lane A stream naming a subagent, with or without its view, from a snapshot or an (epoch, seq) cursor', () => {
    expect(readMessage('device', sub({ session: A, agentId: 'ab5e2e00000000001' })).kind).toBe('message');
    expect(readMessage('device', sub({ session: A, view: 'full', agentId: 'a_b-1', cursor: { epoch: 'up-1', seq: 4 } })).kind).toBe('message');
    expect(readMessage('device', sub({ session: A, agentId: 'x'.repeat(128) })).kind).toBe('message');
  });

  it('refuses an agent of a lane B session, of a cards view or a feed, and an id sminos would not take', () => {
    expect(readMessage('device', sub({ session: { lane: 'B', id: 'app-1' }, agentId: 'a1' })).kind).toBe('malformed');
    expect(readMessage('device', sub({ session: A, view: 'cards', agentId: 'a1' })).kind).toBe('malformed');
    expect(readMessage('device', sub({ session: { lane: 'B', id: 'app-1' }, feed: 'checkout', agentId: 'a1' })).kind).toBe('malformed');
    expect(readMessage('device', sub({ feed: 'attention', agentId: 'a1' })).kind).toBe('malformed');
    for (const agentId of [null, '', 'a/b', 'a b', 'x'.repeat(129), 7]) expect(readMessage('device', sub({ session: A, agentId })).kind, String(agentId)).toBe('malformed');
  });
});

// P5 O7 M3 (`rl2.streams`, `rl2.executor.pty-host`; RL2 1.3): the stream kinds, each read whole.
describe('streams', () => {
  const ID = 'AAAAAAAAAAAAAAAAAAAAAA';
  const EPOCH = 'BBBBBBBBBBBBBBBBBBBBBA';
  const pty = { ptyId: 'p1', from: 0, inputEpoch: EPOCH, inputFrom: 0 };
  const open = (fields: Record<string, unknown> = {}) => ({ t: 'streamOpen', id: ID, kind: 'pty', op: OP, credit: 65536, pty, ...fields });
  const read = (from: 'device' | 'endpoint', m: Record<string, unknown>) => readMessage(from as 'device', m).kind;

  it('refuses an open of another kind, with the other kind’s start, without its own, or with an id, op, credit or epoch out of shape', () => {
    for (const bad of [
      open({ kind: 'ssh' }),
      open({ tcp: { forward: 'fw-1' } }),
      open({ pty: undefined }),
      open({ kind: 'tcp', tcp: { forward: 'fw-1' } }),
      open({ id: 'short' }),
      open({ id: `${ID}A` }),
      open({ op: 'x' }),
      open({ credit: 0 }),
      open({ credit: 4 * 1024 * 1024 + 1 }),
      open({ pty: { ...pty, inputEpoch: 'e' } }),
      open({ pty: { ...pty, from: -1 } }),
      open({ pty: { ...pty, inputFrom: 1.5 } }),
      open({ pty: { ...pty, inputFrom: 3, inputSent: 2 } }),
      open({ pty: { ...pty, inputSent: -1 } }),
      open({ pty: { ...pty, ptyId: '' } }),
    ])
      expect(read('device', bad)).toBe('malformed');
  });

  it('reads a chunk of 1 to 64 KiB of base64url either way, and refuses padding, another alphabet, an empty or longer one', () => {
    const chunk = (bytes: number) => Buffer.alloc(bytes, 7).toString('base64url');
    for (const from of ['device', 'endpoint'] as const) {
      expect(read(from, { t: 'streamData', id: ID, offset: 0, data: chunk(1) })).toBe('message');
      expect(read(from, { t: 'streamData', id: ID, offset: 9, data: chunk(64 * 1024) })).toBe('message');
      for (const data of ['', chunk(64 * 1024 + 3), 'AQ==', 'A+/B', 'A', 7]) expect(read(from, { t: 'streamData', id: ID, offset: 0, data })).toBe('malformed');
      expect(read(from, { t: 'streamData', id: ID, offset: -1, data: chunk(1) })).toBe('malformed');
      expect(read(from, { t: 'streamCredit', id: ID, bytes: 1 })).toBe('message');
      expect(read(from, { t: 'streamCredit', id: ID, bytes: 0 })).toBe('malformed');
      expect(read(from, { t: 'streamClose', id: ID, reason: 'closed' })).toBe('message');
      expect(read(from, { t: 'streamClose', id: ID, reason: '' })).toBe('malformed');
    }
  });
});

// P5 O7 M5b (`rl2.read-open`; RL2 1.5): the read open, a `streamOpen` with no `op` of the kinds `http` and `document`.
// P5 O17 M9a builds the reserved `browser.screencast` kind on it.
describe('the read open', () => {
  const ID = 'AAAAAAAAAAAAAAAAAAAAAA';
  const URL = 'maws-artifact://11111111-1111-4111-8111-111111111111/live/index.html';
  const http = { url: URL, method: 'GET' };
  const document = { artifactId: '11111111-1111-4111-8111-111111111111', mode: 'edit' };
  const open = (fields: Record<string, unknown>) => ({ t: 'streamOpen', id: ID, credit: 65536, ...fields });
  const read = (from: 'device' | 'endpoint', m: Record<string, unknown>) => readMessage(from as 'device', m).kind;

  it('refuses a read open naming an `op`, carrying another kind’s fields or none of its own, or with fields out of shape', () => {
    for (const bad of [
      open({ kind: 'http', op: OP, http }),
      open({ kind: 'document', op: OP, document }),
      open({ kind: 'http' }),
      open({ kind: 'http', http, document }),
      open({ kind: 'http', http, tcp: { forward: 'fw-1' } }),
      open({ kind: 'document', http }),
      open({ kind: 'http', http: { ...http, method: 'POST' } }),
      open({ kind: 'http', http: { ...http, url: '' } }),
      open({ kind: 'http', http: { ...http, url: 7 } }),
      open({ kind: 'http', http: { ...http, range: '' } }),
      open({ kind: 'document', document: { ...document, mode: 'write' } }),
      open({ kind: 'document', document: { ...document, artifactId: '' } }),
      open({ kind: 'document', document: { ...document, doc: 'other' } }),
    ])
      expect(read('device', bad)).toBe('malformed');
  });

  it('still requires an `op` of a pty or a tcp open (the act open)', () => {
    const pty = { ptyId: 'p1', from: 0, inputEpoch: 'BBBBBBBBBBBBBBBBBBBBBA', inputFrom: 0 };
    expect(read('device', open({ kind: 'pty', pty }))).toBe('malformed');
    expect(read('device', open({ kind: 'tcp', tcp: { forward: 'fw-1' } }))).toBe('malformed');
    expect(read('device', open({ kind: 'pty', op: OP, pty }))).toBe('message');
  });

  // P5 O17 M9a (`rl2.browser-screencast`; RL2 1.8; O17's Interfaces §K): the kind on the read open, its `browser` field,
  // a controlling open naming its done `machine.browserControl` act inside it, never as the stream's `op`.
  it('reads a `browser.screencast` open, read-only or naming its control act, and refuses one with an `op`, another kind’s fields, or its own out of shape', () => {
    const browser = { appSessionId: 'app-1', epoch: 'e1', tabId: 't1' };
    expect(read('device', open({ kind: 'browser.screencast', browser }))).toBe('message');
    expect(read('device', open({ kind: 'browser.screencast', browser: { ...browser, control: { op: OP } } }))).toBe('message');
    for (const bad of [
      open({ kind: 'browser.screencast', op: OP, browser }),
      open({ kind: 'browser.screencast' }),
      open({ kind: 'browser.screencast', browser, http }),
      open({ kind: 'http', http, browser }),
      open({ kind: 'browser.screencast', browser: { ...browser, appSessionId: '' } }),
      open({ kind: 'browser.screencast', browser: { ...browser, epoch: 7 } }),
      open({ kind: 'browser.screencast', browser: { appSessionId: 'app-1', epoch: 'e1' } }),
      open({ kind: 'browser.screencast', browser: { ...browser, control: true } }),
      open({ kind: 'browser.screencast', browser: { ...browser, control: { op: 'short' } } }),
    ])
      expect([bad, read('device', bad)]).toEqual([bad, 'malformed']);
  });
});
