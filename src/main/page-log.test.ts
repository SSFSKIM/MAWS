import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { forwardPageLog, type LoggedContents } from './page-log';

// A window's contents: its main frame, and console-message events naming the frame that logged them.
function contents() {
  const emitter = new EventEmitter();
  const mainFrame = { url: 'file:///app/index.html' };
  const fake = Object.assign(emitter, { mainFrame }) as unknown as LoggedContents;
  const log = (frame: object | null, message: string) => emitter.emit('console-message', { message, frame });
  return { fake, mainFrame, log };
}

describe('the page’s lines for main’s log', () => {
  it('writes the main frame’s [page] lines, in order, and no other line or frame’s', () => {
    const { fake, mainFrame, log } = contents();
    const lines: string[] = [];
    forwardPageLog(fake, (line) => lines.push(line));
    log(mainFrame, '[page] transcript: first read of m/app-1 failed: timeout');
    log(mainFrame, 'an ordinary console line');
    log({ url: 'maws-artifact://a/index.html' }, '[page] a deliverable’s line');
    log(null, '[page] a frame gone by then');
    log(mainFrame, '[page] transcript: first read of m/app-2 failed: host_unavailable');
    expect(lines).toEqual(['[page] transcript: first read of m/app-1 failed: timeout', '[page] transcript: first read of m/app-2 failed: host_unavailable']);
  });
});
