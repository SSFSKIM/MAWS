// The transcript index's form (docs/doperpowers/specs/2026-12-12-transcript-index-design.md, Design §3, M1a): the encoder
// and the decoder are a pair with one property, decode(encode(event, record), record') serialising to the text of
// `event` whenever `record'` is a parse of the same line (B-1 to B-4, B-18), shown here over seeded arbitrary event and
// record trees, JSON's own rules included, and then rule by rule.
import { describe, expect, it } from 'vitest';
import { ByteWriter, decode, deepFreeze, derivedId, encode, FormCodec, FormMismatch, MIN_PLACED_STRING } from './index-form';

// A seeded generator (mulberry32), so every run walks the same cases and a failure names its seed
function rng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Rand = () => number;
const pick = <T>(r: Rand, items: readonly T[]): T => items[Math.floor(r() * items.length)]!;
const int = (r: Rand, n: number): number => Math.floor(r() * n);

const ALPHABET = ['a', 'b', 'z', ' ', '"', '\\', '\n', '\u0000', 'é', 'ß', '中', '😀', '\u2028', '#', '@', '1', '0'];
function text(r: Rand, max: number): string {
  const length = int(r, max + 1);
  let out = '';
  for (let i = 0; i < length; i++) out += pick(r, ALPHABET);
  return out;
}

// An own key named __proto__ is a key (JSON.parse makes it one); assignment would set the prototype instead
function setKey(object: Record<string, unknown>, key: string, value: unknown): void {
  if (key === '__proto__') Object.defineProperty(object, key, { value, enumerable: true, writable: true, configurable: true });
  else object[key] = value;
}

const KEYS = ['type', 'uuid', 'message', 'content', 'text', 'id', '0', '7', '10', '__proto__', 'a b', 'é', ''];

// A JSON value, as a parse could hold it
function json(r: Rand, depth: number): unknown {
  const roll = int(r, depth > 3 ? 6 : 9);
  switch (roll) {
    case 0:
      return null;
    case 1:
      return r() < 0.5;
    case 2:
      return pick(r, [0, 1, -1, 42, 2 ** 31, 2 ** 53 - 1, -(2 ** 53) + 1, 0.5, -1.25e-7, 1e21, 2 ** 60, Number.MIN_VALUE]);
    case 3:
    case 4:
    case 5:
      return r() < 0.3 ? `${text(r, 6)}-${int(r, 1000).toString(16)}-placed-string` : text(r, r() < 0.2 ? 200 : 20);
    case 6:
    case 7:
      return Array.from({ length: int(r, 5) }, () => json(r, depth + 1));
    default: {
      const object: Record<string, unknown> = {};
      for (let i = int(r, 6); i > 0; i--) setKey(object, pick(r, KEYS), json(r, depth + 1));
      return object;
    }
  }
}

// Every object, array and long string a parse holds, by walking it
function parts(value: unknown, out: { objects: object[]; strings: string[] } = { objects: [], strings: [] }): { objects: object[]; strings: string[] } {
  if (typeof value === 'string') {
    if (value.length >= MIN_PLACED_STRING) out.strings.push(value);
  } else if (typeof value === 'object' && value !== null) {
    out.objects.push(value);
    for (const item of Array.isArray(value) ? value : Object.values(value)) parts(item, out);
  }
  return out;
}

