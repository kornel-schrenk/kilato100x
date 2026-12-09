# Kilátó: how it decides

This page holds the rules the code follows. The code cites it where a number comes from here.

## What counts as a place

A place is an OpenStreetMap node, way or multipolygon inside the Budapest administrative boundary. It needs one of these
keys: `amenity`, `shop`, `tourism`, `historic`, `leisure`, `craft` or `healthcare`. `src/core/categories.ts` sorts it
into one of eight categories, with ordered rules.

| Category | Examples |
|---|---|
| Sights | museums, galleries, monuments, memorials, viewpoints, artworks, churches, notable places from Wikipedia |
| Food & drink | cafés, restaurants, bars, bakeries, ice cream |
| Shops | every `shop=*` that is not food, health or a service |
| Services | banks, ATMs, post offices, hairdressers, repair shops |
| Culture | theatres, cinemas, libraries, arts centres, concert halls, baths |
| Health | pharmacies, doctors, dentists, opticians |
| Stay | hotels, hostels, guest houses, apartments |
| Basics | toilets, drinking water |

A place without a name (or a brand, or an ATM operator) is left out, except toilets and drinking water. The rules also
leave out places marked `access=private`, vacant shops, offices and parcel lockers. Memorial plaques and stolpersteine
stay out unless they have a Wikipedia or Wikidata tag, because there are thousands of them and most say little on a phone.

A Wikipedia article in Budapest that matches no OSM place becomes a place of its own: category Sights, kind "Notable place".

## Matching Wikipedia to places

1. The OSM `wikidata` tag matches the article's Wikidata item.
2. Otherwise the OSM `wikipedia` tag (`hu:Title`) matches the article's title.
3. Otherwise the Wikidata or Wikipedia tag is looked up, and the links it returns are used.
4. Otherwise the article's title, without a bracketed part such as "(Budapest)", matches the place's name after folding
   case and accents: within 200 m for sights, culture and stay, within 100 m for any other place. Each article goes to
   one place only, and steps 1 to 3 come first, so a name never takes an article an id already matched.

An article that matches no place becomes a notable place of its own, unless it is about something that is not a place
to look at:

- by its title or Wikipedia's coordinate type: a stop or station, a school, an event, a whole area that the other
  language marks as one, a street, depot, district, constituency, company, publisher, association, line or network (the
  last word of a Hungarian title, or an English title), or an event, crime, festival or list (a year at the start, or
  words such as "gyilkosság", "rablás", "eltűnése", "tüntetés", "murder", "festival");
- by what its Wikidata item is an instance of, followed up to four steps up the "subclass of" chain: an event, crime,
  disaster, exhibition, person or group of people, list, former country, destroyed building, factory or plant, hospital,
  embassy, prison, school, university or institute, ministry or office, broadcaster or publisher. The nearest class
  decides when the same item is also a building or a sight, a tie goes to "not a place", and an item that is itself a
  museum, a listed monument or a tourist attraction always stays. A company, organisation, business or street class
  leaves it out only when no building, structure, square, park, monument or natural feature class is found at all, so
  Gozsdu-udvar (a passage and a building complex) and a hotel stay.

`pipeline/merge.ts` holds the word lists and the classes.

"Near here now" offers a sight OSM maps as one (a church, a museum, a monument) with an article, never a notable place
of its own.

## The 1 km circle

Distance is haversine on a sphere of radius 6,371,008.8 m. A place is in the list when it is 1,000 m or nearer. The page
shows distances rounded to 10 m, says "here" under 5 m, and never shows 0 m.

The data is cut into cells of 0.01° of latitude by 0.015° of longitude, about 1.1 by 1.1 km in Budapest. A 1 km circle
touches at most 3 by 3 cells, so the page loads at most nine small files for one position.

While the page follows your location, a new fix moves the circle only when it is 15 m or more from the last centre, so
the list does not shuffle while you stand still. A search hit, "Look around here" or "Back to me" always moves it, and
so does a tap on the map in pick-a-spot mode.

## The map

The map shows every place of the list. The first 40 rows are full markers that take taps, on a phone and on a wide
screen alike, so the map always says "these first"; the rest are small dots that take none, so a tap on a crowded map never opens a place nobody aimed at. A tap opens the
marker whose centre is nearest to it, not the one drawn last, so in a dense street a tap on a marker opens that marker.
A place that a filter or a walk takes out of the list closes, and stays closed when it comes back. After a jump,
the first fix, or a change of order or filter, the map zooms to the full markers around the centre, out to the whole
circle when they spread that far; it never re-zooms while you walk.

