import { describe, expect, it } from 'vitest';
import { encodeDocFrame, encodePtyFrame, type PtyFrame, splitLines, splitRecords } from './socket-protocol';

function collect(cap?: number) {
  const lines: string[] = [];
  let overflows = 0;
  const splitter = splitLines(
    (line) => void lines.push(line),
    () => void overflows++,
    cap,
  );
  return { lines, splitter, overflows: () => overflows };
}

describe('splitLines', () => {
  it('decodes a multi-byte character split between two chunks', () => {
    const { lines, splitter } = collect();
    const bytes = Buffer.from('"héllo ✓"\n');
    const cut = bytes.indexOf(0xc3) + 1; // inside the two-byte é
    splitter.push(bytes.subarray(0, cut));
    splitter.push(bytes.subarray(cut));
    expect(lines).toEqual(['"héllo ✓"']);
  });

  it('accepts a line of exactly the cap and overflows once past it, ignoring everything after', () => {
    const small = collect(8);
    small.splitter.push(Buffer.from('12345678\n'));
    expect(small.lines).toEqual(['12345678']);
    small.splitter.push(Buffer.from('1234'));
    small.splitter.push(Buffer.from('56789'));
    expect(small.overflows()).toBe(1);
    small.splitter.push(Buffer.from('\n{"later":1}\n'));
    expect(small.lines).toEqual(['12345678']);
    expect(small.overflows()).toBe(1);

    const whole = collect(8); // a complete line past the cap inside one chunk overflows too
    whole.splitter.push(Buffer.from('ok\n123456789\nnext\n'));
    expect(whole.lines).toEqual(['ok']);
    expect(whole.overflows()).toBe(1);
  });
});

// P3-A M5 (docs/doperpowers/plans/2026-10-12-p3-a-store.md; the P3 ledger's X24 binary-channel row): socket protocol 2
// carries document frames `0x00 | u32 length | u32 channel | payload` beside the JSON lines after the welcome.
type Record_ = { line: string } | { doc: number; frame: Uint8Array } | { pty: PtyFrame };

function records(lineCap?: number, frameCap?: number) {
  const out: Record_[] = [];
  const overflows: string[] = [];
  const splitter = splitRecords(
    {
      line: (text) => void out.push({ line: text }),
      doc: (channel, frame) => {
        expect(frame).toBeInstanceOf(Uint8Array);
        expect(frame.byteOffset).toBe(0); // its own buffer, so posting it on a MessagePort ships nothing more
        expect(frame.buffer.byteLength).toBe(frame.length);
        out.push({ doc: channel, frame });
      },
      pty: (frame) => {
        expect(frame.data.byteOffset).toBe(0); // P5 O2 M4: its own buffer, as a doc frame's
        expect(frame.data.buffer.byteLength).toBe(frame.data.length);
        out.push({ pty: frame });
      },
      overflow: (why) => void overflows.push(why),
    },
    lineCap,
    frameCap,
  );
  return { out, overflows, splitter };
}

// A frame whose payload holds a newline and the doc mark, between two lines, and a line right after a frame.
const PAYLOAD = Uint8Array.from([0x0a, 0x00, 0x7b, 0x0a, 0x00, 0xff]);
const STREAM = Buffer.concat([
  Buffer.from('{"t":"req","id":"1"}\n'),
  encodeDocFrame(7, PAYLOAD),
  Buffer.from('{"t":"évt"}\n'),
  encodeDocFrame(0xffff_ffff, new Uint8Array(0)),
  encodeDocFrame(3, Uint8Array.from([1, 2, 3])),
  Buffer.from('\n{"t":"res"}\n'),
]);
const EXPECTED: Record_[] = [
  { line: '{"t":"req","id":"1"}' },
  { doc: 7, frame: PAYLOAD },
  { line: '{"t":"évt"}' },
  { doc: 0xffff_ffff, frame: new Uint8Array(0) },
  { doc: 3, frame: Uint8Array.from([1, 2, 3]) },
  { line: '{"t":"res"}' },
];

describe('socket protocol 2: document frames beside the JSON lines (P3-A M5)', () => {
  it('encodes a frame as the mark, the length of channel and payload, the channel and the payload', () => {
    const frame = encodeDocFrame(0x0102_0304, Uint8Array.from([9, 8]));
    expect([...frame]).toEqual([0x00, 0, 0, 0, 6, 1, 2, 3, 4, 9, 8]);
  });

  it('splits lines and frames identically whichever byte boundary a read is cut at', () => {
    const whole = records();
    whole.splitter.push(STREAM);
    expect(whole.out).toEqual(EXPECTED);
    for (let cut = 1; cut < STREAM.length; cut++) {
      const two = records();
      two.splitter.push(STREAM.subarray(0, cut));
      two.splitter.push(STREAM.subarray(cut));
      expect(two.out, `cut at ${cut}`).toEqual(EXPECTED);
      expect(two.overflows).toEqual([]);
    }
    const bytewise = records();
    for (const byte of STREAM) bytewise.splitter.push(Buffer.from([byte]));
    expect(bytewise.out).toEqual(EXPECTED);
  });

  it('accepts a frame of exactly the cap and goes deaf at one past it, or at a length too short for a channel', () => {
    const at = records(64, 16);
    at.splitter.push(encodeDocFrame(1, new Uint8Array(16)));
    expect(at.out).toHaveLength(1);
    at.splitter.push(encodeDocFrame(1, new Uint8Array(17)).subarray(0, 9)); // the header alone names the length
    expect(at.overflows).toEqual(['a doc frame of 21 bytes']);
    at.splitter.push(Buffer.from('{"later":1}\n'));
    expect(at.out).toHaveLength(1);

    const short = records();
    short.splitter.push(Buffer.from([0x00, 0, 0, 0, 3, 0, 0, 0, 1]));
    expect(short.overflows).toHaveLength(1);
  });
});

