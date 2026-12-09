// Directions: a button in a place's detail sheet that opens the phone's maps app with the place as the destination.
// Only the place's own position goes into the link; the maps app finds the user's position itself.
// iPhone and iPad: Apple Maps. Android: a geo: link, so the phone offers its maps apps (OsmAnd, Google Maps and others).
// Elsewhere: the place on openstreetmap.org. Cut: delete this file and its line in index.ts.
import type { Place } from '../core/nearby.ts';
import type { Feature } from './api.ts';

const TEXT = {
  hu: { button: 'Útvonal', osm: 'Mutasd az OpenStreetMapen', privacy: 'Az Útvonal gomb a telefon térképalkalmazását nyitja meg a hellyel mint úti céllal (számítógépen az openstreetmap.org-ot). A te helyzeted nincs a linkben.' },
  en: { button: 'Directions', osm: 'Show on OpenStreetMap', privacy: 'Directions opens the place in your phone\'s maps app, or on openstreetmap.org on a computer. Your own position is not in the link.' },
} as const;

export function directionsUrl(p: Place, label: string, ua: string): string {
  const ll = `${p.lat.toFixed(5)},${p.lon.toFixed(5)}`;
  // Apple Maps reads q as a search unless a place is given with ll or address; beside daddr it may search for the name
  // and not route. daddr alone is the documented way to ask for directions to a point.
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && /Mobile/.test(ua))) return `https://maps.apple.com/?daddr=${ll}`;
  if (/Android/.test(ua)) return `geo:${ll}?q=${ll}(${encodeURIComponent(label)})`;
  return `https://www.openstreetmap.org/?mlat=${p.lat.toFixed(5)}&mlon=${p.lon.toFixed(5)}#map=18/${ll.replace(',', '/')}`;
}

const PIN = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M12 21.5s-6.8-6.4-6.8-11.6a6.8 6.8 0 0 1 13.6 0c0 5.2-6.8 11.6-6.8 11.6Z" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"/><circle cx="12" cy="9.9" r="2.4" fill="currentColor"/></svg>';

export const directions: Feature = {
  id: 'directions',
  detail(p, ctx) {
    const label = p.name ?? '';
    const url = directionsUrl(p, label, navigator.userAgent);
    // On a computer the link shows the place on openstreetmap.org, which gives no directions: the button says so.
    const web = url.startsWith('https://www.openstreetmap.org/');
    const text = web ? TEXT[ctx.ui()].osm : TEXT[ctx.ui()].button;
    // Only the web page opens in a new tab. A geo: or Apple Maps link hands over to the maps app, and a new tab would be
    // left behind empty.
    return `<a class="directions" href="${ctx.esc(url)}"${web ? ' target="_blank" rel="noopener"' : ''}>${PIN}<span>${ctx.esc(text)}</span></a>`;
  },
  privacy: (ui) => TEXT[ui].privacy,
};
