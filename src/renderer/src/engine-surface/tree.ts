// The plain-data tree a plugin's `ui.render` hook drew, validated node by node before anything draws (R2; the engine's
// element table for the desktop surface, d.ts `RenderElement`; pass3/mods-surface-*). The engine validated the tree
// already (S287: "as the hooks engine validated it"); this is the surface's own guard, as Claude Desktop keeps one
// (c95e4d2cf-BLkI1oZK.js:434-627): a node that fails its element's shape draws as a fragment of its children, never
// failing its siblings, and a tree past Desktop's bounds (2000 nodes, depth 32, 256 KiB of text) draws nothing. Text is
// plain text, drawn as text nodes; a Link keeps only an `https:` or `http:` href; a Svg's source and the pictures' bytes
// are bounded. What it meets and MAWS does not draw (./interface.ts) is kept beside the tree (`undrawnIn`), to be said.
import * as z from 'zod';
import { isColor } from './color';
import { HOVER, PROPS } from './interface';

export interface Press {
  plugin: string;
  handle: number;
}
export type StyleProps = Record<string, string | number | boolean>;

export type SurfaceNode =
  | string
  | { type: 'fragment'; children: SurfaceNode[] }
  | { type: 'Box' | 'Text' | 'div' | 'span' | 'b'; props: StyleProps; children: SurfaceNode[]; hover?: StyleProps; group?: { plugin: string } }
  | { type: 'Button'; props: { key: string; label: string; hotkey?: string; plain?: boolean; dimColor?: boolean; variant?: 'primary' | 'secondary'; role?: 'dismiss'; autoFocus?: boolean }; press: Press; children?: SurfaceNode[]; hover?: StyleProps }
  | { type: 'Input'; props: { key: string; label?: string; placeholder?: string; value?: string; submitLabel?: string; rows?: number; autoFocus?: boolean }; press: Press }
  | { type: 'Select'; props: { key: string; label?: string; options: { value: string; label?: string }[]; value?: string; autoFocus?: boolean }; press: Press }
  | { type: 'Link'; props: { href: string; label?: string }; children: SurfaceNode[] }
  | { type: 'Code'; props: { source: string; language?: string; path?: string; startLine?: number; format?: 'source' | 'diff'; wrap?: 'wrap' | 'truncate-end' } }
  | { type: 'Markdown'; props: { text: string; key?: string; dimColor?: boolean; pressableLinks?: string[] }; press?: Press }
  | { type: 'Svg'; props: { source: string; alt: string; width?: number; height?: number; isInteractive: boolean } }
  | { type: 'Image'; props: { png: string; columns: number; rows: number; alt: string } } // an empty `png` draws the words
  | { type: 'Client'; props: { key: string; module: string; props?: unknown; width?: number | string; height?: number | string; flexGrow?: number; autoFocus?: boolean }; client: { plugin: string } }
  | { type: 'engine'; ref: number };

export const STYLED = ['Box', 'Text', 'div', 'span', 'b'] as const;
const HREF_MAX = 2048;
const SVG_MAX = 131_072;
const PX_MAX = 4096;
const CELLS_MAX = 255; // an Image's columns and rows
const FIELD_ROWS_MAX = 200; // Desktop's
const PIXELS_MAX = 40_000_000; // what a small file may unpack to
const PICTURE_MAX = 2_807_128; // a tree's pictures together, in base64: the engine's 2 MiB of bytes, and its slack

const str = z.string();
const opt = str.optional();
const flag = z.boolean().optional();
const press = z.strictObject({ plugin: z.string().max(256), handle: z.number().int() });
const webHref = (href: string) => {
  if (!URL.canParse(href)) return false;
  const { protocol } = new URL(href);
  return protocol === 'https:' || protocol === 'http:';
};

// A PNG by its signature, no larger unpacked than a window can hold: its header is the first 24 bytes.
function isPicture(png: string): boolean {
  if (!/^iVBORw0KGgo[A-Za-z0-9+/]{21}/.test(png)) return false;
  const bytes = Uint8Array.from(atob(png.slice(0, 32)), (char) => char.charCodeAt(0));
  const header = new DataView(bytes.buffer);
  const [width, height] = [header.getUint32(16), header.getUint32(20)];
  return width > 0 && height > 0 && width * height <= PIXELS_MAX;
}

