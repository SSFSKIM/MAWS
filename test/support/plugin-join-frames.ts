// Board ticket 1120: the engine's install-join question as 2.1.337 writes it to a stdio host, read from that build's
// bundle (no probe recorded it). The watcher's ask (`Um`) builds the question; confirmWithUser (`zTe`, `Uzo`) makes it an
// AskUserQuestion input `{ questions: [one], metadata: { source } }` whose source is the engine's `RUt`, the string
// "mod_hot_reload" the mods consent also carries (pass3/mods-consent seq 7); the ask's tool-use id is the engine
// confirm's `confirm_<uuid>`; and the permission ask's builder writes the `can_use_tool` request with the display name,
// `default_to_no` (the ask's `defaultToNo`) and `requires_user_interaction` (AskUserQuestion's own). The builder's other
// keys (`description`, the rule flags) come from helpers not resolved here and are left out: the recogniser reads none.
import type { ControlRequestFrame } from '@shared/wire/frames';

// The question's words, built as `Um` builds them: the plugins it turns on, then the ones turning them on updates.
export function joinQuestionText(plugins: readonly string[], updates: readonly string[] = []): string {
  const one = plugins.length === 1;
  const update = updates.length > 0 ? ` Turning ${one ? 'it' : 'them'} on also updates ${updates.join(', ')}.` : '';
  return `Turn on the ${one ? 'plugin' : 'plugins'} ${plugins.join(', ')}?\n\n${one ? 'It was' : 'They were'} installed while this session was open.${update} This reloads your plugins, as /reload-plugins does.`;
}

export type JoinFrame = ControlRequestFrame;

export function joinFrame(plugins: readonly string[], updates: readonly string[] = [], ids: { requestId?: string; toolUseId?: string } = {}): JoinFrame {
  return {
    type: 'control_request',
    request_id: ids.requestId ?? 'join-1',
    request: {
      subtype: 'can_use_tool',
      tool_name: 'AskUserQuestion',
      display_name: 'AskUserQuestion',
      input: {
        questions: [{
          question: joinQuestionText(plugins, updates),
          header: 'Plugins',
          options: [{ label: 'Not now', description: '' }, { label: plugins.length === 1 ? 'Turn it on' : 'Turn them on', description: '' }],
          multiSelect: false,
        }],
        metadata: { source: 'mod_hot_reload' },
      },
      tool_use_id: ids.toolUseId ?? 'confirm_5f0e2c1a-7d3b-4e6f-9a21-3c8b0d4e7f12',
      default_to_no: true,
      requires_user_interaction: true,
    },
  };
}

// One plugin installed while the session was open, as the frame reads whole.
export const JOIN_ONE: JoinFrame = {
  type: 'control_request',
  request_id: 'join-1',
  request: {
    subtype: 'can_use_tool',
    tool_name: 'AskUserQuestion',
    display_name: 'AskUserQuestion',
    input: {
      questions: [{
        question: 'Turn on the plugin e8-probe@e8-scratch?\n\nIt was installed while this session was open. This reloads your plugins, as /reload-plugins does.',
        header: 'Plugins',
        options: [{ label: 'Not now', description: '' }, { label: 'Turn it on', description: '' }],
        multiSelect: false,
      }],
      metadata: { source: 'mod_hot_reload' },
    },
    tool_use_id: 'confirm_5f0e2c1a-7d3b-4e6f-9a21-3c8b0d4e7f12',
    default_to_no: true,
    requires_user_interaction: true,
  },
};

// Two plugins, and two loaded plugins whose newer versions turning them on also loads (`Fm`'s updates).
export const JOIN_TWO_WITH_UPDATE: JoinFrame = joinFrame(['e8-probe@e8-scratch', 'e8-other@e8-scratch'], ['e8-base@e8-scratch', 'e8.dotted@e8-scratch'], { requestId: 'join-2', toolUseId: 'confirm_0b6d9e57-2c4a-4f81-8e3d-71a5c9f20b46' });
