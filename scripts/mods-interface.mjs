#!/usr/bin/env node
// Lists what the engine offers a mod on the desktop surface, read off the types it publishes to mod authors, into
// src/renderer/src/engine-surface/interface.generated.json (U1 of the mod client repair). interface.test.ts compares the
// list with MAWS's own table (interface.ts), where each entry is drawn or left out for a reason: so a feature a new
// engine brings fails that test until someone decides. Run it when TESTED_ENGINE_VERSION is raised, and when the test
// says the list is older than that:
//
//   node scripts/mods-interface.mjs <claude-code.d.ts> <engine version>
//
// The engine carries the file: its `plugin-authoring` skill writes it as types/claude-code.d.ts beside the skill, and a
// bundle extracted from the binary has it among its modules.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const OUT = join(fileURLToPath(import.meta.url), '../../src/renderer/src/engine-surface/interface.generated.json');
const NOUNS = ['ui', 'theme', 'audio', 'prompt']; // the calls on `$` that reach a surface
const EVENTS = /^(ui|prompt)\./; // the events one raises, among the engine's own of the same names

/** The interface of the types in `text`, every list sorted. */
export function interfaceOf(text, engine) {
  const source = ts.createSourceFile('claude-code.d.ts', text, ts.ScriptTarget.Latest, true);
  const declared = new Map();
  const visit = (node) => {
    if ((ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node)) && !declared.has(node.name.text)) declared.set(node.name.text, node);
    ts.forEachChild(node, visit);
  };
  visit(source);
  const find = (name) => declared.get(name) ?? fail(`the types declare no ${name}`);
  const nameOf = (member) => (member.name && (ts.isIdentifier(member.name) || ts.isStringLiteral(member.name)) ? member.name.text : null);
  const membersOf = (type) => {
    if (ts.isInterfaceDeclaration(type)) return [...type.members];
    if (ts.isTypeAliasDeclaration(type)) return membersOf(type.type);
    if (ts.isTypeLiteralNode(type)) return [...type.members];
    if (ts.isIntersectionTypeNode(type)) return type.types.flatMap(membersOf);
    if (ts.isTypeReferenceNode(type) && ts.isIdentifier(type.typeName)) return membersOf(find(type.typeName.text));
    return fail(`cannot read the members of ${type.getText(source).slice(0, 80)}`);
  };
  const member = (type, name) => membersOf(type).find((each) => nameOf(each) === name) ?? fail(`no member ${name}`);
  const names = (type) => [...new Set(membersOf(type).map(nameOf).filter((name) => name !== null))].sort();
  // the string literals a type is a choice of, its named parts followed; none for anything else
  const literals = (type) => {
    if (ts.isUnionTypeNode(type)) return type.types.flatMap(literals);
    if (ts.isLiteralTypeNode(type) && ts.isStringLiteral(type.literal)) return [type.literal.text];
    return [];
  };
  const elements = {};
  const values = { ThemeKey: literals(find('ThemeKey').type).sort(), Space: literals(find('Space').type).sort() };
  for (const each of membersOf(member(find('Elements'), 'desktop').type)) {
    const [props] = each.type.typeArguments;
    const element = nameOf(each);
    elements[element] = { props: names(props) };
    for (const prop of membersOf(props)) {
      const choice = prop.type ? literals(prop.type).sort() : [];
      if (choice.length > 0) values[`${element}.${nameOf(prop)}`] = choice;
    }
  }
  for (const element of ['Box', 'Text']) elements[element].hover = names(find(`${element}HoverProps`));
  const sites = literals(find('RenderComponent').type).sort();
  const dollar = find('CoreEngineInterface');
  const calls = NOUNS.flatMap((noun) => names(member(dollar, noun).type).map((name) => `$.${noun}.${name}`)).sort();
  const events = names(find('EngineEventOf')).filter((name) => EVENTS.test(name));
  return { engine, places: sites, elements, values, calls, events };
}

const fail = (message) => {
  throw new Error(`mods-interface: ${message}`);
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [types, engine] = process.argv.slice(2);
  if (!types || !/^\d+\.\d+\.\d+$/.test(engine ?? '')) fail('usage: node scripts/mods-interface.mjs <claude-code.d.ts> <engine version>');
  writeFileSync(OUT, `${JSON.stringify(interfaceOf(readFileSync(types, 'utf8'), engine), null, 1)}\n`);
}