While the page follows your location, a tap on the map only closes the open place and a drag only moves the map: the
list stays around you, and the map shows "Look around here" (move the list to the map's centre) and "Back to me". In
pick-a-spot mode the spot is the map's centre: a drag or a tap moves it, and opening a row never does (the map zooms
out around the spot instead of panning). The note that says so goes after the first tap or drag, and only its "Back to
me" button stays, at the right edge, so it no longer covers the map it asks you to tap. On a wide screen an open place's
sheet stands at the bottom of the map, so the note moves to the top.

The map zooms to the places at the top of the list. In a busy place (over 400 places in the circle), or where the
nearer half of the markers would have too little room on the map, it zooms to at most about 400 m around you, so "Most
relevant", whose first places lie all over the kilometre, does not turn into a heap. Your own position is a dot with a
pulsing halo, bigger on a wide screen; it follows the phone also while you look at a spot of your own, and it is not
drawn on a spot after a location error.

When the phone says its fix may be more than 100 m off, the map draws a dashed ring of that size and says "Your position
is rough (about N m)", with "Look around here" to pick the spot by hand. When location is refused, "Try location again"
asks once more; refused again, the page says to allow it in the browser's site settings. When fixes stop coming while
the page follows the phone (a metro, a tunnel, location switched off), the map says "Your position has not updated since
10:42. The list is around that spot." with "Try location again", and the next fix takes the note away. After any
location error, and before the first fix, the location button asks the phone again rather than going back to an old
fix, and the answer takes over from the spot. The button is named for what it does: "Use my location" when location
was never asked, "Try location again" when it asks again, "Back to me" when it goes back to a good fix; once location
is refused twice it is not offered at all. A fix that is not a position is ignored. These rules are the steps in
`src/core/location.ts`, which `verify/location-check.mjs` explores state by state. While search or About is open,
the page behind it is inert, so the keyboard and a screen reader stay in the dialog.

## Near here now

Above the unfiltered list, up to three cards: the nearest open place to eat or drink, the nearest open shop, and the
sight or culture place with a Wikipedia article that is not closed, picked by the "Most relevant" score among those
within 300 m (the nearest one when none is that close). Each must have a name. A category, Open now
or a kind switched on hides the cards, because the list itself is then the answer.

## Two orders

**Nearest** (the default): by distance, then by id, so equal distances keep a stable order.

**Most relevant**: by one score from 0 to 1, highest first, then nearest. The weights add up to 1.

| Part | Weight | Value |
|---|---|---|
| Distance | 0.40 | 1 at 0 m, falling in a straight line to 0 at 1,000 m |
| Wikipedia article | 0.25 | 1 with a Hungarian or English article, else 0 |
| Category | 0.20 | Sights 1, Culture 0.8, Food & drink 0.7, Shops 0.5, Health 0.4, Services 0.35, Stay 0.3, Basics 0.25; a notable place 0.5 |
| Open now | 0.15 | open 1, hours unclear or not known 0.5, closed 0 |

Examples, worked by hand in `test/unit/nearby.test.ts`:

- A sight with an article, open, at 0 m: 0.40 + 0.25 + 0.20 + 0.15 = 1.
- A shop with no article, closed, at 500 m: 0.20 + 0 + 0.10 + 0 = 0.30.
- A café with no article and no hours, at 250 m: 0.30 + 0 + 0.14 + 0.075 = 0.515.

A notable place is a Wikipedia article that matched no OpenStreetMap place. It shows under Sights, but nothing on the
ground confirms it is a place to look at, so it weighs as much as a shop: it comes after the sights that OpenStreetMap
also has, and an article still lifts it above a café at the same distance.

Category filters apply before either order. With no filter on, every category shows.

The numbers on the chips follow one rule: a category chip counts that category in the circle, and a kind chip counts that
kind in the chosen category. Neither changes when "Open now" is switched on. "Open now" counts the open places in what
the other chips have chosen.

## Open now

With "Open now" switched on, the places whose hours are not known or unclear are left out, and one quiet grey line above
the list says how many: they are not closed, the page just cannot tell. On a public holiday, when most of them have hours
that say nothing about the holiday, the line says "no hours, or hours that are not sure on a public holiday". The
switch itself brings them back.

A closed place says when it opens next: later today ("Closed · opens 16:00"), tomorrow, or on a weekday up to a week
ahead ("Closed · opens Mon 08:00"). When a public holiday or 24 December lies on the way and the hours say nothing
about holidays, or a day may or may not be a holiday, it says only "Closed".

