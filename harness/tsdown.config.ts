/**
 * Harness bundle config. Deliberately separate from `tsdown.config.ts` (the
 * shipped-client config): this one emits a plain
 * browser IIFE for `harness/index.html`, never the module-loader wrapper.
 *
 * Two things that are easy to get wrong here:
 *  1. tsdown resolves `entry` relative to THIS CONFIG FILE's directory, not the
 *     process cwd. Every entry is therefore built from `import.meta.dirname` with
 *     absolute paths, or the build dies with UNRESOLVED_ENTRY when run from the
 *     package root.
 *  2. React stays external and is mapped to the UMD globals that index.html
 *     loads from this package's `node_modules`. That keeps the harness bundle
 *     free of third-party imports (the shipped-client guard rejects those) and
 *     makes the page work with no network.
 */
import { resolve } from 'node:path'
import { defineConfig } from 'tsdown'

const here = import.meta.dirname

export default defineConfig([
  {
    entry: { harness: resolve(here, 'main.tsx') },
    outDir: resolve(here, '..', '.tmp', 'harness'),
    format: 'iife',
    platform: 'browser',
    target: 'es2022',
    dts: false,
    clean: false,
    deps: {
      neverBundle: ['react', 'react-dom', 'react/jsx-runtime', 'react-dom/client'],
    },
    outputOptions: {
      entryFileNames: 'harness.js',
      globals: {
        react: 'React',
        'react-dom': 'ReactDOM',
        'react-dom/client': 'ReactDOM',
        'react/jsx-runtime': 'ReactJSXRuntime',
      },
    },
  },
])
