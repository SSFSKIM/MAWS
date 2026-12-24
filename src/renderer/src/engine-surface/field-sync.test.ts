// U1 of the mod client repair: a field a mod rewrites keeps every letter. The mod here is the evidence's `g-mask`: it
// keeps the real text and draws dots, over an engine whose answers and drawings take as long as a test says.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SURFACE_VALUE_MAX } from '@shared/engine/surface';
import { editOf, ENTER_CEILING_MS, FieldSync, type FieldPorts } from './field-sync';
import { tick } from './order';

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const settle = (ms = 5_000) => vi.advanceTimersByTimeAsync(ms);

interface Mod {
  value(): string | undefined; // what it draws
  on(kind: 'change' | 'submit', text: string): boolean; // false: no hook ran
}
const mask = () => {
  let real = '';
  let stored: string | null = null;
  const mod: Mod = {
    value: () => '•'.repeat(real.length),
    on(kind, typed) {
      const dots = /^•*/.exec(typed)![0].length;
      real = real.slice(0, dots) + typed.slice(dots).replace(/•/g, '');
      if (kind === 'submit') stored = real;
      return true;
    },
  };
  return { mod, real: () => real, stored: () => stored };
};

// The engine: a mod's handlers one after another, then a drawing evaluated when it is asked for.
function engine(mod: Mod, { input = 0, draw = 0 }: { input?: number; draw?: number } = {}) {
  const sent: [string, string][] = [];
  let queue = Promise.resolve();
  const state = { resting: false, caret: null as number | { start: number; end: number } | null, input, stuck: null as Promise<boolean> | null };
  const ports: FieldPorts = {
    send(kind, text) {
      sent.push([kind, text]);
      if (state.stuck) return state.stuck;
      const answer = queue.then(async () => {
        await wait(state.input);
        return mod.on(kind, text);
      });
      queue = answer.then(() => undefined);
      return answer;
    },
    probe: async () => {
      const value = mod.value();
      await wait(draw);
      return value;
    },
    resting: () => state.resting,
    caret: () => (state.caret === null ? null : typeof state.caret === 'number' ? { start: state.caret, end: state.caret } : state.caret),
  };
  return { ports, sent, state };
}

