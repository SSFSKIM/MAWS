import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { firstReadFailedLine, readAfterFailureLine } from '@shared/app/page-log';
import { forwardPageLog, type LoggedContents } from './page-log';

// A window's contents: its main frame, and console-message events naming the frame that logged them.
function contents() {
  const emitter = new EventEmitter();
  const mainFrame = { url: 'file:///app/index.html' };
  const fake = Object.assign(emitter, { mainFrame }) as unknown as LoggedContents;
  const log = (frame: object | null, message: string) => emitter.emit('console-message', { message, frame });
  return { fake, mainFrame, log };
}

const REF = 'machine-ref-00000001'; // a MachineRef's shape
const KEY = `${REF}/0f6e2c1a-5b7d-4e8f-9a0b-1c2d3e4f5a6b`;

describe('the page’s lines for main’s log', () => {
  it('writes the main frame’s first-read failures, in order, as main words them', () => {
    const { fake, mainFrame, log } = contents();
    const lines: string[] = [];
    forwardPageLog(fake, (line) => lines.push(line));
    log(mainFrame, firstReadFailedLine(KEY, 'timeout'));
    log(mainFrame, 'an ordinary console line');
    log({ url: 'maws-artifact://a/index.html' }, firstReadFailedLine(KEY, 'internal')); // a deliverable's frame
    log(null, firstReadFailedLine(KEY, 'internal')); // a frame gone by then
    log(mainFrame, firstReadFailedLine(`${REF}/app-2`, 'host_unavailable'));
    expect(lines).toEqual([`[page] transcript: first read of ${KEY} failed: timeout`, `[page] transcript: first read of ${REF}/app-2 failed: host_unavailable`]);
  });

  it('drops any other [page] line: a key with a newline or a path, an unknown code, a key past its bound or not an address', () => {
    const { fake, mainFrame, log } = contents();
    const lines: string[] = [];
    forwardPageLog(fake, (line) => lines.push(line));
    for (const message of [
      firstReadFailedLine(`${REF}/app-1\n2026-12-02T00:00:00.000Z [main] a forged record`, 'timeout'),
      firstReadFailedLine(`${REF}/app-1`, 'timeout\n2026-12-02T00:00:00.000Z [main] a forged record'),
      firstReadFailedLine(`${REF}/../../Users/someone/.ssh/id_ed25519`, 'timeout'),
      firstReadFailedLine(`${REF}/app 1`, 'timeout'),
      firstReadFailedLine(`${REF}/app-1`, 'not_a_code'),
      firstReadFailedLine(`${REF}/${'a'.repeat(65)}`, 'timeout'),
      firstReadFailedLine('short/app-1', 'timeout'),
      firstReadFailedLine('app-1', 'timeout'),
      '[page] transcript: the conversation said something private',
    ]) log(mainFrame, message);
    expect(lines).toEqual([]);
  });

  // board 972: a later read of a key whose first read failed, with that failure's code and the whole ms since it
  it('writes the main frame’s reads after a failure, in order, as main words them', () => {
    const { fake, mainFrame, log } = contents();
    const lines: string[] = [];
    forwardPageLog(fake, (line) => lines.push(line));
    log(mainFrame, readAfterFailureLine(KEY, 'internal', 41_250));
    log({ url: 'maws-artifact://a/index.html' }, readAfterFailureLine(KEY, 'internal', 41_250)); // a deliverable's frame
    log(mainFrame, readAfterFailureLine(`${REF}/app-2`, 'timeout', 0));
    log(mainFrame, readAfterFailureLine(`${REF}/app-3`, 'host_unavailable', 99_999_999)); // the bound: under 10^8 ms
    expect(lines).toEqual([
      `[page] transcript: ${KEY} read after internal in 41250 ms`,
      `[page] transcript: ${REF}/app-2 read after timeout in 0 ms`,
      `[page] transcript: ${REF}/app-3 read after host_unavailable in 99999999 ms`,
    ]);
  });

  it('drops a read after a failure whose key is malformed, whose code is unknown, or whose time is not whole ms within the bound', () => {
    const { fake, mainFrame, log } = contents();
    const lines: string[] = [];
    forwardPageLog(fake, (line) => lines.push(line));
    for (const message of [
      readAfterFailureLine(`${REF}/app-1\n2026-12-02T00:00:00.000Z [main] a forged record`, 'timeout', 5),
      readAfterFailureLine(`${REF}/../../Users/someone/.ssh/id_ed25519`, 'timeout', 5),
      readAfterFailureLine('short/app-1', 'timeout', 5),
      readAfterFailureLine('app-1', 'timeout', 5),
      readAfterFailureLine(`${REF}/app-1`, 'not_a_code', 5),
      readAfterFailureLine(`${REF}/app-1`, 'timeout', 1.5),
      readAfterFailureLine(`${REF}/app-1`, 'timeout', -5),
      readAfterFailureLine(`${REF}/app-1`, 'timeout', Number.NaN),
      readAfterFailureLine(`${REF}/app-1`, 'timeout', Number.POSITIVE_INFINITY),
      readAfterFailureLine(`${REF}/app-1`, 'timeout', 1e21),
      readAfterFailureLine(`${REF}/app-1`, 'timeout', 100_000_000),
      `[page] transcript: ${REF}/app-1 read after timeout in 007 ms`,
      `[page] transcript: ${REF}/app-1 read after timeout in 5 ms\n2026-12-02T00:00:00.000Z [main] a forged record`,
    ]) log(mainFrame, message);
    expect(lines).toEqual([]);
  });
});
