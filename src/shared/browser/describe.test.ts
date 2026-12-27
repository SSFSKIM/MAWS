// @vitest-environment happy-dom
// The naming side (E4d execution document, Design §4 and §13): E0b's four targets keep their css, role, name and path
// (S2e's round trip), every emitted selector resolves to its element and stays inside `CSS_PATH`, and the discriminating
// cases name what Playwright's `getByRole` computes, or nothing, so E4c's `css.and(getByRole(role, {name, exact}))`
// never fails on a correct css.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Document as HappyDocument, Element as HappyElement } from 'happy-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { accessibleNameOf, cssPath, CSS_PATH, CSS_PATH_MAX, describeElement, roleOf } from './describe';

const PAGE = readFileSync(join(__dirname, '../../../test/fixtures/browser/probe-page.html'), 'utf8');
const doc = (): HappyDocument => (globalThis as unknown as { document: HappyDocument }).document;
const target = (name: string): HappyElement => {
  const el = doc().querySelector(`[data-target="${name}"]`);
  if (el === null) throw new Error(`no target ${name}`);
  return el;
};
function append(parent: HappyElement, tag: string): HappyElement {
  const child = doc().createElement(tag);
  parent.appendChild(child);
  return child;
}
// A fragment under a fresh container, for the role and name tables.
function fragment(html: string): HappyElement {
  const host = doc().createElement('div');
  host.innerHTML = html;
  doc().body.appendChild(host);
  return host.querySelector('[data-t]') ?? host.firstElementChild!;
}

const SHY = String.fromCharCode(0xad);
const ZWSP = String.fromCharCode(0x200b);

// happy-dom 20 does not decode CSS escapes in a selector (`#\37 ` finds nothing, `#a\ b` throws) where Chromium does.
// The suite's document reads selectors through this shim, which rewrites a leading escaped `#id` step into the
// attribute selector happy-dom matches, so the round trip below is the one Chromium gives (the five-comment
// step of e2e/browser-comment.spec.ts's case 1 runs it there).
// eslint-disable-next-line no-control-regex -- the range is the grammar's "any code point at or above U+0080"
const ESCAPED_ID = /^#((?:\\[0-9a-fA-F]{1,6} ?|\\[^0-9a-fA-F]|[\w-]|[^\x00-\x7f])+)/u;
const unescapeIdent = (text: string) =>
  text.replace(/\\([0-9a-fA-F]{1,6}) ?|\\(.)/gu, (_, hex: string | undefined, char: string | undefined) => (hex !== undefined ? String.fromCodePoint(Number.parseInt(hex, 16)) : char!));
function chromiumSelector(selector: string): string {
  const match = ESCAPED_ID.exec(selector);
  if (match === null || !match[1]!.includes('\\')) return selector;
  const id = unescapeIdent(match[1]!);
  const quote = id.includes('"') ? "'" : '"'; // happy-dom reads no escape inside a string either
  return `[id=${quote}${id}${quote}]${selector.slice(match[0].length)}`;
}
{
  const page = doc();
  const all = page.querySelectorAll.bind(page);
  const one = page.querySelector.bind(page);
  page.querySelectorAll = ((selector: string) => all(chromiumSelector(selector))) as typeof page.querySelectorAll;
  page.querySelector = ((selector: string) => one(chromiumSelector(selector))) as typeof page.querySelector;
}

beforeEach(() => {
  doc().open();
  doc().write(PAGE);
  doc().close();
});

describe('E0b’s four targets (S2e)', () => {
  it('keep their css, role, name and accessibility path, and the css resolves to the element', () => {
    const expected = {
      increment: { css: '#increment', role: 'button', name: 'Increment', a11y: 'main > region “A form” > button “Increment”', tag: 'button' },
      act: { css: 'body > main > section:nth-of-type(2) > ul > li:nth-of-type(2) > button', role: 'button', name: 'Act', a11y: 'main > list > listitem > button “Act”', tag: 'button' },
      name: { css: '#name', role: 'textbox', name: 'Name', a11y: 'main > region “A form” > textbox “Name”', tag: 'input' },
      'local-link': { css: '#\\37  > a', role: 'link', name: 'local link', a11y: 'main > paragraph > link “local link”', tag: 'a' },
    };
    for (const [name, want] of Object.entries(expected)) {
      const el = target(name);
      expect(describeElement(el), name).toEqual({ ...want, confident: true });
      expect(doc().querySelector(want.css), name).toBe(el);
    }
  });
});

