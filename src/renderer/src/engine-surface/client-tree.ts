// The tree a mod's own live drawing answers (U5 of the mod client repair), before MAWS draws it: the table of a surface
// module (the engine's types, `ClientElements`; its runtime, 2.1.337 cli.pretty.js:216443) and nothing beyond it. It comes
// from the frame, where the mod's code can make it say anything, so it is stricter than ./tree.ts, which draws around
// what it does not know: an element out of the table (MAWS's own drawing, a Client in a Client, a picture), a control with
// no handler of the frame's own, or a tree past the engine's bounds, and the whole is refused. No press, plugin or hover
// group is taken from it: a control carries the frame's number for its handler, under the plugin MAWS knows.
import { parseTree, type SurfaceNode } from './tree';

const TABLE: ReadonlySet<string> = new Set(['Box', 'Text', 'Button', 'Input', 'Select', 'Link', 'Code', 'Markdown', 'Svg']);
const CONTROLS: ReadonlySet<string> = new Set(['Button', 'Input', 'Select']);
// The engine's bounds on a surface module's tree; the characters are its text's, props and all.
export const CLIENT_LIMITS = { nodes: 20_000, depth: 32, chars: 100_000 };

type Raw = Record<string, unknown>;
const isRecord = (value: unknown): value is Raw => typeof value === 'object' && value !== null && !Array.isArray(value);

export interface ClientTree {
  tree: SurfaceNode;
  handles: number[]; // the frame's handlers it carries
}

/** The tree to draw, and its handlers; null for one MAWS does not draw. */
export function parseClientTree(text: string, plugin: string): ClientTree | null {
  if (text.length > CLIENT_LIMITS.chars) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  const handles: number[] = [];
  let nodes = 0;
  const clean = (node: unknown, depth: number): unknown => {
    nodes += 1;
    if (nodes > CLIENT_LIMITS.nodes || depth > CLIENT_LIMITS.depth) throw new Refused();
    if (typeof node === 'string') return node;
    if (!isRecord(node) || typeof node.type !== 'string' || !TABLE.has(node.type)) throw new Refused();
    const { type, props, hover, held, children } = node;
    const out: Raw = { type, ...(isRecord(props) && { props }) };
    if (isRecord(hover)) Object.assign(out, { hover, group: { plugin } });
    if (CONTROLS.has(type)) {
      if (!Number.isSafeInteger(held)) throw new Refused();
      handles.push(held as number);
      out.press = { plugin, handle: held };
    }
    if (Array.isArray(children)) out.children = children.map((child) => clean(child, depth + 1));
    return out;
  };
  try {
    const tree = parseTree(clean(raw, 1), LIMITS);
    return tree === null ? null : { tree, handles };
  } catch (error) {
    if (error instanceof Refused) return null;
    throw error;
  }
}
class Refused extends Error {}
// ./tree.ts stops at its bounds, where these are what may still be drawn; it counts a fragment's worth more of characters
const LIMITS = { nodes: CLIENT_LIMITS.nodes + 1, depth: CLIENT_LIMITS.depth + 1, chars: CLIENT_LIMITS.chars * 2 };
