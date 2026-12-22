// A mod's text field bound to its place (U1 of the mod client repair): the state machine of ./field-sync.ts, given the
// wire to send over, the probe that brings a fresh drawing, and the DOM's caret, selection and input method.
import { useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type ChangeEvent, type RefObject } from 'react';
import { input as sendInput, type Site } from './actions';
import { FieldSync } from './field-sync';
import { isResting, probeSite, siteKey } from './registry';
import { fieldValue, type SurfaceNode } from './tree';

export type Control = HTMLInputElement | HTMLTextAreaElement;
type Field = Extract<SurfaceNode, { type: 'Input' }>;

const fields = new Map<string, Set<FieldSync>>(); // the fields on screen, by their place

/** Runs an act on a place's drawing behind the words typed there before it, so that a Save saves them. */
export function behindFields(site: Site, act: () => Promise<boolean>): Promise<boolean> {
  const waits = [...(fields.get(siteKey(site)) ?? [])].flatMap((field) => {
    let go = () => {};
    const gone = new Promise<void>((resolve) => (go = resolve));
    return field.after(go) ? [gone] : [];
  });
  return waits.length === 0 ? act() : Promise.all(waits).then(act);
}

export interface SyncedField {
  text: string;
  refused: boolean;
  errorId: string;
  submit: () => void;
  bind: {
    onChange: (event: ChangeEvent<Control>) => void;
    onCompositionStart: () => void;
    onCompositionEnd: () => void;
  };
}

/** `ref` is the control's; `asked` is when the drawing that holds `node` was asked for (order.ts); undefined for one no ask of a place brought. */
export function useSyncedField(site: Site, node: Field, asked: number | undefined, ref: RefObject<Control | null>): SyncedField {
  const { value } = node.props;
  const [sync] = useState(() => new FieldSync(value));
  const shown = useSyncExternalStore(sync.subscribe, sync.snapshot);
  const errorId = useId();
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
      send: (kind, text) => {
        const { site, node } = address.current;
        return sendInput(site, node.press, node.props.key, kind, text);
      },
      probe: async () => {
        const { site, node } = address.current;
        return fieldValue(await (site.within ? site.within.probe() : probeSite(site)), node.press.plugin, node.props.key);
      },
      resting: () => address.current.site.within?.resting() ?? isResting(address.current.site),
      caret: () => (control && document.activeElement === control ? { start: control.selectionStart ?? 0, end: control.selectionEnd ?? 0 } : null),
    });
    const place = siteKey(address.current.site);
    fields.set(place, (fields.get(place) ?? new Set()).add(sync));
    return () => {
      fields.get(place)?.delete(sync);
      if (fields.get(place)?.size === 0) fields.delete(place);
      control?.removeEventListener('beforeinput', onBeforeInput);
      release();
    };
  }, [sync, ref]);

  useLayoutEffect(() => sync.draw(value, asked), [sync, value, asked]);

  useLayoutEffect(() => {
    const control = ref.current;
    if (shown.caret !== null && control && document.activeElement === control) control.setSelectionRange(shown.caret.start, shown.caret.end, control.selectionDirection ?? undefined);
  }, [shown.caret, ref]);

  return {
    text: shown.text,
    refused: shown.refused,
    errorId,
    submit: () => {
      for (const field of fields.get(siteKey(site)) ?? []) if (field !== sync) field.hurry();
      sync.enter();
    },
    bind: {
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
