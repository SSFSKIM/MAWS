// The door's lines (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §7, P10): the text a surface sends is
// compact and in B1's §3 order, the same line is the same bytes, and the check of a line as it came takes only the
// compact form of its own parse, well formed, of a shape a surface may send.
import { describe, expect, it } from 'vitest';
import { BOARD_ACT_MAX, commentLine, declineLine, doneLine, lineText, readLine, seenLine } from './lines';

const KEY = '5eed0000-0000-4000-8000-00000000c001';

describe('lineText', () => {
  it('writes each line compact, its members in §3’s order whatever order the object holds them in', () => {
    expect(lineText(doneLine({ wake: null, text: 'logged in with account B', revision: 2, task: 't1', key: KEY }))).toBe(
      `{"v":1,"key":"${KEY}","act":"done","task":"t1","revision":2,"text":"logged in with account B","wake":null}`,
    );
    expect(lineText(declineLine({ key: KEY, task: 't2', revision: 1, text: 'not mine', wake: false }))).toBe(`{"v":1,"key":"${KEY}","act":"decline","task":"t2","revision":1,"text":"not mine","wake":false}`);
    expect(lineText(commentLine({ key: KEY, task: 't1', text: 'which account?', wake: true }))).toBe(`{"v":1,"key":"${KEY}","act":"comment","task":"t1","text":"which account?","wake":true}`);
    expect(lineText(seenLine({ key: KEY, task: 't1', seq: 14 }))).toBe(`{"v":1,"key":"${KEY}","act":"seen","task":"t1","seq":14}`);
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
