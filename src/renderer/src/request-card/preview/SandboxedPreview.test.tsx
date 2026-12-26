import { act, cleanup, render, screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { SandboxedPreview } from './SandboxedPreview';

const root = document.documentElement;
// the card keeps MAWS's own colours under a mod's look (tokens.css, `data-own-look`)
const sheet = document.createElement('style');
sheet.textContent = '[data-own-look]{--fg:light-ink}[data-theme="dark"] [data-own-look]{--fg:dark-ink}';
beforeAll(() => document.head.append(sheet));
afterAll(() => sheet.remove());
afterEach(() => {
  cleanup();
  root.style.removeProperty('--fg');
  root.dataset.theme = 'light';
});

describe('sandboxed preview', () => {
  it('isolates the preview and follows a theme switch', async () => {
    root.dataset.theme = 'light';
    root.style.setProperty('--fg', 'mod-ink');
    render(<SandboxedPreview preview="<b>Red</b>" title="Preview of Red" />);
    const frame = screen.getByTitle('Preview of Red');
    expect(frame.getAttribute('sandbox')).toBe('');
    expect(frame.getAttribute('srcdoc')).toContain('color:light-ink');
    expect(frame.getAttribute('srcdoc')).toContain('<b>Red</b>');

    await act(async () => {
      root.dataset.theme = 'dark'; // what App does when the resolved theme changes
      await new Promise((resolve) => setTimeout(resolve, 0)); // the attribute observer's callback
    });
    expect(screen.getByTitle('Preview of Red').getAttribute('srcdoc')).toContain('color:dark-ink');
  });
});
