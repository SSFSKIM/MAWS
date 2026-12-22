// How the band above the message box lays out what a mod drew in it, as Claude Desktop does: where a row's words come
// first and Buttons end it, the words stand left and the Buttons at the band's right edge, under the words where both do
// not fit; a column whose last line is such Buttons likewise, and a dismiss always at the far end. The band frames its
// rows, so a mod's own plain grey frame goes. Only Boxes that say no more than a layout are taken apart: any other look
// or size the mod gave one stands. The Buttons and fields themselves are the mod's nodes as they came, so what they send,
// their hotkeys and their keys are too.
import type { SiteAnswer, SurfaceNode } from '../../engine-surface';
import { askedAt, noteAsked } from '../../engine-surface/order';
import { carryUndrawn, firstEngineNode, hasInk, type StyleProps } from '../../engine-surface/tree';
import { bandRows } from './band-rows';

type Box = Extract<SurfaceNode, { type: 'Box' | 'Text' | 'div' | 'span' | 'b' }> & { type: 'Box' };
type Button = Extract<SurfaceNode, { type: 'Button' }>;

const MARGINS = ['margin', 'marginX', 'marginY', 'marginTop', 'marginBottom', 'marginLeft', 'marginRight'];
const LAYOUT = new Set([...MARGINS, 'key', 'flexDirection', 'flexWrap', 'alignItems', 'justifyContent', 'gap', 'columnGap', 'rowGap']);
const box = (props: StyleProps, children: SurfaceNode[]): SurfaceNode => ({ type: 'Box', props, children });
const isBlank = (node: SurfaceNode): boolean => typeof node === 'string' && node.trim() === '';
const says = (node: Box): SurfaceNode[] => node.children.filter((child) => !isBlank(child));

const isLayout = (node: SurfaceNode): node is Box => typeof node !== 'string' && node.type === 'Box' && node.hover === undefined && Object.keys(node.props).every((name) => LAYOUT.has(name));
// a Button that holds a card of its own is content, not a control beside it
const isControl = (node: SurfaceNode): node is Button => typeof node !== 'string' && node.type === 'Button' && (!node.children?.length || node.props.role === 'dismiss');
const isDismiss = (node: SurfaceNode): boolean => isControl(node) && node.props.role === 'dismiss';
const isWords = (node: SurfaceNode): boolean =>
  typeof node === 'string' || node.type === 'Text' || node.type === 'Markdown' || node.type === 'Link' || ((node.type === 'Box' || node.type === 'fragment') && node.children.every(isWords));

// What a person types or picks in is kept by its element, which React keeps only under the same parents
const holdsField = (node: SurfaceNode): boolean =>
  typeof node !== 'string' && (node.type === 'Input' || node.type === 'Select' || node.type === 'Client' || ('children' in node && node.type !== 'Button' && node.children!.some(holdsField)));

/** What stands in Boxes that hold it alone and add no more than a margin. */
function within(node: SurfaceNode): SurfaceNode {
  if (!isLayout(node) || !Object.keys(node.props).every((name) => MARGINS.includes(name))) return node;
  const [only, ...rest] = says(node);
  return only === undefined || rest.length > 0 ? node : within(only);
}

/** A column's last line as controls: Buttons, and any words after them; null for any other. */
function controlsOf(node: SurfaceNode): SurfaceNode[] | null {
  const line = within(node);
  if (isControl(line)) return [line];
  if (!isLayout(line) || (line.props.flexDirection ?? 'row') !== 'row') return null;
  const items = says(line).map(within);
  const words = items.findIndex((item) => !isControl(item));
  if (items.length === 0 || words === 0) return null;
  return words === -1 || items.slice(words).every((item) => typeof item !== 'string' && item.type === 'Text') ? items : null;
}

// One mod's controls beside its own words: where another mod's drawing is among them they are not of one row
const ofOneMod = (controls: readonly SurfaceNode[]): boolean => new Set(controls.filter(isControl).map((control) => control.press.plugin)).size === 1;

// A row's own name and its margins to the sides; the room above and under it is the band's
const outside = (row: Box): StyleProps => Object.fromEntries(Object.entries(row.props).filter(([name]) => name === 'key' || name === 'marginX' || name === 'marginLeft' || name === 'marginRight'));

/**
 * The words left, the controls at the right edge, in the same Boxes with a dismiss and without one, so a Button keeps the
 * keyboard as one comes. `aligned` is how the mod aligned its row, if it did; `line` names the Box the controls stood in.
 */
