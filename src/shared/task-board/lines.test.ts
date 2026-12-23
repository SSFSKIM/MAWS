// The door's lines (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §7, P10): the text a surface sends is
// compact and in B1's §3 order, the same line is the same bytes, and the check of a line as it came takes only the
// compact form of its own parse, well formed, of a shape a surface may send.
import { describe, expect, it } from 'vitest';
import { BOARD_ACT_MAX, commentLine, declineLine, deferLine, dismissLine, doneLine, lineText, readLine, readTellLine, reopenLine, seenLine, TELL_KEYS_MAX, tellLine, undeferLine } from './lines';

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

// The Task Board's B7 (M2; docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §29, §32): a done, a decline and a
// comment may name staged files, written after `wake` and only where there are some
describe('a line’s files', () => {
  const ID = '4dace030c5812a646f2bca6b76c57bbf65830c68e79629b9df1024d14c7e6ad7';
  const files = [{ id: ID, name: 'proof.png' }];

  it('are written last, after `wake`, and a line with none is byte for byte the line it was', () => {
    expect(lineText(doneLine({ key: KEY, task: 't1', revision: 1, text: 'rotated', wake: null, files }))).toBe(`{"v":1,"key":"${KEY}","act":"done","task":"t1","revision":1,"text":"rotated","wake":null,"files":[{"id":"${ID}","name":"proof.png"}]}`);
    expect(lineText(declineLine({ key: KEY, task: 't2', revision: 1, text: 'not mine', wake: false, files }))).toBe(`{"v":1,"key":"${KEY}","act":"decline","task":"t2","revision":1,"text":"not mine","wake":false,"files":[{"id":"${ID}","name":"proof.png"}]}`);
    expect(lineText(commentLine({ key: KEY, task: 't1', text: '', wake: null, files }))).toBe(`{"v":1,"key":"${KEY}","act":"comment","task":"t1","text":"","wake":null,"files":[{"id":"${ID}","name":"proof.png"}]}`);
    const without = lineText(doneLine({ key: KEY, task: 't1', revision: 2, text: 'logged in with account B', wake: null }));
    expect(lineText(doneLine({ key: KEY, task: 't1', revision: 2, text: 'logged in with account B', wake: null, files: [] }))).toBe(without); // never an empty list
    expect(without).toBe(`{"v":1,"key":"${KEY}","act":"done","task":"t1","revision":2,"text":"logged in with account B","wake":null}`);
  });

  it('write each file as its id and its name, in that order, whatever else the object holds', () => {
    const odd = [{ name: 'proof.png', id: ID, kind: 'image/png' }] as unknown as typeof files;
    expect(lineText(doneLine({ key: KEY, task: 't1', revision: 1, text: '', wake: null, files: odd }))).toContain(`"files":[{"id":"${ID}","name":"proof.png"}]`);
  });

  it('are read back as written, and a line whose files are not in that order or form is refused', () => {
    const line = doneLine({ key: KEY, task: 't1', revision: 1, text: 'rotated', wake: null, files });
    expect(readLine(lineText(line))).toEqual(line);
    expect(readLine(lineText(line).replace(`{"id":"${ID}","name":"proof.png"}`, `{"name":"proof.png","id":"${ID}"}`))).toEqual(line); // compact, and the schema's
    expect(readLine(lineText(line).replace('"files":[', '"files": ['))).toBeNull();
    expect(readLine(lineText(line).replace(`"name":"proof.png"`, `"name":"proof.png","kind":"image/png"`))).toBeNull();
    expect(readLine(lineText(seenLine({ key: KEY, task: 't1', seq: 1 })).replace('}', `,"files":[{"id":"${ID}","name":"a.png"}]}`))).toBeNull();
    expect(readLine(lineText(commentLine({ key: KEY, task: 't1', text: '', wake: null })))).toBeNull(); // no words and no files
  });
});

