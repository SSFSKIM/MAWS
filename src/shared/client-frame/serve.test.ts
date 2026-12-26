// What a code frame is served (the mod client repair's U5): the policy, the names, and each module's imports turned into
// addresses at the token. That the frame can reach nothing, and that its worker can be ended, the built app shows
// (e2e/mod-client.spec.ts).
import { describe, expect, it } from 'vitest';
import { fileName, MESSAGE_MAX, POST_MAX, readFromFrame } from './protocol';
import { CODE_FRAME_NAME, codeFrameFiles, codeFramePolicy } from './serve';

const TOKEN = 'ab'.repeat(16);
const AT = `maws-artifact://${TOKEN}/`;

describe('codeFramePolicy', () => {
  it('names the token’s own scripts and one worker, and leaves no other source of any kind', () => {
    const directives = Object.fromEntries(codeFramePolicy(TOKEN).split('; ').map((directive) => [directive.split(' ')[0], directive.split(' ').slice(1).join(' ')]));
    expect(directives).toEqual({ sandbox: 'allow-scripts', 'default-src': "'none'", 'script-src': AT, 'worker-src': 'blob:', 'base-uri': "'none'", 'form-action': "'none'" });
  });
});

describe('codeFrameFiles', () => {
  const KEYS = ['surface:///a.tsx', 'surface:///a.tsx?x', 'claude:surface-runtime'];
  const served = (sources: string[]) => codeFrameFiles(TOKEN, sources.map((source, index) => ({ key: KEYS[index]!, source })));

  it('turns every import of a file into its address, files that import each other included', () => {
    const files = served([
      `import { b } from "surface:///a.tsx?x"; import { h } from "claude:surface-runtime"; export const a = () => b`,
      `export * from "surface:///a.tsx"; const late = import("surface:///a.tsx")`,
      'export const h = 1',
    ]);
    expect(files.get(fileName(0))!.text).toBe(`import { b } from "${AT}1.js"; import { h } from "${AT}2.js"; export const a = () => b`);
    expect(files.get(fileName(1))!.text).toBe(`export * from "${AT}0.js"; const late = import("${AT}0.js")`);
  });

  it('leaves alone a name of no file, and one that is no whole literal', () => {
    const source = `import "surface-unlinked:///a.tsx"; const text = 'surface:///a.tsx'; const longer = "surface:///a.tsxs"`;
    expect(served([source]).get(fileName(0))!.text).toBe(source);
  });

  it('serves the same document, shell and worker whatever the modules are', () => {
    const [one, other] = [served(['a']), served(['b', 'c'])];
    for (const name of [CODE_FRAME_NAME, 'shell.js', 'worker.js']) expect(one.get(name)).toEqual(other.get(name));
    for (const name of ['shell.js', 'worker.js']) expect(() => new Function(`return async () => {${one.get(name)!.text.replaceAll('import.meta', '({})')}}`), name).not.toThrow();
  });
});

describe('readFromFrame', () => {
  it('reads the protocol and nothing beside it', () => {
    expect(readFromFrame('{"type":"schedule","id":3}')).toEqual({ type: 'schedule', id: 3 });
    expect(readFromFrame(JSON.stringify({ type: 'failed', message: 'x'.repeat(2_000) }))).toEqual({ type: 'failed', message: 'x'.repeat(500) });
    for (const data of [{ type: 'loaded' }, 'loaded', '{"type":"open","url":"https://example.com"}', '{"type":"schedule","id":-1}', '{"type":"schedule","id":3,"plugin":"other"}', `"${'x'.repeat(MESSAGE_MAX)}"`, JSON.stringify({ type: 'post', id: 1, data: 'x'.repeat(POST_MAX + 1) })]) expect(readFromFrame(data)).toBeNull();
  });
});