// Types at the end of what the field shows, as a person does: whatever is there when the key lands.
const type = (field: FieldSync, letter: string) => {
  const { text } = field.snapshot();
  field.edit(text + letter, { start: text.length, end: text.length }, text.length + 1);
};
const text = (field: FieldSync) => field.snapshot().text;

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('a field a mod rewrites', () => {
  for (const every of [0, 30, 60, 90, 120])
    for (const [input, draw] of [[10, 10], [70, 40], [200, 150], [700, 600]] as const)
      it(`keeps 13 letters typed ${every} ms apart, the engine answering in ${input} + ${draw} ms`, async () => {
        const secret = mask();
        const { ports } = engine(secret.mod, { input, draw });
        const field = new FieldSync('');
        field.connect(ports);
        for (const letter of 'correct-horse') {
          type(field, letter);
          await settle(every);
        }
        field.enter();
        await settle(20_000);
        expect(secret.stored()).toBe('correct-horse');
        expect(text(field)).toBe('•'.repeat(13));
      });

  it('sends one change at a time, and what is typed meanwhile as one later change', async () => {
    const secret = mask();
    const { ports, sent } = engine(secret.mod, { input: 50, draw: 50 });
    const field = new FieldSync('');
    field.connect(ports);
    for (const letter of 'abcd') type(field, letter);
    expect(text(field)).toBe('abcd'); // shown at once
    expect(sent).toEqual([['change', 'a']]);
    await settle(100);
    expect(text(field)).toBe('•bcd');
    expect(sent).toEqual([['change', 'a'], ['change', '•bcd']]);
    await settle();
    expect(text(field)).toBe('••••');
    expect(secret.real()).toBe('abcd');
    expect(sent).toHaveLength(2); // the drawing equals what is shown: nothing more to send
  });

  it('knows which of two equal letters went, by the selection before the edit', async () => {
    const secret = mask();
    const { ports } = engine(secret.mod);
    const field = new FieldSync('');
    field.connect(ports);
    field.edit('ab', { start: 0, end: 0 }, 2);
    await settle();
    // the mod's answer to "ab" is two dots; the first one deleted, then the whole typed again in its middle
    field.edit('•', { start: 0, end: 1 }, 0);
    expect(editOf('aa', 'a', { start: 1, end: 1 }, 0)).toEqual({ start: 0, end: 1, text: '' });
    expect(editOf('aa', 'a', { start: 2, end: 2 }, 1)).toEqual({ start: 1, end: 2, text: '' });
    expect(editOf('aa', 'a', { start: 0, end: 0 }, 0)).toEqual({ start: 0, end: 1, text: '' }); // forward delete
    expect(editOf('abc', 'aXYc', { start: 1, end: 2 }, 3)).toEqual({ start: 1, end: 2, text: 'XY' });
    expect(editOf('abc', 'abc!', null, null)).toEqual({ start: 3, end: 3, text: '!' });
    expect(editOf('abc', 'xyz', { start: 1, end: 1 }, 3)).toEqual({ start: 0, end: 3, text: 'xyz' }); // a selection that does not explain it
  });

  it('a masked field whose last letter is replaced shows its dots again, though their number is unchanged', async () => {
    const secret = mask();
    const { ports } = engine(secret.mod);
    const field = new FieldSync('');
    field.connect(ports);
    type(field, 'a');
    await settle();
    field.edit('b', { start: 0, end: 1 }, 1);
    await settle();
    expect(secret.real()).toBe('b');
    expect(text(field)).toBe('•');
  });

  it('carries an edit in the middle to the same place, the caret after it', async () => {
    let value = 'one two';
    const { ports, state } = engine({ value: () => value, on: (_, typed) => { value = typed.toUpperCase(); return true; } }, { input: 20 });
    const field = new FieldSync(value);
    field.connect(ports);
    field.edit('one! two', { start: 3, end: 3 }, 4);
    field.edit('one!? two', { start: 4, end: 4 }, 5);
    state.caret = 5;
    await settle(30);
    expect(field.snapshot()).toMatchObject({ text: 'ONE!? TWO', caret: { start: 5, end: 5 } });
    await settle();
    expect(field.snapshot()).toMatchObject({ text: 'ONE!? TWO', caret: { start: 5, end: 5 } });
  });

  it('keeps the place by its distance from the end when the mod’s text has another length', async () => {
    let value = '1234';
    const { ports, state } = engine({ value: () => value, on: (_, typed) => { value = typed.replace(/,/g, '').replace(/\B(?=(\d{3})+$)/g, ','); return true; } }, { input: 20 });
    const field = new FieldSync(value);
    field.connect(ports);
    field.edit('12934', { start: 2, end: 2 }, 3);
    field.edit('129834', { start: 3, end: 3 }, 4);
    state.caret = 4;
    await settle(30);
    expect(field.snapshot()).toMatchObject({ text: '12,9834', caret: { start: 5, end: 5 } });
    await settle();
    expect(text(field)).toBe('129,834');
  });
});

