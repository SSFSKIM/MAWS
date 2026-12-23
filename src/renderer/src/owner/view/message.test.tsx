// A message to the person where MAWS draws it (UX wave U2b; the execution document, A12 and M2): its label by the mod's
// `spanRows`, each run of text under one mark a message of its own, a message still streaming, a closed stretch's head, a
// reply an interrupt cut that heads one, an opening fence glued to its tag, and a question's options. Every text is
// invented.
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { turnId } from '../../transcript/model/keys';
import type { Row } from '../../transcript/model/rows';
import { tool, uuid } from '../../transcript/model/test-events';
import { Disclosures, NO_ACTIONS, TranscriptProvider, type TranscriptContextValue } from '../../transcript/view/context';
import { AssistantTextRow, CUT_NOTE } from '../../transcript/view/rows/AssistantText';
import { renderRow } from '../../transcript/view/rows/test-support';
import { assistantPresentation } from '../to-human/Presenter';
import { ReportOnly } from './Message';
import { mirrorRows } from './mirror';

afterEach(cleanup);

const draw = (text: string, live = false) => render(<>{assistantPresentation(text)?.render({ live })}</>);
const labels = (root: ParentNode) => [...root.querySelectorAll('.owner-message-ink > .owner-message-label')].map((label) => label.textContent);
const bodies = (root: ParentNode) => [...root.querySelectorAll('.owner-message-ink')].map((ink) => [...ink.children].filter((child) => !child.classList.contains('owner-message-label')).map((child) => child.textContent).join('\n'));

const CONTEXT: TranscriptContextValue = { storeKey: 'message-test', variant: 'session', actions: NO_ACTIONS, rewind: null, renderRequest: null, disclosures: new Disclosures(), idPrefix: 't' };

describe('the label follows `spanRows`', () => {
  it('a later message of the same text block reads `message`, under the same indent', () => {
    const view = draw('<message>First point.</message>\n\nSome words of the agent’s own.\n\n<message>Second point.</message>');
    expect(labels(view.container)).toEqual(['● message', 'message']);
    expect(view.container.querySelectorAll('.owner-message-bullet')).toHaveLength(2); // the slot stands empty, so `message` keeps its column
    expect(bodies(view.container)).toEqual(['First point.', 'Second point.']);
    expect(view.container.textContent).toContain('Some words of the agent’s own.');
  });

  it('the older marks read as messages, and each run of text under one mark is a message of its own', () => {
    expect(labels(draw('<essential>Keep a backup.</essential>').container)).toEqual(['● message']);
    cleanup();
    const nested = draw('<message>A\n\n<insight>B</insight>\n\nC</message>');
    expect(labels(nested.container)).toEqual(['● message', 'message', 'message']);
    expect(bodies(nested.container)).toEqual(['A', 'B', 'C']);
  });

  it('a message still streaming reads its label and ` …`, its body the text so far; closed, the ` …` goes', () => {
    const row = (markdown: string, live: boolean): Extract<Row, { kind: 'assistant_text' }> => ({ id: 'text:m1:0' as never, turnId: turnId.ofMessage(uuid('u1')), at: '2026-11-15T10:00:00.000Z', kind: 'assistant_text', messageUuid: null, blockIndex: 0, markdown, live, phase: 'answer', model: null });
    const streaming = render(<TranscriptProvider value={CONTEXT}><AssistantTextRow row={row('<message>\nHalfway thr', true)} /></TranscriptProvider>);
    expect(labels(streaming.container)).toEqual(['● message …']);
    expect(bodies(streaming.container)).toEqual(['Halfway thr']);
    expect(streaming.container.textContent).not.toContain('<message>');
    cleanup();
    const both = draw('<message>Done.</message>\n\n<message>Not yet', true);
    expect(labels(both.container)).toEqual(['● message', 'message …']);
    cleanup();
    // a completed text never repairs a message left open: it stays the authored words
    expect(assistantPresentation('<message>unfinished')).toBeNull();
    const ended = render(<TranscriptProvider value={CONTEXT}><AssistantTextRow row={row('<message>\nCut off here', false)} /></TranscriptProvider>);
    expect(labels(ended.container)).toEqual([]);
    expect(ended.container.textContent).toContain('<message>');
  });

  it('the full drawing keeps a mark inside a line in its authored paragraph, under one label', () => {
    const view = draw('Checked. <message>First.</message> <message>Second.</message> Done.');
    expect(view.container.querySelectorAll('p')).toHaveLength(1);
    expect(view.container.textContent).toBe('● messageChecked. First. Second. Done.');
  });
});