describe('cssPath', () => {
  it('names every element of the page with a selector inside the grammar that resolves to it', () => {
    const all = [...doc().querySelectorAll('*')];
    expect(all.length).toBeGreaterThan(60);
    for (const el of all) {
      const css = cssPath(el);
      expect(css, el.outerHTML.slice(0, 60)).not.toBeNull();
      expect(CSS_PATH.test(css!), css!).toBe(true);
      expect(doc().querySelector(css!), css!).toBe(el);
    }
    expect(cssPath(doc().documentElement)).toBe('html');
    expect(cssPath(doc().body)).toBe('body');
  });

  it('skips an id that is not unique, and names a shadow host but nothing inside its tree', () => {
    const twin = doc().createElement('span');
    twin.id = 'increment';
    doc().body.appendChild(twin);
    expect(cssPath(target('increment'))).toBe('body > main > section:nth-of-type(1) > div:nth-of-type(4) > button:nth-of-type(1)');
    const host = target('shadow-host');
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = '<button type="button">Inside</button>';
    expect(cssPath(host)).toBe('#shadow-host');
    expect(cssPath(root.querySelector('button')!)).toBeNull();
    expect(cssPath(doc().createElement('div'))).toBeNull(); // detached
  });

  it('answers null past 2,000 characters, with no step cap below that', () => {
    let parent: HappyElement = doc().body;
    for (let depth = 0; depth < 150; depth++) parent = append(parent, 'section');
    const css = cssPath(parent)!;
    expect(css.length).toBeLessThanOrEqual(CSS_PATH_MAX);
    expect(doc().querySelector(css)).toBe(parent);
    for (let depth = 0; depth < 100; depth++) parent = append(parent, 'section');
    expect(cssPath(parent)).toBeNull();
  });

  // M1 review: the id is page-chosen text the agent's prompt carries three times (css, locator, lead)
  it('skips an id step whose escaped form is past 200 characters', () => {
    const el = append(doc().body, 'i');
    el.id = 'k'.repeat(199);
    expect(cssPath(el)).toBe(`#${'k'.repeat(199)}`);
    el.id = 'k'.repeat(200);
    expect(cssPath(el)).toBe('body > i');
  });

  // M1 review: Playwright's `css=` pierces open shadow roots, so an id inside one makes the light-DOM id not unique
  it('skips an id step that an element inside an open shadow root also carries', () => {
    const host = target('shadow-host');
    const outer = host.attachShadow({ mode: 'open' });
    outer.innerHTML = '<div><span id="nested-host"></span></div>';
    expect(cssPath(target('increment'))).toBe('#increment');
    outer.querySelector('#nested-host')!.attachShadow({ mode: 'open' }).innerHTML = '<b id="increment">twin</b>';
    expect(cssPath(target('increment'))).toBe('body > main > section:nth-of-type(1) > div:nth-of-type(4) > button:nth-of-type(1)');
  });

  // M1 review: a custom element's name may hold `.` or non-ASCII characters
  it('names elements whose local names are outside ASCII letters, escaped as CSS.escape does', () => {
    const host = fragment('<my-élément data-t><emoji-😀></emoji-😀><emoji-😀 data-u></emoji-😀></my-élément>');
    expect(cssPath(host)).toBe('body > div > my-élément');
    expect(cssPath(host.querySelector('[data-u]')!)).toBe('body > div > my-élément > emoji-😀:nth-of-type(2)');
    expect(doc().querySelector(cssPath(host.querySelector('[data-u]')!)!)).toBe(host.querySelector('[data-u]'));
    const dotted = append(doc().body, 'x.y');
    expect(cssPath(dotted)).toBe('body > x\\.y');
    expect(CSS_PATH.test(cssPath(dotted)!)).toBe(true);
  });
});

