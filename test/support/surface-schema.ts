// A surface's registration held to one of the sheet pin's own surface schemas (`schema/surface.schema.json` for version
// 1, which the composite's X4 names for the board's registration too; `schema/surface.v2.schema.json` for the cards
// registration, C6.4's §S1), read from test/fixtures/sheet/set/ at each call and never copied, so a test follows the pin
// when it moves. No JSON Schema validator joins the dependencies (C3's S4): this reads the few keywords those schemas
// use, and refuses a schema that uses any other, so it cannot pass a value by not knowing a rule.
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const SCHEMAS = join(__dirname, '../fixtures/sheet/set/schema');

type Rule = {
  type?: string;
  pattern?: string;
  enum?: unknown[];
  const?: unknown;
  minimum?: number;
  minLength?: number;
  maxLength?: number;
  items?: Rule;
  maxItems?: number;
};
const KNOWN_TOP = new Set(['$defs', '$schema', 'additionalProperties', 'properties', 'required', 'title', 'type']);
const KNOWN_RULE = new Set(['type', 'pattern', 'enum', 'const', 'minimum', 'minLength', 'maxLength', 'items', 'maxItems']);
const KNOWN_TYPE = new Set(['string', 'integer', 'array']);

/**
 * What of `value` the pin's surface schema refuses; empty when it holds. `schemaFile` names the schema under `schema/` (a
 * path elsewhere: a test's own schema). The schema's keywords are checked whole before the value is read.
 */
export function surfaceSchemaErrors(value: unknown, schemaFile = 'surface.schema.json'): string[] {
  const schema = JSON.parse(readFileSync(resolve(SCHEMAS, schemaFile), 'utf8')) as { type: string; additionalProperties: boolean; properties: Record<string, Rule>; required: string[] };
  for (const key of Object.keys(schema)) if (!KNOWN_TOP.has(key)) throw new Error(`the surface schema uses ${key}, which this reader does not know`);
  for (const [name, rule] of Object.entries(schema.properties)) known(rule, name); // the whole schema, whatever the value holds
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
    errors.push(...ruleErrors(rule, field, name));
  }
  return errors;
}

/** Throws where `rule`, or a rule nested in it, uses a keyword or a type this reader does not know. */
function known(rule: Rule, name: string): void {
  for (const key of Object.keys(rule)) if (!KNOWN_RULE.has(key)) throw new Error(`the surface schema's ${name} uses ${key}, which this reader does not know`);
  if (rule.type !== undefined && !KNOWN_TYPE.has(rule.type)) throw new Error(`the surface schema's ${name} is of type ${rule.type}, which this reader does not know`);
  if (rule.items !== undefined) known(rule.items, `${name}[]`);
}

function ruleErrors(rule: Rule, field: unknown, name: string): string[] {
  const errors: string[] = [];
  if (rule.type === 'string' && typeof field !== 'string') errors.push(`${name} is not a string`);
  if (rule.type === 'integer' && !Number.isInteger(field)) errors.push(`${name} is not an integer`);
  if (rule.type === 'array' && !Array.isArray(field)) errors.push(`${name} is not a list`);
  if (rule.pattern !== undefined && (typeof field !== 'string' || !new RegExp(rule.pattern, 'u').test(field))) errors.push(`${name} does not match ${rule.pattern}`);
  if (rule.enum !== undefined && !rule.enum.includes(field)) errors.push(`${name} is not one of ${rule.enum.join(', ')}`);
  if ('const' in rule && field !== rule.const) errors.push(`${name} is not ${String(rule.const)}`);
  if (rule.minimum !== undefined && !(typeof field === 'number' && field >= rule.minimum)) errors.push(`${name} is below ${rule.minimum}`);
  if (rule.minLength !== undefined && !(typeof field === 'string' && [...field].length >= rule.minLength)) errors.push(`${name} is shorter than ${rule.minLength}`);
  if (rule.maxLength !== undefined && !(typeof field === 'string' && [...field].length <= rule.maxLength)) errors.push(`${name} is longer than ${rule.maxLength}`);
  if (rule.maxItems !== undefined && !(Array.isArray(field) && field.length <= rule.maxItems)) errors.push(`${name} holds more than ${rule.maxItems}`);
  const items = rule.items;
  if (items !== undefined && Array.isArray(field)) field.forEach((item: unknown, at) => errors.push(...ruleErrors(items, item, `${name}[${at}]`)));
  return errors;
}
