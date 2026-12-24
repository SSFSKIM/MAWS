import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { connectKeys } from '../../keymap/dispatcher';
import { registerFocusTarget, resetComposerStore } from '../../stores/composer';
import { resetShellStores } from '../../test-support/shell-stores';
import { DockedCardFrame } from './DockedCardFrame';
import { resetDockedCards } from './registry';

const A = 'app-a' as AppSessionId;
const B = 'app-b' as AppSessionId;

// A card another child docks (C10's trust card, here a stub): its own content and outcome, the frame's rules.
function ForeignCard({ appSessionId, onAccept, onDecline }: { appSessionId: AppSessionId; onAccept: () => void; onDecline: (() => void) | null }) {
  return (
    <DockedCardFrame appSessionId={appSessionId} title="Trust this folder" onAccept={onAccept} onDecline={onDecline}>
      <p>Do you trust the files in this folder?</p>
      <textarea aria-label={`note ${appSessionId}`} />
      <button type="button">Trust</button>
    </DockedCardFrame>
  );
}

function Pane({ index, children }: { index: 0 | 1; children: React.ReactNode }) {
  return (
    <section data-pane={index} aria-label={`pane ${index}`}>
      <button type="button">tab {index}</button>
      {children}
    </section>
  );
}

let disconnect: () => void;
beforeEach(() => {
  resetShellStores();
  resetComposerStore();
  resetDockedCards();
  disconnect = connectKeys();
});
afterEach(() => {
  disconnect();
  cleanup();
});

describe('docked frame hosts a foreign card', () => {
  it('a foreign card answers Enter and Esc through the frame only from the frame itself', async () => {
    const accept = vi.fn();
    const decline = vi.fn();
    render(
      <Pane index={0}>
        <ForeignCard appSessionId={A} onAccept={accept} onDecline={decline} />
      </Pane>,
    );
    const frame = screen.getByRole('group', { name: 'Trust this folder' });
    const user = userEvent.setup();

    act(() => screen.getByLabelText(`note ${A}`).focus());
    await user.keyboard('{Enter}'); // a textarea keeps its Enter
    act(() => screen.getByRole('button', { name: 'Trust' }).focus());
    await user.keyboard('{Escape}'); // a button is refused by the dispatcher
    expect(accept).not.toHaveBeenCalled();
    expect(decline).not.toHaveBeenCalled();

    act(() => frame.focus());
    await user.keyboard('{Enter}');
    await user.keyboard('{Escape}');
    expect(accept).toHaveBeenCalledTimes(1);
    expect(decline).toHaveBeenCalledTimes(1);
  });

  it('two frames in two panes: Enter answers only the frame that holds focus', async () => {
    const acceptA = vi.fn();
    const acceptB = vi.fn();
    render(
      <>
        <Pane index={0}>
          <ForeignCard appSessionId={A} onAccept={acceptA} onDecline={null} />
        </Pane>
        <Pane index={1}>
          <ForeignCard appSessionId={B} onAccept={acceptB} onDecline={null} />
        </Pane>
      </>,
    );
    const [frameA, frameB] = screen.getAllByRole('group', { name: 'Trust this folder' });
    act(() => frameB.focus());
    await userEvent.setup().keyboard('{Enter}');
    expect(acceptB).toHaveBeenCalledTimes(1);
    expect(acceptA).not.toHaveBeenCalled();
    expect(frameA).not.toBe(document.activeElement);
  });

  it('takes focus on mount when its pane held focus, and returns it to the composer on unmount', async () => {
    const focusEditor = vi.fn();
    registerFocusTarget(A, { focusEditor, focusFrame: () => {}, insertText: () => {} });
    function Host() {
      const [docked, setDocked] = useState(false);
      return (
        <Pane index={0}>
          <button type="button" onClick={() => setDocked((d) => !d)}>
            toggle
          </button>
          {docked && <ForeignCard appSessionId={A} onAccept={() => {}} onDecline={null} />}
        </Pane>
      );
    }
    render(<Host />);
    const toggle = screen.getByRole('button', { name: 'toggle' });
    act(() => toggle.focus());
    act(() => toggle.click());
    expect(document.activeElement).toBe(screen.getByRole('group', { name: 'Trust this folder' }));
    await act(async () => toggle.click()); // the return waits out the commit, in case the next docked frame takes it
    expect(focusEditor).toHaveBeenCalledTimes(1);
  });

  it('does not take focus when another pane held it, and gives nothing back on unmount', () => {
    const focusEditor = vi.fn();
    registerFocusTarget(A, { focusEditor, focusFrame: () => {}, insertText: () => {} });
    const { rerender } = render(
      <>
        <Pane index={0}>{null}</Pane>
        <Pane index={1}>{null}</Pane>
      </>,
    );
    const other = screen.getByRole('button', { name: 'tab 1' });
    act(() => other.focus());
    rerender(
      <>
        <Pane index={0}>
          <ForeignCard appSessionId={A} onAccept={() => {}} onDecline={null} />
        </Pane>
        <Pane index={1}>{null}</Pane>
      </>,
    );
    expect(document.activeElement).toBe(other);
    rerender(
      <>
        <Pane index={0}>{null}</Pane>
        <Pane index={1}>{null}</Pane>
      </>,
    );
    expect(document.activeElement).toBe(other);
    expect(focusEditor).not.toHaveBeenCalled();
  });
});

