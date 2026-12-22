import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { PAPER, SKY } from '../../../../test/support/mod-look';
import { contrastRatio, flatten, readColour } from './ink';
import type { Look } from './looks';
import { filling, sceneOf, still, stillTree } from './scene';
import { styleSheetOf } from './style';
import { veilOf } from './veil';
import { wear } from './worn';

beforeAll(() => {
  const sheet = document.createElement('style');
  sheet.textContent = readFileSync(join(__dirname, '../styles/tokens.css'), 'utf8');
  document.head.append(sheet);
});
const worn = (look: Partial<Look>, mode: 'light' | 'dark' = 'light') => wear('s' as AppSessionId, { mod: 'paper', mode: null, colors: PAPER, ...look }, mode, () => undefined);
const svg = (source: string) => ({ type: 'Svg', props: { source, alt: 'A scene' }, children: [] });
const MOVING = '<svg viewBox="0 0 10 10"><style>rect{animation:drift 3s infinite}</style><rect width="4" height="4"><animate attributeName="x" to="6"/></rect></svg>';

describe('a scene', () => {
  it('fills its box, and says how it fits where it does not', () => {
    expect(filling('<svg viewBox="0 0 1 1"/>')).toBe('<svg preserveAspectRatio="xMidYMid slice" viewBox="0 0 1 1"/>');
    expect(filling('<svg preserveAspectRatio="none"/>')).toBe('<svg preserveAspectRatio="none"/>');
  });
  it('can be held still, by its own animations and its styles', () => {
    const held = still(MOVING);
    expect(held).not.toContain('<animate');
    expect(held).toContain('animation:none!important');
    expect(held).toContain('<rect');
    const parts = sceneOf(worn({ scene: { tree: { type: 'Box', props: {}, children: [svg(MOVING), svg(MOVING)] }, glass: {} } }))!.tree!;
    expect(JSON.stringify(stillTree(parts, true))).not.toContain('<animate');
  });
  it('is one picture where it is one drawing, and is drawn in its boxes otherwise', () => {
    expect(sceneOf(worn({ scene: { tree: { type: 'Box', props: {}, children: [svg(MOVING)] }, glass: {} } }))).toMatchObject({ svg: filling(MOVING), leftOut: false });
    expect(sceneOf(worn({ scene: { tree: { type: 'Box', props: {}, children: [svg(MOVING), svg(MOVING)] }, glass: {} } }))?.tree).toBeDefined();
  });
  it('keeps the picture a drawing in code holds, and says a part was left out', () => {
    expect(sceneOf(worn({ scene: { tree: { type: 'Shader', props: {}, children: [svg(MOVING)] }, glass: {} } }))).toMatchObject({ svg: filling(MOVING), leftOut: true });
    expect(sceneOf(worn({ scene: { tree: { type: 'Client', props: { key: 'k', module: './m' }, client: { plugin: 'paper' }, children: [] }, glass: {} } }))).toEqual({ leftOut: true });
    const beside = sceneOf(worn({ scene: { tree: { type: 'Box', props: {}, children: [svg(MOVING), { type: 'Client', props: { key: 'k', module: './m' }, client: { plugin: 'paper' } }] }, glass: {} } }))!;
    expect(beside.leftOut).toBe(true);
    expect(JSON.stringify(stillTree(beside.tree!, false))).not.toContain('Client');
    expect(sceneOf(worn({ scene: { tree: { type: 'engine', ref: 0 }, glass: {} } }))).toBeNull();
  });
});

describe('a still ground', () => {
  it('is a colour, by name or raw, a gradient, or a drawing in paths', () => {
    const { all } = worn({});
    expect(sceneOf(worn({ ground: { color: 'surface-1' } }))?.background?.backgroundColor).toBe(all.bg);
    expect(sceneOf(worn({ ground: { gradient: SKY } }))?.background?.backgroundImage).toBe(`linear-gradient(160deg, ${SKY.stops[0]!.color} 0%, ${SKY.stops[1]!.color} 100%)`);
    const drawn = sceneOf(worn({ ground: { vector: { viewBox: 24, repeat: true, color: 'border', paths: ['M0 0H24', { d: 'M0 0V24', strokeWidth: 1 }] } } }))!;
    expect(decodeURIComponent(drawn.background!.backgroundImage!)).toContain('d="M0 0V24" fill="none"');
    expect(drawn.background).toMatchObject({ backgroundSize: '24px 24px', backgroundRepeat: 'repeat' });
  });
  it('is not drawn where a part of it is not what the kit says', () => {
    for (const ground of [{ color: 'red; }' }, { gradient: { stops: ['surface-0'] } }, { vector: { viewBox: 24, color: 'border', paths: ['"/><script>'] } }, { vector: { viewBox: 24, paths: ['M0 0'] } }]) expect(sceneOf(worn({ ground }))).toBeNull();
  });
});