const size = z.union([z.number().finite(), z.string().regex(/^\d+(\.\d+)?%$/)]);
const styles = z.record(z.string(), z.union([z.string(), z.number(), z.boolean()]));
const hover = styles.optional().catch(undefined);
const SCHEMAS = {
  styled: z.looseObject({ type: z.enum(STYLED), props: styles.optional(), hover, group: z.looseObject({ plugin: str.max(256) }).optional().catch(undefined) }),
  engine: z.looseObject({ type: z.literal('engine'), ref: z.number().int() }),
  Button: z.looseObject({
    type: z.literal('Button'),
    hover,
    props: z.looseObject({ key: str, label: str, hotkey: opt, action: opt, plain: flag, dimColor: flag, autoFocus: flag, variant: z.enum(['primary', 'secondary']).optional().catch(undefined), role: z.enum(['dismiss']).optional().catch(undefined) }),
    press,
  }),
  Input: z.looseObject({ type: z.literal('Input'), props: z.looseObject({ key: str, label: opt, placeholder: opt, value: opt, submitLabel: opt, rows: z.number().int().min(1).optional().catch(undefined), autoFocus: flag }), press }),
  Select: z.looseObject({
    type: z.literal('Select'),
    props: z.looseObject({ key: str, label: opt, options: z.array(z.looseObject({ value: str, label: opt })).min(1).max(500), value: opt, autoFocus: flag }),
    press,
  }),
  Link: z.looseObject({ type: z.literal('Link'), props: z.looseObject({ href: str.max(HREF_MAX).refine(webHref), label: opt }) }),
  Code: z.looseObject({
    type: z.literal('Code'),
    props: z.looseObject({ source: str, language: opt, path: opt, startLine: z.number().int().optional().catch(undefined), format: z.enum(['source', 'diff']).optional().catch(undefined), wrap: z.enum(['wrap', 'truncate-end']).optional().catch(undefined) }),
  }),
  Markdown: z.looseObject({ type: z.literal('Markdown'), props: z.looseObject({ text: str, key: opt, dimColor: flag, pressableLinks: z.array(str.max(HREF_MAX)).max(500).optional() }), press: press.optional() }),
  Svg: z.looseObject({
    type: z.literal('Svg'),
    props: z.looseObject({ source: str.min(1).max(SVG_MAX), alt: str.trim().min(1), width: z.number().positive().max(PX_MAX).optional(), height: z.number().positive().max(PX_MAX).optional(), isInteractive: z.boolean().optional() }),
  }),
  Image: z.looseObject({
    type: z.literal('Image'),
    props: z.looseObject({ source: z.looseObject({ png: str.max(PICTURE_MAX).regex(/^[A-Za-z0-9+/]+=*$/).refine(isPicture) }).catch({ png: '' }), columns: z.number().positive().max(CELLS_MAX), rows: z.number().positive().max(CELLS_MAX), alt: str }),
  }),
  Progress: z.looseObject({ type: z.literal('Progress'), props: z.looseObject({ label: str.trim().min(1), value: z.number().optional().catch(undefined), max: z.number().optional().catch(undefined), valueText: opt, color: opt }) }),
  Client: z.looseObject({
    type: z.literal('Client'),
    props: z.looseObject({ key: str.min(1).max(256), module: str.min(1).max(256), props: z.unknown().optional(), width: size.optional().catch(undefined), height: size.optional().catch(undefined), flexGrow: z.number().finite().optional().catch(undefined), autoFocus: flag.catch(undefined) }),
    client: z.looseObject({ plugin: str.min(1).max(256) }),
  }),
};

