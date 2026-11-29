import { createRequire } from 'node:module';
import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defaultClientConditions, defineConfig, type Plugin } from 'vite';

// Built pages load from file:// in Electron. In dev, Vite needs inline scripts for React refresh,
// so the CSP is only added to the production build.
const csp: Plugin = {
  name: 'fd-csp',
  apply: 'build',
  transformIndexHtml: () => [
    {
      tag: 'meta',
      attrs: {
        'http-equiv': 'Content-Security-Policy',
        content:
          "default-src 'self'; script-src 'self'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; connect-src http://127.0.0.1:* ws://127.0.0.1:*",
      },
      injectTo: 'head-prepend',
    },
  ],
};

// Monaco's package exports only expose .js files, so its icon font CSS is reached by file path.
// Its CommonJS entry is min/vs/index.js, two folders below the package root.
const monacoRoot = path.resolve(
  path.dirname(createRequire(import.meta.url).resolve('monaco-editor')),
  '../..',
);
const codiconCss = path.join(monacoRoot, 'esm/vs/base/browser/ui/codicons/codicon/codicon.css');

export default defineConfig({
  base: './',
  plugins: [react(), csp],
  resolve: {
    conditions: ['@fd/source', ...defaultClientConditions],
    alias: { 'monaco-codicon.css': codiconCss },
  },
  server: { host: '127.0.0.1', port: 5173, strictPort: true },
});
