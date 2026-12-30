// The Google page gws gives its person. Its redirect must still name the CLI's own loopback listener; both the Mac
// opening it and the machine giving back the answer check it. No other address is a destination for that answer.
import { answerTo, visitOf } from '../customized/act-connectors';

export function driveVisit(url: string) {
  const visit = visitOf(url);
  if (!visit) return null;
  const page = new URL(url);
  const back = new URL(visit.back);
  const state = page.searchParams.get('state')!;
  if (page.origin !== 'https://accounts.google.com' || page.username || page.password || Number(back.port) < 1024) return null;
  return {
    port: Number(back.port), state,
    answer: (path: string) => (path.startsWith(`${back.pathname}?`) ? answerTo(visit, `${back.origin}${path}`) : null),
  };
}
