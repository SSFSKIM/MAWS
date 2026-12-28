// The keyboard over the sidebar's lists (§5.1; docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md, "The
// sidebar"): the headings and rows on screen in one order, and what a key does to them. One item is the tab stop;
// ArrowUp and ArrowDown move over headings and rows alike, Home and End go to the ends; ArrowRight opens a heading or
// steps into its first item, ArrowLeft closes it or steps out of a row to its parent; Enter and Space toggle a heading
// and press "Show more". A session row answers Enter and Space, and its acts' keys, itself (`RowShell.tsx`).
import { createContext, useContext } from 'react';
import { createStore, useStore, type StoreApi } from 'zustand';
import type { AppSessionId } from '@shared/graph/ids';
import type { ProjectKey } from './derive';
import type { AttentionFold, ProjectFold } from './view';

export type TreeNode =
  | { id: string; kind: 'row'; session: AppSessionId; parent: string; expanded?: boolean } // `expanded`: it leads a team
  | { id: string; kind: 'head'; expanded: boolean; parent: string | null } // one of the four lists, a project, or a list folded inside either
  | { id: string; kind: 'more'; parent: string | null };

export const sessionNodeId = (appSessionId: AppSessionId) => `s:${appSessionId}`;
// In the opened team of a lead, whose member can have a row of its own beside it
export const memberNodeId = (lead: AppSessionId, member: AppSessionId) => `t:${lead}|${member}`;
/** The session an item is; null for one that is none. */
export const sessionOfNode = (id: string | null | undefined): AppSessionId | null =>
  id?.startsWith('s:') === true ? (id.slice(2) as AppSessionId) : id?.startsWith('t:') === true ? (id.slice(id.indexOf('|') + 1) as AppSessionId) : null;
export const projectNodeId = (key: ProjectKey) => `p:${key}`;
export const listNodeId = (list: AttentionFold) => `list:${list}`;
export const foldNodeId = (fold: ProjectFold) => `fold:${fold}`; // one project is open at a time
export const moreNodeId = (list: string) => `more:${list}`;
export const MORE_PROJECTS = 'more-projects';
export const ARCHIVED = 'archived';

export type TreeCommand = { kind: 'focus' | 'toggle' | 'more'; id: string };

export function treeCommand(nodes: readonly TreeNode[], id: string, key: string): TreeCommand | null {
  const index = nodes.findIndex((node) => node.id === id);
  if (index === -1) return null;
  const node = nodes[index];
  const focus = (at: number): TreeCommand | null => (nodes[at] ? { kind: 'focus', id: nodes[at].id } : null);
  switch (key) {
    case 'ArrowDown':
      return focus(index + 1);
    case 'ArrowUp':
      return focus(index - 1);
    case 'Home':
      return focus(0);
    case 'End':
      return focus(nodes.length - 1);
    case 'ArrowRight':
      if (node.kind === 'more' || node.expanded === undefined) return null;
      if (!node.expanded) return { kind: 'toggle', id };
      return nodes[index + 1]?.parent === id ? focus(index + 1) : null; // an open one can hold nothing
    case 'ArrowLeft':
      if (node.kind !== 'more' && node.expanded === true) return { kind: 'toggle', id };
      return node.parent === null ? null : { kind: 'focus', id: node.parent };
    case 'Enter':
    case ' ':
      return node.kind === 'row' ? null : { kind: node.kind === 'head' ? 'toggle' : 'more', id };
    default:
      return null;
  }
}

/**
 * Where the keyboard goes when the item it was on has left its place: the next row of the same list, else the one before
 * it there, else what follows, else what precedes. `before`, the items as they were; null with nothing left.
 */
export function neighbourOf(before: readonly TreeNode[], now: readonly TreeNode[], id: string): string | null {
  const at = before.findIndex((node) => node.id === id);
  if (at === -1) return null;
  const still = new Set(now.map((node) => node.id));
  const near = (from: readonly TreeNode[]) => from.filter((node) => node.id !== id && still.has(node.id));
  const [after, ahead] = [near(before.slice(at + 1)), near(before.slice(0, at)).reverse()];
  const beside = (list: TreeNode[]) => list.find((node) => node.kind === 'row' && node.parent === before[at].parent);
  return (beside(after) ?? beside(ahead) ?? after[0] ?? ahead[0] ?? null)?.id ?? null;
}

/** Whether an item is where it was: a row whose session gains its record is drawn anew, in the same place. */
export function standsWhere(before: readonly TreeNode[], now: readonly TreeNode[], id: string): boolean {
  const was = before.find((node) => node.id === id);
  return was !== undefined && now.some((node) => node.id === id && node.parent === was.parent);
}

// What a row reads of the list it is in, each by its own selector: the keyboard moving renders the two rows it moves
// between and no other.
export interface TreeMarks {
  tabStop: string | null;
  selected: AppSessionId | null;
  menuFor: AppSessionId | null; // the row whose context menu is open
}
export interface TreeContextValue {
  marks: StoreApi<TreeMarks>;
  onFocusItem(id: string): void;
  onPick(id: AppSessionId): void; // a listed row selected with no opener for its lane
  stay(id: AppSessionId): void; // acted on from the keyboard: the row stays in its place until it is left
  onLeave(id: AppSessionId): void; // the pointer left the row
  onTeam(lead: AppSessionId, open: boolean): void;
  onDrag(id: AppSessionId | null): void;
}
export const createTreeMarks = () => createStore<TreeMarks>(() => ({ tabStop: null, selected: null, menuFor: null }));
const nothing = () => {};
export const TreeContext = createContext<TreeContextValue>({ marks: createTreeMarks(), onFocusItem: nothing, onPick: nothing, stay: nothing, onLeave: nothing, onTeam: nothing, onDrag: nothing });
export const useTree = () => useContext(TreeContext);
export const useTreeMark = <T,>(select: (marks: TreeMarks) => T): T => useStore(useTree().marks, select);
