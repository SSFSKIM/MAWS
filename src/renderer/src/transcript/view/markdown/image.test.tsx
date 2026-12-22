// Markdown's `image` (the Task Board's B7, docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md, J8): a surface
// that passes one draws every image the gates leave through it, in TranscriptImage's place, as `link` does for links; the
// gates are as they were, so a web or a path image is still a chip and never reaches it. A caller that passes none keeps
// TranscriptImage, which its own suites hold.
import { cleanup, render } from '@testing-library/react';
import type { ComponentProps } from 'react';
import type { ExtraProps } from 'streamdown';
import { afterEach, describe, expect, it } from 'vitest';
import { Markdown } from './Markdown';

afterEach(cleanup);

const DATA = 'data:image/png;base64,iVBORw0KGgo=';
const BODY = `![inline](${DATA}) ![web](https://example.com/i.png) ![path](shots/i.png)`;

function Drawn({ src, alt }: ComponentProps<'img'> & ExtraProps) {
  return <span data-drawn-image={typeof src === 'string' ? src : ''}>{alt}</span>;
}

describe('Markdown’s image', () => {
  it('draws every image the gates leave through the surface’s component, and the gates make the rest chips as before', () => {
    const root = render(<Markdown markdown={BODY} live={false} image={Drawn} />).container;
    expect([...root.querySelectorAll('[data-drawn-image]')].map((element) => [element.getAttribute('data-drawn-image'), element.textContent])).toEqual([[DATA, 'inline']]);
    expect(root.querySelector('img')).toBeNull();
    expect([...root.querySelectorAll('[data-chip="image"]')].map((chip) => chip.getAttribute('title'))).toEqual(['https://example.com/i.png', 'shots/i.png']);
  });

  it('keeps TranscriptImage where none is passed', () => {
    const root = render(<Markdown markdown={BODY} live={false} />).container;
    expect(root.querySelector('[data-drawn-image]')).toBeNull();
    expect([...root.querySelectorAll('img')].map((image) => image.getAttribute('src'))).toEqual([DATA]);
  });
});
