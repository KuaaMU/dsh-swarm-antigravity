/**
 * Module resolver hook: lets `node --test` import the REAL `.ts`/`.tsx` modules
 * under `src/client/` directly.
 *
 * Why this is needed: the client sources use bundler-style extensionless imports
 * (`import { T } from './theme'`) because tsdown resolves them. Node's ESM loader
 * does not, so importing `src/client/replay.ts` from a test dies with
 * ERR_MODULE_NOT_FOUND before a single assertion runs.
 *
 * The alternative — testing a bundled copy — would violate the rule that tests
 * exercise the module under test, not a build artifact of it. So instead of
 * changing the sources (not ours to change), this hook appends the extension the
 * bundler would have inferred.
 *
 * Register it from a test file BEFORE importing the .ts modules:
 *
 *   import { register } from 'node:module'
 *   register(new URL('./ts-hook.mjs', import.meta.url))
 *   const replay = await import('../src/client/replay.ts')
 */
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const EXTENSIONS = ['.ts', '.tsx', '.mjs', '.js', '.json']
const INDEX_FILES = ['index.ts', 'index.tsx', 'index.js']

/** True for a specifier this hook should try to resolve itself. */
function isRelative(specifier) {
  return specifier.startsWith('./') || specifier.startsWith('../') || specifier.startsWith('/')
}

function hasExtension(path) {
  return /\.[a-z0-9]+$/i.test(path)
}

export async function resolve(specifier, context, nextResolve) {
  if (isRelative(specifier) && !hasExtension(specifier)) {
    const base = new URL(specifier, context.parentURL)
    const basePath = fileURLToPath(base)

    // 1. `<specifier>.ts` / `.tsx` / `.js` — the common case.
    for (const extension of EXTENSIONS) {
      const candidate = `${basePath}${extension}`
      if (existsSync(candidate)) {
        return { url: new URL(`file://${candidate}`).href, shortCircuit: true, format: formatOf(candidate) }
      }
    }

    // 2. `<specifier>/index.ts` — directory imports.
    for (const index of INDEX_FILES) {
      const candidate = `${basePath}/${index}`
      if (existsSync(candidate)) {
        return { url: new URL(`file://${candidate}`).href, shortCircuit: true, format: formatOf(candidate) }
      }
    }
  }
  return nextResolve(specifier, context)
}

/** Node needs a format hint for TypeScript sources it must strip. */
function formatOf(path) {
  return path.endsWith('.ts') || path.endsWith('.tsx') ? 'module-typescript' : undefined
}