// What a Button holds in its label's place: strings and Text, or a card of those with Boxes, pictures and still drawings
// that stay in it (the engine's own rule, d.ts ButtonProps `label`). Anything else in it is left out, alone.
const STAYS = ['overflowX', 'blur', 'position', 'top', 'left', 'right', 'bottom'] as const;
function inButton(node: SurfaceNode, refuse: (type: string) => void): SurfaceNode[] {
  const within = (children: SurfaceNode[]) => children.flatMap((child) => inButton(child, refuse));
  const refused = (type: string): SurfaceNode[] => {
    refuse(type);
    return [];
  };
  if (typeof node === 'string') return [node];
  switch (node.type) {
    case 'Image': return [node];
    case 'Svg': return node.props.isInteractive ? refused('Svg') : [node];
    case 'Box': case 'div':
      if (STAYS.some((name) => name in node.props) || leaves(node.props) || node.hover?.display !== undefined) return refused('Box');
      return [{ ...node, children: within(node.children) }];
    case 'Text': case 'span': case 'b': case 'fragment': return [{ ...node, children: within(node.children) }];
    default: return refused(node.type);
  }
}
/** Whether a Button's children make it a card, a block of its own rather than a label. */
export const isCard = (children: readonly SurfaceNode[]): boolean =>
  children.some((node) => typeof node !== 'string' && (node.type === 'Box' || node.type === 'div' || node.type === 'Image' || node.type === 'Svg' || (node.type === 'fragment' && isCard(node.children))));

const fragment = (children: SurfaceNode[]): SurfaceNode => ({ type: 'fragment', children });

// Desktop's bounds on a drawn tree (c95e4d2cf:395-397).
const LIMITS = { nodes: 2000, depth: 32, chars: 262_144 };
export type TreeLimits = typeof LIMITS;

interface Budget {
  nodes: number;
  chars: number;
  pictures: number; // base64 characters, apart from the text's
  undrawn: Set<string>;
  limits: TreeLimits;
}

// Notes what of a node MAWS does not draw, by the table of ./interface.ts: an element, a property, a hover's property;
// and a colour it has no name for.
const AS: Readonly<Record<string, string>> = { div: 'Box', span: 'Text', b: 'Text' };
const elementOf = (type: string): string => (Object.hasOwn(AS, type) ? AS[type]! : type);
function note(type: string, props: Record<string, unknown>, hovered: unknown, budget: Budget): void {
  const element = elementOf(type);
  const known = Object.hasOwn(PROPS, element) ? PROPS[element]! : null;
  if (known === null) {
    budget.undrawn.add(element.slice(0, 64));
    return;
  }
  const each = (values: object, table: Readonly<Record<string, string>>, of: string) => {
    for (const [name, value] of Object.entries(values)) {
      if (Object.hasOwn(table, name) ? table[name] !== 'drawn' : name !== 'key') budget.undrawn.add(`${of}.${name.slice(0, 64)}`);
      else if (/color$/i.test(name) && typeof value === 'string' && !isColor(value)) budget.undrawn.add(`${of}.${name}="${value.slice(0, 64)}"`);
    }
  };
  each(props, known, element);
  if (typeof hovered === 'object' && hovered !== null) each(hovered, HOVER[element === 'Button' ? 'Text' : element] ?? {}, `${element} hover`);
}

// A progress as the engine lowers one for a desktop (2.1.337 cli.pretty.js:628270), for a client it sends the element to.
function progress({ label, value, max = 1, valueText, color }: { label: string; value?: number; max?: number; valueText?: string; color?: string }): SurfaceNode {
  const share = value !== undefined && Number.isFinite(value) && Number.isFinite(max) && max > 0 ? Math.min(1, Math.max(0, value / max)) : undefined;
  const percent = share === undefined ? 0 : share > 0 && share < 1 ? Math.min(99, Math.max(1, Math.round(share * 100))) : share * 100;
  const words: SurfaceNode = { type: 'Text', props: {}, children: [label, ' ', { type: 'Text', props: { dimColor: true }, children: [valueText ?? (share === undefined ? 'Running…' : `${percent}%`)] }] };
  if (share === undefined) return words;
  const bar = (width: string, backgroundColor: string, children: SurfaceNode[]): SurfaceNode => ({ type: 'Box', props: { width, height: 0.3, backgroundColor }, children });
  return { type: 'Box', props: { flexDirection: 'column', width: '100%' }, children: [words, bar('100%', 'promptBorder', [bar(`${percent}%`, color ?? 'suggestion', [])])] };
}

