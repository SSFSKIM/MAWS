// The harness's stand-in for C10's setup intent (C7 execution document, M4: "an unstarted session (the harness's stub
// intent hook)"): a small store of intents by session, registered as the composer's hook at module load, as C10's
// App.tsx block will register `useSetupIntent`. `start` stays pending; a patch applies to the
// stub intent.
import { create } from 'zustand';
import type { AppSessionId } from '@shared/graph/ids';
import { registerSetupIntentHook, type HookResult, type SetupIntent, type SetupIntentHook } from '../../composer/setup-intent';

interface StubState {
  intents: ReadonlyMap<string, SetupIntent>;
}

const useStubIntents = create<StubState>()(() => ({ intents: new Map() }));

// An intent given without a kind is a new chat's (`create`), as every intent was before board ticket 421 told them apart.
export function setStubIntent(appSessionId: string, intent: (Omit<SetupIntent, 'kind'> & Partial<Pick<SetupIntent, 'kind'>>) | null): void {
  useStubIntents.setState((s) => {
    const intents = new Map(s.intents);
    if (intent) intents.set(appSessionId, { kind: 'create', ...intent });
    else intents.delete(appSessionId);
    return { intents };
  });
}

function useStubIntent(appSessionId: AppSessionId): SetupIntentHook | null {
  const intent = useStubIntents((s) => s.intents.get(appSessionId) ?? null);
  if (!intent) return null;
  return {
    intent,
    options: {
      models: [
        { value: 'sonnet', displayName: 'Sonnet', supportsAutoMode: true },
        { value: 'haiku', displayName: 'Haiku', supportsAutoMode: false },
      ],
      autoModeNote: null,
    },
    async patch(patch) {
      const held = useStubIntents.getState().intents.get(appSessionId);
      if (held) setStubIntent(appSessionId, { ...held, ...patch });
      return { ok: true };
    },
    start: () => new Promise<HookResult>(() => {}),
  };
}

registerSetupIntentHook(useStubIntent);
