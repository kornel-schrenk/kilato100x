// Which OpenStreetMap objects count as a place Kilátó shows, and in which category. Shared by the page and the data build.

export const CATEGORIES = ['sights', 'food', 'shops', 'services', 'culture', 'health', 'stay', 'basics'] as const;
export type Category = (typeof CATEGORIES)[number];

export type Tags = Record<string, string>;

export type Classified = { cat: Category; kind: string };

const TOURISM_SIGHTS = new Set(['attraction', 'museum', 'viewpoint', 'artwork', 'gallery', 'zoo', 'theme_park', 'aquarium']);
const TOURISM_STAY = new Set(['hotel', 'hostel', 'guest_house', 'apartment', 'motel']);
const HISTORIC_SKIP = new Set(['no', 'yes', 'boundary_stone', 'milestone', 'district', 'tomb']);
const MEMORIAL_SKIP = new Set(['plaque', 'stolperstein', 'blue_plaque']);
const AMENITY_FOOD = new Set(['cafe', 'restaurant', 'bar', 'pub', 'fast_food', 'ice_cream', 'biergarten', 'food_court']);
const AMENITY_CULTURE = new Set(['theatre', 'cinema', 'arts_centre', 'library', 'concert_hall', 'nightclub', 'public_bath', 'planetarium', 'music_venue', 'community_centre']);
const AMENITY_HEALTH = new Set(['pharmacy', 'doctors', 'dentist', 'clinic', 'hospital', 'veterinary']);
const AMENITY_SERVICES = new Set(['bank', 'atm', 'post_office', 'bureau_de_change', 'fuel', 'car_wash', 'police', 'townhall', 'courthouse', 'bicycle_rental', 'car_rental', 'internet_cafe', 'driving_school', 'language_school', 'childcare', 'kindergarten']);
const AMENITY_SIGHTS = new Set(['place_of_worship', 'fountain', 'monastery', 'clock']);
const AMENITY_BASICS = new Set(['toilets', 'drinking_water']);
const AMENITY_SHOPS = new Set(['marketplace']);
const LEISURE_CULTURE = new Set(['park', 'garden', 'sports_centre', 'stadium', 'fitness_centre', 'swimming_pool', 'water_park', 'nature_reserve', 'dance', 'escape_game', 'bowling_alley', 'amusement_arcade']);
const SHOP_FOOD = new Set(['bakery', 'pastry', 'confectionery', 'coffee', 'tea', 'chocolate']);
const SHOP_SERVICES = new Set(['hairdresser', 'beauty', 'laundry', 'dry_cleaning', 'copyshop', 'travel_agency', 'tailor', 'shoe_repair', 'massage', 'tattoo', 'funeral_directors', 'pawnbroker', 'rental', 'locksmith', 'key_cutter', 'photo', 'repair', 'mobile_phone_repair', 'cosmetics_service', 'nail_salon', 'ticket', 'lottery', 'money_lender']);
const SHOP_HEALTH = new Set(['optician', 'medical_supply', 'hearing_aids']);
const SHOP_SKIP = new Set(['no', 'vacant', 'disused', 'yes_but_closed', 'closed']);
const CRAFT_SERVICES = new Set(['shoemaker', 'tailor', 'key_cutter', 'watchmaker', 'jeweller', 'photographer', 'upholsterer', 'locksmith', 'goldsmith', 'bookbinder', 'dressmaker', 'clockmaker', 'brewery', 'confectionery', 'winery']);

/**
 * The category and kind of an object, or null when Kilátó does not show it.
 * The kind is the OSM value that decided it (such as "cafe" or "museum"), used for the label under the name.
 * Order matters: a museum in a historic building is a sight, a café that is also a bakery is food.
 */
export function classify(tags: Tags): Classified | null {
  if (tags.disused === 'yes' || tags.abandoned === 'yes') return null;
  const { amenity, shop, tourism, historic, leisure, craft, healthcare } = tags;

  if (tourism && TOURISM_SIGHTS.has(tourism)) return { cat: 'sights', kind: tourism };
  if (amenity && AMENITY_SIGHTS.has(amenity)) return { cat: 'sights', kind: amenity };
  if (historic && !HISTORIC_SKIP.has(historic)) {
    const memorial = tags.memorial;
    const isMinorMemorial = (historic === 'memorial' && memorial && MEMORIAL_SKIP.has(memorial)) || historic === 'wayside_cross' || historic === 'wayside_shrine';
    if (!isMinorMemorial || tags.wikipedia || tags.wikidata) return { cat: 'sights', kind: historic };
  }
  if (amenity && AMENITY_CULTURE.has(amenity)) return { cat: 'culture', kind: amenity };
  if (amenity && AMENITY_FOOD.has(amenity)) return { cat: 'food', kind: amenity };
  if (shop && SHOP_FOOD.has(shop)) return { cat: 'food', kind: shop };
  if (amenity && AMENITY_HEALTH.has(amenity)) return { cat: 'health', kind: amenity };
  if (healthcare && healthcare !== 'yes' && !amenity && !shop) return { cat: 'health', kind: healthcare };
  if (shop && SHOP_HEALTH.has(shop)) return { cat: 'health', kind: shop };
  if (tourism && TOURISM_STAY.has(tourism)) return { cat: 'stay', kind: tourism };
  if (leisure && LEISURE_CULTURE.has(leisure)) {
    // An unnamed park or a private pool is not a place to look for.
    if (tags.access === 'private' || tags.access === 'no') return null;
    return { cat: 'culture', kind: leisure };
  }
  if (amenity && AMENITY_SERVICES.has(amenity)) return { cat: 'services', kind: amenity };
  if (shop && SHOP_SERVICES.has(shop)) return { cat: 'services', kind: shop };
  if (craft && CRAFT_SERVICES.has(craft)) return { cat: 'services', kind: craft };
  if (amenity && AMENITY_SHOPS.has(amenity)) return { cat: 'shops', kind: amenity };
  if (shop && !SHOP_SKIP.has(shop)) return { cat: 'shops', kind: shop };
  if (amenity && AMENITY_BASICS.has(amenity)) {
    if (tags.access === 'private' || tags.access === 'no') return null;
    return { cat: 'basics', kind: amenity };
  }
  return null;
}

/**
 * The title a place gets, or null when it has none worth showing.
 * A place needs a name (or a brand, or for an ATM its operator). Only basics such as toilets and drinking water may be unnamed:
 * the page then labels them by kind in the UI language.
 */
export function placeTitle(tags: Tags, c: Classified): string | null {
  const name = tags.name?.trim();
  if (name) return name;
  const brand = tags.brand?.trim();
  if (brand) return brand;
  if (c.kind === 'atm' && tags.operator?.trim()) return tags.operator.trim();
  return null;
}

export function isShown(tags: Tags): Classified | null {
  const c = classify(tags);
  if (!c) return null;
  if (c.cat === 'basics') return c;
  return placeTitle(tags, c) ? c : null;
}
