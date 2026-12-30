// The Google page gws gives its person. Its redirect must still name the CLI's own loopback listener; both the Mac
// opening it and the machine giving back the answer check it. No other address is a destination for that answer.
import { visitOf } from '../customized/act-connectors';

export function driveVisit(url: string) {
  const visit = visitOf(url);
  if (!visit) return null;
  const page = new URL(url);
  const back = new URL(visit.back);
  const state = page.searchParams.get('state');
  if (page.origin !== 'https://accounts.google.com' || page.username || page.password || page.searchParams.getAll('redirect_uri').length !== 1 ||
    Number(back.port) < 1024 || !state || page.searchParams.getAll('state').length !== 1) return null;
  return {
    port: Number(back.port), state,
    answer(path: string) {
      if (!path.startsWith(`${back.pathname}?`) || path.includes('#')) return null;
      const params = new URLSearchParams(path.slice(back.pathname.length + 1));
      if (params.getAll('state').length !== 1 || params.get('state') !== state) return null;
      if (params.has('error')) return 'denied';
      return params.getAll('code').length === 1 && params.get('code') ? 'code' : null;
    },
  };
}
