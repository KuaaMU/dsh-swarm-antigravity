/**
 * Host half of the dsh-swarm bundle.
 *
 * Registers the swarm tools, the coordinator playbook, and the read-only HTTP
 * projection the browser panel consumes (snapshot / SSE stream / tree).
 *
 * Dependency note: a bundle installed by directory link is loaded from its own
 * path, and the hosting profile cannot resolve `zod`, `@deepseek-ai/dsh-tools`
 * or `@deepseek-ai/dsh-storage-domain` from disk — they ship inside the app
 * archive. This plugin therefore imports no DSH package at runtime: the store
 * uses Node built-ins, the tools are plain `ToolDefinition` objects, and the
 * browser projection is a plain route rather than a Typert Remote (which would
 * need generated bindings).
 *
 * Ownership: this file is the entry/platform half. The data layer lives in
 * `src/store.js`, `src/runtime.js`, `src/mentions.js`, `src/tools/index.js` and
 * `src/shared/` and is owned by the host worker. This file talks to it only
 * through the methods documented in `createRoutes` and `apply` below, so the
 * two halves can change independently.
 */
import { SwarmRuntime } from './src/runtime.js'
import { SwarmStore } from './src/store.js'
import { registerSwarmTools } from './src/tools/index.js'

/** Cordis plugin name. */
export const name = 'dsh-swarm'

/** Services this plugin requires. */
export const inject = ['tools', 'subagents', 'agents', 'systemPrompt', 'webServer']

/** HTTP path the browser panel reads. */
const SNAPSHOT_PATH = '/plugins/dsh-swarm/snapshot'

/** HTTP path the browser panel subscribes to for live pushes. */
const STREAM_PATH = '/plugins/dsh-swarm/stream'

/** HTTP path exposing the raw subagent tree, for diagnosing a flat graph. */
const TREE_PATH = '/plugins/dsh-swarm/tree'

/** Idle keep-alive comment interval for open SSE streams. */
const HEARTBEAT_MS = 20_000

/** Coalescing window for snapshot pushes: one frame per burst of mutations. */
const DEBOUNCE_MS = 100

/** Reconnect hint sent to EventSource clients. */
const RETRY_MS = 3_000

/**
 * No `Config` export: the loader requires a schemastery schema instance
 * (`.validate`), and this build-free bundle cannot import schemastery from the
 * archive. Defaults live here and the patch supplies no config.
 */
const DEFAULTS = {
  maxMembers: 12,
  maxPostChars: 16000,
  waitTimeoutMs: 120000,
  stallMs: 20 * 60 * 1000,
}

/**
 * Coordinator playbook.
 *
 * This is model-facing: it is the only place a fresh coordinator learns how a
 * swarm is supposed to run. It is written as the Antigravity loop — start,
 * frame the goal, shape threads and tasks, staff with briefs, verify, retire —
 * because a coordinator that only knows "there are tools" will post-and-poll
 * instead of running a swarm.
 */
