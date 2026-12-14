#!/usr/bin/env node
/**
 * Test runner for the dsh-swarm suite.
 *
 * Why this exists: `node --test tests/` treats the positional argument as a
 * file/module path (or a glob), never as a directory to scan, so the directory
 * is handed to the CJS loader and rejected before a single assertion runs.
 * `node --test` with no positional argument auto-discovers, and the glob form
 * works on the supported Node versions:
 *
 *   node --test "tests/**\/*.test.mjs"   ->  124 tests, 124 pass (on a machine with DSH)
 *   node --test                          ->  auto-discovery
 *
 * This script forwards any extra arguments to the Node test runner while
 * working the same when invoked through npm, from another cwd, or on Windows.
 *
 * Usage:
 *   node tests/run.mjs                 # whole suite
 *   node tests/run.mjs --test-reporter=spec
 *   node tests/run.mjs tests/store.test.mjs
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))

// Explicit file list rather than a shell-expanded glob: this must behave the same
// when invoked through npm (no shell), from another cwd, or on Windows.
const files = readdirSync(here)
  .filter((name) => name.endsWith('.test.mjs'))
  .sort()
  .map((name) => join(here, name))

if (files.length === 0) {
  console.error('[tests] no *.test.mjs files found in tests/')
  process.exit(1)
}

const passthrough = process.argv.slice(2)
const explicit = passthrough.filter((arg) => !arg.startsWith('-'))
const forwarded = passthrough.filter((arg) => arg.startsWith('-'))
const targets = explicit.length > 0 ? explicit.map((arg) => resolve(process.cwd(), arg)) : files

for (const target of targets) {
  if (!existsSync(target)) {
    console.error(`[tests] no such test file: ${target}`)
    process.exit(2)
  }
}

console.log(`[tests] running ${targets.length} file(s) with ${process.execPath}`)
const result = spawnSync(process.execPath, ['--test', ...forwarded, ...targets], {
  stdio: 'inherit',
  env: { ...process.env, NO_COLOR: '1' },
})

if (result.error) {
  console.error(`[tests] failed to start the test runner: ${result.error.message}`)
  process.exit(1)
}
process.exit(result.status ?? 1)
