import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { consentMessage, readArrivals } from '@shared/engine/arrival';
import { GRANT_ONE, GRANT_OPENING, neutraliseGrant } from '@shared/engine/grant';
import { SHEET_RING_DROP } from '@shared/maws/sheet-ring';
import type { SessionEvent } from '@shared/graph/events';
import type { SessionId } from '@shared/graph/ids';
import { marksOf } from '@shared/owner/marks';
import { messageLine, previewLine } from '@shared/owner/preview';
import { finishedTextOf } from '@shared/owner/to-human-items';
import { TRANSCRIPT_MARKS_MAX } from '@shared/wire/store';
import { currentChain, type TranscriptRecord } from '@shared/wire/transcript';
import { FIXTURE_DIR, loadJournal, loadTranscriptFixture, TEST_FIXTURE_DIR } from '../../../test/support/fixtures';
import { recordedJoin } from '../../../test/support/recorded-joins'; // ticket 704
import { createBackfillContext, recordToEvents } from './backfill';
import { headCwd, HEAD_TAIL_BYTES, lineCwd, summarize } from './summarize';

const PARENT_FIXTURE = join(TEST_FIXTURE_DIR, 'transcripts/subagent-parent.jsonl');
// The session id is the file name under projects/<slug>/ (§4.3); the fixture copy carries its own name, so the
// summariser is given the path the file has in the store.
const PARENT_PATH = '/Users/new/.claude/projects/-private-tmp-maws-probe-WmHZ2j/9a1d4262-0b43-46ad-acb9-5982f31d209c.jsonl';

function headAndTail(bytes: Buffer): { head: Buffer; tail: Buffer } {
  if (bytes.length <= HEAD_TAIL_BYTES) return { head: bytes, tail: bytes };
  return { head: bytes.subarray(0, HEAD_TAIL_BYTES), tail: bytes.subarray(bytes.length - HEAD_TAIL_BYTES) };
}

const line = (record: object) => JSON.stringify(record) + '\n';
const records0 = () => loadTranscriptFixture('subagent-parent').filter((r) => typeof r.uuid === 'string' && r.parentUuid === null);