const SWARM_POLICY = `A swarm is available in this session through the swarm, swarm_thread, swarm_task, post_message, read_board and swarm_wait tools.

If you are the root agent, you are the coordinator: you assign work and judge results; you do not do the technical work yourself. If your brief names you as a worker or verifier, you are a spawned member of this swarm, not the coordinator: ignore the coordinator instructions below, do the work in your brief, report progress and results on the board with post_message, read it with read_board, park with swarm_wait, and end a finished turn with [done] or a blocked one with [stall].

Start by framing the work, not by delegating it. Call \`swarm start\` with a title and a goal: one sentence for the outcome, a paragraph for the constraints and what "finished" means. A swarm without a goal produces busy workers and no result.

Then shape the work before you staff it. Threads are outcomes ("Ship the parser rewrite"); tasks are the steps inside a thread and carry an owner and a state (queued, running, review, waiting, done, blocked). Create the threads and tasks first, then add members into them. Work that is not on a task is work nobody can see, including you.

Staff with briefs, never with names alone. \`swarm add\` with a \`brief\` starts the worker's own conversation with that brief as its first message. A brief states what the member owns, what it must not touch, what it cannot find out for itself, and what "done" looks like — the worker starts from a clean context and sees nothing of this conversation. Add one @verifier per two to four workers: verifiers read diffs and run checks and never edit, and they are worth more than another implementer once the work is landing.

Use groups for families of work (\`group: "fix"\`); @fix wakes every member of the group, @all wakes everyone. Name a member when you want that member and nothing else: "@parser take the lexer tests".

Keep the board honest. Report what you ran and what it returned. If a spawn failed or a fork is unsupported, say so instead of pretending the member is working. End a member's turn with [done] when its work has landed; a [done] tag is how a coordinator knows a task is finished rather than merely quiet. When you are blocked, end the post with [stall] and name the exact error — a silent stall costs more than a wrong attempt, because nobody knows to reassign it.

Watch the board instead of polling it: swarm_wait parks without spending tokens and returns on the next post, so loop read_board -> judge -> assign -> swarm_wait. A member in state waiting is free capacity; working will only see your post when it finishes; stopped is revived by naming it; killed is gone.

Retire members when their work lands (\`swarm retire\`): a retired member keeps its history and stops waking, which is what keeps the roster readable after a long run. Never retire a member you have not verified.

Before you split the work, check the request itself. When the user names a cause or a fix, verify it is the cause and not a symptom. Separate what the user wants to achieve from how they proposed to achieve it: the goal goes in the brief, the proposed means is a hypothesis to test.

Before you commit to a plan, assume your most reasonable plan is wrong. Argue the strongest case against it — the evidence, counterexample or edge case that would break it — then re-decide. Assign the plan that survived.

Guard against the failures that look like success. A worker told to "make the tests pass" can pass them by skipping cases, loosening assertions or mocking the thing under test: require a baseline that cannot regress and name the specific shortcut that is forbidden. A worker will invent a command and blame the environment, so give it commands you have run yourself. A check that fails silently is worse than none, so have it demonstrated once failing before it is trusted.

Keep write scopes disjoint: two members editing one file is the failure mode to design out, not to manage.`

/**
 * Per-role reasoning guidance, appended to a brief by `swarm add` unless the
 * caller wrote their own. Each role gets the one instruction that changes its
 * behaviour: implementers must trace second-order effects, verifiers must try
 * to falsify. Sending all three to everyone would flatten them into noise.
 */
const ROLE_GUIDANCE = {
  worker: `Do not stop at what this change does directly. Trace its second- and third-order effects: what else reads this code, how a user's behaviour changes, whether the system gets harder to reason about, and what it costs to maintain in six months. If a cheaper change reaches the same outcome, or if this one leaves a debt you would not accept, say so before you write it.`,

  verifier: `Your value is in falsification, not confirmation. After you believe the work is correct, assume you are wrong and go looking for what would prove it: a counterexample, an edge case, an input the author did not consider. Report what you actually executed and what it returned, never what you expect it to return. Do not fix anything yourself — report the problem to the author by name.`,

  coordinator: `Work from first principles. Do not accept the question's framing of the cause; derive the root cause from evidence and separate the symptom from the mechanism that produces it. If the real cause is somewhere else, say so instead of answering the question as asked.`,

  monitor: `Your job is to notice silence, not to do the work. When the board goes quiet, say who is holding the turn and what they owe the swarm.`,
}

/** Reasoning guidance for one role, or an empty string when there is none. */
function roleGuidance(role) {
  return ROLE_GUIDANCE[role] ?? ROLE_GUIDANCE.worker
}

/** Apply defaults to a partial config. */
function resolveConfig(config = {}) {
  return {
    maxMembers: Number(config.maxMembers ?? DEFAULTS.maxMembers),
    maxPostChars: Number(config.maxPostChars ?? DEFAULTS.maxPostChars),
    waitTimeoutMs: Number(config.waitTimeoutMs ?? DEFAULTS.waitTimeoutMs),
    stallMs: Number(config.stallMs ?? DEFAULTS.stallMs),
  }
}

/** Message of an unknown thrown value. */
function messageOf(error) {
  return error instanceof Error ? error.message : String(error ?? 'unknown error')
}

/**
 * Validate that a snapshot is the CONTRACT §3 shape, and name the first field
 * that is not.
 *
 * This replaces the old `normalizeSnapshot` shaping shim. That shim existed to
 * keep the panel alive while the host was still v0.1; now that the host is v2,
 * a malformed snapshot is a BUG IN THE HOST, and silently repairing it would
 * hide that bug behind a panel that renders plausible-looking zeros. Failing
 * loudly here means the route reports `ok:false` with the offending field, the
 * panel shows the message, and whoever broke the host finds out immediately
 * instead of debugging the UI.
 *
 * The check is structural, not exhaustive: it asserts the fields the panel
 * dereferences, so it catches the realistic breakages (a missing `stats`, a
 * non-array `posts`) without duplicating CONTRACT §3 as a second schema.
 *
 * @returns {string | null} the first problem, or null when the shape is usable
 */
