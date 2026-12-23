// The interactive extension set (C7 execution document, "Document model and serialisation"): the schema of
// `schema.ts` with React node views for the two atoms, the placeholder, undo, the `@` and `/` suggestion triggers with
// the terminal's own rules (`@` after a space, a newline or CJK punctuation; `/` at the start of a line only, so a `/`
// mid-sentence is a character), the file handler for pasted and dropped files, and the text paste rule (past 20,000
// characters a paste becomes an atom, UX wave U4a's l3-input-09; below, the text goes in line for line whatever its line
// count). Keys are the editor's own view props (`keys.ts`), not an extension,
// so they run before any plugin's. The editor's live context reaches every callback through one getter.
import { Extension, type AnyExtension, type Editor, type Range } from '@tiptap/core';
import FileHandler from '@tiptap/extension-file-handler';
import type { MentionOptions } from '@tiptap/extension-mention';
import HardBreak from '@tiptap/extension-hard-break';
import Paragraph from '@tiptap/extension-paragraph';
import Text from '@tiptap/extension-text';
import { Placeholder, UndoRedo } from '@tiptap/extensions';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { ReactNodeViewRenderer } from '@tiptap/react';
import { exitSuggestion, type SuggestionOptions } from '@tiptap/suggestion';
import { AtMenu } from '../mentions/AtMenu';
import { suggestionRenderer, type PopupItem } from '../mentions/popup';
import { slashItems } from '../mentions/items';
import { SlashPalette } from '../mentions/SlashPalette';
import { MentionView } from './nodes/Mention';
import { PastedView } from './nodes/Pasted';
import { handlesPlainText, plainTextSlice } from './clipboard';
import { DictationInterim } from './dictation-plugin'; // E9
import { ModPaint } from '../live-edit/paint'; // mod client repair, U4
import type { EditorEnv } from './env';
import { PASTED } from './doc';
import { ComposerDocument, MentionNode, PastedNode } from './schema';

export const atKey = new PluginKey('composer-at');
export const slashKey = new PluginKey('composer-slash');

// Whether an `@` or `/` popup is open (the editor's keys leave Enter and the arrows to it then).
export const suggesting = (editor: Editor): boolean => Boolean(atKey.getState(editor.state)?.active || slashKey.getState(editor.state)?.active);

// Closes both popups and keeps them closed over the text they matched until the owner types there (the plugin's own
// dismissal, as Escape does): a document the editor put in place, such as a recalled `/compact`, opens none.
export function closeSuggestions(editor: Editor): void {
  for (const key of [atKey, slashKey]) if (key.getState(editor.state)?.active) exitSuggestion(editor.view, key);
}

const run = ({ editor, range, props }: { editor: Editor; range: Range; props: PopupItem }) => props.apply(editor, range);

// The text paste rule: a very long plain-text paste becomes a pasted atom; any other goes in line for line, blank lines kept.
// The editor's own copied slice is ProseMirror's to paste (its chips come back with their attributes).
const TextPaste = (env: () => EditorEnv) =>
  Extension.create({
    name: 'composerTextPaste',
    addProseMirrorPlugins() {
      return [
        new Plugin({
          key: new PluginKey('composerTextPaste'),
          props: {
            handlePaste: (view, event) => {
              const data = event.clipboardData;
              if (!data || data.files.length > 0) return false;
              const text = data.getData('text/plain');
              if (text === '' || !handlesPlainText({ html: data.getData('text/html') })) return false;
              if (env().pasteText(text)) return true;
              view.dispatch(view.state.tr.replaceSelection(plainTextSlice(view.state.schema, text)).scrollIntoView());
              return true;
            },
          },
        }),
      ];
    },
  });

