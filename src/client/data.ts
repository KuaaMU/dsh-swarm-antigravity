/**
 * Client data seam (docs/INTERFACES.md §D, v2 snapshot contract).
 *
 * Two transports, one state machine:
 *
 * 1. `GET /plugins/dsh-swarm/snapshot?swarm=<id>` for the first paint, and as
 *    the poll target whenever the stream is not healthy.
 * 2. `EventSource('/plugins/dsh-swarm/stream?swarm=<id>')` for live frames: the
 *    host sends the full snapshot on connect and on every mutation (debounced),
 *    so the client never has to patch deltas.
 *
 * Failure policy, deliberately boring:
 * - A stream error falls back to 5 s polling with `live: false`. The stream is
 *   kept open (EventSource reconnects on its own); each successful poll
 *   re-opens it so a proxy that killed the connection cannot pin the panel in
 *   polling mode forever.
 * - Three consecutive failed polls put the panel in `error`, which keeps the
 *   last good snapshot on screen behind the stale banner and offers Retry.
 * - The host's `ok:false` is a real answer, not an outage. "swarm not found" /
 *   "no swarm yet" is surfaced as `problem: 'notFound'` and the panel keeps
 *   polling so a fresh session follows `swarm start` without a reload.
 * - A stream that opens but never delivers a frame falls back to polling after
 *   a short watchdog; polling pauses while the page is hidden and resumes on
 *   visibility.
 *
 * Nothing here throws into render: `fetchSnapshot` rejects with a readable
 * message and the hook turns it into state. The hook never returns `undefined`.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Snapshot } from './types'

/** How often the panel re-reads the snapshot while the stream is down. */
export const POLL_MS = 5000
/** Consecutive failed polls before the panel admits it is offline. */
export const MAX_POLL_FAILURES = 3
/** How long a connected stream may stay silent before polling takes over. */
const STREAM_TIMEOUT_MS = 8000

/** Why the most recent request failed. */
export type DataProblem = 'offline' | 'notFound' | 'refused'

export interface PanelData {
  phase: 'loading' | 'ready' | 'error'
  snapshot: Snapshot | null
  error?: string
  /** SSE connected and delivering frames. */
  live: boolean
  /**
   * Set when the last request failed: `offline` (host unreachable), `notFound`
   * (host answered but this Session has no swarm yet), or `refused` (host
   * answered with an error or a malformed snapshot). Cleared on the next good
   * frame.
   */
  problem?: DataProblem
  refresh(): void
}

/** Body shape of both `/snapshot` and `/stream` frames (CONTRACT §4). */
interface SnapshotEnvelope {
  ok?: boolean
  snapshot?: Snapshot | null
  error?: string
}

const SNAPSHOT_PATH = '/plugins/dsh-swarm/snapshot'
const STREAM_PATH = '/plugins/dsh-swarm/stream'

/** An error the hook can classify without string-matching at the call site. */
class SwarmDataError extends Error {
  readonly problem: DataProblem

  constructor(message: string, problem: DataProblem) {
    super(message)
    this.name = 'SwarmDataError'
    this.problem = problem
  }
}

/** `?swarm=<id>`, omitted entirely when there is no session id. */
function query(sessionId: string): string {
  return sessionId ? `?swarm=${encodeURIComponent(sessionId)}` : ''
}

/**
 * The v2 host validates its own snapshot (`snapshotProblem` in `index.js`) and
 * refuses to send one missing a collection or the stats block. The client only
 * checks that structural contract before trusting a frame: it never reshapes
 * data or invents counters, because that would hide a host bug behind
 * plausible-looking zeros. `events` is tolerated when absent (it predates the
 * event log, and replay falls back to `posts`), as are optional record fields.
 */
function isSnapshot(value: unknown): value is Snapshot {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Partial<Snapshot>
  return (
    Array.isArray(candidate.posts) &&
    Array.isArray(candidate.members) &&
    Array.isArray(candidate.tasks) &&
    Array.isArray(candidate.threads) &&
    (candidate.events === undefined || Array.isArray(candidate.events)) &&
    !!candidate.stats &&
    typeof candidate.stats === 'object' &&
    Array.isArray(candidate.stats.waitingOn)
  )
}

/**
 * The host's two "no swarm" messages are answers, not outages:
 * `swarm not found: <id>` (named Session never started one) and
 * `no swarm yet: pass ?swarm=<session id>` (no id given and none stored).
 */
function problemForHostError(message: string): DataProblem {
  return /swarm not found|no swarm yet/i.test(message) ? 'notFound' : 'refused'
}

