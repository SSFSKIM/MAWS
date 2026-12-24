import { describe, expect, it } from 'vitest';
import { BrowserPartitionSchema, DEFAULT_PARTITION, isExtensionPage, profilePartition } from './tab';

describe('a browser tab’s pages and partitions', () => {
  it('cua #90: isExtensionPage admits that extension\'s own pages only', () => {
    const id = 'nenbjdahllkkbfanbpfmmdacjencdfpg';
    expect(isExtensionPage(`chrome-extension://${id}/options.html`, id)).toBe(true);
    for (const url of [`chrome-extension://${'a'.repeat(32)}/options.html`, `https://${id}/options.html`, 'not a url', `chrome-extension://${id}.evil/`]) expect(isExtensionPage(url, id), url).toBe(false);
  });

  it('names the partitions: the default and one per imported profile, nothing else', () => {
    expect(DEFAULT_PARTITION).toBe('persist:maws-browser');
    expect(profilePartition('Profile 1')).toBe('persist:maws-chrome-Profile 1');
    expect(BrowserPartitionSchema.safeParse(DEFAULT_PARTITION).success).toBe(true);
    expect(BrowserPartitionSchema.safeParse(profilePartition('Default')).success).toBe(true);
    for (const other of ['', 'persist:maws-chrome-', 'maws-capture', 'persist:maws-capture', 'persist:maws-browser2'])
      expect(BrowserPartitionSchema.safeParse(other).success, other).toBe(false);
  });
});
