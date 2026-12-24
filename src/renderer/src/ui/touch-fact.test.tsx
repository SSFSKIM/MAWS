// The touch rule (the word cut, Decision Log): a fact a tip shows on pointing is drawn at rest where nothing can point
// (`(hover: none)`, the desk's phone), hidden from assistive technology, which hears it as the owner's description.
// happy-dom matches no media query, so what the stylesheet guarantees is pinned: it hides every marked fact outside any
// layer (so no utility class can draw it where the pointer can point) and draws it only under `(hover: none)`.
import { describe, expect, it } from 'vitest';
import { appCssRules } from '../test-support/app-css';
import { TOUCH_FACT } from './touch-fact';

describe('the touch fact’s stylesheet', () => {
  const { top, media } = appCssRules();
  it('hides a marked fact outside every layer, so no utility draws it where the pointer can point', () => {
    expect(top).toContainEqual({ selector: `[${TOUCH_FACT}]`, body: 'display: none;' });
  });
  it('draws it only where nothing points, inline or as a block of its own lines', () => {
    const touch = media.filter((rule) => rule.query === '@media (hover: none)');
    expect(touch).toContainEqual({ query: '@media (hover: none)', selector: `[${TOUCH_FACT}]`, body: 'display: inline;' });
    expect(touch).toContainEqual({ query: '@media (hover: none)', selector: `[${TOUCH_FACT}="block"]`, body: 'display: block;' });
    expect(media.filter((rule) => rule.selector.includes(TOUCH_FACT) && rule.query !== '@media (hover: none)')).toEqual([]);
  });
});