// What a node's own shape refused: the node itself, a property of it, or what a Button may not hold.
function noteRefused(type: string, raw: Record<string, unknown>, drawn: SurfaceNode, budget: Budget): void {
  const element = elementOf(type);
  if (type === 'engine' || !Object.hasOwn(PROPS, element) || typeof drawn === 'string') return;
  if (drawn.type === 'fragment') {
    budget.undrawn.add(`${element} (refused)`);
    return;
  }
  if (drawn.type !== type || !('props' in drawn)) return;
  const kept = drawn.props as Record<string, unknown>;
  for (const [name, value] of Object.entries(raw)) if (value !== undefined && value !== null && PROPS[element]![name] === 'drawn' && !/^on[A-Z]/.test(name) && kept[name] === undefined && !(element === 'Image' && name === 'source')) budget.undrawn.add(`${element}.${name} (value refused)`);
}

function node(raw: unknown, depth: number, budget: Budget, above: Set<object>): SurfaceNode | null {
  const drawn = built(raw, depth, budget, above);
  if (drawn !== null && typeof raw === 'object' && raw !== null) {
    const { type, props } = raw as { type?: unknown; props?: unknown };
    if (typeof type === 'string') noteRefused(type, typeof props === 'object' && props !== null ? (props as Record<string, unknown>) : {}, drawn, budget);
  }
  return drawn;
}

