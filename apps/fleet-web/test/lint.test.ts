// What the page's own code may not write (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M2; the
// composite's V6), proven by linting scratch sources at a path of the page under the repository's eslint.config.js: no
// string written as HTML or run as code, nothing of desk-web, nothing of Node; its suites, which never ship, are free.
import { resolve } from 'node:path';
import { ESLint } from 'eslint';
import { beforeAll, describe, expect, it } from 'vitest';

const ROOT = resolve(import.meta.dirname, '../../..');
const PAGE = 'apps/fleet-web/src/__lint_fixture__.tsx';
let eslint: ESLint;
beforeAll(() => {
  eslint = new ESLint({ cwd: ROOT });
});

async function rulesFired(code: string, file = PAGE): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: resolve(ROOT, file) });
  return result.messages.map((message) => message.ruleId ?? message.message);
}

const SINKS: Array<[string, string]> = [
  ['dangerouslySetInnerHTML', 'export const A = (p: { h: string }) => <div dangerouslySetInnerHTML={{ __html: p.h }} />;\n'],
  ['srcDoc', 'export const A = (p: { h: string }) => <iframe srcDoc={p.h} />;\n'],
  ['innerHTML', 'export const f = (e: HTMLElement, h: string) => { e.innerHTML = h; };\n'],
  ['outerHTML', 'export const f = (e: HTMLElement, h: string) => { e.outerHTML = h; };\n'],
  ['insertAdjacentHTML', "export const f = (e: HTMLElement, h: string) => e.insertAdjacentHTML('beforeend', h);\n"],
  ['srcdoc', 'export const f = (e: HTMLIFrameElement, h: string) => { e.srcdoc = h; };\n'],
  ['createContextualFragment', 'export const f = (r: Range, h: string) => r.createContextualFragment(h);\n'],
  ['document.write', 'export const f = (h: string) => document.write(h);\n'],
  ['eval', 'export const f = (s: string) => eval(s);\n'],
  ['window.eval', 'export const f = (s: string) => window.eval(s);\n'],
  ['new Function', "export const f = (s: string) => new Function('x', s);\n"],
];

describe('the page’s own code', () => {
  it.each(SINKS)('may not write a string as HTML or run it: %s', async (_what, code) => {
    const fired = await rulesFired(code);
    expect(fired.some((rule) => rule === 'no-restricted-syntax' || rule === 'no-restricted-properties'), fired.join(', ')).toBe(true);
  });

  it('may not import desk-web, nor a Node module', async () => {
    for (const code of ["export { x } from '../../desk-web/src/push/device';\n", "export { x } from 'desk-web/src/x';\n", "export { readFileSync } from 'node:fs';\n", "export { join } from 'path';\n"]) {
      expect(await rulesFired(code), code).toContain('no-restricted-imports');
    }
  });

  it('may not load script at run time in the service worker, which still keeps the page’s rules', async () => {
    const WORKER = 'apps/fleet-web/src/sw/__lint_fixture__.ts';
    expect(await rulesFired("importScripts('/api/store/x.js');\nexport {};\n", WORKER)).toContain('no-restricted-globals');
    expect(await rulesFired("self.importScripts('/api/store/x.js');\nexport {};\n", WORKER)).toContain('no-restricted-properties');
    expect(await rulesFired("export const f = () => import('/api/store/x.js');\n", WORKER)).toContain('no-restricted-syntax');
    expect(await rulesFired('export const f = (e: HTMLElement, h: string) => { e.innerHTML = h; };\n', WORKER)).toContain('no-restricted-properties');
    expect(await rulesFired("export const f = (s: string) => eval(s);\n", WORKER)).toContain('no-restricted-syntax');
  });

  it('may draw text, and its suites are free of the rule', async () => {
    expect(await rulesFired('export const A = (p: { t: string }) => <p>{p.t}</p>;\n')).toEqual([]);
    expect(await rulesFired('export const f = (e: HTMLElement, h: string) => { e.innerHTML = h; };\n', 'apps/fleet-web/src/__lint_fixture__.test.tsx')).toEqual([]);
  });
});
