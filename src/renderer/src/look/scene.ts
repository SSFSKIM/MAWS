// What a look puts behind the conversation, ready to paint (mod client repair, U6): a still ground (`ThemeGround`: one
// colour, a gradient, a drawing in paths) as a CSS background, or a scene's drawing. MAWS plays a scene's Svg as an image
// of its own, which can read nothing and reach nothing; a scene that is laid out in boxes draws as any of the mod's
// drawings does. What runs code to draw itself (a `Shader`, a `Client`) is left out, the still picture a Shader holds
// drawn in its place, and `leftOut` says so.
import { useMemo } from 'react';
import { parseTree, type SurfaceNode } from '../engine-surface/tree';
import { namedColour } from './colours';
import { flatten, readColour, written, type Rgb } from './ink';
import type { Worn } from './worn';

export interface Scene {
  background?: { backgroundImage?: string; backgroundColor?: string; backgroundSize?: string; backgroundRepeat?: string };
  colours?: readonly Rgb[]; // every colour of a still ground, which its words may lie on
  svg?: string; // a scene that is one drawing
  tree?: SurfaceNode; // any other
  leftOut: boolean;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const within = (value: unknown, least: number, most: number): value is number => typeof value === 'number' && Number.isFinite(value) && value >= least && value <= most;
const pair = (value: unknown): readonly [number, number] | null => (Array.isArray(value) && value.length === 2 && value.every((side) => within(side, 1, 256)) ? (value as [number, number]) : null);
const PATH = /^[MmLlHhVvCcSsQqTtAaZz\d\s.,+\-eE]{1,16384}$/;
type Named = (text: unknown) => Rgb | null;

const tiled = (value: Record<string, unknown>, own: string) => {
  const size = pair(value.size);
  return value.repeat === true ? { backgroundSize: size ? `${size[0]}px ${size[1]}px` : own, backgroundRepeat: 'repeat' } : { backgroundSize: '100% 100%', backgroundRepeat: 'no-repeat' };
};

/** Colours that run across a box, as CSS; null where a colour or a place in it is not one. */
export function gradientOf(value: unknown, named: Named): { css: string; colours: Rgb[]; layout: { backgroundSize: string; backgroundRepeat: string } } | null {
  if (!isRecord(value) || !Array.isArray(value.stops) || value.stops.length < 2 || value.stops.length > 16) return null;
  const end = value.stops.length - 1;
  const stops = value.stops.map((stop: unknown, index) => (isRecord(stop) ? { rgb: named(stop.color), at: stop.at } : { rgb: named(stop), at: index / end }));
  const colours: Rgb[] = [];
  let before = 0;
  const parts: string[] = [];
  for (const { rgb, at } of stops) {
    if (rgb === null || !within(at, before, 1)) return null;
    before = at;
    colours.push(rgb);
    parts.push(`${written(rgb)} ${Math.round(at * 1000) / 10}%`);
  }
  const angle = within(value.angle, -360, 360) ? value.angle : 180;
  return { css: value.shape === 'radial' ? `radial-gradient(farthest-side, ${parts.join(', ')})` : `linear-gradient(${angle}deg, ${parts.join(', ')})`, colours, layout: tiled(value, '100% 100%') };
}

/** A drawing in paths, as an image; null where a path is not one, or none has a colour. */
export function vectorOf(value: unknown, named: Named): { svg: string; colours: Rgb[]; box: readonly [number, number]; layout: { backgroundSize: string; backgroundRepeat: string } } | null {
  if (!isRecord(value) || !Array.isArray(value.paths) || value.paths.length === 0 || value.paths.length > 64) return null;
  const box = within(value.viewBox, 1, 256) ? ([value.viewBox, value.viewBox] as const) : pair(value.viewBox);
  if (box === null) return null;
  const colours: Rgb[] = [];
  const drawn: string[] = [];
  for (const path of value.paths as unknown[]) {
    const { d, strokeWidth, color } = isRecord(path) ? path : { d: path, strokeWidth: undefined, color: undefined };
    if (typeof d !== 'string' || !PATH.test(d)) return null;
    if (strokeWidth !== undefined && !within(strokeWidth, 0.1, 64)) return null;
    const own = color ?? value.color;
    if (own === undefined) continue;
    const rgb = named(own);
    if (rgb === null) return null;
    colours.push(rgb);
    const ink = written(rgb);
    drawn.push(strokeWidth === undefined ? `<path d="${d}" fill="${ink}" fill-rule="evenodd"/>` : `<path d="${d}" fill="none" stroke="${ink}" stroke-width="${strokeWidth}" vector-effect="non-scaling-stroke"/>`);
  }
  if (drawn.length === 0) return null;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${box[0]}" height="${box[1]}" viewBox="0 0 ${box[0]} ${box[1]}" preserveAspectRatio="none">${drawn.join('')}</svg>`;
  return { svg, colours, box, layout: tiled(value, `${box[0]}px ${box[1]}px`) };
}

export const svgUrl = (source: string): string => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new TextDecoder().decode(new TextEncoder().encode(source)))}`;

function groundOf(ground: unknown, named: Named, page: Rgb): Scene | null {
  if (!isRecord(ground)) return null;
  const under = (colours: readonly Rgb[]) => [page, ...colours.map((rgb) => flatten(rgb, page))];
  if (ground.color !== undefined) {
    const rgb = named(ground.color);
    return rgb && { background: { backgroundColor: written(rgb) }, colours: [flatten(rgb, page)], leftOut: false };
  }
  const gradient = gradientOf(ground.gradient, named);
  if (gradient) return { background: { backgroundImage: gradient.css, ...gradient.layout }, colours: gradient.colours.map((rgb) => flatten(rgb, page)), leftOut: false };
  const vector = vectorOf(ground.vector, named);
  return vector && { background: { backgroundImage: `url("${svgUrl(vector.svg)}")`, ...vector.layout }, colours: under(vector.colours), leftOut: false };
}

const RUNS_CODE = new Set(['Shader', 'Client']);
const runsCode = (raw: unknown): boolean => isRecord(raw) && (RUNS_CODE.has(String(raw.type)) || (Array.isArray(raw.children) && raw.children.some(runsCode)));
const onlyChild = (node: SurfaceNode): SurfaceNode => (typeof node !== 'string' && 'children' in node && node.type !== 'Button' && node.type !== 'Link' && node.children?.length === 1 ? onlyChild(node.children[0]!) : node);
const drawsNothing = (node: SurfaceNode): boolean => typeof node !== 'string' && (node.type === 'engine' || node.type === 'Client' || (node.type === 'fragment' && node.children.every(drawsNothing)));

/** A drawing fills its box as a photograph does, unless it says how it fits. */
export function filling(source: string): string {
  const root = /<svg\b[^>]*>/i.exec(source)?.[0];
  return root === undefined || /\spreserveAspectRatio\s*=/.test(root) ? source : source.replace(/<svg\b/i, '<svg preserveAspectRatio="xMidYMid slice"');
}

/** The drawing with nothing moving in it, for a person who asked for less motion and for one too heavy to play. */
export function still(source: string): string {
  const parsed = new DOMParser().parseFromString(source, 'image/svg+xml');
  const root = parsed.documentElement;
  if (root.localName !== 'svg') return source;
  for (const moving of [...root.querySelectorAll('animate, animateMotion, animateTransform, set')]) moving.remove();
  const rule = parsed.createElementNS('http://www.w3.org/2000/svg', 'style');
  rule.textContent = '*,*::before,*::after{animation:none!important;transition:none!important}';
  root.append(rule);
  return new XMLSerializer().serializeToString(root);
}

/** A drawing of several parts with nothing moving in any, each a picture like the one a scene usually is, and none that runs code. */
export function stillTree(node: SurfaceNode, held: boolean): SurfaceNode {
  if (typeof node === 'string') return node;
  if (node.type === 'Client') return { type: 'fragment', children: [] };
  if (node.type === 'Svg') return { ...node, props: { ...node.props, isInteractive: false, source: held ? still(node.props.source) : node.props.source } };
  return 'children' in node && node.children ? ({ ...node, children: node.children.map((child) => stillTree(child, held)) } as SurfaceNode) : node;
}

export function sceneOf(worn: Worn): Scene | null {
  const { look, all, messages, refused } = worn;
  if (refused) return null;
  if (look.scene === undefined) return groundOf(look.ground, (text) => namedColour(text, all, messages), readColour(all.bg ?? '') ?? { r: 1, g: 1, b: 1, alpha: 1 });
  const leftOut = runsCode(look.scene.tree);
  const tree = parseTree(look.scene.tree);
  if (tree === null || drawsNothing(tree)) return leftOut ? { leftOut } : null;
  const one = onlyChild(tree);
  return typeof one !== 'string' && one.type === 'Svg' ? { svg: filling(one.props.source), leftOut } : { tree, leftOut };
}

export function useScene(worn: Worn): Scene | null {
  return useMemo(() => sceneOf(worn), [worn]);
}
