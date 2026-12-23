// How the HTML export fails (M6's fix wave 1, review finding 5; docs/doperpowers/plans/2026-10-12-p3-b-documents.md):
// the deliberate fallback stays (a loader answering null shows the alt text), and a loader that rejects fails the export
// rather than degrade it unseen; M8's caller shows the error.
import { describe, expect, it } from 'vitest';
import { sourceOf } from '../convert.fixture';
import { exportHtml } from './html';

const image = sourceOf([{ type: 'paragraph', content: [{ type: 'image', attrs: { src: 'maws-artifact:as1/a.png', alt: 'Chart', assetId: 'as1' } }] }]);

describe('the HTML export’s failures', () => {
  it('fails when the image loader rejects, and shows the alt text when it answers null', async () => {
    await expect(exportHtml(image, { loadImage: async () => Promise.reject(new Error('asset store offline')) })).rejects.toThrow('asset store offline');
    expect(await exportHtml(image, { loadImage: async () => null })).toContain('<img class="doc-image" data-src="maws-artifact:as1/a.png" alt="Chart" data-asset-id="as1">');
  });
});