function apart(row: Box, words: SurfaceNode, controls: readonly SurfaceNode[], aligned: StyleProps, line?: StyleProps[string]): SurfaceNode {
  const dismiss = controls.find(isDismiss);
  const rest = controls.filter((control) => control !== dismiss);
  const flow: StyleProps = { flexWrap: 'wrap', gap: 'sm', ...aligned };
  const parts = [words, ...(rest.length === 0 ? [] : [box({ ...(line !== undefined && { key: line }), ...flow }, rest)])];
  return { ...row, props: { ...outside(row), columnGap: 'sm', alignItems: 'flex-start' }, children: [box({ flexGrow: 1, ...flow }, parts), ...(dismiss === undefined ? [] : [dismiss])] };
}

const keyOf = (node: SurfaceNode) => (isLayout(node) ? node.props.key : undefined);

function shapedLayout(node: SurfaceNode): SurfaceNode {
  if (!isLayout(node)) return node;
  const { flexDirection = 'row', justifyContent, alignItems, columnGap, gap } = node.props;
  if (flexDirection === 'column') {
    const items = says(node);
    const controls = items.length < 2 ? null : controlsOf(items.at(-1)!);
    if (controls === null || !ofOneMod(controls) || !items.slice(0, -1).every(isWords)) return node;
    const props = Object.fromEntries(Object.entries(node.props).filter(([name]) => name !== 'key' && !MARGINS.includes(name)));
    const words = box({ ...props, flexGrow: 1 }, items.slice(0, -1));
    return apart(node, words, controls, { alignItems: items.length === 2 ? 'center' : 'flex-start' }, keyOf(within(items.at(-1)!)));
  }
  if (flexDirection !== 'row') return node;
  const items = node.children.map(within);
  const first = items.findIndex(isControl);
  const controls = items.slice(first).filter((item) => !isBlank(item));
  if (first === -1 || !controls.every(isControl) || !ofOneMod(controls) || items.slice(0, first).every(isBlank)) return node;
  const space = columnGap ?? gap ?? (justifyContent === 'space-between' ? 'sm' : undefined);
  const aligned: StyleProps = alignItems === undefined ? {} : { alignItems };
  // a field's row stays the one Box it is without its Buttons, which may come and go as the person types
  if (items.slice(0, first).some(holdsField)) {
    return { ...node, props: { ...outside(node), flexWrap: 'wrap', gap: space ?? 'sm', ...aligned }, children: [...node.children.slice(0, first), box({ flexGrow: 1 }, []), ...node.children.slice(first)] };
  }
  return apart(node, box({ flexGrow: 1, flexWrap: 'wrap', ...(space !== undefined && { columnGap: space }), ...aligned }, node.children.slice(0, first)), controls, aligned);
}

// A frame the mod drew in the colour a frame has by itself, round nothing it filled or lights
function unframed(node: SurfaceNode): SurfaceNode {
  if (typeof node === 'string' || node.type !== 'Box' || node.hover !== undefined) return node;
  const { borderStyle, borderColor = 'gray', backgroundColor } = node.props;
  if (borderStyle === undefined || borderStyle === 'quote' || backgroundColor !== undefined || !/^gr[ae]y$/.test(String(borderColor))) return node;
  return { ...node, props: Object.fromEntries(Object.entries(node.props).filter(([name]) => !/^(border|padding)/.test(name))) };
}

/** One mod's row as the band lays it out; the row itself where there is nothing to lay out. */
export function shapedRow(row: SurfaceNode): SurfaceNode {
  const plain = unframed(row);
  const inner = within(plain);
  const shaped = shapedLayout(inner);
  return shaped === inner ? plain : shaped;
}

/** What `shownBand` left of a band's drawing, each mod's row laid out and the rows kept apart. */
export function shapedBand({ drawnBy }: Pick<SiteAnswer, 'drawnBy'>, tree: SurfaceNode | null): SurfaceNode | null {
  if (tree === null) return null;
  const rows = bandRows({ tree, drawnBy }).map(({ node }) => node);
  const alone = rows.length === 1 && rows[0] === tree;
  // a row with nothing in it keeps its place among them, so the rows after it keep their fields, and takes no room
  const drawn = rows.map((row) => (alone || hasInk(row) || firstEngineNode(row) !== null ? shapedRow(row) : box({ display: 'none' }, [])));
  const shaped = alone ? drawn[0]! : box({ flexDirection: 'column', gap: 'sm' }, drawn);
  const asked = askedAt(tree);
  if (shaped !== tree) {
    if (asked !== undefined) noteAsked(shaped, asked);
    carryUndrawn(tree, shaped);
  }
  return shaped;
}