describe('a field a mod leaves alone', () => {
  const plain = (value: string | undefined): Mod => ({ value: () => value, on: () => true });

  it('keeps the draft when the drawing holds the value it held before, or none', async () => {
    for (const value of ['', undefined]) {
      const { ports } = engine(plain(value));
      const field = new FieldSync(value);
      field.connect(ports);
      type(field, 'h');
      await settle();
      type(field, 'i');
      await settle();
      field.draw(value, tick());
      expect(text(field)).toBe('hi');
    }
  });

  it('keeps the draft when no hook ran, asks for no drawing, and goes on sending', async () => {
    const { ports, sent } = engine({ value: () => 'other', on: () => false });
    const probe = vi.spyOn(ports, 'probe');
    const field = new FieldSync('');
    field.connect(ports);
    type(field, 'h');
    await settle();
    type(field, 'i');
    await settle();
    expect(text(field)).toBe('hi');
    expect(sent).toEqual([['change', 'h'], ['change', 'hi']]);
    expect(probe).not.toHaveBeenCalled();
  });

  it('takes a value another drawing brings while nothing is on its way, and none before the last round trip closed', async () => {
    const early = tick();
    const { ports } = engine({ value: () => value, on: (_, typed) => { value = typed; return true; } }, { input: 50 });
    let value = '';
    const field = new FieldSync(value);
    field.connect(ports);
    type(field, 'h');
    field.draw('while open', tick());
    expect(text(field)).toBe('h');
    const meanwhile = tick();
    await settle();
    for (const asked of [early, meanwhile]) {
      field.draw('asked before it closed', asked);
      expect(text(field)).toBe('h');
    }
    field.draw('filled by a button', tick());
    expect(text(field)).toBe('filled by a button');
    // a change of its own did not make it a field the mod steers: a drawing without news leaves the draft
    value = 'filled by a button';
    type(field, '!');
    expect(text(field)).toBe('filled by a button!');
  });

  it('a value a button cleared does not let a mod that never echoes erase the next letters', async () => {
    let value = 'hello';
    const { ports } = engine({ value: () => value, on: () => true });
    const field = new FieldSync(value);
    field.connect(ports);
    value = '';
    field.draw('', tick());
    expect(text(field)).toBe('');
    type(field, 'a');
    await settle();
    expect(text(field)).toBe('a');
  });
});

describe('Enter', () => {
  it('waits for the open round trip, submits the text up to it, and leaves what comes after to the next change', async () => {
    let value = '';
    const { ports, sent } = engine({ value: () => value, on: (kind, typed) => { value = kind === 'submit' ? '' : typed; return true; } }, { input: 50, draw: 50 });
    const field = new FieldSync('');
    field.connect(ports);
    type(field, 'h');
    type(field, 'i');
    field.enter();
    type(field, 'n');
    expect(sent).toEqual([['change', 'h']]);
    await settle(100);
    expect(sent.at(-1)).toEqual(['submit', 'hi']);
    field.enter(); // the new text's own
    await settle();
    expect(sent.slice(1)).toEqual([['submit', 'hi'], ['submit', 'n']]); // the mod cleared the field under the "n"
    expect(text(field)).toBe('');
  });

  it('submits the text as shown once it has waited its ceiling for a hook that does not answer', async () => {
    const { ports, sent, state } = engine({ value: () => '', on: () => true });
    state.stuck = new Promise(() => {});
    const field = new FieldSync('');
    field.connect(ports);
    type(field, 'h');
    type(field, 'i');
    await settle(ENTER_CEILING_MS * 3); // typing stays local and visible, the newest text waiting
    expect(sent).toEqual([['change', 'h']]);
    expect(text(field)).toBe('hi');
    field.enter();
    await settle(ENTER_CEILING_MS - 1);
    expect(sent).toHaveLength(1);
    await settle(1);
    expect(sent.at(-1)).toEqual(['submit', 'hi']);
  });

  it('a second tap on the same text is one submit', async () => {
    const { ports, sent } = engine({ value: () => '', on: () => true }, { input: 50 });
    const field = new FieldSync('');
    field.connect(ports);
    type(field, 'h');
    field.enter();
    field.enter();
    await settle();
    expect(sent.filter(([kind]) => kind === 'submit')).toEqual([['submit', 'h']]);
  });
});

it('sends the newest text once a stuck round trip fails', async () => {
  const { ports, sent, state } = engine({ value: () => undefined, on: () => true });
  let fail!: (handled: boolean) => void;
  state.stuck = new Promise((resolve) => void (fail = resolve));
  const field = new FieldSync('');
  field.connect(ports);
  for (const letter of 'abc') type(field, letter);
  state.stuck = null;
  fail(false);
  await settle();
  expect(sent).toEqual([['change', 'a'], ['change', 'abc']]);
});

it('while an input method composes, nothing is sent and nothing replaces the text', async () => {
  const secret = mask();
  const { ports, sent } = engine(secret.mod, { input: 50 });
  const field = new FieldSync('');
  field.connect(ports);
  type(field, 'a');
  field.compose(true);
  for (const next of ['aㅎ', 'a하', 'a한']) field.edit(next, { start: 1, end: Math.max(1, next.length - 1) }, 2);
  await settle(1_000);
  field.draw('drawn meanwhile', tick());
  expect(text(field)).toBe('a한');
  expect(sent).toEqual([['change', 'a']]);
  field.compose(false);
  expect(text(field)).toBe('•한');
  await settle();
  expect(secret.real()).toBe('a한');
  expect(text(field)).toBe('••');
});

