import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUILTIN_MODELS } from '@shared/sessions/models';
import type { ListModelsResponse } from '@shared/wire/control';
import { fixtureLine, RESPONSES } from '../../../test/support/widget-backend';
import { aliasOf, claudeName, defaultTarget, modelAsk, modelName, reportsRequested, rowFor, shortAlias } from './model-label';

const ROOT = join(__dirname, '../../..');
const CATALOGUE = (fixtureLine(ROOT, RESPONSES.list_models) as ListModelsResponse).models; // pass2/auto-routed seq 143: default and opus share claude-opus-5-5[1m]

describe('the alias a model id reads', () => {
  it('names a resolved id by the first named row, never by `default`', () => {
    expect(CATALOGUE[0].value).toBe('default');
    expect(rowFor(CATALOGUE, 'claude-opus-5-5[1m]')?.value).toBe('opus');
    expect(aliasOf('claude-opus-5-5[1m]', CATALOGUE)).toBe('opus');
    expect(aliasOf('claude-sonnet-5[1m]', CATALOGUE)).toBe('sonnet');
    expect(aliasOf('claude-fable-5-1[1m]', CATALOGUE)).toBe('fable');
  });

  it('strips `claude/` from gateway aliases and keeps an OpenRouter row to its model', () => {
    expect(aliasOf('claude/sol', CATALOGUE)).toBe('sol');
    expect(aliasOf('claude/astra', CATALOGUE)).toBe('astra');
    expect(aliasOf('claude/deepseek/deepseek-v4.1-flash[1m]', CATALOGUE)).toBe('deepseek-v4.1-flash');
  });

  it('resolves `default` to the row its resolved model names, on the live catalogue and the built-in one', () => {
    expect(defaultTarget(CATALOGUE)?.value).toBe('opus');
    expect(aliasOf('default', CATALOGUE)).toBe('opus');
    expect(aliasOf('default', BUILTIN_MODELS)).toBe('opus');
  });

  it('names an id no row lists by its family, and anything else as it is', () => {
    expect(aliasOf('claude-haiku-4-5-20251001', [])).toBe('haiku');
    expect(shortAlias('claude-opus-5-5[1m]')).toBe('opus');
    expect(shortAlias('some-model')).toBe('some-model');
  });
});

// UX wave U4a (decision 19; Interfaces I): the model's name, the catalogue row's display name without a qualifier at its
// end, then "Fast" while fast mode is on and the effort in words; one function for the chip, the Environment card and
// Session info.
describe('the model is named as Claude Desktop names it', () => {
  const text = (id: string | null, state?: Parameters<typeof modelName>[2], rows: Parameters<typeof modelName>[1] = CATALOGUE) => modelName(id, rows, state)?.text ?? null;

  it('reads the display name without its qualifier, then Fast, then the effort in words', () => {
    expect(text('opus', { effort: 'high' })).toBe('Opus 5.5 High');
    expect(text('claude-opus-5-5[1m]', { effort: 'high', fast: true })).toBe('Opus 5.5 Fast High');
    expect(text('fable', { effort: 'xhigh' })).toBe('Fable 5.1 Extra high');
    expect(text('claude/astra', { effort: 'high' })).toBe('astra High');
    expect(text('haiku', { effort: null })).toBe('Haiku 4.5'); // the title is the family alone: its version from the id
    expect(text('claude/deepseek/deepseek-v4.1-flash[1m]', { effort: 'max' })).toBe('DeepSeek V4.1 Flash Max'); // "(OpenRouter)" is a qualifier too
    expect(text('opus', { effort: 'turbo' })).toBe('Opus 5.5 turbo'); // a value outside the table as it is
    expect(text('opus', { fast: false })).toBe('Opus 5.5');
  });

  it('gives the parts the chip draws and the tooltip reads', () => {
    expect(modelName('claude-opus-5-5[1m]', CATALOGUE, { effort: 'high', fast: true })).toEqual({ name: 'Opus 5.5', fast: true, effort: 'High', text: 'Opus 5.5 Fast High', display: 'Opus 5.5', alias: 'opus' });
  });

  it('names `default` by the row it runs, and nothing where the catalogue cannot say', () => {
    expect(text('default', { effort: 'high' })).toBe('Opus 5.5 High');
    expect(text('default', { effort: 'high' }, [])).toBeNull();
    expect(text(null)).toBeNull();
    expect(text('default', {}, BUILTIN_MODELS)).toBe('Opus 5.6');
  });

  it('keeps the alias for a row whose display name is its own value or empty, and names an id by its version', () => {
    const terminal = [{ value: 'opus', displayName: 'opus' }, { value: 'sonnet', displayName: '' }, { value: 'haiku', displayName: 'haiku', resolvedModel: 'claude-haiku-5-5' }];
    expect(text('opus', { effort: 'high' }, terminal)).toBe('opus High');
    expect(text('sonnet', {}, terminal)).toBe('sonnet');
    expect(text('claude-haiku-5-5', { effort: 'low' }, terminal)).toBe('Haiku 5.5 Low');
    expect(text('claude-haiku-4-5-20251001', {}, [])).toBe('Haiku 4.5');
    expect(text('claude-opus-5-6[1m]', {}, CATALOGUE)).toBe('Opus 5.6'); // the list still names Opus 5.5
    expect(text('sonnet', {}, [{ value: 'sonnet', displayName: 'claude-sonnet-5-5[1m]', resolvedModel: 'claude-sonnet-5-5[1m]' }])).toBe('Sonnet 5.5'); // a title that is an id
    expect(modelName('opus', terminal)).toMatchObject({ display: 'opus', alias: 'opus' });
  });
});