describe('CSS_PATH', () => {
  it('admits only the grammar cssPath writes', () => {
    for (const css of ['html', 'body > main > section:nth-of-type(2) > ul', '#increment', '#\\37  > a', '#한글-id', '#a\\ b > i', '#x\\"y', 'svg > linearGradient', 'my-widget:nth-of-type(3)', 'body > my-élément > x\\.y:nth-of-type(2)'])
      expect(CSS_PATH.test(css), css).toBe(true);
    for (const css of ['div, body', 'a[href]', ':has(a)', 'body >> a', 'text=x', 'body a', 'body>a', 'body > #x', '#a b', 'div:nth-of-type(0)', 'div:nth-child(2)', '', '#', 'a > ', '*', '7a', 'body > -7', 'a:hover', 'a::before', 'a.b'])
      expect(CSS_PATH.test(css), css).toBe(false);
  });

  it('answers in linear time on a long near-miss', () => {
    const started = performance.now();
    expect(CSS_PATH.test(`#${'\\3 '.repeat(600)}!`)).toBe(false);
    expect(CSS_PATH.test(`#${'\\111111'.repeat(280)}!`)).toBe(false); // a hex run has one reading, so no backtracking blow-up
    expect(CSS_PATH.test(`${'a > '.repeat(500)}!`)).toBe(false);
    expect(CSS_PATH.test(`${'x\\3 '.repeat(500)}!`)).toBe(false);
    expect(CSS_PATH.test(`${'a\\111111'.repeat(280)}!`)).toBe(false);
    expect(performance.now() - started).toBeLessThan(200);
  });
});

describe('roleOf, as Playwright’s getByRole computes it (or null)', () => {
  const cases: [string, string | null][] = [
    ['<a data-t href="/x">x</a>', 'link'],
    ['<a data-t>x</a>', null],
    ['<input data-t type="nonsense">', 'textbox'],
    ['<input data-t type="submit">', 'button'],
    ['<input data-t type="hidden">', null],
    ['<input data-t list="dl1"><datalist id="dl1"></datalist>', 'combobox'],
    ['<select data-t></select>', 'combobox'],
    ['<select data-t multiple></select>', 'listbox'],
    ['<img data-t alt="">', null],
    ['<img data-t alt="" title="t">', 'img'],
    ['<ul role="none"><li data-t>x</li></ul>', null],
    ['<section data-t></section>', null],
    ['<section data-t aria-label="Results"></section>', 'region'],
    ['<header data-t></header>', 'banner'],
    ['<article><header data-t></header></article>', null],
    ['<summary data-t>x</summary>', null],
    ['<div data-t>x</div>', null],
    ['<table><tr><td data-t>1</td></tr></table>', 'cell'],
    ['<table role="grid"><tr><td data-t>1</td></tr></table>', 'gridcell'],
    ['<table><tr><th data-t scope="row">h</th><td>1</td></tr></table>', 'rowheader'],
    ['<table><tr><th data-t>h</th><th>i</th></tr><tr><td>1</td><td>2</td></tr></table>', 'columnheader'],
    ['<table><tr><th data-t>h</th><td>1</td></tr><tr><th>i</th><td>2</td></tr></table>', 'rowheader'],
    ['<div data-t role="foo button">x</div>', 'button'],
    ['<button data-t role="none">x</button>', null],
  ];
  it.each(cases)('%s → %s', (html, role) => {
    expect(roleOf(fragment(html))).toBe(role);
  });
});

