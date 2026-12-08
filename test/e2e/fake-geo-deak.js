// Fakes a phone at Deák tér, Budapest, that has already allowed location access. Used by screenshot runs.
(() => {
  const pos = () => ({ coords: { latitude: 47.4979, longitude: 19.054, accuracy: 12, altitude: null, altitudeAccuracy: null, heading: null, speed: null }, timestamp: Date.now() });
  const geo = {
    getCurrentPosition: (ok) => setTimeout(() => ok(pos()), 30),
    watchPosition: (ok) => { setTimeout(() => ok(pos()), 30); return 1; },
    clearWatch: () => {},
  };
  Object.defineProperty(Navigator.prototype, 'geolocation', { configurable: true, get: () => geo });
  if (navigator.permissions) {
    const q = navigator.permissions.query.bind(navigator.permissions);
    navigator.permissions.query = (d) => (d && d.name === 'geolocation' ? Promise.resolve({ state: 'granted', onchange: null }) : q(d));
  }
})();