it('a drawing that came while composing left the text as it was applies when it ends', () => {
  const field = new FieldSync('old');
  field.connect(engine({ value: () => 'new', on: () => true }).ports);
  field.compose(true);
  field.draw('new', tick());
  expect(text(field)).toBe('old');
  field.compose(false);
  expect(text(field)).toBe('new');
});

it('sends what was typed and not yet sent when the field goes', async () => {
  const { ports, sent } = engine({ value: () => '', on: () => true }, { input: 50 });
  const field = new FieldSync('');
  const release = field.connect(ports);
  type(field, 'h');
  type(field, 'i');
  release();
  expect(sent).toEqual([['change', 'h'], ['change', 'hi']]);
});

it('refuses a text past the wire’s length, and says so until an edit fits', () => {
  const { ports, sent } = engine({ value: () => '', on: () => true });
  const field = new FieldSync('kept');
  field.connect(ports);
  field.edit('x'.repeat(16_385));
  expect(field.snapshot()).toMatchObject({ text: 'kept', refused: true });
  field.enter();
  expect(sent).toEqual([]);
  field.edit('x'.repeat(16_384));
  expect(field.snapshot().refused).toBe(false);
  expect(sent).toHaveLength(1);
});

it('text typed while the session rested, which its woken engine was not given, gives way to the newly drawn value', async () => {
  const { ports, state } = engine({ value: () => '', on: () => true });
  let answer!: (handled: boolean) => void;
  state.resting = true;
  state.stuck = new Promise((resolve) => void (answer = resolve));
  const field = new FieldSync('•••');
  field.connect(ports);
  type(field, 'x');
  await settle();
  expect(text(field)).toBe('•••x');
  field.draw('', tick()); // the fresh engine's drawing
  expect(text(field)).toBe('•••x');
  state.resting = false;
  answer(false);
  await settle();
  expect(text(field)).toBe('');
});

it('typed at rest, each text goes at once in place of the last, and the one the woken engine took is the field’s', async () => {
  const { ports, sent, state } = engine({ value: () => 'abc!', on: () => true });
  const answers: ((handled: boolean) => void)[] = [];
  ports.send = (kind, value) => {
    sent.push([kind, value]);
    answers.splice(0).forEach((supersede) => supersede(false)); // as wake.ts holds a field's last text alone
    return new Promise((resolve) => answers.push(resolve));
  };
  state.resting = true;
  const field = new FieldSync('');
  field.connect(ports);
  for (const letter of 'ab') type(field, letter);
  await settle();
  type(field, 'c');
  expect(sent).toEqual([['change', 'a'], ['change', 'ab'], ['change', 'abc']]);
  await settle();
  expect(text(field)).toBe('abc');
  state.resting = false;
  type(field, 'd'); // awake, and the text is on its way: the next waits its turn
  expect(sent).toHaveLength(3);
  answers[0]!(true);
  await settle();
  expect(text(field)).toBe('abc!d');
  expect(sent.at(-1)).toEqual(['change', 'abc!d']);
});

// A mod that draws what it was given, by a change or whatever kind it answers.
const plain = (answers?: string): Mod => {
  let held = '';
  return { value: () => held, on: (kind, text) => (answers !== undefined && kind !== answers ? false : ((held = text), true)) };
};

