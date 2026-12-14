import { defineConfig } from 'tsdown'

/**
 * Build plan for the browser half of dsh-swarm.
 *
 * The shipped DSH Web GUI loads client bundles through its own module loader:
 * a `client.js` file that calls `window.__ModuleLoader__.load({ id, factory })`
 * and receives React through the loader's `require`. The banner/intro/footer
 * below reproduce that wrapper inside a normal CJS bundle; `neverBundle` keeps
 * React (and the jsx runtimes) out of the bundle so the loader supplies them.
 *
 * The wrapper text is deliberately byte-for-byte the pattern DSH's module loader
 * expects — the loader parses it, so it is not a matter of style.
 */
export default defineConfig([
  {
    entry: { client: 'src/client/index.tsx' },
    outDir: '.',
    format: 'cjs',
    platform: 'browser',
    target: 'es2022',
    dts: false,
    clean: false,
    deps: {
      neverBundle: ['react', 'react-dom', 'react/jsx-runtime', 'react-dom/client'],
    },
    outputOptions: {
      entryFileNames: 'client.js',
      banner: 'window.__ModuleLoader__.load({ id: "@local/dsh-swarm", factory: (require) => {',
      footer: 'return module.exports; } });',
      intro: 'var module = { exports: {} }; var exports = module.exports;',
    },
  },
])