The page reads OSM `opening_hours` with its own parser (`src/core/hours.ts`). The rule is **unknown over wrong**. The
parser either understands a value completely or says "hours unclear" and shows the raw value. It never guesses.

It understands:

- weekdays and ranges (`Mo-Fr`, `Sa,Su`, wrapping ranges such as `Fr-Mo`);
- times and several spans (`08:00-12:00,13:00-17:00`);
- spans past midnight (`22:00-02:00`, `18:00-26:00`);
- `24/7`, `off` and `closed`;
- months and dates (`Oct-Apr`, `Dec 24`);
- `PH`.

A `;` rule replaces the earlier hours for the days it selects, and a `,` rule adds to them. The specification reads
`Sa 16:00-03:00; Su 16:00-23:00` as closed early on Sunday morning, because the Sunday rule cuts Saturday's hours past
midnight. Most people who write it mean the bar is open until 03:00, so while cut hours would have run the page says
"Hours unclear", not "Closed"; after 03:00 it answers again. With `,` in place of `;` it is open then.

The page treats as unclear:

- hours that do not mention `PH`, on a public holiday or on 24 December, and early the next morning while hours from the
  holiday evening would decide it ("Public holiday: hours not sure"): banks, offices and most shops are shut then
  whatever their weekday hours say. A plain `24/7`, and a rule that names that very date (`Dec 25 off`), still answer,
  and so do hours that began on an ordinary evening: a bar open "until 04:00" on 31 December is open at 00:30 on
  1 January;
- a span that ends when it starts (`19:00-19:00`), which is far more often a typo than a whole day. `00:00-24:00` (and
  `00:00-00:00`) is the usual way to write a whole day, and is read as one;
- school holidays (`SH`);
- open ends (`18:00+`);
- comments;
- fallback rules (`||`);
- week numbers;
- sunrise and sunset;
- anything else it does not know.

Hungarian public holidays are computed from the date: the fixed days, plus Good Friday, Easter Sunday and Monday, and
Whit Sunday and Monday, which come from Easter. 24 December is a working day for some places and a holiday for others. On that day both readings
are checked, and the page answers only if they agree.

Time is the Budapest wall clock, from `Intl` with `Europe/Budapest`, whatever the phone's own time zone. The list is
checked again every minute and when the page comes back into view.

## Names and languages

The page title is the OSM `name`. Under it comes the name in the page's language (`name:en` or `name:hu`), but only when
OSM has one and it is different.

The page is in Hungarian when the phone's first language is Hungarian, and in English otherwise. A choice made with the
switch is kept in the browser's local storage.

Wikipedia links:

1. The article in the phone's language, when it exists.
2. Then the Hungarian article.
3. When neither exists: the English article, else any one.

Each link shows its language code, such as HU or EN, never a flag.

## Search

Search looks through the names of every place in the city, in both languages, once the search index has loaded. Case,
accents and apostrophes do not count, so `mcdonalds` finds McDonald's and `bazilika` finds Bazilika. Every typed word
must be in the name. Hits are sorted by a cost in metres (`searchCost` in `src/core/text.ts`): the distance from the
list's centre, plus 0 m for the exact name, 300 m when a word of the name starts with the first typed word, 600 m
otherwise, plus 250 m for each name word beyond the typed ones, divided by the category's weight (sights count more
than services). So the pharmacy 200 m away comes before the one 2 km away that has exactly the typed name.

## Privacy

The position stays in the phone. The page asks this site for data cells of about 1 km by name, such as
`cells/4749_1270.json`. It asks `tile.openstreetmap.org` for the map images of the area on screen. Neither request
holds the coordinates. `test/e2e/privacy.spec.ts` records every request during a walk and fails if a latitude or
longitude to 3 decimals appears in a URL, a header or a body.

There are no cookies, no analytics and no accounts. Local storage holds only the language choice.

## Map tiles

The OSM tile usage policy, `https://operations.osmfoundation.org/policies/tiles/`, read on 2026-12-08:

- The map shows "© OpenStreetMap contributors" with a link to the copyright page.
- The browser sends its normal Referer (`strict-origin-when-cross-origin`).
- The page loads only the tiles on screen: no prefetching, no service worker and no offline copies.
- The deepest zoom is 19.
- The About panel links to `openstreetmap.org/fixthemap` for map mistakes.

## Data freshness

A GitHub Actions workflow rebuilds the data every Monday. The page shows the date of the OSM data and its age in days.
After 10 days it adds a warning that the weekly rebuild may have stalled.
