// Directions: a button in a place's detail sheet that opens the phone's maps app with the place as the destination.
// Only the place's own position goes into the link; the maps app finds the user's position itself.
// iPhone and iPad: Apple Maps. Android: a geo: link, so the phone offers its maps apps (OsmAnd, Google Maps and others).
// Elsewhere: the place on openstreetmap.org. Cut: delete this file and its line in index.ts.
import type { Place } from '../core/nearby.ts';
import type { Feature } from './api.ts';

const TEXT = {
  hu: { button: 'Útvonal', privacy: 'Az Útvonal gomb a telefon térképalkalmazását nyitja meg a hellyel mint úti céllal (számítógépen az openstreetmap.org-ot). A te helyzeted nincs a linkben.' },
  en: { button: 'Directions', privacy: 'Directions opens your phone\'s maps app with the place as the destination (on a computer, openstreetmap.org). Your own position is not in the link.' },
} as const;

export function directionsUrl(p: Place, label: string, ua: string): string {
  const ll = `${p.lat.toFixed(5)},${p.lon.toFixed(5)}`;
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && /Mobile/.test(ua))) return `https://maps.apple.com/?daddr=${ll}&q=${encodeURIComponent(label)}`;
  if (/Android/.test(ua)) return `geo:${ll}?q=${ll}(${encodeURIComponent(label)})`;
  return `https://www.openstreetmap.org/?mlat=${p.lat.toFixed(5)}&mlon=${p.lon.toFixed(5)}#map=18/${ll.replace(',', '/')}`;
}

const PIN = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M12 2.5a7 7 0 0 0-7 7c0 5 7 12 7 12s7-7 7-12a7 7 0 0 0-7-7Zm0 9.6a2.6 2.6 0 1 1 0-5.2 2.6 2.6 0 0 1 0 5.2Z" fill="currentColor"/></svg>';

export const directions: Feature = {
  id: 'directions',
  detail(p, ctx) {
    const label = p.name ?? '';
    return `<a class="directions" href="${ctx.esc(directionsUrl(p, label, navigator.userAgent))}" target="_blank" rel="noopener">${PIN}<span>${ctx.esc(TEXT[ctx.ui()].button)}</span></a>`;
  },
  privacy: (ui) => TEXT[ui].privacy,
};
