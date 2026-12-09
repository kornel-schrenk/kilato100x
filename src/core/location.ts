// Where the list is centred, and why: the phone's position or a spot, as plain data, and the steps that change it.
// The page keeps one LocState, calls a step on each event, and then does what the step's `act` says with the map. The
// location watch follows `watching` (and `act: 'ask'` restarts it). verify/location-check.mjs explores the steps with
// the property checker. Pure: no DOM, no map, no clock (the time of a fix comes with it).
//
// Steps: start locating, a fix, a location error, pick a spot, Back to me (or Try location again), a drag on the map,
// a tap on the map. `mapNote` says what the note over the map shows for a state.

import type { LatLon } from './geo.ts';

export type Mode = 'none' | 'gps' | 'manual';
export type GpsStatus = 'idle' | 'locating' | 'ok' | 'denied' | 'unavailable' | 'lost';

export type LocState = {
  /** none: the first screen. gps: the list follows the phone. manual: the list is around a spot (picked, or fallen back to). */
  mode: Mode;
  /** lost: following the phone, fixes stopped after one came. */
  gps: GpsStatus;
  /** A location watch is running. */
  watching: boolean;
  lastFix: LatLon | null;
  /** When the last fix came (ms since 1970), to say how old the position is once fixes stop. */
  lastFixAt: number;
  /** The phone's own estimate of how far off the last fix may be, in metres. */
  accuracy: number;
  /** No fix has been followed yet: the first one shows the whole circle while the places load. */
  firstFix: boolean;
  /** On a spot because location failed, not because the user chose it: a late fix may still take over. Only on a spot. */
  fellBack: boolean;
  /** Following the phone, the user dragged the map away to look: the list stays around them. Only while following. */
  lookAway: boolean;
  /** Location was refused and the user asked for it again: a second refusal points to the browser's settings. */
  askedAgain: boolean;
  /** On a spot, the user has tapped or dragged the map once: the note keeps only its buttons. */
  spotTouched: boolean;
};

/** A fix the phone says may be more than this far off is said as rough, with a ring. */
export const ROUGH_M = 100;

export function initialLocation(): LocState {
  return { mode: 'none', gps: 'idle', watching: false, lastFix: null, lastFixAt: 0, accuracy: 0, firstFix: true, fellBack: false, lookAway: false, askedAgain: false, spotTouched: false };
}

type Result<A extends string> = { s: LocState; act: A };

/** Watch the phone's position, or, with no location service, fail as unavailable. */
function watchAgain(s: LocState, geo: boolean): Result<'none' | 'fall-back'> {
  if (!geo) return failed({ ...s, watching: false }, 'unavailable');
  return { s: { ...s, gps: 'locating', watching: true }, act: 'none' };
}

/** The first screen asks for location (Start, or a phone that already allows it). Only on the first screen. */
export function locate(s: LocState, geo: boolean): Result<'none' | 'fall-back'> {
  if (s.mode !== 'none') return { s, act: 'none' };
  return watchAgain(s, geo);
}

export type Fix = { lat: number; lon: number; accuracy: number; at: number };

/**
 * A fix from the watch. take-over: a late fix after a fall-back, follow it now. first: the first fix followed. follow:
 * the next one. keep-spot: the user chose a spot, which a fix never moves. ignore: no watch, or not a position.
 */
export function fix(s: LocState, f: Fix): Result<'ignore' | 'keep-spot' | 'take-over' | 'first' | 'follow'> {
  if (!s.watching || !Number.isFinite(f.lat) || !Number.isFinite(f.lon)) return { s, act: 'ignore' };
  const n: LocState = {
    ...s,
    gps: 'ok',
    lastFix: { lat: f.lat, lon: f.lon },
    lastFixAt: f.at,
    accuracy: Number.isFinite(f.accuracy) && f.accuracy > 0 ? f.accuracy : 0,
    askedAgain: false,
  };
  if (s.mode === 'manual' && !s.fellBack) return { s: n, act: 'keep-spot' };
  const act = s.mode === 'manual' ? 'take-over' : s.firstFix ? 'first' : 'follow';
  return { s: { ...n, mode: 'gps', fellBack: false, firstFix: false }, act };
}

/**
 * A location error. Following the phone after a fix, "unavailable" means the list is about where you were: lost.
 * A refusal ends the watch. On the first screen the page falls back to a spot (Deák tér): act fall-back.
 */
export function failed(s: LocState, status: 'denied' | 'unavailable'): Result<'none' | 'fall-back'> {
  if (status !== 'denied' && status !== 'unavailable') throw new Error(`not a location error: ${String(status)}`);
  const gps: GpsStatus = status === 'unavailable' && s.mode === 'gps' && s.lastFix ? 'lost' : status;
  const n: LocState = { ...s, gps, watching: status === 'denied' ? false : s.watching };
  if (s.mode === 'none') return { s: onSpot(n, true), act: 'fall-back' };
  if (s.mode === 'manual' && status === 'denied') return { s: { ...n, fellBack: false }, act: 'none' };
  return { s: n, act: 'none' };
}

