import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { appendFile, mkdtemp, writeFile, rm, rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ContentBlock } from '@shared/graph/events';
import { FIXTURE_DIR, TEST_FIXTURE_DIR } from '../../../test/support/fixtures';
import { recordedJoin } from '../../../test/support/recorded-joins';
import type { SearchCheckpoint } from '@shared/ipc/schema/fs';
import { relayedRow, replyRow } from '../../../test/support/relayed-rows';
import { SearchTextReader } from './search-text';

let reader: SearchTextReader;
beforeEach(() => { reader = new SearchTextReader(); });
afterEach(() => reader.stop());

it('bounds escaped wire pages and preserves the entire conversation, including one oversized record', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'maws-search-pages-'));
  try {
    const path = join(dir, 'session.jsonl');
    const body = 'x'.repeat(128 * 1024 - 1) + '\u{1F600}' + '\u0000회의'.repeat(100_000) + ' unique-tail';
    await writeFile(path, [
      { type: 'user', message: { content: body } },
      { type: 'assistant', message: { content: 'the last answer' } },
    ].map((row) => JSON.stringify(row)).join('\n'));
    let page = await reader.read(path);
    const stamp = { size: page.size, mtimeMs: page.mtimeMs };
    const pages: string[] = [];
    do {
      expect(Buffer.byteLength(JSON.stringify(page))).toBeLessThan(1024 * 1024);
      expect(page).toMatchObject(stamp);
      expect(page.text.slice(-1)).not.toMatch(/[\uD800-\uDBFF]/);
      expect(page.text.slice(0, 1)).not.toMatch(/[\uDC00-\uDFFF]/);
      pages.push(page.text);
      if (!page.cursor) break;
      // Continuation owns the open file, not a rescan/reopen of the path.
      if (pages.length === 1) await rename(path, join(dir, 'moved.jsonl'));
      page = await reader.read(path, page.cursor);
    } while (pages.length < 100);
    expect(page.cursor).toBeNull();
    expect(pages.length).toBeGreaterThan(2);
    expect(pages.join('')).toBe(body + '\nthe last answer');
  } finally { await rm(dir, { recursive: true }); }
});

it('indexes user and assistant text, not tool results, thinking, metadata or a torn line', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'maws-search-'));
  try {
    const path = join(dir, 'session.jsonl');
    const rows = [
      { type: 'user', message: { content: 'Find bg-finished' } },
      { type: 'assistant', message: { content: [{ type: 'thinking', thinking: 'private' }, { type: 'text', text: 'Done 회의' }, { type: 'tool_use', input: { hidden: 'secret' } }] } },
      { type: 'user', message: { content: [{ type: 'tool_result', content: 'large log' }] } },
      { type: 'user', isMeta: true, message: { content: 'metadata' } },
      { type: 'progress', message: { content: 'progress' } },
      { type: 'user', uuid: 'command', message: { content: '(no content)' } },
      { type: 'assistant', uuid: 'synthetic', message: { model: '<synthetic>', content: [{ type: 'text', text: 'No response requested.' }] } },
    ];
    await writeFile(path, rows.map((row) => JSON.stringify(row)).join('\n') + '\n{"type":"user"');
    const first = await reader.read(path);
    expect(first.text).toBe('Find bg-finished\nDone 회의');
    expect(first.cursor).toBeNull();
  } finally { await rm(dir, { recursive: true }); }
});

it('indexes a subagent’s message to the person and their reply, not what else a row like it says', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'maws-search-relayed-'));
  try {
    const path = join(dir, 'session.jsonl');
    const message = relayedRow({ from: 'Count the gauges', agentId: 'a1', text: 'Two gauges are off.', uuid: 'r1' });
    const rows = [message, replyRow({ to: 'Count the gauges', agentId: 'a1', text: 'Leave them.', uuid: 'r2' }), { ...message, pluginRow: { ...message.pluginRow, plugin: 'other' } }];
    await writeFile(path, rows.map((row) => `${JSON.stringify(row)}\n`).join(''));
    expect((await reader.read(path)).text).toBe('Two gauges are off.\nLeave them.');
  } finally { await rm(dir, { recursive: true }); }
});

