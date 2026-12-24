// The question sheet's C9 (E2): an option's preview is one HTML document only where the option carries the exact marker
// and a preview; the marker is a member the loose option already carries, read here and nowhere else.
import { describe, expect, it } from 'vitest';
import { isHtmlPreview } from './model';

describe('an HTML preview', () => {
  const page = '<!doctype html><p>a mockup</p>';
  it('is the exact marker with a preview, and nothing else', () => {
    expect(isHtmlPreview({ label: 'A', preview: page, previewFormat: 'html' })).toBe(true);
    expect(isHtmlPreview({ label: 'A', preview: '', previewFormat: 'html' })).toBe(true); // an empty document is still one
    for (const previewFormat of ['HTML', 'html ', 'text/html', 'markdown', '', true, 1, null, undefined, ['html'], { html: true }]) expect(isHtmlPreview({ label: 'A', preview: page, previewFormat }), JSON.stringify(previewFormat) ?? 'undefined').toBe(false);
    expect(isHtmlPreview({ label: 'A', previewFormat: 'html' })).toBe(false); // a marker with no preview
    expect(isHtmlPreview({ label: 'A', preview: page })).toBe(false);
  });
});
