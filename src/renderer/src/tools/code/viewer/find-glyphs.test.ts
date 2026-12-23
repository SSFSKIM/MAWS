// The find bar's tips (the word cut, T336; `find-glyphs.ts`): the rules alone decide when a glyph's word shows, so they
// are read as the code theme emits them, after style-mod has scoped and split them: a selector it splits inside `:has(…)`,
// or a `:has` nested in another, is a rule Chromium drops.
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { describe, expect, it } from 'vitest';
import { codeThemeLight } from './code-theme';

// The emitted rules that draw a tip, and their selectors
const rules = EditorState.create({ extensions: codeThemeLight })
  .facet(EditorView.styleModule)
  .flatMap((module) => module.getRules().split('\n'))
  .filter((rule) => rule.includes('[data-find-tip]'));
const all = rules.flatMap((rule) => (/^(.*?) \{/.exec(rule)?.[1] ?? '').split(', '));
const scope = /^\.ͼ\w+ /.exec(all[0] ?? '')?.[0] ?? 'no scope';

const balanced = (selector: string) => {
  let depth = 0;
  for (const char of selector) {
    depth += char === '(' ? 1 : char === ')' ? -1 : 0;
    if (depth < 0) return false;
  }
  return depth === 0;
};
// a `:has(` opened while another is still open: Chromium drops the whole rule
const nestsHas = (selector: string) => {
  const open: number[] = [];
  let depth = 0;
  for (let i = 0; i < selector.length; i++) {
    if (selector.startsWith(':has(', i) && open.push(depth + 1) > 1) return true;
    if (selector[i] === '(') depth++;
    else if (selector[i] === ')') {
      if (open.at(-1) === depth) open.pop();
      depth--;
    }
  }
  return false;
};

describe('the find bar’s tips', () => {
  it('are emitted as well-formed rules in the editor’s scope, none nesting :has', () => {
    expect(rules.length).toBeGreaterThan(0);
    for (const rule of rules) expect(rule, rule).toMatch(/^\S.* \{.+\}$/);
    for (const selector of all) {
      expect(selector.startsWith(scope), selector).toBe(true);
      expect(selector.indexOf('.ͼ', 1), selector).toBe(-1); // the scope once, at the head, never inserted mid-selector
      expect(balanced(selector), selector).toBe(true);
      expect(nestsHas(selector), selector).toBe(false);
      expect(() => document.querySelector(selector.replace(/::after$/, '')), selector).not.toThrow();
    }
  });
});