describe('a full Claude id reads as its family and version', () => {
  it.each([
    ['claude-opus-5-6[1m]', 'Opus 5.6'],
    ['claude-sonnet-5', 'Sonnet 5'],
    ['claude-sonnet-4-20250514', 'Sonnet 4'],
    ['claude-haiku-4-5-20251001', 'Haiku 4.5'],
    ['claude-3-5-haiku-20241022', 'Haiku 3.5'],
    ['claude-3-opus-20240229', 'Opus 3'],
    ['opus', null],
    ['opus[1m]', null],
    ['claude/vendor/some-model', null],
  ])('%s', (id, name) => expect(claudeName(id)).toBe(name));
});

// The review of S-chip: whether the engine runs the model asked for is a question of exact ids through the catalogue;
// the alias is for display only, and two models can share one.
describe('whether the engine reports the model asked for', () => {
  const rows = [
    { value: 'default', resolvedModel: 'claude-opus-5-5[1m]', displayName: 'Default (recommended)' },
    { value: 'opus', resolvedModel: 'claude-opus-5-5[1m]', displayName: 'Opus 5.5 (1M context)' },
    { value: 'haiku', resolvedModel: 'claude-haiku-5-5', displayName: 'Haiku 5.5' },
    { value: 'claude/vendor-a/glm', resolvedModel: 'claude/vendor-a/glm', displayName: 'GLM (A)' },
    { value: 'claude/vendor-b/glm', resolvedModel: 'claude/vendor-b/glm', displayName: 'GLM (B)' },
    { value: 'sonnet', displayName: 'Sonnet' }, // an entry with no resolved id (an unstarted catalogue's)
  ];

  it('an alias, `default` or a resolved id against the id it runs', () => {
    expect(reportsRequested('opus', 'claude-opus-5-5[1m]', rows)).toBe(true);
    expect(reportsRequested('default', 'claude-opus-5-5[1m]', rows)).toBe(true);
    expect(reportsRequested('claude-haiku-5-5', 'claude-haiku-5-5', rows)).toBe(true);
    expect(reportsRequested('default', 'claude-haiku-5-5', rows)).toBe(false);
  });

  it('two models that read alike are not the same model', () => {
    expect(aliasOf('haiku', rows)).toBe(aliasOf('claude-haiku-4-5-20251001', rows)); // both read "haiku"
    expect(reportsRequested('haiku', 'claude-haiku-4-5-20251001', rows)).toBe(false); // Haiku 5.5 asked for, 4.5 reported
    expect(reportsRequested('claude-haiku-5-5', 'claude-haiku-4-5-20251001', rows)).toBe(false);
    expect(aliasOf('claude/vendor-a/glm', rows)).toBe(aliasOf('claude/vendor-b/glm', rows)); // both read "glm"
    expect(reportsRequested('claude/vendor-a/glm', 'claude/vendor-b/glm', rows)).toBe(false);
    expect(reportsRequested('claude-haiku-5-5', 'claude-haiku-5-5[1m]', rows)).toBe(false); // the 1M variant is another id
  });

  it('cannot say for an alias the catalogue does not resolve', () => {
    expect(reportsRequested('fable', 'claude-fable-5-1[1m]', rows)).toBeNull(); // no row
    expect(reportsRequested('sonnet', 'claude-sonnet-5[1m]', rows)).toBeNull(); // a row with no resolved id
    expect(reportsRequested('default', 'claude-opus-5-5[1m]', [])).toBeNull();
    expect(reportsRequested('sonnet', 'sonnet', rows)).toBe(true); // the same id needs no catalogue
  });
});