describe('an act behind what was typed', () => {
  it('goes right after the text typed before it, not before and not with what follows', async () => {
    const { ports, sent } = engine(plain(), { input: 50, draw: 50 });
    const field = new FieldSync('');
    field.connect(ports);
    type(field, 'a');
    type(field, 'b');
    const go = vi.fn(() => void sent.push(['press', '']));
    expect(field.after(go)).toBe(true);
    type(field, 'c');
    expect(go).not.toHaveBeenCalled();
    await settle();
    expect(sent).toEqual([['change', 'a'], ['change', 'ab'], ['press', ''], ['change', 'abc']]);
    expect(field.after(go)).toBe(false); // nothing waits: it may go at once
  });

  it('waits no longer than Enter does, and is not lost with the field', async () => {
    const { ports, sent, state } = engine({ value: () => '', on: () => true });
    state.stuck = new Promise(() => {});
    const field = new FieldSync('');
    const release = field.connect(ports);
    type(field, 'a');
    type(field, 'b');
    const go = vi.fn();
    field.after(go);
    await vi.advanceTimersByTimeAsync(ENTER_CEILING_MS);
    expect([sent.at(-1), go.mock.calls.length]).toEqual([['change', 'ab'], 1]);
    type(field, 'c');
    field.after(go);
    release();
    expect([sent.at(-1), go.mock.calls.length]).toEqual([['change', 'abc'], 2]);
  });

  it('still goes where a rewrite left what was typed too long to send', async () => {
    let held = '';
    const { ports, sent } = engine({ value: () => held, on: (_, text) => ((held = text === 'a' ? 'x'.repeat(SURFACE_VALUE_MAX) : text), true) }, { input: 20, draw: 20 });
    const field = new FieldSync('');
    field.connect(ports);
    type(field, 'a');
    type(field, 'b');
    const go = vi.fn();
    expect(field.after(go)).toBe(true);
    await settle();
    expect(go).toHaveBeenCalledTimes(1);
    expect(field.snapshot()).toMatchObject({ refused: true, text: `${'x'.repeat(SURFACE_VALUE_MAX)}b` });
    expect(sent).toEqual([['change', 'a']]);
  });
});

it('letters that went with an Enter the mod takes no notice of are still sent as a change', async () => {
  const { ports, sent } = engine(plain('change'), { input: 20 });
  const field = new FieldSync('');
  field.connect(ports);
  type(field, 'a');
  type(field, 'b');
  field.enter();
  type(field, 'c');
  await settle();
  expect(sent.slice(0, 3)).toEqual([['change', 'a'], ['submit', 'ab'], ['change', 'ab']]);
  expect(sent.at(-1)).toEqual(['change', 'abc']);
});

it('two Enters behind a stuck round trip each have their ceiling', async () => {
  const { ports, sent, state } = engine({ value: () => '', on: () => true });
  state.stuck = new Promise(() => {});
  const field = new FieldSync('');
  field.connect(ports);
  type(field, 'a');
  type(field, 'b');
  field.enter();
  type(field, 'c');
  field.enter();
  await vi.advanceTimersByTimeAsync(2 * ENTER_CEILING_MS);
  expect(sent).toEqual([['change', 'a'], ['submit', 'ab'], ['submit', 'abc']]);
});

it('a Save behind an Enter the mod takes no notice of waits for the letters that went with it', async () => {
  for (const early of [true, false]) {
    const { ports, sent } = engine(plain('change'), { input: 20 });
    const field = new FieldSync('');
    field.connect(ports);
    type(field, 'a');
    type(field, 'b');
    field.enter();
    if (!early) await vi.advanceTimersByTimeAsync(30); // the submit is on its way
    expect(field.after(() => void sent.push(['press', '']))).toBe(true);
    await settle();
    expect(sent).toEqual([['change', 'a'], ['submit', 'ab'], ['change', 'ab'], ['press', '']]);
  }
});

it('a whole text replaced, and one selected to be, stay whole over a longer rewrite', async () => {
  const { ports, sent, state } = engine({ value: () => '1,234', on: () => true }, { input: 20 });
  const field = new FieldSync('');
  field.connect(ports);
  field.edit('1234');
  type(field, '5');
  field.edit('9', { start: 0, end: 5 }, 1);
  state.caret = { start: 0, end: 1 };
  await vi.advanceTimersByTimeAsync(30);
  expect(sent[1]).toEqual(['change', '9']);
  const other = engine({ value: () => '1,234', on: () => true }, { input: 20 });
  other.state.caret = { start: 0, end: 4 };
  const second = new FieldSync('');
  second.connect(other.ports);
  second.edit('1234');
  await settle();
  expect(second.snapshot()).toMatchObject({ text: '1,234', caret: { start: 0, end: 5 } });
});
