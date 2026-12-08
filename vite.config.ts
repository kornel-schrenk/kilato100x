import { defineConfig } from 'vite';

// A relative base, so the same build works at https://<user>.github.io/kilato100x/ and on a local server.
export default defineConfig({
  base: './',
  build: { target: 'es2022', assetsInlineLimit: 0 },
  server: { host: true },
  preview: { host: true },
});