/** Read the current snapshot once. Rejects with a message the panel can show. */
export async function fetchSnapshot(sessionId: string): Promise<Snapshot> {
  let response: Response
  try {
    response = await fetch(`${SNAPSHOT_PATH}${query(sessionId)}`, {
      headers: { accept: 'application/json' },
      cache: 'no-store',
    })
  } catch (error) {
    throw new SwarmDataError(`cannot reach the swarm host (${messageOf(error)})`, 'offline')
  }
  if (!response.ok) throw new SwarmDataError(`snapshot request failed: HTTP ${response.status}`, 'offline')
  let body: SnapshotEnvelope | null = null
  try {
    body = (await response.json()) as SnapshotEnvelope
  } catch {
    throw new SwarmDataError('snapshot response was not JSON', 'refused')
  }
  if (body && body.ok === false) {
    const message = body.error || 'the host refused the snapshot'
    throw new SwarmDataError(message, problemForHostError(message))
  }
  const snapshot = body?.snapshot
  if (!isSnapshot(snapshot)) throw new SwarmDataError('snapshot response had no usable snapshot', 'refused')
  return snapshot
}

/**
 * Subscribe to live frames. Returns an unsubscribe function; the caller owns it
 * and must call it on unmount or the EventSource outlives the panel.
 *
 * The host emits `event: snapshot` with `{snapshot}` (and `{ok:false,error}` for
 * a refused snapshot), plus `event: error` with `{error}` when a push fails. A
 * bare `{snapshot}` body is also tolerated. `onError` receives a classification
 * so the hook can tell a dead connection from a host answer.
 */
export function subscribe(
  sessionId: string,
  onSnapshot: (snapshot: Snapshot) => void,
  onError?: (message: string, problem: DataProblem) => void,
): () => void {
  if (typeof EventSource !== 'function') {
    onError?.('this browser cannot open an event stream', 'offline')
    return () => {}
  }
  let source: EventSource
  try {
    source = new EventSource(`${STREAM_PATH}${query(sessionId)}`)
  } catch (error) {
    onError?.(messageOf(error), 'offline')
    return () => {}
  }
  const handleSnapshot = (event: MessageEvent) => {
    let payload: SnapshotEnvelope | null = null
    try {
      payload = JSON.parse(String(event.data)) as SnapshotEnvelope
    } catch {
      return // one malformed frame is not worth tearing the stream down
    }
    if (payload && payload.ok === false) {
      const message = payload.error || 'the host refused the stream'
      onError?.(message, problemForHostError(message))
      return
    }
    if (isSnapshot(payload?.snapshot)) onSnapshot(payload.snapshot)
  }
  const handleError = (event: Event) => {
    // A server-sent `event: error` carries JSON; a transport error carries no
    // data. EventSource retries transport errors itself, so only the message
    // and classification are needed here.
    const data = (event as MessageEvent).data
    if (typeof data === 'string' && data !== '') {
      try {
        const payload = JSON.parse(data) as { error?: string } | null
        const message = payload?.error || 'the host refused the stream'
        onError?.(message, problemForHostError(message))
        return
      } catch {
        // Not a JSON error frame: treat it as a transport failure.
      }
    }
    onError?.('the live stream disconnected', 'offline')
  }
  source.addEventListener('snapshot', handleSnapshot as EventListener)
  source.addEventListener('error', handleError)
  return () => {
    try {
      source.close()
    } catch {
      // Closing an already-dead source is fine.
    }
  }
}

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message
  return String(error ?? 'unknown error')
}

/**
 * The panel's single data hook.
 *
 * Lifecycle: mount → snapshot → stream; stream trouble → polling fallback;
 * a successful poll re-opens the stream; three failed polls → `error` with a
 * Retry that bumps `attempt` and restarts the whole effect. A session change
 * clears the previous session's snapshot before fetching so one board can never
 * be shown under another Session's header.
 */