/** On a spot. `auto`: the page chose it because location failed, so a late fix may still take over. */
function onSpot(s: LocState, auto: boolean): LocState {
  return { ...s, mode: 'manual', fellBack: auto && s.gps !== 'denied', lookAway: false, spotTouched: s.mode === 'manual' ? s.spotTouched : false };
}

/** The user picks a spot: Look around here, Deák tér, a search hit. */
export function pick(s: LocState): LocState {
  return onSpot(s, false);
}

/**
 * Back to me, or Try location again. ask: location failed or never came, so ask again (the page restarts the watch)
 * and let the answer take over. refit: following all along, the map was only dragged away. return: back from a spot
 * to the last fix. Not on the first screen.
 */
export function backToMe(s: LocState, geo: boolean): Result<'none' | 'ask' | 'refit' | 'return'> {
  if (s.mode === 'none') return { s, act: 'none' };
  if (s.gps === 'denied' || s.gps === 'lost' || s.gps === 'unavailable' || !s.lastFix) {
    const asked: LocState = { ...s, askedAgain: s.askedAgain || s.gps === 'denied', fellBack: s.mode === 'manual', lookAway: false, spotTouched: false };
    return { s: watchAgain(asked, geo).s, act: 'ask' };
  }
  if (s.mode === 'gps') return { s: { ...s, lookAway: false }, act: 'refit' };
  return { s: { ...s, mode: 'gps', fellBack: false, lookAway: false }, act: 'return' };
}

/** A drag on the map. Following the phone it only moves the map (looking away); on a spot it moves the spot. */
export function drag(s: LocState): LocState {
  if (s.mode === 'none') return s;
  if (s.mode === 'gps') return s.lookAway ? s : { ...s, lookAway: true };
  return { ...s, fellBack: false, spotTouched: true };
}

/**
 * A tap on the map. Following the phone a stray tap must not throw your position away: it only closes the open place
 * (close). On a spot it moves the spot there (pan).
 */
export function tap(s: LocState): Result<'none' | 'close' | 'pan'> {
  if (s.mode === 'none') return { s, act: 'none' };
  if (s.mode === 'gps') return { s, act: 'close' };
  return { s: { ...s, fellBack: false, spotTouched: true }, act: 'pan' };
}

export type NoteText = 'locating' | 'lost' | 'deniedSettings' | 'gpsOff' | 'denied' | 'unavailable' | 'manual' | 'lookAway' | 'rough';
/**
 * The note over the map, and what the map draws for you. text: what it says (null: nothing). look: offer "Look around
 * here". me: offer the location button, named for what it does: "Use my location" when location was never asked
 * (use), "Try location again" when it asks again after an error or before any fix (retry), "Back to me" when it goes
 * back to a good fix. rough: draw the accuracy ring. dot: draw your position, also while you look at a spot of your own.
 */
export type MapNote = { text: NoteText | null; look: boolean; me: boolean; retry: boolean; use: boolean; rough: boolean; dot: boolean };

export function mapNote(s: LocState, geo: boolean): MapNote {
  const following = s.mode === 'gps';
  const rough = following && s.gps === 'ok' && s.accuracy > ROUGH_M;
  const stopped = following && (s.gps === 'lost' || s.gps === 'denied');
  let text: NoteText | null = null;
  if (s.gps === 'locating' && s.mode !== 'manual') text = 'locating';
  else if (stopped) text = s.gps === 'lost' ? 'lost' : s.askedAgain ? 'deniedSettings' : 'gpsOff';
  else if (s.mode === 'manual' && !s.spotTouched) text = s.gps === 'denied' ? (s.askedAgain ? 'deniedSettings' : 'denied') : s.gps === 'unavailable' ? 'unavailable' : 'manual';
  else if (following && s.lookAway) text = 'lookAway';
  else if (rough) text = 'rough';
  const look = following && (s.lookAway || rough);
  // Refused once: offer to ask again. Refused again: only the browser's settings can undo it, and the note says so, so
  // no location button is offered at all ("Look around here" still is).
  const refusedTwice = s.gps === 'denied' && s.askedAgain;
  const me = ((s.mode === 'manual' && geo) || stopped || (following && s.lookAway)) && !refusedTwice;
  const asks = s.gps === 'denied' || s.gps === 'lost' || s.gps === 'unavailable' || !s.lastFix; // what backToMe does
  const use = me && s.gps === 'idle';
  const retry = me && asks && !use;
  // Your position, wherever the list is: following, or on a spot while fixes still come. Not a fix from before an error.
  const dot = !!s.lastFix && (following || s.gps === 'ok');
  return { text, look, me, retry, use, rough, dot };
}
