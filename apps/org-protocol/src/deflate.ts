// Raw deflate (RFC 1951), for the messages a channel carries packed (sealed-channel.ts). The peer that packed one can be
// another member's machine, so what it inflates to is bounded while it inflates: it goes in a piece at a time, the next
// once what the last one gave was taken, and stops past `max`. So no more is ever held than `max` and what one piece can
// inflate to, about a thousand times its size.
const PIECE_BYTES = 4096;

async function through(stream: { writable: WritableStream<Uint8Array<ArrayBuffer>>; readable: ReadableStream<Uint8Array> }, bytes: Uint8Array<ArrayBuffer>, piece: number, max: number): Promise<Uint8Array<ArrayBuffer> | null> {
  const writer = stream.writable.getWriter();
  // what is wrong with the bytes is the reader's to hear
  const feed = async () => {
    for (let at = 0; at < bytes.length; at += piece) await writer.write(bytes.subarray(at, at + piece));
    await writer.close();
  };
  feed().catch(() => {});
  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done || value === undefined) break;
    size += value.length;
    if (size > max) {
      reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

export async function deflate(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  return (await through(new CompressionStream('deflate-raw'), bytes, bytes.length, Infinity))!;
}

/** The bytes inflated, or null once they pass `max`; rejects on bytes that are no whole deflate stream. */
export function inflate(bytes: Uint8Array<ArrayBuffer>, max: number): Promise<Uint8Array<ArrayBuffer> | null> {
  return through(new DecompressionStream('deflate-raw'), bytes, PIECE_BYTES, max);
}