function built(raw: unknown, depth: number, budget: Budget, above: Set<object>): SurfaceNode | null {
  budget.nodes += 1;
  if (budget.nodes >= budget.limits.nodes || depth >= budget.limits.depth) return null;
  if (typeof raw === 'string') {
    budget.chars += raw.length;
    return budget.chars < budget.limits.chars ? raw : null;
  }
  if (typeof raw === 'number') return String(raw);
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw) || above.has(raw)) return fragment([]);
  const record = raw as Record<string, unknown>;
  const { type } = record;
  const props = typeof record.props === 'object' && record.props !== null ? (record.props as Record<string, unknown>) : {};
  if (typeof type === 'string' && type !== 'engine') note(type, props, record.hover, budget);
  budget.chars += JSON.stringify(type === 'Image' ? { ...props, source: null } : props).length + (record.hover ? JSON.stringify(record.hover).length : 0);
  if (budget.chars >= budget.limits.chars) return null;
  const nested = new Set(above).add(raw);
  const kids = (): SurfaceNode[] | null => {
    const list = Array.isArray(record.children) ? record.children : [];
    const out: SurfaceNode[] = [];
    for (const child of list) {
      const drawn = node(child, depth + 1, budget, nested);
      if (drawn === null) return null;
      out.push(drawn);
    }
    return out;
  };
  const children = kids();
  if (children === null) return null;
  if (typeof type === 'string' && (STYLED as readonly string[]).includes(type)) {
    const parsed = SCHEMAS.styled.safeParse(record);
    if (!parsed.success || (type !== 'Box' && type !== 'div' && children.some(holdsNative))) return fragment(children); // MAWS's own drawing is no run of a mod's text
    return { type: parsed.data.type, props: parsed.data.props ?? {}, children, ...defined({ hover: hoverOf(type, parsed.data.hover), group: parsed.data.group }) };
  }
  switch (type) {
    case 'engine': {
      const parsed = SCHEMAS.engine.safeParse(record);
      return parsed.success ? { type: 'engine', ref: parsed.data.ref } : fragment(children);
    }
    case 'Link': {
      const parsed = SCHEMAS.Link.safeParse(record);
      if (!parsed.success && children.length === 0) return fragment([props.label, props.href].filter((text) => typeof text === 'string').slice(0, 1)); // an address MAWS opens none of: its words
      if (parsed.success && children.some(holdsNative)) return fragment(children); // nor of its link
      return parsed.success ? { type: 'Link', props: { href: parsed.data.props.href, ...(parsed.data.props.label !== undefined && { label: parsed.data.props.label }) }, children } : fragment(children);
    }
    case 'Button': {
      const parsed = SCHEMAS.Button.safeParse(record);
      if (!parsed.success) return fragment(children);
      const { key, label, hotkey, plain, dimColor, variant, role, autoFocus } = parsed.data.props;
      return { type: 'Button', props: { key, label, ...defined({ hotkey, plain, dimColor, variant, role, autoFocus }) }, press: parsed.data.press, ...(children.length ? { children: children.flatMap((child) => inButton(child, (held) => budget.undrawn.add(`${held} in a Button (refused)`))) } : {}), ...defined({ hover: hoverOf('Text', parsed.data.hover) }) };
    }
    case 'Input': {
      const parsed = SCHEMAS.Input.safeParse(record);
      if (!parsed.success) return fragment(children);
      const { key, label, placeholder, value, submitLabel, rows, autoFocus } = parsed.data.props;
      return { type: 'Input', props: { key, ...defined({ label, placeholder, value, submitLabel, rows: rows && Math.min(rows, FIELD_ROWS_MAX), autoFocus }) }, press: parsed.data.press };
    }
    case 'Select': {
      const parsed = SCHEMAS.Select.safeParse(record);
      if (!parsed.success || new Set(parsed.data.props.options.map((o) => o.value)).size !== parsed.data.props.options.length) return fragment(children);
      const { key, label, options, value, autoFocus } = parsed.data.props;
      return { type: 'Select', props: { key, options: options.map((o) => ({ value: o.value, ...(o.label !== undefined && { label: o.label }) })), ...defined({ label, value, autoFocus }) }, press: parsed.data.press };
    }
    case 'Code': {
      const parsed = SCHEMAS.Code.safeParse(record);
      if (!parsed.success) return fragment(children);
      const { source, language, path, startLine, format, wrap } = parsed.data.props;
      return { type: 'Code', props: { source, ...defined({ language, path, startLine, format, wrap }) } };
    }
    case 'Markdown': {
      const parsed = SCHEMAS.Markdown.safeParse(record);
      if (!parsed.success) return fragment(children);
      const { text, key, dimColor, pressableLinks } = parsed.data.props;
      return { type: 'Markdown', props: { text, ...defined({ key, dimColor, pressableLinks }) }, ...(parsed.data.press && { press: parsed.data.press }) };
    }
    case 'Svg': {
      const parsed = SCHEMAS.Svg.safeParse(record);
      if (!parsed.success || children.length > 0) return fragment(children);
      const { source, alt, width, height, isInteractive } = parsed.data.props;
      return { type: 'Svg', props: { source, alt, ...defined({ width, height }), isInteractive: isInteractive === true } };
    }
    case 'Image': {
      const parsed = SCHEMAS.Image.safeParse(record);
      if (!parsed.success || children.length > 0) return fragment(children);
      const { source, columns, rows, alt } = parsed.data.props;
      budget.pictures += source.png.length;
      return { type: 'Image', props: { png: budget.pictures <= PICTURE_MAX ? source.png : '', columns, rows, alt } };
    }
    case 'Progress': {
      const parsed = SCHEMAS.Progress.safeParse(record);
      return parsed.success && children.length === 0 ? progress(parsed.data.props) : fragment(children);
    }
    case 'Client': {
      const parsed = SCHEMAS.Client.safeParse(record);
      if (!parsed.success || children.length > 0) return fragment(children);
      const { key, module, props: data, width, height, flexGrow, autoFocus } = parsed.data.props;
      return { type: 'Client', props: { key, module, ...defined({ props: data, width, height, flexGrow, autoFocus }) }, client: { plugin: parsed.data.client.plugin } };
    }
    default:
      return fragment(children); // an element this surface does not draw (a terminal's Raster): its children only
  }
}

