// The native presenter (UX wave U2b, M2; A12) over a message of several blocks and tags written as examples. The label's
// own cases are `owner/view/message.test.tsx`'s; which words are a message is `src/shared/owner/marked.test.ts`'s.
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { assistantPresentation } from './Presenter';

afterEach(cleanup);
const draw = (text: string, live = false) => assistantPresentation(text, live)?.render({ live });
const inks = (container: HTMLElement) => [...container.querySelectorAll('.owner-message-ink')].map((node) => node.textContent?.trim());

it('draws one message around a multi-block mark and leaves narration on neighbouring lines outside it', () => {
  const view = render(draw('Private notes.\n<message>\nFirst **point**.\n\n- one\n- two\n\n```js\nlet x = 1;\n```\n</message>\nMore notes.'));
  const marks = view.container.querySelectorAll('.owner-message-ink');
  expect(marks).toHaveLength(1);
  expect([...marks[0]!.children].map((node) => node.tagName)).toEqual(['DIV', 'P', 'UL', 'DIV']); // the label, then the blocks
  expect(marks[0]!.textContent).toContain('First point.');
  expect(marks[0]!.textContent).toContain('let x = 1;');
  expect(marks[0]!.textContent).not.toContain('notes');
  expect(view.container.textContent).toContain('Private notes.');
  expect(view.container.textContent).toContain('More notes.');
  expect(view.container.querySelector('.owner-message-ink .owner-message-ink')).toBeNull();
});

it.each([false, true])('keeps entity and backslash-escaped tag examples literal beside real marks (live=%s)', (live) => {
  const view = render(draw('Use &lt;message&gt;entity&lt;/message&gt; and \\<message>escaped\\</message> literally.\n<message>Real **message**.</message>\nThen &#60;message&#62;numeric&#60;/message&#62;.\n\n<message>Done.</message>\n\nUse &lt;message&gt;example&lt;/message&gt; literally.', live));
  expect([...view.container.querySelectorAll('p')].map((node) => node.textContent)).toEqual([
    'Use <message>entity</message> and <message>escaped</message> literally.',
    'Real message.',
    'Then <message>numeric</message>.',
    'Done.',
    'Use <message>example</message> literally.',
  ]);
  expect(inks(view.container)).toEqual(['● messageReal message.', 'messageDone.']);
});
