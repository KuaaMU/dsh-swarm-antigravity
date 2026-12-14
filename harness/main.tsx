/**
 * Harness entry: mounts the REAL Swarm panel (`src/client/index.tsx`) against the
 * fixture in `harness/mock.mjs`, with the host's network seams stubbed.
 *
 * Why this file exists: the shipped panel talks to `/plugins/dsh-swarm/*` over
 * fetch + EventSource. In a plain browser there is no host, so the panel would
 * render "Offline". This harness answers those two APIs from the mock instead, so
 * every tab, every state and the live-update path can be screenshotted and
 * regression-checked without DSH, without network, and without touching the
 * panel's own data layer.
 *
 * URL contract (used by scripts/screenshot.mjs and by @ui/@graph):
 *   ?tab=overview|board|members|graph   which tab to open
 *   ?scenario=live|early|empty|done     which fixture
 *   ?step=N                             Graph replay step (1..posts)
 *   ?session=demo                       session id handed to the panel
 *   ?bundle=client                      load .tmp/harness/client.js (the built
 *                                       module-loader bundle) instead of src
 *
 * Everything is deterministic: no timers drive layout, and the one live frame
 * fires at a fixed 1500 ms so screenshots can opt out of it with ?mutation=0.
 */
import { createElement as h } from 'react'
import { createRoot } from 'react-dom/client'

import { Panel } from '../src/client/index.tsx'
import { scenarios, mutate, validateSnapshot, makeSnapshot } from './mock.mjs'

type ScenarioName = 'live' | 'early' | 'empty' | 'done'

interface HarnessGlobals {
  __DSH_SESSION__?: { sessionId: string }
  __SWARM_HARNESS__?: Record<string, unknown>
}

const params = new URLSearchParams(window.location.search)
const scenarioName = (params.get('scenario') ?? 'live') as ScenarioName
const sessionId = params.get('session') ?? 'demo'
const tab = params.get('tab') ?? 'overview'
const step = params.get('step')
const emitMutation = params.get('mutation') !== '0'

if (!Object.prototype.hasOwnProperty.call(scenarios, scenarioName)) {
  throw new Error(`harness: unknown scenario "${scenarioName}" (have ${Object.keys(scenarios).join(', ')})`)
}

const scenario = scenarios[scenarioName]
// Fail loudly at boot rather than screenshotting a fixture that drifted.
validateSnapshot(scenario)

/** The session id seam the panel reads. Both shapes are provided because the
 *  client may read either the global or the `sessionId` prop; a missing seam
 *  would make the panel poll `swarm=undefined` and look like a client bug. */
const globals = window as unknown as HarnessGlobals
globals.__DSH_SESSION__ = { sessionId }

/** `?tab=graph` must work even if the panel's tab state is internal. The harness
 *  clicks the tab after mount, so it needs no special prop on the panel. */
function selectTab(name: string): boolean {
  const buttons = Array.from(document.querySelectorAll<HTMLElement>('[role="tab"], button'))
  const wanted = name.toLowerCase()
  const match = buttons.find((button) => {
    const label = (button.textContent ?? '').trim().toLowerCase()
    return label === wanted || label.startsWith(`${wanted} `) || label.startsWith(wanted)
  })
  if (!match) return false
  match.click()
  return true
}

/** Drive a React-controlled range input the way a user would. React tracks the
 *  value on the DOM node, so assigning `.value` alone is ignored; the native
 *  setter plus a bubbling `input` event is what React actually listens to. */
function setRange(value: number): boolean {
  const input = document.querySelector<HTMLInputElement>('input[type="range"]')
  if (!input) return false
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  setter?.call(input, String(value))
  input.dispatchEvent(new Event('input', { bubbles: true }))
  input.dispatchEvent(new Event('change', { bubbles: true }))
  return true
}

/** Apply URL state once the panel has painted. Retried briefly because the panel
 *  may fetch its snapshot first and only then render its tab bar. */
function applyUrlState(attempt = 0): void {
  const tabOk = selectTab(tab)
  const stepOk = step == null ? true : setRange(Number(step))
  if ((!tabOk || !stepOk) && attempt < 40) {
    setTimeout(() => applyUrlState(attempt + 1), 50)
  }
}

// -----------------------------------------------------------------------------
// host seams
// -----------------------------------------------------------------------------

const snapshotUrl = /\/plugins\/dsh-swarm\/snapshot/
const streamUrl = /\/plugins\/dsh-swarm\/stream/

/** Real fetch for the two plugin routes; everything else is a hard error so a
 *  stray network call is visible instead of silently hanging a screenshot. */