describe('the veil', () => {
  const words = ['fg', 'fg-muted'] as const;
  it('is as thick as the words need over what lies behind, and no thicker', () => {
    const { all } = worn({});
    const page = readColour(all.bg!)!;
    const dark = { r: 0.1, g: 0.1, b: 0.12, alpha: 1 };
    const over = veilOf(all, {}, [dark]);
    for (const word of words) expect(contrastRatio(readColour(all[word]!)!, flatten({ ...over.colour, alpha: over.opacity }, dark))).toBeGreaterThanOrEqual(3);
    expect(veilOf(all, undefined, [page])).toMatchObject({ opacity: 0, blur: 0 });
    expect(veilOf(all, {}, [page])).toMatchObject({ opacity: 0.6, blur: 16 });
    expect(over.opacity).toBeGreaterThan(0.6);
    expect(veilOf(all, {}, null).opacity).toBeGreaterThan(0.8); // not yet measured
  });
  it('takes a look’s own frosting, but no tint its words are lost on', () => {
    const { all } = worn({});
    expect(veilOf(all, { blur: 4, opacity: 0.8 }, [readColour(all.bg!)!])).toMatchObject({ blur: 4, opacity: 0.8 });
    expect(veilOf(all, { tint: 7 as never }, [readColour(all.bg!)!]).colour).toEqual(readColour(all.bg!));
    expect(veilOf(all, { tint: all.fg! }, [readColour(all.bg!)!]).colour).toEqual(readColour(all.bg!));
  });
});

describe('the conversation’s rows', () => {
  const { all } = worn({});
  const sheet = (style: unknown, look: Partial<Look> = {}) => styleSheetOf(worn({ style, ...look }));
  it('are drawn as the look says, each value in its range', () => {
    const css = sheet({ Text: { fontFamily: ['serif'], fontSize: 17, lineHeight: 26 }, UserMessage: { backgroundColor: 'surface-2', radius: 4, padding: 14, rotate: -1 }, ToolUse: { fontFamily: ['mono'], radius: 6 } });
    expect(css).toContain('font-size:17px');
    expect(css).toContain(`background-color:${all['bg-raised']}`);
    expect(css).toContain('rotate:-1deg');
    expect(css).toMatch(/data-kind="cell"\][^{]*:not\(:has\(\[data-own-look\]\)\)/);
    expect(sheet({ Text: { fontSize: 200, fontFamily: ['Comic Sans; }'], lineHeight: '1' }, UserMessage: { radius: 9e9, color: 'url(x)' } })).toBe('');
  });
  it('keep their own colours where the rule’s could not be read, and their shape', () => {
    const css = sheet({ UserMessage: { color: 'surface-2', backgroundColor: 'surface-1', radius: 4 } });
    expect(css).toContain('border-radius:4px');
    expect(css).not.toContain('background-color');
    // over a scene anything may lie behind a row with no ground of its own
    expect(sheet({ AssistantMessage: { color: 'text-accent' } }, { ground: { color: 'surface-0' } })).not.toContain('color:#');
  });
  it('leave a plan’s code, and any other protected part’s, as MAWS draws it', () => {
    const css = sheet({ Text: { fontSize: 18 } });
    const code = css.split('}').find((rule) => rule.includes('code-block'))!;
    expect(code).toContain(':not([data-own-look] *)');
    expect(code).toContain('[data-kind="user"],[data-kind="assistant_text"]');
  });
  it('give a heading its colour only where it reads on its own message', () => {
    const dark = { backgroundColor: 'text-primary', color: 'surface-1' };
    const heading = (assistant: object) => sheet({ Heading: { color: 'text-primary' }, AssistantMessage: assistant }).includes('[data-kind="assistant_text"] :is(.transcript-answer,.transcript-commentary) .transcript-prose :is(h1');
    expect(heading({ backgroundColor: 'surface-2' })).toBe(true);
    expect(heading(dark)).toBe(false);
  });
  it('paint a bubble and its words together or neither, and leave the token to the page’s ink', () => {
    const { light } = PAPER.inputs;
    const pair = { inputs: { light: { ...light, 'bg-user-message': light['gray-900']!, 'text-user-message': light['gray-0']! } } };
    const look = worn({ colors: pair });
    expect(contrastRatio(readColour(look.all.fg!)!, flatten(readColour(look.all['bg-user-message']!)!, readColour(look.all.bg!)!))).toBeGreaterThanOrEqual(3);
    expect(styleSheetOf(look)).toContain(`background-color:${light['gray-900']}`);
    expect(sheet({ UserMessage: { radius: 2 } }, { colors: pair })).not.toContain('color:#');
  });
  it('take one rule of a list by their turn', () => {
    const css = sheet({ UserMessage: [{ radius: 1 }, { radius: 2 }] });
    expect(css).toContain('[data-turn-id$="1"]');
    expect(css).toMatch(/:not\(\[data-turn-id\$="1"\]/);
  });
  it('are MAWS’s own with no style and no message colours', () => expect(sheet(undefined)).toBe(''));
});