// test/fixtures/transcript-to-human-final.jsonl: the to-human plugin's made-up answer after a final message said
// nothing, so a search never finds a session by its words; the turn's own text stays indexed.
it('does not index the to-human plugin’s answer after a final message', async () => {
  const page = await reader.read(join(TEST_FIXTURE_DIR, 'transcript-to-human-final.jsonl'));
  expect(page.text).toBe('Run the stages and tell me how it went.\nLooking first.');
  expect(page.cursor).toBeNull();
});

// An incremental pass: the index keeps a pass's checkpoint with its text and offers it back to the next pass.
async function pass(path: string, resume?: SearchCheckpoint) {
  let page = await reader.read(path, undefined, resume);
  const { from } = page;
  let text = page.text;
  while (page.cursor) { page = await reader.read(path, page.cursor); text += page.text; }
  return { text, from, checkpoint: page.checkpoint! };
}
const turn = (i: number) => JSON.stringify({ type: i % 2 ? 'assistant' : 'user', message: { content: i % 3 === 0 ? [{ type: 'text', text: `turn ${i} 회의 \u{1F600}` }, { type: 'text', text: `second ${i}` }] : `turn ${i} 회의` } });
const noise = JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', content: 'log' }] } });

it('resumes at the last complete line and equals a full pass across appends that split a line, a character or a record', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'maws-search-incremental-'));
  try {
    const path = join(dir, 'session.jsonl');
    const whole = [...Array.from({ length: 12 }, (_, i) => [turn(i), noise]).flat(), turn(99)].join('\n') + '\n';
    const bytes = Buffer.from(whole);
    // Cut at every kind of place: mid-line, mid-character (the Korean and the emoji are multi-byte), on a newline, after
    // a last line that has no newline yet but is complete.
    const cuts = [7, 61, 100, 133, 134, 135, 300, 411, 412, 640, 700, bytes.length - 1, bytes.length];
    let resume: SearchCheckpoint | undefined;
    let stored = '';
    let resumed = 0;
    for (const cut of cuts) {
      await writeFile(path, bytes.subarray(0, cut));
      const step = await pass(path, resume);
      if (resume && step.from > 0) resumed += 1;
      stored = step.from > 0 ? stored + step.text : step.text;
      const full = await new SearchTextReader().read(path); // a fresh pass over the same file
      expect(stored).toBe(full.text);
      resume = step.checkpoint;
    }
    expect(resumed).toBeGreaterThan(8);
    expect(stored).toContain('turn 99');
  } finally { await rm(dir, { recursive: true }); }
});

it('does a full pass when the file was truncated, rewritten in place, replaced, or its head changed', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'maws-search-incremental-'));
  try {
    const path = join(dir, 'session.jsonl');
    const original = Array.from({ length: 40 }, (_, i) => turn(i)).join('\n') + '\n';
    await writeFile(path, original);
    const { checkpoint } = await pass(path);
    expect(checkpoint.offset).toBe(Buffer.byteLength(original));
    const expectFull = async (resume: SearchCheckpoint | undefined = checkpoint) => {
      const step = await pass(path, resume);
      const full = await new SearchTextReader().read(path);
      expect(step.from).toBe(0);
      expect(step.text).toBe(full.text);
    };
    // Resuming from the unchanged file does resume.
    expect((await pass(path, checkpoint)).from).toBe(checkpoint.offset);
    // Truncated below the offset.
    await writeFile(path, original.slice(0, 300));
    await expectFull();
    // Rewritten in place, longer than before, with a different first line.
    await writeFile(path, [turn(500), ...Array.from({ length: 80 }, (_, i) => turn(i))].join('\n') + '\n');
    await expectFull();
    // Rewritten in place to the same size and head, with a different last stretch before the offset.
    await writeFile(path, original.slice(0, original.length - 12) + 'x'.repeat(11) + '\n');
    await expectFull();
    // Replaced by another file with the same content: a different inode.
    await writeFile(join(dir, 'other.jsonl'), original);
    await rename(join(dir, 'other.jsonl'), path);
    await expectFull();
  } finally { await rm(dir, { recursive: true }); }
});

