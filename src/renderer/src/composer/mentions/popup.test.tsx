// The popups' placement (E11 M7.2 F2b, plan 2.1): out of the document's flow and hidden from the moment they attach,
// opened above the anchor with the room above as their height cap (never flipped below).
import { PluginKey } from '@tiptap/pm/state';
import type { Editor } from '@tiptap/core';
import type { SuggestionMount, SuggestionProps } from '@tiptap/suggestion';
import { describe, expect, it } from 'vitest';
import type { EditorEnv } from '../editor/env';
import { EMPTY_CATALOG } from '../../stores/catalog';
import { placeAbove, suggestionRenderer, type PopupItem } from './popup';

const rect = (left: number, top: number, width: number, height: number) => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;

describe('placeAbove', () => {
  it('shifts left to stay in the viewport and never offers a negative height', () => {
    const el = document.createElement('div');
    Object.defineProperty(el, 'offsetWidth', { value: 300 });
    placeAbove(el, rect(900, 4, 2, 16), { width: 1000, height: 800 });
    expect(el.style.left).toBe('692px'); // 1000 - 300 - 8
    expect(el.style.getPropertyValue('--popup-available-height')).toBe('0px');
  });
});

describe('the suggestion renderer', () => {
  it('attaches the popup already fixed and hidden, then places it above the caret when Floating UI reports', () => {
    const seen: { connected: boolean; position: string; visibility: string; top: string }[] = [];
    let onPosition: ((p: { x: number; y: number }) => void) | undefined;
    const mount: SuggestionMount = (element, options) => {
      seen.push({ connected: element.isConnected, position: element.style.position, visibility: element.style.visibility, top: element.style.top });
      onPosition = options?.onPosition as typeof onPosition;
      document.body.appendChild(element);
      return () => element.remove();
    };
    const env = () => ({ cwd: '', additionalDirectories: [], catalog: EMPTY_CATALOG, widgets: new Set<string>(), openWidget: () => {} }) as unknown as EditorEnv;
    const handlers = suggestionRenderer(() => null, env, new PluginKey('test-popup'))();
    const editor = { isEditorContentInitialized: false } as unknown as Editor;
    const props = { query: '', range: { from: 1, to: 2 }, editor, command: () => {}, items: [], text: '/', decorationNode: null, clientRect: () => rect(40, 600, 2, 16), mount, loading: false } as unknown as SuggestionProps<PopupItem, PopupItem>;
    handlers.onStart!(props);
    expect(seen).toEqual([{ connected: false, position: 'fixed', visibility: 'hidden', top: '0px' }]);
    const element = document.body.lastElementChild as HTMLElement;
    expect(element.dataset.keySink).toBe('composer');
    expect(onPosition, 'the renderer applies the position itself').toBeTypeOf('function');
    onPosition!({ x: 40, y: 0 });
    expect(element.style.visibility).toBe('');
    expect(element.style.bottom).toBe(`${window.innerHeight - 600 + 6}px`);
    handlers.onExit!(props);
    expect(element.isConnected).toBe(false);
  });
});