describe('accessibleNameOf', () => {
  const cases: [string, string][] = [
    ['<span id="l1">Hello</span><span id="l2">world</span><button data-t aria-labelledby="l1 l2" aria-label="ignored">x</button>', 'Hello world'],
    ['<button data-t aria-labelledby="missing" aria-label="Fallback">x</button>', 'Fallback'],
    ['<label for="f1">First name</label><input data-t id="f1" placeholder="p">', 'First name'],
    ['<label>Email <input data-t type="email"></label>', 'Email'],
    ['<input data-t type="search" placeholder="Search docs">', 'Search docs'],
    ['<input data-t placeholder="Ignored" title="Title wins">', 'Title wins'],
    ['<input data-t type="submit">', 'Submit'],
    ['<img data-t alt="Company logo" title="t">', 'Company logo'],
    ['<button data-t>Save<span aria-hidden="true"> ✓</span></button>', 'Save'],
    ['<button data-t>Save <span hidden>draft</span></button>', 'Save'],
    ['<button data-t><span aria-label="Delete"></span></button>', 'Delete'],
    ['<button data-t>Go <img alt="next"></button>', 'Go next'],
    ['<button data-t>A<div>B</div></button>', 'A B'],
    ['<div data-t>plain text</div>', ''],
    ['<p data-t aria-label="no">paragraph</p>', ''],
    ['<fieldset data-t><legend>Shipping</legend><input></fieldset>', 'Shipping'],
    [`<button data-t>soft${SHY}hyphen${ZWSP}zero</button>`, 'softhyphenzero'],
    ['<button data-t>x<select><option>1</option></select></button>', ''],
    ['<button data-t aria-label="a\u0007b">x</button>', ''],
  ];
  it.each(cases)('%s → %j', (html, name) => {
    expect(accessibleNameOf(fragment(html))).toBe(name);
  });

  // M1 review: Playwright reads an open shadow root's children (and slotted light children) into a content name
  it('answers no name for content that holds an open shadow root', () => {
    const el = fragment('<button data-t>Go <span data-host></span></button>');
    expect(accessibleNameOf(el)).toBe('Go');
    el.querySelector('[data-host]')!.attachShadow({ mode: 'open' }).innerHTML = '<b>now</b>';
    expect(accessibleNameOf(el)).toBe('');
    const host = fragment('<div data-t role="button">x</div>');
    host.attachShadow({ mode: 'open' }).innerHTML = '<slot></slot>';
    expect(accessibleNameOf(host)).toBe('');
  });

  // M1 review: inside a label, legend or caption every descendant contributes its content, whatever its role
  it('reads a label’s descendants whatever their role', () => {
    expect(accessibleNameOf(fragment('<label for="r1"><div role="group">Email</div></label><input data-t id="r1">'))).toBe('Email');
    expect(accessibleNameOf(fragment('<fieldset data-t><legend><nav>Shipping</nav></legend></fieldset>'))).toBe('Shipping');
    expect(accessibleNameOf(fragment('<span id="r2"><div role="group">Grouped</div></span><button data-t aria-labelledby="r2">x</button>'))).toBe('Grouped');
  });

  it('survives a labelledby cycle', () => {
    const el = fragment('<button data-t id="c1" aria-labelledby="c2">x</button><span id="c2" aria-labelledby="c1">y<b aria-labelledby="c1">z</b></span>');
    expect(accessibleNameOf(el)).toBe('yz');
  });
});

