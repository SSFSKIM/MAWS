// The comment protocol's pure half (E4d execution document, Design §9): the preload's trim of a
// description to the report's caps, so a long page string never refuses a legitimate pick.
import { describe, expect, it } from 'vitest';
import { REPORT_A11Y_MAX, REPORT_NAME_MAX, REPORT_TOKEN_MAX, trimDescription } from './comment-protocol';
import type { ElementDescription } from './describe';

const description = (fields: Partial<ElementDescription>): ElementDescription => ({ css: '#x', role: 'button', name: 'Save', a11y: 'button “Save”', tag: 'button', confident: true, ...fields });

describe('trimDescription', () => {
  it('cuts a long name and flags it, and bounds the role, the tag and the path', () => {
    const { description: trimmed, nameOverLong } = trimDescription(description({ name: 'n'.repeat(250), role: 'r'.repeat(70), tag: 't'.repeat(70), a11y: `${'a'.repeat(350)}z` }));
    expect(nameOverLong).toBe(true);
    expect(trimmed.name).toHaveLength(REPORT_NAME_MAX);
    expect(trimmed.name.endsWith('…')).toBe(true);
    expect(trimmed.role).toHaveLength(REPORT_TOKEN_MAX);
    expect(trimmed.tag).toHaveLength(REPORT_TOKEN_MAX);
    expect(trimmed.a11y).toHaveLength(REPORT_A11Y_MAX);
    expect(trimmed.a11y.startsWith('…') && trimmed.a11y.endsWith('z')).toBe(true); // the innermost segments are kept
    expect(trimmed.css).toBe('#x');
    expect(trimDescription(description({ role: null })).description.role).toBeNull();
  });

  it('cuts a long display label to the name’s cap without flagging the name, and adds none where there was none', () => {
    const { description: trimmed, nameOverLong } = trimDescription(description({ name: '', displayName: `${'d'.repeat(250)}z` }));
    expect(nameOverLong).toBe(false);
    expect(trimmed.displayName).toHaveLength(REPORT_NAME_MAX);
    expect(trimmed.displayName!.endsWith('…')).toBe(true);
    expect(trimDescription(description({})).description).not.toHaveProperty('displayName');
  });
});