// UX wave U1a (§D): every key the frame binds acts on a fresh press only, a card another child docks included.
describe('the frame’s keys', () => {
  const key = (target: HTMLElement, init: KeyboardEventInit) => {
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(event);
    return event;
  };

  it('acts on a fresh press only, for a card another child docks too: a repeat is taken and runs nothing', () => {
    const accept = vi.fn();
    const decline = vi.fn();
    render(
      <Pane index={0}>
        <ForeignCard appSessionId={A} onAccept={accept} onDecline={decline} />
      </Pane>,
    );
    const frame = screen.getByRole('group', { name: 'Trust this folder' });
    act(() => frame.focus());
    expect(key(frame, { key: 'Enter', code: 'Enter', repeat: true }).defaultPrevented).toBe(true);
    expect(key(frame, { key: 'Escape', code: 'Escape', repeat: true }).defaultPrevented).toBe(true);
    expect(accept).not.toHaveBeenCalled();
    expect(decline).not.toHaveBeenCalled();
    key(frame, { key: 'Enter', code: 'Enter' });
    key(frame, { key: 'Escape', code: 'Escape' });
    expect(accept).toHaveBeenCalledTimes(1);
    expect(decline).toHaveBeenCalledTimes(1);
  });
});

// UX wave U1b (decision 11): the cards another child docks keep the same-commit hand-over C7 built.
describe('the hand-over to the next frame', () => {
  const microtasks = async () => {
    await Promise.resolve();
    await Promise.resolve();
  };
  function View({ shown }: { shown: string }) {
    return (
      <Pane index={0}>
        <input aria-label="editor" />
        <DockedCardFrame key={shown} appSessionId={A} title={`prompt ${shown}`} onAccept={() => {}} onDecline={null}>
          <p>{shown}</p>
        </DockedCardFrame>
      </Pane>
    );
  }
  const frameOf = (shown: string) => screen.getByRole('group', { name: `prompt ${shown}` });

  it('gives the focus to a frame mounting in the same commit the focused one left, and the editor is not asked for it', async () => {
    const focusEditor = vi.fn();
    registerFocusTarget(A, { focusEditor, focusFrame: () => {}, insertText: () => {} });
    const view = render(<View shown="one" />);
    act(() => frameOf('one').focus());
    view.rerender(<View shown="two" />);
    expect(document.activeElement).toBe(frameOf('two'));
    await microtasks();
    expect(focusEditor).not.toHaveBeenCalled();
  });
});
