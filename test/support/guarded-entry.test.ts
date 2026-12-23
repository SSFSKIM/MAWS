// The guarded-entry rule's refusals (guarded-entry.ts), over a scratch `out/` of hand-written CommonJS: a bare specifier
// deferred, a path out of `out/`, a chunk that isn't there, a computed specifier and an external no list allows are
// refused, and so is any deferred load of a chunk where the entry admits none. The real build's guarded entries, in
// src/engine-host/bundle-guard.test.ts, are what it admits.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { guardedEntryProblems, loadsOf } from './guarded-entry';

let dir: string | null = null;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = null;
});

/** A scratch out/main with `files` (relative path → text); answers the entry's path and the root. */
function built(files: Record<string, string>): { entry: string; root: string } {
  dir = mkdtempSync(join(tmpdir(), 'guarded-'));
  const root = join(dir, 'out');
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(root, 'main', name, '..'), { recursive: true });
    writeFileSync(join(root, 'main', name), text);
  }
  return { entry: join(root, 'main', 'entry.js'), root };
}

const deferredLoad = (specifier: string) => `return new Lazy(() => Promise.resolve().then(() => require("${specifier}")));`;

describe('the guarded-entry rule', () => {
  // A minified build: one line, no spaces; and a code generator's text (bundled ajv's) that names a require is no load
  it('reads loads the same in a minified file, and none in a string or a template', () => {
    const text = 'const a=require("node:fs");const b=c?Promise.resolve().then(()=>require("./chunks/b.js")):null;x.code=\'require("ajv/dist/runtime/equal").default\';y=_`require("ajv-formats/dist/formats").${n}`;';
    expect(loadsOf('/o/m.js', text)).toEqual({
      loads: [
        { file: '/o/m.js', specifier: 'node:fs', deferred: false },
        { file: '/o/m.js', specifier: './chunks/b.js', deferred: true },
      ],
      computed: 0,
    });
  });

  it('refuses a deferred bare specifier, a path out of out/, a chunk that isn’t there, a computed load and an external not allowed', () => {
    const out = built({
      'entry.js': [deferredLoad('ws'), 'import("electron");', deferredLoad('../../elsewhere/x.js'), deferredLoad('./chunks/missing.js'), 'const m = require(name);', 'const pty = require("node-pty");'].join('\n'),
    });
    const problems = guardedEntryProblems({ ...out, externals: (name) => name === 'zod', deferred: true });
    expect(problems).toHaveLength(6);
    expect(problems).toContain("main/entry.js: 1 load(s) of a computed specifier, which can't be judged");
    expect(problems).toContain('main/entry.js: a deferred load of ws: deferred, only a chunk beside the entry, by a relative path, or a Node builtin');
    expect(problems.filter((p) => p.startsWith('main/entry.js: a deferred load of ../../elsewhere/x.js: outside '))).toHaveLength(1);
    expect(problems).toContain('main/chunks/missing.js: not a file this build emitted');
    expect(problems).toContain('main/entry.js: a deferred load of electron: deferred, only a chunk beside the entry, by a relative path, or a Node builtin');
    expect(problems).toContain('main/entry.js: a load of node-pty: neither a Node builtin nor an allowed external');
  });

  it('refuses every deferred load where the entry admits none, its chunk beside it included', () => {
    const out = built({ 'entry.js': deferredLoad('./chunks/endpoint-2.js'), 'chunks/endpoint-2.js': '' });
    expect(guardedEntryProblems({ ...out, deferred: false })).toEqual(['main/entry.js: a deferred load of ./chunks/endpoint-2.js: this entry admits no deferred load']);
  });
});