export function useSwarmData(sessionId: string): PanelData {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const [phase, setPhase] = useState<PanelData['phase']>('loading')
  const [error, setError] = useState<string | undefined>(undefined)
  const [live, setLive] = useState(false)
  const [problem, setProblem] = useState<DataProblem | undefined>(undefined)
  // Bumping this re-runs the whole effect, which is exactly what retry means.
  const [attempt, setAttempt] = useState(0)
  const previousSession = useRef(sessionId)

  const refresh = useCallback(() => {
    setError(undefined)
    setProblem(undefined)
    setPhase((current) => (current === 'error' ? 'loading' : current))
    setAttempt((value) => value + 1)
  }, [])

  useEffect(() => {
    if (previousSession.current === sessionId) return
    previousSession.current = sessionId
    setSnapshot(null)
    setPhase('loading')
    setError(undefined)
    setLive(false)
    setProblem(undefined)
  }, [sessionId])

  useEffect(() => {
    let cancelled = false
    let pollTimer: ReturnType<typeof setTimeout> | undefined
    let watchdog: ReturnType<typeof setTimeout> | undefined
    let unsubscribe: (() => void) | undefined
    let failures = 0
    let polling = false
    let pollingNow = false
    let streamLive = false
    let streamDelivered = false
    let streamNeedsReopen = true

    const hidden = () => typeof document !== 'undefined' && document.hidden

    const stopPolling = () => {
      polling = false
      if (pollTimer) {
        clearTimeout(pollTimer)
        pollTimer = undefined
      }
    }

    const stopWatchdog = () => {
      if (watchdog) {
        clearTimeout(watchdog)
        watchdog = undefined
      }
    }

    const stopStream = () => {
      stopWatchdog()
      if (unsubscribe) {
        try {
          unsubscribe()
        } catch {
          // A broken unsubscribe must not block teardown.
        }
        unsubscribe = undefined
      }
      streamLive = false
    }

    const accept = (next: Snapshot, isLive: boolean) => {
      if (cancelled) return
      setSnapshot(next)
      setPhase('ready')
      setError(undefined)
      setProblem(undefined)
      setLive(isLive)
    }

    const schedule = () => {
      if (cancelled || !polling || pollTimer) return
      if (hidden()) return // resume on visibilitychange
      pollTimer = setTimeout(() => {
        pollTimer = undefined
        void runPoll()
      }, POLL_MS)
    }

    /** One poll. Schedules the next tick or stops when the panel gives up. */
    const runPoll = async (): Promise<void> => {
      if (cancelled || !polling || pollingNow) return
      pollingNow = true
      let keepGoing = true
      try {
        const next = await fetchSnapshot(sessionId)
        if (cancelled) {
          keepGoing = false
        } else if (streamLive) {
          // A stream frame won the race; the stream handler already stopped
          // polling. Never downgrade `live` behind its back.
          keepGoing = false
        } else {
          failures = 0
          accept(next, false)
          if (streamNeedsReopen) startStream()
          keepGoing = true
        }
      } catch (cause) {
        if (cancelled) {
          keepGoing = false
        } else {
          const kind = cause instanceof SwarmDataError ? cause.problem : 'offline'
          const message = messageOf(cause)
          if (kind === 'notFound') {
            // The host is reachable and this Session has no swarm yet. This is
            // not an outage: show the empty state and keep polling so the panel
            // follows `swarm start` as soon as it happens.
            failures = 0
            setError(message)
            setProblem('notFound')
            setPhase('error')
            setLive(false)
            keepGoing = true
          } else {
            failures += 1
            setError(message)
            if (failures >= MAX_POLL_FAILURES) {
              setProblem(kind)
              setPhase('error')
              setLive(false)
              keepGoing = false
            }
          }
        }
      } finally {
        pollingNow = false
      }
      if (cancelled) return
      if (!keepGoing) {
        stopPolling()
        return
      }
      schedule()
    }

    const startPolling = () => {
      if (cancelled) return
      setLive(false)
      if (polling) return
      polling = true
      if (!hidden()) void runPoll()
    }

    const handleStreamSnapshot = (next: Snapshot) => {
      if (cancelled) return
      streamLive = true
      streamDelivered = true
      streamNeedsReopen = false
      failures = 0
      stopPolling()
      stopWatchdog()
      accept(next, true)
    }

    const handleStreamError = (): void => {
      if (cancelled) return
      // The message itself is not shown here: a single dropped stream while the
      // snapshot is still readable should read as "Reconnecting", not an error.
      // Polling decides whether the host is actually unreachable, and a
      // definite host answer (notFound / refused) is recorded by the poll.
      streamLive = false
      streamNeedsReopen = true
      stopWatchdog()
      setLive(false)
      startPolling()
    }

    const startStream = () => {
      if (cancelled) return
      stopStream()
      streamNeedsReopen = false
      streamLive = false
      streamDelivered = false
      unsubscribe = subscribe(sessionId, handleStreamSnapshot, handleStreamError)
      if (cancelled || streamDelivered || streamNeedsReopen) return
      watchdog = setTimeout(() => {
        watchdog = undefined
        if (cancelled || streamDelivered || streamLive) return
        // Connected but silent: likely a buffering proxy. Poll for data and
        // re-open the stream after the next successful poll.
        streamNeedsReopen = true
        setLive(false)
        startPolling()
      }, STREAM_TIMEOUT_MS)
    }

    const onVisibility = () => {
      if (cancelled || hidden()) return
      // Polling was paused while hidden. Resume immediately instead of waiting
      // a full interval for the next tick.
      if (polling && !pollTimer && !pollingNow) void runPoll()
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility)
    }

    // First paint comes from the snapshot route, never from the stream: a host
    // that serves SSE but not JSON still shows the board.
    void (async () => {
      try {
        const next = await fetchSnapshot(sessionId)
        if (cancelled) return
        accept(next, false)
        startStream()
      } catch (cause) {
        if (cancelled) return
        const kind = cause instanceof SwarmDataError ? cause.problem : 'offline'
        const message = messageOf(cause)
        setError(message)
        if (kind === 'notFound') {
          setProblem('notFound')
          setPhase('error')
          setLive(false)
          startPolling()
          return
        }
        // The snapshot route failed, but the stream may still work: try both
        // and let whichever succeeds first win. Polling also decides when the
        // panel has been unreachable long enough to show the error screen.
        startPolling()
        startStream()
      }
    })()

    return () => {
      cancelled = true
      stopPolling()
      stopStream()
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibility)
      }
    }
    // `runPoll`/`startStream` are recreated per effect run on purpose: retry is
    // a fresh effect, and the cleanup above tears down every timer and source.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, attempt])

  return { phase, snapshot, error, live, problem, refresh }
}
