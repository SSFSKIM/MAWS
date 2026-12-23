// A task's number (`t164`) in the assistant's words, drawn as a link that opens the task on this machine's Tasks page.
// Presentation only: the text, what is copied and what find reads are as they were.
//
// Two steps, so the board never makes a Markdown text parse again. A rehype stage, the last of the pipeline (after the
// sanitizer and any decoration), puts each number that stands as a word of its own in a `task-mention` element, by the
// text alone. The component that draws the element asks the board whether the task exists, and hears it: one span at all
// times, whose attributes alone make it a link, so its text node, a selection over it and find's marks stand when the
// board is read later. A `[..](..)` cannot name a task: no address scheme is added.
//
// `TaskMentions` marks whose words are read: the rows of an assistant's text and of its messages (rows/Row.tsx). Any
// other Markdown, the person's own words and find's off-screen drawing among them, has no stage and no element.
import { createContext, useContext, useSyncExternalStore, type MouseEvent, type ReactNode } from 'react';
import type { Element, Parents, Root, Text } from 'hast';
import type { AppSessionId } from '@shared/graph/ids';
import { TASKS } from '../../../task-board-app/copy';
import { Tip } from '../../../ui/tip';
import { NO_ACTIONS, useActions, useRowSession } from '../context';
import { activateOnKey, endsSelection } from './Link';

/** The board the numbers are read against. */
export interface BoardTasks {
  titleOf(task: string, session: AppSessionId | null): string | null; // the title of the task `session` means by the number; null where it means none
  subscribe(listener: () => void): () => void; // the board was read; it is kept read while anyone listens
}

const NO_BOARD: BoardTasks = { titleOf: () => null, subscribe: () => () => {} };
let board = NO_BOARD;
/** The window's entry gives its board as it loads, before anything is drawn; a page with none (the desk) keeps every number text. */
export function linkBoardTasks(tasks: BoardTasks | null): void {
  board = tasks ?? NO_BOARD;
}

const MentionsContext = createContext(false);
/** What is under it is the assistant's words. */
export const TaskMentions = ({ children }: { children: ReactNode }) => <MentionsContext.Provider value={true}>{children}</MentionsContext.Provider>;
export const useTaskMentions = (): boolean => useContext(MentionsContext);

export const TASK_MENTION = 'task-mention';

// A number as a word of its own: no Latin letter, digit or underscore touches it (a Korean particle may: `t164를`), nor
// what would make it part of a path, a file name, an address, an option or a longer name; a sentence's own punctuation may
const TOKEN = /(?<![\p{Script=Latin}\p{N}_/\\.:#@$%&=+~-])t[1-9][0-9]*(?![\p{Script=Latin}\p{N}_/\\@$%&=+~-]|[.:#?][\p{Script=Latin}\p{N}_])/gu;
const LITERAL = new Set(['a', 'code', 'pre']); // a link's own words, and code (a formula stands as code here)
const INLINE = new Set([...LITERAL, 'strong', 'em', 'del', 'span', 'sub', 'sup']); // what does not end a word: `**t164**.md` is one

export function rehypeTaskMentions() {
  return (tree: Root, file: { value: unknown }) => {
    if (!/t[1-9]/.test(String(file.value))) return;
    // The text as it is read, a break at each block's edge, and where each text node that may hold a number stands in it
    let words = '';
    const texts: { node: Text; parent: Parents; at: number }[] = [];
    const read = (parent: Parents, literal: boolean) => {
      for (const child of parent.children) {
        if (child.type === 'text') {
          if (!literal) texts.push({ node: child, parent, at: words.length });
          words += child.value;
        } else if (child.type === 'element') {
          const edge = INLINE.has(child.tagName) ? '' : '\n';
          words += edge;
          read(child, literal || LITERAL.has(child.tagName));
          words += edge;
        }
      }
    };
    read(tree, false);
    const found = [...words.matchAll(TOKEN)].map((match) => ({ task: match[0], at: match.index }));
    if (found.length === 0) return;
    for (const { node, parent, at } of texts) {
      const inside = found.filter((one) => one.at >= at && one.at + one.task.length <= at + node.value.length);
      if (inside.length === 0) continue;
      const parts: (Text | Element)[] = [];
      let from = 0;
      const text = (to: number) => void (to > from && parts.push({ type: 'text', value: node.value.slice(from, to) }));
      for (const one of inside) {
        text(one.at - at);
        parts.push({ type: 'element', tagName: TASK_MENTION, properties: { task: one.task }, children: [{ type: 'text', value: one.task }] });
        from = one.at - at + one.task.length;
      }
      text(node.value.length);
      (parent.children as (Text | Element)[]).splice((parent.children as unknown[]).indexOf(node), 1, ...parts);
    }
  };
}
// Streamdown keeps a processor by its plugins' names, which a minifier may change (parse-cache.ts)
Object.defineProperty(rehypeTaskMentions, 'name', { value: 'rehypeTaskMentions' });

const subscribe = (listener: () => void) => board.subscribe(listener);

export function TaskMention({ task = '', children }: { task?: string; children?: ReactNode }) {
  const session = useRowSession();
  const { openTaskBoard } = useActions();
  const held = useSyncExternalStore(subscribe, () => board.titleOf(task, session));
  const title = openTaskBoard === NO_ACTIONS.openTaskBoard ? null : held;
  const link = title !== null && {
    role: 'link',
    tabIndex: 0,
    className: 'transcript-inline-link',
    'data-chip': 'task',
    'aria-label': TASKS.mentionName(task, title),
    onClick: (event: MouseEvent<HTMLElement>) => {
      if (!endsSelection(event.nativeEvent, event.currentTarget)) openTaskBoard(task);
    },
    onKeyDown: activateOnKey,
  };
  return <Tip content={title}><span {...link}>{children}</span></Tip>;
}
