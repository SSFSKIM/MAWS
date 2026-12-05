// The sealed frame's policy (the Task Board's B7, §33, Y27): what each directive allows, read as a browser reads them, so
// a token or a source added later is a failure here before it is a frame that can do more.
import { describe, expect, it } from 'vitest';
import { SEALED_DOCUMENT_MAX, SEALED_FRAME_POLICY } from './policy';

const directives = new Map(SEALED_FRAME_POLICY.split(';').map((part) => part.trim().split(/\s+/)).map(([name, ...values]) => [name!, values]));

describe('the sealed frame’s policy', () => {
  it('sandboxes the document with scripts alone: an opaque origin, no popup, no top navigation, no form', () => {
    expect(directives.get('sandbox')).toEqual(['allow-scripts']);
  });

  it('reaches the network over https: and wss: alone, with data:, blob: and inline script; never http: or ws:', () => {
    expect(directives.get('default-src')).toEqual(['https:', 'wss:', 'data:', 'blob:', "'unsafe-inline'", "'unsafe-eval'"]);
    for (const [name, values] of directives) for (const value of values) expect(['http:', 'ws:', '*', "'self'"], `${name} ${value}`).not.toContain(value);
  });

  it('holds no frame, plugin, base or form target of its own, and names nothing else', () => {
    expect(directives.get('frame-src')).toEqual(["'none'"]);
    expect(directives.get('object-src')).toEqual(["'none'"]);
    expect(directives.get('base-uri')).toEqual(["'none'"]);
    expect(directives.get('form-action')).toEqual(["'none'"]);
    expect([...directives.keys()]).toEqual(['sandbox', 'default-src', 'frame-src', 'object-src', 'base-uri', 'form-action']);
  });

  it('bounds a document at 256 KiB', () => {
    expect(SEALED_DOCUMENT_MAX).toBe(262_144);
  });
});
