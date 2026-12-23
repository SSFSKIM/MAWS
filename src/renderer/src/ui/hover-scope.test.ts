// The word cut's rule 5 (P140, T222): a row's or a heading's action is drawn on pointing at its scope or on keyboard
// focus within it, and always where nothing can point (the touch rule). happy-dom matches no media query, so the
// stylesheet is read for the case no Mac window shows: the action drawn always under `(hover: none)`.
import { describe, expect, it } from 'vitest';
import { appCssRules } from '../test-support/app-css';
import { HOVER_SCOPE, ON_HOVER } from './hover-scope';

const scope = `[${Object.keys(HOVER_SCOPE)[0]}]`;
const action = `[${Object.keys(ON_HOVER)[0]}]`;

describe('an action drawn on its pointed or focused scope', () => {
  it('is drawn always where nothing can point', () => {
    expect(appCssRules().media).toContainEqual({ query: '@media (hover: none)', selector: `${scope} ${action}`, body: 'opacity: 1;' });
  });
});
