// A mod's text field bound to its place (U1 of the mod client repair): the state machine of ./field-sync.ts, given the
// wire to send over, the probe that brings a fresh drawing, and the DOM's caret, selection and input method.
import { useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type ChangeEvent, type RefObject } from 'react';
import { input as sendInput, type Site } from './actions';
import { FieldSync } from './field-sync';
import * as registry from './registry';
import { fieldValue, type SurfaceNode } from './tree';

type Control = HTMLInputElement | HTMLTextAreaElement;
type Field = Extract<SurfaceNode, { type: 'Input' }>;

// U3 (the rest of a session whose engine has stopped) answers this in ./registry.ts; without it no session rests.
const isResting = (site: Site): boolean => (registry as { isResting?: (site: Site) => boolean }).isResting?.(site) ?? false;

export interface SyncedField {
  text: string;
  refused: boolean;
  errorId: string;
  submit: () => void;
  bind: {
    ref: RefObject<Control | null>;
    onChange: (event: ChangeEvent<Control>) => void;
    onCompositionStart: () => void;
    onCompositionEnd: () => void;
  };
}

/** `asked` is when the drawing that holds `node` was asked for (order.ts); undefined for one no ask of a place brought. */
export function useSyncedField(site: Site, node: Field, asked: number | undefined): SyncedField {
  const { value } = node.props;
  const [sync] = useState(() => new FieldSync(value));
  const shown = useSyncExternalStore(sync.subscribe, sync.snapshot);
  const errorId = useId();
  const ref = useRef<Control>(null);
  const selection = useRef<{ start: number; end: number } | null>(null);
  const address = useRef({ site, node });
  useLayoutEffect(() => {
    address.current = { site, node };
  });

  useLayoutEffect(() => {
    const control = ref.current;
    // the selection an edit replaces, which only `beforeinput` still sees
    const onBeforeInput = () => {
      if (control) selection.current = { start: control.selectionStart ?? 0, end: control.selectionEnd ?? 0 };
    };
    control?.addEventListener('beforeinput', onBeforeInput);
    const release = sync.connect({
      send: async (kind, text) => {
        const { site, node } = address.current;
        const answered: unknown = await sendInput(site, node.press, node.props.key, kind, text);
        return answered !== false;
      },
      probe: async () => {
        const { site, node } = address.current;
        return fieldValue(await registry.probeSite(site), node.press.plugin, node.props.key);
      },
      resting: () => isResting(address.current.site),
      caret: () => (control && document.activeElement === control ? control.selectionStart : null),
    });
    return () => {
      control?.removeEventListener('beforeinput', onBeforeInput);
      release();
    };
  }, [sync]);

  useLayoutEffect(() => sync.draw(value, asked), [sync, value, asked]);

  useLayoutEffect(() => {
    const control = ref.current;
    if (shown.caret !== null && control && document.activeElement === control) control.setSelectionRange(shown.caret.at, shown.caret.at);
  }, [shown.caret]);

  return {
    text: shown.text,
    refused: shown.refused,
    errorId,
    submit: () => sync.enter(),
    bind: {
      ref,
      onChange: (event) => {
        const before = selection.current;
        selection.current = null;
        sync.edit(event.target.value, before, event.target.selectionStart);
      },
      onCompositionStart: () => sync.compose(true),
      onCompositionEnd: () => sync.compose(false),
    },
  };
}
