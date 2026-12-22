// The mod client repair's U2: the text a person puts into a mod's field, the message box or a selection leaves the
// journal's row before the row is written, in both directions; the frame itself crosses the pipe untouched. The row goes
// on saying that the frame passed, which request it answers and how long the text was. What a mod writes (its drawings,
// its log, a fill, a suggestion, a copied text) is the mod's own and is kept.
// An answer names only its request's id, so the requests seen are remembered; one whose request this process never saw
// (a successor host's, after an adoption) is read by its shape instead, which only ever withholds more.
import type { JournalDirection } from '@shared/wire/journal';

type Bag = Record<string, unknown>;
const MARK = /^\[withheld: \d+ characters\]$/;
const REMEMBERED = 4_096; // requests awaiting an answer, a timed-out one's included; the oldest is then read by its shape

const bag = (value: unknown): Bag | null => (value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Bag) : null);
const mark = (value: unknown): unknown => {
  if (value === undefined || value === '') return value;
  const text = typeof value === 'string' ? value : (JSON.stringify(value) ?? '');
  return MARK.test(text) ? text : `[withheld: ${text.length} characters]`;
};
const without = <T extends Bag>(from: T, ...keys: string[]): T => {
  const held = keys.filter((key) => from[key] !== undefined && from[key] !== mark(from[key]));
  return held.length === 0 ? from : { ...from, ...Object.fromEntries(held.map((key) => [key, mark(from[key])])) };
};
const within = (from: Bag, key: string, change: (value: Bag) => Bag): Bag => {
  const inner = bag(from[key]);
  if (inner === null) return from;
  const next = change(inner);
  return next === inner ? from : { ...from, [key]: next };
};

// A drawing keeps everything but what stands in its text fields.
function drawing(node: unknown): unknown {
  if (Array.isArray(node)) {
    const next = node.map(drawing);
    return next.some((child, i) => child !== node[i]) ? next : node;
  }
  const from = bag(node);
  if (from === null) return node;
  let next = from.type === 'Input' ? within(from, 'props', (props) => without(props, 'value')) : from;
  for (const key of Object.keys(from)) {
    if (key === 'props' && from.type === 'Input') continue;
    const inner = drawing(from[key]);
    if (inner !== from[key]) next = { ...next, [key]: inner };
  }
  return next;
}
const drawn = (from: Bag, key: string): Bag => {
  const next = drawing(from[key]);
  return next === from[key] ? from : { ...from, [key]: next };
};
const selected = (props: Bag): Bag => within(props, 'selection', (selection) => without(selection, 'text'));

function requestOf(request: Bag): Bag {
  switch (request.subtype) {
    case 'ui_input':
    case 'ui_select':
      return without(request, 'value');
    case 'ui_prompt_edit':
      return within(without(request, 'text'), 'key', (key) => without(key, 'key'));
    case 'ui_client_press':
      return within(request, 'event', (event) => without(event, 'value'));
    case 'ui_message':
      return without(request, 'data');
    case 'ui_render': // a context menu is asked with what is selected under it
      return within(request, 'props', selected);
    default:
      return request;
  }
}

function answerOf(subtype: string | undefined, answer: Bag): Bag {
  switch (subtype) {
    case 'ui_input':
    case 'ui_select':
      return drawnBy(without(answer, 'value'));
    case 'ui_prompt_edit':
    case 'ui_prompt_read':
    case 'ui_read_selection':
      return without(answer, 'text');
    case 'ui_client_press':
      return within(answer, 'reached', (reached) => without(reached, 'value'));
    case 'ui_message':
      return without(answer, 'props');
    case 'ui_render':
      return within(drawn(answer, 'tree'), 'props', selected);
    case 'ui_press':
      return drawnBy(answer);
    case undefined:
      return unasked(answer);
    default:
      return answer;
  }
}
const drawnBy = (answer: Bag): Bag => within(answer, 'drawn', (inner) => drawn(inner, 'tree'));

function unasked(answer: Bag): Bag {
  if (typeof answer.text === 'string' && (typeof answer.cursor === 'number' || Object.keys(answer).every((key) => key === 'text' || key === 'instance_id'))) return without(answer, 'text');
  if (typeof answer.handled === 'boolean') return answerOf('ui_client_press', answerOf('ui_message', answerOf('ui_input', answer)));
  return 'tree' in answer ? answerOf('ui_render', answer) : answer;
}

export class WithheldText {
  private readonly asked = new Map<string, string>(); // direction and request id to the request's subtype

  // The frame as its journal row holds it: the frame itself where nothing in it is withheld.
  row(direction: JournalDirection, frame: unknown): unknown {
    const from = bag(frame);
    if (from === null || direction === 'meta') return frame;
    if (from.type === 'control_request') {
      const request = bag(from.request);
      if (request === null) return frame;
      this.remember(`${direction} ${String(from.request_id)}`, String(request.subtype));
      const next = requestOf(request);
      return next === request ? frame : { ...from, request: next };
    }
    if (from.type !== 'control_response') return frame;
    const response = bag(from.response);
    const answer = response && bag(response.response);
    if (!response || !answer) return frame;
    const next = answerOf(this.asked.get(`${direction === 'in' ? 'out' : 'in'} ${String(response.request_id)}`), answer);
    return next === answer ? frame : { ...from, response: { ...response, response: next } };
  }

  private remember(key: string, subtype: string): void {
    this.asked.set(key, subtype);
    if (this.asked.size > REMEMBERED) this.asked.delete(this.asked.keys().next().value!);
  }
}

// A request's payload as a journal of today holds it, whichever journal it comes from (the replay compares by it).
export const withheldRequest = (request: Bag): Bag => requestOf(request);