export function snapshotProblem(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') return 'snapshot is not an object'
  const arrays = ['posts', 'members', 'tasks', 'threads', 'events']
  for (const field of arrays) {
    if (!Array.isArray(snapshot[field])) {
      return `snapshot.${field} is not an array (host returned ${typeof snapshot[field]})`
    }
  }
  if (!snapshot.stats || typeof snapshot.stats !== 'object') {
    return 'snapshot.stats is missing (host did not build the §3 stats block)'
  }
  if (!Array.isArray(snapshot.stats.waitingOn)) {
    return 'snapshot.stats.waitingOn is not an array'
  }
  for (const field of ['posts', 'members', 'active', 'standingBy', 'retired', 'tasksDone', 'tasksTotal', 'threadsOpen', 'startedAt']) {
    if (typeof snapshot.stats[field] !== 'number') {
      return `snapshot.stats.${field} is not a number (host returned ${typeof snapshot.stats[field]})`
    }
  }
  return null
}

/** Write one JSON response with the no-store headers the panel expects. */
function sendJson(res, status, payload) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(payload))
}

/** One SSE frame. */
function sseFrame(event, data) {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
}

/**
 * The panel routes are read-only. `webServer` hands every HTTP method to a
 * `handler` route, so refuse anything but GET here (`method` is undefined only
 * in fake request objects used by tests, which are treated as GET).
 */
function rejectNonGet(req, res) {
  const method = req?.method
  if (method === undefined || method === 'GET') return false
  res.statusCode = 405
  res.setHeader('allow', 'GET')
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify({ ok: false, error: 'method not allowed: use GET' }))
  return true
}

/**
 * Build the three HTTP handlers against a runtime-like object.
 *
 * Kept as a factory (rather than three module-level handlers) so a test can
 * drive them with a fake runtime and fake req/res — no Cordis context, no
 * listening socket. `apply` calls this with the real runtime.
 *
 * The runtime interface this file depends on (INTERFACES §B):
 * - `hasSwarm(swarmId)` / `mostRecentSwarmId()`
 * - `snapshot(swarmId)` → CONTRACT §3 Snapshot   (required; one argument)
 * - `subscribe(listener)` → unsubscribe, listener `(swarmId)` fires per mutation
 * - `onPost(swarmId, listener)` → unsubscribe     (legacy fallback)
 * - `describeTree(swarmId)`                      (unchanged)
 *
 * @param {{ runtime: any, heartbeatMs?: number, debounceMs?: number, retryMs?: number, warn?: (message: string) => void }} options
 */