// Only commands the palette inserts as text. A view decoration, never a mark in drafts, history or the prompt.
const SlashCommand = (env: () => EditorEnv) =>
  Extension.create({
    name: 'composerSlashCommand',
    addProseMirrorPlugins() {
      let cached: Pick<EditorEnv, 'catalog' | 'widgets'> & { names: Set<string> } | undefined;
      return [
        new Plugin({
          props: {
            decorations: ({ doc }) => {
              const paragraph = doc.firstChild;
              const text = paragraph?.firstChild?.text;
              if (!paragraph || !text?.startsWith('/')) return null;
              const token = /^\/\S+/.exec(text)?.[0];
              if (!token) return null;
              // A framed paste starts with newlines on the wire. A mention runs straight into the name.
              if (token.length === text.length && paragraph.childCount > 1) {
                const next = paragraph.child(1);
                const framed = next.type.name === PASTED && next.attrs.kind === 'text' && typeof next.attrs.text === 'string';
                if (next.type.name !== 'hardBreak' && !framed) return null;
              }
              const { catalog, widgets } = env();
              if (cached?.catalog !== catalog || cached.widgets !== widgets) {
                const names = new Set(slashItems(catalog, widgets).filter((item) => item.action.kind === 'text').map((item) => item.name));
                cached = { catalog, widgets, names };
              }
              if (!cached.names.has(token.slice(1))) return null;
              return DecorationSet.create(doc, [Decoration.inline(1, 1 + token.length, { 'data-slash-command': '', class: 'text-accent font-medium' })]);
            },
          },
        }),
      ];
    },
  });

// Each pasted atom's number in document order, as a node decoration its chip reads (inserting or deleting one before it
// renumbers it, as `display` and `pastedContents` do).
const PastedNumbers = Extension.create({
  name: 'composerPastedNumbers',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('composerPastedNumbers'),
        props: {
          decorations: (state) => {
            const decorations: Decoration[] = [];
            state.doc.descendants((node, pos) => {
              if (node.type.name === PASTED) decorations.push(Decoration.node(pos, pos + node.nodeSize, {}, { pastedNumber: decorations.length + 1 }));
            });
            return DecorationSet.create(state.doc, decorations);
          },
        },
      }),
    ];
  },
});

// F2b (plan 2.1): both popups are fixed overlays above the caret, never flipped below; `suggestionRenderer` applies the
// placement itself, these say the same to the plugin's Floating UI.
const ABOVE = { placement: 'top-start', flip: false, floatingUi: { strategy: 'fixed' } } as const;

export function composerExtensions(env: () => EditorEnv): AnyExtension[] {
  const at: Omit<SuggestionOptions<PopupItem, PopupItem>, 'editor'> = {
    char: '@',
    pluginKey: atKey,
    allowSpaces: false,
    allowedPrefixes: [' ', '\n', '。', '、', '？', '！'],
    items: () => [],
    command: run,
    render: suggestionRenderer(AtMenu, env, atKey),
    ...ABOVE,
  };
  const slash: Omit<SuggestionOptions<PopupItem, PopupItem>, 'editor'> = {
    char: '/',
    pluginKey: slashKey,
    startOfLine: true,
    items: () => [],
    command: run,
    render: suggestionRenderer(SlashPalette, env, slashKey),
    ...ABOVE,
  };
  return [
    ComposerDocument,
    Paragraph,
    Text,
    // UX wave U4a: Shift+Enter alone breaks the line here (⌥Enter is the controller's); ⌘Enter is `composer.queue`'s,
    // and where a stored binding takes that chord from it, ⌘Enter does nothing (no Mod-Enter line break)
    HardBreak.extend({
      addKeyboardShortcuts() {
        return { 'Shift-Enter': () => this.editor.commands.setHardBreak() };
      },
    }),
    MentionNode.extend({ addNodeView: () => ReactNodeViewRenderer(MentionView, { as: 'span' }) }).configure({
      // the popups choose their own rows and apply them (`PopupItem.apply`), so the selected props are not mention attrs
      suggestions: [at, slash] as unknown as MentionOptions['suggestions'],
    }),
    PastedNode.extend({ addNodeView: () => ReactNodeViewRenderer(PastedView, { as: 'span' }) }),
    Placeholder.configure({ placeholder: () => env().placeholder }),
    UndoRedo,
    FileHandler.configure({
      consumePasteEvent: true,
      onPaste: (_editor, files) => env().files(files),
      onDrop: (_editor, files, pos) => env().files(files, pos),
    }),
    TextPaste(env),
    SlashCommand(env),
    PastedNumbers,
    DictationInterim, // E9: the interim range of a dictation (dictation-plugin.ts)
    ModPaint,
  ];
}
