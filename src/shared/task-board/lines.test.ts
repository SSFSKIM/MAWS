// The door's lines (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §7, P10): a line's files are written as the
// door takes them. pin.test.ts holds the text of each act's line, and what a surface may send, to the pinned set; the
// service's own test holds it to refusing a line that is not its own compact form, however deep.
import { describe, expect, it } from 'vitest';
import { doneLine, lineText } from './lines';

const KEY = '5eed0000-0000-4000-8000-00000000c001';

// The Task Board's B7 (M2; docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §29, §32): a done, a decline and a
// comment may name staged files, written after `wake` and only where there are some
describe('a line’s files', () => {
  const ID = '4dace030c5812a646f2bca6b76c57bbf65830c68e79629b9df1024d14c7e6ad7';
  const files = [{ id: ID, name: 'proof.png' }];

  it('are not written where there are none: the door takes no empty list', () => {
    expect(lineText(doneLine({ key: KEY, task: 't1', revision: 2, text: 'logged in with account B', wake: null, files: [] }))).toBe(`{"v":1,"key":"${KEY}","act":"done","task":"t1","revision":2,"text":"logged in with account B","wake":null}`);
  });

  it('write each file as its id and its name, in that order, whatever else the object holds', () => {
    const odd = [{ name: 'proof.png', id: ID, kind: 'image/png' }] as unknown as typeof files;
    expect(lineText(doneLine({ key: KEY, task: 't1', revision: 1, text: '', wake: null, files: odd }))).toContain(`"files":[{"id":"${ID}","name":"proof.png"}]`);
  });
});