const realFetch = window.fetch?.bind(window)
window.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  if (snapshotUrl.test(url)) {
    return new Response(JSON.stringify({ ok: true, snapshot: scenario }), {
      status: 200,
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    })
  }
  if (streamUrl.test(url)) {
    // The panel should use EventSource for the stream; answer with the snapshot
    // so a fetch-based fallback still works instead of throwing.
    return new Response(JSON.stringify({ ok: true, snapshot: scenario }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }
  if (realFetch && /^https?:/.test(url)) {
    throw new Error(`harness: blocked network request to ${url}`)
  }
  throw new Error(`harness: unhandled fetch(${url}) — stub it in harness/main.tsx`)
}) as typeof window.fetch

/**
 * Minimal EventSource: the panel must see a live stream (first frame = snapshot,
 * one mutation after 1.5 s) so the "Live" indicator and incremental rendering
 * are exercised. Implements just the surface the client can reasonably use.
 */
class HarnessEventSource {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSED = 2
  readonly CONNECTING = 0
  readonly OPEN = 1
  readonly CLOSED = 2

  readonly url: string
  readyState = 0
  withCredentials = false
  onopen: ((event: Event) => void) | null = null
  onmessage: ((event: MessageEvent) => void) | null = null
  onerror: ((event: Event) => void) | null = null

  private readonly listeners = new Map<string, Set<(event: MessageEvent) => void>>()
  private timers: ReturnType<typeof setTimeout>[] = []

  constructor(url: string | URL) {
    this.url = String(url)
    this.timers.push(
      setTimeout(() => {
        this.readyState = 1
        const event = new Event('open')
        this.onopen?.(event)
        this.dispatch('open', event)
        this.emit('snapshot', scenario)
      }, 0),
    )
    if (emitMutation) {
      // One believable mutation proves the stream path end-to-end. Off with
      // ?mutation=0 so a screenshot can compare a stable frame.
      this.timers.push(
        setTimeout(() => {
          if (this.readyState === 2) return
          this.emit('snapshot', mutate(scenario))
        }, 1500),
      )
    }
  }

  addEventListener(type: string, listener: (event: MessageEvent) => void): void {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set())
    this.listeners.get(type)?.add(listener)
  }

  removeEventListener(type: string, listener: (event: MessageEvent) => void): void {
    this.listeners.get(type)?.delete(listener)
  }

  close(): void {
    this.readyState = 2
    for (const timer of this.timers) clearTimeout(timer)
    this.timers = []
  }

  private dispatch(type: string, event: Event): void {
    for (const listener of this.listeners.get(type) ?? []) listener(event as MessageEvent)
  }

  private emit(type: string, payload: unknown): void {
    const event = new MessageEvent(type, { data: JSON.stringify({ snapshot: payload }) })
    this.onmessage?.(event)
    this.dispatch('message', event)
    this.dispatch(type, event)
  }
}

window.EventSource = HarnessEventSource as unknown as typeof EventSource

/** Expose the fixture for console/debugging and for @ui/@graph to poke at. */
globals.__SWARM_HARNESS__ = {
  scenario: scenarioName,
  snapshot: scenario,
  makeSnapshot,
  mutate,
  scenarios,
  selectTab,
  setRange,
}

// -----------------------------------------------------------------------------
// mount
// -----------------------------------------------------------------------------

const root = document.getElementById('root')
if (!root) throw new Error('harness: #root is missing from index.html')

createRoot(root).render(
  h('div', { 'data-harness': 'swarm', 'data-scenario': scenarioName }, h(Panel as never, { sessionId } as never)),
)

applyUrlState()

/**
 * Readiness signal for scripts/screenshot.mjs.
 *
 * This is deliberately NOT "the bundle finished": an earlier version set it from a
 * zero-delay timer, which meant a page that threw after mounting still advertised
 * itself as ready and a blank screenshot passed. Readiness now means "the panel's
 * DOM actually exists", and any error latched earlier wins — so a broken build
 * fails the runner instead of producing a plausible-looking PNG.
 */
function reportReady(attempt = 0): void {
  if (document.body.dataset.ready === 'error') return
  const panel = document.querySelector('[data-testid="swarm-panel"], [data-harness="swarm"] section')
  const tabs = document.querySelectorAll('[role="tab"]').length
  if (panel && tabs >= 4) {
    document.body.dataset.ready = 'true'
    return
  }
  if (attempt < 100) {
    setTimeout(() => reportReady(attempt + 1), 25)
    return
  }
  document.body.dataset.ready = 'error'
  const node = document.getElementById('error')
  if (node && !node.textContent) node.textContent = 'ERROR: panel did not render (no tabs found)'
}

reportReady()