describe('head and tail summary', () => {
  it('summarises subagent-parent.jsonl from its 64 KiB windows', () => {
    const bytes = readFileSync(PARENT_FIXTURE);
    expect(bytes.length).toBeGreaterThan(HEAD_TAIL_BYTES); // head and tail are distinct windows for this file
    const stat = statSync(PARENT_FIXTURE);
    const { head, tail } = headAndTail(bytes);
    const summary = summarize(head, tail, { size: stat.size, mtimeMs: stat.mtimeMs, birthtimeMs: stat.birthtimeMs }, PARENT_PATH, '-private-tmp-maws-probe-WmHZ2j');

    expect(summary.sessionId).toBe('9a1d4262-0b43-46ad-acb9-5982f31d209c');
    expect(summary.transcriptPath).toBe(PARENT_PATH);
    expect(summary.slug).toBe('-private-tmp-maws-probe-WmHZ2j');
    expect(summary.directory).toBe('/private/tmp/maws-probe-WmHZ2j');
    expect(summary.relocatedCwd).toBeNull();
    expect(summary.size).toBe(stat.size);
    expect(summary.mtimeMs).toBe(stat.mtimeMs);
    expect(summary.birthtimeMs).toBe(stat.birthtimeMs); // E3: orders a fork family (A-16)
    expect(summary.rootUuid).toBe(records0()[0]?.uuid);
    expect(summary.engineVersion).toBe('2.1.283');
    expect(summary.gitBranch).toBe('master');
    expect(summary.entrypoint).toBe('sdk-ts');
    expect(summary.hasMessages).toBe(true);
    expect(summary.aiTitle).toBe('Parallel agent subagents reading files');
    expect(summary.customTitle).toBeNull();
    expect(summary.firstPrompt).toMatch(/^Dispatch two general-purpose Agent subagents/);
    expect(summary.sessionKind).toBeNull();

    const records = loadTranscriptFixture('subagent-parent');
    const chain = currentChain(records);
    expect(summary.leafUuid).toBe(chain.leaf?.uuid);
    const withUuid = records.filter((r) => typeof r.uuid === 'string');
    expect(summary.firstRecordAt).toBe(withUuid[0].timestamp);
    expect(summary.lastRecordAt).toBe(withUuid.at(-1)?.timestamp);
    const lastAssistant = [...records].reverse().find((r) => r.type === 'assistant');
    const lastText = (lastAssistant?.message as { content: { type: string; text?: string }[] }).content.find((b) => b.type === 'text')?.text;
    expect(summary.lastAssistantText).toBe(previewLine(lastText!, 200)); // E11 F2b: the preview, not the raw text
  });

  // W13: a session resumed after an update was last written by the newer engine, as its live status says
  it('takes the latest version that wrote the file', () => {
    const text =
      line({ type: 'user', uuid: 'u1', parentUuid: null, cwd: '/first', version: '2.1.283', timestamp: '2026-09-28T10:00:00.000Z', message: { role: 'user', content: 'Hello' } }) +
      line({ type: 'assistant', uuid: 'a1', parentUuid: 'u1', cwd: '/first', version: '2.1.283', timestamp: '2026-09-28T10:00:01.000Z', message: { role: 'assistant', content: [{ type: 'text', text: 'Hi' }] } }) +
      line({ type: 'user', uuid: 'u2', parentUuid: 'a1', cwd: '/first', version: '2.1.287', timestamp: '2026-10-01T10:00:00.000Z', message: { role: 'user', content: 'Again' } }) +
      line({ type: 'last-prompt', lastPrompt: 'Again', leafUuid: 'u2', sessionId: 'S' });
    const bytes = Buffer.from(text, 'utf8');
    expect(summarize(bytes, bytes, { size: bytes.length, mtimeMs: 5, birthtimeMs: 0 }, '/store/projects/-first/S.jsonl', '-first').engineVersion).toBe('2.1.287');
  });

  it('takes the last title, prompt, branch and relocation in the tail, the first cwd in the head', () => {
    const text =
      line({ type: 'user', uuid: 'u1', parentUuid: null, cwd: '/first', version: '2.1.283', gitBranch: 'main', entrypoint: 'cli', sessionKind: 'bg', timestamp: '2026-09-28T10:00:00.000Z', message: { role: 'user', content: 'Hello there' } }) +
      line({ type: 'custom-title', customTitle: 'First name', sessionId: 'S' }) +
      line({ type: 'ai-title', aiTitle: 'Generated', sessionId: 'S' }) +
      line({ type: 'assistant', uuid: 'a1', parentUuid: 'u1', cwd: '/elsewhere', gitBranch: 'feature', timestamp: '2026-09-28T10:00:01.000Z', message: { role: 'assistant', content: [{ type: 'text', text: 'Reply one' }] } }) +
      line({ type: 'progress', uuid: 'p1', parentUuid: 'a1', timestamp: '2026-09-28T10:00:02.000Z' }) +
      line({ type: 'custom-title', customTitle: 'Second name', sessionId: 'S' }) +
      line({ type: 'relocated', relocatedCwd: '/moved', sessionId: 'S' }) +
      line({ type: 'last-prompt', lastPrompt: 'Hello there', leafUuid: 'a1', sessionId: 'S' });
    const bytes = Buffer.from(text, 'utf8');
    const summary = summarize(bytes, bytes, { size: bytes.length, mtimeMs: 5, birthtimeMs: 0 }, '/store/projects/-first/S.jsonl', '-first');
    expect(summary.sessionId).toBe('S');
    expect(summary.directory).toBe('/first');
    expect(summary.relocatedCwd).toBe('/moved');
    expect(summary.customTitle).toBe('Second name');
    expect(summary.aiTitle).toBe('Generated');
    expect(summary.firstPrompt).toBe('Hello there');
    expect(summary.gitBranch).toBe('feature');
    expect(summary.engineVersion).toBe('2.1.283');
    expect(summary.entrypoint).toBe('cli');
    expect(summary.sessionKind).toBe('bg');
    expect(summary.hasMessages).toBe(true);
    expect(summary.leafUuid).toBe('a1'); // the progress record never counts as the leaf
    expect(summary.lastRecordAt).toBe('2026-09-28T10:00:02.000Z');
    expect(summary.firstRecordAt).toBe('2026-09-28T10:00:00.000Z');
    expect(summary.lastAssistantText).toBe('Reply one');
  });

  // Debt wave 4, the title rule (charter §19, the C12 review rulings, item (1)): a `none`-source title is the
  // conversation's first human prompt; the engine's `last-prompt` follows the latest prompt, a relay's steer included.
  // E11 F2b (plan 2.6): the last answer is kept as its preview, chosen from the whole block before the 200-character cap
  it('keeps the last answer as its owner-aware preview: the essential text, not the "<to-human>" its first line holds', () => {
    const report = `<to-human>\n${'context '.repeat(40)}\n<essential>Decisive: the cache is stale.</essential>\n</to-human>`;
    const text =
      line({ type: 'user', uuid: 'u1', parentUuid: null, cwd: '/d', timestamp: '2026-09-29T10:00:00.000Z', message: { role: 'user', content: 'Check the cache' } }) +
      line({ type: 'assistant', uuid: 'a1', parentUuid: 'u1', timestamp: '2026-09-29T10:00:01.000Z', message: { role: 'assistant', content: [{ type: 'text', text: report }] } });
    const bytes = Buffer.from(text, 'utf8');
    expect(summarize(bytes, bytes, { size: bytes.length, mtimeMs: 1, birthtimeMs: 0 }, '/p/S.jsonl', '-p').lastAssistantText).toBe('Decisive: the cache is stale.');
  });

  it("the prompt is the conversation's first, never a later prompt or a relay's steer that the engine's last-prompt names", () => {
    const steer = 'Relay to agent a7aea42f9bed9b3ea with SendMessage, verbatim, then continue what you were doing: Say PING in your next inbox line';
    const text =
      line({ type: 'user', uuid: 'u1', parentUuid: null, cwd: '/d', timestamp: '2026-09-29T10:00:00.000Z', message: { role: 'user', content: 'Fix the drag handle' } }) +
      line({ type: 'assistant', uuid: 'a1', parentUuid: 'u1', timestamp: '2026-09-29T10:00:01.000Z', message: { role: 'assistant', content: [{ type: 'text', text: 'On it.' }] } }) +
      line({ type: 'last-prompt', lastPrompt: 'Fix the drag handle', leafUuid: 'a1', sessionId: 'S' }) +
      line({ type: 'user', uuid: 'u2', parentUuid: 'a1', timestamp: '2026-09-29T10:00:02.000Z', message: { role: 'user', content: steer } }) +
      line({ type: 'last-prompt', lastPrompt: steer, leafUuid: 'u2', sessionId: 'S' });
    const bytes = Buffer.from(text, 'utf8');
    expect(summarize(bytes, bytes, { size: bytes.length, mtimeMs: 1, birthtimeMs: 0 }, '/p/S.jsonl', '-p').firstPrompt).toBe('Fix the drag handle');

    // a real terminal transcript with three prompts: last-prompt ends on the third
    const real = readFileSync(join(TEST_FIXTURE_DIR, 'transcripts/rewind-terminal.jsonl'));
    const windows = headAndTail(real);
    expect(summarize(windows.head, windows.tail, { size: real.length, mtimeMs: 1, birthtimeMs: 0 }, '/p/a76ad588-e4b4-4a99-bf4e-69287514916f.jsonl', '-p').firstPrompt).toBe('Remember APPLE.');
  });

  // W9 (H2): the engine writes `"gitBranch":"HEAD"` in a folder that is no repository (and for a detached checkout)
  it('takes no branch from HEAD or an empty gitBranch, the latest record deciding', () => {
    const real = readFileSync(join(TEST_FIXTURE_DIR, 'transcripts/rewind-terminal.jsonl'));
    expect(real.toString('utf8')).toContain('"gitBranch":"HEAD"');
    const windows = headAndTail(real);
    expect(summarize(windows.head, windows.tail, { size: real.length, mtimeMs: 1, birthtimeMs: 0 }, '/p/a76ad588-e4b4-4a99-bf4e-69287514916f.jsonl', '-p').gitBranch).toBeNull();
    const of = (...branches: string[]) => {
      const bytes = Buffer.from(branches.map((gitBranch, i) => line({ type: 'user', uuid: `u${i}`, parentUuid: i === 0 ? null : `u${i - 1}`, cwd: '/d', gitBranch, message: { role: 'user', content: 'go' } })).join(''), 'utf8');
      return summarize(bytes, bytes, { size: bytes.length, mtimeMs: 1, birthtimeMs: 0 }, '/p/S.jsonl', '-p').gitBranch;
    };
    expect([of(''), of('main', 'HEAD'), of('HEAD', 'main')]).toEqual([null, null, 'main']);
  });

  it('a bash-mode first prompt is the command as the terminal shows it, `! <command>`, never its tags', () => {
    const text =
      line({ type: 'user', uuid: 'u1', parentUuid: null, cwd: '/d', message: { role: 'user', content: '<bash-input>git status</bash-input>' } }) +
      line({ type: 'user', uuid: 'u2', parentUuid: 'u1', message: { role: 'user', content: '<bash-stdout>clean</bash-stdout><bash-stderr></bash-stderr>' } }) +
      line({ type: 'user', uuid: 'u3', parentUuid: 'u2', message: { role: 'user', content: 'Now fix the drag handle' } });
    const bytes = Buffer.from(text, 'utf8');
    expect(summarize(bytes, bytes, { size: bytes.length, mtimeMs: 1, birthtimeMs: 0 }, '/p/S.jsonl', '-p').firstPrompt).toBe('! git status');
  });

  // W11 (I1): an empty first text block titled the session blank; the block with words is the prompt
  it('a prompt a plugin submitted is not the person’s: the session is titled by what the person wrote after it, and by nothing while they wrote nothing', () => {
    const framed = 'The tracker plugin sent a message:\nItem 7 changed state.\n\nThis is how Claude Code surfaces a prompt a plugin submits between turns.';
    const byPlugin = line({ type: 'user', uuid: 'u1', parentUuid: null, cwd: '/d', origin: { kind: 'plugin', name: 'tracker' }, promptSource: 'system', pluginPrompt: { name: 'tracker', text: 'Item 7 changed state.' }, message: { role: 'user', content: framed } });
    const lastPrompt = line({ type: 'last-prompt', lastPrompt: framed.replaceAll('\n', ' '), sessionId: 'S' });
    const titled = (text: string) => {
      const bytes = Buffer.from(text, 'utf8');
      return summarize(bytes, bytes, { size: bytes.length, mtimeMs: 1, birthtimeMs: 0 }, '/p/S.jsonl', '-p').firstPrompt;
    };
    expect(titled(byPlugin + lastPrompt + line({ type: 'user', uuid: 'u2', parentUuid: 'u1', message: { role: 'user', content: 'Close item 8 too' } }))).toBe('Close item 8 too');
    expect(titled(byPlugin + lastPrompt)).toBeNull();
  });

  it('an empty text block is no prompt: the first block with words is, else the next user record', () => {
    const text =
      line({ type: 'user', uuid: 'u1', parentUuid: null, cwd: '/d', message: { role: 'user', content: [{ type: 'text', text: '' }, { type: 'text', text: 'Fix the drag handle' }] } }) +
      line({ type: 'user', uuid: 'u2', parentUuid: 'u1', message: { role: 'user', content: 'later' } });
    const bytes = Buffer.from(text, 'utf8');
    expect(summarize(bytes, bytes, { size: bytes.length, mtimeMs: 1, birthtimeMs: 0 }, '/p/S.jsonl', '-p').firstPrompt).toBe('Fix the drag handle');
    const blank =
      line({ type: 'user', uuid: 'u1', parentUuid: null, cwd: '/d', message: { role: 'user', content: [{ type: 'text', text: '  ' }] } }) +
      line({ type: 'user', uuid: 'u2', parentUuid: 'u1', message: { role: 'user', content: 'Then this one' } });
    const blankBytes = Buffer.from(blank, 'utf8');
    expect(summarize(blankBytes, blankBytes, { size: blankBytes.length, mtimeMs: 1, birthtimeMs: 0 }, '/p/S.jsonl', '-p').firstPrompt).toBe('Then this one');
  });

  // P5 O9 (the M8 sitting, engine 2.1.312): `(no content)` is the engine's word for a message with none, here what a
  // plugin's start-up left before the first prompt; the session titled "(no content)"
  it('a record of no content is no prompt: the first with words is', () => {
    const doperpowers = { kind: 'plugin', name: 'doperpowers' };
    const text =
      line({ type: 'user', uuid: 'c1', parentUuid: null, cwd: '/d', isMeta: true, origin: doperpowers, message: { role: 'user', content: '(no content)' } }) +
      line({ type: 'user', uuid: 'c2', parentUuid: 'c1', cwd: '/d', origin: doperpowers, message: { role: 'user', content: '(no content)' } }) +
      line({ type: 'system', subtype: 'local_command', uuid: 'c3', parentUuid: 'c2', content: '(no content)', commandRun: { command: 'reload-plugins', args: '' } }) +
      line({ type: 'user', uuid: 'u1', parentUuid: 'c3', message: { role: 'user', content: 'hi' } });
    const bytes = Buffer.from(text, 'utf8');
    expect(summarize(bytes, bytes, { size: bytes.length, mtimeMs: 1, birthtimeMs: 0 }, '/p/S.jsonl', '-p').firstPrompt).toBe('hi');
  });

  it('a first prompt longer than the head window falls back to the earliest last-prompt the windows hold', () => {
    const big = line({ parentUuid: null, type: 'user', uuid: 'u1', timestamp: '2026-09-29T10:00:00.000Z', cwd: '/d', message: { role: 'user', content: 'y'.repeat(150 * 1024) } });
    const rest =
      line({ type: 'last-prompt', lastPrompt: 'yyyy…', leafUuid: 'u1', sessionId: 'S' }) +
      line({ type: 'user', uuid: 'u2', parentUuid: 'u1', timestamp: '2026-09-29T10:00:02.000Z', message: { role: 'user', content: 'a steer' } }) +
      line({ type: 'last-prompt', lastPrompt: 'a steer', leafUuid: 'u2', sessionId: 'S' });
    const whole = Buffer.from(big + rest, 'utf8');
    const windows = headAndTail(whole);
    expect(summarize(windows.head, windows.tail, { size: whole.length, mtimeMs: 1, birthtimeMs: 0 }, '/p/S.jsonl', '-p').firstPrompt).toBe('yyyy…');
  });

  it("takes no title from the engine's word for a message with no content, which its last-prompt can repeat", () => {
    const empty = line({ type: 'user', uuid: 'u1', parentUuid: null, cwd: '/d', message: { role: 'user', content: '(no content)' } }) + line({ type: 'last-prompt', lastPrompt: '(no content)', leafUuid: 'u1', sessionId: 'S' });
    const read = (text: string) => {
      const { head, tail } = headAndTail(Buffer.from(text, 'utf8'));
      return summarize(head, tail, { size: text.length, mtimeMs: 1, birthtimeMs: 0 }, '/p/S.jsonl', '-p').firstPrompt;
    };
    expect(read(empty)).toBeNull();
    expect(read(empty + line({ type: 'last-prompt', lastPrompt: 'Fix the drag handle', leafUuid: 'u2', sessionId: 'S' }))).toBe('Fix the drag handle');
  });

  it('takes the custom title from the tail record, else the custom-title.json sidecar, else the head record (SPEC 35.14.3)', () => {
    const filler = line({ type: 'attachment', uuid: 'f1', parentUuid: 'u1', attachment: { type: 'x', text: 'y'.repeat(HEAD_TAIL_BYTES) } });
    const headOnly = Buffer.from(
      line({ type: 'user', uuid: 'u1', parentUuid: null, cwd: '/d', message: { role: 'user', content: 'hi' } }) +
        line({ type: 'custom-title', customTitle: 'In the head', sessionId: 'S' }) +
        filler +
        line({ type: 'assistant', uuid: 'a1', parentUuid: 'f1', message: { role: 'assistant', content: [{ type: 'text', text: 'ok' }] } }),
      'utf8',
    );
    const windows = headAndTail(headOnly);
    const stat = { size: headOnly.length, mtimeMs: 1, birthtimeMs: 0 };
    expect(summarize(windows.head, windows.tail, stat, '/p/S.jsonl', '-p').customTitle).toBe('In the head');
    expect(summarize(windows.head, windows.tail, stat, '/p/S.jsonl', '-p', 'From the sidecar').customTitle).toBe('From the sidecar');

    const inTail = Buffer.concat([headOnly, Buffer.from(line({ type: 'custom-title', customTitle: 'In the tail', sessionId: 'S' }), 'utf8')]);
    const tailWindows = headAndTail(inTail);
    expect(summarize(tailWindows.head, tailWindows.tail, { size: inTail.length, mtimeMs: 1, birthtimeMs: 0 }, '/p/S.jsonl', '-p', 'From the sidecar').customTitle).toBe('In the tail');
  });

  it('falls back to the first user text for the prompt, clears an empty custom title, and reads a bookkeeping-only file as having no messages', () => {
    const text =
      line({ type: 'user', uuid: 'u1', parentUuid: null, cwd: '/d', timestamp: '2026-09-28T10:00:00.000Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: 'x' }] } }) +
      line({ type: 'user', uuid: 'u2', parentUuid: 'u1', isMeta: true, message: { role: 'user', content: 'meta text' } }) +
      line({ type: 'user', uuid: 'u3', parentUuid: 'u2', message: { role: 'user', content: 'x'.repeat(300) } }) +
      line({ type: 'custom-title', customTitle: '', sessionId: 'S' });
    const bytes = Buffer.from(text, 'utf8');
    const summary = summarize(bytes, bytes, { size: bytes.length, mtimeMs: 1, birthtimeMs: 0 }, '/p/S.jsonl', '-p');
    expect(summary.firstPrompt).toBe('x'.repeat(200));
    expect(summary.customTitle).toBeNull();
    expect(summary.lastAssistantText).toBeNull();

    const bookkeeping = Buffer.from(line({ type: 'queue-operation', operation: 'enqueue', sessionId: 'S' }) + line({ type: 'cost-state', sessionId: 'S' }), 'utf8');
    const empty = summarize(bookkeeping, bookkeeping, { size: bookkeeping.length, mtimeMs: 1, birthtimeMs: 0 }, '/p/S.jsonl', '-p');
    expect(empty.hasMessages).toBe(false);
    expect(empty.directory).toBeNull();
    expect(empty.leafUuid).toBeNull();
    expect(empty.firstPrompt).toBeNull();
  });

  it('a first record longer than the head window still yields its top-level string fields from the fragment', () => {
    // 150 KB first user record with the session's facts before the long prompt; only its first 64 KiB reach the head.
    const big = line({ parentUuid: null, type: 'user', uuid: 'u1', timestamp: '2026-09-28T10:00:00.000Z', cwd: '/private/tmp/long-prompt', sessionId: 'S', version: '2.1.283', gitBranch: 'topic', entrypoint: 'cli', message: { role: 'user', content: 'y'.repeat(150 * 1024) } });
    const tailRecord = line({ type: 'assistant', uuid: 'a1', parentUuid: 'u1', timestamp: '2026-09-28T10:00:05.000Z', gitBranch: 'topic', message: { role: 'assistant', content: [{ type: 'text', text: 'done' }] } });
    const whole = Buffer.from(big + tailRecord, 'utf8');
    expect(whole.length).toBeGreaterThan(2 * HEAD_TAIL_BYTES);
    const summary = summarize(headAndTail(whole).head, headAndTail(whole).tail, { size: whole.length, mtimeMs: 1, birthtimeMs: 0 }, '/p/S.jsonl', '-p');
    expect(summary.directory).toBe('/private/tmp/long-prompt');
    expect(summary.engineVersion).toBe('2.1.283');
    expect(summary.entrypoint).toBe('cli');
    expect(summary.gitBranch).toBe('topic');
    expect(summary.firstRecordAt).toBe('2026-09-28T10:00:00.000Z');
    expect(summary.lastRecordAt).toBe('2026-09-28T10:00:05.000Z');
    expect(summary.leafUuid).toBe('a1');
    expect(summary.hasMessages).toBe(true);
    // The fragment of the same record at the start of the tail is not mistaken for the leaf or a whole record.
    expect(summary.lastAssistantText).toBe('done');
  });

  it('a nested uuid, cwd or gitBranch inside a tool input never masquerades as the record\'s in a head fragment', () => {
    // A 150 KB assistant record: real top-level facts first, then a tool input carrying the same keys, then padding.
    const big = line({
      parentUuid: null, type: 'assistant', uuid: 'real-message', gitBranch: 'main', cwd: '/real', timestamp: '2026-09-28T10:00:00.000Z', version: '2.1.283',
      message: { id: 'm', model: 'x', content: [{ type: 'tool_use', id: 't', name: 'Write', input: { uuid: 'nested-input-uuid', gitBranch: 'nested-input-branch', cwd: '/nested', content: 'y'.repeat(150 * 1024) } }] },
    });
    const whole = Buffer.from(big, 'utf8');
    const summary = summarize(headAndTail(whole).head, headAndTail(whole).tail, { size: whole.length, mtimeMs: 1, birthtimeMs: 0 }, '/p/S.jsonl', '-p');
    expect(summary.leafUuid).toBe('real-message');
    expect(summary.gitBranch).toBe('main');
    expect(summary.directory).toBe('/real');
    expect(summary.engineVersion).toBe('2.1.283');
    expect(summary.firstRecordAt).toBe('2026-09-28T10:00:00.000Z');
  });

  it('a tail fragment that begins mid-record contributes nothing, even when it holds nested keys', () => {
    // The big record's nested keys sit at its end, inside the tail window's cut-off first line; the whole record after
    // it carries no gitBranch, so the branch must come from the head's record start, not from the tool input.
    const big = line({
      parentUuid: null, type: 'user', uuid: 'real-message', gitBranch: 'main', cwd: '/real', timestamp: '2026-09-28T10:00:00.000Z',
      message: { role: 'user', content: [{ type: 'text', text: 'y'.repeat(150 * 1024) }, { type: 'tool_result', tool_use_id: 't', content: '{"uuid":"nested-input-uuid","gitBranch":"nested-input-branch","cwd":"/nested"}' }] },
      toolUseResult: { uuid: 'nested-result-uuid', gitBranch: 'nested-result-branch', cwd: '/nested-result' },
    });
    const last = line({ type: 'assistant', uuid: 'a1', parentUuid: 'real-message', timestamp: '2026-09-28T10:00:05.000Z', message: { role: 'assistant', content: [{ type: 'text', text: 'done' }] } });
    const whole = Buffer.from(big + last, 'utf8');
    const summary = summarize(headAndTail(whole).head, headAndTail(whole).tail, { size: whole.length, mtimeMs: 1, birthtimeMs: 0 }, '/p/S.jsonl', '-p');
    expect(summary.leafUuid).toBe('a1');
    expect(summary.gitBranch).toBe('main');
    expect(summary.directory).toBe('/real');
    expect(summary.lastRecordAt).toBe('2026-09-28T10:00:05.000Z');
    expect(summary.lastAssistantText).toBe('done');
  });

  it('a torn last line of the tail window is scanned from its record start, depth 1 only', () => {
    const first = line({ type: 'user', uuid: 'u1', parentUuid: null, cwd: '/d', gitBranch: 'main', timestamp: '2026-09-28T10:00:00.000Z', message: { role: 'user', content: 'hi' } });
    const torn = JSON.stringify({ parentUuid: 'u1', type: 'assistant', uuid: 'u2', gitBranch: 'torn', timestamp: '2026-09-28T10:00:01.000Z', message: { id: 'm', content: [{ type: 'tool_use', input: { uuid: 'nested-input-uuid', gitBranch: 'nested-input-branch' } }] } });
    const whole = Buffer.from(first + torn.slice(0, torn.length - 20), 'utf8'); // cut inside the nested input, no newline
    const summary = summarize(whole, whole, { size: whole.length, mtimeMs: 1, birthtimeMs: 0 }, '/p/S.jsonl', '-p');
    expect(summary.leafUuid).toBe('u2');
    expect(summary.gitBranch).toBe('torn');
    expect(summary.lastRecordAt).toBe('2026-09-28T10:00:01.000Z');
    expect(summary.directory).toBe('/d');
  });

  // The question sheet's C5, M6's live run (§Y, F39: a dropped ring leaves no unread mark): the engine files its warning
  // for the tool's drop of a ring as a uuid record, so the last record's time, which the index's unread rule reads, passes
  // over it; a hook's drop of a person's prompt is the session's activity as before.
  it('passes over the engine’s record of a ring the tool dropped in the last record’s time, not another hook’s drop', () => {
    const first = line({ type: 'user', uuid: 'u1', parentUuid: null, cwd: '/d', timestamp: '2026-09-28T10:00:00.000Z', message: { role: 'user', content: 'hi' } });
    const reply = line({ type: 'assistant', uuid: 'a1', parentUuid: 'u1', timestamp: '2026-09-28T10:00:01.000Z', message: { role: 'assistant', content: [{ type: 'text', text: 'ok' }] } });
    const drop = (n: number, reason: string) => line({ type: 'system', subtype: 'informational', uuid: `d${n}`, parentUuid: 'a1', content: `Prompt dropped by a hook: ${reason}`, isMeta: false, timestamp: `2026-09-28T10:00:0${n}.000Z`, promptSubmitEnding: { ending: { kind: 'dropped_by_hook', reason } } });
    const summaryOf = (text: string) => {
      const bytes = Buffer.from(text, 'utf8');
      return summarize(bytes, bytes, { size: bytes.length, mtimeMs: 1, birthtimeMs: 0 }, '/p/S.jsonl', '-p');
    };
    expect(summaryOf(first + reply + drop(5, SHEET_RING_DROP) + drop(7, SHEET_RING_DROP)).lastRecordAt).toBe('2026-09-28T10:00:01.000Z');
    expect(summaryOf(first + reply + drop(5, 'not now')).lastRecordAt).toBe('2026-09-28T10:00:05.000Z');
  });

  it('ignores the partial line at the start of a tail window and at the end of a head window', () => {
    const first = line({ type: 'user', uuid: 'u1', parentUuid: null, cwd: '/d', timestamp: '2026-09-28T10:00:00.000Z', message: { role: 'user', content: 'hi' } });
    const middle = line({ type: 'ai-title', aiTitle: 'Torn by the window', sessionId: 'S' });
    const last = line({ type: 'assistant', uuid: 'a1', parentUuid: 'u1', timestamp: '2026-09-28T10:00:01.000Z', message: { role: 'assistant', content: [{ type: 'text', text: 'ok' }] } });
    const whole = Buffer.from(first + middle + last, 'utf8');
    // A head that ends inside `middle` and a tail that starts inside `middle`: the torn title line is in neither window whole.
    const head = whole.subarray(0, first.length + 10);
    const tail = whole.subarray(first.length + 12);
    const summary = summarize(head, tail, { size: whole.length, mtimeMs: 1, birthtimeMs: 0 }, '/p/S.jsonl', '-p');
    expect(summary.aiTitle).toBeNull();
    expect(summary.leafUuid).toBe('a1');
    expect(summary.directory).toBe('/d');
    expect(summary.firstRecordAt).toBe('2026-09-28T10:00:00.000Z');
    expect(summary.lastRecordAt).toBe('2026-09-28T10:00:01.000Z');
  });
});

// Ticket 704 (docs/doperpowers/plans/2026-11-15-envelope-split.md, M3; Acceptance 9): a session is never titled with an
// answer envelope's words. The head's first user text is the person's words of a line (the engine's file holds a joined
// message as one line); the fallback, the engine's `last-prompt`, is the one-line form, cut near 200 characters, where an
// envelope never ends, so what stands before its opening sentence is the person's. Over the probes' recorded files, with
// a head window that ends inside the first prompt's line and a tail window that begins at the joined line.
describe('the title and an answer envelope (ticket 704)', () => {
  const recordedBytes = (name: string) => readFileSync(join(FIXTURE_DIR, 'uxwave', `${name}.transcript.jsonl`));
  const holdsEnvelope = (text: string | null) => text !== null && (text.includes('[MAWS ask') || text.includes('```json'));
  // the byte where the `n`-th line (from 1) begins
  const lineStart = (bytes: Buffer, n: number) => {
    let at = 0;
    for (let k = 1; k < n; k++) at = bytes.indexOf(10, at) + 1;
    return at;
  };
  const titleOf = (name: string): string | null => {
    const bytes = recordedBytes(name);
    const { joined } = recordedJoin(name);
    const joinedAt = bytes.lastIndexOf(10, bytes.indexOf(Buffer.from(`"uuid":"${joined.uuid}"`))); // the newline before the joined line
    const head = bytes.subarray(0, lineStart(bytes, 3) + 40); // inside the first prompt's line (line 3 of every recording)
    const tail = bytes.subarray(joinedAt); // a window cut at a line's end: its first, empty line is passed over
    return summarize(head, tail, { size: bytes.length, mtimeMs: 1, birthtimeMs: 0 }, '/p/S.jsonl', '-p').firstPrompt;
  };

  it('u704-rewind-1: the rewind’s last-prompt (L54, cut inside the envelope’s opening sentence) titles with the prompt’s words', () => {
    const title = titleOf('u704-rewind-1');
    expect(title).toBe(recordedJoin('u704-rewind-1').prompt);
    expect(holdsEnvelope(title)).toBe(false);
  });

  it.each(['u704-end-image-1', 'u704-end-image-2', 'u704-end-two-envelopes-1'])('%s: a last-prompt that opens with an envelope titles nothing', (name) => {
    expect(titleOf(name)).toBeNull();
  });

  // made by hand: a first prompt with no words (an image alone), then the line a recording holds
  const imageAlone = line({ type: 'user', uuid: 'u0', parentUuid: null, cwd: '/d', origin: { kind: 'human' }, message: { role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }] } });
  const recordedLine = (bytes: Buffer, uuid: string) => bytes.subarray(bytes.lastIndexOf(10, bytes.indexOf(Buffer.from(`"uuid":"${uuid}"`))) + 1, bytes.indexOf(10, bytes.indexOf(Buffer.from(`"uuid":"${uuid}"`)))).toString('utf8') + '\n';
  const firstPromptOf = (text: string) => {
    const bytes = Buffer.from(text, 'utf8');
    return summarize(bytes, bytes, { size: bytes.length, mtimeMs: 1, birthtimeMs: 0 }, '/p/S.jsonl', '-p').firstPrompt;
  };

  it.each(['u704-end-env-first-1', 'u704-end-prompt-first-1', 'u704-end-image-1'])('made by hand: a first prompt with no words, then %s’s joined line: the title is the prompt', (name) => {
    const { joined, prompt } = recordedJoin(name);
    const words = typeof prompt === 'string' ? prompt : String(prompt!.find((block) => block.type === 'text')!.text);
    expect(firstPromptOf(imageAlone + recordedLine(recordedBytes(name), joined.uuid))).toBe(words.slice(0, 200));
  });

  it('made by hand: a first prompt with no words, then an answer sent alone (p1-maws-ask-async line 42), then words: the title is the words', () => {
    const lone = readFileSync(join(TEST_FIXTURE_DIR, 'transcripts/p1-maws-ask-async.jsonl'), 'utf8').split('\n')[41]! + '\n';
    expect(lone).toContain('[MAWS ask');
    expect(firstPromptOf(imageAlone + lone + line({ type: 'user', uuid: 'u9', parentUuid: 'u0', origin: { kind: 'human' }, message: { role: 'user', content: 'Then this one' } }))).toBe('Then this one');
    expect(firstPromptOf(imageAlone + lone)).toBeNull();
  });

  it('made by hand: a row of another origin that holds an envelope is read as today', () => {
    const lone = readFileSync(join(TEST_FIXTURE_DIR, 'transcripts/p1-maws-ask-async.jsonl'), 'utf8').split('\n')[41]!;
    const record = JSON.parse(lone) as { message: { content: string } };
    const peer = line({ type: 'user', uuid: 'p1', parentUuid: 'u0', origin: { kind: 'peer' }, message: { role: 'user', content: record.message.content } });
    expect(firstPromptOf(imageAlone + peer)).toBe(record.message.content.slice(0, 200));
  });
});

