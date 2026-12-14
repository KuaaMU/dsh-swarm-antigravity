#!/usr/bin/env node
/**
 * Offline build driver for dsh-swarm.
 *
 * The runtime has no dependencies, but building the browser half uses the
 * devDependencies installed by `npm install` (tsdown, typescript, react). This
 * script resolves the local `node_modules/.bin/tsdown` explicitly, runs tsdown,
 * and prints what it wrote plus the wrapper checks the host loader relies on.
 *
 * Usage:
 *   node scripts/build.mjs                # write client.js next to package.json
 *   node scripts/build.mjs --out <dir>    # write client.js into <dir> (scratch builds)
 *   npm run build                         # same as the first form
 *
 * `--out` exists so a scratch bundle can be built without overwriting the
 * shipped `client.js`. The directory is created if missing and is never cleaned:
 * this script only ever writes the one file it names.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/** Parse `--out <dir>` / `--out=<dir>`. Anything else is a usage error. */
function parseArgs(argv) {
  const options = { out: '.' }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--out' || arg === '-o') {
      const value = argv[index + 1]
      if (!value) {
        console.error('[build] --out requires a directory')
        process.exit(2)
      }
      options.out = value
      index += 1
    } else if (arg.startsWith('--out=')) {
      options.out = arg.slice('--out='.length)
      if (!options.out) {
        console.error('[build] --out requires a directory')
        process.exit(2)
      }
    } else if (arg === '--help' || arg === '-h') {
      console.log('usage: node scripts/build.mjs [--out <dir>]')
      process.exit(0)
    } else {
      console.error(`[build] unknown argument: ${arg}`)
      process.exit(2)
    }
  }
  return options
}

const options = parseArgs(process.argv.slice(2))
const outDir = isAbsolute(options.out) ? resolve(options.out) : resolve(root, options.out)

// Never let an --out value point outside the package: the build writes exactly
// one file, but a mistyped path should not put a stray client.js in a parent
// checkout or into the shared toolchain. The package root itself is the default
// and is always allowed.
const relToRoot = relative(root, outDir)
if (relToRoot.startsWith(`..${sep}`) || relToRoot === '..') {
  console.error(`[build] --out must stay inside the package (got ${outDir})`)
  process.exit(2)
}
if (relToRoot.split(sep).includes('node_modules')) {
  console.error('[build] --out must not target node_modules')
  process.exit(2)
}

const bin = join(root, 'node_modules', '.bin', 'tsdown')
if (!existsSync(bin)) {
  console.error(`[build] tsdown not found at ${bin}`)
  console.error('[build] install the dev toolchain first: npm install')
  process.exit(1)
}

mkdirSync(outDir, { recursive: true })

const result = spawnSync(bin, ['--config', join(root, 'tsdown.config.ts'), '--out-dir', outDir], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, NO_COLOR: '1', CI: '1' },
})

if (result.error) {
  console.error(`[build] failed to start tsdown (${bin}): ${result.error.message}`)
  process.exit(1)
}
if (result.status !== 0) {
  console.error(`[build] tsdown exited with code ${result.status ?? 'null'}`)
  process.exit(result.status ?? 1)
}

/**
 * Throw on a wrapper regression before the bundle is installed or published.
 *
 * Note: tsdown/rolldown reparses banner/intro/footer and reprints them with its
 * own indentation, so the emitted first line is `window.__ModuleLoader__.load({`
 * followed by `id:` and `factory:` on their own lines. That is the same wrapper
 * the v0.1 client ships (the loader parses JS, not text), so these checks assert
 * the structure instead of byte-identical whitespace.
 */
function checkClient(path) {
  if (!existsSync(path)) {
    console.error(`[build] expected output was not produced: ${path}`)
    process.exit(1)
  }
  const bytes = statSync(path).size
  const text = readFileSync(path, 'utf8')
  const checks = [
    ['starts with the module-loader call', text.startsWith('window.__ModuleLoader__.load({')],
    ['registers the @local/dsh-swarm id', /id:\s*"@local\/dsh-swarm"/.test(text)],
    ['factory takes require', /factory:\s*\(require\)\s*=>/.test(text)],
    ['factory returns module.exports', text.includes('return module.exports;')],
    ['closes the load call', text.trimEnd().endsWith('});')],
    ['registers the Swarm session-header slot', text.includes('conversation.session.header.utilities') && text.includes('dsh-swarm.panel')],
  ]
  const failed = checks.filter(([, ok]) => !ok).map(([label]) => label)
  if (failed.length > 0) {
    console.error(`[build] wrapper mismatch: ${failed.join('; ')}`)
    process.exit(1)
  }
  // React and its JSX runtime are supplied by the host module loader. Both are
  // legitimate: `react/jsx-runtime` appears the moment a component uses JSX
  // (tsconfig `jsx: react-jsx`), and shipped DSH client bundles require it.
  // Anything ELSE is a regression — a bundled copy of react-dom, or a host-only
  // package that a link-installed bundle cannot resolve from disk.
  const ALLOWED = new Set(['react', 'react/jsx-runtime', 'react-dom', 'react-dom/client'])
  const requires = [...new Set([...text.matchAll(/require\("([^"]+)"\)/g)].map((m) => m[1]))].sort()
  const unexpected = requires.filter((id) => !ALLOWED.has(id))
  if (unexpected.length > 0) {
    console.error(`[build] client bundle requires unsupported externals: ${unexpected.join(', ')}`)
    console.error(`[build] allowed: ${[...ALLOWED].join(', ')}`)
    process.exit(1)
  }
  // A JSX-only component tree needs no plain `react` import (the react-jsx
  // transform routes everything through `react/jsx-runtime`), so requiring
  // `react` unconditionally would reject a valid bundle. Require that the
  // bundle pulls React in SOME form — otherwise it is not a client bundle.
  if (!requires.includes('react') && !requires.includes('react/jsx-runtime')) {
    console.error(`[build] client bundle requires neither "react" nor "react/jsx-runtime"`)
    process.exit(1)
  }
  console.log(`[build] wrote ${path} (${bytes} bytes, requires [${requires.join(', ')}])`)
}

checkClient(join(outDir, 'client.js'))
console.log('[build] ok')
