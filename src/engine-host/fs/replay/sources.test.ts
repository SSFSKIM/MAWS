import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FIXTURE_DIR, TRANSCRIPT_FIXTURE_DIR } from '../../../../test/support/fixtures';
import { loadJournalSource } from './journal-source';
import { loadTranscriptSource } from './transcript-source';

describe('replay sources load and validate before anything plays', () => {
  let dir: string;
  beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), 'maws-replay-'))));
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const file = (name: string, content: string) => {
    const path = join(dir, name);
    writeFileSync(path, content);
    return path;
  };

  it('names what is wrong: not found, unreadable, empty, not a journal (with the line), not a transcript', async () => {
    const missing = join(dir, 'missing.jsonl');
    await expect(loadJournalSource(missing)).rejects.toThrow(`replay source not found: ${missing}`);
    await expect(loadTranscriptSource(missing)).rejects.toThrow(`replay source not found: ${missing}`);
    await expect(loadJournalSource(dir)).rejects.toThrow(`replay source unreadable: ${dir}: EISDIR`);
    const empty = file('empty.jsonl', '\n\n');
    await expect(loadJournalSource(empty)).rejects.toThrow(`replay source empty: ${empty}`);
    await expect(loadTranscriptSource(empty)).rejects.toThrow(`replay source empty: ${empty}`);
    const rows = readRows(join(FIXTURE_DIR, 'pass2/workflow.jsonl')).slice(0, 4);
    const third = file('third.jsonl', [rows[0], rows[1], '{"type":"user","uuid":"u1"}', rows[3]].join('\n'));
    await expect(loadJournalSource(third)).rejects.toThrow(`replay source is not a journal: ${third}: line 3`);
    const garbage = file('garbage.jsonl', `${rows[0]}\nnot json\n`);
    await expect(loadJournalSource(garbage)).rejects.toThrow(`replay source is not a journal: ${garbage}: line 2`);
    const journal = join(FIXTURE_DIR, 'pass2/workflow.jsonl');
    await expect(loadTranscriptSource(journal)).rejects.toThrow(`replay source is not a transcript: ${journal}`);
  });

  it('finds the sibling sidecar directory by the file stem first, then by the records\' session id', async () => {
    const sidecars = join(TRANSCRIPT_FIXTURE_DIR, '9a1d4262-0b43-46ad-acb9-5982f31d209c', 'subagents');
    const parent = readRows(join(TRANSCRIPT_FIXTURE_DIR, 'subagent-parent.jsonl'));
    // A resumed store transcript: named by its own id, while its leading records carry the prior session's.
    const stem = '44444444-4444-4444-8444-444444444444';
    const prior = parent.map((line) => line.replaceAll('9a1d4262-0b43-46ad-acb9-5982f31d209c', '55555555-5555-4555-8555-555555555555'));
    const resumed = file(`${stem}.jsonl`, `${prior.join('\n')}\n`);
    cpSync(sidecars, join(dir, stem, 'subagents'), { recursive: true });
    const loaded = await loadTranscriptSource(resumed);
    expect(loaded.subagents?.byToolUseId('toolu_01CYiK6ncgQLFUQ2iqC1b4oB')).toMatchObject({ agentId: 'ad286defbc77bc090' });
    // A copy named otherwise has no stem directory: the records' id names it.
    const copy = join(dir, 'copy', 'parent-copy.jsonl');
    cpSync(join(TRANSCRIPT_FIXTURE_DIR, 'subagent-parent.jsonl'), copy);
    cpSync(sidecars, join(dir, 'copy', '9a1d4262-0b43-46ad-acb9-5982f31d209c', 'subagents'), { recursive: true });
    expect((await loadTranscriptSource(copy)).subagents?.byToolUseId('toolu_01CYiK6ncgQLFUQ2iqC1b4oB')).toMatchObject({ agentId: 'ad286defbc77bc090' });
  });
});

function readRows(path: string): string[] {
  return readFileSync(path, 'utf8').split('\n').filter((line) => line.length > 0);
}