// E3 (A-16's disk signal): a `--fork-session` copy repeats its parent's root record under its own session id, so the
// first `parentUuid: null` record of the head names the conversation a transcript belongs to.
describe('the transcript’s root uuid', () => {
  it('finds the parent’s root in the fork child of p1-fork-session-flag (seq 40), past its uuid-less head records', () => {
    const snapshot = loadJournal('pass3', 'p1-fork-session-flag').find((row) => row.seq === 40)!.frame as { label: string; records: object[] };
    expect(snapshot.label).toBe('fork-child');
    const bytes = Buffer.from(snapshot.records.map(line).join(''), 'utf8');
    const summary = summarize(bytes, bytes, { size: bytes.length, mtimeMs: 2, birthtimeMs: 1759721379180 }, '/p/bfdf4123-a931-4896-abd3-1f99c542f54e.jsonl', '-p');
    expect(summary.rootUuid).toBe('b1277739-a5e8-440b-99de-90dd59edf04f');
    expect(summary.birthtimeMs).toBe(1759721379180);
  });

  it('is null for a head with no message record, and skips records that are not roots', () => {
    const bookkeeping = Buffer.from(line({ type: 'queue-operation', operation: 'enqueue', sessionId: 'S' }) + line({ type: 'mode', mode: 'normal', sessionId: 'S' }), 'utf8');
    expect(summarize(bookkeeping, bookkeeping, { size: bookkeeping.length, mtimeMs: 1, birthtimeMs: 0 }, '/p/S.jsonl', '-p').rootUuid).toBeNull();
    const text = line({ type: 'file-history-snapshot', messageId: 'm1', snapshot: {} }) + line({ type: 'user', uuid: 'u2', parentUuid: 'u1', message: { role: 'user', content: 'x' } }) + line({ type: 'user', uuid: 'u3', parentUuid: null, message: { role: 'user', content: 'y' } });
    const bytes = Buffer.from(text, 'utf8');
    expect(summarize(bytes, bytes, { size: bytes.length, mtimeMs: 1, birthtimeMs: 0 }, '/p/S.jsonl', '-p').rootUuid).toBe('u3');
  });
});

