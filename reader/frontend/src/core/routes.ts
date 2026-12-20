// Canonical app hash-route builders, mirroring `app/ids.py` `to_route`. One place, so a route
// shape change (or an ids-parity fix) lands here and nowhere else; the reader's links, search
// jumps, backlinks, pins and news chips all format routes through these (the client-side fast
// path of the shared `/api/resolve` contract — see `resolveCitation` in `api/client.ts`).

export const cfrSectionHref = (title: number, id: string, para?: string | null): string =>
  `#/title/${title}/section/${encodeURIComponent(id)}${para ? `?p=${encodeURIComponent(para)}` : ''}`;

export const cfrPartHref = (title: number, part: string | number): string =>
  `#/title/${title}/part/${encodeURIComponent(String(part))}`;

export const cfrPartFullHref = (title: number, part: string | number, from?: string | null): string =>
  `#/title/${title}/part/${encodeURIComponent(String(part))}/full${from ? `?from=${encodeURIComponent(from)}` : ''}`;

export const uscSectionHref = (title: number, id: string, para?: string | null): string =>
  `#/usc/${title}/section/${encodeURIComponent(id)}${para ? `?p=${encodeURIComponent(para)}` : ''}`;

export const frDocumentHref = (doc: string): string =>
  `#/news/fr/${encodeURIComponent(doc)}`;

export const constitutionUnitHref = (id: string): string =>
  `#/constitution/${encodeURIComponent(id)}`;