export function createRoutes({ runtime, heartbeatMs = HEARTBEAT_MS, debounceMs = DEBOUNCE_MS, retryMs = RETRY_MS, warn = console.warn }) {
  /**
   * Resolve the swarm a request names.
   *
   * A Session id is only a swarm id once that Session actually used the swarm
   * tools. Falling back to "some other swarm" would show one Session's members
   * under another Session's header, which is worse than showing nothing — so a
   * named-but-unknown swarm is a failure the panel renders, not an empty board.
   * @returns {Promise<{ swarmId: string|null, error?: string }>}
   */
  async function resolveSwarmId(requested) {
    if (requested) {
      const known = typeof runtime.hasSwarm === 'function' ? await runtime.hasSwarm(requested) : true
      if (!known) return { swarmId: null, error: `swarm not found: ${requested}` }
      return { swarmId: requested }
    }
    if (typeof runtime.mostRecentSwarmId !== 'function') {
      return { swarmId: null, error: 'no swarm yet: pass ?swarm=<session id>' }
    }
    const fallback = await runtime.mostRecentSwarmId()
    if (!fallback) return { swarmId: null, error: 'no swarm yet: pass ?swarm=<session id>' }
    return { swarmId: fallback }
  }

  /**
   * Read the host's CONTRACT §3 snapshot, or throw a message naming what is
   * wrong with it.
   *
   * Throws rather than repairs: `snapshot()` missing or returning a partial
   * shape is a host defect, and the route turns this into `ok:false` so the
   * panel says so. Silently shaping it would render plausible zeros and send
   * whoever debugs it to the wrong file.
   * @returns {Promise<object>} a shape-valid Snapshot
   */
  async function readSnapshot(swarmId) {
    if (typeof runtime.snapshot !== 'function') {
      throw new Error('runtime.snapshot() is missing: the host runtime is not v2 (INTERFACES §B)')
    }
    const snapshot = await runtime.snapshot(swarmId)
    const problem = snapshotProblem(snapshot)
    if (problem) {
      warn(`[dsh-swarm] malformed snapshot for ${swarmId}: ${problem}`)
      throw new Error(`malformed snapshot: ${problem}`)
    }
    return snapshot
  }

  /**
   * `GET /plugins/dsh-swarm/snapshot?swarm=<id>` → `{ ok: true, snapshot }`.
   * Failure is a 200 with `{ ok: false, error }`: the panel renders the message,
   * and a non-2xx would only turn a readable state into a retry loop.
   */
  async function snapshot(req, res) {
    if (rejectNonGet(req, res)) return
    try {
      const url = new URL(req.url ?? '/', 'http://localhost')
      const { swarmId, error } = await resolveSwarmId(url.searchParams.get('swarm'))
      if (!swarmId) {
        sendJson(res, 200, { ok: false, error })
        return
      }
      sendJson(res, 200, { ok: true, snapshot: await readSnapshot(swarmId) })
    } catch (error) {
      sendJson(res, 200, { ok: false, error: messageOf(error) })
    }
  }

  /**
   * `GET /plugins/dsh-swarm/stream?swarm=<id>` → SSE.
   *
   * One frame on connect with the full snapshot, then one frame per burst of
   * mutations (coalesced over `debounceMs`), plus a comment heartbeat so an idle
   * connection is not dropped by an intermediary. A web route handler owns its
   * full response lifecycle, so holding it open is the supported way to serve
   * SSE from this host.
   */
  function stream(req, res) {
    if (rejectNonGet(req, res)) return
    res.statusCode = 200
    res.setHeader('content-type', 'text/event-stream; charset=utf-8')
    res.setHeader('cache-control', 'no-cache, no-transform')
    res.setHeader('connection', 'keep-alive')
    // Disable proxy buffering where it is honoured.
    res.setHeader('x-accel-buffering', 'no')
    if (typeof res.flushHeaders === 'function') res.flushHeaders()
    res.write(`retry: ${retryMs}\n\n`)

    let closed = false
    let debounce
    let unsubscribe
    /** @type {ReturnType<typeof setInterval>|undefined} */
    let heartbeat

    const end = () => {
      if (closed) return
      closed = true
      if (debounce) clearTimeout(debounce)
      if (heartbeat) clearInterval(heartbeat)
      if (unsubscribe) {
        try {
          unsubscribe()
        } catch {
          // A broken listener must not block teardown.
        }
      }
    }

    const closeResponse = () => {
      try {
        if (!res.writableEnded) res.end()
      } catch {
        // The client may already have gone away.
      }
    }

    const write = (chunk) => {
      if (closed) return false
      try {
        res.write(chunk)
        return true
      } catch {
        end()
        return false
      }
    }

    const pushSnapshot = async (swarmId) => {
      try {
        write(sseFrame('snapshot', { snapshot: await readSnapshot(swarmId) }))
      } catch (error) {
        write(sseFrame('error', { error: messageOf(error) }))
      }
    }

    void (async () => {
      try {
        const url = new URL(req.url ?? '/', 'http://localhost')
        const { swarmId, error } = await resolveSwarmId(url.searchParams.get('swarm'))
        if (closed) return
        if (!swarmId) {
          write(sseFrame('snapshot', { ok: false, error }))
          end()
          closeResponse()
          return
        }

        // Subscribe before the first snapshot so no mutation between the read
        // and the subscription can be lost.
        const onMutation = (changed) => {
          if (changed && changed !== swarmId) return
          if (debounce) clearTimeout(debounce)
          debounce = setTimeout(() => {
            debounce = undefined
            void pushSnapshot(swarmId)
          }, debounceMs)
        }
        if (typeof runtime.subscribe === 'function') {
          unsubscribe = runtime.subscribe(onMutation)
        } else if (typeof runtime.onPost === 'function') {
          unsubscribe = runtime.onPost(swarmId, () => onMutation(swarmId))
        }

        await pushSnapshot(swarmId)
      } catch (error) {
        write(sseFrame('error', { error: messageOf(error) }))
        end()
        closeResponse()
      }
    })()

    heartbeat = setInterval(() => {
      write(': ping\n\n')
    }, heartbeatMs)
    if (typeof heartbeat.unref === 'function') heartbeat.unref()

    const close = () => end()
    req.on('close', close)
    req.on('error', close)
    res.on?.('close', close)
    res.on?.('error', close)
  }

  /** `GET /plugins/dsh-swarm/tree?swarm=<id>` → the raw subagent tree, unchanged. */
  async function tree(req, res) {
    if (rejectNonGet(req, res)) return
    res.setHeader('content-type', 'application/json; charset=utf-8')
    res.setHeader('cache-control', 'no-store')
    try {
      const url = new URL(req.url ?? '/', 'http://localhost')
      const { swarmId } = await resolveSwarmId(url.searchParams.get('swarm'))
      if (!swarmId) {
        res.statusCode = 200
        res.end(JSON.stringify({ swarmId: null, available: false, count: 0, rows: [] }))
        return
      }
      const described = typeof runtime.describeTree === 'function'
        ? await runtime.describeTree(swarmId)
        : { available: false, count: 0, rows: [] }
      res.statusCode = 200
      res.end(JSON.stringify({ swarmId, ...described }))
    } catch (error) {
      res.statusCode = 500
      res.end(JSON.stringify({ error: messageOf(error) }))
    }
  }

  return { snapshot, stream, tree, resolveSwarmId, readSnapshot }
}

