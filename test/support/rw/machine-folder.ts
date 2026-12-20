import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// machine.folders.list reads directory entries, not file contents. Count
// those reads in mawsd only after the synthetic child exists. The observer
// retains neither filenames nor paths, even in the private result file.
export function folderProbe(root: string, home: string, ordinal: number, barrier: string) {
  const file = join(root, 'folder-watch.cjs');
  const log = join(root, 'folder-reads');
  writeFileSync(log, barrier + '\n');
  writeFileSync(file, `
const { appendFileSync } = require('node:fs');
const fs = require('node:fs/promises');
const readdir = fs.readdir;
const ranges = new Map(${JSON.stringify([[home, 'Work-' + ordinal], [join(home, 'Work-' + ordinal), 'Inside-' + ordinal]])});
fs.readdir = async function (path, options) {
  const entries = await readdir.apply(this, arguments);
  const marker = ranges.get(path);
  if (marker && options?.withFileTypes && entries.some(entry => entry.name === marker && entry.isDirectory())) {
    appendFileSync(${JSON.stringify(log)}, marker.startsWith('Work-') ? 'H' : 'F');
  }
  return entries;
};
`);
  return file;
}

export function folderReads(root: string, barrier: string) {
  const [origin, trace] = readFileSync(join(root, 'folder-reads'), 'utf8').split('\n');
  if (origin !== barrier || !/^[HF]*$/.test(trace)) throw new Error('unmatched folder observation');
  return { reads: trace.length, repeated: trace.length - new Set(trace).size, entered: /^H+F/.test(trace) };
}