it('a closed stretch’s head draws only its messages (the mirror’s `reportOnly`), each under its label', () => {
  const text = 'Looked at the two files first.\n\n<message>Both files list three entries.</message>\n\nNow the third.';
  const head = render(<ReportOnly value>{assistantPresentation(text)!.render({ live: false })}</ReportOnly>);
  expect(labels(head.container)).toEqual(['● message']);
  expect(head.container.textContent?.trim()).toBe('● messageBoth files list three entries.');
});

// The whole-branch review's findings on the drawing (2026-11-15): a cut reply that heads a closed stretch, an opening
// fence glued to its tag, and a question's option whose tags stand on either side of a message's closer.
describe('the drawing agrees with the one reading at a row’s and a fence’s edges', () => {
  it('a cut reply heading a closed stretch draws its note and only its message', () => {
    const at = { turnId: turnId.ofMessage(uuid('u1')), at: '2026-11-15T10:00:00.000Z' };
    const prompt = { ...at, id: 'user:u1', kind: 'user', text: 'Go on.', steer: false } as unknown as Row;
    const cut: Extract<Row, { kind: 'assistant_text' }> = {
      ...at, id: 'cut:e1' as never, kind: 'assistant_text', messageUuid: null, blockIndex: 0, markdown: '<message>The first half is done.</message>\n\nNow looking at the second ha', live: false, phase: 'commentary', model: null, cut: true,
    };
    const work = { ...at, id: 'cell:toolu_w1', kind: 'cell', toolUseId: tool('toolu_w1'), toolName: 'Bash' } as unknown as Row;
    const view = renderRow(mirrorRows([prompt, cut, work], {}).find((row) => row.kind === 'assistant_text')!);
    expect(view.container.querySelector('[data-cut] .transcript-cut-note')?.textContent).toBe(CUT_NOTE);
    expect(labels(view.container)).toEqual(['● message']);
    expect(bodies(view.container)).toEqual(['The first half is done.']);
    expect(view.container.textContent).not.toContain('second ha');
    expect(view.container.textContent).not.toContain('<message>');
  });

  it('an opening fence glued to its tag, then the closing fence glued to the closer, then the record: the code inside the message, the record outside it', () => {
    const text = '<message>```sh\nls -la\n```</message>\nThe record goes on here.';
    const view = draw(text);
    expect(labels(view.container)).toEqual(['● message']);
    const ink = view.container.querySelector('.owner-message-ink')!;
    expect(ink.querySelector('pre')?.textContent).toContain('ls -la');
    expect(view.container.querySelector('pre')?.textContent).not.toContain('The record');
    expect(view.container.textContent).not.toMatch(/<\/?message>|```/);
    expect(ink.textContent).not.toContain('The record');
    expect([...view.container.querySelectorAll('p')].map((p) => p.textContent)).toContain('The record goes on here.');
  });

  it('a question’s option whose tags stand on either side of a message’s closer is no option: the record after it is outside the message', () => {
    const text = '<message>Pick <choice>one</message>\n\nThe record goes on </choice> here.';
    const view = draw(text);
    expect(labels(view.container)).toEqual(['● message']);
    const ink = view.container.querySelector('.owner-message-ink')!;
    expect(ink.textContent).not.toContain('The record goes on');
    expect([...view.container.querySelectorAll('p')].map((p) => p.textContent)).toContain('The record goes on </choice> here.');
    cleanup();
    // an option whose tags pair inside the question is drawn as its words, with neither tag
    expect(draw('<need-input>Which?\n<choice recommended>One</choice>\n<choice>Two</choice></need-input>').container.textContent).toBe('● messageWhich?\nOne\nTwo');
  });
});
