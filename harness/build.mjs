#!/usr/bin/env node
/**
 * Build the harness bundle: `harness/main.tsx` -> `.tmp/harness/harness.js`.
 *
 * Deliberately separate from `scripts/build.mjs` (the shipped-client build):
 * that one emits the module-loader wrapper the GUI installs, this one emits a
 * plain IIFE for `harness/index.html`. Both use the same local tsdown
 * devDependency, so run `npm install` before either build.
 *
 * Usage:
 *   node harness/build.mjs          # build once
 *   node harness/build.mjs --watch  # rebuild on change (used by dev:web style loops)
 */
import { spawnSync } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const outFile = resolve(root, '.tmp', 'harness', 'harness.js')

const bin = join(root, 'node_modules', '.bin', 'tsdown')
if (!existsSync(bin)) {
  console.error(`[harness] tsdown not found at ${bin}`)
  console.error('[harness] install the dev toolchain first: npm install')
  process.exit(1)
}

const watch = process.argv.includes('--watch')
const args = ['--config', join(here, 'tsdown.config.ts')]
if (watch) args.push('--watch')

const result = spawnSync(bin, args, {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, NO_COLOR: '1', CI: '1' },
})

if (result.error) {
  console.error(`[harness] failed to start tsdown (${bin}): ${result.error.message}`)
  process.exit(1)
}
if (result.status !== 0) {
  console.error(`[harness] tsdown exited with code ${result.status ?? 'null'}`)
  process.exit(result.status ?? 1)
}
if (watch) process.exit(0)

// The page loads a fixed filename; assert it exists and is a real bundle so a
// silent tsdown no-op cannot leave a stale artifact behind for screenshots.
if (!existsSync(outFile)) {
  console.error(`[harness] expected output was not produced: ${outFile}`)
  process.exit(1)
}
const bytes = statSync(outFile).size
if (bytes < 10_000) {
  console.error(`[harness] suspiciously small bundle (${bytes} B) — did the entry resolve?`)
  process.exit(1)
}
console.log(`[harness] wrote ${outFile} (${bytes} bytes)`)
