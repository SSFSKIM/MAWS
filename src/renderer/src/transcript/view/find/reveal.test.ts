// UX wave U3b, landing 2 (M10; docs/doperpowers/plans/2026-11-15-ux-wave-U3b-transcript-rows-find.md, decision 28 and its
// R8 note, Interfaces §K's `revealMatch`; the unit half of acceptance 18): a match is brought into view through
// everything that clips it, innermost first: a fold that cuts it is opened (and the pass starts again a frame later), a
// nested scroller is scrolled to centre it on the axis it is out on, then the list is positioned. The DOM has no layout
// here: the geometry is a fake the test holds, and the tests assert what is opened and scrolled, in order.
import { describe, expect, it } from 'vitest';
import { FIND_CLIP } from './scope';
import { FIND_LANDED, revealAndTell, revealMatch, settleWatching, STEADY_FRAMES, type Box, type RevealGeometry } from './reveal';
import { LIST_COMMANDED } from '../../../lane-a/view/reader-intent';

const box = (top: number, bottom: number, left = 0, right = 600): Box => ({ top, bottom, left, right });

// A world of boxes: each element its own box, a scroller its view and the axes it scrolls on, the range a rectangle
// moved by the scroll offsets of every scroller above it, and the list a band whose `reveal` the log records
function world(html: string) {
  const root = document.createElement('div');
  root.innerHTML = html;
  const scroller = root.firstElementChild as HTMLElement; // the list's scroller
  const el = (name: string) => root.querySelector<HTMLElement>(`[data-name="${name}"]`)!;
  const log: string[] = [];
  const boxes = new Map<Element, Box>();
  const views = new Map<Element, { view: Box; x: boolean; y: boolean }>();
  const truncated = new Set<Element>(); // cut sideways by an ellipsis
  const fades = new Map<Element, number>(); // the share of a fold's box its fade hides, at its bottom
  const offsets = new Map<Element, { x: number; y: number }>();
  const open = new Set<string>();
  let base: Box | null = null;
  let stale = false;
  const shifted = (from: Node): Box | null => {
    if (base === null) return null;
    let { top, bottom, left, right } = base;
    for (let node: Element | null = from.parentElement; node !== null; node = node.parentElement) {
      const offset = offsets.get(node);
      if (offset) ({ top, bottom, left, right } = { top: top - offset.y, bottom: bottom - offset.y, left: left - offset.x, right: right - offset.x });
    }
    return { top, bottom, left, right };
  };
  const geometry: RevealGeometry = {
    rect: (range) => (root.contains(range.startContainer) ? shifted(range.startContainer) : null), // a node no longer drawn has no rectangle
    box: (element) => boxes.get(element) ?? null,
    scroller: (element) => views.get(element) ?? null,
    truncated: (element) => truncated.has(element),
    faded: (element) => fades.get(element) ?? 0,
    scrollBy: (element, axis, px) => {
      const offset = offsets.get(element) ?? { x: 0, y: 0 };
      offset[axis] += px;
      offsets.set(element, offset);
      log.push(`scroll ${element.getAttribute('data-name')} ${axis} ${px}`);
    },
  };
  const range = (name: string, text = el(name).firstChild!) => {
    const r = document.createRange();
    r.setStart(text, 0);
    r.setEnd(text, 1);
    return r;
  };
  const list = {
    scrollElement: scroller as HTMLDivElement,
    reveal: (rect: { top: number; bottom: number }, avoid?: { top: number; bottom: number }) => log.push(`list ${rect.top}..${rect.bottom}${avoid ? ` clear of ${avoid.top}..${avoid.bottom}` : ''}`),
  };
  const deps = (passes?: { onOpen?: (id: string) => void; onSettle?: () => void; moved?: boolean }) => ({
    list,
    disclosures: {
      isOpen: (id: string) => open.has(id),
      open: (id: string) => {
        log.push(`open ${id}`);
        open.add(id);
        passes?.onOpen?.(id);
      },
    },
    frame: async () => void log.push('frame'),
    settle: async () => {
      log.push('settled');
      passes?.onSettle?.();
      return passes?.moved ?? false;
    },
    stale: () => stale,
    geometry,
  });
  return {
    scroller,
    el,
    log,
    boxes,
    views,
    truncated,
    fades,
    open,
    range,
    deps,
    at(rect: Box | null) {
      base = rect;
    },
    goStale() {
      stale = true;
    },
  };
}

