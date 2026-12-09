import { createReadStream, existsSync, statSync } from 'node:fs';
import { join, normalize } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

// `npm run dev:demo` (mode "demo"): the page reads the recorded test slice in test/fixtures/data (Deák tér, Újpest and
// Csepel centre) as its data/, so a fresh checkout runs without the 15-minute `npm run data`.
function demoData(): Plugin {
  const root = join(import.meta.dirname, 'test/fixtures/data');
  return {
    name: 'kilato-demo-data',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = (req.url ?? '').split('?')[0];
        if (!path.startsWith('/data/')) return next();
        const file = normalize(join(root, decodeURIComponent(path.slice('/data/'.length))));
        if (!file.startsWith(root) || !existsSync(file) || !statSync(file).isFile()) { res.statusCode = 404; res.end(); return; }
        res.setHeader('Content-Type', 'application/json');
        createReadStream(file).pipe(res);
      });
    },
  };
}

// A relative base, so the same build works at https://<user>.github.io/kilato100x/ and on a local server.
// The dev and preview servers answer on this machine only; `npm run dev:lan` opens the dev server to the local network.
export default defineConfig(({ mode }) => ({
  base: './',
  build: { target: 'es2022', assetsInlineLimit: 0 },
  plugins: mode === 'demo' ? [demoData()] : [],
}));
