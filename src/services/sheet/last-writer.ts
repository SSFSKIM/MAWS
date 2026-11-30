// Who wrote a session's transcript last (the question sheet's C5, F37; docs/doperpowers/plans/2026-11-27-question-sheet-c5-maws-run.md
// §W): each record the engine writes names the entrypoint that wrote it (`cli` for a terminal, MAWS's own for a launch
// of MAWS's, src/shared/engine/entrypoint.ts), so the newest record that names one says whether MAWS ran the session
// last. Read backwards from the file's end in blocks, whole lines only, up to a bound; the first line that parses and
// names an entrypoint answers. Read-only.
import { open, type FileHandle } from 'node:fs/promises';

export const LAST_WRITER_BLOCK_BYTES = 64 * 1024;
export const LAST_WRITER_MAX_BYTES = 8 * 1024 * 1024;

/** The `entrypoint` of the newest record that names one; null: no file, no such record in the last 8 MiB, or an I/O error. */
export async function lastEntrypoint(transcript: string, bounds: { blockBytes?: number; maxBytes?: number } = {}): Promise<string | null> {
  const blockBytes = bounds.blockBytes ?? LAST_WRITER_BLOCK_BYTES;
  const maxBytes = bounds.maxBytes ?? LAST_WRITER_MAX_BYTES;
  let file: FileHandle;
  try {
    file = await open(transcript, 'r');
  } catch {
    return null;
  }
  try {
    const { size } = await file.stat();
    const floor = Math.max(0, size - maxBytes);
    let end = size;
    // the bytes after the last line break read so far, kept for the next block: a line begun before it is completed there
    let tail: Buffer = Buffer.alloc(0);
    while (end > floor) {
      const start = Math.max(floor, end - blockBytes);
      const block = Buffer.alloc(end - start);
      const { bytesRead } = await file.read(block, 0, block.length, start);
      if (bytesRead !== block.length) return null; // the file shrank under the read: unknown
      const chunk = Buffer.concat([block, tail]);
      // Every line here is whole but the first, unless the block begins the file, or begins the bound just after a line
      // break: that first line is cut, and waits for the next block, which completes it.
      let first: number;
      if (start === 0 || (start === floor && (await byteBefore(file, start)) === 0x0a)) first = 0;
      else {
        const lineBreak = chunk.indexOf(0x0a);
        if (lineBreak < 0) {
          tail = chunk; // no line break in it: all of it belongs to a line that began earlier
          end = start;
          continue;
        }
        first = lineBreak + 1;
      }
      const found = newestEntrypoint(chunk.subarray(first));
      if (found !== null) return found;
      tail = chunk.subarray(0, first);
      end = start;
    }
    return null;
  } catch {
    return null;
  } finally {
    await file.close().catch(() => {});
  }
}

async function byteBefore(file: FileHandle, position: number): Promise<number | undefined> {
  const one = Buffer.alloc(1);
  const { bytesRead } = await file.read(one, 0, 1, position - 1);
  return bytesRead === 1 ? one[0] : undefined;
}

// The newest line of whole lines (newest last in the text) that parses as an object naming a string entrypoint.
function newestEntrypoint(bytes: Buffer): string | null {
  const lines = bytes.toString('utf8').split('\n');
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i]!.trim();
    if (line === '') continue;
    try {
      const record = JSON.parse(line) as unknown;
      if (typeof record === 'object' && record !== null && typeof (record as { entrypoint?: unknown }).entrypoint === 'string') return (record as { entrypoint: string }).entrypoint;
    } catch {
      // a line that does not parse (a partial write at the end) names nothing
    }
  }
  return null;
}
