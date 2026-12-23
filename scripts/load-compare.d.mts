// The types of scripts/load-compare.mjs, for test/support/load.ts, which re-exports its verdict (Interfaces §B).
export function floorOf(metric: string): number;
export function verdict(input: { a1: number; a2: number; b: number; better: 'lower' | 'higher'; baselineSpread: number; floor: number }): { verdict: 'win' | 'same' | 'flagged'; tolerance: number };
export function repeatGroupOf(window: string, metric: string): 'e2e:load-ab' | 'e2e:load-ab-idle' | 'e2e:load-ab-stream';
export const PRIMARY: readonly { id: string; windows: readonly string[]; metric: RegExp }[];
export const INFORMATION: readonly { id: string; windows: readonly string[]; metric: RegExp }[];
export interface CompareRow {
  id: string;
  window: string;
  metric: string;
  process: string;
  unit: string;
  a1: number | null;
  a2: number | null;
  b: number | null;
  verdict?: 'win' | 'same' | 'flagged' | 'void' | 'unavailable' | 'missing' | 'probe' | 'info';
  tolerance?: number;
  repeat?: string;
  reasons?: string[];
}
export function compare(summary: unknown): CompareRow[];
export function lines(summary: unknown): string[];
export function events(summary: unknown): string[];
export function uncollected(summary: unknown): string[];
