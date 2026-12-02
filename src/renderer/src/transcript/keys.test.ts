// UX wave U3b, landing 2 (M7's spike; decision 22; Proof, 7): the five rows' handlers are registered unconditionally, so
// the menu items are enabled for the hands-on check, and each press writes one line under the fixed prefix naming its
// action and where the focus was.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isActionEnabled, runAction } from '../keymap/actions-runtime';
import { connectTranscriptKeys, SPIKE_PREFIX, spikeLine } from './keys';

const FIVE = ['transcript.find', 'transcript.findNext', 'transcript.findPrevious', 'transcript.previousPrompt', 'transcript.nextPrompt'] as const;

describe('the transcript keys (spike)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('registers the five while connected and none after', () => {
    const off = connectTranscriptKeys();
    for (const id of FIVE) expect(isActionEnabled(id), id).toBe(true);
    off();
    for (const id of FIVE) expect(isActionEnabled(id), id).toBe(false);
  });

  it('writes one line per press under the prefix, with the focused element and its landmarks', () => {
    document.body.innerHTML = '<section data-region="panel"><div data-file-viewer data-editable="true"><div class="cm-editor"><div class="cm-content" contenteditable="true" tabindex="0"></div></div></div></section>';
    document.querySelector<HTMLElement>('.cm-content')!.focus();
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const off = connectTranscriptKeys();
    try {
      for (const id of FIVE) runAction(id);
    } finally {
      off();
    }
    expect(info.mock.calls.map(([line]) => line)).toEqual(FIVE.map((id) => spikeLine(id)));
    expect(spikeLine('transcript.find')).toMatch(new RegExp(`^\\${SPIKE_PREFIX} transcript\\.find active=div\\.cm-content in=\\[codemirror < file-viewer\\(editable=true\\) < region=panel\\] hasFocus=(true|false)$`));
  });
});
