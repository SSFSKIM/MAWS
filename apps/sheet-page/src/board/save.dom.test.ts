// @vitest-environment happy-dom
// The page's save of a linked copy (the Task Board's B9, docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md
// §52, K63): an object URL of the bytes typed as plain bytes, pressed through an anchor of the copy's name that stands in
// no document, so no navigation and no tab, and revoked once the press has been handed on.
import { afterEach, expect, it, vi } from 'vitest';
import { saveBytes } from './host';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('saves the bytes through an anchor of the name in no document, typed as plain bytes, and revokes its URL after the press', () => {
  vi.useFakeTimers();
  const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test/copy');
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  const pressed: { href: string; download: string; connected: boolean }[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    pressed.push({ href: this.href, download: this.download, connected: this.isConnected });
  });
  saveBytes('paper.pdf', new Uint8Array([1, 2, 3]));
  expect((create.mock.calls[0]![0] as Blob).type).toBe('application/octet-stream');
  expect((create.mock.calls[0]![0] as Blob).size).toBe(3);
  expect(pressed).toEqual([{ href: 'blob:test/copy', download: 'paper.pdf', connected: false }]);
  expect(revoke).not.toHaveBeenCalled();
  vi.runAllTimers();
  expect(revoke).toHaveBeenCalledWith('blob:test/copy');
});