// The whole-branch review (Decision Log 35): what a person typed into a page never reaches a name, a label or a path.
describe('a control’s value is never part of a name', () => {
  const typed = (el: HappyElement, selector: string, value: string) => {
    (el.querySelector(selector) as unknown as { value: string }).value = value;
    return el;
  };

  it('a control inside its own label is named by the label alone, as Playwright marks it visited first', () => {
    expect(accessibleNameOf(fragment('<label>Email <input data-t value="a@b.c"></label>'))).toBe('Email');
    const password = fragment('<label>Password <input data-t type="password"></label>');
    (password as unknown as { value: string }).value = 'hunter2';
    expect(accessibleNameOf(password)).toBe('Password');
    expect(accessibleNameOf(fragment('<label>Notes <textarea data-t>draft</textarea></label>'))).toBe('Notes');
  });

  it('an embedded control’s value makes the content name around it doubt, so it is omitted', () => {
    const row = fragment('<table><tr data-t><td>PIN</td><td><input type="password" value="hunter2"></td></tr></table>');
    expect(accessibleNameOf(row)).toBe('');
    expect(accessibleNameOf(typed(fragment('<table><tr data-t><td>PIN</td><td><input type="password"></td></tr></table>'), 'input', 'hunter2'))).toBe('');
    expect(accessibleNameOf(fragment('<button data-t>Search <input value="cats"></button>'))).toBe('');
    expect(accessibleNameOf(typed(fragment('<a data-t href="#">Go <textarea></textarea></a>'), 'textarea', 'typed'))).toBe('');
    expect(accessibleNameOf(fragment('<a data-t href="#">Go <input type="search" value="q"></a>'))).toBe('');
    expect(accessibleNameOf(fragment('<button data-t>Go <span role="textbox" contenteditable>typed</span></button>'))).toBe('');
    expect(accessibleNameOf(fragment('<label for="v1">Name <input value="other"></label><input data-t id="v1">'))).toBe('');
  });

  it('no description of a pick in or beside such a row carries the value', () => {
    fragment('<table><tr data-row><td>PIN</td><td data-cell><input data-input type="password" value="hunter2"></td><td><button data-t>Show</button></td></tr></table>');
    const at = (selector: string) => describeElement(doc().querySelector(selector)!)!;
    for (const description of [at('[data-row]'), at('[data-cell]'), at('[data-input]'), at('[data-t]')]) expect(JSON.stringify(description)).not.toContain('hunter2');
    expect(at('[data-t]').a11y).toMatch(/(^| > )row > cell “Show” > button “Show”$/u);
    expect(at('[data-row]')).toMatchObject({ role: 'row', name: '' });
    expect(at('[data-cell]')).toMatchObject({ role: 'cell', name: '' });
  });
});

describe('describeElement', () => {
  it('names the discriminating cases as Playwright would, or not at all', () => {
    const pick = (name: string) => describeElement(target(name));
    expect(pick('list')).toMatchObject({ css: 'body > main > section:nth-of-type(2) > ul', role: 'list', name: '', a11y: 'main > list', tag: 'ul', confident: true });
    expect(pick('plain-div')).toMatchObject({ role: null, name: '', tag: 'div', a11y: 'main > region “Discriminating cases”' });
    expect(pick('hidden-button')).toMatchObject({ role: 'button', name: 'Hidden action', confident: false });
    expect(pick('no-href')).toMatchObject({ role: null, name: '', tag: 'a' });
    expect(pick('decorative-img')).toMatchObject({ role: null, name: '', tag: 'img' });
    expect(pick('icon-button')).toMatchObject({ role: 'button', name: 'Save', a11y: 'main > region “Discriminating cases” > button “Save”' });
    expect(pick('placeholder-input')).toMatchObject({ role: 'searchbox', name: 'Search docs' });
    expect(pick('article-header')).toMatchObject({ role: null, name: '', a11y: 'main > region “Discriminating cases” > article' });
    expect(pick('hangul-id')).toMatchObject({ css: '#한글-id', role: 'button', name: '한글' });
    expect(pick('cafe-id')).toMatchObject({ css: '#café', role: null, name: '' });
    expect(pick('shadow-host')).toMatchObject({ css: '#shadow-host', role: null, name: '', tag: 'div' });
  });
});

