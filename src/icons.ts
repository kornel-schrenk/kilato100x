// Drawn glyphs for the categories and the brand. Flat, poster style, one colour each, on a 24 by 24 grid.

import type { Category } from './core/categories.ts';

export const CATEGORY_COLOR: Record<Category, string> = {
  sights: '#C23B4E', // poster red
  food: '#D9731F', // sun, a shade darker so white glyphs read on it
  shops: '#1B6F78', // teal
  services: '#4D5A75', // slate
  culture: '#7A3B69', // plum
  health: '#2E7D4F', // green cross
  stay: '#14213D', // ink
  basics: '#2F7FB0', // water
};

const GLYPH: Record<Category, string> = {
  sights: '<path d="M12 2.2 22 7v2H2V7Z M3.6 10.2h3.2v8H3.6Z M10.4 10.2h3.2v8h-3.2Z M17.2 10.2h3.2v8h-3.2Z M2 19.2h20V22H2Z"/>',
  food: '<path d="M3 8.5h13.5v3.7a6 6 0 0 1-6 6H9a6 6 0 0 1-6-6Z M16.5 9.5h1.8a3.1 3.1 0 0 1 0 6.2h-2.4v-2.2h2.4a.9.9 0 0 0 0-1.8h-1.8Z M2 19.6h15.5V22H2Z M7.2 1.8c1.6 1.2 1.6 2.7 0 4l1.1.9c2.3-1.8 2.3-4 0-5.8Z M11.6 1.8c1.6 1.2 1.6 2.7 0 4l1.1.9c2.3-1.8 2.3-4 0-5.8Z"/>',
  shops: '<path d="M4.6 8.2h14.8l1.1 13.6H3.5Z M8 8.2V7a4 4 0 0 1 8 0v1.2h-2.2V7a1.8 1.8 0 0 0-3.6 0v1.2Z"/>',
  services: '<g transform="rotate(45 12 12)"><rect x="10.4" y="9.5" width="3.2" height="13" rx="1.6"/><path d="M7.6 1.6h2.6v4.6h3.6V1.6h2.6a5.4 5.4 0 0 1-1.7 8.9h-5.4a5.4 5.4 0 0 1-1.7-8.9Z"/></g>',
  culture: '<path d="M12 2.2l2.9 6.2 6.7.7-5 4.6 1.4 6.6L12 17l-6 3.3 1.4-6.6-5-4.6 6.7-.7Z"/>',
  health: '<path d="M9 2.8h6v6.2h6.2v6H15v6.2H9V15H2.8V9H9Z"/>',
  stay: '<path d="M2 5.5h2.4v7.7h17.6V20h-2.4v-2.6H4.4V20H2Z M7.3 7.6a2.4 2.4 0 1 1 0 4.8 2.4 2.4 0 0 1 0-4.8Z M10.6 8.2h8.2a3.2 3.2 0 0 1 3.2 3.2v.9H10.6Z"/>',
  basics: '<path d="M12 2.4s-7 8-7 12.6a7 7 0 0 0 14 0C19 10.4 12 2.4 12 2.4Z"/>',
};

export function categoryIcon(cat: Category, size = 22): string {
  return `<svg class="glyph" viewBox="0 0 24 24" width="${size}" height="${size}" fill="currentColor" aria-hidden="true">${GLYPH[cat]}</svg>`;
}

/** The brand: a lookout tower on a sun disc. */
export const TOWER = `<svg viewBox="0 0 48 48" aria-hidden="true" class="tower">
  <circle cx="24" cy="22" r="17" fill="#F28F3B"/>
  <path d="M17 44 20.5 18h7L31 44Z" fill="#14213D"/>
  <path d="M18.5 18h11l-1-3.5h-9Z" fill="#14213D"/>
  <path d="M19 14.5h10v-4h-2v1.6h-2v-1.6h-2v1.6h-2v-1.6h-2Z" fill="#14213D"/>
  <path d="M23.6 10.5V4.5h.8V10.5Z M24.4 4.6l4.6 1.6-4.6 1.6Z" fill="#C23B4E"/>
  <path d="M22.3 24h3.4v4.6h-3.4Z M21.7 33h4.6v5h-4.6Z" fill="#F6E8CF"/>
</svg>`;

/** The intro scene: Buda's hills, the tower on the top one, the river and a bridge. Flat colour, no outlines. */
export const SCENE = `<svg viewBox="0 0 360 200" preserveAspectRatio="xMidYMax slice" aria-hidden="true" class="scene">
  <rect width="360" height="200" fill="#F6E8CF"/>
  <circle cx="250" cy="72" r="46" fill="#F28F3B"/>
  <path d="M0 120 C60 80 110 70 160 92 C200 108 240 72 300 84 C330 90 350 100 360 104 V200 H0Z" fill="#1B6F78" opacity=".55"/>
  <path d="M0 138 C50 112 90 104 130 118 C170 132 190 96 230 92 C270 88 300 116 360 120 V200 H0Z" fill="#1B6F78"/>
  <g transform="translate(222 46)" fill="#14213D">
    <path d="M-7 48 -4 16h8l3 32Z"/><path d="M-6 16h12l-1-4H-5Z"/><path d="M-5.5 12h11V7h-2v2h-2V7h-2.5v2h-2V7h-2.5Z"/>
    <path d="M-.4 7V0h.8v7Z"/><path d="M.4 .2l5 1.8-5 1.8Z" fill="#C23B4E"/>
  </g>
  <path d="M0 158 C90 150 270 150 360 158 V200 H0Z" fill="#14213D"/>
  <path d="M0 166 C90 160 270 160 360 166" stroke="#F6E8CF" stroke-width="2" fill="none" opacity=".35"/>
  <path d="M40 158 V144 M120 154 V138 M40 144 Q80 128 120 138 Q160 128 200 144 M200 158 V144" stroke="#C23B4E" stroke-width="4" fill="none"/>
</svg>`;

export const ICON = {
  search: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" stroke-width="2.6"/><path d="M15.5 15.5 21 21" stroke="currentColor" stroke-width="2.8" stroke-linecap="round"/></svg>',
  info: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><circle cx="12" cy="12" r="9.5" fill="none" stroke="currentColor" stroke-width="2.4"/><path d="M12 10.5v6.5" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/><circle cx="12" cy="7.2" r="1.6" fill="currentColor"/></svg>',
  close: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" stroke="currentColor" stroke-width="2.8" stroke-linecap="round"/></svg>',
  locate: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><circle cx="12" cy="12" r="4" fill="currentColor"/><circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M12 1.5v3M12 19.5v3M1.5 12h3M19.5 12h3" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
  arrow: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M7 17 17 7M9 7h8v8" stroke="currentColor" stroke-width="2.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};
