// The sealed frame's document and its messages (the Task Board's B7, docs/doperpowers/plans/2026-12-02-task-board-b7-
// files-html.md §36, Y27, Y30; M6's Proves): the block is held byte for byte after the surface's own head, a theme's value
// is written only in its form, and the parent takes a height or an opening only from the frame's own message.
import { describe, expect, it } from 'vitest';
import { FRAME_HEIGHT_MAX, FRAME_HEIGHT_MIN, FRAME_VARS, readHeight, readMessage, sealedDocument, type FrameTheme } from './document';

const THEME: FrameTheme = {
  scheme: 'light',
  font: '14px -apple-system, "SF Pro Text", Inter, system-ui, sans-serif',
  vars: { '--fg': '#1f1e1b', '--fg-muted': 'rgba(31,30,27,0.62)', '--bg': '#faf9f6', '--bg-raised': '#ffffff', '--border': 'rgba(20,18,14,0.10)', '--accent': '#c9663f' },
};
const BLOCK = '<div class="states">\n  <b>ok</b> <span style="color: var(--accent)">3</span>\n  <script>document.body.append("ran")</script>\n</div>';

describe('sealedDocument (§36)', () => {
  it('writes the doctype, the charset, one style and one script, then the block as written as the body', () => {
    const document = sealedDocument(BLOCK, THEME, 3);
    expect(document.startsWith('<!doctype html>')).toBe(true);
    expect(document.endsWith(BLOCK)).toBe(true);
    const head = document.slice(0, document.length - BLOCK.length);
    const at = (part: string) => head.indexOf(part);
    expect(at('<meta charset="utf-8">')).toBeGreaterThan(0);
    expect(at('<style>')).toBeGreaterThan(at('<meta charset="utf-8">'));
    expect(at('<script>')).toBeGreaterThan(at('</style>'));
    expect(head.split('<style>')).toHaveLength(2);
    expect(head.split('<script>')).toHaveLength(2);
    expect(head.trimEnd().endsWith('</script>')).toBe(true);
  });

  it('holds the block byte for byte, whatever it holds', () => {
    for (const block of ['', 'plain', '</script><script>alert(1)</script>', '<svg><a href="https://example.com/x">x</a></svg>', '\u0000�😀 </style>']) {
      const document = sealedDocument(block, THEME, 1);
      expect(document.endsWith(block)).toBe(true);
      expect(document.slice(0, document.length - block.length)).toBe(sealedDocument('', THEME, 1));
    }
  });

  it('writes the scheme, the six variables, the font and the board’s color on html and body, with no margin and no background', () => {
    const document = sealedDocument(BLOCK, { ...THEME, scheme: 'dark' }, 1);
    expect(document).toContain('color-scheme: dark');
    for (const name of FRAME_VARS) expect(document).toContain(`${name}: ${THEME.vars[name]};`);
    expect(document).toContain(`font: ${THEME.font};`);
    expect(document).toMatch(/html, body \{[^}]*margin: 0;[^}]*background: transparent;[^}]*color: var\(--fg\);/);
  });

  it('writes no variable and no font whose value breaks its form', () => {
    const broken = ['', 'a'.repeat(129), 'red; } </style><script>alert(1)</script>', 'url(https://example.com/x)', 'red\n', 'red;', '{', 'a\\b', 'x<y'];
    for (const value of broken) {
      const document = sealedDocument(BLOCK, { ...THEME, font: value, vars: { ...THEME.vars, '--accent': value } }, 1);
      expect(document, JSON.stringify(value)).not.toContain('--accent:');
      expect(document, JSON.stringify(value)).not.toContain('font:');
      expect(document, JSON.stringify(value)).toContain(`--fg: ${THEME.vars['--fg']};`);
    }
    const longest = 'a'.repeat(128);
    expect(sealedDocument(BLOCK, { ...THEME, vars: { ...THEME.vars, '--accent': longest } }, 1)).toContain(`--accent: ${longest};`);
  });

  it('names its frame by `n` in what its script posts, and takes every press on a link', () => {
    const document = sealedDocument('', THEME, 7);
    const script = document.slice(document.indexOf('<script>'), document.indexOf('</script>'));
    expect(script).toContain('sealedFrame: 7');
    expect(script).toContain('preventDefault');
    expect(script).toContain('ResizeObserver');
    expect(script).not.toContain('srcdoc');
  });
});

describe('readHeight (Y30)', () => {
  it('takes its own frame’s height, held to 16 to 1,200 px', () => {
    expect(readHeight({ sealedFrame: 2, height: 140 }, 2)).toBe(140);
    expect(readHeight({ sealedFrame: 2, height: 140.2 }, 2)).toBe(141);
    expect(readHeight({ sealedFrame: 2, height: 3 }, 2)).toBe(FRAME_HEIGHT_MIN);
    expect(readHeight({ sealedFrame: 2, height: 0 }, 2)).toBe(FRAME_HEIGHT_MIN);
    expect(readHeight({ sealedFrame: 2, height: 90_000 }, 2)).toBe(FRAME_HEIGHT_MAX);
    expect(FRAME_HEIGHT_MIN).toBe(16);
    expect(FRAME_HEIGHT_MAX).toBe(1200);
  });

  it('refuses another frame’s, a height that is no number, and a message of another shape', () => {
    for (const data of [{ sealedFrame: 3, height: 140 }, { sealedFrame: '2', height: 140 }, { sealedFrame: 2, height: '140' }, { sealedFrame: 2, height: Number.NaN }, { sealedFrame: 2, height: Number.POSITIVE_INFINITY }, { sealedFrame: 2 }, { height: 140 }, { sealedFrame: 2, open: 'https://example.com/' }, null, undefined, 140, 'height', [2, 140]]) {
      expect(readHeight(data, 2), JSON.stringify(data) ?? String(data)).toBeNull();
    }
  });
});

describe('readMessage (Y27)', () => {
  it('reads the two shapes of its own frame and nothing else', () => {
    expect(readMessage({ sealedFrame: 1, height: 200 }, 1)).toEqual({ height: 200 });
    expect(readMessage({ sealedFrame: 1, height: 9_000 }, 1)).toEqual({ height: FRAME_HEIGHT_MAX });
    expect(readMessage({ sealedFrame: 1, open: 'https://example.com/a' }, 1)).toEqual({ open: 'https://example.com/a' });
    expect(readMessage({ sealedFrame: 1, open: 'not an address' }, 1)).toEqual({ open: 'not an address' }); // judged by the component, not here
  });

  it('drops another frame’s, both at once, a third member, a wrong type and anything that is no such object', () => {
    const dropped: unknown[] = [
      { sealedFrame: 2, height: 200 },
      { sealedFrame: 2, open: 'https://example.com/a' },
      { sealedFrame: 1, height: 200, open: 'https://example.com/a' },
      { sealedFrame: 1, open: 'https://example.com/a', target: '_top' },
      { sealedFrame: 1, open: { href: 'https://example.com/a' } },
      { sealedFrame: 1, height: '200' },
      { sealedFrame: 1 },
      { open: 'https://example.com/a' },
      'https://example.com/a',
      null,
      undefined,
      [1, 'https://example.com/a'],
    ];
    for (const data of dropped) expect(readMessage(data, 1), JSON.stringify(data) ?? String(data)).toBeNull();
  });
});