// P4 W2-C (tracker 2026-10-07, E4d Decision Log 29(c)): a web component's open shadow root makes a content name doubt,
// so the exact `name` stays empty; a best-effort `displayName` beside it labels the badge and the sheet
describe('the display label beside the exact name', () => {
  // a Lit-style element: its rendering in an open shadow root
  const render = (host: HappyElement, html: string) => {
    host.attachShadow({ mode: 'open' }).innerHTML = html;
  };
  const shadowed = (html: string, shadow: string) => {
    const el = fragment(html);
    render(el.querySelector('[data-host]')!, shadow);
    return el;
  };
  const SVG = '<svg viewBox="0 0 16 16"><path d="M0 0h16v16H0z"></path></svg>';

  it('prefers the rendered text, then the button’s own title, then a label, an alt or an SVG title inside, then an icon attribute', () => {
    const display = (el: HappyElement) => describeElement(el)!.displayName;
    expect(display(shadowed('<button data-t><x-label data-host></x-label></button>', '<style>b{}</style><b>Save  draft</b>'))).toBe('Save draft');
    expect(display(shadowed('<button data-t>Go <x-icon data-host name="arrow"></x-icon></button>', `<svg><title>Arrow</title></svg>`))).toBe('Go');
    expect(display(shadowed('<button data-t><x-chip data-host>Archive</x-chip></button>', '<b><slot></slot></b>'))).toBe('Archive'); // a slot reads what it places
    expect(display(shadowed('<button data-t title="Settings"><sl-icon data-host name="gear"></sl-icon></button>', SVG))).toBe('Settings');
    expect(display(shadowed('<button data-t><sl-icon data-host name="x"></sl-icon></button>', '<svg><title>Close</title></svg>'))).toBe('Close');
    expect(display(shadowed('<button data-t><x-icon data-host name="bin"></x-icon></button>', '<span aria-label="Delete">' + SVG + '</span>'))).toBe('Delete');
    expect(display(shadowed('<button data-t><x-icon data-host name="bin"></x-icon></button>', '<img alt="Trash can" src="x.png">'))).toBe('Trash can');
    expect(display(shadowed('<a data-t href="#"><x-icon data-host label="Home"></x-icon></a>', SVG))).toBe('Home');
  });

  it('reads nothing a person typed, nothing hidden, and nothing for an element whose role takes no name from its content', () => {
    const typed = shadowed('<button data-t><x-field data-host></x-field></button>', '<input value="hunter2"><span contenteditable>typed</span><textarea>draft</textarea><span role="textbox">box</span>');
    (typed.querySelector('[data-host]')!.shadowRoot!.querySelector('input') as unknown as { value: string }).value = 'hunter3';
    expect(describeElement(typed)).toMatchObject({ name: '' });
    expect(describeElement(typed)!.displayName).toBeUndefined();
    expect(JSON.stringify(describeElement(typed))).not.toMatch(/hunter|typed|draft|box/);
    expect(describeElement(shadowed('<button data-t><x-tip data-host name="gear"></x-tip></button>', '<span hidden>Tooltip</span>'))!.displayName).toBe('gear');
    expect(describeElement(shadowed('<div data-t><sl-icon data-host name="gear"></sl-icon></div>', SVG))).not.toHaveProperty('displayName');
    expect(describeElement(shadowed('<button data-t><x-blank data-host></x-blank></button>', SVG))).not.toHaveProperty('displayName');
  });

  // the review (P4 W2-C): editability is inherited, so an editable element or one inside an editable region is what a
  // person typed, whatever its role; the nearest `contenteditable` decides, `false` making an island that is not
  it('reads nothing of an editable element or one inside an editable region, and reads a non-editable island in one', () => {
    const root = shadowed('<div data-t role="cell" contenteditable>private draft<x-icon data-host name="gear"></x-icon></div>', SVG);
    expect(describeElement(root)).toMatchObject({ role: 'cell', name: '' });
    expect(describeElement(root)).not.toHaveProperty('displayName');
    expect(JSON.stringify(describeElement(root))).not.toMatch(/private|draft|gear/);
    const inside = shadowed('<div contenteditable="true"><p><span data-t role="heading" aria-level="2">edited title<x-icon data-host name="gear"></x-icon></span></p></div>', SVG);
    expect(describeElement(inside)).not.toHaveProperty('displayName');
    expect(JSON.stringify(describeElement(inside))).not.toMatch(/edited|gear/);
    const plain = shadowed('<div contenteditable="plaintext-only"><span><button data-t>typed<x-icon data-host name="gear"></x-icon></button></span></div>', SVG);
    expect(describeElement(plain)).not.toHaveProperty('displayName');
    const island = shadowed('<div contenteditable><div contenteditable="false"><button data-t>Insert<x-icon data-host name="gear"></x-icon></button></div></div>', SVG);
    expect(describeElement(island)).toMatchObject({ name: '', displayName: 'Insert' });
    const nested = shadowed('<div contenteditable="false"><div contenteditable><button data-t>typed<x-icon data-host name="gear"></x-icon></button></div></div>', SVG);
    expect(describeElement(nested)).not.toHaveProperty('displayName'); // the nearest decides
  });
});
