import { describe, expect, it, vi } from 'vitest';
import { HistoryAnswerSchema, pieceText, type HistoryAnswer, type HistoryFrom, type HistoryStretch } from '@shared/graph/history-place';
import type { AppSessionId, MessageUuid, SessionId } from '@shared/graph/ids';
import { askSteerText } from '@shared/maws/ask';
import { SessionEventSchema } from '@shared/graph/events';
import { MemoryFileReader } from '../../../test/support/memory-reader';
import { endableClientRef, type ClientRef } from '@shared/ipc/client';
import { Follow } from './follow';
import { PageCache } from './page-cache';
import { Places } from './places';

const conversation = 'test' as SessionId;
const appSessionId = 'app' as AppSessionId;
const user = (uuid: string, parentUuid: string | null, content: unknown = uuid) => ({ type: 'user', uuid, parentUuid, cwd: '/work', message: { role: 'user', content } });
const assistant = (uuid: string, parentUuid: string, ...content: string[]) => ({ type: 'assistant', uuid, parentUuid, message: { role: 'assistant', id: 'api-' + uuid, content: content.map((text) => ({ type: 'text', text })) } });
const compact = (uuid: string) => ({ type: 'system', subtype: 'compact_boundary', uuid, parentUuid: null });
const lines = (...rows: unknown[]) => rows.map((row) => JSON.stringify(row) + '\n').join('');
const place = (message: string, words?: string, block?: number): HistoryFrom => ({ around: { message: message as MessageUuid, words, block } });
const messages = (page: HistoryStretch) => page.events.flatMap((e) => e.kind === 'user.message' || e.kind === 'assistant.block.complete' ? [e.messageUuid] : []);
const last: HistoryFrom = { end: true };