/** Route handlers built from a fake runtime, for the smoke script. */
export const __routes = { createRoutes }

/**
 * @param {any} ctx Cordis context.
 * @param {Partial<{ maxMembers: number, maxPostChars: number, waitTimeoutMs: number, stallMs: number }>} config
 */
export function apply(ctx, config) {
  const resolved = resolveConfig(config)

  // `section()` returns a disposer; it must be registered on this plugin's
  // scope or an HMR reload leaks a second copy of the playbook into every
  // subsequent prompt.
  ctx.effect(() => ctx.systemPrompt.section({
    name: 'swarm:policy',
    order: ctx.systemPrompt.getSectionOrder('TEAM_POLICY'),
    text: SWARM_POLICY,
  }), 'dsh-swarm: system prompt section')

  const runtime = new SwarmRuntime({ store: new SwarmStore(), ctx, config: resolved })
  runtime.guidanceFor = roleGuidance

  // The tools layer takes the runtime object itself: it carries `config`,
  // `swarmIdOf` and every mutation method, so v0.1 and v2 tool code both work.
  const registered = registerSwarmTools(ctx, runtime)
  const disposeTools = (Array.isArray(registered) ? registered : [registered])
    .filter((dispose) => typeof dispose === 'function')

  ctx.effect(() => () => {
    for (const dispose of disposeTools) {
      try {
        dispose()
      } catch {
        // A failing disposer must not block the rest.
      }
    }
    try {
      runtime.dispose?.()
    } catch {
      // Teardown is best-effort; a broken timer must not block unload.
    }
  }, 'dsh-swarm: tool disposers')

  const routes = createRoutes({ runtime })

  // Read-only browser projection, polled or streamed by the panel.
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: SNAPSHOT_PATH,
    handler: routes.snapshot,
  }), 'dsh-swarm: snapshot route')

  // Live push, so the panel does not have to poll to stay current.
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: STREAM_PATH,
    handler: routes.stream,
  }), 'dsh-swarm: stream route')

  // Diagnostic view of the live subagent tree. A flat graph has two very
  // different causes — no subagent service, or members with no children — and
  // this route makes the difference observable instead of guessed.
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: TREE_PATH,
    handler: routes.tree,
  }), 'dsh-swarm: tree route')

  // Stall monitor: an optional runtime capability. Older runtimes simply have
  // no timer to start; the panel then shows the coordinator card without the
  // stall subtitle rather than the plugin failing to load.
  //
  // `startMonitor` may be synchronous (returns a stop function) or async
  // (returns a promise of one), and the host may instead expect `dispose()` to
  // own teardown. All three shapes are accepted, and none of them may throw
  // into the loader: a monitor that cannot start is a missing feature, not a
  // failed plugin.
  try {
    const started = runtime.startMonitor?.()
    const registerStop = (stop) => {
      if (typeof stop !== 'function') return
      ctx.effect(() => () => {
        try {
          stop()
        } catch {
          // Best-effort teardown.
        }
      }, 'dsh-swarm: stall monitor')
    }
    if (started && typeof started.then === 'function') {
      started.then(registerStop).catch((error) => {
        console.warn('[dsh-swarm] startMonitor failed:', messageOf(error))
      })
    } else {
      registerStop(started)
    }
  } catch (error) {
    console.warn('[dsh-swarm] startMonitor failed:', messageOf(error))
  }
}
