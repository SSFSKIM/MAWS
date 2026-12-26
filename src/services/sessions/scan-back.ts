// A transcript's lines from its end backwards, in chunks, through a read-only handle: `visit` is given each chunk with the
// offset its first whole line starts at, newest chunk first, and stops the read by answering true. `floor`: the byte the
// read goes back to; `floorStarts`: whether a line starts there (the file's start, or where an earlier read ended).
import type { FileHandle } from 'node:fs/promises';

const NEWLINE = 0x0a;

export async function scanBack(handle: FileHandle, { size, floor, floorStarts, chunk }: { size: number; floor: number; floorStarts: boolean; chunk: number }, visit: (buffer: Buffer, from: number) => boolean): Promise<void> {
  let end = size;
  let head = Buffer.alloc(0); // the start of a line whose beginning lies before `end`, carried to the next read
  while (end > floor) {
    const start = Math.max(floor, end - chunk);
    const read = Buffer.alloc(end - start);
    const { bytesRead } = await handle.read(read, 0, read.length, start);
    const buffer = Buffer.concat([read.subarray(0, bytesRead), head]);
    // whole lines only: what precedes the buffer's first newline may begin further back
    const newline = buffer.indexOf(NEWLINE);
    const from = start === floor && floorStarts ? 0 : newline === -1 ? buffer.length : newline + 1;
    if (visit(buffer, from)) return;
    head = buffer.subarray(0, from);
    end = start;
  }
}