// The review of S-chip: one rule for the chip and the selector. A request held since the ask (an explicit Default
// included, which the status's null cannot tell from no request) is pending until the engine reports running it.
describe('the model a session asked for, and whether the engine has acknowledged it', () => {
  const rows = [
    { value: 'default', resolvedModel: 'claude-opus-5-5[1m]', displayName: 'Default (recommended)' },
    { value: 'opus', resolvedModel: 'claude-opus-5-5[1m]', displayName: 'Opus 5.5 (1M context)' },
    { value: 'haiku', resolvedModel: 'claude-haiku-5-5', displayName: 'Haiku 5.5' },
  ];
  const facts = (requested: string | null, resolved: string | null) => ({ requested, resolved });

  it('nothing asked: not pending, whatever the engine reports', () => {
    expect(modelAsk(undefined, facts(null, 'claude-haiku-5-5'), rows)).toEqual({ asked: null, explicit: false, pending: false });
    expect(modelAsk(undefined, facts(null, null), rows)).toEqual({ asked: null, explicit: false, pending: false });
  });

  it('a request is pending until a report runs it, and while nothing is reported yet', () => {
    expect(modelAsk(undefined, facts('haiku', 'claude-opus-5-5[1m]'), rows)).toEqual({ asked: 'haiku', explicit: true, pending: true });
    expect(modelAsk(undefined, facts('haiku', null), rows)).toEqual({ asked: 'haiku', explicit: true, pending: true });
    expect(modelAsk(undefined, facts('haiku', 'claude-haiku-5-5'), rows)).toEqual({ asked: 'haiku', explicit: true, pending: false });
  });

  it('a held request wins over the status, Default included, and is pending until the engine runs what it names', () => {
    expect(modelAsk({ value: 'haiku' }, facts('opus', 'claude-opus-5-5[1m]'), rows)).toMatchObject({ asked: 'haiku', pending: true }); // set_model in flight
    expect(modelAsk({ value: null }, facts(null, 'claude-haiku-5-5'), rows)).toEqual({ asked: null, explicit: true, pending: true }); // Default asked, Haiku still running
    expect(modelAsk({ value: null }, facts(null, 'claude-opus-5-5[1m]'), rows)).toEqual({ asked: null, explicit: true, pending: false }); // Default runs Opus
  });

  it('a request the catalogue cannot resolve is pending only while held: no report has come since the ask', () => {
    expect(modelAsk({ value: 'fable' }, facts('fable', 'claude-opus-5-5[1m]'), rows).pending).toBe(true);
    expect(modelAsk(undefined, facts('fable', 'claude-fable-5-1[1m]'), rows).pending).toBe(false);
    expect(modelAsk({ value: null }, facts(null, 'claude-haiku-5-5'), []).pending).toBe(true);
    expect(modelAsk(undefined, facts('default', 'claude-haiku-5-5'), []).pending).toBe(false);
  });

  // S-R2-r2-i1: a choice the session is starting for is pending through the acquisition and its set_model, even when
  // it names the model the session last reported; that report predates the ask, so it acknowledges nothing.
  it('a request held while its session starts is pending whatever the cached report says', () => {
    expect(modelAsk({ value: 'haiku', starting: true }, facts(null, 'claude-haiku-5-5'), rows)).toEqual({ asked: 'haiku', explicit: true, pending: true });
    expect(modelAsk({ value: 'haiku', starting: true }, facts('haiku', 'claude-haiku-5-5'), rows)).toEqual({ asked: 'haiku', explicit: true, pending: true });
    expect(modelAsk({ value: null, starting: true }, facts(null, 'claude-opus-5-5[1m]'), rows)).toEqual({ asked: null, explicit: true, pending: true }); // Default, which Opus already runs
    expect(modelAsk({ value: 'haiku', starting: false }, facts('haiku', 'claude-haiku-5-5'), rows).pending).toBe(false); // set_model accepted and reported
  });
});