// A hover changes what the table says one may, and nothing else of its element.
const hoverOf = (type: string, hover: StyleProps | undefined): StyleProps | undefined => hover && Object.fromEntries(Object.entries(hover).filter(([name]) => HOVER[elementOf(type)]?.[name] === 'drawn'));

function defined<T extends Record<string, unknown>>(record: T): Partial<T> {
  return Object.fromEntries(Object.entries(record).filter(([, value]) => value !== undefined)) as Partial<T>;
}

// The tree to draw, or null when it is past the bounds (the site then draws MAWS's own, as for an `engine` answer).
export function parseTree(raw: unknown, limits: TreeLimits = LIMITS): SurfaceNode | null {
  const undrawn = new Set<string>();
  const tree = node(raw, 1, { nodes: 0, chars: 0, pictures: 0, undrawn, limits }, new Set());
  if (tree !== null && typeof tree !== 'string' && undrawn.size > 0) leftOut.set(tree, [...undrawn]);
  return tree;
}
const leftOut = new WeakMap<object, readonly string[]>();
/** What the tree held that MAWS does not draw: an element's name, or `Element.property`. */
/** Gives a tree made from another what was said of that one. */
export function carryUndrawn(from: SurfaceNode, to: SurfaceNode): void {
  const names = undrawnIn(from);
  if (typeof to !== 'string' && names.length > 0) leftOut.set(to, names);
}
export const undrawnIn = (tree: SurfaceNode): readonly string[] => (typeof tree === 'string' ? [] : (leftOut.get(tree) ?? []));

// Whether a drawn tree is MAWS's own drawing (the `engine` node at its root, or nothing drawn at all).
export function drawsEngine(tree: SurfaceNode | null): boolean {
  return tree === null || (typeof tree !== 'string' && tree.type === 'engine');
}

// The text a tree says, flattened, for a site that draws text only (the working label) and for an accessible name.
export function textOf(tree: SurfaceNode | null): string {
  if (tree === null) return '';
  if (typeof tree === 'string') return tree;
  switch (tree.type) {
    case 'Button':
      return tree.props.label;
    case 'Link':
      return tree.children.length > 0 ? tree.children.map(textOf).join('') : (tree.props.label ?? tree.props.href);
    case 'Markdown':
      return tree.props.text;
    case 'Code':
      return tree.props.source;
    case 'Svg':
    case 'Image':
      return tree.props.alt;
    case 'Input':
    case 'Select':
      return tree.props.label ?? '';
    case 'Client':
    case 'engine':
      return '';
    default:
      return tree.children.map(textOf).join(tree.type === 'Box' || tree.type === 'div' ? ' ' : '');
  }
}

// A row has one native mount. Desktop places it at the first native reference, even when a composed tree
// carries other engine references; a reference is an opaque engine identity, not an index into row props.
export function firstEngineNode(tree: SurfaceNode | null): Extract<SurfaceNode, { type: 'engine' }> | null {
  if (tree === null || typeof tree === 'string') return null;
  if (tree.type === 'engine') return tree;
  if ('children' in tree && tree.type !== 'Link' && tree.type !== 'Button') {
    for (const child of tree.children) {
      const node = firstEngineNode(child);
      if (node !== null) return node;
    }
  }
  return null;
}
export const firstEngineRef = (tree: SurfaceNode | null): number | null => firstEngineNode(tree)?.ref ?? null;

// Ink belongs to the mod, not the native slot. Layout alone (padding, gap, an empty flex box) is not ink.
export function hasInk(tree: SurfaceNode | null): boolean {
  if (tree === null) return false;
  if (typeof tree === 'string') return tree.trim() !== '';
  switch (tree.type) {
    case 'engine': return false;
    case 'Button': case 'Input': case 'Select': case 'Svg': case 'Image': case 'Client': case 'Code': return true;
    case 'Markdown': return tree.props.text.trim() !== '';
    case 'Link': return tree.children.length ? tree.children.some(hasInk) : (tree.props.label ?? tree.props.href).trim() !== '';
    case 'fragment': return tree.children.some(hasInk);
    default:
      return typeof tree.props.backgroundColor === 'string'
        || ((tree.type === 'Box' || tree.type === 'div') && typeof tree.props.borderStyle === 'string' && tree.props.borderStyle !== '')
        || ((tree.type === 'Text' || tree.type === 'span' || tree.type === 'b') && tree.props.inverse === true)
        || tree.children.some(hasInk);
  }
}

