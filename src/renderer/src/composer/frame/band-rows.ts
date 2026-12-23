// Whose row is whose in the band above the message box, and which the person hid (the mod client repair, U4). The engine
// answers one drawing for the whole band, a row to each mod, already in the order and with the omissions its mods asked
// for (`AbovePromptList`, which it raises itself); it names no row's mod, so that is read off what the row holds: a control,
// a hover group or a Client names its mod, and a row that names none is owed to the mods left over. What the person hides
// is hidden here alone, for every session, and stays so over a restart: the mod runs on and is told nothing.
import { create } from 'zustand';
import type { SiteAnswer, SurfaceNode } from '../../engine-surface';
import { askedAt, noteAsked } from '../../engine-surface/order';

const STORED = 'maws.band-hidden';
function stored(): readonly string[] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(STORED) ?? '[]');
    return Array.isArray(kept) ? kept.filter((name) => typeof name === 'string') : [];
  } catch {
    return [];
  }
}
export const useHiddenRows = create<{ mods: readonly string[] }>()(() => ({ mods: stored() }));
export function hideRows(mods: readonly string[], hide: boolean): void {
  const rest = useHiddenRows.getState().mods.filter((mod) => !mods.includes(mod));
  const next = hide ? [...rest, ...mods] : rest;
  useHiddenRows.setState({ mods: next });
  try {
    localStorage.setItem(STORED, JSON.stringify(next));
  } catch {
    // kept for this window alone
  }
}

function modOf(node: SurfaceNode): string | null {
  if (typeof node === 'string') return null;
  if ('press' in node && node.press) return node.press.plugin;
  if ('group' in node && node.group) return node.group.plugin;
  if ('client' in node) return node.client.plugin;
  for (const child of 'children' in node ? (node.children ?? []) : []) {
    const mod = modOf(child);
    if (mod !== null) return mod;
  }
  return null;
}

export interface BandRow {
  node: SurfaceNode;
  mods: readonly string[]; // whose it is, or may be
}
export function bandRows({ tree, drawnBy = [] }: Pick<SiteAnswer, 'tree' | 'drawnBy'>): BandRow[] {
  if (tree === null) return [];
  // what the engine puts rows in is a column with nothing else said of it (2.1.337 cli.pretty.js:215666)
  const column = typeof tree !== 'string' && tree.type === 'Box' && tree.props.flexDirection === 'column' && Object.keys(tree.props).length === 1 && drawnBy.length > 1;
  const rows = column ? tree.children : [tree];
  const named = rows.map(modOf);
  const rest = drawnBy.filter((mod) => !named.includes(mod));
  return rows.map((node, index) => ({ node, mods: named[index] === null ? rest : [named[index]!] }));
}

/** The band without the rows of `hidden` mods: null where none is left. */
export function shownBand(answer: SiteAnswer, hidden: readonly string[]): SurfaceNode | null {
  const rows = bandRows(answer);
  const shown = rows.filter(({ mods }) => mods.length === 0 || !mods.every((mod) => hidden.includes(mod)));
  if (shown.length === rows.length) return answer.tree;
  if (shown.length === 0) return null;
  const tree: SurfaceNode = { type: 'Box', props: { flexDirection: 'column' }, children: shown.map(({ node }) => node) };
  const asked = askedAt(answer.tree!);
  if (asked !== undefined) noteAsked(tree, asked);
  return tree;
}
