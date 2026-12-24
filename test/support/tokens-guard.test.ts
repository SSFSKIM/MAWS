import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findTokenViolations, scanRendererSources } from './tokens-guard';

describe('renderer uses tokens only', () => {
  it('rejects colour literals and palette classes', () => {
    const source = [
      'const a = { color: "#fff" };',
      'const b = "rgb(1,2,3)";',
      '<div className="bg-red-500" />',
    ].join('\n');
    expect(findTokenViolations(source).map((v) => [v.line, v.match])).toEqual([
      [1, '#fff'],
      [2, 'rgb('],
      [3, 'bg-red-500'],
    ]);
  });

  it('holds for every renderer source outside tokens.css', () => {
    const violations = scanRendererSources();
    expect(violations.map((v) => `${v.file}:${v.line} ${v.match}`)).toEqual([]);
  });

  // The question sheet's C4: the local page's own components draw with the app's tokens too (§P)
  it("holds for the sheet page's own sources", () => {
    const violations = scanRendererSources(join(__dirname, '../../apps/sheet-page/src'));
    expect(violations.map((v) => `${v.file}:${v.line} ${v.match}`)).toEqual([]);
  });

  // Fleet View FV1: Fleet Web's page draws with the app's tokens too, light only
  it("holds for Fleet Web's own sources", () => {
    const violations = scanRendererSources(join(__dirname, '../../apps/fleet-web/src'));
    expect(violations.map((v) => `${v.file}:${v.line} ${v.match}`)).toEqual([]);
  });
});
