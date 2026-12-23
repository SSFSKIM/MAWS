// Select All with no field focused (./select-all.ts). Chromium asks with a cancelable `selectstart` on the body before it
// selects the document; a field's own select-all asks on the field, and a drag on what is under the pointer.
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { useLayout } from '../stores/layout';
import { resetShellStores } from '../test-support/shell-stores';
import { connectSelectAll, selectAllScope } from './select-all';

let off: () => void;
beforeEach(() => {
  resetShellStores();
  off = connectSelectAll();
});
afterEach(() => {
  off();
  cleanup();
  document.getSelection()?.removeAllRanges();
});

const App = ({ body, page = false }: { body: React.ReactNode; page?: boolean }) => (
  <>
    <nav><button>New chat</button><p>Projects</p></nav>
    <div inert={page}><section id="pane-0"><div role="tabpanel" data-testid="pane">{body}</div></section></div>
    <aside><p>Environment</p><div data-surface="review" data-testid="panel"><div className="review-diff" data-testid="review" tabIndex={-1}>+ added</div></div></aside>
  </>
);
const session = (
  <>
    <div data-transcript-scroller="" data-testid="transcript"><p>Count the files</p><p>Three files.</p></div>
    <section data-composer="a"><input aria-label="Message" /><button>Model</button></section>
  </>
);
// what the browser does: the event, and the whole document unless it is cancelled
function selectAll(target: Node = document.body): void {
  if (target.dispatchEvent(new Event('selectstart', { bubbles: true, cancelable: true }))) document.getSelection()!.selectAllChildren(document.body);
}
const selected = () => document.getSelection()!.toString();

it('takes the conversation alone, whichever control has the keyboard', () => {
  render(<App body={session} />);
  for (const holder of [null, 'New chat', 'Model']) {
    if (holder) screen.getByRole('button', { name: holder }).focus();
    selectAll();
    expect(selected()).toContain('Three files.');
    expect(selected()).not.toMatch(/Projects|New chat|Environment|Model|added/);
    document.getSelection()!.removeAllRanges();
  }
});

it('keeps to the surface the keyboard or the selection is in, Review’s diff here', () => {
  render(<App body={session} />);
  screen.getByTestId('review').focus();
  selectAll();
  expect(selected()).toBe('+ added');
  screen.getByTestId('review').blur();
  selectAll();
  expect(selected()).toBe('+ added');
});

it('leaves a field’s own select-all and a selection the pointer starts alone', () => {
  render(<App body={session} />);
  for (const target of [screen.getByRole('textbox'), screen.getByText('Three files.')]) {
    const event = new Event('selectstart', { bubbles: true, cancelable: true });
    target.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  }
});

it('takes a pane’s body where it shows a file, and nothing in a new chat, behind a page or under a dialog', () => {
  const file = render(<App body={<p>A note</p>} />);
  expect(selectAllScope()).toBe(screen.getByTestId('pane'));
  file.unmount();
  const fresh = render(<App body={<section data-composer="new"><p>New chat</p></section>} />);
  expect(selectAllScope()).toBeNull();
  selectAll();
  expect(selected()).toBe('');
  fresh.unmount();
  render(<App body={session} page />);
  expect(selectAllScope()).toBeNull();
  cleanup();
  render(<App body={session} />);
  expect(selectAllScope()).toBe(screen.getByTestId('transcript'));
  useLayout.setState({ settings: { section: null } });
  expect(selectAllScope()).toBeNull();
});