it('fails a resumed pass whose already-indexed prefix was rewritten while it ran, instead of publishing a checkpoint over it', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'maws-search-incremental-'));
  try {
    const path = join(dir, 'session.jsonl');
    const head = JSON.stringify({ type: 'user', message: { content: 'old-head' } });
    await writeFile(path, head + '\n');
    const first = await pass(path);
    const big = JSON.stringify({ type: 'assistant', message: { content: 'word '.repeat(60_000) } }); // several pages
    await appendFile(path, big + '\n');
    const page = await reader.read(path, undefined, first.checkpoint);
    expect(page.from).toBe(first.checkpoint.offset);
    expect(page.cursor).not.toBeNull();
    await writeFile(path, Buffer.from(JSON.stringify({ type: 'user', message: { content: 'new-head' } }) + '\n' + big + '\n'));
    let next = page;
    await expect((async () => { while (next.cursor) next = await reader.read(path, next.cursor); })()).rejects.toThrow('rewritten');
  } finally { await rm(dir, { recursive: true }); }
});

// Ticket 704 (docs/doperpowers/plans/2026-11-15-envelope-split.md, M3; ruling A; Acceptance 9): outside the transcript an
// answer reads as nothing. The engine's file holds one `user` line for a joined message, the person's prompt and MAWS's
// answer envelope as one text; the real worker reads it over the recorded file's bytes and indexes the person's words
// alone. What it should give is the text of the same file with that line holding the prompt as MAWS wrote it (the
// recording's own member), or no line where every member was an envelope.
const uxwave = (name: string) => join(FIXTURE_DIR, 'uxwave', `${name}.transcript.jsonl`);
const ENVELOPE_MARKS = ['[MAWS ask', '```json'];
const holdsEnvelope = (text: string) => ENVELOPE_MARKS.some((mark) => text.includes(mark));
const promptTexts = (prompt: string | ContentBlock[] | null): string[] =>
  prompt === null ? [] : typeof prompt === 'string' ? [prompt] : prompt.flatMap((block) => (block.type === 'text' && typeof block.text === 'string' ? [block.text] : []));

// The recorded file with the joined line cut by hand to its prompt member
function cutByHand(name: string): string {
  const { joined, prompt } = recordedJoin(name);
  const lines = readFileSync(uxwave(name), 'utf8').split('\n');
  const rows = lines.map((line) => (line === '' ? null : (JSON.parse(line) as { type?: string; uuid?: string; message: { content: unknown } })));
  const at = rows.findIndex((row) => row?.type === 'user' && row.uuid === joined.uuid);
  expect(at).toBeGreaterThan(-1);
  const row = rows[at]!;
  if (prompt === null) lines.splice(at, 1);
  else lines[at] = JSON.stringify({ ...row, message: { ...row.message, content: prompt } });
  return lines.join('\n');
}

async function wholeText(path: string): Promise<string> {
  let page = await reader.read(path);
  let text = page.text;
  while (page.cursor) { page = await reader.read(path, page.cursor); text += page.text; }
  return text;
}

describe('a joined answer in the engine’s file (ticket 704)', () => {
  it.each(['u704-end-prompt-first-1', 'u704-end-two-envelopes-1', 'u704-end-image-1'])('%s: the real worker indexes the person’s prompt and nothing of the envelope; every other row as today', async (name) => {
    const dir = await mkdtemp(join(tmpdir(), 'maws-search-704-'));
    try {
      const text = await wholeText(uxwave(name));
      for (const words of promptTexts(recordedJoin(name).prompt)) expect(text).toContain(words);
      expect(holdsEnvelope(text)).toBe(false);
      const cut = join(dir, 'cut.jsonl');
      await writeFile(cut, cutByHand(name));
      expect(text).toBe(await wholeText(cut));
    } finally { await rm(dir, { recursive: true }); }
  });
});

// Board ticket 715: a row whose origin names a kind no reader knows. The backfill lowers that origin to none, so the
// split reads the row as a person's and takes its envelope out; the worker reads it as the split does.
describe('made by hand: a person’s words and an envelope in a row of an origin kind no reader knows (ticket 715)', () => {
  const envelope = recordedJoin('u704-end-env-first-1').envelopes[0]!;
  const row = { type: 'user', uuid: 'b0b0b0b0-0000-4000-8000-000000000715', parentUuid: null, timestamp: '2026-11-19T10:00:00.000Z', origin: { kind: 'a-later-kind' }, message: { role: 'user', content: `Words of the person.\n${envelope}` } };

  it('the search text: the person’s words, nothing of the envelope', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'maws-search-715-'));
    try {
      const path = join(dir, 'session.jsonl');
      await writeFile(path, `${JSON.stringify(row)}\n${JSON.stringify({ ...row, uuid: 'b0b0b0b0-0000-4000-8000-000000000716', origin: { kind: 'peer' } })}\n`);
      expect(await wholeText(path)).toBe(`Words of the person.\n${row.message.content}`); // a peer's row, a kind the readers know, as today
    } finally { await rm(dir, { recursive: true }); }
  });
});

