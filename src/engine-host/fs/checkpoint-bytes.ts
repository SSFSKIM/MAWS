/**
 * The stored index's plain-data byte primitive (docs/doperpowers/specs/2026-12-19-stored-index-design.md, SB-3 and
 * SB-3a): what every fold-state class writes its state with, and reads it back with. A writer's `finish` copies exactly
 * the bytes written into a zero-filled buffer, so no unused tail of a grown allocation ever leaves the process (SB-3a).
 * A reader fails closed: any read past its end, or a malformed length, throws `CheckpointFormatError`, and the caller
 * treats the checkpoint as bad (SB-12), never as a partial state.
 *
 * Little-endian throughout. Typed arrays are written as their first `count` elements only.
 */

export class CheckpointFormatError extends Error {
  constructor(what: string) {
    super(`checkpoint: ${what}`);
    this.name = 'CheckpointFormatError';
  }
}

export class CheckpointWriter {
  private buf: Buffer;
  private at = 0;

  constructor(capacity = 4096) {
    this.buf = Buffer.allocUnsafe(Math.max(64, capacity));
  }

  get length(): number {
    return this.at;
  }

  private ensure(more: number): void {
    const need = this.at + more;
    if (need <= this.buf.length) return;
    let next = this.buf.length * 2;
    while (next < need) next *= 2;
    const grown = Buffer.allocUnsafe(next);
    this.buf.copy(grown, 0, 0, this.at);
    this.buf = grown;
  }

  u8(value: number): void {
    this.ensure(1);
    this.buf[this.at++] = value & 0xff;
  }

  bool(value: boolean): void {
    this.u8(value ? 1 : 0);
  }

  // An unsigned integer up to 2^53, seven bits a byte
  varint(value: number): void {
    if (!Number.isSafeInteger(value) || value < 0) throw new CheckpointFormatError(`varint out of range: ${value}`);
    this.ensure(8);
    let rest = value;
    while (rest >= 0x80) {
      this.buf[this.at++] = (rest % 0x80) | 0x80;
      rest = Math.floor(rest / 0x80);
    }
    this.buf[this.at++] = rest;
  }

  // A signed safe integer (zigzag), for the -1 sentinels the fold uses (NO_KEY and the like)
  svarint(value: number): void {
    if (!Number.isSafeInteger(value)) throw new CheckpointFormatError(`svarint out of range: ${value}`);
    this.varint(value >= 0 ? value * 2 : -value * 2 - 1);
  }

  f64(value: number): void {
    this.ensure(8);
    this.buf.writeDoubleLE(value, this.at);
    this.at += 8;
  }

  // B-4: JSON can carry unpaired surrogates, which UTF-8 replaces. A nonnegative length
  // counts UTF-8 bytes; a negative one names that many UTF-16LE code units instead.
  str(value: string): void {
    const wide = /\p{Surrogate}/u.test(value);
    const bytes = wide ? value.length * 2 : Buffer.byteLength(value, 'utf8');
    this.svarint(wide ? -value.length : bytes);
    this.ensure(bytes);
    this.at += this.buf.write(value, this.at, bytes, wide ? 'utf16le' : 'utf8');
  }

  // A string or null (one flag byte, then the string)
  strOrNull(value: string | null): void {
    this.bool(value !== null);
    if (value !== null) this.str(value);
  }

  bytes(value: Uint8Array, count: number = value.byteLength): void {
    if (count > value.byteLength) throw new CheckpointFormatError('bytes past the source');
    this.varint(count);
    this.ensure(count);
    this.buf.set(value.subarray(0, count), this.at);
    this.at += count;
  }

  // Plain JSON data (records, small structured values); never a closure or a class instance
  json(value: unknown): void {
    this.str(JSON.stringify(value) ?? 'null');
  }

  private typed(view: ArrayBufferView, elementBytes: number, count: number): void {
    const bytes = count * elementBytes;
    if (bytes > view.byteLength) throw new CheckpointFormatError('typed array past the source');
    this.varint(count);
    this.ensure(bytes);
    this.buf.set(new Uint8Array(view.buffer, view.byteOffset, bytes), this.at);
    this.at += bytes;
  }