// A value an event could hold beside a line's parse: the parse's own objects and strings, ids derived from them, fresh
// JSON, and every value JSON.stringify treats by a rule of its own
function eventValue(r: Rand, line: { objects: object[]; strings: string[] }, depth: number): unknown {
  const roll = int(r, depth > 3 ? 14 : 18);
  switch (roll) {
    case 0:
      return line.objects.length > 0 ? pick(r, line.objects) : null; // the same object
    case 1:
      return line.strings.length > 0 ? ` ${pick(r, line.strings)}`.slice(1) : 'no-strings'; // an equal string, another copy
    case 2:
      return line.strings.length > 0 ? derivedId(pick(r, line.strings), int(r, 4), int(r, 4)) : 'none';
    case 3:
    case 4:
      return json(r, depth + 1);
    case 5:
      return pick(r, [undefined, () => 1, Symbol('s'), NaN, Infinity, -Infinity, -0]);
    case 6:
      return pick(r, [new Number(3.5), new String('boxed string'), new Boolean(false), new Date(Date.UTC(2026, 11, 12))]);
    case 7: {
      const own = r() < 0.5; // decided here: toJSON answers the same at every call
      return { toJSON: (key: string) => (own ? `toJSON of ${key}` : line.objects[0] ?? null) };
    }
    case 8:
      return pick(r, ['\ud800', 'lone \udfff low', 'pair 😀 \ud83d', '\udc00\ud800']);
    case 9:
      return line.strings.length > 0 ? `${pick(r, line.strings)} and more` : 'x';
    case 10:
      return structuredClone(line.objects.length > 0 ? pick(r, line.objects) : {}); // equal, not the same object: kept
    case 11:
    case 12:
    case 13:
      return text(r, 30);
    case 14:
    case 15:
      return Array.from({ length: int(r, 5) }, () => eventValue(r, line, depth + 1));
    default: {
      const object: Record<string, unknown> = {};
      for (let i = int(r, 7); i > 0; i--) setKey(object, pick(r, KEYS), eventValue(r, line, depth + 1));
      return object;
    }
  }
}

