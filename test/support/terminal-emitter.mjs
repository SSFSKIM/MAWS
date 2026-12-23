// What the terminals diagnostic runs in each shell (e2e/support/load-terminals.ts, MAWS #1049): log-like lines, each
// numbered, so the emulator's own buffer proves which of them it took in.
//
//   node terminal-emitter.mjs fill <lines>             lines 1 to <lines> at once, then `fill done <lines>`
//   node terminal-emitter.mjs stream <everyMs> <from>  one line every <everyMs>, numbered from <from>, until a Ctrl-C (or
//                                                      ten minutes), then `stream done <last>`
import { Buffer } from 'node:buffer';
import { writeSync } from 'node:fs';
import process from 'node:process';
import { clearInterval, clearTimeout, setInterval, setTimeout } from 'node:timers';

// 54 columns drawn (load-terminals.ts LINE_COLS), so a line is one row; two pens, as a dev server's log has
const line = (n) => `\x1b[90m12:00:00\x1b[0m \x1b[32minfo\x1b[0m #${String(n).padStart(7, '0')} GET /assets/app.js 200 in 12 ms\r\n`;
const put = (text) => {
  // a pty's queue can be full (the host pauses it past its watermark): the rest is written once it drains
  for (let rest = Buffer.from(text); rest.length > 0; ) {
    try {
      rest = rest.subarray(writeSync(1, rest));
    } catch (error) {
      if (error.code !== 'EAGAIN') throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
    }
  }
};

const [mode, count, from] = process.argv.slice(2);
if (mode === 'fill') {
  for (let n = 1; n <= Number(count); n += 1) put(line(n));
  put(`fill done ${count}\r\n`);
} else if (mode === 'stream') {
  let last = Number(from) - 1;
  const timer = setInterval(() => put(line((last += 1))), Number(count));
  const end = () => {
    clearInterval(timer);
    clearTimeout(limit);
    put(`\r\nstream done ${last}\r\n`);
  };
  const limit = setTimeout(end, 10 * 60_000);
  process.once('SIGINT', end);
} else throw new Error('terminal-emitter.mjs fill <lines> | stream <everyMs> <from>');
