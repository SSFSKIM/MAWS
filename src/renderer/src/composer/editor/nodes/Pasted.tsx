// The pasted atom's chip (C7 execution document, "Document model and serialisation"): the terminal's placeholder words,
// `Pasted text #1 +40 lines`, for a paste the send frames in the terminal's tags, and the unavailable rendering, `Pasted text #n · unavailable`, for a
// recalled placeholder whose body is not stored (it sends nothing). Deleted whole by Backspace (an atom). UX wave U4a M6
// (l3-input-09; decision 23): a click opens a small popover with the chip's text and "Show in text field", which
// replaces the chip with that text as one undoable step; a chip whose text was not kept says so there and offers
// nothing. A dropped text file's chip is the same node and opens the same way.
import { closeHistory } from '@tiptap/pm/history';
import { NodeViewWrapper, type ReactNodeViewProps } from '@tiptap/react';
import { Popover } from 'radix-ui';
import { useState } from 'react';
import { NOTE, POPOVER } from '../../frame/chip-style';
import { FileIcon } from '../../../ui/icons';
import { Tip } from '../../../ui/tip';
import { plainTextSlice } from '../clipboard';
import type { PastedAttrs } from '../doc';

export const UNAVAILABLE_TITLE = 'The body of this paste is not stored';
export const SHOW_IN_TEXT_FIELD = 'Show in text field';

// A numbered name (`Pasted text #k`, `Image #k`, `PDF #k`) takes the atom's place in the document, the number `display`
// and `pastedContents` give it; any other name (a dropped file's) stays as it is.
export function chipName(name: string, n: number | null): string {
  const numbered = /^(Pasted text|Image|PDF) #\d+$/.exec(name);
  return numbered && n !== null ? `${numbered[1]} #${n}` : name;
}

export function PastedView({ node, selected, decorations, editor, getPos }: ReactNodeViewProps) {
  const [open, setOpen] = useState(false);
  const { lines, text } = node.attrs as PastedAttrs;
  const n = decorations.map((d) => (d.spec as { pastedNumber?: number }).pastedNumber).find((v) => typeof v === 'number') ?? null;
  const name = chipName((node.attrs as PastedAttrs).name, n);
  const unavailable = text === null;
  const reference = typeof node.attrs.id === 'string' && node.attrs.id.startsWith('reference-');
  // The chip's text in its place, as a paste of it would land (one paragraph a line), in a history step of its own
  const showInTextField = () => {
    const at = getPos();
    setOpen(false);
    if (text === null || typeof at !== 'number' || !editor.isEditable) return;
    const { state, view } = editor;
    view.dispatch(closeHistory(state.tr).replaceRange(at, at + node.nodeSize, plainTextSlice(state.schema, text)).scrollIntoView());
    view.focus();
  };
  return (
    <NodeViewWrapper as="span" contentEditable={false} data-pasted={unavailable ? 'unavailable' : 'text'} className={`inline-flex max-w-full align-baseline ${reference ? 'mx-0.5' : 'mx-px'}`}>
      <Popover.Root open={open} onOpenChange={setOpen}>
        {/* board ticket 815: the text's start, or why there is none, is the chip's tooltip, which keyboard focus opens too;
            no description of its own, so nothing is added to the chip's text at rest */}
        <Tip content={<span className="whitespace-pre-line">{unavailable ? UNAVAILABLE_TITLE : text.length > 400 ? `${text.slice(0, 400)}…` : text}</span>}>
          <Popover.Trigger asChild>
            <button
              type="button"
              className={`inline-flex max-w-full min-w-0 items-center rounded-sm border px-1 text-ui-sm ${unavailable ? 'border-dashed border-border-strong text-fg-faint' : 'border-border bg-bg-hover text-fg-muted'} ${selected || open ? 'outline outline-1 outline-accent' : ''}`}
            >
              {/* UX wave U10b (L6): no wider than its line; a long name is cut with an ellipsis, what follows it stays whole */}
              {reference && <FileIcon className="mr-1 size-3.5" />}
              <span className="min-w-0 truncate">{name}</span>
              {(!reference || unavailable) && <span className="shrink-0 whitespace-pre">{unavailable ? ' · unavailable' : ` +${lines} lines`}</span>}
            </button>
          </Popover.Trigger>
        </Tip>
        <Popover.Portal>
          {/* the composer's popup: a key in it is the composer's, never a pane's (C5's sink rule) */}
          <Popover.Content
            data-key-sink="composer"
            aria-label={name}
            side="top"
            align="start"
            sideOffset={6}
            collisionPadding={8}
            onCloseAutoFocus={(event) => {
              event.preventDefault(); // back to the box, not to the chip
              editor.view.focus();
            }}
            className={`${POPOVER} flex w-80 flex-col p-0`}
          >
            {unavailable ? (
              <p className={`${NOTE} m-0`}>{UNAVAILABLE_TITLE}</p>
            ) : (
              <>
                <pre className="m-0 max-h-60 overflow-auto px-2 py-1.5 font-mono text-ui-sm break-words whitespace-pre-wrap text-fg">{text}</pre>
                <div className="border-t border-border p-1">
                  <button
                    type="button"
                    disabled={!editor.isEditable}
                    onClick={showInTextField}
                    className="flex h-7 w-full items-center rounded-sm px-2 text-ui text-fg outline-accent hover:bg-bg-hover focus-visible:outline-2 disabled:text-fg-faint disabled:hover:bg-transparent"
                  >
                    {SHOW_IN_TEXT_FIELD}
                  </button>
                  {reference && (
                    <button type="button" disabled={!editor.isEditable} onClick={() => {
                      const pos = getPos();
                      if (typeof pos !== 'number' || !editor.isEditable) return;
                      const { state, view } = editor;
                      if (state.doc.nodeAt(pos)?.attrs.id !== node.attrs.id) return;
                      setOpen(false);
                      view.dispatch(closeHistory(state.tr).delete(pos, pos + node.nodeSize));
                      view.focus();
                    }} className="flex h-7 w-full items-center rounded-sm px-2 text-ui text-fg outline-accent hover:bg-bg-hover focus-visible:outline-2 disabled:text-fg-faint">Remove reference</button>
                  )}
                </div>
              </>
            )}
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </NodeViewWrapper>
  );
}
