// X2 `sheet.*` (the question sheet's C3, M2; docs/doperpowers/plans/2026-11-23-question-sheet-c3-maws-app.md §D): what
// crosses the wire is what the service answers, every session is named in the engine's id form, and the event reaches
// a window of this machine and no linked machine's.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MACHINE_EVENTS } from '../schema';
import { classifyWireChange, type WireManifest } from '../wire';
import { validateCommandInput, validateCommandOutput, validateEventPayload } from '../validate';
import { commands, events } from './sheet';
import { SheetModelSchema } from '../../sheet/model';
import { wireModel } from '../../sheet/read';
import { readerModel } from '../../../../test/support/sheet-records';

const FIXTURES = join(__dirname, '../../../../test/fixtures/sheet/set/fixtures');
const SESSION = '5eed0000-0000-4000-8000-000000000004';
const summary = { session: SESSION, appSessionId: null, title: null, live: null, seq: 2, open: 1, queued: 0, pending: 0, hidden: 0, oldestAskedAt: '2026-11-23T09:59:00.000Z', unreadable: false };

describe('the sheet namespace on the wire', () => {
  // The branch review: page 0 of a view lists the questions a fallback withdrew, at most 200, each header within 60
  it('takes a view’s withdrawn questions, bounded', () => {
    const page = { v: 1, session: SESSION, exists: true, seq: 1, cut: '0'.repeat(32), page: 0, pages: 1, items: [], door: { known: false } };
    const entry = (n: number) => ({ id: `q${n}`, revision: 1, at: '2026-11-23T10:00:00.000Z', header: 'Auth method' });
    expect(validateCommandOutput('sheet.view', { ...page, withdrawn: [entry(1)] }).ok).toBe(true);
    expect(validateCommandOutput('sheet.view', { ...page, withdrawn: Array.from({ length: 200 }, (_, i) => entry(i + 1)) }).ok).toBe(true);
    expect(validateCommandOutput('sheet.view', { ...page, withdrawn: Array.from({ length: 201 }, (_, i) => entry(i + 1)) }).ok).toBe(false);
    expect(validateCommandOutput('sheet.view', { ...page, withdrawn: [{ ...entry(1), header: 'h'.repeat(61) }] }).ok).toBe(false);
    expect(validateCommandOutput('sheet.cards', { page: { ...page, withdrawn: [entry(1)] }, unreadable: false, fresh: true }).ok).toBe(true);
  });

  it('is the machine’s, eleven commands and one event, and the event is among the machine host’s', () => {
    expect(Object.fromEntries(Object.entries(commands).map(([name, spec]) => [name, spec.owner]))).toEqual({
      'sheet.list': 'machine', 'sheet.read': 'machine', 'sheet.put': 'machine', 'sheet.body': 'machine', 'sheet.upload': 'machine',
      'sheet.view': 'machine', 'sheet.lookup': 'machine', 'sheet.session': 'machine', // the question sheet's C6.1
      'sheet.cards': 'machine', 'sheet.cardsBody': 'machine', // the question sheet's C6.3
      'sheet.file': 'machine', // the question sheet's C9, Track V
    });
    expect(Object.keys(events)).toEqual(['sheet.changed']);
    expect(MACHINE_EVENTS).toContain('sheet.changed');
  });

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

  it('carries any count of lines to the service, which answers a refusal (no bound here)', () => {
    const line = (i: number) => ({ v: 1, key: `maws-${String(i).padStart(8, '0')}`, kind: 'dismiss', id: 'q1', by: 'maws' });
    expect(validateCommandInput('sheet.put', { session: SESSION, lines: Array.from({ length: 51 }, (_, i) => line(i)) }).ok).toBe(true);
    expect(validateCommandInput('sheet.put', { session: SESSION, lines: [{ ...line(1), at: '2026-11-23T10:00:00.000Z' }] }).ok, 'a surface writes no `at`').toBe(false);
  });

  it('answers every model of the pin, the door’s three states, and the door’s results and refusals', () => {
    const doors = [{ known: false }, { known: true, available: true }, { known: true, available: false, reason: 'No sminos is installed.' }];
    for (const door of doors) expect(validateCommandOutput('sheet.list', { sessions: [summary], door }).ok, JSON.stringify(door)).toBe(true);
    expect(validateCommandOutput('sheet.list', { sessions: [], door: { known: true } }).ok).toBe(false);
    for (const name of readdirSync(FIXTURES)) {
      for (const side of ['before', 'after'] as const) {
        const raw = readerModel(name, side); // the model this build's reader computes, as the handler carries it (H4)
        const model = raw === null ? null : wireModel(SheetModelSchema.parse(raw));
        expect(validateCommandOutput('sheet.read', { model, door: { known: false } }).ok, `${name} ${side}`).toBe(true);
      }
    }
    expect(validateCommandOutput('sheet.put', { ok: true, results: [{ key: 'maws-00000001', state: 'queued' }, { key: 'maws-00000002', state: 'applied', kind: 'answer', at: '2026-11-23T10:00:00.000Z', verdict: 'applied' }] }).ok).toBe(true);
    expect(validateCommandOutput('sheet.put', { ok: false, why: 'busy', message: 'The sheet was busy; send again.' }).ok).toBe(true);
    // the branch review: a fallback's refusal names the session the conversation moved on to; no other refusal does
    expect(validateCommandOutput('sheet.put', { ok: false, why: 'refused', message: 'moved on', successor: SESSION }).ok).toBe(true);
    expect(validateCommandOutput('sheet.put', { ok: false, why: 'busy', message: 'moved on', successor: SESSION }).ok).toBe(false);
    expect(validateCommandOutput('sheet.put', { ok: false, why: 'refused', message: 'moved on', successor: 'x' }).ok).toBe(false);
    expect(validateCommandOutput('sheet.body', { kind: 'image', mediaType: 'image/png', data: 'iVBORw0KGgo=' }).ok).toBe(true);
    expect(validateCommandOutput('sheet.body', { kind: 'image', mediaType: 'image/svg+xml', data: '' }).ok).toBe(false);
    expect(validateCommandOutput('sheet.upload', { ok: true, path: 'uploads/maws-0.png' }).ok).toBe(true);
    expect(validateEventPayload('sheet.changed', { session: SESSION, summary }).ok).toBe(true);
    expect(validateEventPayload('sheet.changed', { session: SESSION, summary: null }).ok).toBe(true);
  });
});

