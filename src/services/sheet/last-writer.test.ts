// Who wrote a transcript last (the question sheet's C5, F37; §W's `lastEntrypoint`): the newest record that names an
// entrypoint, read backwards in blocks, whole lines only, up to the bound. Every path and record is invented.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { lastEntrypoint } from './last-writer';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'maws-last-writer-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const line = (record: Record<string, unknown>) => `${JSON.stringify(record)}\n`;
function transcript(name: string, text: string): string {
  const path = join(dir, name);
  writeFileSync(path, text);
  return path;
}

describe('lastEntrypoint', () => {
  it('names the entrypoint of the newest record that names one, passing over records that name none', async () => {
    const path = transcript('a.jsonl', line({ type: 'user', entrypoint: 'sdk-ts' }) + line({ type: 'user', entrypoint: 'cli' }) + line({ type: 'summary', summary: 'a title' }) + line({ type: 'file-history-snapshot' }));
    expect(await lastEntrypoint(path)).toBe('cli');
  });

  it('a terminal that wrote after MAWS leaves cli; MAWS writing after a terminal leaves its own', async () => {
    expect(await lastEntrypoint(transcript('b.jsonl', line({ entrypoint: 'sdk-ts' }) + line({ entrypoint: 'cli' })))).toBe('cli');
    expect(await lastEntrypoint(transcript('c.jsonl', line({ entrypoint: 'cli' }) + line({ entrypoint: 'sdk-ts' })))).toBe('sdk-ts');
  });

  it('passes over a partial last line and a line that does not parse', async () => {
    const path = transcript('d.jsonl', line({ entrypoint: 'sdk-ts' }) + 'not json\n' + '{"entrypoint":"cli","type":"us');
    expect(await lastEntrypoint(path)).toBe('sdk-ts');
  });

  it('reads across blocks, a line cut by a block’s start completed by the next block', async () => {
    const filler = 'x'.repeat(300);
    const text = line({ entrypoint: 'cli', pad: filler }) + Array.from({ length: 20 }, () => line({ type: 'progress', pad: filler })).join('');
    expect(await lastEntrypoint(transcript('e.jsonl', text), { blockBytes: 97 })).toBe('cli');
  });

  it('null: no file, a file whose records name none, and an entrypoint only before the bound', async () => {
    expect(await lastEntrypoint(join(dir, 'missing.jsonl'))).toBeNull();
    expect(await lastEntrypoint(transcript('f.jsonl', line({ type: 'summary' })))).toBeNull();
    expect(await lastEntrypoint(transcript('empty.jsonl', ''))).toBeNull();
    const text = line({ entrypoint: 'sdk-ts' }) + line({ type: 'progress', pad: 'y'.repeat(500) });
    expect(await lastEntrypoint(transcript('g.jsonl', text), { maxBytes: 400, blockBytes: 64 })).toBeNull();
  });

  it('a record that begins exactly at the bound is whole and counts', async () => {
    const tail = line({ entrypoint: 'cli' });
    const text = line({ type: 'progress', pad: 'z'.repeat(200) }) + tail;
    expect(await lastEntrypoint(transcript('h.jsonl', text), { maxBytes: Buffer.byteLength(tail), blockBytes: 7 })).toBe('cli');
  });
});