function setup(file: MemoryFileReader, live?: Follow, ended?: true, client?: ClientRef) {
  const cache = new PageCache(64 * 1024 * 1024);
  const places = new Places(120000);
  const read = async (from: HistoryFrom, maxBytes = 8192) => {
    const answer = await places.window({ of: { conversation }, from, maxBytes, ended }, {
      conversation, appSessionId, path: file.path, open: () => file, live,
      options: { sessionId: conversation, appSessionId, agent: null, holders: () => 1, cache },
    }, client);
    expect(Buffer.byteLength(JSON.stringify(answer))).toBeLessThanOrEqual(maxBytes);
    return HistoryAnswerSchema.parse(answer);
  };
  const ask = async (from: HistoryFrom, maxBytes?: number): Promise<HistoryAnswer> => {
    for (let i = 0; i < 100; i++) {
      const answer = await read(from, maxBytes);
      if (answer.is !== 'reading') return answer;
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
    throw new Error('read never settled');
  };
  const page = async (from: HistoryFrom, maxBytes?: number) => {
    const answer = await ask(from, maxBytes);
    if (answer.is !== 'window') throw new Error(JSON.stringify(answer));
    return answer;
  };
  return { read, ask, page, stop: () => places.stop() };
}

const before = (page: HistoryStretch): HistoryFrom => ({ branch: page.branch, before: page.before! });
const after = (page: HistoryStretch): HistoryFrom => ({ branch: page.branch, after: page.after! });

describe('history.window', () => {
  it('a warm index follows flips and rejoins, but never serves the pre-rewrite delivery of the same id', async () => {
    const file = new MemoryFileReader(lines(user('a', null), assistant('b', 'a', 'old'), user('c', 'b'), assistant('d', 'c', 'd')));
    const live = new Follow({ reader: file, sessionId: conversation, appSessionId, agent: null, emit: () => true, index: true, holders: () => 1 });
    await live.started;
    const { ask, page, stop } = setup(file, live);
    const original = await page(place('a'));
    expect(messages(original)).toEqual(['a','b','c','d']);
    file.append(lines({ type: 'last-prompt', rewound: true, leafUuid: 'b' }));
    await live.poke();
    expect(await ask(after(original))).toEqual({ is: 'stale' });
    expect(await ask(place('d'))).toEqual({ is: 'gone', why: 'rewound' });
    const rewound = await page(last);
    expect(messages(rewound)).toEqual(['a','b']);
    expect(rewound.events.at(-1)?.kind).toBe('boundary.rewind');
    file.append(lines(user('e','b'), user('f','d'), user('g','e'), user('h','f')));
    await live.poke();
    const back = await page(place('d'));
    expect(messages(back)).toEqual(['a','b','c','d','f','h']);
    file.replace(lines(user('a',null), assistant('b','a','new')));
    await live.poke();
    expect(live.transcriptIndex!.lost).toBeGreaterThan(0);
    expect(await ask(after(back))).toEqual({ is: 'stale' });
    expect((await page(place('b'))).events.map(pieceText).filter(Boolean)).toEqual(['a','new']);
    file.rewrite(lines(user('a',null), assistant('b','a','NEW')));
    expect((await page(place('b'))).events.map(pieceText).filter(Boolean)).toEqual(['a','NEW']);
    stop();
    live.stop();
  });

  it('a longer rewrite under the same inode is not treated as an append to old cached words', async () => {
    const file = new MemoryFileReader(lines(user('a', null, 'short')));
    const client = setup(file);
    const first = await client.page(last);
    file.rewrite(lines(user('a', null, 'a much longer version')));
    expect(await client.ask(after(first))).toEqual({ is: 'stale' });
    expect((await client.page(last)).events.map(pieceText).filter(Boolean)).toEqual(['a much longer version']);
    client.stop();
  });

  it('the first ask returns a window when the cold reading finishes promptly', async () => {
    const client = setup(new MemoryFileReader(lines(user('a', null))));
    expect(await client.read(place('a'))).toMatchObject({ is: 'window' });
    client.stop();
  });

  it.each(['stop', 'disconnect', 'lost file'])('ends the cold wait at once on %s', async cause => {
    const file = new MemoryFileReader(lines(user('a', null)));
    const ref = endableClientRef('window');
    const client = setup(file, undefined, undefined, ref);
    let block!: () => void;
    let resume!: () => void;
    const blocked = new Promise<void>(resolve => { block = resolve; });
    const released = new Promise<void>(resolve => { resume = resolve; });
    const read = file.read.bind(file);
    file.read = async (...args) => {
      block();
      await released;
      return read(...args);
    };
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const answer = client.read(place('a'));
      await blocked;
      if (cause === 'stop') client.stop();
      if (cause === 'disconnect') ref.end();
      if (cause === 'lost file') {
        file.remove();
        expect(await client.read(last)).toEqual({ is: 'gone', why: 'cleaned' });
      }
      expect(await answer).toEqual({ is: 'stale' });
    } finally {
      resume();
      client.stop();
      vi.useRealTimers();
    }
  });

  it('reports the part already read while a cold range is blocked, and lets go after the last ask', async () => {
    const file = new MemoryFileReader(lines(user('a', null, 'a'.repeat(2 * 1024 * 1024))));
    let pause!: () => void;
    let resume!: () => void;
    const paused = new Promise<void>(resolve => { pause = resolve; });
    const released = new Promise<void>(resolve => { resume = resolve; });
    const read = file.read.bind(file);
    file.read = async (offset, length) => {
      if (offset === 1024 * 1024) {
        pause();
        await released;
      }
      return read(offset, length);
    };
    const client = setup(file);
    const pending = client.read(place('a'));
    await paused;
    expect(await pending).toEqual({ is: 'reading', share: 1024 * 1024 / file.size });
    resume();
    const first = await client.page(place('a'));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const next = await client.page(after(first));
      await vi.advanceTimersByTimeAsync(120001);
      expect(await client.read(after(next))).toEqual({ is: 'stale' });
    } finally {
      client.stop();
      vi.useRealTimers();
    }
  });

  it('an edge has expired after the reading is released; it does not begin a new reading', async () => {
    const file = new MemoryFileReader(lines(user('a', null)));
    const first = setup(file);
    const end = await first.page(last);
    first.stop();
    const restarted = setup(file);
    file.ranges.length = 0;
    expect(await restarted.read(after(end))).toEqual({ is: 'stale' });
    expect(file.ranges).toEqual([]);
    restarted.stop();
  });

  it('a flip out of and back into a compacted branch restores its preceding history', async () => {
    const file = new MemoryFileReader(lines(user('a', null), user('b', 'a'), compact('compact'), user('c', 'compact')));
    const client = setup(file);
    expect(messages(await client.page(last))).toEqual(['a', 'b', 'c']);
    file.append(lines(user('other', 'a')));
    expect(messages(await client.page(last))).toEqual(['a', 'other']);
    file.append(lines(user('after', 'c')));
    expect(messages(await client.page(last))).toEqual(['a', 'b', 'c', 'after']);
    client.stop();
  });

  it('keeps compaction history, cuts it on a return before the boundary, drops replaced messages but not their replacements', async () => {
    const file = new MemoryFileReader(lines(user('a',null), assistant('b','a','old'),
      { type: 'system', subtype: 'model_refusal_fallback', uuid: 'cut', parentUuid: 'b', retractedMessageUuids: ['b'] },
      assistant('c','cut','new'), compact('compact'), user('d','compact')));
    const { ask, page, stop } = setup(file);
    expect(await ask(place('b'))).toEqual({ is: 'gone', why: 'replaced' });
    const history = await page(place('a'));
    expect(messages(history)).toEqual(['a','c','d']);
    expect(history.events.map(e => e.kind)).toContain('boundary.compaction');
    file.append(lines(user('other','a')));
    expect(messages(await page(last))).toEqual(['a','other']);
    expect((await page(last)).events.map(e => e.kind)).not.toContain('boundary.compaction');
    expect(await ask(place('unknown'))).toEqual({ is: 'gone', why: 'absent' });
    stop();
  });

  it('keeps the parts of one row that the engine joined under one message id', async () => {
    const envelope = askSteerText('ask-1', [
      { id: 'q1', question: 'Where?', modality: 'choice', options: [{ label: 'Here' }, { label: 'There' }] },
    ], [{ id: 'q1', question: 'Where?', status: 'answered', value: ['Here'] }]);
    const client = setup(new MemoryFileReader(lines(user('a', null, 'my words\n' + envelope))));
    expect((await client.page(last)).events.map(pieceText).filter(Boolean)).toEqual(['my words', envelope]);
    client.stop();
  });

  it('a superseding reply invalidates the old branch and remains visible itself', async () => {
    const file = new MemoryFileReader(lines(user('u', null), assistant('old', 'u', 'old')));
    const live = new Follow({ reader: file, sessionId: conversation, appSessionId, agent: null, emit: () => true, index: true, holders: () => 1 });
    await live.started;
    const client = setup(file, live);
    const before = await client.page(last);
    live.deliver([SessionEventSchema.parse({
      ...before.events.at(-1), id: 'new', messageUuid: 'new', block: { type: 'text', text: 'new' }, supersedes: ['old'],
    })]);
    expect(await client.ask(after(before))).toEqual({ is: 'stale' });
    expect(await client.ask(place('old'))).toEqual({ is: 'gone', why: 'replaced' });
    expect(messages(await client.page(place('new')))).toEqual(['u', 'new']);
    client.stop();
    live.stop();
  });

  it('pages both ways through generated changes, like walking the fresh file from its last row', async () => {
    let seed = 711;
    const pick = (n: number) => ((seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) % n);
    const rows = [user('0',null)];
    const file = new MemoryFileReader(lines(...rows));
    let client = setup(file);
    for (let i = 1; i <= 96; i++) {
      const row = user(String(i), rows[i % 13 === 0 ? pick(rows.length) : i-1]!.uuid, String(i) + ':'.repeat(750));
      rows.push(row);
      file.append(lines(row));
      if (i % 6 !== 0) continue;
      const disk = (await file.read(0,file.size)).toString().trim().split('\n').map((line) => JSON.parse(line) as typeof row);
      const parents = new Map(disk.map(r => [r.uuid,r.parentUuid]));
      const expected = [];
      for (let at: string | null = disk.at(-1)!.uuid; at !== null; at = parents.get(at)!) expected.unshift(at);
      const target = expected[pick(expected.length)]!;
      const middle = await client.page(place(target));
      expect(messages(middle)).toContain(target);
      let seen = messages(middle);
      for (let p = middle; p.before;) {
        p = await client.page(before(p));
        expect(p.events[0]!.kind).toBe(p.before === null ? 'session.started' : 'turn.started');
        seen = [...messages(p), ...seen];
      }
      let tail = middle;
      while (!tail.end) {
        tail = await client.page(after(tail));
        seen.push(...messages(tail));
      }
      expect(seen).toEqual(expected);
      const next = after(tail);
      expect(await client.ask(next)).toMatchObject({ is: 'window', events: [], end: true, after: tail.after });
      if (i % 24 === 0) {
        client.stop();
        client = setup(file);
        expect(await client.ask(next)).toEqual({ is: 'stale' });
      }
    }
    client.stop();
  });

  it('keeps an edge at the growing end and the same branch over appends', async () => {
    const file = new MemoryFileReader(lines(user('a',null)));
    const { page, stop } = setup(file);
    const first = await page(last);
    file.append(lines(user('b','a')));
    const next = await page(after(first));
    expect(messages(next)).toEqual(['b']);
    expect(next.branch).toBe(first.branch);
    stop();
  });

  it('takes the heading from the transcript, not the requested page, abandoned branch or later bookkeeping', async () => {
    const first = '2026-11-10T00:00:00Z';
    const lastMessage = '2026-11-10T00:01:00Z';
    const file = new MemoryFileReader(lines(
      { ...user('a', null, 'x'.repeat(40000)), timestamp: first },
      { type: 'custom-title', customTitle: 'The title' },
      { ...assistant('b','a','y'.repeat(60000)), timestamp: lastMessage },
      { type: 'ai-title', aiTitle: 'Generated' },
      { type: 'system', subtype: 'turn_duration', uuid: 'end', parentUuid: 'b', durationMs: 1234, timestamp: '2026-11-10T00:04:00Z' },
    ));
    const { page, stop } = setup(file, undefined, true);
    const opening = await page(place('a'));
    expect(opening.session).toEqual({ is: 'ended', at: lastMessage, title: 'The title' });
    file.append(lines({ type: 'custom-title', customTitle: '' }, { type: 'last-prompt', rewound: true, leafUuid: 'a' }));
    expect((await page(last)).session).toEqual({ is: 'ended', at: first, title: 'Generated' });
    file.replace(lines(user('c', null)));
    expect((await page(last)).session).toEqual({ is: 'ended', at: null, title: 'c' });
    stop();
  });

  it('names an untitled ended conversation by the session list’s first prompt, even off the page', async () => {
    const file = new MemoryFileReader(lines(
      { ...user('meta', null, 'bookkeeping'), isMeta: true },
      user('u', 'meta', '@src/widget.ts  Make the first six  words count and omit the rest'),
      assistant('a', 'u', 'x'.repeat(90000)),
      user('later', 'a', 'Another prompt'),
    ));
    const { page, stop } = setup(file, undefined, true);
    const end = await page(last);
    expect(messages(end)).not.toContain('u');
    expect(end.session).toEqual({ is: 'ended', at: null, title: 'Make the first six words count' });
    file.replace(lines(user('empty', null, '(no content)')));
    expect((await page(last)).session).toEqual({ is: 'ended', at: null, title: null });
    stop();
  });

  it('leaves room for an ended heading even in a full middle piece', async () => {
    const title = '신기'.repeat(80);
    const { page, stop } = setup(new MemoryFileReader(lines(user('u', null, 'x'.repeat(99000)), { type: 'custom-title', customTitle: title })), undefined, true);
    let piece = await page(place('u'));
    for (let i = 0; i < 4; i++) piece = await page(after(piece));
    expect(piece.session).toEqual({ is: 'ended', at: null, title });
    expect(Buffer.byteLength(JSON.stringify(piece))).toBeLessThanOrEqual(8192);
    stop();
  });

  it('opens on an edge inside a long prompt with words on both sides, but not on another reading', async () => {
    const file = new MemoryFileReader(lines(user('a', null, 'a'.repeat(70000))));
    const { page, ask, stop } = setup(file);
    const first = await page(place('a'));
    const from = { on: first.after!, branch: first.branch };
    const middle = await page(from);
    expect(middle.pieces![0]!.from).toBeLessThan(first.pieces![0]!.to);
    expect(middle.pieces![0]!.to).toBeGreaterThan(first.pieces![0]!.to);
    file.replace(lines(user('b', null)));
    expect(await ask(from)).toEqual({ is: 'stale' });
    stop();
  });

  it('finds a block and words inside long escaped and astral text; pieces meet on character boundaries', async () => {
    const part = '가"\n𐐀'.repeat(6500);
    const text = part + 'needle' + part;
    const file = new MemoryFileReader(lines(user('a',null), assistant('b','a','first',text)));
    const { page, stop } = setup(file);
    const middle = await page(place('b','needle',1));
    expect(middle.events.some(e => pieceText(e)?.includes('needle'))).toBe(true);
    const check = (p: HistoryStretch) => {
      for (const piece of p.pieces ?? []) {
        const s = pieceText(p.events.find(e => e.id === piece.event)!)!;
        expect(s).toEqual(text.slice(piece.from,piece.to));
        expect(s).not.toMatch(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/);
        expect(piece.of).toBe(text.length);
      }
      return p.events.map(pieceText).join('');
    };
    let seen = check(middle);
    for (let p = middle; p.before;) {
      p = await page(before(p));
      seen = check(p) + seen;
    }
    for (let p = middle; !p.end;) {
      p = await page(after(p));
      seen += check(p);
    }
    expect(seen).toBe('afirst' + text);
    expect(file.ranges.filter(r => r.length > 100000).length).toBeLessThanOrEqual(2);
    stop();
  });

  it('refuses a page if a replacement arrives during the checked range read', async () => {
    const file = new MemoryFileReader(lines(user('a', null, 'before')));
    const live = new Follow({ reader: file, sessionId: conversation, appSessionId, agent: null, emit: () => true, index: true });
    await live.started;
    const read = file.read.bind(file);
    file.read = async (offset, length) => {
      const bytes = await read(offset, length);
      file.read = read;
      file.replace(lines(user('a', null, 'after')));
      return bytes;
    };
    const client = setup(file, live);
    expect((await client.page(place('a'))).events.map(pieceText).filter(Boolean)).toEqual(['after']);
    client.stop();
    live.stop();
  });

  it('places an asked block past the tool events of another block in that message', async () => {
    const row = { type: 'assistant', uuid: 'b', parentUuid: 'a', message: { role: 'assistant', id: 'api', content: [
      { type: 'tool_use', id: 'tool', name: 'Write', input: { content: 'file'.repeat(5000) } },
      { type: 'text', text: 'words'.repeat(5000) + 'needle' },
    ] } };
    const client = setup(new MemoryFileReader(lines(user('a', null), row)));
    const at = await client.page(place('b', 'needle', 1));
    expect(at.events.map(pieceText).join('')).toContain('needle');
    const call = await client.page(place('b', undefined, 0));
    expect(call.omitted?.[0]?.event).toBe(call.events[0]?.id);
    client.stop();
  });

  it('keeps the exact agent and workflow links, not their reports, when a result is too large', async () => {
    for (const [name, launch, kept = launch] of [
      ['Agent', { agentId: 'child' }],
      ['Task', { agentId: 'later', isAsync: true }],
      ['Workflow', { status: 'async_launched', taskId: 'task', runId: 'run' }],
      ['Workflow', { status: 'failed', taskId: 'task', runId: 'run' }, null],
      ['Agent', { agentId: '"'.repeat(5000) }, null], // fits in characters but not as JSON; never cut an id
    ] as const) {
      const call = { type: 'assistant', uuid: 'b', parentUuid: 'a', message: { role: 'assistant', id: 'api', content: [
        { type: 'tool_use', id: 'tool', name, input: { prompt: 'go' } },
      ] } };
      const report = 'x'.repeat(9000);
      const result = { ...user('c', 'b', [{ type: 'tool_result', tool_use_id: 'tool', content: report }]), toolUseResult: { ...launch, report, other: 'not a link' } };
      const client = setup(new MemoryFileReader(lines(user('a', null), call, result)));
      const page = await client.page(after(await client.page(place('b'))));
      expect(page.events).toMatchObject([{ kind: 'tool.result', toolUseId: 'tool', content: '' }]);
      expect(page.events.find(e => e.kind === 'tool.result')?.structured).toEqual(kept);
      expect(page.omitted?.[0]?.event).toBe(page.events[0]?.id);
      client.stop();
    }
  });

  it('omits oversized media by name and keeps every word beside it', async () => {
    const file = new MemoryFileReader(lines(user('a', null, [{ type: 'image', data: 'x'.repeat(9000) }, { type: 'text', text: 'hello' }])));
    const { page, stop } = setup(file);
    const p = await page(place('a'));
    expect(p.events.map(pieceText).join('')).toBe('hello');
    expect(p.omitted?.[0]?.event).toBe(p.events.find(e => e.kind === 'user.message')!.id);
    stop();
  });

  it('does not carry a second copy of the whole command in each piece', async () => {
    const text = 'ls '.repeat(7000);
    const client = setup(new MemoryFileReader(lines(user('a', null, '<bash-input>' + text + '</bash-input>'))));
    const first = await client.page(place('a'));
    const parts = first.events.map(pieceText);
    for (let p = first; !p.end;) {
      p = await client.page(after(p));
      parts.push(...p.events.map(pieceText));
    }
    expect(parts.join('')).toBe(text);
    client.stop();
  });

  it('reads through a 9 MiB prompt from a middle place without rereading its row for every piece', async () => {
    const text = 'a'.repeat(4*1024*1024) + 'needle' + 'z'.repeat(5*1024*1024);
    const file = new MemoryFileReader(lines(user('a', null, text)));
    const { page, stop } = setup(file);
    const middle = await page(place('a','needle'), 512*1024);
    expect(middle.events.some(e => pieceText(e)?.includes('needle'))).toBe(true);
    const parts = middle.events.map(pieceText);
    for (let p = middle; p.before;) {
      p = await page(before(p), 512*1024);
      parts.unshift(...p.events.map(pieceText));
    }
    for (let p = middle; !p.end;) {
      p = await page(after(p), 512*1024);
      parts.push(...p.events.map(pieceText));
    }
    expect(parts.join('')).toBe(text);
    // Only the follower's re-read of the now-sealed oversized line: the first page takes its text from the shared cache.
    expect(file.ranges.filter(r => r.length > 8000000)).toHaveLength(1);
    stop();
  });
});
