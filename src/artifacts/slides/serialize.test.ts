// P3-C M1 (D1): the canonical serializer.
import { describe, expect, it } from 'vitest';
import { loadSlide } from './parse';
import { serializeSlide } from './serialize';

const slideOf = (html: string) => {
  const l = loadSlide(html);
  if (!l.ok) throw new Error(l.held.reasons.join('; '));
  return l.slide;
};

describe('serializeSlide', () => {
  it('writes pinned children under the flow layer first, then the flow, then the pinned ones over it', () => {
    const html = '<section id="s"><p id="under" style="position:absolute; left:0px; top:0px">u</p><p id="flow">f</p><p id="over" style="position:absolute; left:0px; top:0px">o</p><p id="flow2">g</p></section>';
    expect([...serializeSlide(slideOf(html)).matchAll(/ id="([^"]+)"/g)].map((m) => m[1])).toEqual(['s', 'under', 'flow', 'flow2', 'over']);
  });

  it('writes text with minimal escaping and the canonical mark nesting', () => {
    const out = serializeSlide(slideOf('<section id="s"><p id="p"><i><b>a &amp; b</b></i>&nbsp;<u><a href="https://x.test/?a=1&amp;b=2">c &lt; d</a></u><br> e</p></section>'));
    expect(out).toBe('<section id="s">\n  <p id="p"><b><i>a &amp; b</i></b>&#160;<a href="https://x.test/?a=1&amp;b=2"><u>c &lt; d<br></u></a>e</p>\n</section>\n'); // a <br> closes no mark it need not
  });
});
