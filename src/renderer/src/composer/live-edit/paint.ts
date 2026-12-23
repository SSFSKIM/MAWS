// The words of the message box a mod painted (`decorations` of its `prompt.edit` answer), as a decoration of the view:
// never in the document, so neither the draft, the history nor the prompt holds it. A painted run stays on its words
// until the next answer, and goes with them.
import { Extension } from '@tiptap/core';
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { CSSProperties } from 'react';
import type { TextRun } from '@shared/engine/surface';
import { Look } from '../../engine-surface/color';
import { PAGE, textStyle } from '../../engine-surface/style';
import { posAt, type Flat } from './flat';

const RUNS_MAX = 500; // Claude Desktop's
const paintKey = new PluginKey<DecorationSet>('composer-mod-paint');

const cssOf = (style: CSSProperties): string => Object.assign(document.createElement('span').style, style).cssText;

/** Puts `runs`, offsets into `flat`'s text, over the document `tr` leaves. */
export function painted(tr: Transaction, flat: Flat, runs: readonly TextRun[]): Transaction {
  const look = new Look((token) => getComputedStyle(document.documentElement).getPropertyValue(token));
  const drawn: Decoration[] = [];
  for (const { start, end, ...props } of runs.slice(0, RUNS_MAX)) {
    if (end <= start || end > flat.text.length) continue;
    const style = cssOf(textStyle(Object.fromEntries(Object.entries(props).filter(([, value]) => value !== undefined)) as Record<string, string | boolean>, PAGE, look, true));
    if (style !== '') drawn.push(Decoration.inline(posAt(flat, start), posAt(flat, end), { 'data-mod-paint': '', style }));
  }
  return tr.setMeta(paintKey, DecorationSet.create(tr.doc, drawn));
}

export const ModPaint = Extension.create({
  name: 'composerModPaint',
  addProseMirrorPlugins: () => [
    new Plugin<DecorationSet>({
      key: paintKey,
      state: {
        init: () => DecorationSet.empty,
        apply: (tr, held) => (tr.getMeta(paintKey) as DecorationSet | undefined) ?? (held === DecorationSet.empty ? held : held.map(tr.mapping, tr.doc)),
      },
      props: { decorations: (state) => paintKey.getState(state) },
    }),
  ],
});
export const isPainted = (editor: { state: EditorState }): boolean => (paintKey.getState(editor.state)?.find().length ?? 0) > 0;