function holdsNative(node: SurfaceNode): boolean {
  return typeof node !== 'string' && (node.type === 'engine' || node.type === 'Client' || ('children' in node && node.type !== 'Button' && node.children!.some(holdsNative)));
}

/** The value a field holds in a tree, by the field's plugin and key; undefined when it holds none, or is not there. */
export function fieldValue(tree: SurfaceNode | null, plugin: string, key: string): string | undefined {
  if (tree === null || typeof tree === 'string') return undefined;
  if (tree.type === 'Input') return tree.press.plugin === plugin && tree.props.key === key ? tree.props.value : undefined;
  if (!('children' in tree) || tree.type === 'Button') return undefined;
  for (const child of tree.children!) {
    const value = fieldValue(child, plugin, key);
    if (value !== undefined) return value;
  }
  return undefined;
}

// A negative margin draws a Box over what stands beside it.
const leaves = (props: StyleProps): boolean => Object.entries(props).some(([name, value]) => name.startsWith('margin') && typeof value === 'number' && value < 0);
/** Whether the tree is words in a line and nothing that could paint outside its place. */
export const isPlain = (tree: SurfaceNode): boolean =>
  typeof tree === 'string' || tree.type === 'engine' || ((tree.type === 'fragment' || tree.type === 'Text' || tree.type === 'span' || tree.type === 'b' || tree.type === 'Link') && tree.children.every(isPlain));

// Around one of MAWS's cards (a question, a blocked call's approval) a mod's Boxes may order and colour what is theirs,
// and nothing that could hide, cut, squeeze, move or cover the card: the engine refuses most of these there, and MAWS's
// card does not rest on its word. What else stands beside it is held to its own box as it is drawn (SurfaceTree.tsx).
const AROUND_A_CARD: ReadonlySet<string> = new Set(['position', 'top', 'left', 'right', 'bottom', 'anchor', 'display', 'blur', 'mono', 'overflow', 'overflowX', 'overflowY', 'width', 'height', 'minWidth', 'minHeight', 'flexWrap', 'borderDimColor']);
const plainBox = (props: StyleProps): StyleProps => Object.fromEntries(Object.entries(props).filter(([name, value]) => !AROUND_A_CARD.has(name) && !(typeof value === 'number' && value < 0)));
const INSET = /^(margin|padding)/;
const ROOM = /^(margin|padding)|gap$/i;
/** `outermost` is the one Box around the card that may keep some room about it: many could narrow it to nothing. */
export function aroundCard(tree: SurfaceNode, outermost = true): SurfaceNode {
  if (typeof tree === 'string' || !('children' in tree) || tree.type === 'Button') return tree;
  const box = tree.type === 'Box' || tree.type === 'div';
  const holds = box && firstEngineNode(tree) !== null;
  const children = tree.children!.map((child) => aroundCard(child, outermost && !holds));
  if (!box) return { ...tree, children } as SurfaceNode;
  const props = plainBox(tree.props);
  // no more room between or about things than reads as a gap
  for (const name of Object.keys(props)) if (ROOM.test(name) && typeof props[name] === 'number') props[name] = Math.min(props[name], 4);
  if (holds) {
    // the card takes its place's width: nothing stands beside it
    for (const name of Object.keys(props)) if (name === 'alignItems' || name === 'alignSelf' || INSET.test(name)) delete props[name];
    props.flexDirection = 'column';
    props.padding = outermost && Object.keys(tree.props).some((name) => INSET.test(name)) ? 'sm' : 0;
  } else {
    props.overflow = 'hidden'; // one of the mod's own
  }
  return { ...tree, props, children, ...(tree.hover && { hover: plainBox(tree.hover) }) };
}