describe('the form: decode(encode(event, record), record) is the event (B-1 to B-4)', () => {
  it.each([undefined, 32, 256])('holds over seeded arbitrary event and record trees, with the line parsed again for the decode (the dial at %s)', (deepStringMin) => {
    const codec = new FormCodec(deepStringMin === undefined ? {} : { deepStringMin });
    let placed = 0;
    for (let seed = 1; seed <= 3000; seed++) {
      const r = rng(seed);
      const tree = { type: 'user', uuid: `0000-${seed}-placed-uuid`, body: json(r, 0) };
      const lineText = JSON.stringify(tree);
      const record = JSON.parse(lineText) as object; // what the follower parsed when it delivered the event
      const event = { id: derivedId(`0000-${seed}-placed-uuid`, int(r, 3), int(r, 3)), value: eventValue(r, parts(record), 0) };
      if (seed % 2 === 0) deepFreeze(record); // B-18's freeze changes nothing the codec reads
      const { buf, stats } = encode(codec, event, record);
      const again = JSON.parse(lineText) as object; // the row's bytes read again (B-1): another parse, equal text
      const text = JSON.stringify(decode(codec, buf, again));
      if (text !== JSON.stringify(event)) throw new Error(`seed ${seed}: the decoded event's text differs`);
      if (stats.literal < stats.bytes) placed += 1;
    }
    expect(placed).toBeGreaterThan(2000); // most cases leave something to the line, so the property is not met by keeping all
  });

  it('keeps nothing of a value the line holds: the same subtree, an equal long string, an id derived from one', () => {
    const codec = new FormCodec();
    const record = JSON.parse(JSON.stringify({ uuid: 'abcdef01-placed', message: { content: [{ type: 'text', text: 'x'.repeat(10_000) }] } })) as { uuid: string; message: { content: unknown[] } };
    const event = { id: 'abcdef01-placed@3#2', messageUuid: 'abcdef01-placed', content: record.message.content, text: `${'x'.repeat(10_000)}` };
    const { buf, stats } = encode(codec, event, record);
    expect(buf.length).toBeLessThan(40); // the shape, four places and the two numbers: no payload
    expect(stats.literal).toBe(0);
    expect(JSON.stringify(decode(codec, buf, JSON.parse(JSON.stringify(record))))).toBe(JSON.stringify(event));
  });

  it('turned down (IX-20), keeps a short string below the record\'s own fields and still places the record\'s own and the long ones', () => {
    const codec = new FormCodec({ deepStringMin: 64 });
    const long = 'y'.repeat(200);
    const record = JSON.parse(JSON.stringify({ uuid: 'abcdef01-placed', timestamp: '2026-12-13T00:00:00.000Z', message: { model: 'claude-model-name', content: [{ type: 'text', text: long }] } })) as object;
    const event = { id: 'abcdef01-placed#1', at: '2026-12-13T00:00:00.000Z', model: 'claude-model-name', text: long };
    const { buf, stats } = encode(codec, event, record);
    expect(stats.literal).toBe(2); // the model's name alone kept: a short-string entry's tag and number
    expect(JSON.stringify(decode(codec, buf, JSON.parse(JSON.stringify(record))))).toBe(JSON.stringify(event));
    // the same at the full dial places the model's name too
    expect(encode(new FormCodec(), event, record).stats.literal).toBe(0);
  });

  it('leaves a value to the line only where the encoder found it there (B-2): the decode reads the line it is given', () => {
    const codec = new FormCodec();
    const record = { uuid: 'uuid-0001-0001', note: 'a placed string', inner: { a: 1 } };
    const other = 'not in the line, and longer than a short string is';
    const event = { messageUuid: 'uuid-0001-0001', note: 'a placed string', inner: record.inner, copy: { a: 1 }, other };
    const { buf, stats } = encode(codec, event, record);
    // another line under the same places: what was left to the line follows it; what was kept does not
    const line = { uuid: 'uuid-0002-0002', note: 'another string', inner: { a: 2 } };
    expect(decode(codec, buf, line)).toEqual({ messageUuid: 'uuid-0002-0002', note: 'another string', inner: { a: 2 }, copy: { a: 1 }, other });
    // an equal object that is not the same one is not proven (B-2: the same object), so it is kept, as is the string
    expect(stats.literal).toBeGreaterThan(Buffer.byteLength(other));
  });

  it('keeps the whole event of an occurrence with no row (B-3), all of it counted as kept', () => {
    const codec = new FormCodec();
    const event = { id: 'anchor:120', kind: 'boundary.rewind', at: '2026-12-12T00:00:00.000Z', targetMessageUuid: 'uuid-0001-0001', prefillText: null };
    const { buf, stats } = encode(codec, event, null);
    expect(decode(codec, buf, null)).toEqual(event);
    expect(stats.literal).toBe(stats.bytes - 1 - 1); // all but the object's tag and its shape's id
  });

  it('writes the text JSON.stringify writes, by JSON\'s own rules (B-4)', () => {
    const codec = new FormCodec();
    const proto = {};
    Object.defineProperty(proto, '__proto__', { value: { held: true }, enumerable: true, writable: true, configurable: true });
    const cases: Array<[string, unknown]> = [
      ['a key whose value is undefined is absent', { a: undefined, b: 1, c: () => 0, d: Symbol('x') }],
      ['undefined, a function and a symbol in an array are null', [undefined, () => 0, Symbol('x'), 1]],
      ['a value with toJSON is what toJSON returns, given its key', { when: new Date(Date.UTC(2026, 0, 2)), own: { toJSON: (key: string) => ({ key }) }, list: [{ toJSON: (key: string) => key }] }],
      ['-0 is 0', { zero: -0, list: [-0] }],
      ['NaN and the infinities are null', [NaN, Infinity, -Infinity]],
      ['an own key named __proto__ is a key, not a prototype', proto],
      ['boxed primitives are their values', [new Number(2), new String('s'), new Boolean(true)]],
      ['integer-like keys come first, in order, as the object enumerates them', { b: 1, 10: 2, 2: 3, a: 4 }],
      ['numbers past the safe integers and fractions are exact', [2 ** 53, 2 ** 53 + 2, -(2 ** 60), 0.1 + 0.2, 5e-324, 1.7976931348623157e308]],
      ['strings with lone surrogates keep their code units', ['\ud800', 'a\udfffb', '😀', '😀\ud83d']],
      ['an empty object, an empty array and an empty string', { o: {}, a: [], s: '' }],
    ];
    for (const [rule, value] of cases) {
      const { buf } = encode(codec, value, null);
      expect(JSON.stringify(decode(codec, buf, null)), rule).toBe(JSON.stringify(value));
    }
    // the own __proto__ key decodes to an own key, and the prototype stays Object.prototype
    const back = decode(codec, encode(codec, proto, null).buf, null) as object;
    expect(Object.keys(back)).toEqual(['__proto__']);
    expect(Object.getPrototypeOf(back)).toBe(Object.prototype);
  });

  it('throws where JSON.stringify throws, and writes nothing then', () => {
    const codec = new FormCodec();
    const out = new ByteWriter(16);
    const cyclic: Record<string, unknown> = { a: 1 };
    cyclic.self = cyclic;
    expect(() => codec.encode(cyclic, null, out)).toThrow(TypeError);
    expect(() => codec.encode({ big: 1n }, null, out)).toThrow(TypeError);
    expect(() => codec.encode(undefined, null, out)).toThrow(TypeError);
    expect(out.length).toBe(0);
  });

  it('refuses a line that lacks a place the form names, naming no key', () => {
    const codec = new FormCodec();
    const { buf } = encode(codec, { text: 'a placed string here' }, { message: { secret: 'a placed string here' } });
    expect(() => decode(codec, buf, { message: {} })).toThrow(FormMismatch);
    expect(() => decode(codec, buf, { message: {} })).toThrow(/2 deep$/);
  });

  it('freezes what it is given, so a write after encoding throws where it happens (B-18)', () => {
    const record = deepFreeze(JSON.parse('{"message":{"content":[{"text":"t"}]}}') as { message: { content: Array<{ text: string }> } });
    const event = deepFreeze({ content: record.message.content, extra: { list: [1] } });
    expect(() => {
      record.message.content[0]!.text = 'changed';
    }).toThrow(TypeError);
    expect(() => {
      event.extra.list.push(2);
    }).toThrow(TypeError);
  });

  it('derives ids by one pure function and parses back only what it would derive', () => {
    expect(derivedId('u', 1, 0)).toBe('u');
    expect(derivedId('u', 1, 2)).toBe('u#2');
    expect(derivedId('u', 3, 0)).toBe('u@3');
    expect(derivedId('u', 3, 2)).toBe('u@3#2');
    const codec = new FormCodec();
    const record = { uuid: 'record-uuid-0001' };
    for (const id of ['record-uuid-0001#1', 'record-uuid-0001@2', 'record-uuid-0001@12#3', 'record-uuid-0001#01', 'record-uuid-0001@1', 'record-uuid-0001#0']) {
      const { buf, stats } = encode(codec, { id }, record);
      expect(decode(codec, buf, record), id).toEqual({ id });
      // canonical forms are derived and keep no characters; the others (a leading zero, `@1`, `#0`) are kept whole
      const derived = !/#0|@1(?!\d)/.test(id);
      expect(stats.literal === 0, id).toBe(derived);
    }
  });

  it('counts kept strings that are a stretch of a line\'s string when asked (U-4), and nothing otherwise', () => {
    const record = { message: { content: '<bash-input>ls -la</bash-input> please list the files in this folder and its parent' } };
    const event = { content: 'please list the files in this folder and its parent', other: 'nowhere in the line at all, not even in part' };
    expect(encode(new FormCodec({ measureSlices: true }), event, record).stats.sliceBytes).toBe(1 + 1 + Buffer.byteLength(event.content));
    expect(encode(new FormCodec(), event, record).stats.sliceBytes).toBe(0);
  });

  // The panel's gap-sweep#2: a line's long strings of one length were found by comparing each with every one before it,
  // so a wide record of many distinct strings of one length cost the square of their number to index. Past a few, they
  // are found by value: 40,000 such strings index in a small fraction of what the comparisons took (seconds), and the
  // first of two equal strings is still the place found
  it('indexes a wide line of many distinct strings of one length in time that grows with their number, not its square', () => {
    const wide = (n: number) => JSON.parse(JSON.stringify({ uuid: 'abcdef01-placed', message: { content: Array.from({ length: n }, (_, i) => ({ type: 'text', text: `${String(i).padStart(8, '0')}-${'v'.repeat(55)}` })) } })) as { message: { content: Array<{ text: string }> } };
    const record = wide(40_000);
    const event = { content: record.message.content, last: `${String(39_999).padStart(8, '0')}-${'v'.repeat(55)}`, first: `${String(0).padStart(8, '0')}-${'v'.repeat(55)}` };
    const codec = new FormCodec();
    const started = performance.now();
    const { buf, stats } = encode(codec, event, record);
    const ms = performance.now() - started;
    expect(stats.literal).toBe(0); // the subtree by identity, both strings found in the line
    expect(buf.length).toBeLessThan(40);
    expect(JSON.stringify(decode(codec, buf, JSON.parse(JSON.stringify(record))))).toBe(JSON.stringify(event));
    expect(ms).toBeLessThan(1_000);
  });
});