// P4-R7: a message the model sent through a message tool is the transcript's last assistant line, as a text is, once
// the window holds its result and the result is no error. Records are read newest first, so the result comes first.
describe('the last assistant line and a message tool’s call', () => {
  const SENT = [{ type: 'text', text: 'sent' }];
  let n = 0;
  const record = (type: 'user' | 'assistant', content: unknown[]) => line({ type, uuid: `${type}-${++n}`, parentUuid: null, timestamp: '2026-10-20T10:00:00.000Z', message: { role: type, content } });
  const said = (text: string) => record('assistant', [{ type: 'text', text }]);
  const call = (id: string, text: string, name = 'mcp__maws__message') => record('assistant', [{ type: 'tool_use', id, name, input: { text } }]);
  const result = (id: string, content: unknown = SENT, isError = false) => record('user', [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }]);
  const bash = (id: string) => record('assistant', [{ type: 'tool_use', id, name: 'Bash', input: { command: 'sh stage.sh 2' } }]) + result(id, 'ok');
  const lastLine = (...records: string[]) => {
    const bytes = Buffer.from(records.join(''), 'utf8');
    return summarize(bytes, bytes, { size: bytes.length, mtimeMs: 1, birthtimeMs: 0 }, '/p/S.jsonl', '-p').lastAssistantText;
  };

  it('an accepted call after the last text is the line, its message’s first line', () => {
    expect(lastLine(said('Looking first.'), call('c1', '\nStage 1 is done.\nMoving on.'), result('c1'), bash('b1'))).toBe('Stage 1 is done.');
  });

  // P4-R7z (the P4 spec's Decision Log 92): a MAWS session messages through the to-human plugin's tool, and a recorded
  // session's calls of MAWS's former one read alike.
  it('an accepted call of the to-human plugin’s message tool is a message as MAWS’s former one is: its message is the line', () => {
    expect(lastLine(said('Looking first.'), call('c1', 'Stage 1 is done.', 'mcp__to-human__message'), result('c1'))).toBe('Stage 1 is done.');
  });

  it('a text written after the call is the newer line', () => {
    expect(lastLine(call('c1', 'Stage 1 is done.'), result('c1'), bash('b1'), said('<message>All stages ran.</message>'))).toBe('All stages ran.');
  });

  it('a call whose result the window lacks, or whose result is an error, is passed over for the text before it', () => {
    expect(lastLine(said('Looking first.'), call('c1', 'Stage 1 is done.'))).toBe('Looking first.');
    expect(lastLine(said('Looking first.'), call('c1', 'Stage 1 is done.'), result('c1', 'MCP error: the server went away', true), bash('b1'))).toBe('Looking first.');
  });

  // The to-human plugin's made-up answer after a final message is the transcript's last assistant record and said
  // nothing: the line is the final message itself.
  it('the to-human plugin’s answer after a final message is no line: the message before it is', () => {
    const turn = readFileSync(join(TEST_FIXTURE_DIR, 'transcript-to-human-final.jsonl'), 'utf8');
    expect(lastLine(turn)).toBe('Both stages ran; 37 labels are missing.');
  });
});

