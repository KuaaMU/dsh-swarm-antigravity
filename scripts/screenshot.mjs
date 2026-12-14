#!/usr/bin/env node
/**
 * Headless-Chrome screenshot runner for the Swarm harness.
 *
 * It exists because "the tab renders" has to be evidence, not an opinion: every
 * shot is gated on the page signalling readiness, on the PNG existing, on it
 * being a real PNG, and on it being large enough to contain UI rather than a flat
 * fill. A missing or suspiciously small file exits non-zero, so a CI run cannot
 * mistake a blank page for a pass.
 *
 * Usage:
 *   node scripts/screenshot.mjs                        # all four tabs, both widths
 *   node scripts/screenshot.mjs --tabs overview,graph  # subset
 *   node scripts/screenshot.mjs --widths 1400,980      # subset of widths
 *   node scripts/screenshot.mjs --scenario early       # which fixture
 *   node scripts/screenshot.mjs --step 59              # graph replay step
 *   node scripts/screenshot.mjs --out docs/assets      # output dir (default .tmp/shots)
 *   node scripts/screenshot.mjs --keep-chrome          # keep the Chrome profile
 *
 * Output: <out>/verify-<tab>-<width>.png, defaulting to .tmp/shots (ignored by
 * git). Pass `--widths 1400 --out docs/assets` to refresh the README images.
 * Set CHROME_BIN to point at Chrome/Chromium explicitly.
 *
 * Chrome is run one instance at a time on purpose: they all share one
 * --user-data-dir, and concurrent instances corrupt each other's profile and
 * produce empty screenshots that look like render failures.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')

const TABS = ['overview', 'board', 'members', 'graph']
const WIDTHS = [1400, 980]
/** Height paired with each width, per the brief: 1400x900 and 980x720. */
const HEIGHTS = { 1400: 900, 980: 720 }
/** Below this the PNG is a flat fill or an error page, not a rendered panel. */
const MIN_BYTES = 20 * 1024
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

function parseArgs(argv) {
  const options = {
    tabs: TABS,
    widths: WIDTHS,
    scenario: 'live',
    step: null,
    out: join(root, '.tmp', 'shots'),
    keepChrome: false,
    mutation: '0',
  }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    const value = argv[index + 1]
    if (arg === '--tabs') {
      options.tabs = value.split(',').map((tab) => tab.trim()).filter(Boolean)
      index += 1
    } else if (arg === '--widths') {
      options.widths = value.split(',').map((width) => Number(width.trim())).filter(Number.isFinite)
      index += 1
    } else if (arg === '--scenario') {
      options.scenario = value
      index += 1
    } else if (arg === '--step') {
      options.step = Number(value)
      index += 1
    } else if (arg === '--out') {
      options.out = resolve(root, value)
      index += 1
    } else if (arg === '--keep-chrome') {
      options.keepChrome = true
    } else if (arg === '--mutation') {
      options.mutation = value
      index += 1
    } else if (arg === '--help' || arg === '-h') {
      console.log('usage: node scripts/screenshot.mjs [--tabs a,b] [--widths 1400,980] [--scenario live] [--step N] [--out dir]')
      process.exit(0)
    } else {
      console.error(`[shots] unknown argument: ${arg}`)
      process.exit(2)
    }
  }
  for (const tab of options.tabs) {
    if (!TABS.includes(tab)) {
      console.error(`[shots] unknown tab "${tab}" (have ${TABS.join(', ')})`)
      process.exit(2)
    }
  }
  return options
}

const options = parseArgs(process.argv.slice(2))

const CHROME_CANDIDATES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  'google-chrome',
  'google-chrome-stable',
  'chromium',
  'chromium-browser',
]

const chrome = process.env.CHROME_BIN
  || CHROME_CANDIDATES
    .find((candidate) => candidate.includes('/') ? existsSync(candidate) : which(candidate))

function which(binary) {
  const result = spawnSync('sh', ['-c', `command -v ${binary}`], { encoding: 'utf8' })
  return result.status === 0 && result.stdout.trim() ? result.stdout.trim() : null
}

if (!chrome) {
  console.error('[shots] no Chrome binary found (set CHROME_BIN)')
  process.exit(1)
}

