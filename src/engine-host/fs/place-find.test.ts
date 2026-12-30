import { describe, expect, it } from 'vitest';
import { HistoryFindAnswerSchema, pieceText, type HistoryFrom, type HistorySearch } from '@shared/graph/history-place';
import type { AppSessionId, MessageUuid, SessionId } from '@shared/graph/ids';
import type { HistoryFindInput } from '@shared/ipc/schema/history';
import { loadEventFixture } from '../../../test/support/fixtures';
import { textOf, wordsOfCall } from '../../renderer/src/transcript/model/told';
import { findWords } from './find-words';
import { relayedRow, replyRow } from '../../../test/support/relayed-rows';
import { MemoryFileReader } from '../../../test/support/memory-reader';
import { findPartsOf, fold, matchesIn } from '../../renderer/src/transcript/model/find';
import { applyEvents, createState } from '../../renderer/src/transcript/model/reduce';
import { rowsOf, withAllExpanded } from '../../renderer/src/transcript/model/derive';
import { PageCache } from './page-cache';
import { Places } from './places';

const conversation = 'test' as SessionId;
const appSessionId = 'app' as AppSessionId;
const of = { conversation };
const user = (uuid: string, parentUuid: string | null, content: unknown = uuid) => ({ type: 'user', uuid, parentUuid, cwd: '/work', message: { role: 'user', content } });
const reply = (uuid: string, parentUuid: string, ...blocks: unknown[]) => ({ type: 'assistant', uuid, parentUuid, message: { role: 'assistant', id: 'api-'+uuid, content: blocks.map(b => typeof b === 'string' ? { type: 'text', text: b } : b) } });
const lines = (...rows: unknown[]) => rows.map(row => JSON.stringify(row) + '\n').join('');
type From = HistoryFindInput['from'];
const end: From = { end: true };
const next = ({ branch, next }: HistorySearch): From => ({ branch, edge: next });

function setup(...rows: unknown[]) {
  const file = new MemoryFileReader(lines(...rows));
  const cache = new PageCache(64 * 1024 * 1024);
  const places = new Places(120000);
  const source = {
    conversation, appSessionId, path: file.path, open: () => file,
    options: { sessionId: conversation, appSessionId, agent: null, holders: () => 1, cache },
  };
  const window = async (from: HistoryFrom, maxBytes = 1048576) => {
    for (;;) {
      const answer = await places.window({ of, from, maxBytes }, source);
      if (answer.is === 'window') return answer;
      if (answer.is !== 'reading') throw Error(JSON.stringify(answer));
      await new Promise<void>(resolve => setImmediate(resolve));
    }
  };
  const ask = async (words: string, from: From = end, direction: HistoryFindInput['direction'] = 'earlier') =>
    HistoryFindAnswerSchema.parse(await places.find({ of, words, from, direction }, source));
  const search = async (...args: Parameters<typeof ask>) => {
    for (let i = 0; i < 300; i++) {
      const answer = await ask(...args);
      if (answer.is === 'searched') return answer;
      if (answer.is !== 'reading') throw Error(JSON.stringify(answer));
      await new Promise<void>(resolve => setImmediate(resolve));
    }
    throw Error('reading did not finish');
  };
  const all = async (words: string, from: From = end, direction: HistoryFindInput['direction'] = 'earlier') => {
    const hits = [];
    let share = 0;
    for (let i = 0; i < 300; i++) {
      const page = await search(words, from, direction);
      expect(page.share).toBeGreaterThanOrEqual(share);
      share = page.share;
      if (page.match) hits.push([page.match.message, page.match.block, page.match.start]);
      if (page.done) { expect(share).toBe(1); return hits; }
      from = next(page);
    }
    throw Error('did not finish');
  };
  return { file, window, ask, search, all, places, source, stop: () => places.stop() };
}

