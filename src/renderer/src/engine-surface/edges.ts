// Where a mod's own drawing, and not MAWS's inside it, is what stands at the top or the foot of a transcript row (mod
// client repair, U4). MAWS's own rows hold the room that keeps them apart and the answer's actions stand up in it
// (transcript.css); a mod's line has none, so the row gives it the same.
import { firstEngineNode, hasInk, type StyleProps, type SurfaceNode } from './tree';

type Side = 'head' | 'foot';

const flat = (nodes: readonly SurfaceNode[]): SurfaceNode[] => nodes.flatMap((node) => (typeof node !== 'string' && node.type === 'fragment' ? flat(node.children) : [node]));

// Whether MAWS's own drawing is the last thing of the tree at that side, with nothing of the mod's beside or beyond it.
function nativeAt(tree: SurfaceNode, native: SurfaceNode, side: Side): boolean {
  if (tree === native) return true;
  if (typeof tree === 'string' || (tree.type !== 'Box' && tree.type !== 'div' && tree.type !== 'fragment')) return false;
  const props: StyleProps = tree.type === 'fragment' ? {} : tree.props;
  if (props.borderStyle !== undefined || props.backgroundColor !== undefined) return false;
  const standing = flat(tree.children).filter((child) => {
    if (firstEngineNode(child) === native) return true;
    if (!hasInk(child)) return false;
    // one placed over the drawing takes no room; at its foot it stands where the actions would
    const over = typeof child !== 'string' && child.type === 'Box' && child.props.position === 'absolute';
    return !over || (side === 'foot' && child.props.bottom !== undefined);
  });
  const { flexDirection } = props;
  const column = flexDirection === 'column' || flexDirection === 'column-reverse';
  if (!column && standing.length > 1) return false;
  const end = standing.at((side === 'foot') === (flexDirection !== 'column-reverse') ? -1 : 0);
  return end !== undefined && nativeAt(end, native, side);
}

/** The attributes of a drawn row's mount, which transcript.css reads; none for a drawing that shows nothing of the mod's. */
export function modEdges(tree: SurfaceNode | null): { 'data-mod-head'?: ''; 'data-mod-foot'?: '' } {
  if (tree === null || !hasInk(tree)) return {};
  const native = firstEngineNode(tree);
  const own = (side: Side) => native === null || !nativeAt(tree, native, side);
  return { ...(own('head') && { 'data-mod-head': '' as const }), ...(own('foot') && { 'data-mod-foot': '' as const }) };
}
