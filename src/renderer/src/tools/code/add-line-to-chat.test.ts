import { afterEach, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { registerFocusTarget, resetComposerStore } from '../../stores/composer';
import { useNotices } from '../../stores/notices';
import { addLineToChat } from './add-line-to-chat';

const a = 'a' as AppSessionId;
const b = 'b' as AppSessionId;
const install = (id: AppSessionId, accepts = true) => {
  const addReference = vi.fn<(label: string, body: string) => boolean>(() => accepts);
  const off = registerFocusTarget(id, { addReference, focusEditor: vi.fn(), focusFrame: vi.fn(), insertText: vi.fn() });
  return { off, addReference };
};
afterEach(() => {
  resetComposerStore();
  useNotices.setState({ notices: [] });
});

it('targets the owning draft and keeps the comparison and side in the actual message', () => {
  const target = install(a);
  const other = install(b);
  const line = { path: '/src/a b.ts', scope: 'Recorded turn:abc, edit 2', from: 12, quote: 'let value = 1' };
  expect(addLineToChat(a, { ...line, side: 'old' })).toBe(true);
  expect(addLineToChat(a, { ...line, side: 'new' })).toBe(true);
  const [[one, before], [two, after]] = target.addReference.mock.calls;
  expect(one).not.toBe(two);
  expect(before).not.toBe(after);
  for (const body of [before, after]) {
    for (const part of [line.path, line.scope, line.quote, '12']) expect(body).toContain(part);
  }
  expect(other.addReference).not.toHaveBeenCalled();
});

it('reports a refusal and never silently retries in a new editor', () => {
  const closed = install(a, false);
  const line = { path: '/a.ts', from: 1, scope: 'Working file' };
  expect(addLineToChat(a, line)).toBe(false);
  expect(useNotices.getState().notices).toHaveLength(1);
  closed.off();
  const other = install(b);
  expect(addLineToChat(a, line)).toBe(false);
  const replacement = install(a);
  expect(other.addReference).not.toHaveBeenCalled();
  expect(replacement.addReference).not.toHaveBeenCalled();
});