// UX wave U8c-2 (§A): where the agent is, the folder of the newest main-loop row the tail window holds. A `cd` moves no
// transcript and writes no `relocated` row (the probe's findings), so the rows' own `cwd` is the one signal of it.
describe("the newest row's folder", () => {
  const whole = (...records: object[]) => Buffer.from(records.map(line).join(''), 'utf8');
  const of = (bytes: Buffer, head = bytes, tail = bytes) => summarize(head, tail, { size: bytes.length, mtimeMs: 1, birthtimeMs: 0 }, '/p/S.jsonl', '-p');

  it("is the cwd of the newest row that carries one, a sidechain row's and a bookkeeping row's skipped", () => {
    const bytes = whole(
      { type: 'user', uuid: 'u1', parentUuid: null, cwd: '/repo', gitBranch: 'main', isSidechain: false },
      { type: 'assistant', uuid: 'a1', parentUuid: 'u1', cwd: '/repo/.claude/worktrees/w1', gitBranch: 'main', isSidechain: false },
      { type: 'assistant', uuid: 's1', parentUuid: 'a1', cwd: '/elsewhere', isSidechain: true },
      { type: 'last-prompt', lastPrompt: 'go' },
    );
    const summary = of(bytes);
    expect(summary.newestCwd).toBe('/repo/.claude/worktrees/w1');
    expect(summary.directory).toBe('/repo'); // the first row's, as before
  });

  it("follows a `cd` and a return in the rows' order, a `relocated` row naming none", () => {
    const rows = [
      { type: 'user', uuid: 'u1', parentUuid: null, cwd: '/repo', isSidechain: false },
      { type: 'assistant', uuid: 'a1', parentUuid: 'u1', cwd: '/repo/.claude/worktrees/pz-beta/sub', isSidechain: false },
    ];
    expect(of(whole(...rows)).newestCwd).toBe('/repo/.claude/worktrees/pz-beta/sub');
    // uxwave-folder-resume-cd*.jsonl: after a resume the rows name the launch folder again
    const resumed = of(whole(...rows, { type: 'relocated', relocatedCwd: '/repo' }, { type: 'user', uuid: 'u2', parentUuid: 'a1', cwd: '/repo', isSidechain: false }));
    expect(resumed.newestCwd).toBe('/repo');
    expect(resumed.relocatedCwd).toBe('/repo');
    expect(resumed.directory).toBe('/repo');
  });

  it("is null, never the head's, when the tail window holds no row with a folder", () => {
    // The newest row alone is larger than the tail window: its start is cut away, so the tail holds no row with a folder.
    const first = line({ type: 'user', uuid: 'u1', parentUuid: null, cwd: '/repo', isSidechain: false, message: { role: 'user', content: 'hi' } });
    const big = line({ type: 'assistant', uuid: 'a1', parentUuid: 'u1', cwd: '/repo/.claude/worktrees/w1', isSidechain: false, message: { role: 'assistant', content: [{ type: 'text', text: 'y'.repeat(150 * 1024) }] } });
    const bytes = Buffer.from(first + big, 'utf8');
    const { head, tail } = headAndTail(bytes);
    const summary = of(bytes, head, tail);
    expect(summary.directory).toBe('/repo');
    expect(summary.newestCwd).toBeNull();
  });

  it('counts a last line still being written by its start, unless that start says it is a sidechain row', () => {
    const first = line({ type: 'user', uuid: 'u1', parentUuid: null, cwd: '/repo', isSidechain: false, message: { role: 'user', content: 'hi' } });
    const torn = (record: object) => {
      const text = JSON.stringify(record);
      return Buffer.from(first + text.slice(0, text.length - 20), 'utf8'); // cut inside the message, no newline
    };
    const main = torn({ parentUuid: 'u1', isSidechain: false, type: 'assistant', uuid: 'a1', cwd: '/repo/sub', message: { content: [{ type: 'text', text: 'x'.repeat(40) }] } });
    expect(of(main).newestCwd).toBe('/repo/sub');
    const sidechain = torn({ parentUuid: 'u1', isSidechain: true, type: 'assistant', uuid: 's1', cwd: '/elsewhere', message: { content: [{ type: 'text', text: 'x'.repeat(40) }] } });
    expect(of(sidechain).newestCwd).toBe('/repo');
  });

  it('is null for a file of bookkeeping rows only', () => {
    expect(of(whole({ type: 'custom-title', customTitle: 't' }, { type: 'relocated', relocatedCwd: '/repo' })).newestCwd).toBeNull();
  });
});

