// What a mod draws at a command's row in the slash menu (`CommandRow`; the mod client repair, U4): words on the row's one
// line, before the command's plain name, which always stays, and whose they are at the row's end. The menu waits for none
// of it: the rows are drawn, matched and chosen by the plain name, and a drawing joins the row it is for.
import { useEffect, useMemo, useRef } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import { drawnTree, SurfaceTree, useSurfaceLive, type SiteAnswer, type SurfaceNode } from '../../engine-surface';
import { answerAt, retainSite, setSiteProps, useSurfaceAnswers, type SiteAddress } from '../../engine-surface/registry';
import { useSurfaceHooked } from '../../engine-surface/site';
import { ipc } from '../../ipc/client';

const NO_PROPS = {}; // the engine fills in the command by the instance's name
const addressOf = (appSessionId: AppSessionId, name: string): SiteAddress => ({ appSessionId, component: 'CommandRow', instanceId: `site:command-row:${name}` });

/**
 * The mods' drawings of the commands `names`, in their order. A row of no command is asked first, whose answer says whether
 * a mod draws there at all; a command once asked is held while the menu is open, so filtering the list asks for it once.
 */
export function useCommandDrawings(appSessionId: AppSessionId | null, names: readonly string[], client: MawsBridge = ipc): readonly (SiteAnswer | undefined)[] {
  const live = useSurfaceLive(appSessionId);
  const hooked = useSurfaceHooked(appSessionId, 'CommandRow') === true;
  const held = useRef(new Map<string, () => void>());
  useEffect(() => {
    const asked = held.current;
    return () => {
      for (const release of asked.values()) release();
      asked.clear();
    };
  }, [appSessionId, live, client]);
  useEffect(() => {
    if (!live || appSessionId === null) return;
    for (const name of hooked ? ['', ...names] : ['']) {
      if (held.current.has(name)) continue;
      const address = addressOf(appSessionId, name);
      held.current.set(name, retainSite(client, address));
      setSiteProps(address, NO_PROPS);
    }
  }, [appSessionId, live, hooked, names, client]);
  return useSurfaceAnswers(useShallow((s) => (appSessionId === null ? [] : names.map((name) => answerAt(s, addressOf(appSessionId, name), NO_PROPS)))));
}

const SIZED = new Set(['size', 'wrap', 'maxLines']); // what would change the row's one line
const STYLED = new Set(['Box', 'Text', 'div', 'span', 'b']);
// A row is one line of words: a Box's children run on along it, and a picture, a control or a frame has no place there.
function wordsOf(node: SurfaceNode): SurfaceNode[] {
  if (typeof node === 'string') return [node.replace(/\s+/g, ' ')];
  if (node.type === 'fragment') return node.children.flatMap(wordsOf);
  if (!STYLED.has(node.type) || !('children' in node) || !('props' in node)) return [];
  const children = node.children!.flatMap(wordsOf);
  if (node.type === 'Box' || node.type === 'div') return children;
  const props = Object.fromEntries(Object.entries(node.props as Record<string, string | number | boolean>).filter(([name]) => !SIZED.has(name)));
  return [{ type: 'Text', props, children }];
}
const spelled = (node: SurfaceNode): string => (typeof node === 'string' ? node : 'children' in node ? (node.children ?? []).map(spelled).join('') : '');
// Words that could pass for the menu's own: nothing over or under them that would hide or change what they say
const PLAIN = new Set(['color', 'bold', 'italic', 'underline', 'weight', 'mono', 'tabular']);
const isPlain = (node: SurfaceNode): boolean => typeof node === 'string' || (Object.keys('props' in node ? (node.props ?? {}) : {}).every((name) => PLAIN.has(name)) && ('children' in node ? (node.children ?? []) : []).every(isPlain));

export interface CommandDrawing {
  line: SurfaceNode;
  asName: boolean; // it spells the command's own name, so the plain one is left to a screen reader
  by: string;
}
export function commandDrawing(answer: SiteAnswer | undefined, name: string): CommandDrawing | null {
  const tree = drawnTree(answer ?? null)?.tree;
  if (tree === null || tree === undefined) return null;
  const children = wordsOf(tree);
  const words = children.map(spelled).join('').trim();
  if (words === '') return null;
  return { line: { type: 'Text', props: { wrap: 'truncate-end' }, children }, asName: (words === name || words === `/${name}`) && children.every(isPlain), by: answer?.drawnBy?.join(', ') ?? '' };
}

/** A row's words: the mod's drawing where there is one, the plain name, and who drew it. */
export function CommandWords({ appSessionId, name, title, answer }: { appSessionId: AppSessionId | null; name: string; title: string; answer: SiteAnswer | undefined }) {
  const drawing = useMemo(() => commandDrawing(answer, name), [answer, name]);
  if (drawing === null || appSessionId === null) return <span className="min-w-0 truncate">{title}</span>;
  return (
    <>
      {/* the least of the row's room: the plain name is cut only once the drawing has none left */}
      <span inert aria-hidden="true" data-command-drawing="" className={`flex min-w-0 overflow-hidden whitespace-nowrap ${drawing.asName ? '' : 'max-w-max flex-1 basis-0'}`}>
        <SurfaceTree tree={drawing.line} site={{ ...addressOf(appSessionId, name), client: ipc }} engine={null} />
      </span>
      <span className={drawing.asName ? 'sr-only' : 'max-w-full min-w-0 shrink truncate'}>{title}</span>
      {drawing.by !== '' && <span data-command-by="" className="ml-auto max-w-[40%] shrink-[2] truncate pl-2 text-ui-sm text-fg-faint">{drawing.by}</span>}
    </>
  );
}
