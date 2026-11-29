// A surface's registration held to the sheet pin's own `schema/surface.schema.json` (the composite's X4 names it for the
// board's registration too), read from test/fixtures/sheet/set/ at each call and never copied, so a test follows the pin
// when it moves. No JSON Schema validator joins the dependencies (C3's S4): this reads the few keywords that schema
// uses, and refuses a schema that uses any other, so it cannot pass a value by not knowing a rule.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const SCHEMA = join(__dirname, '../fixtures/sheet/set/schema/surface.schema.json');

type Property = { type?: string; pattern?: string; enum?: unknown[]; const?: unknown; minimum?: number; minLength?: number };
const KNOWN_TOP = new Set(['$defs', '$schema', 'additionalProperties', 'properties', 'required', 'title', 'type']);
const KNOWN_PROPERTY = new Set(['type', 'pattern', 'enum', 'const', 'minimum', 'minLength']);

/** What of `value` the pin's surface schema refuses; empty when it holds. */
export function surfaceSchemaErrors(value: unknown): string[] {
  const schema = JSON.parse(readFileSync(SCHEMA, 'utf8')) as { type: string; additionalProperties: boolean; properties: Record<string, Property>; required: string[] };
  for (const key of Object.keys(schema)) if (!KNOWN_TOP.has(key)) throw new Error(`the surface schema uses ${key}, which this reader does not know`);
  if (schema.type !== 'object' || typeof value !== 'object' || value === null || Array.isArray(value)) return ['not an object'];
  const record = value as Record<string, unknown>;
  const errors: string[] = [];
  for (const name of schema.required) if (!Object.hasOwn(record, name)) errors.push(`${name} is missing`);
  for (const [name, field] of Object.entries(record)) {
    const rule = Object.hasOwn(schema.properties, name) ? schema.properties[name] : undefined; // own properties only: `constructor` is no field
    if (rule === undefined) {
      if (schema.additionalProperties === false) errors.push(`${name} is not a property`);
      continue;
    }
    for (const key of Object.keys(rule)) if (!KNOWN_PROPERTY.has(key)) throw new Error(`the surface schema's ${name} uses ${key}, which this reader does not know`);
    if (rule.type === 'string' && typeof field !== 'string') errors.push(`${name} is not a string`);
    if (rule.type === 'integer' && !Number.isInteger(field)) errors.push(`${name} is not an integer`);
    if (rule.pattern !== undefined && (typeof field !== 'string' || !new RegExp(rule.pattern, 'u').test(field))) errors.push(`${name} does not match ${rule.pattern}`);
    if (rule.enum !== undefined && !rule.enum.includes(field)) errors.push(`${name} is not one of ${rule.enum.join(', ')}`);
    if ('const' in rule && field !== rule.const) errors.push(`${name} is not ${String(rule.const)}`);
    if (rule.minimum !== undefined && !(typeof field === 'number' && field >= rule.minimum)) errors.push(`${name} is below ${rule.minimum}`);
    if (rule.minLength !== undefined && !(typeof field === 'string' && [...field].length >= rule.minLength)) errors.push(`${name} is shorter than ${rule.minLength}`);
  }
  return errors;
}
