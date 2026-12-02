// The door's lines (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §7, P10): the text a surface sends is
// compact and in B1's §3 order, the same line is the same bytes, and the check of a line as it came takes only the
// compact form of its own parse, well formed, of a shape a surface may send.
import { describe, expect, it } from 'vitest';
import { BOARD_ACT_MAX, commentLine, declineLine, doneLine, lineText, readLine, readTellLine, reopenLine, seenLine, TELL_KEYS_MAX, tellLine } from './lines';

const KEY = '5eed0000-0000-4000-8000-00000000c001';

describe('lineText', () => {
  it('writes each line compact, its members in §3’s order whatever order the object holds them in', () => {
    expect(lineText(doneLine({ wake: null, text: 'logged in with account B', revision: 2, task: 't1', key: KEY }))).toBe(
      `{"v":1,"key":"${KEY}","act":"done","task":"t1","revision":2,"text":"logged in with account B","wake":null}`,
    );
    expect(lineText(declineLine({ key: KEY, task: 't2', revision: 1, text: 'not mine', wake: false }))).toBe(`{"v":1,"key":"${KEY}","act":"decline","task":"t2","revision":1,"text":"not mine","wake":false}`);
    expect(lineText(commentLine({ key: KEY, task: 't1', text: 'which account?', wake: true }))).toBe(`{"v":1,"key":"${KEY}","act":"comment","task":"t1","text":"which account?","wake":true}`);
    expect(lineText(seenLine({ key: KEY, task: 't1', seq: 14 }))).toBe(`{"v":1,"key":"${KEY}","act":"seen","task":"t1","seq":14}`);
    // B6's §23: a reopen names the revision the closed card showed and carries the reason, and no wake
    expect(lineText(reopenLine({ text: 'the console still asks for a login', revision: 2, task: 't7', key: KEY }))).toBe(`{"v":1,"key":"${KEY}","act":"reopen","task":"t7","revision":2,"text":"the console still asks for a login"}`);
  });

  it('writes text outside ASCII as itself, and the same line as the same bytes', () => {
    const line = commentLine({ key: KEY, task: 't1', text: '계정 B로 로그인 — "done"\n', wake: null });
    expect(lineText(line)).toBe(`{"v":1,"key":"${KEY}","act":"comment","task":"t1","text":"계정 B로 로그인 — \\"done\\"\\n","wake":null}`);
    expect(lineText(structuredClone(line))).toBe(lineText(line));
    expect(readLine(lineText(line))).toEqual(line);
  });
});

describe('readLine', () => {
  const done = `{"v":1,"key":"${KEY}","act":"done","task":"t1","revision":2,"text":"","wake":null}`;

  it('takes a line that is the compact form of its own parse', () => {
    expect(readLine(done)).toEqual({ v: 1, key: KEY, act: 'done', task: 't1', revision: 2, text: '', wake: null });
  });

  it('refuses a repeated member, white space outside a string, an escape the serializer would not write, and a line that is not JSON', () => {
    expect(readLine(done.replace('"revision":2,', '"revision":1,"revision":2,'))).toBeNull();
    expect(readLine(done.replace('"act":"done"', '"act": "done"'))).toBeNull();
    expect(readLine(`${done}\n`)).toBeNull();
    expect(readLine(` ${done}`)).toBeNull();
    expect(readLine(done.replace('"text":""', '"text":"\\u0041"'))).toBeNull();
    expect(readLine(done.slice(0, -1))).toBeNull();
    expect(readLine('')).toBeNull();
  });

  it('refuses a lone surrogate written raw as well as escaped', () => {
    expect(readLine(done.replace('"text":""', '"text":"\ud800"'))).toBeNull();
    expect(readLine(done.replace('"text":""', '"text":"\\udfff"'))).toBeNull();
    expect(readLine(done.replace('"text":""', '"text":"\\ud83d\\ude00"'))).toBeNull(); // a pair, but escaped: not the serializer's form
    expect(readLine(done.replace('"text":""', '"text":"😀"'))).not.toBeNull();
  });

  it('takes a reopen as lineText writes it, with an empty reason or a reason of its own, and refuses one with a wake or no revision', () => {
    const reopen = reopenLine({ key: KEY, task: 't1', revision: 2, text: '' });
    expect(readLine(lineText(reopen))).toEqual(reopen);
    const said = reopenLine({ key: KEY, task: 't1', revision: 2, text: 'still "asks"\nfor a login' });
    expect(readLine(lineText(said))).toEqual(said);
    expect(readLine(lineText(reopen).replace('"text":""', '"text":"","wake":null'))).toBeNull();
    expect(readLine(lineText(reopen).replace('"revision":2,', ''))).toBeNull();
    expect(readLine(lineText(reopen).replace('"revision":2', '"revision":2.0'))).toBeNull();
  });

  it('refuses a `shown` and a `tell`, a member its act does not list, and a value of another type', () => {
    expect(readLine(`{"v":1,"key":"${KEY}","act":"shown","task":"t1","session":"5eed0000-0000-4000-8000-0000000000a2","keys":["t1.1"]}`)).toBeNull();
    expect(readLine(`{"v":1,"key":"${KEY}","act":"tell","task":"t1","session":"5eed0000-0000-4000-8000-0000000000a3","keys":["t1.1"]}`)).toBeNull();
    expect(readLine(done.replace('"wake":null', '"wake":null,"by":"page"'))).toBeNull();
    expect(readLine(done.replace('"wake":null', '"wake":0'))).toBeNull();
    expect(readLine(done.replace('"revision":2', '"revision":true'))).toBeNull();
    expect(readLine('[]')).toBeNull();
  });

  it('never throws: a value nested deeper than any recursion is refused', () => {
    const deep = `${'['.repeat(100_000)}${']'.repeat(100_000)}`;
    expect(readLine(deep)).toBeNull();
    expect(readLine(done.replace('"wake":null', `"wake":null,"x":${deep}`))).toBeNull();
    expect(readLine(`{"x":${'{"x":'.repeat(50_000)}1${'}'.repeat(50_000)}}`)).toBeNull();
  });

  it('names the door’s bound', () => {
    expect(BOARD_ACT_MAX).toBe(50);
  });
});

