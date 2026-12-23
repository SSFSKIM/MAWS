// U1 of the mod client repair: every place, element, property, word, call and event the engine's published types offer a
// mod on the desktop surface has a decision in MAWS's table, and the table claims nothing the engine no longer has.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TESTED_ENGINE_VERSION } from '../../../engine-host/engine-compat';
import { Look, THEME } from './color';
import { CALLS, EVENTS, HOVER, PLACES, PROPS, VALUES, type Verdict } from './interface';
import { SIZES, STEPS, WEIGHTS, WRAPS } from './style';

interface Offered {
  engine: string;
  places: string[];
  elements: Record<string, { props: string[]; hover?: string[] }>;
  values: Record<string, string[]>;
  calls: string[];
  events: string[];
}
const offered = JSON.parse(readFileSync(join(__dirname, 'interface.generated.json'), 'utf8')) as Offered;

const entries = (section: string, table: Readonly<Record<string, Verdict>>) => Object.entries(table).map(([name, verdict]) => [`${section} ${name}`, verdict] as const);
const nested = (section: string, tables: Readonly<Record<string, Readonly<Record<string, Verdict>>>>) => Object.entries(tables).flatMap(([name, table]) => entries(`${section} ${name}:`, table));
const decided = new Map<string, Verdict>([
  ...entries('place', PLACES), ...nested('prop', PROPS), ...nested('hover', HOVER), ...nested('value', VALUES), ...entries('call', CALLS), ...entries('event', EVENTS),
]);
const elements = Object.entries(offered.elements);
const listed = [
  ...offered.places.map((name) => `place ${name}`),
  ...elements.flatMap(([element, { props, hover = [] }]) => [...props.map((name) => `prop ${element}: ${name}`), ...hover.map((name) => `hover ${element}: ${name}`)]),
  ...Object.entries(offered.values).flatMap(([of, names]) => names.map((name) => `value ${of}: ${name}`)),
  ...offered.calls.map((name) => `call ${name}`),
  ...offered.events.map((name) => `event ${name}`),
];

describe('the engine’s interface to a mod on the desktop surface', () => {
  it('is wholly decided: each entry is drawn, or left out for a reason', () => {
    expect(listed.filter((entry) => !decided.has(entry)), 'new in the engine: decide each in interface.ts').toEqual([]);
    expect([...decided.keys()].filter((entry) => !listed.includes(entry)), 'gone from the engine: remove from interface.ts').toEqual([]);
    for (const [entry, verdict] of decided) expect(verdict, entry).toMatch(/^(drawn|left out: \S.{9,})$/);
  });

  it('was read off an engine no older than the one MAWS is tested with', () => {
    const order = (version: string) => version.split('.').map((part) => part.padStart(6, '0')).join('.');
    expect(order(offered.engine) >= order(TESTED_ENGINE_VERSION), 'run scripts/mods-interface.mjs on the new engine’s types').toBe(true);
  });

  it('has a style behind each word it calls drawn', () => {
    const look = new Look(() => '');
    for (const key of offered.values.ThemeKey) expect(look.paint(key, 'ink'), key).toBeDefined();
    expect(Object.keys(THEME)).toEqual(expect.arrayContaining(offered.values.ThemeKey));
    expect([...STEPS].sort()).toEqual(offered.values.Space);
    expect(Object.keys(SIZES).sort()).toEqual(offered.values['Text.size']);
    expect(Object.keys(WEIGHTS).sort()).toEqual(offered.values['Text.weight']);
    expect([...WRAPS].sort()).toEqual(offered.values['Text.wrap']);
  });
});
