// The model of where the list is centred, for verify/location-check.mjs. The steps are the page's own functions in
// src/core/location.ts, and the note is the page's own mapNote. What the properties demand comes from docs/spec.md
// ("The 1 km circle" and the location notes) and from the location bugs of review rounds 1 to 4, each written below as
// a rule: a late fix thrown away, a stray tap moving your position, no way back after a refusal, a stale position said
// as yours, the note hiding what to do.
import { backToMe, drag, failed, fix, initialLocation, locate, mapNote, pick, tap } from '../src/core/location.ts';

const ROUGH_M = 100; // docs/spec.md: a fix that may be more than 100 m off is said as rough
const A = { lat: 47.4979, lon: 19.054, accuracy: 10, at: 1000 }; // Deák tér, a good fix
const C = { lat: 47.4925, lon: 19.054, accuracy: 420, at: 2000 }; // 600 m south, a rough one, later
const NAN = { lat: Number.NaN, lon: 19.054, accuracy: 10, at: 3000 }; // a broken location service
const NAN_LON = { lat: 47.4979, lon: Number.NaN, accuracy: 10, at: 3000 };
const NO_ACCURACY = { lat: 47.4979, lon: 19.054, accuracy: Number.NaN, at: 2000 }; // a position with no accuracy: taken as exact
const MODES = ['none', 'gps', 'manual'];
const STATUSES = ['idle', 'locating', 'ok', 'denied', 'unavailable', 'lost'];
const FLAGS = ['watching', 'firstFix', 'fellBack', 'lookAway', 'askedAgain', 'spotTouched'];

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const rest = (s, ...fields) => JSON.stringify(Object.fromEntries(Object.entries(s).filter(([k]) => !fields.includes(k))));
const position = (f) => ({ lat: f.lat, lon: f.lon });
// The page asks for location again (a failed or missing position) instead of going back to the last fix.
const asksAgain = (s) => s.gps === 'denied' || s.gps === 'lost' || s.gps === 'unavailable' || !s.lastFix;
// The note as the phone shows it: with a location service (every state with a fix was reached through one).
const note = (s) => mapNote(s, true);
// docs/spec.md: the accuracy the page keeps, 0 when the phone gives none.
const accuracyOf = (f) => (Number.isFinite(f.accuracy) && f.accuracy > 0 ? f.accuracy : 0);