// P5 O2 M4 (docs/doperpowers/plans/2026-10-27-p5-o2-mawsd.md, Interfaces "The pty frame"): `pty.data` as
// `0x01 | u32 L | u8 n | ptyId | u32 offset high | u32 offset low | data`, beside the lines and the doc frames.
describe('pty frames beside the lines and the doc frames (P5 O2 M4)', () => {
  const ID = '0b6f1a52-6a43-4d0e-9a4b-51b0d1d0c0de';
  const big = 2 ** 53 - 1; // the largest offset a frame carries
  const frame = (ptyId: string, offset: number, data: Uint8Array) => encodePtyFrame({ ptyId, offset, data })!;
  const MIXED = Buffer.concat([
    frame(ID, 0, Uint8Array.from([0x0a, 0x00, 0x01, 0x7b])),
    Buffer.from('{"t":"evt"}\n'),
    encodeDocFrame(9, Uint8Array.from([0x01, 0x0a])),
    frame(ID, 2 ** 32 + 5, new Uint8Array(0)),
    frame('p', big, Uint8Array.from([0xff])),
    Buffer.from('{"t":"res"}\n'),
  ]);
  const MIXED_EXPECTED: Record_[] = [
    { pty: { ptyId: ID, offset: 0, data: Uint8Array.from([0x0a, 0x00, 0x01, 0x7b]) } },
    { line: '{"t":"evt"}' },
    { doc: 9, frame: Uint8Array.from([0x01, 0x0a]) },
    { pty: { ptyId: ID, offset: 2 ** 32 + 5, data: new Uint8Array(0) } },
    { pty: { ptyId: 'p', offset: big, data: Uint8Array.from([0xff]) } },
    { line: '{"t":"res"}' },
  ];

  it('encodes the mark, the length after it, the id’s length and bytes, the offset’s two words and the data', () => {
    expect([...frame('ab', 2 ** 32 + 3, Uint8Array.from([7, 8]))]).toEqual([0x01, 0, 0, 0, 13, 2, 0x61, 0x62, 0, 0, 0, 1, 0, 0, 0, 3, 7, 8]);
  });

  it('round-trips through the splitter, interleaved with lines and doc frames, whichever byte a read is cut at', () => {
    const whole = records();
    whole.splitter.push(MIXED);
    expect(whole.out).toEqual(MIXED_EXPECTED);
    for (let cut = 1; cut < MIXED.length; cut++) {
      const two = records();
      two.splitter.push(MIXED.subarray(0, cut));
      two.splitter.push(MIXED.subarray(cut));
      expect(two.out, `cut at ${cut}`).toEqual(MIXED_EXPECTED);
      expect(two.overflows).toEqual([]);
    }
    const bytewise = records();
    for (const byte of MIXED) bytewise.splitter.push(Buffer.from([byte]));
    expect(bytewise.out).toEqual(MIXED_EXPECTED);
  });

  it('accepts a frame of exactly the cap and goes deaf at one past it, or at a length too short for its id and offset', () => {
    // the cap bounds L - 4, as for a doc frame: the whole record is at most the cap plus 9 bytes
    const cap = 9 + 1 + 16 - 4;
    const at = records(64, cap);
    at.splitter.push(frame('p', 0, new Uint8Array(16)));
    expect(at.out).toHaveLength(1);
    at.splitter.push(frame('p', 0, new Uint8Array(17)).subarray(0, 9)); // the header alone names the length
    expect(at.overflows).toEqual(['a pty frame of 27 bytes']);
    at.splitter.push(Buffer.from('{"later":1}\n'));
    expect(at.out).toHaveLength(1);

    const short = records();
    short.splitter.push(Buffer.from([0x01, 0, 0, 0, 8, 0, 0, 0, 0, 0, 0, 0, 0]));
    expect(short.overflows).toEqual(['a pty frame of 8 bytes']);
  });

  it('closes on an id running past the frame, an id that is not ASCII, or an offset at 2^53', () => {
    const past = records();
    past.splitter.push(Buffer.from([0x01, 0, 0, 0, 9, 1, 0x61, 0, 0, 0, 0, 0, 0, 0]));
    expect(past.overflows).toEqual(['a pty frame whose id of 1 bytes runs past its length']);

    const latin = records();
    latin.splitter.push(Buffer.from([0x01, 0, 0, 0, 10, 1, 0xe9, 0, 0, 0, 0, 0, 0, 0, 0]));
    expect(latin.overflows).toEqual(['a pty frame whose id is not ASCII']);

    const huge = records();
    huge.splitter.push(Buffer.from([0x01, 0, 0, 0, 10, 1, 0x61, 0, 0x20, 0, 0, 0, 0, 0, 0]));
    expect(huge.overflows).toEqual(['a pty frame whose offset is past 2^53']);
    huge.splitter.push(Buffer.from('{"later":1}\n'));
    expect(huge.out).toEqual([]);
  });
});
