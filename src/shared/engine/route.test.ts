import { describe, expect, it } from 'vitest';
import { commands as engineCommands } from '../ipc/schema/engine';
import { StartOptionsSchema } from '../ipc/schema/session';
import { SetupIntentPatchSchema, SetupIntentSchema } from '../sessions/intent';
import { LaunchSpecSchema } from './launch-spec';

const EngineModelsInputSchema = engineCommands['engine.models'].input;

describe('the route (P5 O7 M9)', () => {
  it('travels as an optional property beside every legacy two-member field, which stays as it was', () => {
    const spec = {
      appSessionId: 'a1', cwd: '/w', additionalDirectories: [], model: null, effort: null, permissionMode: null, gateway: 'direct', subagentModel: null, resume: null,
      sessionId: null, trust: null, mcpConfig: null, extraSettings: null, maxBudgetUsd: null, replay: null, inheritGrantsFrom: null,
    };
    expect(LaunchSpecSchema.parse(spec)).not.toHaveProperty('route'); // an older writer's spec still reads
    expect(LaunchSpecSchema.parse({ ...spec, route: 'machine' }).route).toBe('machine');
    expect(LaunchSpecSchema.safeParse({ ...spec, gateway: 'machine' }).success).toBe(false); // the legacy enum keeps two members
    expect(StartOptionsSchema.parse({ route: 'machine' })).toEqual({ route: 'machine' });
    expect(StartOptionsSchema.safeParse({ gateway: 'machine' }).success).toBe(false);
    expect(EngineModelsInputSchema.parse({ refresh: false, gateway: 'direct', route: 'machine' })).toMatchObject({ route: 'machine' });
    expect(EngineModelsInputSchema.safeParse({ refresh: false, gateway: 'machine' }).success).toBe(false);
    expect(SetupIntentSchema.shape.route.safeParse(undefined).success).toBe(true);
    expect(SetupIntentSchema.shape.gateway.safeParse('machine').success).toBe(false);
    expect(SetupIntentPatchSchema.parse({ route: 'machine', gateway: 'direct' })).toEqual({ route: 'machine', gateway: 'direct' });
  });
});
