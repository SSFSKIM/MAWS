// Parent Decision Log 28 (docs/doperpowers/plans/2026-10-12-p3-co-work.md; the P3-A document's constraints): exactly
// one copy of `@y/y`, `lib0` and `prosemirror-model`. A second `@y/y` trips v14's duplicate-import guard and breaks
// `instanceof` between the binding and `@y/protocols`/`@y/prosemirror`; a second `prosemirror-model` breaks the Tiptap
// binding. Every package that uses one resolves the same installed copy.
import { existsSync, realpathSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
// For each pinned package, the packages whose imports of it must land on the one copy.
const CONSUMERS = {
  '@y/y': ['@y/protocols', '@y/prosemirror'],
  lib0: ['@y/y', '@y/protocols', '@y/prosemirror'],
  'prosemirror-model': ['@tiptap/pm', '@tiptap/core', 'prosemirror-state', 'prosemirror-view', '@y/prosemirror'],
} as const;

// The directory of the package `name` as an import from `fromDir` finds it: Node's lookup through each
// `node_modules` from `fromDir` upward, so a nested copy under a consumer is found before the hoisted one.
function packageDir(name: string, fromDir: string): string {
  for (let dir = fromDir; ; dir = dirname(dir)) {
    const candidate = resolve(dir, 'node_modules', name);
    if (existsSync(resolve(candidate, 'package.json'))) return realpathSync(candidate);
    if (dirname(dir) === dir) throw new Error(`${name} is not installed above ${fromDir}`);
  }
}

describe('one copy each of @y/y, lib0 and prosemirror-model', () => {
  it.each(Object.keys(CONSUMERS) as (keyof typeof CONSUMERS)[])('every consumer of %s resolves the root’s copy', (name) => {
    const root = packageDir(name, ROOT);
    for (const consumer of CONSUMERS[name]) expect(packageDir(name, packageDir(consumer, ROOT)), `${name} from ${consumer}`).toBe(root);
  });
});
