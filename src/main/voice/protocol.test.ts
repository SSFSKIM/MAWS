import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HelperEventSchema, LineSplitter } from './protocol';

// One line per event kind, as the helper writes them (M1; `native/voice-helper/main.swift` is the source of truth).
const FIXTURE = resolve(__dirname, '../../../test/fixtures/voice/helper-lines.jsonl');
const lines = readFileSync(FIXTURE, 'utf8').split('\n').filter(Boolean);

describe('voice helper protocol lines parse', () => {
  it('parses every fixture line as its own kind, one line per kind', () => {
    const kinds = lines.map((line) => HelperEventSchema.parse(JSON.parse(line)).type);
    expect(kinds).toEqual(['ready', 'probe', 'permission', 'started', 'partial', 'final', 'cancelled', 'error']);
  });
});

describe('the helper line splitter', () => {
  it('joins lines across chunks and keeps a partial line until its newline', () => {
    const out: string[] = [];
    const splitter = new LineSplitter(16, (line) => out.push(line), () => {});
    splitter.push('{"a"');
    splitter.push(':1}\n{"b":2}\n{"c"');
    expect(out).toEqual(['{"a":1}', '{"b":2}']);
    splitter.push(':3}\n');
    expect(out).toEqual(['{"a":1}', '{"b":2}', '{"c":3}']);
  });
});
