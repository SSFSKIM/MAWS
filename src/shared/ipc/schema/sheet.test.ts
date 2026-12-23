// X2 `sheet.*` (the question sheet's C3, M2; docs/doperpowers/plans/2026-11-23-question-sheet-c3-maws-app.md §D): what
// crosses the wire is what the service answers, and every session is named in the engine's id form.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { validateCommandInput, validateCommandOutput } from '../validate';
import { SheetModelSchema } from '../../sheet/model';
import { wireModel } from '../../sheet/read';
import { readerModel } from '../../../../test/support/sheet-records';

const FIXTURES = join(__dirname, '../../../../test/fixtures/sheet/set/fixtures');
const SESSION = '5eed0000-0000-4000-8000-000000000004';

describe('the sheet namespace on the wire', () => {
  it('names a session only in the engine’s id form', () => {
    for (const session of ['..', 'a/b', SESSION.toUpperCase(), `${SESSION}\n`, 'app-1', '']) {
      expect(validateCommandInput('sheet.read', { session }).ok, session).toBe(false);
      expect(validateCommandInput('sheet.body', { session, of: { ref: 'a'.repeat(64) } }).ok, session).toBe(false);
      expect(validateCommandInput('sheet.upload', { session, mediaType: 'image/png', data: '' }).ok, session).toBe(false);
      expect(validateCommandInput('sheet.put', { session, lines: [] }).ok, session).toBe(false);
    }
    expect(validateCommandInput('sheet.read', { session: SESSION }).ok).toBe(true);
  });

  it('takes a body request by hash or by an upload’s path with no separator, and no image type but the four', () => {
    expect(validateCommandInput('sheet.body', { session: SESSION, of: { upload: 'uploads/a.png' } }).ok).toBe(true);
    expect(validateCommandInput('sheet.body', { session: SESSION, of: { upload: 'uploads/../state.json' } }).ok).toBe(false);
    expect(validateCommandInput('sheet.body', { session: SESSION, of: { upload: 'refs/a.png' } }).ok).toBe(false);
    expect(validateCommandInput('sheet.upload', { session: SESSION, mediaType: 'image/svg+xml', data: '' }).ok).toBe(false);
  });

  it('answers every model of the pin', () => {
    for (const name of readdirSync(FIXTURES)) {
      for (const side of ['before', 'after'] as const) {
        const raw = readerModel(name, side); // the model this build's reader computes, as the handler carries it (H4)
        const model = raw === null ? null : wireModel(SheetModelSchema.parse(raw));
        expect(validateCommandOutput('sheet.read', { model, door: { known: false } }).ok, `${name} ${side}`).toBe(true);
      }
    }
  });
});