export const model = {
  name: 'where the list is centred: the first screen, following the phone, a spot; three fixes (one with no accuracy), two broken ones, two errors',
  assumptions: [
    'three fixes stand for every fix: a good one at Deák tér, a rough one 600 m away and later, and one with no accuracy; where the list goes is the nearby model\'s concern',
    'a location error is a refusal or "unavailable" (a timeout counts as unavailable, as the page sends it)',
    'an error may arrive in any state, also with no watch running, which a real browser never does: the rules must hold in more states than the page meets',
    'the phone has a location service; with none, locate and Back to me are checked to fail as unavailable (their post conditions)',
    'the map itself (zoom, pan, the ring) is the page\'s; the model checks what each step asks of it',
    'one page, one state, no concurrent steps; every step that stays possible is eventually taken (strong fairness)',
  ],
  init: () => {
    const s = initialLocation();
    const want = { mode: 'none', gps: 'idle', watching: false, lastFix: null, lastFixAt: 0, accuracy: 0, firstFix: true, fellBack: false, lookAway: false, askedAgain: false, spotTouched: false };
    if (!same(s, want)) throw new Error(`the first state is ${JSON.stringify(s)}, the spec says ${JSON.stringify(want)}`);
    return s;
  },
  terminal: () => false,
  actions: [
    {
      name: 'locate', // Start on the first screen, or a phone that already allows location
      params: () => [true, false],
      pre: (s) => s.mode === 'none',
      refuses: 'unchanged',
      apply: (s, geo) => locate(s, geo).s,
      post: [
        (b, a, geo) => !geo || (a.gps === 'locating' && a.watching && a.mode === 'none') || 'with a location service, Start watches and says it is finding you',
        (b, a, geo) => geo || (a.gps === 'unavailable' && !a.watching && a.mode === 'manual' && a.fellBack) || 'with no location service, the page falls back to a spot at once',
        (b, a, geo) => locate(b, geo).act === (geo ? 'none' : 'fall-back') || 'the page is told to show Deák tér exactly when it fell back',
      ],
    },
    {
      name: 'fix',
      params: () => [A, C, NO_ACCURACY, NAN, NAN_LON],
      pre: (s, f) => s.watching && Number.isFinite(f.lat) && Number.isFinite(f.lon),
      refuses: 'unchanged',
      apply: (s, f) => fix(s, f).s,
      post: [
        (b, a, f) => (same(a.lastFix, position(f)) && a.gps === 'ok' && a.lastFixAt === f.at && a.accuracy === accuracyOf(f)) || 'a fix is the position, its time and its accuracy (0 when the phone gives none), and location is ok',
        (b, a) => !a.askedAgain || 'a fix clears "asked again": a later refusal is a first one again',
        (b, a) => !(b.mode === 'manual' && !b.fellBack) || (a.mode === 'manual' && rest(a, 'gps', 'lastFix', 'lastFixAt', 'accuracy', 'askedAgain') === rest(b, 'gps', 'lastFix', 'lastFixAt', 'accuracy', 'askedAgain')) || 'a fix never moves a spot the user chose',
        (b, a) => !(b.mode === 'manual' && b.fellBack) || (a.mode === 'gps' && !a.fellBack) || 'a late fix after a fall-back takes over (round 1)',
        (b, a) => b.mode !== 'none' || a.mode === 'gps' || 'the first fix starts following the phone',
        (b, a) => b.mode !== 'gps' || (a.mode === 'gps' && a.lookAway === b.lookAway) || 'following, a fix does not end looking away',
        (b, a) => a.firstFix === (b.mode === 'manual' && !b.fellBack ? b.firstFix : false) || 'the first fix followed uses up "first fix"; a fix on a chosen spot leaves it',
        (b, a) => a.fellBack === false || 'after a fix nothing is a fall-back any more',
        (b, a, f) => {
          const act = fix(b, f).act;
          const want = b.mode === 'manual' ? (b.fellBack ? 'take-over' : 'keep-spot') : b.firstFix ? 'first' : 'follow';
          return act === want || `the page is told ${act}, the spec says ${want}`;
        },
      ],
    },
    {
      name: 'failed',
      params: () => ['denied', 'unavailable', 'timeout'],
      pre: (s, e) => e === 'denied' || e === 'unavailable',
      refuses: 'throw',
      apply: (s, e) => failed(s, e).s,
      post: [
        (b, a, e) => a.gps === (e === 'unavailable' && b.mode === 'gps' && b.lastFix ? 'lost' : e) || 'following after a fix, "unavailable" is lost; otherwise the error is what it says',
        (b, a, e) => e !== 'denied' || !a.watching || 'a refusal ends the watch',
        (b, a, e) => b.mode !== 'none' || (a.mode === 'manual' && a.fellBack === (e !== 'denied')) || 'on the first screen an error falls back to a spot, which a late fix may take over unless location was refused',
        (b, a) => b.mode === 'none' || a.mode === b.mode || 'an error never changes between following and a spot',
        (b, a) => same(a.lastFix, b.lastFix) || 'an error keeps the last fix',
        (b, a, e) => e !== 'unavailable' || a.watching === b.watching || '"unavailable" keeps watching: the phone may still answer',
        (b, a, e) => a.fellBack === (b.mode === 'none' ? e !== 'denied' : b.mode === 'manual' && e === 'denied' ? false : b.fellBack) || 'after a refusal no late fix can take over; another error keeps the fall-back as it was',
        (b, a, e) => failed(b, e).act === (b.mode === 'none' ? 'fall-back' : 'none') || 'the page is told to show Deák tér exactly when it fell back',
      ],
    },
    {
      name: 'pick', // Look around here, Deák tér, a search hit
      params: () => [null],
      pre: () => true,
      refuses: 'unchanged',
      apply: (s) => pick(s),
      post: [
        (b, a) => (a.mode === 'manual' && !a.fellBack && !a.lookAway) || 'a picked spot is the user\'s: no fall-back, no looking away',
        (b, a) => b.mode === 'manual' || !a.spotTouched || 'a fresh spot says again what to do',
        (b, a) => rest(a, 'mode', 'fellBack', 'lookAway', 'spotTouched') === rest(b, 'mode', 'fellBack', 'lookAway', 'spotTouched') || 'picking a spot changes nothing about location',
      ],
    },
    {
      name: 'backToMe', // the location button: "Back to me", or "Try location again"
      params: () => [true, false],
      pre: (s) => s.mode !== 'none',
      refuses: 'unchanged',
      apply: (s, geo) => backToMe(s, geo).s,
      post: [
        (b, a, geo) => !asksAgain(b) || backToMe(b, geo).act === 'ask' || 'after an error or with no fix, the button asks again (round 1: a way back after a refusal)',
        (b, a, geo) => !asksAgain(b) || !geo || (a.watching && a.gps === 'locating') || 'asking again watches again',
        (b, a) => !asksAgain(b) || a.askedAgain === (b.askedAgain || b.gps === 'denied') || 'asking again after a refusal is remembered, so a second refusal points to the settings',
        (b, a) => !asksAgain(b) || a.mode === b.mode || 'asking again stays where the list is until an answer comes',
        (b, a) => !asksAgain(b) || b.mode !== 'manual' || a.fellBack || 'asking again from a spot lets the answer take over',
        (b, a) => asksAgain(b) || (a.mode === 'gps' && same(a.lastFix, b.lastFix)) || 'with a good fix, the button follows the phone again',
        (b, a) => !a.lookAway || 'the button ends looking away',
        (b, a) => !asksAgain(b) || !a.spotTouched || 'the answer to asking again is worth reading: the note says it again',
        (b, a, geo) => !asksAgain(b) || geo || (!a.watching && a.gps === (b.mode === 'gps' && b.lastFix ? 'lost' : 'unavailable')) || 'with no location service, asking again fails at once as unavailable',
        (b, a) => asksAgain(b) || rest(a, 'mode', 'fellBack', 'lookAway') === rest(b, 'mode', 'fellBack', 'lookAway') || 'going back to a good fix changes nothing about location itself',
        (b, a, geo) => asksAgain(b) || backToMe(b, geo).act === (b.mode === 'gps' ? 'refit' : 'return') || 'following, the button only brings the map back (refit); from a spot it returns to the last fix (return)',
      ],
    },
    {
      name: 'drag',
      params: () => [null],
      pre: (s) => s.mode !== 'none',
      refuses: 'unchanged',
      apply: (s) => drag(s),
      post: [
        (b, a) => b.mode !== 'gps' || (a.lookAway && rest(a, 'lookAway') === rest(b, 'lookAway')) || 'following, a drag only looks away: the list stays around you',
        (b, a) => b.mode !== 'manual' || (a.spotTouched && !a.fellBack && a.mode === 'manual') || 'on a spot, a drag moves the spot, which is then the user\'s',
      ],
    },
    {
      name: 'tap',
      params: () => [null],
      pre: (s) => s.mode !== 'none',
      refuses: 'unchanged',
      apply: (s) => tap(s).s,
      post: [
        (b, a) => b.mode !== 'gps' || (same(a, b) && tap(b).act === 'close') || 'following, a stray tap never throws your position away: it only closes the open place (round 2)',
        (b, a) => b.mode !== 'manual' || (a.spotTouched && !a.fellBack && tap(b).act === 'pan') || 'on a spot, a tap moves the spot',
      ],
    },
  ],
  invariants: [
    {
      name: 'state-shape',
      holds: (s) => {
        if (!MODES.includes(s.mode)) return `mode ${s.mode} is not known`;
        if (!STATUSES.includes(s.gps)) return `location status ${s.gps} is not known`;
        if (s.lastFix !== null && !(Number.isFinite(s.lastFix.lat) && Number.isFinite(s.lastFix.lon))) return 'the last fix is neither none nor a position';
        if (!(Number.isFinite(s.accuracy) && s.accuracy >= 0)) return 'the accuracy is not a distance';
        if (!(Number.isFinite(s.lastFixAt) && s.lastFixAt >= 0)) return 'the time of the last fix is not a time';
        for (const k of FLAGS) if (typeof s[k] !== 'boolean') return `${k} is not a yes or no`;
        if (Object.keys(s).length !== 11) return `the state has other fields: ${Object.keys(s)}`;
        return true;
      },
    },
    { name: 'following-has-a-position', holds: (s) => s.mode !== 'gps' || s.lastFix !== null || 'the list follows the phone with no position' },
    { name: 'first-screen-is-untouched', holds: (s) => s.mode !== 'none' || (s.lastFix === null && (s.gps === 'idle' || s.gps === 'locating') && !s.fellBack && !s.lookAway) || 'the first screen holds a position, an error or a choice' },
    { name: 'looking-away-only-while-following', holds: (s) => !s.lookAway || s.mode === 'gps' || 'looking away on a spot' },
    { name: 'fall-back-only-on-a-spot', holds: (s) => !s.fellBack || s.mode === 'manual' || 'a fall-back while not on a spot' },
    // Lost may stay on a spot picked after fixes stopped: the location button there asks again, as it does on any error.
    { name: 'lost-only-after-a-fix', holds: (s) => s.gps !== 'lost' || s.lastFix !== null || 'lost with no fix to have lost' },
    { name: 'locating-means-watching', holds: (s) => s.gps !== 'locating' || s.watching || 'finding you with no watch running' },
    { name: 'no-watch-after-a-refusal', holds: (s) => s.gps !== 'denied' || !s.watching || 'still watching after a refusal' },
    { name: 'asked-again-cleared-by-a-fix', holds: (s) => !s.askedAgain || s.gps !== 'ok' || '"asked again" outlived a fix' },
    {
      name: 'a-way-back-after-a-refusal', // round 1
      holds: (s) => s.mode === 'none' || s.gps !== 'denied' || s.askedAgain || (note(s).retry && note(s).me) || 'refused once, the page does not offer to ask again',
    },
    {
      name: 'refused-twice-points-to-the-settings',
      holds: (s) => s.mode === 'none' || s.gps !== 'denied' || !s.askedAgain || (s.mode === 'manual' && s.spotTouched) || (note(s).text === 'deniedSettings' && !note(s).retry) || 'refused twice, the note does not point to the browser\'s settings',
    },
    {
      name: 'a-stale-position-is-said', // round 4
      holds: (s) => !(s.mode === 'gps' && s.gps === 'lost') || (note(s).text === 'lost' && note(s).retry && note(s).me) || 'fixes stopped while following, and the note does not say since when, with Try location again',
    },
    { name: 'never-finding-you-on-a-spot', holds: (s) => s.mode !== 'manual' || note(s).text !== 'locating' || 'on a spot the note says it is finding you' },
    { name: 'a-spot-says-what-to-do-until-touched', holds: (s) => s.mode !== 'manual' || (note(s).text !== null) === !s.spotTouched || 'on a spot the note must say what to do until the map is touched, then keep only its buttons (round 4)' },
    { name: 'looking-away-offers-the-way-back', holds: (s) => !(s.mode === 'gps' && s.lookAway) || (note(s).look && (note(s).me || (s.gps === 'denied' && s.askedAgain))) || 'looking away, Back to me or Look around here is missing' },
    { name: 'refused-twice-no-location-button', holds: (s) => !(s.gps === 'denied' && s.askedAgain) || !note(s).me || 'refused twice, the page still offers a location button that cannot work' },
    {
      name: 'a-rough-fix-is-said', // round 3
      holds: (s) => !(s.mode === 'gps' && s.gps === 'ok' && s.accuracy > ROUGH_M) || (note(s).rough && note(s).look && (s.lookAway || note(s).text === 'rough')) || 'a fix over 100 m off is not said as rough, with Look around here and the ring',
    },
    {
      name: 'a-fix-that-is-no-position-is-ignored', // review round 5: a NaN fix threw inside the page
      holds: (s) => [NAN, NAN_LON].every((f) => fix(s, f).act === 'ignore' && same(fix(s, f).s, s)) && (s.watching || fix(s, A).act === 'ignore') || 'a fix that is not a position, or with no watch running, is not ignored',
    },
    { name: 'finding-you-is-said', holds: (s) => s.gps !== 'locating' || s.mode === 'manual' || note(s).text === 'locating' || 'while the page is finding you, the note does not say so' },
    { name: 'switched-off-is-said', holds: (s) => !(s.mode === 'gps' && s.gps === 'denied' && !s.askedAgain) || note(s).text === 'gpsOff' || 'location switched off while following is not said in its own words (round 4)' },
    {
      name: 'a-spot-says-why',
      holds: (s) => {
        if (s.mode !== 'manual' || s.spotTouched) return true;
        const want = s.gps === 'denied' ? (s.askedAgain ? 'deniedSettings' : 'denied') : s.gps === 'unavailable' ? 'unavailable' : 'manual';
        return note(s).text === want || `on a spot the note says ${note(s).text}, the spec says ${want}`;
      },
    },
    { name: 'looking-away-is-said', holds: (s) => !(s.mode === 'gps' && s.lookAway && s.gps !== 'locating' && s.gps !== 'lost' && s.gps !== 'denied') || note(s).text === 'lookAway' || 'looking away, the note does not say the list is still around you' },
    { name: 'a-spot-offers-the-location-button', holds: (s) => s.mode !== 'manual' || (s.gps === 'denied' && s.askedAgain) || note(s).me || 'on a spot, the location button is missing' },
    {
      name: 'the-button-says-what-it-does', // review round 5: "Back to me" when no position had ever come
      holds: (s) => !note(s).me || (note(s).retry || note(s).use) === asksAgain(s) || `the button is named ${note(s).use ? 'Use my location' : note(s).retry ? 'Try location again' : 'Back to me'} but it ${asksAgain(s) ? 'asks again' : 'goes back to the last fix'}`,
    },
    { name: 'never-asked-says-use-my-location', holds: (s) => !(note(s).me && s.gps === 'idle') || note(s).use || 'location was never asked, and the button is not named "Use my location"' },
    { name: 'use-my-location-only-before-asking', holds: (s) => !note(s).use || (s.gps === 'idle' && s.lastFix === null && !note(s).retry) || '"Use my location" after location was asked' },
    { name: 'the-dot-is-you', holds: (s) => !note(s).dot || s.lastFix !== null || 'a position dot with no fix' },
    { name: 'a-fresh-fix-is-drawn', holds: (s) => !(s.gps === 'ok' && s.lastFix) || note(s).dot || 'a fresh fix is not drawn on the map (review round 5: the dot stayed behind on a spot of your own)' },
    { name: 'following-draws-you', holds: (s) => s.mode !== 'gps' || note(s).dot || 'following the phone with no position dot' },
    { name: 'no-old-dot-on-a-spot', holds: (s) => !(s.mode === 'manual' && s.gps !== 'ok') || !note(s).dot || 'on a spot after a location error, the dot shows a position from before it' },
    { name: 'no-back-to-me-while-following', holds: (s) => !(s.mode === 'gps' && !s.lookAway && s.gps !== 'lost' && s.gps !== 'denied') || !note(s).me || 'following the phone with the map on you, the page offers Back to me' },
    { name: 'no-location-service-no-location-button', holds: (s) => s.mode !== 'manual' || !mapNote(s, false).me || 'with no location service, a spot offers a location button' },
    { name: 'a-retry-is-a-button', holds: (s) => (!note(s).retry && !note(s).use) || note(s).me || 'the page offers to ask for location with no button' },
    { name: 'no-ring-without-a-rough-fix', holds: (s) => !note(s).rough || (s.mode === 'gps' && s.accuracy > ROUGH_M) || 'the accuracy ring drawn for a good fix or on a spot' },
  ],
  liveness: [
    {
      name: 'a-late-fix-takes-over-unless-the-user-chose',
      from: (s) => s.mode === 'manual' && s.fellBack,
      to: (s) => s.mode === 'gps' || !s.fellBack,
    },
    { name: 'looking-away-ends', from: (s) => s.lookAway, to: (s) => !s.lookAway },
    { name: 'finding-you-gets-an-answer', from: (s) => s.gps === 'locating', to: (s) => s.gps !== 'locating' },
  ],
};