describe('the launch folder past the head window', () => {
  const snapshot = (n: number) => line({ type: 'file-history-snapshot', messageId: `m${n}`, snapshot: { f: 'z'.repeat(40 * 1024) } });
  const first = (cwd: string) => line({ type: 'user', uuid: 'u1', parentUuid: null, cwd, isSidechain: false, message: { role: 'user', content: 'hi' } });
  const later = line({ type: 'assistant', uuid: 'a1', parentUuid: 'u1', cwd: '/later', isSidechain: false, message: { role: 'assistant', content: [{ type: 'text', text: 'y'.repeat(150 * 1024) }] } });
  const last = line({ type: 'assistant', uuid: 'a2', parentUuid: 'a1', cwd: '/tail', isSidechain: false, message: { role: 'assistant', content: 'done' } });
  const of = (bytes: Buffer, launchCwd: string | null) => {
    const { head, tail } = headAndTail(bytes);
    return summarize(head, tail, { size: bytes.length, mtimeMs: 1, birthtimeMs: 0 }, '/p/S.jsonl', '-p', null, { launchCwd });
  };

  it('is the folder discovery found past the head, and unknown without one: never a later row\'s', () => {
    const bytes = Buffer.from(snapshot(1) + snapshot(2) + first('/launched') + later + last, 'utf8');
    expect(headCwd(headAndTail(bytes).head, bytes.length)).toBeNull(); // the head window is all snapshots
    expect(of(bytes, '/launched').directory).toBe('/launched');
    expect(of(bytes, null)).toMatchObject({ directory: null, newestCwd: '/tail' }); // a later `cd` refiles nothing
  });

  it("lineCwd reads a record's top-level cwd from its line's start, never a nested or escaped one", () => {
    const at = (text: string) => lineCwd(Buffer.from(text, 'utf8'));
    expect(at(line({ type: 'progress', input: { cwd: '/nested' }, note: '"cwd":"/escaped"' }))).toBeNull();
    const record = first('/real');
    expect(at(record)).toBe('/real');
    expect(at(record.slice(0, 120))).toBe('/real'); // a line's start, cut anywhere after the key
    expect(at(line({ type: 'progress', input: { cwd: '/nested' }, cwd: '/own' }))).toBe('/own');
  });
});

// The review round's R3 (b): the first-prompt title holds no joiner, so a search for a word it shows finds it; no consent
// reader reads the title (the row's own reading is the file route's, of the row text)
describe('the one-writer rule: the first-prompt title', () => {
  it('is the prompt without U+2060, and the row it comes from reads no grant', () => {
    const sentence = consentMessage('command', 'cat /etc/x');
    const row = { type: 'user', uuid: 'u1', parentUuid: null, cwd: '/d', timestamp: '2026-11-17T10:00:00.000Z', origin: { kind: 'human' }, message: { role: 'user', content: neutraliseGrant(sentence) } };
    const bytes = Buffer.from(line(row), 'utf8');
    const title = summarize(bytes, bytes, { size: bytes.length, mtimeMs: 1, birthtimeMs: 0 }, '/p/S.jsonl', '-p').firstPrompt;
    expect(title).toBe(sentence.slice(0, title?.length));
    expect(title!.includes('\u2060')).toBe(false);
    expect(readArrivals(row).filter((arrival) => arrival.class === 'consent')).toEqual([]);
  });

  // The chain merge of U1c's review round into ticket 704: both apply to one value, so the title is the person's words
  // with the envelope taken out (ticket 704) and every U+2060 removed from them (R3), on the first prompt's row and on
  // its `last-prompt` fallback. Made by hand: words holding the grant's longer opening, as the writer sends them, joined
  // with a recorded envelope.
  const envelope = recordedJoin('u704-end-prompt-first-1').envelopes[0]!;
  const words = `Is ${GRANT_OPENING}${GRANT_ONE} command a sentence I may type?`;
  const asTitled = (text: string) => {
    const bytes = Buffer.from(text, 'utf8');
    return summarize(bytes, bytes, { size: bytes.length, mtimeMs: 1, birthtimeMs: 0 }, '/p/S.jsonl', '-p').firstPrompt;
  };

  it('made by hand: a joined row of the person’s neutralised words and an envelope titles with the words, without U+2060', () => {
    expect(neutraliseGrant(words)).toContain('\u2060');
    const joined = `${neutraliseGrant(words)}\n${envelope}`;
    expect(asTitled(line({ type: 'user', uuid: 'u1', parentUuid: null, cwd: '/d', origin: { kind: 'human' }, message: { role: 'user', content: joined } }))).toBe(words);
  });

  it('made by hand: the last-prompt fallback of that joined message titles with the words, without U+2060', () => {
    const imageAlone = line({ type: 'user', uuid: 'u0', parentUuid: null, cwd: '/d', origin: { kind: 'human' }, message: { role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }] } });
    const oneLine = `${neutraliseGrant(words)} ${envelope}`.replaceAll('\n', ' ');
    expect(oneLine.length).toBeGreaterThan(200);
    expect(asTitled(imageAlone + line({ type: 'last-prompt', lastPrompt: `${oneLine.slice(0, 199)}…`, leafUuid: 'u0', sessionId: 'S' }))).toBe(words);
  });
});