describe('history.find', () => {
  it.each(['earlier', 'later'] as const)('reads a run of cold short messages in bounded ranges, %s', async direction => {
    const rows = Array.from({ length: 512 }, (_, i) => user('u' + i, i === 0 ? null : 'u' + (i - 1), 'row ' + i + ' ' + 'x'.repeat(256)));
    const { file, window, places, stop, source } = setup(...rows);
    source.options.cache = new PageCache(0);
    try {
      const start = await window(end, 8192);
      file.ranges.length = 0;
      const from = direction === 'earlier' ? end : { branch: start.branch, place: { message: 'u0' as MessageUuid } };
      const at = direction === 'earlier' ? 7 : 503;
      const result = await places.find({ of, words: 'row ' + at + ' ', from, direction }, source, Infinity);
      expect(result).toMatchObject({ is: 'searched', match: { message: 'u' + at } });
      expect(file.ranges.length).toBeLessThan(32); // not an open/stat/read/close per message
      expect(Math.max(...file.ranges.map(r => r.length))).toBeLessThanOrEqual(128 * 1024);
    } finally { stop(); }
  });
  it('returns the first match on the first ask when a cold reading finishes promptly', async () => {
    const { ask, stop } = setup(user('a', null, 'needle'));
    expect(await ask('needle')).toMatchObject({ is: 'searched', match: { message: 'a' } });
    stop();
  });

  it('has the same ordered matches as Find over the fully loaded rows after branch changes, both ways', async () => {
    const rows: unknown[] = [user('start', null)];
    for (let i = 0; i < 24; i++) {
      rows.push(user('u'+i, i === 0 ? 'start' : 'a'+(i - (i % 7 === 0 ? 4 : 1)), i % 3 ? 'one Straße two STRASSE' : 'none'));
      rows.push(reply('a'+i, 'u'+i, 'strasse', { type: 'thinking', thinking: 'strasse' }, 'Straße\nstrasse'));
    }
    const { all, window, stop } = setup(...rows);
    const loaded = await window(end);
    const expected = rowsOf(withAllExpanded(applyEvents(createState(conversation, null), loaded.events))).flatMap(row => {
      if (row.kind !== 'user' && row.kind !== 'assistant_text') return [];
      return findPartsOf(row, () => '').flatMap(part => matchesIn(part.words ?? (row.kind === 'user' ? row.text : row.markdown), fold('strasse').folded)
        .map(hit => [row.messageUuid, row.kind === 'user' ? undefined : row.blockIndex, hit.start]));
    });
    expect(expected.length).toBeGreaterThan(30);
    expect(await all('strasse')).toEqual([...expected].reverse());
    expect(await all('strasse', { branch: loaded.branch, place: { message: 'start' as MessageUuid } }, 'later')).toEqual(expected);
    stop();
  });

  it('searches Markdown words, accepted messages and call lines, never hidden targets, thoughts or tool results', async () => {
    const { all, stop } = setup(
      user('a', null, 'a [few](https://hidden.com) **days** ago'),
      reply('b','a', { type: 'tool_use', name: 'Read', id: 'r', input: { file_path: '/tmp/days.ts' } }, { type: 'thinking', thinking: 'hidden' }),
      user('c','b', [{ type: 'tool_result', tool_use_id: 'r', content: 'hidden' }]),
      reply('d','c', { type: 'tool_use', name: 'mcp__to-human__message', id: 'm', input: { text: 'Two **days**' } }),
      user('e','d', [{ type: 'tool_result', tool_use_id: 'm', content: 'sent' }]),
    );
    expect(await all('few days')).toEqual([['a', undefined, 2]]);
    expect(await all('days')).toEqual([['d', 0, 4], ['b', 0, 5], ['a', undefined, 6]]);
    expect(await all('hidden')).toEqual([]);
    stop();
  });

  it.each(['tool-rows', 'agents-cron'])('uses the complete call lines drawn in %s, not the inputs or tool output', fixture => {
    const events = loadEventFixture(fixture);
    const rows = rowsOf(withAllExpanded(applyEvents(createState(events[0]!.sessionId, null), events)));
    const lines = rows.flatMap(row => row.kind === 'group' || row.kind === 'cell'
      ? findPartsOf(row, (cell, peers) => textOf(wordsOfCall(cell, peers)) + (cell.error ? ' ' + cell.error : '')) : []);
    expect(lines.length).toBeGreaterThan(5);
    const calls = events.filter(e => e.kind === 'assistant.block.complete');
    expect(lines.map(line => {
      const event = calls.find(e => e.block.type === 'tool_use' && 'cell:' + e.block.id === line.target)!;
      const result = events.find(e => e.kind === 'tool.result' && e.toolUseId === event.block.id);
      return findWords(event, result?.kind === 'tool.result' ? result : null)?.text;
    })).toEqual(lines.map(line => line.words));
  });

  it('places the matching skill, schedule and worktree calls, not a hidden argument', async () => {
    const { all, stop } = setup(user('u', null), reply('a', 'u',
      { type: 'tool_use', id: 's', name: 'Skill', input: { skill: '/needle', args: 'hidden' } },
      { type: 'tool_use', id: 'c', name: 'CronCreate', input: { prompt: 'needle task', cron: 'hidden' } },
      { type: 'tool_use', id: 'w', name: 'EnterWorktree', input: { name: 'needle', path: 'hidden' } }),
      user('r', 'a', ['s', 'c', 'w'].map(tool_use_id => ({ type: 'tool_result', tool_use_id, content: 'hidden' }))));
    expect((await all('needle')).map(hit => hit.slice(0, 2))).toEqual([['a', 2], ['a', 1], ['a', 0]]);
    expect(await all('hidden')).toEqual([]);
    stop();
  });

  it('opens every indexed row by its UUID, including a relayed message and its reply', async () => {
    const rows = [
      user('prompt', null, 'start'),
      reply('assistant', 'prompt', 'answer'),
      { ...reply('plain', 'assistant'), message: { role: 'assistant', content: 'plain answer' } },
      { ...user('plugin', 'plain', 'The helper plugin sent a message:\nhello from helper'), origin: { kind: 'plugin', name: 'helper' } },
      { ...user('peer', 'plugin', '<cross-session-message from="worker">\npeer body\n</cross-session-message>'), origin: { kind: 'peer' } },
      relayedRow({ uuid: 'relayed', parentUuid: 'peer', agentId: 'agent', from: 'Review', text: 'needle question' }),
      replyRow({ uuid: 'reply', parentUuid: 'relayed', agentId: 'agent', to: 'Review', text: 'needle response' }),
    ];
    const { places, source, window, all, stop } = setup(...rows);
    await window(end);
    for (const { uuid } of rows) {
      const answer = await places.window({ of, from: { around: { message: uuid as MessageUuid } }, maxBytes: 8192 }, source);
      expect.soft(answer.is, uuid).toBe('window');
      if (answer.is === 'window') expect.soft(answer.events.some(event =>
        ('messageUuid' in event && event.messageUuid === uuid) || ('sourceUuid' in event && event.sourceUuid === uuid)), uuid).toBe(true);
    }
    expect(await all('needle')).toEqual([['reply', undefined, 0], ['relayed', undefined, 0]]);
    stop();
  });

  it('opens on a Find hit inside a long standalone relay and continues past it', async () => {
    const relay = relayedRow({ uuid: 'relay', agentId: 'agent', from: 'Read', text: 'x'.repeat(25000) + 'needle' });
    const { search, window, stop } = setup(relay);
    const found = await search('needle');
    expect(found.match?.message).toBe('relay');
    const page = await window({ on: found.match!.edge, branch: found.branch }, 8192);
    expect(page.events).toMatchObject([{ kind: 'subagent.message', sourceUuid: 'relay', text: expect.stringContaining('needle') }]);
    expect((await search('needle', next(found))).match).toBeNull();
    stop();
  });

  it('keeps a notice and a queued agent message addressable by the same UUID as their carrier', async () => {
    const { places, source, window, all, stop } = setup(user('start', null),
      { type: 'system', subtype: 'informational', uuid: 'notice', parentUuid: 'start', content: 'attention', level: 'notice' },
      { type: 'attachment', uuid: 'outer', parentUuid: 'notice', attachment: { type: 'queued_command', source_uuid: 'queued', origin: { kind: 'peer' }, prompt: '<agent-message from="worker">\nneedle\n</agent-message>' } });
    await window(end);
    for (const uuid of ['notice', 'queued']) {
      const page = await places.window({ of, from: { around: { message: uuid as MessageUuid } }, maxBytes: 8192 }, source);
      expect.soft(page).toMatchObject({ is: 'window', events: expect.arrayContaining([expect.objectContaining({ sourceUuid: uuid })]) });
    }
    expect(await all('needle')).toEqual([['queued', undefined, 0]]);
    stop();
  });

  it('searches the collapsed notice and its opened detail, not the delivery envelope', async () => {
    const prompt = '<task-notification><task-id>hidden</task-id><status>completed</status><summary>Archive built</summary><result>seven bundles</result></task-notification>';
    const { all, stop } = setup(user('u', null), {
      type: 'attachment', uuid: 'n', parentUuid: 'u', attachment: { type: 'queued_command', commandMode: 'task-notification', source_uuid: 'source', prompt },
    });
    expect(await all('Archive')).toHaveLength(1);
    expect(await all('bundles')).toHaveLength(1);
    expect(await all('hidden')).toHaveLength(0);
    stop();
  });

  it('finds an agent message once in either direction, not its envelope or its tool result', async () => {
    const { all, stop } = setup(
      user('u', null),
      reply('a', 'u', { type: 'tool_use', name: 'MessageAgent', id: 'm', input: { to: 'parent', message: 'the needle' } }),
      user('r', 'a', [{ type: 'tool_result', tool_use_id: 'm', content: 'the needle sent' }]),
      { ...user('p', 'r', '<agent-message from="worker">\nfound the needle\n</agent-message>'), isMeta: true, origin: { kind: 'peer' } },
    );
    expect(await all('needle')).toEqual([['p', undefined, 10], ['a', 0, 4]]);
    expect(await all('worker')).toEqual([]);
    stop();
  });

  it('resumes from the edge of what was loaded and rejects its continuation after a rewind', async () => {
    const { file, ask, search, window, stop } = setup(user('a', null, 'needle'), reply('b','a','needle'), user('c','b','needle'+' '.repeat(10000)));
    const last = await window(end, 8192);
    const earlier = await search('needle', { branch: last.branch, edge: last.before! });
    expect(earlier.match?.message).toBe('c');
    const first = await search('needle', next(earlier));
    expect(first.match?.message).toBe('b');
    file.append(lines(user('new','a','needle')));
    expect(await ask('needle', next(first))).toEqual({ is: 'stale' });
    expect((await search('needle')).match?.message).toBe('new');
    stop();
  });

  it.each(['earlier', 'later'] as const)('includes a match cut by a loaded edge, and only once (%s)', async direction => {
    const from: HistoryFrom = direction === 'earlier' ? end : { around: { message: 'u' as MessageUuid } };
    const filler = 'x'.repeat(40000);
    const probe = setup(user('u', null, filler));
    const [piece] = (await probe.window(from, 8192)).pieces!;
    probe.stop();
    const cut = direction === 'earlier' ? piece!.from : piece!.to;
    const text = filler.slice(0, cut - 10) + 'needle needle needle' + filler.slice(cut + 10);
    const { all, window, stop } = setup(user('u', null, text));
    const page = await window(from, 8192);
    const edge = direction === 'earlier' ? page.before! : page.after!;
    expect(await all('needle', { branch: page.branch, edge }, direction)).toEqual([
      ['u', undefined, cut - 3], ['u', undefined, direction === 'earlier' ? cut - 10 : cut + 4],
    ]);
    stop();
  });

  it('aligns a partial prefix/suffix overlap with a forward reading, even across many cuts', async () => {
    const text = 'ab'.repeat(8201);
    const { search, stop } = setup(user('u', null, text));
    for (const word of ['aba', 'ababa', 'abababa']) {
      const expected = matchesIn(text, word);
      const last = await search(word);
      expect(last.match?.start).toBe(expected.at(-1)!.start);
      expect((await search(word, next(last))).match?.start).toBe(expected.at(-2)!.start);
    }
    stop();
  });

  it('retains each reverse alignment when two readers alternate their words', async () => {
    const text = 'x'.repeat(1600000) + 'aaa bbb';
    const { search, stop } = setup(user('u', null, text));
    const from: From[] = [end, end];
    const hits = new Set<string>();
    for (let i = 0; i < 8 && hits.size < 2; i++) {
      const word = i % 2 ? 'aaa' : 'bbb';
      const page = await search(word, from[i % 2]);
      if (page.match) hits.add(word);
      from[i % 2] = next(page);
    }
    expect(hits.size).toBe(2);
    stop();
  });

  it('alternating readers of different oversized rows both finish with no page cache', async () => {
    const text = 'x'.repeat(9 * 1024 * 1024);
    const { window, ask, source, stop } = setup(user('a', null, text + 'needle'), user('b', 'a', text + 'needle'));
    source.options.cache = new PageCache(0);
    const { branch } = await window(end, 8192);
    const from: From[] = [end, { branch, place: { message: 'b' as MessageUuid } }];
    const hits = new Set<string>();
    for (let i = 0; i < 12 && hits.size < 2; i++) {
      const page = await ask('needle', from[i % 2]);
      if (page.is !== 'searched') continue;
      if (page.match) hits.add(page.match.message);
      from[i % 2] = next(page);
    }
    expect(hits).toEqual(new Set(['a', 'b']));
    stop();
  });

  it('starts beyond the actual API block, not its ordinal within the row', async () => {
    const { window, all, stop } = setup(user('u', null), { ...reply('a','u','needle','needle','needle'), apiBlockIndex: 6 });
    const { branch } = await window(end);
    const from = { branch, place: { message: 'a' as MessageUuid, block: 7 } };
    expect(await all('needle', from)).toEqual([['a', 6, 0]]);
    expect(await all('needle', from, 'later')).toEqual([['a', 8, 0]]);
    stop();
  });

  it('resumes in source coordinates when inline markup disappears across a cut, keeping adjacent hits distinct', async () => {
    const prefix = 'a'.repeat(22000);
    const text = prefix + '[name](outside) **needle** and **needle**' + 'z'.repeat(15000);
    const { all, window, stop } = setup(user('before', null), user('u', 'before', text));
    const { branch } = await window(end);
    expect((await all('needle')).length).toBe(2);
    expect((await all('needle', { branch, place: { message: 'before' as MessageUuid } }, 'later')).length).toBe(2);
    stop();
  });

  it('finds literal tags in the text the window renders, not HTML elements', async () => {
    const { all, stop } = setup(user('u', null, '<example>\n**word**\n</example>'));
    expect(await all('example')).toHaveLength(2);
    stop();
  });

  it('reads the Markdown the window draws beyond CommonMark: struck words, tables, tasks, and an address in place', async () => {
    const text = 'write me@maws.example first\n\nhello ~~big~~ world\n\n| one | ~~two~~ three |\n| --- | --- |\n| four | five |\n\n- [x] ship **it** now';
    const { all, search, stop } = setup(user('u', null, text));
    for (const words of ['hello big world', 'two three', 'ship it now']) expect(await all(words), words).toHaveLength(1);
    expect(await all('one two')).toEqual([]); // two cells
    expect((await search('first')).match?.start).toBe(text.indexOf('first'));
    stop();
  });

  it('keeps Find’s left-to-right nonoverlap alignment even when reading a long run backwards', async () => {
    const { search, stop } = setup(user('u', null, 'a'.repeat(20000)));
    const last = await search('aaa');
    expect(last.match?.start).toBe(19995);
    expect((await search('aaa', next(last))).match?.start).toBe(19992);
    stop();
  });

  it('yields progress even when two devices ask for the same cold row, with no reads after the deadline', async () => {
    const { file, places, source, window, stop } = setup(user('big', null, 'text'.repeat(100000) + 'needle'));
    await window(end, 8192);
    source.options.cache.dropFollow(1);
    file.ranges.length = 0;
    const input: HistoryFindInput = { of, words: 'needle', from: end, direction: 'earlier' };
    const expired = await places.find(input, source, performance.now() - 1);
    expect(expired).toMatchObject({ is: 'searched', done: false, match: null });
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(file.ranges).toHaveLength(0);
    const [a, b] = await Promise.all([places.find(input, source), places.find(input, source)]);
    expect([a, b].filter(answer => answer.is === 'searched' && answer.match)).not.toHaveLength(0);
    expect([a, b].every(answer => answer.is === 'searched' || answer.is === 'reading')).toBe(true);
    expect(file.ranges.reduce((sum, r) => sum + r.length, 0)).toBeLessThanOrEqual(file.size);
    stop();
  });

  it('does not spend an entire ask rereading a row the page cache could not hold', async () => {
    const { file, stop } = setup(user('u', null, 'needle' + 'a'.repeat(9 * 1024 * 1024)));
    const client = new Places(120000);
    const source = { conversation, appSessionId, path: file.path, open: () => file,
      options: { sessionId: conversation, appSessionId, agent: null, holders: () => 1, cache: new PageCache(0) } };
    const read = (from: From) => client.find({ of, words: 'needle', direction: 'earlier', from }, source);
    expect((await read(end)).is).toBe('reading');
    await new Promise<void>(resolve => setImmediate(resolve));
    let from: From = end;
    let seen = false;
    let total = 0;
    for (let i = 0; i < 30; i++) {
      file.ranges.length = 0;
      const result = await read(from);
      if (result.is === 'reading') {
        await new Promise<void>(resolve => setImmediate(resolve));
        continue;
      }
      if (result.is !== 'searched') throw Error(JSON.stringify(result));
      const bytes = file.ranges.reduce((sum,r) => sum + r.length, 0);
      expect(bytes).toBeLessThanOrEqual(8 * 1024 * 1024);
      total += bytes;
      if (result.match) { seen = true; break; }
      from = next(result);
    }
    expect(seen).toBe(true);
    expect(total).toBeLessThan(file.size * 1.1);
    client.stop();
    stop();
  });

  it('stops inside a huge prompt, yields to other work and opens on each hit, even across a cut', async () => {
    const text = 'needle ' + 'x'.repeat(1024 * 1024 - 10) + 'needle' + 'y'.repeat(8 * 1024 * 1024 - 3);
    const { file, search, window, stop } = setup(user('big', null, text), user('last', 'big'));
    await window(end, 8192);
    let from: From = end;
    const hits = [];
    let paused = false;
    for (let i = 0; i < 50; i++) {
      file.ranges.length = 0;
      let yielded = false;
      setImmediate(() => { yielded = true; });
      const answer = await search('needle', from);
      expect(file.ranges.reduce((total, r) => total + r.length, 0)).toBeLessThanOrEqual(8 * 1024 * 1024);
      if (!answer.done && !answer.match) { expect(yielded).toBe(true); paused = true; }
      if (answer.match) {
        const on = await window({ branch: answer.branch, on: answer.match.edge }, 8192);
        expect(on.events.map(pieceText).join('')).toContain('needle');
        hits.push(answer.match.start);
      }
      if (answer.done) break;
      from = next(answer);
    }
    expect(paused).toBe(true);
    expect(hits).toEqual([1024 * 1024 - 3, 0]);
    stop();
  });
});
