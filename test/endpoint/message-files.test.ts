// The files the owner opens from the hosted Messages page, on the Mac (docs/doperpowers/specs/2026-12-31-hosted-page-whole-design.md,
// section 4; src/endpoint/inbox/files.ts): how old a press may be, what a press handed again sends, and when a copy goes.
// Who may press is the press check's, and which link a message holds the Messages service's.
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Press } from 'org-protocol';
import { FILE_KEPT_MS, FILE_PRESS_MS } from '@shared/inbox-store/file';
import { filePress, type FileLine } from '@shared/inbox-store/press';
import type { InboxSource, MessageLinkedFound } from '@shared/inbox-store/source';
import { MessageFiles } from '../../src/endpoint/inbox/files';
import type { DoorContext } from '../../src/endpoint/store/kind';

const NOW = Date.parse('2026-12-31T10:00:00.000Z');
const NAME = `m${'a'.repeat(21)}`;
let dir: string;
beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  dir = mkdtempSync(join(tmpdir(), 'maws-message-files-'));
});
afterEach(() => {
  vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true });
});

/** A daemon over the directory, the file it finds as `file` says at each press. */
function daemon(file: { bytes: Buffer; lapses?: number; size?: number; slow?: number }, of = 'org-a') {
  const found = vi.fn<InboxSource['file']>(async (_message, _path, holds): Promise<MessageLinkedFound | null> => {
    const { bytes, lapses = NOW + 86_400_000, size = bytes.length, slow = 0 } = file;
    if (!holds()) return null;
    return { ok: true, lapses, file: { name: 'notes.md', bytes: size, changedAt: new Date(NOW).toISOString(), read: async (offset, length) => (vi.setSystemTime(Date.now() + slow), bytes.subarray(offset, offset + length)) } };
  });
  const files = new MessageFiles({ on: true, source: { file: found }, place: () => ({ dir, of }), now: Date.now, log: () => {} });
  const changed = vi.fn();
  files.kind.watch(changed);
  const read = async () => {
    await files.kind.stamp();
    const answer = await files.kind.read();
    return answer?.form === 'whole' ? answer.records : null;
  };
  return { files, found, changed, read };
}
function press(signed = NOW) {
  const line = filePress(NAME, '/work/notes.md').lines[0] as unknown as FileLine;
  const at = new Date(signed).toISOString();
  const ctx: DoorContext = { recorded: at, files: new Map(), holds: () => true };
  return [{ key: '5eed0000-0000-4000-8000-0000000000a1', signed: at } as Press, line, ctx] as const;
}
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

it('refuses a press older than two minutes with nothing looked for, and one that grows so old while the file is read', async () => {
  const notes = { bytes: Buffer.from('# Notes'), slow: 0 };
  const { files, found, read } = daemon(notes);
  expect(await files.run(...press(NOW - FILE_PRESS_MS - 1))).toEqual({ is: 'refusal', refusal: 'too-old' });
  // the hub's own time counts too: a browser's clock ahead of it makes no press younger
  const [signed, line, ctx] = press();
  expect(await files.run(signed, line, { ...ctx, recorded: new Date(NOW - FILE_PRESS_MS - 1).toISOString() })).toEqual({ is: 'refusal', refusal: 'too-old' });
  expect(found).not.toHaveBeenCalled();
  notes.slow = FILE_PRESS_MS + 1;
  expect(await files.run(...press())).toEqual({ is: 'refusal', refusal: 'too-old' });
  expect(await read()).toEqual([]);
  expect(readdirSync(dir)).toEqual([]);
});

it('sends one version for a press, also handed again by a hub that lost the answer to a daemon that started since, whatever the file is by then', async () => {
  const first = Buffer.from('# As it was');
  const file = { bytes: first };
  const before = daemon(file);
  const given = press();
  const answer = await before.files.run(...given);
  expect(answer).toEqual({ is: 'receipt', receipt: { v: 1, key: given[1].key, act: 'file', record: expect.any(String) as string } });
  expect(before.changed).toHaveBeenCalled();
  const [record] = (await before.read())!;
  expect(record).toMatchObject({ envelope: { whose: { of: 'machine' }, lapses: new Date(NOW + FILE_KEPT_MS).toISOString(), bytes: [{ sha256: sha(first), size: first.length, type: 'text/plain' }] }, body: { name: 'notes.md', kind: 'text/plain' } });

  file.bytes = Buffer.from('# A secret written since');
  vi.setSystemTime(NOW + FILE_PRESS_MS + 1); // past its two minutes: its answer is what was sent
  const after = daemon(file);
  expect(await after.files.run(...given)).toEqual(answer);
  expect(await after.read()).toEqual([record]);
  expect(readFileSync((await after.files.kind.open(sha(first)))!)).toEqual(first);
  expect(after.found).not.toHaveBeenCalled();
});