describe('made by hand: a prompt a plugin submitted', () => {
  it('the search text: the plugin’s words, nothing of the engine’s framing', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'maws-search-plugin-'));
    try {
      const path = join(dir, 'session.jsonl');
      const content = 'The tracker plugin sent a message:\nItem 7 changed state.\n\nThis is how Claude Code surfaces a prompt a plugin submits between turns.';
      await writeFile(path, `${JSON.stringify({ type: 'user', uuid: 'b0b0b0b0-0000-4000-8000-000000000717', parentUuid: null, timestamp: '2026-12-24T10:00:00.000Z', origin: { kind: 'plugin', name: 'tracker' }, pluginPrompt: { name: 'tracker', text: 'Item 7 changed state.' }, message: { role: 'user', content } })}\n`);
      expect(await wholeText(path)).toBe('Item 7 changed state.');
    } finally { await rm(dir, { recursive: true }); }
  });
});

// The branch panel's finding 2 and the landing session's ruling (2026-11-16): a shell row is no person's text to read
// envelopes out of. The worker passes it over by the backfill's own test of a shell row (`parseBash`, run from its
// source), so the search text holds what the window draws of it: the whole command, the whole output.
describe('made by hand: a shell row that holds a literal envelope (ticket 704)', () => {
  const envelope = recordedJoin('u704-end-env-first-1').envelopes[0]!;
  const INPUT = `<bash-input>cat > note.md <<'EOF'\n${envelope}\nEOF</bash-input>`;
  const OUTPUT = `<bash-stdout>Wrote the note:\n${envelope}\ndone</bash-stdout><bash-stderr></bash-stderr><bash-exit-code>0</bash-exit-code>`;
  const rows = [
    { type: 'user', uuid: 'b0b0b0b0-0000-4000-8000-000000000701', parentUuid: null, timestamp: '2026-11-16T10:00:00.000Z', origin: { kind: 'human' }, message: { role: 'user', content: INPUT } },
    { type: 'user', uuid: 'b0b0b0b0-0000-4000-8000-000000000702', parentUuid: 'b0b0b0b0-0000-4000-8000-000000000701', timestamp: '2026-11-16T10:00:01.000Z', message: { role: 'user', content: OUTPUT } },
  ];

  it('the search text over a person’s <bash-input> row holding a heredoc envelope, and over a shell output row holding one, holds the whole command and the whole output', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'maws-search-704-'));
    try {
      const path = join(dir, 'session.jsonl');
      await writeFile(path, rows.map((row) => JSON.stringify(row)).join('\n') + '\n');
      expect(await wholeText(path)).toBe(`${INPUT}\n${OUTPUT}`);
    } finally { await rm(dir, { recursive: true }); }
  });
});

it('names the original message and block on each part of a page-spanning reply', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'maws-search-places-'));
  try {
    const path = join(dir, 'session.jsonl');
    await writeFile(path, [
      { type: 'user', uuid: 'first', message: { content: 'hello' } },
      { type: 'assistant', uuid: 'second', message: { content: [{ type: 'thinking', thinking: 'secret' }, { type: 'text', text: 'a'.repeat(140000) }] } },
      { type: 'user', uuid: 'third', message: { content: 'end' } },
    ].map((row) => JSON.stringify(row)).join('\n'));
    const page = await reader.read(path);
    expect(page.spans).toEqual([[0, 'first'], [5, 'second', 1]]);
    const tail = await reader.read(path, page.cursor!);
    expect(tail.spans).toEqual([[0, 'second', 1], [tail.text.indexOf('\nend'), 'third']]);
  } finally { await rm(dir, { recursive: true }); }
});