// The Task Board's B8 (M2; docs/doperpowers/plans/2026-12-04-task-board-b8-defer.md §38, §41): the human's defer and undefer
describe('a defer and an undefer', () => {
  const defer = `{"v":1,"key":"${KEY}","act":"defer","task":"t9","revision":2,"text":"after the release","until":"2026-12-10","wake":null}`;
  const undefer = `{"v":1,"key":"${KEY}","act":"undefer","task":"t9"}`;

  it('are written compact, in §38’s order whatever order the object holds them in, and read back as themselves', () => {
    expect(lineText(deferLine({ wake: null, until: '2026-12-10', text: 'after the release', revision: 2, task: 't9', key: KEY }))).toBe(defer);
    expect(lineText(deferLine({ key: KEY, task: 't6', revision: 1, text: '', until: null, wake: true }))).toBe(`{"v":1,"key":"${KEY}","act":"defer","task":"t6","revision":1,"text":"","until":null,"wake":true}`);
    expect(lineText(undeferLine({ task: 't9', key: KEY }))).toBe(undefer);
    expect(readLine(defer)).toEqual({ v: 1, key: KEY, act: 'defer', task: 't9', revision: 2, text: 'after the release', until: '2026-12-10', wake: null });
    expect(readLine(undefer)).toEqual({ v: 1, key: KEY, act: 'undefer', task: 't9' });
  });

  // The hosted store's H8 (T7): the set's version 12
  it('name the deferral shown, or null for none, last; one that names nothing is the line it was', () => {
    expect(lineText(deferLine({ deferral: 't9.1', wake: null, until: '2026-12-10', text: 'after the release', revision: 2, task: 't9', key: KEY }))).toBe(`${defer.slice(0, -1)},"deferral":"t9.1"}`);
    expect(lineText(undeferLine({ deferral: null, task: 't9', key: KEY }))).toBe(`${undefer.slice(0, -1)},"deferral":null}`);
    expect(lineText(undeferLine({ deferral: undefined, task: 't9', key: KEY }))).toBe(undefer);
    for (const line of [defer, undefer]) {
      for (const deferral of ['"t9.1"', 'null']) expect(readLine(`${line.slice(0, -1)},"deferral":${deferral}}`), deferral).toMatchObject({ deferral: JSON.parse(deferral) });
      for (const deferral of ['"t9"', '""', '1', '{}']) expect(readLine(`${line.slice(0, -1)},"deferral":${deferral}}`), deferral).toBeNull();
    }
    expect(readLine(`{"v":1,"key":"${KEY}","act":"seen","task":"t9","seq":1,"deferral":null}`)).toBeNull();
  });

  it('take a day long past, which is the door’s to refuse, and refuse a day the calendar does not have or one not written YYYY-MM-DD', () => {
    expect(readLine(defer.replace('2026-12-10', '2020-01-01'))).not.toBeNull();
    expect(readLine(defer.replace('2026-12-10', '2028-02-29'))).not.toBeNull(); // a leap day
    for (const day of ['2026-02-30', '2027-02-29', '2026-13-01', '2026-00-10', '2026-12-32', '0000-01-01', '2026-12-1', '2026/12/10', ' 2026-12-10', '2026-12-10T00:00:00.000Z']) {
      expect(readLine(defer.replace('2026-12-10', day)), day).toBeNull();
    }
  });

  it('are closed: a defer with no `until`, with files or with no revision, and an undefer with a revision, a text or a wake are refused', () => {
    expect(readLine(defer.replace(',"until":"2026-12-10"', ''))).toBeNull();
    expect(readLine(defer.replace(',"revision":2', ''))).toBeNull();
    expect(readLine(defer.replace('"wake":null}', '"wake":null,"files":[{"id":"4dace030c5812a646f2bca6b76c57bbf65830c68e79629b9df1024d14c7e6ad7","name":"a.png"}]}'))).toBeNull();
    expect(readLine(defer.replace('"text":"after the release"', '"text":"\\ud800"'))).toBeNull(); // a lone surrogate, escaped
    expect(readLine(undefer.replace('"task":"t9"', '"task":"t9","revision":2'))).toBeNull();
    expect(readLine(undefer.replace('"task":"t9"', '"task":"t9","text":""'))).toBeNull();
    expect(readLine(undefer.replace('"task":"t9"', '"task":"t9","wake":null'))).toBeNull();
  });
});

// The Task Board's B8 (M5; docs/doperpowers/plans/2026-12-04-task-board-b8-defer.md §43, §46): the human's dismiss
describe('a dismiss', () => {
  const dismiss = `{"v":1,"key":"${KEY}","act":"dismiss","task":"t7","revision":2,"text":"already merged"}`;

  it('is written compact, in §43’s order whatever order the object holds it in, and read back as itself', () => {
    expect(lineText(dismissLine({ text: 'already merged', revision: 2, task: 't7', key: KEY }))).toBe(dismiss);
    expect(lineText(dismissLine({ key: KEY, task: 't7', revision: 1, text: '' }))).toBe(`{"v":1,"key":"${KEY}","act":"dismiss","task":"t7","revision":1,"text":""}`);
    expect(readLine(dismiss)).toEqual({ v: 1, key: KEY, act: 'dismiss', task: 't7', revision: 2, text: 'already merged' });
  });

  it('is closed: a dismiss with a wake, files, no revision, no text or a lone surrogate is refused', () => {
    expect(readLine(dismiss.replace('"already merged"}', '"already merged","wake":null}'))).toBeNull();
    expect(readLine(dismiss.replace('"already merged"}', '"already merged","files":[{"id":"4dace030c5812a646f2bca6b76c57bbf65830c68e79629b9df1024d14c7e6ad7","name":"a.png"}]}'))).toBeNull();
    expect(readLine(dismiss.replace(',"revision":2', ''))).toBeNull();
    expect(readLine(dismiss.replace(',"text":"already merged"', ''))).toBeNull();
    expect(readLine(dismiss.replace('"revision":2', '"revision":2.0'))).toBeNull();
    expect(readLine(dismiss.replace('"text":"already merged"', '"text":"\\ud800"'))).toBeNull(); // a lone surrogate, escaped
  });
});