const harness = join(root, 'harness', 'index.html')
if (!existsSync(harness)) {
  console.error(`[shots] harness page missing: ${harness}`)
  process.exit(1)
}
const bundle = join(root, '.tmp', 'harness', 'harness.js')
if (!existsSync(bundle)) {
  console.error(`[shots] harness bundle missing: ${bundle}\n[shots] run: node harness/build.mjs`)
  process.exit(1)
}

const profileDir = join(root, '.tmp', 'chrome')
mkdirSync(profileDir, { recursive: true })
mkdirSync(options.out, { recursive: true })

/** Run one headless Chrome against a harness URL and write one PNG. */
function shoot(tab, width) {
  const height = HEIGHTS[width] ?? Math.round(width * 0.64)
  const target = join(options.out, `verify-${tab}-${width}.png`)
  const query = new URLSearchParams({ tab, scenario: options.scenario, mutation: options.mutation })
  if (options.step != null) query.set('step', String(options.step))
  const url = `file://${harness}?${query.toString()}`

  // Chrome refuses to screenshot over an existing file in some builds; remove it
  // so a stale PNG from a previous run can never be mistaken for this one.
  rmSync(target, { force: true })

  const args = [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--user-data-dir=' + profileDir,
    '--hide-scrollbars',
    '--force-device-scale-factor=1',
    `--window-size=${width},${height}`,
    // Enough virtual time for the panel's fetch, first paint and one live frame.
    '--virtual-time-budget=5000',
    '--screenshot=' + target,
    url,
  ]
  const result = spawnSync(chrome, args, { encoding: 'utf8', timeout: 60_000 })

  if (result.error) {
    return { tab, width, ok: false, reason: `chrome failed to start: ${result.error.message}` }
  }
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`
  if (result.status !== 0 && !/bytes written/.test(output)) {
    return { tab, width, ok: false, reason: `chrome exited ${result.status}: ${output.slice(-400)}` }
  }

  // A PNG existing is not proof the panel rendered: a page whose script threw
  // still paints its background and writes a file. Ask the page what happened.
  const dom = spawnSync(chrome, [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--user-data-dir=' + profileDir,
    '--window-size=' + width + ',' + height,
    '--virtual-time-budget=5000',
    '--dump-dom',
    url,
  ], { encoding: 'utf8', timeout: 60_000 })
  const html = dom.stdout ?? ''
  const ready = /<body[^>]*data-ready="true"/.test(html)
  const errorText = /<div id="error"[^>]*>([^<]*)</.exec(html)?.[1]?.trim() ?? ''
  if (!ready) {
    return {
      tab,
      width,
      ok: false,
      reason: errorText ? `page reported: ${errorText}` : 'page never signalled ready (panel did not render)',
    }
  }
  if (errorText.startsWith('ERROR')) {
    return { tab, width, ok: false, reason: errorText }
  }
  if (!existsSync(target)) {
    return { tab, width, ok: false, reason: 'no PNG was written' }
  }
  const size = statSync(target).size
  const header = readFileSync(target).subarray(0, 8)
  if (!header.equals(PNG_MAGIC)) {
    return { tab, width, ok: false, reason: 'file is not a PNG' }
  }
  if (size < MIN_BYTES) {
    return {
      tab,
      width,
      ok: false,
      reason: `PNG is only ${size} B (< ${MIN_BYTES} B) — the panel probably did not render`,
    }
  }
  return { tab, width, ok: true, size, path: target }
}

const results = []
for (const width of options.widths) {
  for (const tab of options.tabs) {
    const result = shoot(tab, width)
    results.push(result)
    const name = `verify-${tab}-${width}.png`
    if (result.ok) {
      console.log(`[shots] PASS ${name}  ${result.size} B`)
    } else {
      console.error(`[shots] FAIL ${name}  ${result.reason}`)
    }
  }
}

if (!options.keepChrome) rmSync(profileDir, { recursive: true, force: true })

const failed = results.filter((result) => !result.ok)
console.log(`[shots] ${results.length - failed.length}/${results.length} screenshots ok`)
if (failed.length > 0) process.exit(1)
