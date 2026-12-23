// E4c (M3, Design §10): a recorded browser call's row through the public reducer-to-rows pipeline. The browser tools left
// the `maws` server on 2026-10-08, so these rows are drawn only for sessions recorded before; the rows of a whole
// recorded session, from the journal and from disk, are disk.test.ts's `p1-maws-browser`.
import { describe, expect, it } from 'vitest';
import { rowsOf, withAllExpanded } from './derive';
import { applyEvents, createState } from './reduce';
import type { Row } from './rows';
import { builder, type Builder } from './test-events';

type BrowserRow = Extract<Row, { kind: 'browser_action' }>;
const browserRows = (events: Builder['events']) => rowsOf(withAllExpanded(applyEvents(createState(null, null), events))).filter((row): row is BrowserRow => row.kind === 'browser_action');

const TAB = 'b_000000000001';

describe('the browser action row', () => {
  it('an act’s value names a select’s option, a key, a check and a scroll, never what a fill typed', () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('toolu_1', 'mcp__maws__browser_act', { tabId: TAB, action: 'fill', target: 'e2', value: 'hunter2' });
    b.toolUse('toolu_2', 'mcp__maws__browser_act', { tabId: TAB, action: 'select', target: 'e3', value: 'Blue' });
    b.toolUse('toolu_3', 'mcp__maws__browser_act', { tabId: TAB, action: 'press', target: 'e3', value: 'Enter' });
    b.toolUse('toolu_4', 'mcp__maws__browser_act', { tabId: TAB, action: 'check', target: 'e4', value: 'false' });
    b.toolUse('toolu_5', 'mcp__maws__browser_act', { tabId: TAB, action: 'scroll', target: { css: '#list', role: 'list', name: 'Orders' }, value: '-300' });
    expect(browserRows(b.events).map((row) => [row.action, row.target, row.value, row.targetRole, row.targetName])).toEqual([
      ['fill', 'e2', null, null, null],
      ['select', 'e3', 'Blue', null, null],
      ['press', 'e3', 'Enter', null, null],
      ['check', 'e4', 'false', null, null],
      ['scroll', '#list', '-300', 'list', 'Orders'],
    ]);
    expect(JSON.stringify(browserRows(b.events))).not.toContain('hunter2');
  });
});