describe('revealMatch', () => {
  it('positions the list alone for a match nothing clips', async () => {
    const w = world('<div data-name="list"><p data-name="p">words</p></div>');
    w.at(box(900, 920));
    await revealMatch(() => w.range('p'), w.deps());
    expect(w.log).toEqual(['list 900..920', 'frame', 'frame', 'frame']);
  });

  it('opens a fold that cuts the match, waits a frame, and starts again; then the list', async () => {
    const w = world(`<div data-name="list"><div data-name="bubble" ${FIND_CLIP}="bubble:u1"><p data-name="p">words</p></div></div>`);
    w.boxes.set(w.el('bubble'), box(100, 400));
    w.at(box(700, 720)); // below the bubble's nineteen lines
    await revealMatch(() => w.range('p'), w.deps({ onOpen: () => w.boxes.set(w.el('bubble'), box(100, 900)) }));
    expect(w.log).toEqual(['open bubble:u1', 'frame', 'list 700..720', 'settled', 'list 700..720', 'frame', 'frame', 'frame']);
  });

  it('does not open a fold the match lies inside, nor one already open (its opening may still be under way)', async () => {
    const w = world(`<div data-name="list"><div data-name="line" ${FIND_CLIP}="line:c1"><div data-name="bubble" ${FIND_CLIP}="bubble:u1"><p data-name="p">words</p></div></div></div>`);
    w.boxes.set(w.el('bubble'), box(100, 400));
    w.boxes.set(w.el('line'), box(100, 140));
    w.open.add('line:c1');
    w.at(box(200, 220));
    await revealMatch(() => w.range('p'), w.deps());
    expect(w.log).toEqual(['list 200..220', 'frame', 'frame', 'frame']);
  });

  it('opens a collapsed preview whose fade lies over the match, though the match is inside its box (the panel’s scalpel-2#5)', async () => {
    const w = world(`<div data-name="list"><div data-name="bubble" ${FIND_CLIP}="bubble:u1"><p data-name="p">words</p></div></div>`);
    w.boxes.set(w.el('bubble'), box(100, 400));
    w.fades.set(w.el('bubble'), 0.2); // its last 60 px fade out
    w.at(box(360, 380));
    await revealMatch(() => w.range('p'), w.deps({ onOpen: () => {
      w.boxes.set(w.el('bubble'), box(100, 900));
      w.fades.delete(w.el('bubble'));
    } }));
    expect(w.log.slice(0, 3)).toEqual(['open bubble:u1', 'frame', 'list 360..380']);
    const above = world(`<div data-name="list"><div data-name="bubble" ${FIND_CLIP}="bubble:u1"><p data-name="p">words</p></div></div>`);
    above.boxes.set(above.el('bubble'), box(100, 400));
    above.fades.set(above.el('bubble'), 0.2);
    above.at(box(300, 320)); // above the fade
    await revealMatch(() => above.range('p'), above.deps());
    expect(above.log).toEqual(['list 300..320', 'frame', 'frame', 'frame']);
  });

  it('places the match again once a fold it opened has finished opening, since the list was short while it opened (the panel’s scalpel-2#1)', async () => {
    const w = world(`<div data-name="list"><div data-name="bubble" ${FIND_CLIP}="bubble:u1"><p data-name="p">words</p></div></div>`);
    w.boxes.set(w.el('bubble'), box(100, 400));
    w.at(box(700, 720));
    await revealMatch(() => w.range('p'), w.deps({
      onOpen: () => w.boxes.set(w.el('bubble'), box(100, 900)),
      onSettle: () => w.at(box(640, 660)), // the list could not scroll as far as the opening fold would take it
    }));
    expect(w.log).toEqual(['open bubble:u1', 'frame', 'list 700..720', 'settled', 'list 640..660', 'frame', 'frame', 'frame']);
    const stale = world(`<div data-name="list"><div data-name="bubble" ${FIND_CLIP}="bubble:u1"><p data-name="p">words</p></div></div>`);
    stale.boxes.set(stale.el('bubble'), box(100, 400));
    stale.at(box(700, 720));
    await revealMatch(() => stale.range('p'), stale.deps({ onOpen: () => stale.boxes.set(stale.el('bubble'), box(100, 900)), onSettle: () => stale.goStale() }));
    expect(stale.log, 'find moved on while the fold opened: nothing more').toEqual(['open bubble:u1', 'frame', 'list 700..720', 'settled']);
  });

  it('leaves the list where the reader or a jump put it while the fold opened: no second placement (the confirming review)', async () => {
    const w = world(`<div data-name="list"><div data-name="bubble" ${FIND_CLIP}="bubble:u1"><p data-name="p">words</p></div></div>`);
    w.boxes.set(w.el('bubble'), box(100, 400));
    w.at(box(700, 720));
    await revealMatch(() => w.range('p'), w.deps({ onOpen: () => w.boxes.set(w.el('bubble'), box(100, 900)), onSettle: () => w.at(box(640, 660)), moved: true }));
    expect(w.log).toEqual(['open bubble:u1', 'frame', 'list 700..720', 'settled']);
  });

  describe('what the wait for an opening fold hears (the confirming review)', () => {
    const scroller = () => document.createElement('div');
    it('a wheel on the list while it waits', async () => {
      const list = scroller();
      expect(await settleWatching(list, async () => void list.dispatchEvent(new WheelEvent('wheel', { deltaY: -40 })))).toBe(true);
    });
    it('a command of the list’s handle while it waits (a prompt jump)', async () => {
      const list = scroller();
      expect(await settleWatching(list, async () => void list.dispatchEvent(new Event(LIST_COMMANDED)))).toBe(true);
    });
    it('not the fold’s growth alone, nor anything after the wait', async () => {
      const list = scroller();
      expect(await settleWatching(list, async () => void list.dispatchEvent(new Event('scroll')))).toBe(false);
      list.dispatchEvent(new Event(LIST_COMMANDED)); // heard by no one now
      expect(await settleWatching(null, async () => {})).toBe(false);
    });
  });

  it('opens a call’s label cut at the column’s edge, sideways', async () => {
    const w = world(`<div data-name="list"><span data-name="label" ${FIND_CLIP}="label:c1"><span data-name="p">a long call line</span></span></div>`);
    w.boxes.set(w.el('label'), box(100, 120, 0, 300));
    w.at(box(100, 120, 280, 340));
    await revealMatch(() => w.range('p'), w.deps({ onOpen: () => w.boxes.set(w.el('label'), box(100, 140, 0, 400)) }));
    expect(w.log).toEqual(['open label:c1', 'frame', 'list 100..120', 'settled', 'list 100..120', 'frame', 'frame', 'frame']);
  });

  it('opens a call’s label cut by its ellipsis even where the match’s box lies inside the label’s (its characters are under the ellipsis)', async () => {
    const w = world(`<div data-name="list"><span data-name="label" ${FIND_CLIP}="label:c1"><span data-name="p">a long call line</span></span></div>`);
    w.boxes.set(w.el('label'), box(100, 120, 0, 300));
    w.truncated.add(w.el('label'));
    w.at(box(100, 120, 250, 290));
    await revealMatch(() => w.range('p'), w.deps({ onOpen: () => w.truncated.delete(w.el('label')) }));
    expect(w.log).toEqual(['open label:c1', 'frame', 'list 100..120', 'settled', 'list 100..120', 'frame', 'frame', 'frame']);
  });

  it('reads the match’s range again at each pass: a drawing replaced between frames (a code block’s highlighted body) is followed', async () => {
    const w = world(`<div data-name="list"><div data-name="bubble" ${FIND_CLIP}="bubble:u1"><p data-name="p">words</p></div></div>`);
    w.boxes.set(w.el('bubble'), box(100, 400));
    w.at(box(700, 720));
    const held = w.range('p');
    const deps = w.deps({ onOpen: () => (w.el('p').textContent = 'words') }); // the text node is replaced
    await revealMatch(() => w.range('p'), deps);
    expect(w.log).toEqual(['open bubble:u1', 'frame', 'list 700..720', 'settled', 'list 700..720', 'frame', 'frame', 'frame']);
    expect(w.deps().geometry.rect(held), 'the range held from the first pass has no rectangle now').toBeNull();
  });

  it('waits a frame for a match whose range cannot be resolved yet, three passes at most', async () => {
    const w = world('<div data-name="list"><p data-name="p">words</p></div>');
    await revealMatch(() => null, w.deps());
    expect(w.log).toEqual(['frame', 'frame', 'frame']);
  });

  it('scrolls a nested scroller to centre the match on each axis it is out on, then positions the list', async () => {
    const w = world('<div data-name="list"><div data-name="table"><table><tr><td data-name="p">far cell</td></tr></table></div></div>');
    w.views.set(w.el('table'), { view: box(100, 420, 0, 600), x: true, y: true });
    w.at(box(600, 620, 900, 960)); // below the 320 px bound and right of the frame
    await revealMatch(() => w.range('p'), w.deps());
    // centred: (600 + 620) / 2 - (100 + 420) / 2 = 350; (900 + 960) / 2 - (0 + 600) / 2 = 630
    expect(w.log).toEqual(['scroll table y 350', 'scroll table x 630', 'list 250..270', 'frame', 'frame', 'frame']);
  });

  it('leaves a scroller on the axis the match already lies inside', async () => {
    const w = world('<div data-name="list"><pre data-name="pasted"><span data-name="p">line</span></pre></div>');
    w.views.set(w.el('pasted'), { view: box(100, 244, 0, 600), x: false, y: true });
    w.at(box(150, 170, 0, 40));
    await revealMatch(() => w.range('p'), w.deps());
    expect(w.log).toEqual(['list 150..170', 'frame', 'frame', 'frame']);
  });

  it('goes innermost first: a scroller inside a fold is scrolled, then the fold opened, then the list', async () => {
    const w = world(`<div data-name="list"><div data-name="output" ${FIND_CLIP}="line:r1"><div data-name="body"><span data-name="p">deep</span></div></div></div>`);
    w.boxes.set(w.el('output'), box(100, 140));
    w.views.set(w.el('body'), { view: box(100, 580), x: false, y: true });
    w.at(box(900, 920));
    await revealMatch(() => w.range('p'), w.deps({ onOpen: () => w.boxes.set(w.el('output'), box(100, 600)) }));
    // the body is inside the output: scrolled before the output is met; the pass after the output opened finds both clear
    expect(w.log).toEqual(['scroll body y 570', 'open line:r1', 'frame', 'list 330..350', 'settled', 'list 330..350', 'frame', 'frame', 'frame']);
  });

  it('brings into the band the nearest drawn ancestor of a range the browser has not rendered, and reads it again a frame later, three times at most', async () => {
    const w = world('<div data-name="list"><div data-name="block"><div data-name="unrendered"><span data-name="p">code</span></div></div></div>');
    w.boxes.set(w.el('block'), box(3000, 3200));
    w.at(null);
    await revealMatch(() => w.range('p'), w.deps());
    expect(w.log).toEqual(['list 3000..3200', 'frame', 'list 3000..3200', 'frame', 'list 3000..3200', 'frame']);
  });

  it('places the range itself once the block has rendered', async () => {
    const w = world('<div data-name="list"><div data-name="block"><span data-name="p">code</span></div></div>');
    w.boxes.set(w.el('block'), box(3000, 3200));
    w.at(null);
    const deps = w.deps();
    await revealMatch(() => w.range('p'), { ...deps, frame: async () => { w.log.push('frame'); w.at(box(3050, 3070)); } });
    expect(w.log).toEqual(['list 3000..3200', 'frame', 'list 3050..3070', 'frame', 'frame', 'frame']);
  });

  it('opens a fold over a range with no rectangle before anything else', async () => {
    const w = world(`<div data-name="list"><div data-name="bubble" ${FIND_CLIP}="bubble:u1"><p data-name="p">words</p></div></div>`);
    w.boxes.set(w.el('bubble'), box(100, 400));
    w.at(null);
    await revealMatch(() => w.range('p'), w.deps({ onOpen: () => w.at(box(500, 520)) }));
    expect(w.log).toEqual(['open bubble:u1', 'frame', 'list 500..520', 'settled', 'list 500..520', 'frame', 'frame', 'frame']);
  });

  it('stops at once when the reveal went stale: no scroll and no positioning after a keystroke, a step or a close', async () => {
    const w = world(`<div data-name="list"><div data-name="bubble" ${FIND_CLIP}="bubble:u1"><p data-name="p">words</p></div></div>`);
    w.boxes.set(w.el('bubble'), box(100, 400));
    w.at(box(700, 720));
    const deps = w.deps();
    await revealMatch(() => w.range('p'), { ...deps, frame: async () => { w.log.push('frame'); w.goStale(); } });
    expect(w.log).toEqual(['open bubble:u1', 'frame']);
  });

  it('does nothing for a reveal already stale', async () => {
    const w = world('<div data-name="list"><p data-name="p">words</p></div>');
    w.at(box(900, 920));
    w.goStale();
    await revealMatch(() => w.range('p'), w.deps());
    expect(w.log).toEqual([]);
  });

  // Step 1b's review: the measured scenes end their window when the jump's work is done, which the page tells them
  it('tells the list’s scroller the reveal is done, after the second placement that follows a fold’s opening', async () => {
    const w = world(`<div data-name="list"><div data-name="bubble" ${FIND_CLIP}="bubble:u1"><p data-name="p">words</p></div></div>`);
    w.scroller.addEventListener(FIND_LANDED, () => w.log.push('landed'));
    w.boxes.set(w.el('bubble'), box(100, 400));
    w.at(box(700, 720));
    await revealAndTell(() => w.range('p'), w.deps({ onOpen: () => w.boxes.set(w.el('bubble'), box(100, 900)) }));
    expect(w.log).toEqual(['open bubble:u1', 'frame', 'list 700..720', 'settled', 'list 700..720', 'frame', 'frame', 'frame', 'landed']);
  });

  it('tells nothing when the reveal went stale before it was done', async () => {
    const w = world(`<div data-name="list"><div data-name="bubble" ${FIND_CLIP}="bubble:u1"><p data-name="p">words</p></div></div>`);
    w.scroller.addEventListener(FIND_LANDED, () => w.log.push('landed'));
    w.boxes.set(w.el('bubble'), box(100, 400));
    w.at(box(700, 720));
    await revealAndTell(() => w.range('p'), w.deps({ onSettle: () => w.goStale() }));
    expect(w.log).toEqual(['open bubble:u1', 'frame', 'list 700..720', 'settled']);
  });

  // Proof 14 runs 5 and 6: in a very long answer, the code blocks above the match are laid out at 200 px until they paint,
  // then shrink; the row spans the top edge, so the list does not correct for it and the match slides up out of the band
  describe('a match that moves after it is placed', () => {
    const landedIn = (w: ReturnType<typeof world>) => {
      const heard: { placements: number; steady: boolean }[] = [];
      w.scroller.addEventListener(FIND_LANDED, (event) => {
        heard.push((event as CustomEvent<{ placements: number; steady: boolean }>).detail);
        w.log.push('landed');
      });
      return heard;
    };

    it('is placed again, and the reveal is done once it held still for three frames, with its placements counted', async () => {
      const w = world('<div data-name="list"><p data-name="p">words</p></div>');
      const heard = landedIn(w);
      w.at(box(700, 720));
      let frames = 0;
      await revealAndTell(() => w.range('p'), { ...w.deps(), frame: async () => {
        w.log.push('frame');
        if ((frames += 1) === 1) w.at(box(440, 460)); // the blocks above it shrank as they painted
      } });
      expect(w.log).toEqual(['list 700..720', 'frame', 'list 440..460', 'frame', 'frame', 'frame', 'landed']);
      expect(heard).toEqual([{ placements: 2, steady: true }]);
    });

    // Proof 14 run 7's trace at 177d86d40: the match sat still for a frame at 330.6, the reveal said it was done, and the
    // content above it then shrank (code blocks under `content-visibility: auto` keep their 200 px placeholder for two
    // frames after a scroll, then take their own height) and left it at 80.1, under the bar, at the same scroll offset
    it('a match that holds still for two frames and then moves is placed again: it must hold still for three frames in a row', async () => {
      const w = world('<div data-name="list"><p data-name="p">words</p></div>');
      const heard = landedIn(w);
      w.at(box(700, 720));
      let frames = 0;
      await revealAndTell(() => w.range('p'), { ...w.deps(), frame: async () => {
        w.log.push('frame');
        if ((frames += 1) === 3) w.at(box(80, 97)); // the placeholders above it took their own height
      } });
      expect(w.log).toEqual(['list 700..720', 'frame', 'frame', 'frame', 'list 80..97', 'frame', 'frame', 'frame', 'landed']);
      expect(heard).toEqual([{ placements: 2, steady: true }]);
    });

    it('a match that still moves at the frame cap: the reveal says it is done anyway, as not steady', async () => {
      const w = world('<div data-name="list"><p data-name="p">words</p></div>');
      const heard = landedIn(w);
      let top = 700;
      w.at(box(top, top + 20));
      await revealAndTell(() => w.range('p'), { ...w.deps(), frame: async () => {
        w.log.push('frame');
        top -= 10;
        w.at(box(top, top + 20));
      } });
      expect(w.log.filter((line) => line === 'frame')).toHaveLength(STEADY_FRAMES);
      expect(w.log.at(-1)).toBe('landed');
      expect(heard).toEqual([{ placements: STEADY_FRAMES + 1, steady: false }]);
    });

    it('a reader who scrolls while it is watched: no more placements, and the reveal says nothing', async () => {
      const w = world('<div data-name="list"><p data-name="p">words</p></div>');
      landedIn(w);
      w.at(box(700, 720));
      await revealAndTell(() => w.range('p'), { ...w.deps(), frame: async () => {
        w.log.push('frame');
        w.scroller.dispatchEvent(new Event('wheel'));
        w.at(box(440, 460));
      } });
      expect(w.log).toEqual(['list 700..720', 'frame']);
    });

    // The list raises LIST_COMMANDED on its scroller for every command, the reveal's own placements included
    const commanding = (w: ReturnType<typeof world>) => {
      const deps = w.deps();
      return { ...deps, list: { scrollElement: w.scroller, reveal: (rect: { top: number; bottom: number }, avoid?: { top: number; bottom: number }) => {
        deps.list.reveal(rect, avoid);
        w.scroller.dispatchEvent(new Event(LIST_COMMANDED));
      } } };
    };

    it('its own placements are not a move of the reader’s: a match placed again still lands', async () => {
      const w = world('<div data-name="list"><p data-name="p">words</p></div>');
      const heard = landedIn(w);
      w.at(box(700, 720));
      let frames = 0;
      await revealAndTell(() => w.range('p'), { ...commanding(w), frame: async () => {
        w.log.push('frame');
        if ((frames += 1) === 1) w.at(box(440, 460));
      } });
      expect(w.log).toEqual(['list 700..720', 'frame', 'list 440..460', 'frame', 'frame', 'frame', 'landed']);
      expect(heard).toEqual([{ placements: 2, steady: true }]);
    });

    it('another command of the list while it is watched (Jump to latest): no more placements, and the reveal says nothing', async () => {
      const w = world('<div data-name="list"><p data-name="p">words</p></div>');
      landedIn(w);
      w.at(box(700, 720));
      await revealAndTell(() => w.range('p'), { ...commanding(w), frame: async () => {
        w.log.push('frame');
        w.scroller.dispatchEvent(new Event(LIST_COMMANDED)); // a button outside the scroller moved the list
        w.at(box(440, 460));
      } });
      expect(w.log).toEqual(['list 700..720', 'frame']);
    });

    it('a match that moves under a closed fold while it is watched: the fold opens, the reveal waits for it, places the match, and only then checks it holds still', async () => {
      const w = world(`<div data-name="list"><div data-name="bubble" ${FIND_CLIP}="bubble:u1"><p data-name="p">words</p></div></div>`);
      const heard = landedIn(w);
      w.boxes.set(w.el('bubble'), box(100, 400));
      w.at(box(300, 320)); // inside the collapsed preview
      let frames = 0;
      await revealAndTell(() => w.range('p'), { ...w.deps({ onOpen: () => w.boxes.set(w.el('bubble'), box(100, 900)) }), frame: async () => {
        w.log.push('frame');
        if ((frames += 1) === 1) w.at(box(600, 620)); // an image above it loaded: the match is pushed under the fold's edge
      } });
      expect(w.log).toEqual(['list 300..320', 'frame', 'open bubble:u1', 'settled', 'list 600..620', 'frame', 'frame', 'frame', 'landed']);
      expect(heard).toEqual([{ placements: 2, steady: true }]);
    });

    it('a fold opened while it is watched, during whose opening the reader moved the list: nothing more, and the reveal says nothing', async () => {
      const w = world(`<div data-name="list"><div data-name="bubble" ${FIND_CLIP}="bubble:u1"><p data-name="p">words</p></div></div>`);
      landedIn(w);
      w.boxes.set(w.el('bubble'), box(100, 400));
      w.at(box(300, 320));
      let frames = 0;
      await revealAndTell(() => w.range('p'), { ...w.deps({ onOpen: () => w.boxes.set(w.el('bubble'), box(100, 900)), moved: true }), frame: async () => {
        w.log.push('frame');
        if ((frames += 1) === 1) w.at(box(600, 620));
      } });
      expect(w.log).toEqual(['list 300..320', 'frame', 'open bubble:u1', 'settled']);
    });

    it('a reveal that goes stale while it is watched: no more placements, and the reveal says nothing', async () => {
      const w = world('<div data-name="list"><p data-name="p">words</p></div>');
      landedIn(w);
      w.at(box(700, 720));
      await revealAndTell(() => w.range('p'), { ...w.deps(), frame: async () => {
        w.log.push('frame');
        w.goStale();
        w.at(box(440, 460));
      } });
      expect(w.log).toEqual(['list 700..720', 'frame']);
    });
  });

  describe('a code block’s sticky copy control (R8)', () => {
    const block = '<div data-name="list"><div data-streamdown="code-block" data-name="block"><div><div data-streamdown="code-block-actions" data-name="control"><button>Copy</button></div></div><div data-streamdown="code-block-body" data-name="body"><pre><code><span data-name="p">match</span></code></pre></div></div></div>';

    it('is an inset at the top of the block’s own viewport: a match under it is scrolled clear', async () => {
      const w = world(block);
      w.views.set(w.el('body'), { view: box(100, 580, 0, 600), x: false, y: true });
      w.boxes.set(w.el('control'), box(108, 140, 560, 592));
      w.at(box(110, 130, 540, 580)); // inside the body's view, under the control
      await revealMatch(() => w.range('p'), w.deps());
      // centred in the view under the control: 120 - (140 + 580) / 2 = -240
      expect(w.log).toEqual(['scroll body y -240', 'list 350..370', 'frame', 'frame', 'frame']);
    });

    it('is passed to the list where it still covers the match after the block’s own scroll, so the list moves the match clear', async () => {
      const w = world(block);
      w.boxes.set(w.el('control'), box(8, 40, 560, 592));
      w.at(box(10, 30, 540, 580));
      await revealMatch(() => w.range('p'), w.deps());
      expect(w.log).toEqual(['list 10..30 clear of 8..40', 'frame', 'frame', 'frame']); // the list keeps the match clear of the control (its own containment: Transcript-scroll.test.tsx)
    });

    it('covers nothing it does not overlap', async () => {
      const w = world(block);
      w.boxes.set(w.el('control'), box(8, 40, 560, 592));
      w.at(box(10, 30, 0, 100));
      await revealMatch(() => w.range('p'), w.deps());
      expect(w.log).toEqual(['list 10..30', 'frame', 'frame', 'frame']);
    });
  });
});