// B3's M4 (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md §20): the waker's `tell`, sent only as lineText
// writes it and read by readLine's rule, apart from readLine, which goes on refusing it
describe('the waker’s `tell` line', () => {
  const SESSION = '5eed0000-0000-4000-8000-0000000000a3';
  const tell = `{"v":1,"key":"${KEY}","act":"tell","task":"t1","session":"${SESSION}","keys":["t1.1","t1.2"]}`;

  it('is written compact, in §3’s order, and read back as itself', () => {
    expect(lineText(tellLine(KEY, 't1', SESSION, ['t1.1', 't1.2']))).toBe(tell);
    expect(readTellLine(tell)).toEqual(tellLine(KEY, 't1', SESSION, ['t1.1', 't1.2']));
    expect(readLine(tell)).toBeNull();
  });

  it('holds the door’s bounds: one key at least, a thousand at most', () => {
    const keys = (n: number) => Array.from({ length: n }, (_, i) => `t1.${i + 1}`);
    expect(TELL_KEYS_MAX).toBe(1_000);
    expect(readTellLine(lineText(tellLine(KEY, 't1', SESSION, keys(1_000))))).not.toBeNull();
    expect(readTellLine(lineText(tellLine(KEY, 't1', SESSION, keys(1_001))))).toBeNull();
    expect(readTellLine(lineText(tellLine(KEY, 't1', SESSION, [])))).toBeNull();
  });

  it('refuses what readLine refuses: white space, a repeated member, a member it does not list, and a surface’s line', () => {
    expect(readTellLine(tell.replace('"task":"t1"', '"task":"t2","task":"t1"'))).toBeNull();
    expect(readTellLine(tell.replace('"act":"tell"', '"act": "tell"'))).toBeNull();
    expect(readTellLine(tell.replace('"keys":', '"by":"maws","keys":'))).toBeNull();
    expect(readTellLine(tell.replace('"t1.1"', '"t01.1"'))).toBeNull();
    expect(readTellLine(`{"v":1,"key":"${KEY}","act":"seen","task":"t1","seq":14}`)).toBeNull();
    expect(readTellLine(`${'['.repeat(100_000)}${']'.repeat(100_000)}`)).toBeNull();
  });

  it('refuses its members in any order but the pin’s, which readLine’s rule alone lets pass', () => {
    const reordered = `{"v":1,"key":"${KEY}","act":"tell","session":"${SESSION}","task":"t1","keys":["t1.1","t1.2"]}`;
    expect(JSON.stringify(JSON.parse(reordered))).toBe(reordered); // compact: only the order is not lineText's
    expect(readTellLine(reordered)).toBeNull();
    expect(readTellLine(`{"key":"${KEY}","v":1,"act":"tell","task":"t1","session":"${SESSION}","keys":["t1.1","t1.2"]}`)).toBeNull();
  });
});