  i32s(value: Int32Array, count: number = value.length): void {
    this.typed(value, 4, count);
  }

  u32s(value: Uint32Array, count: number = value.length): void {
    this.typed(value, 4, count);
  }

  u16s(value: Uint16Array, count: number = value.length): void {
    this.typed(value, 2, count);
  }

  f64s(value: Float64Array, count: number = value.length): void {
    this.typed(value, 8, count);
  }

  // The bytes written, copied into an exactly sized, zero-filled buffer (SB-3a)
  finish(): Buffer {
    const out = Buffer.alloc(this.at);
    this.buf.copy(out, 0, 0, this.at);
    return out;
  }
}

export class CheckpointReader {
  private at = 0;

  constructor(private readonly buf: Buffer) {}

  get offset(): number {
    return this.at;
  }

  get done(): boolean {
    return this.at === this.buf.length;
  }

  // Throws unless every byte was read: a section with bytes left over is malformed
  end(): void {
    if (!this.done) throw new CheckpointFormatError(`${this.buf.length - this.at} bytes left over`);
  }

  private need(bytes: number): void {
    if (bytes < 0 || this.at + bytes > this.buf.length) throw new CheckpointFormatError('read past the end');
  }

  u8(): number {
    this.need(1);
    return this.buf[this.at++]!;
  }

  bool(): boolean {
    const value = this.u8();
    if (value > 1) throw new CheckpointFormatError(`bad bool ${value}`);
    return value === 1;
  }

  varint(): number {
    let value = 0;
    let scale = 1;
    for (let i = 0; i < 8; i++) {
      const byte = this.u8();
      value += (byte & 0x7f) * scale;
      if (byte < 0x80) {
        if (!Number.isSafeInteger(value)) throw new CheckpointFormatError('varint out of range');
        return value;
      }
      scale *= 0x80;
    }
    throw new CheckpointFormatError('varint too long');
  }

  svarint(): number {
    const z = this.varint();
    return z % 2 === 0 ? z / 2 : -(z + 1) / 2;
  }

  f64(): number {
    this.need(8);
    const value = this.buf.readDoubleLE(this.at);
    this.at += 8;
    return value;
  }

  str(): string {
    const length = this.svarint();
    const bytes = length < 0 ? -length * 2 : length;
    this.need(bytes);
    const value = this.buf.toString(length < 0 ? 'utf16le' : 'utf8', this.at, this.at + bytes);
    this.at += bytes;
    return value;
  }

  strOrNull(): string | null {
    return this.bool() ? this.str() : null;
  }

  // A copy, never a view into the checkpoint's buffer
  bytes(): Buffer<ArrayBuffer> {
    const count = this.varint();
    this.need(count);
    const out = Buffer.alloc(count);
    this.buf.copy(out, 0, this.at, this.at + count);
    this.at += count;
    return out;
  }

  json<T = unknown>(): T {
    const text = this.str();
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new CheckpointFormatError('bad json');
    }
  }

  // Exactly the `count` elements written, copied into a fresh buffer. A restorer that keeps spare capacity grows and
  // fills it itself (the fold's arrays fill theirs with sentinels such as -1, never with zero)
  private typed(elementBytes: number): ArrayBuffer {
    const count = this.varint();
    const bytes = count * elementBytes;
    this.need(bytes);
    const raw = new ArrayBuffer(bytes);
    new Uint8Array(raw).set(this.buf.subarray(this.at, this.at + bytes));
    this.at += bytes;
    return raw;
  }

  i32s(): Int32Array<ArrayBuffer> {
    return new Int32Array(this.typed(4));
  }

  u32s(): Uint32Array<ArrayBuffer> {
    return new Uint32Array(this.typed(4));
  }

  u16s(): Uint16Array<ArrayBuffer> {
    return new Uint16Array(this.typed(2));
  }

  f64s(): Float64Array<ArrayBuffer> {
    return new Float64Array(this.typed(8));
  }
}
