// The rows a session's mods add to a right-click's menu (the `ContextMenu` site; mod client repair, U4): each Button a row
// of its words, the dim ones the line under them, and each `https:` Link a row that opens it, as Claude Desktop reads
// the same drawing. The rest of the drawing is left out.
import type { Press, SurfaceNode } from '../../../engine-surface/tree';

export type ModMenuRow =
  | { kind: 'press'; id: string; key: string; press: Press; label: string; detail: string | null }
  | { kind: 'link'; id: string; href: string; label: string };

export const MOD_ROWS_MAX = 50;

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();
// A Button's words, the dim ones apart
function split(nodes: readonly SurfaceNode[], dim: boolean, out: { plain: string; dim: string }): void {
  for (const node of nodes) {
    if (typeof node === 'string') out[dim ? 'dim' : 'plain'] += node;
    else if ('children' in node && node.children !== undefined) {
      split(node.children, dim || (node.type === 'Text' && node.props.dimColor === true), out);
      if (node.type === 'Box' || node.type === 'div') out[dim ? 'dim' : 'plain'] += ' '; // a card's lines
    }
  }
}

export function modMenuRows(tree: SurfaceNode | null): ModMenuRow[] {
  const rows: ModMenuRow[] = [];
  const walk = (node: SurfaceNode): void => {
    if (typeof node === 'string') return;
    if (node.type === 'Button') {
      const words = { plain: '', dim: '' };
      split(node.children ?? [], false, words);
      const label = oneLine(words.plain) || oneLine(node.props.label);
      const detail = oneLine(words.plain) === '' ? '' : oneLine(words.dim);
      if (label !== '') rows.push({ kind: 'press', id: `${node.press.plugin}\u0000${node.props.key}`, key: node.props.key, press: node.press, label, detail: detail || null });
    } else if (node.type === 'Link') {
      const words = { plain: '', dim: '' };
      split(node.children, false, words);
      const label = oneLine(words.plain + words.dim) || oneLine(node.props.label ?? '') || node.props.href;
      if (/^https:/i.test(node.props.href)) rows.push({ kind: 'link', id: `link\u0000${rows.length}`, href: node.props.href, label });
    } else if ('children' in node) node.children.forEach(walk);
  };
  if (tree !== null) walk(tree);
  return rows.slice(0, MOD_ROWS_MAX);
}

/** One name for one thing right-clicked, so a session at rest finds the rows its mods last gave for it. */
export function menuInstance(props: unknown): string {
  const text = JSON.stringify(props);
  let [a, b] = [0xdeadbeef, 0x41c6ce57];
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  return `menu:${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`;
}
