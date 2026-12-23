// What e2e/terminal.spec.ts runs in a shell to see a reload's replay (ticket 1049): a program that draws, asks what a
// terminal answers by typing (device attributes, the cursor's place, the background colour), and keeps every byte typed to
// it in <file>, until a Ctrl-C.
//
//   node terminal-asker.mjs <file>
import { appendFileSync, writeFileSync } from 'node:fs';
import process from 'node:process';

const [file] = process.argv.slice(2);
writeFileSync(file, '');
process.stdin.setRawMode(true);
process.stdin.on('data', (typed) => {
  if (typed.includes(3)) process.exit(0);
  appendFileSync(file, typed);
});
const rows = Array.from({ length: 200 }, (_, i) => `\x1b[3${i % 8}m${i} 한글 \x1b[1mbold\x1b[0m line\r\n`).join('');
process.stdout.write(`${rows}\x1b[c\x1b[6n\x1b]11;?\x07\x1b[?2004h\x1b[?1hasked everything\r\n`);
