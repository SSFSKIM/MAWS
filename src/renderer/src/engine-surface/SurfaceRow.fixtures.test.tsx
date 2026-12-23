// The seven real 2.1.287 ui_render sites, replayed through the same wrapper the transcript mounts.
// Scenario names come from the probe, not the renderer's classifier: changing a renderer outcome must fail here.
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { TranscriptProps, TranscriptSite } from '@shared/engine/surface-rows';
import type { RenderAnswer } from '@shared/engine/surface';
import type { AppSessionId } from '@shared/graph/ids';
import { status } from '../../../../test/support/builders';
import { loadJournal } from '../../../../test/support/fixtures';
import { fakeClient } from '../../../../test/support/fake-client';
import { useSessions } from '../stores/sessions';
import { invalidateSession, resetSurfaceRegistry } from './registry';
import { SurfaceRow } from './SurfaceRow';

interface Request {
  subtype: 'ui_render';
  component: TranscriptSite;
  instance_id: string;
  props: TranscriptProps[TranscriptSite];
}
interface Case { request: Request; answer: RenderAnswer; scenario: string }
function cases(name: string): Case[] {
  const asked = new Map<string, Request>();
  const result: Case[] = [];
  for (const row of loadJournal('pass3', `mods-surface-transcript-${name}`)) {
    const frame = row.frame as { type: string; request_id?: string; request?: Request; response?: { request_id: string; response?: RenderAnswer } };
    if (row.direction === 'out' && frame.type === 'control_request' && frame.request?.subtype === 'ui_render') asked.set(frame.request_id!, frame.request);
    if (row.direction !== 'in' || frame.type !== 'control_response' || !frame.response?.response) continue;
    const request = asked.get(frame.response.request_id);
    if (request) result.push({ request, answer: frame.response.response, scenario: request.instance_id.split(':').at(-1)! });
  }
  return result;
}
const ID = 'r3-fixtures' as AppSessionId;
beforeEach(() => {
  resetSurfaceRegistry();
  useSessions.setState({ engine: new Map([[ID, { ...status(ID), uiSurface: { clientId: 'maws-main' } }]]) });
});
afterEach(cleanup);

// One scenario per outcome a row draws: a rewrite beside its drawing, a replacement, and the row as it was.
const DRAWN = ['engine-slot-rewrite', 'replacement', 'passthrough'];
const names = ['user-message', 'assistant-message', 'command-output', 'tool-use', 'tool-result', 'tool-group', 'ask-user-question'];
for (const name of names) {
  describe(`recorded ${name}`, () => {
    const recorded = cases(name).filter((row) => DRAWN.includes(row.scenario));
    for (const { request, answer, scenario } of recorded) {
      it(scenario, async () => {
        const fake = fakeClient();
        render(<SurfaceRow appSessionId={ID} component={request.component} instanceId={request.instance_id} props={request.props} client={fake.client}>{(props) => <button data-testid="native">{JSON.stringify(props)}</button>}</SurfaceRow>);
        expect(fake.invoked('session.ui.render')).toEqual([{ appSessionId: ID, component: request.component, instanceId: request.instance_id, props: request.props }]);
        await act(() => fake.reply('session.ui.render', answer));
        const isQuestion = request.component === 'AskUserQuestion';
        if (!isQuestion && scenario === 'replacement') {
          expect(screen.queryByRole('button')).toBeNull();
          expect(screen.getByTestId('native').closest('[inert]')).not.toBeNull();
          expect(screen.getByText(`R3 replacement ${request.component}`)).toBeTruthy();
        } else {
          const native = screen.getByRole('button');
          const actual = JSON.parse(native.textContent!) as Record<string, unknown>;
          if (scenario === 'engine-slot-rewrite') {
            switch (request.component) {
              case 'UserMessage': case 'AssistantMessage': case 'CommandOutput': expect(actual.text).toBe('R3 rewritten text'); break;
              case 'ToolUse': expect(actual.input).toEqual({ command: 'printf rewritten' }); break;
              case 'ToolResult': expect(actual.output).toEqual({ stdout: 'R3 rewritten output', stderr: '', interrupted: false }); break;
              case 'ToolGroup': expect(actual.isExpanded).toBe(true); break;
              case 'AskUserQuestion': expect(actual.questions).toMatchObject([{ question: 'R3 rewritten question' }]); break;
            }
            expect(native.closest('[data-surface="box"]')?.textContent).toContain('R3 slot');
          } else {
            // The engine refuses a replacement of AskUserQuestion before sending it to the client, returning its bare
            // native reference unchanged.
            expect(actual).toEqual(request.props);
            expect(document.querySelector('[data-plugin-drawn]')).toBeNull();
          }
        }
      });
    }
  });
}

const instanceId = 'owner-multi';
const bodies = ['First span.', 'Second span.', 'Which path?'];
const labels = ['● to human', 'essential', 'need input'];
const buttons = ['1: One ★', '2: Two', 'reply…', 'working record'];
it('recorded owner-multi draws all Markdown bodies with concealed native, then restores one native on invalidate', async () => {
  const recorded = cases('to-human').filter(({ request }) => request.instance_id === instanceId);
  expect(recorded).toHaveLength(2); // folded, then unfolded by the recorded working-record press
  const [row, unfolded] = recorded;
  const fake = fakeClient();
  const view = render(<SurfaceRow appSessionId={ID} component="AssistantMessage" instanceId={row.request.instance_id} props={row.request.props as TranscriptProps['AssistantMessage']} client={fake.client}>{(props) => <span data-testid="owner-native">{props.text}</span>}</SurfaceRow>);
  await act(() => fake.reply('session.ui.render', row.answer));
  await waitFor(() => expect(Array.from(view.container.querySelectorAll('[data-surface="markdown"]'), (el) => el.textContent)).toEqual(bodies));
  expect(Array.from(view.container.querySelectorAll('[data-surface="text"], [data-surface="markdown"]'), (el) => el.textContent!.trim())).toEqual(labels.flatMap((label, i) => [label, bodies[i]]));
  expect(view.container.querySelector('[data-surface="markdown"] [data-streamdown="strong"]')?.textContent).toBe('span');
  expect(screen.getAllByRole('button').map((el) => el.textContent)).toEqual(buttons);
  expect(screen.getAllByRole('button', { name: 'working record' })).toHaveLength(1);
  expect(view.container.querySelector('[data-plugin-drawn] [data-engine-slot]')).toBeNull();
  const native = screen.getByTestId('owner-native');
  expect(native.textContent).toBe((row.request.props as TranscriptProps['AssistantMessage']).text);
  expect(native.closest('[data-engine-native]')?.getAttribute('aria-hidden')).toBe('true');
  expect(native.closest('[inert]')).not.toBeNull();
  expect(row.answer).toMatchObject({ props: row.request.props, hooked: true, rewritten: false });
  act(() => invalidateSession(ID));
  await act(() => fake.reply('session.ui.render', unfolded.answer));
  expect(screen.getAllByTestId('owner-native')).toEqual([native]);
  expect(native.closest('[inert]')).toBeNull();
  expect(native.closest('[data-engine-native]')?.getAttribute('aria-hidden')).toBeNull();
  expect(view.container.querySelectorAll('[data-plugin-drawn] [data-engine-slot]')).toHaveLength(1);
  expect(view.container.querySelector('[data-surface="markdown"]')).toBeNull();
});
