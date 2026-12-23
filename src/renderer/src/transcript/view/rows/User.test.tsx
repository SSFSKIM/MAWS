import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { applyEvents, createState } from '../../model/reduce';
import { rowsOf } from '../../model/derive';
import { builder, uuid } from '../../model/test-events';
import { Disclosures } from '../context';
import { renderRow, rowOf } from './test-support';

afterEach(cleanup);

const fixture = JSON.parse(readFileSync(join(__dirname, '../../../../../../test/fixtures/composer/pasted-40-lines.json'), 'utf8')) as { typed: string; pasted: { body: string }[]; sent: string };

function userRow(content: string | Record<string, unknown>[]) {
  const b = builder();
  b.emit('turn.started', { userMessageUuid: uuid('u1'), origin: 'human' });
  b.emit('user.message', { messageUuid: uuid('u1'), content: content as never, isReplay: false, isSynthetic: false, origin: 'human', bash: null });
  return rowOf(rowsOf(applyEvents(createState(null, null), b.events)), 'user');
}

describe('user row', () => {
  it('renders the text through markdown with copy and edit affordances', () => {
    const row = userRow('Fix the **sidebar** drag');
    const { container, actions } = renderRow(row);
    expect(container.querySelector('[data-streamdown="strong"]')?.textContent).toBe('sidebar');
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(actions.editAndResubmit).toHaveBeenCalledWith(row);
    expect(screen.getByRole('button', { name: 'Edit', description: 'Edit here · Send rewinds this session to this message' })).toBeTruthy(); // ticket 815: its tip
  });

  it('copies the text with pasted blocks restored, untagged', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    renderRow(userRow(fixture.sent));
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect(writeText).toHaveBeenCalledWith(`${fixture.typed}\n${fixture.pasted[0].body}\nthanks`);
  });

  // happy-dom has no layout: the bubble content's rendered height is stubbed (its folded box is 19 lines, 432 px).
  function renderedBubbleHeight(height: number) {
    const folded = 432;
    Object.defineProperty(HTMLElement.prototype, 'scrollHeight', { configurable: true, get(this: HTMLElement) { return this.hasAttribute('data-user-content') ? height : 0; } });
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
      configurable: true,
      get(this: HTMLElement) { return this.hasAttribute('data-user-content') ? (this.parentElement?.hasAttribute('data-open') ? height : Math.min(height, folded)) : 0; },
    });
    onTestFinished(() => {
      // The stubs shadow happy-dom's own (on Element.prototype); removing them restores it.
      Reflect.deleteProperty(HTMLElement.prototype, 'scrollHeight');
      Reflect.deleteProperty(HTMLElement.prototype, 'clientHeight');
    });
  }

  // W2 (B2): the fold follows the rendered height, as Codex's does, so one long paragraph folds too.
  it('folds a message that renders past 19 lines behind Show more, one paragraph included, and Show less folds it again', () => {
    renderedBubbleHeight(900);
    const { container } = renderRow(userRow('one paragraph that wraps over many lines '.repeat(60)));
    const bubble = container.querySelector('[data-bubble]')!;
    expect(bubble.hasAttribute('data-collapsed')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
    expect(bubble.hasAttribute('data-collapsed')).toBe(false);
    expect(bubble.hasAttribute('data-open')).toBe(true);
    expect(screen.getByRole('button', { name: 'Show less' }).getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Show less' }));
    expect(bubble.hasAttribute('data-collapsed')).toBe(true);
  });

  // The open state lives in the transcript's disclosures and outlives the row; the measurement is the mount's own. A
  // bubble the virtualiser unmounts while open and mounts again keeps its Show less, and folding measures again.
  it('an open bubble remounted over the same disclosures still offers Show less, and folding it measures again', () => {
    renderedBubbleHeight(900);
    const row = userRow('one paragraph that wraps over many lines '.repeat(60));
    const disclosures = new Disclosures();
    renderRow(row, { disclosures });
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
    cleanup();
    const { container } = renderRow(row, { disclosures });
    const bubble = container.querySelector('[data-bubble]')!;
    expect(bubble.hasAttribute('data-open')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Show less' }));
    expect(bubble.hasAttribute('data-collapsed')).toBe(true);
    expect(screen.getByRole('button', { name: 'Show more' }).getAttribute('aria-expanded')).toBe('false');
  });

  // The model says which messages can be edited (one of several comments, an approval beside its message: not); the row obeys
  it('draws no Edit where the message is not editable, and keeps Copy', () => {
    renderRow({ ...userRow('a message of several comments'), editable: false });
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Copy' })).toBeTruthy();
  });

  const lineOf = (container: HTMLElement) => container.querySelector('section.transcript-user > .transcript-user-line');

  // R20: at rest the time, Copy and Edit take no width, yet stay in the tab order: Tab from the message's row reaches Copy.
  it('keeps Copy and Edit in the tab order at rest', async () => {
    const style = document.createElement('style');
    style.textContent = readFileSync(join(__dirname, '../../../styles/tokens.css'), 'utf8') + readFileSync(join(__dirname, '../transcript.css'), 'utf8');
    document.head.append(style);
    onTestFinished(() => style.remove());
    const { container } = renderRow({ ...userRow('look at b too'), pending: 'held' as const });
    const user = userEvent.setup();
    container.querySelector<HTMLElement>('.transcript-row')!.focus();
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Copy' }));
    expect(getComputedStyle(lineOf(container)!.querySelector('.transcript-user-line-actions')!).display).not.toBe('none');
  });

  it('renders a pasted block as a chip inside the bubble that expands to its body as text, and keeps typed <\\pasted_content> intact', () => {
    const { container } = renderRow(userRow(fixture.sent));
    const bubble = container.querySelector('[data-bubble]')!;
    expect(bubble.textContent).toContain('see <\\pasted_content> below'); // no raw-HTML deletion of the typed text
    const chip = screen.getByRole('button', { name: /Pasted text #1 · 40 lines/ });
    expect(bubble.contains(chip)).toBe(true);
    expect(container.querySelector('pre')).toBeNull();
    fireEvent.click(chip);
    expect(chip.getAttribute('aria-expanded')).toBe('true');
    const pre = container.querySelector('pre')!;
    expect(pre.textContent).toBe(fixture.pasted[0].body);
    expect(pre.querySelector('*')).toBeNull(); // text only, never markdown
    expect(bubble.textContent).toContain('thanks');
  });

  it('splits the bubble only where a pasted block was: the same placeholder shape typed by the human stays text', () => {
    const typed = '[Pasted text #1 +40 lines]';
    const { container } = renderRow(userRow(`${typed} is what I typed\n${fixture.sent}`));
    expect(screen.getAllByRole('button', { name: /Pasted text #1 · 40 lines/ })).toHaveLength(1);
    expect(container.querySelector('[data-bubble]')!.textContent).toContain(`${typed} is what I typed`);
  });
});

// W1 (A2): a message waiting for the engine is a dimmed bubble saying what it waits for; a steer the engine took sits in
// the turn at full strength, with no caption (the word cut, T42).
describe('waiting and steered bubbles', () => {
  it('a waiting next steer and a held message are dimmed with their captions, and offer no Edit', () => {
    const next = { ...userRow('look at b too'), pending: 'next' as const };
    const { container } = renderRow(next);
    expect(container.querySelector('[data-pending="next"]')).not.toBeNull();
    expect(container.textContent).toContain('Sends at the next step');
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    cleanup();
    const held = renderRow({ ...userRow('after the turn'), pending: 'held' as const });
    expect(held.container.querySelector('[data-pending="held"]')).not.toBeNull();
    expect(held.container.textContent).toContain('Sends when this turn ends');
  });
});