const committed = () => JSON.parse(readFileSync(join(__dirname, '../wire-manifest.json'), 'utf8')) as WireManifest;

// The question sheet's C8 (M3): each property C8 added to the sheet namespace, as the classifier names it
const outcomes = (at: string) => [0, 1].flatMap((i) => [`${at}.oneOf.${i}.properties.notDelivered`, `${at}.oneOf.${i}.properties.seam`]);
const model = 'commands.sheet.read.output.properties.model.anyOf.0.properties';
const C8_ADDED = [
  ...outcomes('commands.sheet.cards.output.properties.page.properties.items.items.anyOf.0.properties.outcome'),
  'commands.sheet.list.output.properties.sessions.items.properties.keeper',
  'commands.sheet.list.output.properties.sessions.items.properties.movedTo',
  'commands.sheet.list.output.properties.sessions.items.properties.notDelivered',
  'commands.sheet.lookup.output.properties.closed.additionalProperties.oneOf.2.properties.reason',
  'commands.sheet.put.input.properties.judged',
  'commands.sheet.put.output.oneOf.1.properties.moved',
  `${model}.closed.additionalProperties.oneOf.2.properties.reason`,
  `${model}.fallback`,
  `${model}.formerKeepers`,
  `${model}.keeper`,
  `${model}.keeperGen`,
  ...outcomes(`${model}.pending.items`),
  ...outcomes('commands.sheet.view.output.properties.items.items.anyOf.0.properties.outcome'),
  'events.sheet.changed.properties.summary.anyOf.0.properties.keeper',
  'events.sheet.changed.properties.summary.anyOf.0.properties.movedTo',
  'events.sheet.changed.properties.summary.anyOf.0.properties.notDelivered',
  // M4 (N21): what a remote answer says of the record it read, the keeper `sheet.session` answers the binding of, and a
  // summary's `moved` in place of `movedTo`
  ...['view', 'lookup', 'cards'].flatMap((name) => [`commands.sheet.${name}.output.properties.keeper`, `commands.sheet.${name}.output.properties.keeperGen`]),
  ...[0, 1].flatMap((i) => [`commands.sheet.cardsBody.output.oneOf.${i}.properties.keeper`, `commands.sheet.cardsBody.output.oneOf.${i}.properties.keeperGen`]),
  ...[0, 1, 2].flatMap((i) => [`commands.sheet.body.output.oneOf.${i}.properties.keeper`, `commands.sheet.body.output.oneOf.${i}.properties.keeperGen`]),
  'commands.sheet.session.output.properties.keeper',
  'commands.sheet.list.output.properties.sessions.items.properties.moved',
  'events.sheet.changed.properties.summary.anyOf.0.properties.moved',
  // M4's fix round: an answer's provenance says whether the record fell back; `sheet.session`'s verification at a
  // hand-over; and a pending stub keeps its outcome's disposition
  ...['view', 'lookup', 'cards'].map((name) => `commands.sheet.${name}.output.properties.fellBack`),
  ...[0, 1].map((i) => `commands.sheet.cardsBody.output.oneOf.${i}.properties.fellBack`),
  ...[0, 1, 2].map((i) => `commands.sheet.body.output.oneOf.${i}.properties.fellBack`),
  'commands.sheet.session.input.properties.verify',
  'commands.sheet.session.output.properties.verified',
  ...['commands.sheet.view.output.properties.items', 'commands.sheet.cards.output.properties.page.properties.items'].flatMap((items) => [`${items}.items.anyOf.5.properties.seam`, `${items}.items.anyOf.5.properties.notDelivered`]),
  // the branch review: a view's page 0 lists the questions a fallback withdrew, and a put refused by a fallback names the
  // session the conversation moved on to
  'commands.sheet.view.output.properties.withdrawn',
  'commands.sheet.cards.output.properties.page.properties.withdrawn',
  'commands.sheet.put.output.oneOf.1.properties.successor',
];