it('lets a file go an hour after it was sent, or with its message, with no link to the hub, and with its enrollment', async () => {
  const { files, read, changed } = daemon({ bytes: Buffer.from('x'), lapses: NOW + 60_000 });
  await files.run(...press());
  changed.mockClear();
  expect(await read()).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(changed).toHaveBeenCalled();
  expect(readdirSync(dir)).toEqual(['files.json']);
  expect(await read()).toEqual([]);

  const later = daemon({ bytes: Buffer.from('y') });
  await later.files.run(...press(NOW + 60_000));
  expect(await later.read()).toHaveLength(1);
  expect(await daemon({ bytes: Buffer.from('y') }, 'org-b').read()).toEqual([]);
  expect(readdirSync(dir)).toEqual([]);
});

it.each([['of many pages', 3 * 1024 * 1024], ['of one read', 1_000]])('never sends a file %s that is of two versions, and sends one that is still again', async (_, size) => {
  const [old, rewritten] = [Buffer.alloc(size, 'a'), Buffer.alloc(size, 'b')];
  let writes = 1;
  let changed = 0;
  const source = async (): Promise<MessageLinkedFound> => ({
    ok: true, lapses: NOW + 86_400_000,
    file: { name: 'report.txt', bytes: old.length, changedAt: new Date(NOW + changed).toISOString(), read: async (offset, length) => {
      const page = Buffer.from((changed === 0 ? old : rewritten).subarray(offset, offset + length));
      if (offset + length >= size && writes > 0) { // written under the read of its end
        writes -= 1;
        changed += 1;
        page.fill('b', page.length / 2);
      }
      return page;
    } },
  });
  const run = async () => {
    const files = new MessageFiles({ on: true, source: { file: source }, place: () => ({ dir, of: 'org-a' }), now: Date.now, log: () => {} });
    const answer = await files.run(...press());
    await files.kind.stamp();
    const read = await files.kind.read();
    return [answer.is === 'receipt' && answer.receipt.why, read?.form === 'whole' && read.records.map(({ envelope }) => envelope.bytes[0]!.sha256)];
  };
  writes = 100; // written all the while
  expect(await run()).toEqual(['failed', []]);
  [writes, changed] = [1, 0];
  expect(await run()).toEqual([undefined, [sha(rewritten)]]);
});

it('keeps what was sent, and lets it go in time, where the key of the same enrollment is another', async () => {
  const { files, read } = daemon({ bytes: Buffer.from('x') });
  await files.run(...press());
  files.enrollmentChanged();
  expect(await read()).toHaveLength(1);
  files.enrollmentChanged();
  await vi.advanceTimersByTimeAsync(FILE_KEPT_MS);
  expect(readdirSync(dir)).toEqual(['files.json']);
});

it('begins with none under an enrollment like the one before, whose copies were destroyed', async () => {
  const { files, read } = daemon({ bytes: Buffer.from('x') });
  await files.run(...press());
  for (const name of readdirSync(dir)) rmSync(join(dir, name));
  files.enrollmentChanged();
  expect(await read()).toEqual([]);
});

it('says a file past the store’s 64 MiB is too large, and tells a picture and other bytes by what they are', async () => {
  const told = async (bytes: Buffer, size?: number) => {
    const { files, read } = daemon({ bytes, size });
    const answer = await files.run(...press());
    const kind = ((await read())!.at(-1)?.body as { kind?: string } | undefined)?.kind;
    for (const name of readdirSync(dir)) rmSync(join(dir, name));
    return kind ?? (answer.is === 'receipt' && answer.receipt.why);
  };
  expect(await told(Buffer.from('x'), 64 * 1024 * 1024 + 1)).toBe('large');
  expect(await told(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe('image/png');
  expect(await told(Buffer.from('<svg onload="x()"/>'))).toBe('text/plain');
  expect(await told(Buffer.from([1, 0, 2]))).toBe('application/octet-stream');
});
