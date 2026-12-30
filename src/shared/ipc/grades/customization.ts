// OX9 grades of `customization.*` (`../grades.ts`; M4's rubric in docs/doperpowers/plans/2026-10-27-p5-o1-seams.md).
import type { CommandGrades } from '../grades';

export const grades = {
  'customization.inventory': 'spawn', // a machine-wide read that feeds a spawn
  'customization.beside': 'client', // RW10 G11: what this app read of another machine under that machine's own rules
  'customization.list': 'client',
  'customization.change': 'client', // main's act, which that machine grades
  'customization.changing': 'client',
  'customization.both': 'client', // P4: this app's read of that machine, under its rules
  'customization.skillFile': 'client', // UX wave U11: this app's Finder, on this machine's inventory
  // main-only
  'customization.serverEndpoints': 'internal',
  'customization.look': 'internal', // RW10 G11: the endpoint's and main's own
  'customization.apply': 'internal', // the endpoint's, as the three are
  'customization.applyStop': 'internal',
  'customization.applyConnector': 'internal',
  'customization.applyVisit': 'internal',
  'customization.connectors': 'internal', // their keys are in it: main's alone
  'customization.options': 'internal', // a value can be a key: main's alone, for a list its person makes
  'customization.applied': 'internal',
  'customization.applySettings': 'internal',
  'customization.applyMaws': 'internal',
  'customization.applyFiles': 'internal',
  'customization.text': 'internal', // the endpoint's
} as const satisfies CommandGrades<'customization'>;