// The manifest less C8's additions, each found where the classifier names it. An entry's name holds dots, so the path
// is read from the longest entry name it starts with.
function withoutC8(manifest: WireManifest): WireManifest {
  const less = structuredClone(manifest);
  for (const path of C8_ADDED) {
    const entry = Object.keys(less.entries).filter((name) => path.startsWith(`${name}.`)).sort((a, b) => b.length - a.length)[0]!;
    const steps = path.slice(entry.length + 1).split('.');
    const key = steps.pop()!;
    const holder = steps.reduce<Record<string, unknown>>((node, step) => node[step] as Record<string, unknown>, less.entries[entry] as Record<string, unknown>);
    expect(holder, path).toHaveProperty(key);
    delete holder[key];
  }
  return less;
}

// The question sheet's C6.3 (M1's Proves): what M1 added to the wire classifies as additions alone. The manifest before
// M1 (6a04e7dc2's) is the committed one less what M1 added: its two commands and `sheet.put`'s `bound`, at minor 67;
// the two were compared whole when this case was written, and differ in nothing else. C8's additions, later, are taken
// off both sides.
describe('the phone’s additions to the wire', () => {
  it('are additive against the manifest before them, with nothing breaking', () => {
    const current = withoutC8(committed());
    const previous = structuredClone(current);
    previous.minor = current.minor - 1;
    delete previous.entries['commands.sheet.cards'];
    delete previous.entries['commands.sheet.cardsBody'];
    delete (previous.entries['commands.sheet.put'] as { input: { properties: Record<string, unknown> } }).input.properties.bound;
    expect(classifyWireChange(previous, current)).toEqual({ additive: ['commands.sheet.cards', 'commands.sheet.cardsBody', 'commands.sheet.put.input.properties.bound'], breaking: [] });
    expect(current.entries['commands.sheet.put']).toMatchObject({ input: { required: ['session', 'lines'] } });
  });
});

// C8 (M3): a moved conversation's members on the wire are optional properties alone (§T7), so a minor carries them, and
// a build of the minor before reads past them; `moved` keeps `why` among its five (an enum's new value is a major's)
describe('a moved conversation’s additions to the wire', () => {
  it('are additive against the manifest before them, with nothing breaking', () => {
    const current = committed();
    const previous = withoutC8(current);
    previous.minor = current.minor - 1;
    const change = classifyWireChange(previous, current);
    expect({ additive: [...change.additive].sort(), breaking: change.breaking }).toEqual({ additive: [...C8_ADDED].sort(), breaking: [] });
  });

  it('carries a judged put, its `moved` refusal, and a model and a summary with the keeper members', () => {
    const judged = { keeper: SESSION, keeperGen: 2 };
    expect(validateCommandInput('sheet.put', { session: SESSION, lines: [], judged }).ok).toBe(true);
    expect(validateCommandInput('sheet.put', { session: SESSION, lines: [], judged: { ...judged, keeper: 'app-1' } }).ok, 'a keeper in the engine’s id form').toBe(false);
    expect(validateCommandInput('sheet.put', { session: SESSION, lines: [], judged: { ...judged, extra: 1 } }).ok).toBe(false);
    expect(validateCommandOutput('sheet.put', { ok: false, why: 'busy', message: 'm', moved: judged }).ok).toBe(true);
    expect(validateCommandOutput('sheet.put', { ok: false, why: 'moved', message: 'm' }).ok, 'no new `why`').toBe(false);
    for (const why of ['unavailable', 'no-sheet', 'refused', 'failed']) expect(validateCommandOutput('sheet.put', { ok: false, why, message: 'm', moved: judged }).ok, `\`moved\` with ${why}`).toBe(false);
    for (const moved of [{ ...judged, keeper: 'app-1' }, { ...judged, keeperGen: -1 }, { keeper: SESSION }, { ...judged, extra: 1 }]) expect(validateCommandOutput('sheet.put', { ok: false, why: 'busy', message: 'm', moved }).ok, JSON.stringify(moved)).toBe(false);
    expect(validateCommandOutput('sheet.list', { sessions: [{ ...summary, keeper: SESSION }], door: { known: false } }).ok).toBe(true);
    expect(validateCommandOutput('sheet.list', { sessions: [{ ...summary, notDelivered: 2, movedTo: SESSION }], door: { known: false } }).ok).toBe(true);
    expect(validateCommandOutput('sheet.list', { sessions: [{ ...summary, notDelivered: 0 }], door: { known: false } }).ok, 'present only where there are some').toBe(false);
  });
});