// Board 940 (docs/doperpowers/specs/2026-12-01-continued-session-design.md, §1 and M1): the `continued-in` row the
// engine writes to the old transcript at ← or `/background`, read from the tail window alone (A11's second half).
describe('the continued-in row', () => {
  const MOVE = join(FIXTURE_DIR, 'uxwave/bg-move/plain/config/projects/-scratch-work');
  const X = '4bdcf0aa-38c7-44c1-b663-ae13640302dd';
  const Y = '37b56526-de2c-47fe-8a32-250a2a2166a2';
  const OTHER = '99999999-9999-4999-8999-999999999999';
  const pathOf = (id: string) => `/store/projects/-scratch-work/${id}.jsonl`;
  const of = (bytes: Buffer, id = X) => {
    const { head, tail } = headAndTail(bytes);
    return summarize(head, tail, { size: bytes.length, mtimeMs: 1, birthtimeMs: 0 }, pathOf(id), '-scratch-work');
  };
  const continued = (summary: ReturnType<typeof summarize>) => ({ continuedIn: summary.continuedIn, continuedAt: summary.continuedAt, continuedThenWrote: summary.continuedThenWrote });
  const row = (sessionId: string, successor: string) => line({ type: 'continued-in', timestamp: '2026-12-01T18:00:00.000Z', sessionId, continuedInSessionId: successor });
  const conversation = (uuid: string, extra: object = {}) => line({ type: 'user', uuid, parentUuid: null, sessionId: X, cwd: '/w', message: { role: 'user', content: 'hi' }, ...extra });

  it('M0’s old transcript, read from the fixture file, continues in its successor at the byte just past the row', () => {
    const bytes = readFileSync(join(MOVE, `${X}.jsonl`));
    expect(bytes.length).toBeGreaterThan(HEAD_TAIL_BYTES);
    const end = bytes.lastIndexOf('"type":"continued-in"');
    const past = bytes.indexOf('\n', end) + 1;
    expect(past).toBeGreaterThan(0);
    expect(continued(of(bytes))).toEqual({ continuedIn: Y, continuedAt: past, continuedThenWrote: false });

    // bookkeeping after it (no uuid) is no divergence, and the seam stays where it was
    const more = Buffer.concat([bytes, Buffer.from(line({ type: 'last-prompt', lastPrompt: 'hi', sessionId: X }) + line({ type: 'cost-state', sessionId: X, costUSD: 0 }))]);
    expect(continued(of(more))).toEqual({ continuedIn: Y, continuedAt: past, continuedThenWrote: false });
  });

  it('is absent with no such row, with a row naming the file’s own id, and with a row under another file’s id', () => {
    const plain = Buffer.from(conversation('u1'));
    expect(continued(of(plain))).toEqual({ continuedIn: undefined, continuedAt: undefined, continuedThenWrote: undefined });
    expect('continuedIn' in of(plain)).toBe(false);
    expect(continued(of(Buffer.from(conversation('u1') + row(X, X))))).toEqual({ continuedIn: undefined, continuedAt: undefined, continuedThenWrote: undefined });
    expect(continued(of(Buffer.from(conversation('u1') + row(OTHER, Y))))).toEqual({ continuedIn: undefined, continuedAt: undefined, continuedThenWrote: undefined });
  });

  it('says a conversation row was written after it, and takes the last qualifying row of the window', () => {
    const first = conversation('u1') + row(X, Y);
    expect(continued(of(Buffer.from(first + conversation('u2', { parentUuid: 'u1' }))))).toEqual({ continuedIn: Y, continuedAt: Buffer.byteLength(first), continuedThenWrote: true });
    const again = first + conversation('u2', { parentUuid: 'u1' }) + row(X, OTHER);
    expect(continued(of(Buffer.from(again)))).toEqual({ continuedIn: OTHER, continuedAt: Buffer.byteLength(again), continuedThenWrote: false });
  });

  it('reads only a top-level uuid as a conversation row: one inside a tool’s input is not', () => {
    const before = conversation('u1') + row(X, Y);
    const tool = line({ type: 'progress-like', sessionId: X, data: { uuid: 'inner', input: { uuid: 'deeper' } } });
    expect(of(Buffer.from(before + tool)).continuedThenWrote).toBe(false);
  });

  // The review of M1 (§3, "A negative covers whole lines only"): a row being appended is a torn line, which may yet be a
  // conversation row whose uuid is not written; nothing is said of the continuation until it is whole.
  it('a window that ends in an incomplete line past the row carries no continuation fact', () => {
    const torn = Buffer.from(conversation('u1') + row(X, Y) + '{"parentUuid":"u1","type":"assistant","message":{"content":"unfinish');
    expect(continued(of(torn))).toEqual({ continuedIn: undefined, continuedAt: undefined, continuedThenWrote: undefined });
    // the row itself as the last line, not yet ended by its newline, is no line past it
    const last = Buffer.from(conversation('u1') + row(X, Y).trimEnd());
    expect(continued(of(last))).toEqual({ continuedIn: Y, continuedAt: last.length, continuedThenWrote: false });
  });

  it('a tail window that begins exactly at a row’s start reads that row; one that begins inside a row drops its part', () => {
    const lead = line({ type: 'assistant', uuid: 'u0', parentUuid: null, sessionId: X, message: { role: 'assistant', content: [{ type: 'text', text: 'x'.repeat(HEAD_TAIL_BYTES) }] } });
    const window = Buffer.from(row(X, Y) + line({ type: 'cost-state', sessionId: X }));
    const bytes = Buffer.concat([Buffer.from(lead), window]);
    const stat = { size: bytes.length, mtimeMs: 1, birthtimeMs: 0 };
    const head = bytes.subarray(0, HEAD_TAIL_BYTES);
    const at = Buffer.byteLength(lead + row(X, Y));
    expect(summarize(head, window, stat, pathOf(X), '-scratch-work', null, { tailStartsLine: true })).toMatchObject({ continuedIn: Y, continuedAt: at });
    expect(summarize(head, window, stat, pathOf(X), '-scratch-work', null, { tailStartsLine: false }).continuedIn).toBeUndefined();
  });

  it('with a large conversation row on both sides of the row, the window shows no continuation and the leaf stays the head’s', () => {
    const big = (uuid: string, parentUuid: string | null) => line({ type: 'assistant', parentUuid, sessionId: X, message: { role: 'assistant', content: [{ type: 'text', text: 'x'.repeat(150 * 1024) }] }, uuid });
    const before = Buffer.from(conversation('u1') + big('u2', 'u1') + row(X, Y));
    const after = Buffer.concat([before, Buffer.from(big('u3', 'u2'))]);
    expect(of(before).continuedIn).toBe(Y);
    expect(continued(of(after))).toEqual({ continuedIn: undefined, continuedAt: undefined, continuedThenWrote: undefined });
    expect(of(after).leafUuid).toBe(of(before).leafUuid); // the case the leaf cannot settle: the exact reads do
  });
});

