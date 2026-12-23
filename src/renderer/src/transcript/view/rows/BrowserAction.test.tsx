// E4c (M3, Design §10): a browser action row on screen, as a journal written before the browser tools left (P1 A-54)
// draws it: its one line, the disclosure of a snapshot's text or an eval's value, Open tab and a screenshot's Open.
import type { AppSessionId } from '@shared/graph/ids';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Row } from '../../model/rows';
import { renderRow } from './test-support';

type BrowserRow = Extract<Row, { kind: 'browser_action' }>;

const APP = 'app-browser' as AppSessionId;
const TAB = 'b_000000000001';
const DELIVERABLE = '6f1c2a4e-3b5d-4c7e-8f90-a1b2c3d4e5f6';
const BASE: BrowserRow = {
  id: 'browser:t1' as never, turnId: null, at: '2026-10-07T10:00:00.000Z', kind: 'browser_action', toolUseId: 't1' as never, tool: 'browser_act', action: 'click', tabId: TAB,
  target: 'e12', targetRole: 'button', targetName: 'Submit', value: null, url: 'https://example.com/form', title: 'Order form', ms: 40, deliverableId: null, error: null,
  waitedFor: null, waitedMs: null, chars: null, truncated: false, tabCount: null, state: 'done', detail: null, answered: true,
};
const row = (over: Partial<BrowserRow>): BrowserRow => ({ ...BASE, ...over });
const heading = (container: HTMLElement) => container.querySelector('[data-browser-heading]')!.textContent;
const buttons = (container: HTMLElement) => [...container.querySelectorAll('button')].map((button) => button.textContent);

afterEach(() => cleanup());

describe('the browser action row', () => {
  it.each<[string, Partial<BrowserRow>, string]>([
    ['open, running', { tool: 'browser_tabs', action: 'open', target: 'https://example.com/form', url: null, state: 'running', ms: null, answered: false }, 'Opening example.com'],
    ['snapshot, cut', { tool: 'browser_snapshot', action: 'snapshot', target: null, chars: 47_125, truncated: true, detail: 'x'.repeat(24_000) }, 'Snapshot of example.com (24,000 of 47,125 chars)'],
    ['click by ref alone', { targetRole: null, targetName: null }, 'Clicked e12'],
    ['check off', { action: 'check', targetRole: 'checkbox', targetName: 'Gift', value: 'false' }, 'Unchecked checkbox "Gift"'],
    ['navigate, no host', { tool: 'browser_navigate', action: 'url', target: 'https://example.com/form', url: 'file:///tmp/form.html' }, 'Navigated to a page'],
  ])('reads its line: %s', (_name, over, expected) => {
    expect(heading(renderRow(row(over), { storeKey: APP }).container)).toBe(expected);
  });

  it('discloses a snapshot’s text and an eval’s value', async () => {
    const snapshot = renderRow(row({ tool: 'browser_snapshot', action: 'snapshot', target: null, chars: 30, detail: '- heading "Order form" [ref=e1]' }), { storeKey: APP });
    expect(snapshot.container.querySelector('pre')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show snapshot' }));
    expect(snapshot.container.querySelector('pre')!.textContent).toBe('- heading "Order form" [ref=e1]');
    fireEvent.click(screen.getByRole('button', { name: 'Hide snapshot' }));
    await waitFor(() => expect(snapshot.container.querySelector('pre')).toBeNull()); // board ticket 850: once its close has run
    cleanup();
    renderRow(row({ tool: 'browser_eval', action: 'eval', target: null, detail: '{\n  "fields": 2\n}' }), { storeKey: APP });
    fireEvent.click(screen.getByRole('button', { name: 'Show value' }));
    expect(document.querySelector('pre')!.textContent).toBe('{\n  "fields": 2\n}');
  });

  it('Open tab shows the row’s tab in the Browser tool; a screenshot’s Open its artifact', () => {
    const acted = renderRow(row({}), { storeKey: APP });
    expect(buttons(acted.container)).toEqual(['Open tab']);
    fireEvent.click(screen.getByRole('button', { name: 'Open tab' }));
    expect(acted.actions.openBrowserTab).toHaveBeenCalledWith(APP, TAB);
    cleanup();
    const shot = renderRow(row({ tool: 'browser_screenshot', action: 'screenshot', target: 'page', deliverableId: DELIVERABLE }), { storeKey: APP });
    expect(buttons(shot.container)).toEqual(['Open', 'Open tab']);
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    expect(shot.actions.openArtifact).toHaveBeenCalledWith(APP, DELIVERABLE);
  });

  it('offers no Open tab for a listing, a closed tab or a refusal, and nothing outside a mounted transcript', () => {
    for (const over of [{ tool: 'browser_tabs', action: 'list', tabId: null }, { tool: 'browser_tabs', action: 'close' }, { state: 'error', error: 'browser_act: no tab' }] as Partial<BrowserRow>[]) {
      expect(buttons(renderRow(row(over), { storeKey: APP }).container)).toEqual([]);
      cleanup();
    }
    expect(buttons(renderRow(row({})).container)).toEqual([]);
  });

  it('a refusal reads what could not be done and why, without the tool’s name; a cancelled call reads Cancelled (T107)', () => {
    const error = 'browser_act: ref "e12" is stale or missing in the current snapshot; call browser_snapshot again and use a ref from it';
    const refused = renderRow(row({ targetRole: null, targetName: null, state: 'error', error, ms: null }), { storeKey: APP });
    expect(heading(refused.container)).toBe('Could not click e12');
    expect(refused.container.querySelector('[data-browser-error]')!.textContent).toBe('Ref "e12" is stale or missing in the current snapshot; call browser_snapshot again and use a ref from it');
    cleanup();
    const cancelled = renderRow(row({ state: 'cancelled', ms: null, answered: false }), { storeKey: APP });
    expect(heading(cancelled.container)).toBe('Clicking button "Submit"');
    expect(cancelled.container.querySelector('[data-browser-note]')!.textContent).toBe('Cancelled');
  });
});
