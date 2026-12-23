import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { focusPaneElement } from './pane-dom';

afterEach(cleanup);

it('returns to the portaled main strip rather than a selected tool tab inside the pane', () => {
  render(<>
    <div data-chrome-pane="0"><div role="tablist"><button role="tab" aria-selected="true">Main tab</button></div></div>
    <section id="pane-0">
      <div role="tabpanel"><div role="tablist"><button role="tab" aria-selected="true">Document tool tab</button></div></div>
    </section>
  </>);
  screen.getByRole('tab', { name: 'Document tool tab' }).focus();
  focusPaneElement(0);
  expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Main tab' }));
});
