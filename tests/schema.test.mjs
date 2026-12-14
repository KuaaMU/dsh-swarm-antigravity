/**
 * Tool schemas must fit the host's enforced JSON-Schema subset.
 *
 * This exists because a schema that parses as JavaScript can still be rejected
 * by the plugin loader at activation time — `anyOf` did exactly that: the whole
 * `@local/dsh-swarm` bundle failed to activate with
 * `JsonSchemaError: schema.properties.goal.anyOf is not a supported keyword`,
 * which is invisible to `node --test` and to `npm run build`. The check below
 * imports the REAL validator from the installed DSH, so a schema the host would
 * refuse fails here instead of taking the plugin down on install.
 *
 * The validator lives inside the installed app archive, not in this package, so
 * the test locates it from DSH_INSTALL_DIR (set by the harness) or from a
 * resolvable `@deepseek-ai/dsh` installation and skips with a clear message when
 * neither is present (e.g. a fresh clone or CI).
 *
 * The archive's exports are minified aliases whose letters change between DSH
 * releases (the validator was `m` in dsh-tools 0.2.2 and `E` in 0.3.0-rc.2), so
 * the test finds the export by its function name `assertSupportedJsonSchema`
 * across every value in the chunk instead of pinning an alias.
 */
import assert from 'node:assert/strict'
import { existsSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test } from 'node:test'
import { registerSwarmTools } from '../src/tools/index.js'

/**
 * Candidate `@deepseek-ai/dsh-tools/lib` directories, in priority order.
 * `DSH_INSTALL_DIR` points at the installed `@deepseek-ai/dsh` package (so the
 * tools package sits in its `node_modules`); `DSH_NODE_PATH` is a plain
 * node_modules root. A normal `require.resolve` covers checkouts that depend on
 * DSH directly.
 */
function validatorLibDirs() {
  const roots = []
  if (process.env.DSH_INSTALL_DIR) {
    roots.push(join(process.env.DSH_INSTALL_DIR, 'node_modules'))
    roots.push(process.env.DSH_INSTALL_DIR)
  }
  if (process.env.DSH_NODE_PATH) roots.push(process.env.DSH_NODE_PATH)
  try {
    const require = createRequire(import.meta.url)
    const manifest = require.resolve('@deepseek-ai/dsh/package.json')
    roots.push(join(dirname(manifest), 'node_modules'))
  } catch {
    // DSH is not a dependency of this package; environment lookup is enough.
  }

  const dirs = []
  for (const root of roots) {
    dirs.push(join(root, '@deepseek-ai', 'dsh-tools', 'lib'))
    dirs.push(join(root, '@deepseek-ai', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-tools', 'lib'))
  }
  return [...new Set(dirs)].filter((dir) => existsSync(dir))
}

/** Import the tools chunks and return the export named `assertSupportedJsonSchema`. */
async function findValidator() {
  const libDir = validatorLibDirs()[0]
  if (!libDir) return undefined
  let files = []
  try {
    files = readdirSync(libDir).filter((name) => name.endsWith('.js'))
  } catch {
    return undefined
  }
  // Prefer the shared chunk; fall back to every other chunk in the directory.
  const ordered = [
    ...files.filter((name) => name.startsWith('shared-')),
    ...files.filter((name) => !name.startsWith('shared-')),
  ]
  for (const name of ordered) {
    let mod
    try {
      mod = await import(pathToFileURL(join(libDir, name)).href)
    } catch {
      continue
    }
    for (const value of Object.values(mod)) {
      if (typeof value === 'function' && value.name === 'assertSupportedJsonSchema') return value
    }
  }
  return undefined
}

const validator = await findValidator()

function skipReason() {
  if (!validator) {
    return 'installed DSH archive not found (set DSH_INSTALL_DIR or install @deepseek-ai/dsh); '
      + 'schema subset check needs @deepseek-ai/dsh-tools'
  }
  return undefined
}

test('every registered tool schema passes the host JSON-Schema subset', async (t) => {
  const reason = skipReason()
  if (reason) {
    t.skip(reason)
    return
  }

  const registered = []
  const ctx = { tools: { register: (definition) => { registered.push(definition); return () => {} } } }
  registerSwarmTools(ctx, { swarmIdOf: () => 'schema-check' })

  assert.equal(registered.length, 6, 'the swarm registers six tools')
  for (const definition of registered) {
    validator(definition.parameters)
    if (definition.output) validator(definition.output.schema)
  }
})

test('a schema the host rejects is caught by this check', async (t) => {
  const reason = skipReason()
  if (reason) {
    t.skip(reason)
    return
  }
  // The exact shape that broke activation: `anyOf` beside an object type.
  assert.throws(
    () => validator({
      type: 'object',
      additionalProperties: false,
      properties: { goal: { anyOf: [{ type: 'object' }, { type: 'null' }] } },
    }),
    /unsupported JSON schema/,
    'anyOf must be rejected by the host validator',
  )
})