// MAWS #1047 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, Design §9): what the tail window says needs
// the person, read from the rows a process other than MAWS's own wrote, for a session whose events no follow delivers.
describe('what the window says needs the person (#1047)', () => {
  const S = '1047b000-0000-4000-8000-000000000001' as SessionId;
  const API_ERROR = 'API Error: 529 Overloaded. This is a server-side issue, usually temporary — try again in a moment.';
  let parent: string | null = null;
  let second = 0;
  const at = () => `2026-12-11T10:00:${String(second++).padStart(2, '0')}.000Z`;
  const row = (uuid: string, fields: Record<string, unknown>, entrypoint = 'cli') => {
    const record = { parentUuid: parent, isSidechain: false, cwd: '/w', sessionId: S, version: '2.1.322', entrypoint, timestamp: at(), uuid, ...fields };
    parent = uuid;
    return record;
  };
  const prompt = (uuid: string, text: string, entrypoint?: string) => row(uuid, { type: 'user', message: { role: 'user', content: text } }, entrypoint);
  const said = (uuid: string, content: unknown[], extra: Record<string, unknown> = {}, entrypoint?: string) =>
    row(uuid, { type: 'assistant', message: { id: `msg-${uuid}`, role: 'assistant', model: 'claude-test', content }, ...extra }, entrypoint);
  const text = (t: string) => ({ type: 'text', text: t });
  const failed = (uuid: string, entrypoint?: string) => said(uuid, [text(API_ERROR)], { isApiErrorMessage: true, error: 'server_error' }, entrypoint);
  const ended = (uuid: string, entrypoint?: string) => row(uuid, { type: 'system', subtype: 'turn_duration', durationMs: 1000, isMeta: false }, entrypoint);
  const result = (uuid: string, toolUseId: string) => row(uuid, { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolUseId, content: 'ok' }] } });
  const of = (...records: object[]) => {
    const bytes = Buffer.from(records.map(line).join(''), 'utf8');
    return summarize(bytes, bytes, { size: bytes.length, mtimeMs: 1, birthtimeMs: 0 }, `/p/${S}.jsonl`, '-p');
  };
  beforeEach(() => {
    parent = null;
    second = 0;
  });

  it('a terminal’s turn that ended on an API error: its turn_duration row and time, the engine’s words, and the prompt that opened it', () => {
    const asked = prompt('p1', 'Deploy it.');
    const end = ended('e1');
    expect(of(asked, said('a1', [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } }]), result('r1', 't1'), failed('x1'), row('h1', { type: 'system', subtype: 'stop_hook_summary' }), end).attention).toEqual({
      promptAt: asked.timestamp,
      turnError: { uuid: 'e1', at: end.timestamp, apiError: messageLine(API_ERROR, 200) },
      marks: [],
    });
  });

  it('a prompt of the person’s after the failed turn ends its error; a newer turn end decides, ended well or not', () => {
    const later = (...after: object[]) => of(prompt('p1', 'Deploy it.'), failed('x1'), ended('e1'), ...after).attention;
    const retry = prompt('p2', 'Try again.');
    expect(later(retry)).toEqual({ promptAt: retry.timestamp, turnError: null, marks: [] });
    parent = null;
    expect(later(prompt('p2', 'Try again.'), said('a2', [text('Deployed.')]), ended('e2'))?.turnError).toBeNull();
    parent = null;
    const end = ended('e2');
    expect(later(prompt('p2', 'Try again.'), failed('x2'), end)?.turnError).toEqual({ uuid: 'e2', at: end.timestamp, apiError: messageLine(API_ERROR, 200) });
  });

  it('a turn that ended well raises nothing, nor an error a later prompt opened another turn past', () => {
    expect(of(prompt('p1', 'Deploy it.'), said('a1', [text('Deployed.')]), ended('e1')).attention?.turnError).toBeNull();
    parent = null;
    // the error before a prompt that ran nothing is that turn's no longer: the prompt opened another
    expect(of(prompt('p1', 'Deploy it.'), failed('x1'), prompt('p2', '/model'), ended('e1')).attention?.turnError).toBeNull();
  });

  it('MAWS’s own rows say nothing, its engine delivering its turns live; its prompt after a terminal’s failure still ends it', () => {
    expect(of(prompt('p1', 'Deploy it.', 'sdk-ts'), failed('x1', 'sdk-ts'), ended('e1', 'sdk-ts')).attention).toBeUndefined();
    parent = null;
    expect(of(prompt('p1', 'Deploy it.', 'sdk-ts'), failed('x1', 'sdk-ts'), ended('e1')).attention).toBeUndefined(); // the error is MAWS's
    parent = null;
    const asked = prompt('p1', 'Deploy it.');
    expect(of(asked, failed('x1'), ended('e1'), prompt('p2', 'Try again.', 'sdk-ts')).attention).toEqual({ promptAt: asked.timestamp, turnError: null, marks: [] });
  });

  it('the questions and essentials of the terminal’s finished main-loop text blocks, at their rows; none of an API error, an agent’s row or MAWS’s', () => {
    const reply = said('a1', [text('Rotated.\n<essential>The old key stops working tonight.</essential>'), { type: 'tool_use', id: 't1', name: 'Bash', input: {} }, text('<need-input>Which region first?\n<choice>eu</choice>\n<choice>us</choice>\n</need-input>')]);
    const split = said('a2', [text('<essential>Second block of a split message.</essential>')], { apiBlockIndex: 3 });
    const summary = of(
      prompt('p1', 'Rotate the key.'),
      reply,
      split,
      said('s1', [text('<essential>An agent’s.</essential>')], { isSidechain: true }),
      said('m1', [text('<essential>MAWS’s own.</essential>')], {}, 'sdk-ts'),
      said('x1', [text('<essential>Not a reply.</essential>')], { isApiErrorMessage: true }),
      ended('e1'),
    );
    expect(summary.attention?.marks).toEqual([
      { kind: 'essential', messageUuid: 'a1', blockIndex: 0, span: 0, head: 'The old key stops working tonight.', at: reply.timestamp },
      { kind: 'need-input', messageUuid: 'a1', blockIndex: 2, span: 0, head: 'Which region first?', at: reply.timestamp },
      { kind: 'essential', messageUuid: 'a2', blockIndex: 3, span: 0, head: 'Second block of a split message.', at: split.timestamp },
    ]);
  });

  it('keeps the newest marks up to its bound', () => {
    const many = Array.from({ length: TRANSCRIPT_MARKS_MAX + 6 }, (_, i) => `<essential>Note ${i}.</essential>`).join('\n');
    const marks = of(prompt('p1', 'Notes?'), said('a1', [text(many)]), ended('e1')).attention?.marks ?? [];
    expect(marks).toHaveLength(TRANSCRIPT_MARKS_MAX);
    expect(marks[0]).toMatchObject({ span: 6, head: 'Note 6.' });
    expect(marks.at(-1)).toMatchObject({ span: TRANSCRIPT_MARKS_MAX + 5 });
  });

  // The summary's facts name the rows a follow's events name, so the two routes raise one item: the failed `turn.ended`
  // (its id, its time, its words) and each mark's anchor, as the backfill maps the same rows.
  it('names what a follow’s events name for the same rows', () => {
    const records = [
      prompt('p1', 'Rotate the key.'),
      said('a1', [text('Rotated.\n<essential>The old key stops working tonight.</essential>'), text('<need-input>Which region first?</need-input>')], { apiBlockIndex: 0 }),
      ended('e1'),
      prompt('p2', 'Now deploy it.'),
      failed('x2'),
      row('h2', { type: 'system', subtype: 'stop_hook_summary' }),
      ended('e2'),
    ];
    const ctx = createBackfillContext({ sessionId: S, agent: null });
    const events = records.flatMap((record) => recordToEvents(record as unknown as TranscriptRecord, ctx));
    const failure = events.find((event) => event.kind === 'turn.ended' && event.isError);
    const apiError = events.findLast((event): event is Extract<SessionEvent, { kind: 'assistant.block.complete' }> => event.kind === 'assistant.block.complete' && event.isApiErrorMessage === true);
    const marks = events.flatMap((event) => {
      const finished = finishedTextOf(event);
      return finished === null ? [] : marksOf(finished.text, finished).map((mark) => ({ kind: mark.kind, ...mark.anchor, head: mark.head, at: event.at }));
    });
    expect(of(...records).attention).toEqual({
      promptAt: records[3]!.timestamp,
      turnError: { uuid: failure?.id, at: failure?.at, apiError: messageLine(String(apiError?.block.text), 200) },
      marks,
    });
  });
});
