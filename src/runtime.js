/**
 * Swarm runtime: the one place that mutates the board and wakes members.
 *
 * Wake-up model (verified against the installed sources):
 * - `ctx.subagents.sendMessage` delivers to a running target at its next step and
 *   starts a turn on an idle one; it also cold-resumes a stopped member.
 * - `team_task_*` changes never wake anyone, so board notifications must go
 *   through `sendMessage` explicitly.
 * - `swarm_wait` parks on an in-process listener plus one timer. It never polls.
 */
import {
  hasDoneTag,
  hasStallTag,
  isValidMemberName,
  parseMentions,
  resolveTargets,
  seedOf,
  shouldWake,
} from './mentions.js'
import { buildSnapshot, normalizeTask, normalizeThread } from './shared/snapshot.js'
import { deriveThreadState } from './shared/stats.js'

/**
 * The coordinator's name on the board. DSH fixes the subagent-tree root's
 * model-facing name to `lead` (see @deepseek-ai/dsh-subagent/src/names.ts), and
 * `mentions.js` reserves it so no member can take it.
 */
const ROOT_AGENT_NAME = 'lead'

/** Provider ids registered by the base bundle (`dsh-base/cordis.patch.yml`). */
const SPAWN_PROVIDER = 'spawn'

/** Default stall window: 20 minutes of silence while the swarm is live. */
const DEFAULT_STALL_MS = 20 * 60 * 1000

/** Timeout for one spawn attempt; a hung provider must not wedge the tool call. */
const SPAWN_TIMEOUT_MS = 30_000

/** Post kinds accepted by CONTRACT §3. */
const POST_KINDS = new Set(['brief', 'post', 'report', 'verify', 'milestone', 'system', 'reply'])

/** Task states accepted by CONTRACT §3. */
const TASK_STATES = new Set(['queued', 'running', 'review', 'waiting', 'done', 'blocked'])

/** Upper bound on one `read_board` page, so one call cannot dump a huge log. */
const READ_PAGE_LIMIT = 4000

/** Upper bounds for free-form caller strings stored in records. */
const LIMITS = { id: 128, group: 64, model: 200, provider: 200, cwd: 4096, requestId: 256, attachmentName: 256, attachmentPath: 4096, attachments: 20 }

/** Member roles accepted by CONTRACT §3. */
const MEMBER_ROLES = new Set(['coordinator', 'worker', 'verifier', 'monitor'])

/** Wake modes accepted by CONTRACT §3. */
const WAKE_MODES = new Set(['mentions', 'anything'])

/** Host-bookkeeping roster rows that are not spawned, woken members. */
function isBookkeeping(member) {
  return member?.role === 'monitor'
}

/** Highest integer value, or a fallback. */
function safeInt(value, fallback = 0) {
  if (Number.isInteger(value)) return value
  return Number.isFinite(value) ? Math.trunc(Number(value)) : fallback
}

/** Throw a model-correctable error when an optional string exceeds its limit. */
function checkLength(value, name, max) {
  if (typeof value === 'string' && value.length > max) {
    throw new SwarmError('INVALID_ARGS', `'${name}' is ${value.length} chars; limit is ${max}`)
  }
}

/**
 * The key with the highest count, or `undefined` when the map is empty.
 *
 * Ties keep the earliest-inserted key rather than resolving arbitrarily: a
 * caller that reads the result twice on the same log must get the same answer,
 * and Map iteration order is insertion order.
 * @param {Map<string, number>} counts
 * @returns {string | undefined}
 */
function mostFrequent(counts) {
  let best
  let bestCount = 0
  for (const [key, count] of counts) {
    if (count > bestCount) {
      best = key
      bestCount = count
    }
  }
  return best
}

/** Message of an unknown thrown value. */
function messageOf(error) {
  return error instanceof Error ? error.message : String(error ?? 'unknown error')
}

/** Raised for caller mistakes the model can correct. */
export class SwarmError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'SwarmError'
    this.code = code
  }
}

/**
 * Recompute a thread's state from its tasks (CONTRACT §5).
 *
 * The rule lives in `src/shared/stats.js` so the store, the runtime and the
 * tests compute one answer from one implementation; re-exported here because
 * this is the module the tools and tests import.
 */
export const threadStateFrom = deriveThreadState

/** Coordinates one swarm. */
export class SwarmRuntime {
  /**
   * @param {object} deps
   * @param {import('./store.js').SwarmStore} deps.store
   * @param {any} deps.ctx Cordis context carrying `subagents` and `agents`.
   * @param {{ maxMembers: number, maxPostChars: number, waitTimeoutMs: number, stallMs?: number }} deps.config
   */
  constructor({ store, ctx, config }) {
    this.store = store
    this.ctx = ctx
    this.config = config
    /** @type {Map<string, Set<(seq: number) => void>>} legacy per-swarm post listeners */
    this.listeners = new Map()
    /** @type {Set<(swarmId: string) => void>} v2 mutation listeners */
    this.subscribers = new Set()
    /**
     * In-flight inheritance per swarm. Not a cache of results: it exists so two
     * tool calls arriving in the same turn (a `status` and a `post`, say) join
     * one run instead of racing.
     * @type {Map<string, Promise<object>>}
     */
    this.inheriting = new Map()
    /** Last board activity per swarm, for the stall monitor. @type {Map<string, number>} */
    this.lastActivity = new Map()
    /** Swarm ids the monitor has already alerted on, per stall window. @type {Set<string>} */
    this.alerted = new Set()
    /** Per-swarm stall window override set by `swarm start stall_ms` (never shared across swarms). @type {Map<string, number>} */
    this.stallMsBySwarm = new Map()
    /** True while one stall sweep is running, so overlapping ticks cannot double-alert. */
    this.stallChecking = false
    /** @type {ReturnType<typeof setInterval>|undefined} */
    this.monitorTimer = undefined
    this.disposed = false
  }

  /** The swarm id is always the coordinator's Session id. */
  swarmIdOf(agent) {
    return this.ctx.subagents.rootOf(agent).id
  }

  // ── subscription ────────────────────────────────────────────────────────

  /**
   * Subscribe to EVERY mutation of any swarm. Returns an unsubscribe function.
   *
   * The listener receives the swarm id. The HTTP layer coalesces bursts, so
   * firing per mutation is cheap and keeps the Members/Tasks tabs from lagging
   * until the next post.
   * @param {(swarmId: string) => void} listener
   * @returns {() => void}
   */
  subscribe(listener) {
    this.subscribers.add(listener)
    return () => {
      this.subscribers.delete(listener)
    }
  }

  /** Notify v2 subscribers. Never throws into the mutating call. */
  publish(swarmId) {
    for (const listener of [...this.subscribers]) {
      try {
        listener(swarmId)
      } catch {
        // A broken listener must not break the mutation that triggered it.
      }
    }
  }

  /** Legacy per-swarm post subscription (v0.1 shape). */
  onPost(swarmId, listener) {
    let set = this.listeners.get(swarmId)
    if (!set) {
      set = new Set()
      this.listeners.set(swarmId, set)
    }
    set.add(listener)
    return () => {
      set.delete(listener)
      if (set.size === 0) this.listeners.delete(swarmId)
    }
  }

  emitPost(swarmId, seq) {
    const set = this.listeners.get(swarmId)
    if (set) {
      for (const listener of [...set]) {
        try {
          listener(seq)
        } catch {
          // A broken waiter must not stop the others.
        }
      }
    }
    this.publish(swarmId)
  }

  /** Append one event and notify subscribers. Never fails the mutation. */
  async event(swarmId, event) {
    try {
      const stored = await this.store.appendEvent(swarmId, { time: Date.now(), ...event })
      return stored
    } catch {
      // The event log is for replay; losing one must not fail the write that
      // produced it. The mutation itself already happened.
      return undefined
    }
  }

  // ── swarm meta ──────────────────────────────────────────────────────────

  async ensure(swarmId) {
    return this.store.ensureSwarm(swarmId)
  }

  async setTitle(swarmId, title) {
    await this.store.ensureSwarm(swarmId)
    const meta = await this.store.setTitle(swarmId, title)
    this.publish(swarmId)
    return meta
  }

  /**
   * Start (or restart) a swarm: title, goal, status `live`, a `monitor` roster
   * row, and the `swarm.start` event.
   *
   * The monitor row is bookkeeping, not a spawned member: it is what the
   * Overview's coordinator card reads its stall subtitle from, and what the
   * panel excludes from every member bucket.
   *
   * @param {string} swarmId
   * @param {{title?: string, goalTitle?: string, goalDescription?: string, stallMs?: number, actor?: string}} options
   */
  async start(swarmId, { title, goalTitle, goalDescription, stallMs, actor = ROOT_AGENT_NAME } = {}) {
    await this.store.ensureSwarm(swarmId, title ?? '')
    if (typeof title === 'string' && title !== '') await this.store.setTitle(swarmId, title)
    await this.store.setStatus(swarmId, 'live')
    // `swarm.start` is the first event of a new swarm: the Graph tab's replay
    // opens on it, so it must precede the goal it carries.
    await this.event(swarmId, { type: 'swarm.start', actor, state: 'live' })
    if (typeof goalTitle === 'string' || typeof goalDescription === 'string') {
      await this.store.setGoal(swarmId, {
        title: goalTitle ?? '',
        description: goalDescription ?? '',
      })
      await this.event(swarmId, { type: 'goal', actor })
    }

    const existing = await this.store.getMember(swarmId, 'monitor')
    if (!existing) {
      await this.store.putMember(swarmId, {
        name: 'monitor',
        role: 'monitor',
        wakeMode: 'mentions',
        addedAt: Date.now(),
        lastReadSeq: 0,
        lastNotifiedSeq: 0,
        killed: false,
        seed: seedOf('monitor'),
      })
    }

    if (Number.isFinite(stallMs) && stallMs > 0) this.stallMsBySwarm.set(swarmId, stallMs)
    else this.stallMsBySwarm.delete(swarmId)
    this.refreshMonitorInterval()
    this.lastActivity.set(swarmId, Date.now())
    this.alerted.delete(swarmId)
    this.publish(swarmId)
    return this.store.getSwarm(swarmId)
  }

  /** Set the goal without touching status. */
  async setGoal(swarmId, goal) {
    await this.store.ensureSwarm(swarmId)
    const meta = await this.store.setGoal(swarmId, goal)
    await this.event(swarmId, { type: 'goal', actor: ROOT_AGENT_NAME })
    this.publish(swarmId)
    return meta
  }

  /** Set the lifecycle status. */
  async setStatus(swarmId, status) {
    await this.store.ensureSwarm(swarmId)
    const meta = await this.store.setStatus(swarmId, status)
    await this.event(swarmId, { type: 'status', state: status, actor: ROOT_AGENT_NAME })
    if (status === 'done') {
      // Cleanup on close: a done swarm has no silence window to watch.
      this.lastActivity.delete(swarmId)
      this.alerted.delete(swarmId)
      this.stallMsBySwarm.delete(swarmId)
    }
    this.publish(swarmId)
    return meta
  }

  // ── read projections ────────────────────────────────────────────────────

  /** Whether this Session id has a swarm on disk. */
  async hasSwarm(swarmId) {
    if (!swarmId) return false
    if (typeof this.store.hasSwarm === 'function') return this.store.hasSwarm(swarmId)
    return (await this.store.getSwarm(swarmId)) !== undefined
  }

  /** Swarms the panel can switch between, most active first. */
  async listSwarms() {
    const swarms = await this.store.listSwarms()
    return swarms
      .map(s => ({ swarmId: s.swarmId, title: s.title ?? '', seq: s.seq ?? 0, createdAt: s.createdAt ?? 0 }))
      .sort((a, b) => (b.seq - a.seq) || (b.createdAt - a.createdAt))
  }

  /**
   * Pick the swarm the panel shows when the request names none.
   *
   * Not "the most recently created": a second session that merely ran
   * `swarm title` creates a swarm with a newer timestamp but almost no posts,
   * and picking it would make the panel show somebody else's empty board.
   * Activity is the honest signal, so sort by `seq` first.
   */
  async mostRecentSwarmId() {
    if (typeof this.store.mostRecentSwarmId === 'function') {
      const id = await this.store.mostRecentSwarmId()
      if (id) return id
    }
    const swarms = await this.store.listSwarms()
    if (swarms.length === 0) return undefined
    const best = swarms.reduce((a, b) => {
      const bySeq = (b.seq ?? 0) - (a.seq ?? 0)
      if (bySeq !== 0) return bySeq > 0 ? b : a
      return (b.createdAt ?? 0) > (a.createdAt ?? 0) ? b : a
    })
    return best.swarmId
  }

  /**
   * Raw subagent-tree rows, for diagnosing why a hierarchy is missing.
   * @returns {Promise<{ available: boolean, count: number, rows: Array<object> }>}
   */
  async describeTree(swarmId) {
    if (!this.ctx.subagents || typeof this.ctx.subagents.listDescendants !== 'function') {
      return { available: false, count: 0, rows: [] }
    }
    let descendants
    try {
      descendants = await this.ctx.subagents.listDescendants(swarmId)
    } catch (error) {
      return {
        available: true,
        count: 0,
        rows: [{ error: messageOf(error) }],
      }
    }
    return {
      available: true,
      count: descendants.length,
      rows: descendants.map(entry => ({
        kind: entry.kind,
        ...(entry.id === undefined ? {} : { id: entry.id }),
        ...(entry.path === undefined ? {} : { path: entry.path }),
        ...(entry.depth === undefined ? {} : { depth: entry.depth }),
        ...(entry.parentId === undefined ? {} : { parentId: entry.parentId }),
        ...(entry.mode === undefined ? {} : { mode: entry.mode }),
        ...(entry.activity === undefined ? {} : { activity: entry.activity }),
        ...(entry.reason === undefined ? {} : { reason: entry.reason }),
      })),
    }
  }

  /** Live (non-killed, non-retired) member names. */
  async liveMemberNames(swarmId) {
    const members = await this.store.listMembers(swarmId)
    return members
      .filter(member => !member.killed && member.retiredAt == null && !isBookkeeping(member))
      .map(member => member.name)
  }

  /**
   * Live subagent tree plus each roster member's liveness.
   *
   * Never throws: a host without a subagent service degrades to an empty tree
   * and every member standing by.
   * @returns {Promise<{ live: Map<string, {active: boolean}>, tree: Array<object> }>}
   */
  async liveTree(swarmId) {
    const live = new Map()
    if (!this.ctx.subagents || typeof this.ctx.subagents.listDescendants !== 'function') {
      return { live, tree: [] }
    }
    let descendants
    try {
      descendants = await this.ctx.subagents.listDescendants(swarmId)
    } catch {
      return { live, tree: [] }
    }
    const tree = []
    for (const entry of descendants) {
      if (entry.kind !== 'child') continue
      if (entry.path === undefined) continue
      const segments = entry.path.split('/')
      const name = segments[segments.length - 1]
      live.set(name, { active: entry.activity === 'running' })
      tree.push({
        path: entry.path,
        name,
        parentPath: segments.length > 1 ? segments.slice(0, -1).join('/') : '',
        depth: Number.isSafeInteger(entry.depth) ? entry.depth : segments.length,
        activity: entry.activity,
        mode: entry.mode,
        ...(entry.label === undefined ? {} : { label: entry.label }),
        hasChildren: entry.hasChildren === true,
        nested: segments.length > 1,
      })
    }
    return { live, tree }
  }

  /** Legacy per-member state map (`waiting`/`working`/`stopped`/`killed`). */
  async memberStates(swarmId, members) {
    const rows = members ?? await this.store.listMembers(swarmId)
    const { live } = await this.liveTree(swarmId)
    const states = new Map()
    for (const member of rows) {
      if (member.killed) states.set(member.name, 'killed')
      else if (member.retiredAt != null) states.set(member.name, 'retired')
      else if (live.get(member.name)?.active) states.set(member.name, 'working')
      else states.set(member.name, 'stopped')
    }
    return states
  }

  /**
   * The CONTRACT §3 Snapshot. ONE argument: `since`/`limit` are gone, because
   * the panel and the replay scrubber both need the whole board.
   *
   * Built by `src/shared/snapshot.js`, the single implementation the client's
   * replay and the tests also use — never a second shape computed here.
   * @param {string} swarmId
   * @returns {Promise<object>} CONTRACT §3 Snapshot
   */
  async snapshot(swarmId) {
    const meta = await this.store.getSwarm(swarmId)
    const [posts, members, tasks, threads] = await Promise.all([
      this.store.readBoard(swarmId),
      this.store.listMembers(swarmId),
      typeof this.store.listTasks === 'function' ? this.store.listTasks(swarmId) : [],
      typeof this.store.listThreads === 'function' ? this.store.listThreads(swarmId) : [],
    ])
    let events = []
    if (typeof this.store.readEvents === 'function') {
      try {
        events = (await this.store.readEvents(swarmId, 0, 4000)).events
      } catch {
        events = []
      }
    }
    const { live } = await this.liveTree(swarmId)
    return buildSnapshot({
      swarmId,
      meta: { ...(meta ?? {}), swarmId },
      posts,
      members,
      tasks,
      threads,
      events,
      live,
    })
  }

  /** Task records for this swarm (tool-facing pass-through). */
  async listTasks(swarmId) {
    const rows = typeof this.store.listTasks === 'function' ? await this.store.listTasks(swarmId) : []
    return rows.map(normalizeTask)
  }

  /** Thread records for this swarm (tool-facing pass-through). */
  async listThreads(swarmId) {
    const rows = typeof this.store.listThreads === 'function' ? await this.store.listThreads(swarmId) : []
    return rows.map(normalizeThread)
  }

  /** Roster plus swarm header, for `swarm status` (tool-facing). */
  async status(swarmId) {
    const swarm = await this.store.getSwarm(swarmId)
    const members = await this.store.listMembers(swarmId)
    const { live } = await this.liveTree(swarmId)
    const rawGoal = swarm?.goal
    const goal = rawGoal && typeof rawGoal === 'object' && !Array.isArray(rawGoal)
      ? { title: String(rawGoal.title ?? ''), description: String(rawGoal.description ?? '') }
      : null
    const rawInherited = swarm?.inheritedFrom
    const inheritedFrom = rawInherited && typeof rawInherited === 'object' && !Array.isArray(rawInherited)
      && typeof rawInherited.swarmId === 'string'
      && Number.isFinite(rawInherited.atSeq)
      && Number.isFinite(rawInherited.atTime)
      && Number.isFinite(rawInherited.posts)
      ? {
          swarmId: rawInherited.swarmId,
          atSeq: safeInt(rawInherited.atSeq),
          atTime: safeInt(rawInherited.atTime),
          posts: safeInt(rawInherited.posts),
          ...(typeof rawInherited.reason === 'string' ? { reason: rawInherited.reason } : {}),
        }
      : undefined
    return {
      swarmId,
      title: typeof swarm?.title === 'string' ? swarm.title : '',
      goal,
      status: swarm?.status === 'live' || swarm?.status === 'done' ? swarm.status : 'idle',
      seq: safeInt(swarm?.seq),
      createdAt: safeInt(swarm?.createdAt),
      ...(inheritedFrom === undefined ? {} : { inheritedFrom }),
      members: members.map(member => ({
        name: typeof member.name === 'string' ? member.name : String(member.name ?? ''),
        role: MEMBER_ROLES.has(member.role) ? member.role : 'worker',
        wakeMode: WAKE_MODES.has(member.wakeMode) ? member.wakeMode : 'mentions',
        state: member.killed === true
          ? 'killed'
          : Number.isFinite(member.retiredAt)
            ? 'retired'
            : live.get(member.name)?.active ? 'active' : 'standing_by',
        ...(typeof member.group === 'string' ? { group: member.group } : {}),
        ...(typeof member.threadId === 'string' ? { threadId: member.threadId } : {}),
        ...(typeof member.taskId === 'string' ? { taskId: member.taskId } : {}),
        ...(typeof member.model === 'string' ? { model: member.model } : {}),
        ...(typeof member.provider === 'string' ? { provider: member.provider } : {}),
        ...(typeof member.sessionId === 'string' ? { sessionId: member.sessionId } : {}),
        ...(Number.isFinite(member.retiredAt) ? { retiredAt: safeInt(member.retiredAt) } : {}),
        killed: member.killed === true,
        lastReadSeq: safeInt(member.lastReadSeq),
        seed: Number.isSafeInteger(member.seed) ? member.seed : seedOf(member.name),
      })),
    }
  }

  // ── members ─────────────────────────────────────────────────────────────

  /**
   * Resolve the provider id a spawn should use.
   *
   * The base bundle registers `spawn` (fresh child, zero parent context) and
   * `fork` (child seeded with its PARENT Agent's completed turns). A fork child
   * can only inherit `spec.parent`: DSH 0.3 has no API to fork from an arbitrary
   * named member, and making the member the parent would nest the new child
   * under it (depth violation, slash path name) and require that member's Agent
   * to be resident. So named-member fork is reported unsupported and every
   * member is started fresh with `spawn`.
   * @returns {string}
   */
  spawnProvider() {
    return SPAWN_PROVIDER
  }

  /**
   * Start a member's subagent, honestly.
   *
   * Returns `started` only when `startActivation` resolved. A throw is `failed`
   * with the real message; a host with no subagent service is `unavailable`.
   * The member is added and briefed either way — a worker that could not be
   * spawned still reads its brief from the board when it is started later.
   *
   * @param {string} swarmId
   * @param {{name: string, brief: string, role: string, provider?: string, model?: string, cwd?: string, signal?: AbortSignal}} options
   * @returns {Promise<{spawn: 'started'|'failed'|'unavailable', provider?: string, error?: string, sessionId?: string}>}
   */
  async spawnMember(swarmId, { name, brief, role, provider, model, cwd, signal }) {
    const subagents = this.ctx.subagents
    if (!subagents || typeof subagents.startActivation !== 'function') {
      return { spawn: 'unavailable', error: 'this host exposes no ctx.subagents.startActivation' }
    }
    const rootAgent = this.rootAgentFor(swarmId)
    if (!rootAgent) {
      return { spawn: 'failed', error: `no live root Agent for swarm '${swarmId}'` }
    }
    const providerId = this.spawnProvider()
    const timeout = AbortSignal.timeout(SPAWN_TIMEOUT_MS)
    const spawnSignal = signal && typeof signal === 'object' && typeof signal.aborted === 'boolean' && typeof AbortSignal.any === 'function'
      ? AbortSignal.any([signal, timeout])
      : timeout
    const spec = {
      provider: providerId,
      label: name,
      name,
      prompt: [{ type: 'text', text: brief }],
      parent: rootAgent,
      signal: spawnSignal,
      delivery: 'caller',
      ...(cwd === undefined ? {} : { cwd }),
      ...(model === undefined && provider === undefined
        ? {}
        : { agentOptions: { ...(model === undefined ? {} : { model }), ...(provider === undefined ? {} : { provider }) } }),
    }
    try {
      const activation = await subagents.startActivation(spec)
      // We do not await the child's result (the board is the coordination
      // channel), but a rejected result promise must not become an unhandled
      // rejection that takes down the host.
      if (activation?.result && typeof activation.result.catch === 'function') {
        activation.result.catch(() => {})
      }
      // A resolved activation is the only evidence of a started member.
      const sessionId = activation?.childId ?? activation?.sessionId ?? activation?.id
      if (sessionId !== undefined) {
        try {
          await this.store.updateMember(swarmId, name, current => ({
            ...current,
            sessionId: String(sessionId),
          }))
        } catch {
          // The spawn happened; a binding write failure only costs delivery.
        }
      }
      return { spawn: 'started', provider: providerId, ...(sessionId === undefined ? {} : { sessionId: String(sessionId) }) }
    } catch (error) {
      return { spawn: 'failed', provider: providerId, error: messageOf(error) }
    }
  }

  /**
   * Add a member record, and optionally brief — and actually spawn — it.
   *
   * @param {string} swarmId
   * @param {object} options
   * @returns {Promise<{member: object, post: object|null, spawn: object}>}
   */
  async addMember(swarmId, {
    name,
    role,
    wakeMode,
    provider,
    model,
    group,
    thread,
    task,
    cwd,
    fork,
    brief,
    signal,
  }) {
    if (!isValidMemberName(name)) {
      throw new SwarmError(
        'INVALID_MEMBER_NAME',
        `invalid member name '${name}': must match /^[a-z][a-z0-9-]{0,31}$/ and must not be 'lead' or 'all'`,
      )
    }
    if (role !== undefined && role !== 'worker' && role !== 'verifier') {
      throw new SwarmError(
        'INVALID_ARGS',
        `role '${role}' cannot be added: role must be worker or verifier (coordinator and monitor are host roles)`,
      )
    }
    if (wakeMode !== undefined && !WAKE_MODES.has(wakeMode)) {
      throw new SwarmError('INVALID_ARGS', `unknown wake mode '${wakeMode}' (expected mentions|anything)`)
    }
    checkLength(group, 'group', LIMITS.group)
    checkLength(thread, 'thread', LIMITS.id)
    checkLength(task, 'task', LIMITS.id)
    checkLength(provider, 'provider', LIMITS.provider)
    checkLength(model, 'model', LIMITS.model)
    checkLength(cwd, 'cwd', LIMITS.cwd)
    checkLength(fork, 'fork', LIMITS.id)
    await this.store.ensureSwarm(swarmId)
    const existing = await this.store.getMember(swarmId, name)
    if (existing && isBookkeeping(existing)) {
      throw new SwarmError('MEMBER_EXISTS', `member name '${name}' is reserved for the host stall monitor`)
    }
    if (existing && (existing.killed === true || existing.retiredAt != null || (existing.sessionId != null && existing.sessionId !== ''))) {
      throw new SwarmError(
        'MEMBER_EXISTS',
        `member '${name}' already exists${existing.sessionId != null && existing.sessionId !== '' ? ' and has already been started' : ''}; use a new name`,
      )
    }
    if (!existing) {
      const live = await this.liveMemberNames(swarmId)
      if (Number.isFinite(this.config.maxMembers) && live.length >= this.config.maxMembers) {
        throw new SwarmError(
          'TOO_MANY_MEMBERS',
          `swarm already has ${live.length} live members (limit ${this.config.maxMembers})`,
        )
      }
    }

    const effectiveRole = role ?? (existing && MEMBER_ROLES.has(existing.role) ? existing.role : 'worker')
    const effectiveWakeMode = wakeMode ?? (existing && WAKE_MODES.has(existing.wakeMode) ? existing.wakeMode : 'mentions')
    const guidance = this.guidanceFor?.(effectiveRole) ?? ''
    const briefText = typeof brief === 'string' && brief.trim() !== ''
      ? (guidance && !brief.includes(guidance)
        ? `@${name} ${brief.trim()}\n\n${guidance}`
        : `@${name} ${brief.trim()}`)
      : null
    // Validate the brief BEFORE writing the roster row or spawning: the brief
    // is posted as part of a board post, and failing after spawn would leave a
    // running subagent with no brief post and no way to retry the name.
    if (briefText !== null && briefText.length > this.config.maxPostChars) {
      throw new SwarmError(
        'POST_TOO_LONG',
        `brief would make a ${briefText.length}-char brief post; limit is ${this.config.maxPostChars}`,
      )
    }

    let member
    if (existing) {
      // Retry path: the previous add never bound a session (spawn failed or was
      // unavailable), so re-adding the same name retries the spawn instead of
      // trapping the coordinator behind MEMBER_EXISTS forever.
      member = await this.store.putMember(swarmId, {
        ...existing,
        name,
        role: effectiveRole,
        wakeMode: effectiveWakeMode,
        ...(group === undefined ? {} : { group }),
        ...(thread === undefined ? {} : { threadId: thread }),
        ...(task === undefined ? {} : { taskId: task }),
        ...(provider === undefined ? {} : { provider }),
        ...(model === undefined ? {} : { model }),
      })
    } else {
      const board = await this.store.readPosts(swarmId, 0, 1)
      member = await this.store.putMember(swarmId, {
        name,
        role: effectiveRole,
        wakeMode: effectiveWakeMode,
        ...(group === undefined ? {} : { group }),
        ...(thread === undefined ? {} : { threadId: thread }),
        ...(task === undefined ? {} : { taskId: task }),
        ...(provider === undefined ? {} : { provider }),
        ...(model === undefined ? {} : { model }),
        addedAt: Date.now(),
        lastReadSeq: 0,
        lastNotifiedSeq: board.latestSeq,
        killed: false,
        seed: seedOf(name),
      })
      await this.event(swarmId, { type: 'member.add', member: name, actor: ROOT_AGENT_NAME, state: effectiveRole })
    }
    this.publish(swarmId)

    const forkRequested = fork !== undefined && fork !== null && fork !== false && fork !== ''
    if (briefText === null) {
      return {
        member,
        post: null,
        spawn: { spawn: 'not-requested' },
        ...(forkRequested ? { fork: 'unsupported' } : {}),
      }
    }

    // Spawn first, then brief: the brief post's `woken` list is only honest if
    // the subagent existed before delivery was attempted.
    const spawn = await this.spawnMember(swarmId, {
      name,
      brief,
      role: effectiveRole,
      provider,
      model,
      cwd,
      signal,
    })

    const post = await this.post(swarmId, { author: ROOT_AGENT_NAME, text: briefText, kind: 'brief' })
    return {
      member,
      post,
      spawn,
      ...(forkRequested ? { fork: 'unsupported' } : {}),
    }
  }

  /**
   * Retire a member: keep its history, stop waking it.
   *
   * CONTRACT §2.8. The subagent is left idle rather than interrupted — a
   * retired member may still be finishing its turn, and killing it would throw
   * away work that is about to land. `shouldWake` enforces the promise, so a
   * later `@name` or `@all` does not reach it.
   *
   * @param {string} swarmId
   * @param {string} name
   */
  async retireMember(swarmId, name) {
    const member = await this.store.getMember(swarmId, name)
    if (!member) throw new SwarmError('NO_MEMBER', `no member named '${name}'`)
    await this.store.clearWait(swarmId, name)
    const retiredAt = Date.now()
    const updated = await this.store.updateMember(swarmId, name, current => ({
      ...current,
      retiredAt,
    }))
    await this.event(swarmId, { type: 'member.retire', member: name, actor: ROOT_AGENT_NAME, state: 'retired' })
    this.publish(swarmId)
    return { member: updated }
  }

  /**
   * Kill a member: stop its running turn, then mark it dead in the roster.
   *
   * Interrupt first, mark second: if the store write fails after a successful
   * stop, the member is stopped and merely still shown as alive, which is the
   * safe direction.
   *
   * @returns {Promise<{member: object, interrupt: 'sent'|'no-session'|'failed'|'unavailable'}>}
   */
  async killMember(swarmId, name) {
    const member = await this.store.getMember(swarmId, name)
    if (!member) throw new SwarmError('NO_MEMBER', `no member named '${name}'`)

    const interrupt = await this.interruptMember(swarmId, member)

    await this.store.clearWait(swarmId, name)
    const updated = await this.store.updateMember(swarmId, name, current => ({
      ...current,
      killed: true,
    }))
    await this.event(swarmId, { type: 'member.kill', member: name, actor: ROOT_AGENT_NAME, state: 'killed' })
    this.publish(swarmId)
    return { member: updated, interrupt }
  }

  /**
   * Ask DSH to stop one member's current execution. Never throws.
   * @returns {Promise<'sent'|'no-session'|'failed'|'unavailable'>}
   */
  async interruptMember(swarmId, member) {
    const subagents = this.ctx.subagents
    if (!subagents || typeof subagents.interrupt !== 'function') return 'unavailable'
    if (member.sessionId == null) return 'no-session'
    const root = this.rootAgentFor(swarmId)
    if (!root) return 'failed'
    try {
      // DSH 0.3 authority contract: { kind: 'ancestor', agent } or { kind: 'user' }.
      // Passing a bare Agent works only by accident (it is treated as 'parent'),
      // and fails the ancestor authorization check on a stricter host.
      await subagents.interrupt(member.sessionId, { kind: 'ancestor', agent: root })
      return 'sent'
    } catch {
      return 'failed'
    }
  }

  /**
   * Lazily bind roster members to their subagent sessions.
   *
   * Idempotent: members that already have a `sessionId` are skipped, and a
   * failure of `listDescendants` is swallowed so the swarm degrades instead of
   * breaking posting. Only `continuable` children bind: `sendMessage` cannot
   * reach a one-shot subagent.
   *
   * @returns {Promise<string[]>} names bound in this pass
   */
  async bindSessionIds(swarmId) {
    const members = await this.store.listMembers(swarmId)
    const missing = members.filter(member => !member.killed && member.sessionId == null)
    if (missing.length === 0) return []
    if (!this.ctx.subagents || typeof this.ctx.subagents.listDescendants !== 'function') return []

    let descendants
    try {
      descendants = await this.ctx.subagents.listDescendants(swarmId)
    } catch {
      return []
    }

    const byPath = new Map()
    for (const entry of descendants) {
      if (entry.kind === 'child' && entry.mode === 'continuable') byPath.set(entry.path, entry.id)
    }

    const bound = []
    for (const member of missing) {
      const sessionId = byPath.get(member.name)
      if (sessionId === undefined) continue
      await this.store.updateMember(swarmId, member.name, current => ({ ...current, sessionId }))
      bound.push(member.name)
    }
    return bound
  }

  // ── threads + tasks ─────────────────────────────────────────────────────

  /**
   * Create or update a thread. State is recomputed from its tasks, never
   * trusted from the caller.
   * @param {string} swarmId
   * @param {{id: string, title?: string, description?: string, actor?: string}} options
   */
  async createThread(swarmId, { id, title, description, actor = ROOT_AGENT_NAME }) {
    await this.store.ensureSwarm(swarmId)
    if (typeof id !== 'string' || id === '') throw new SwarmError('INVALID_ARGS', 'thread id is required')
    checkLength(id, 'id', LIMITS.id)
    const existing = await this.store.getThread(swarmId, id)
    if (existing) throw new SwarmError('THREAD_EXISTS', `thread '${id}' already exists`)
    const thread = await this.store.putThread(swarmId, {
      id,
      title: title ?? id,
      ...(description === undefined ? {} : { description }),
      state: 'moving',
      taskIds: [],
      updatedAt: Date.now(),
    })
    await this.event(swarmId, { type: 'thread.create', threadId: id, actor, state: 'moving' })
    this.publish(swarmId)
    return normalizeThread(thread)
  }

  /** Update a thread's title/description, then recompute its state. */
  async updateThread(swarmId, { id, title, description, actor = ROOT_AGENT_NAME }) {
    checkLength(id, 'id', LIMITS.id)
    const existing = await this.store.getThread(swarmId, id)
    if (!existing) throw new SwarmError('NO_THREAD', `no thread '${id}'`)
    const tasks = typeof this.store.listTasks === 'function' ? await this.store.listTasks(swarmId) : []
    const own = tasks.filter(task => task.threadId === id)
    const thread = await this.store.putThread(swarmId, {
      ...existing,
      ...(title === undefined ? {} : { title }),
      ...(description === undefined ? {} : { description }),
      taskIds: own.map(task => task.id),
      state: threadStateFrom(own),
      updatedAt: Date.now(),
    })
    await this.event(swarmId, { type: 'thread.update', threadId: id, actor, state: thread.state })
    this.publish(swarmId)
    return normalizeThread(thread)
  }

  /**
   * Recompute a thread's `taskIds` + `state` from the tasks on disk.
   * @returns {Promise<object|undefined>} the updated thread
   */
  async recomputeThread(swarmId, threadId, actor = ROOT_AGENT_NAME) {
    const thread = await this.store.getThread(swarmId, threadId)
    if (!thread) return undefined
    const tasks = typeof this.store.listTasks === 'function' ? await this.store.listTasks(swarmId) : []
    const own = tasks.filter(task => task.threadId === threadId)
    const state = threadStateFrom(own)
    const existingIds = Array.isArray(thread.taskIds) ? thread.taskIds : []
    const sameIds = own.length === existingIds.length && own.every((task, index) => task.id === existingIds[index])
    if (state === thread.state && sameIds) return normalizeThread(thread)
    const stored = await this.store.putThread(swarmId, {
      ...thread,
      taskIds: own.map(task => task.id),
      state,
      updatedAt: Date.now(),
    })
    if (state !== thread.state) {
      // Replay derives thread state from thread.* events, not from the task
      // events; without this record a thread that closes because its last task
      // finished would replay as still moving.
      await this.event(swarmId, { type: 'thread.update', threadId, actor, state })
    }
    return normalizeThread(stored)
  }

  /** Create a task inside a thread. */
  async createTask(swarmId, {
    id,
    title,
    thread,
    owner,
    state = 'queued',
    detail,
    done,
    total,
    actor = ROOT_AGENT_NAME,
  }) {
    await this.store.ensureSwarm(swarmId)
    if (typeof id !== 'string' || id === '') throw new SwarmError('INVALID_ARGS', 'task id is required')
    checkLength(id, 'id', LIMITS.id)
    if (typeof title !== 'string' || title === '') throw new SwarmError('INVALID_ARGS', 'task title is required')
    if (typeof thread !== 'string' || thread === '') throw new SwarmError('INVALID_ARGS', 'task thread is required')
    checkLength(thread, 'thread', LIMITS.id)
    const parent = await this.store.getThread(swarmId, thread)
    if (!parent) throw new SwarmError('NO_THREAD', `no thread '${thread}'`)
    const existing = await this.store.getTask(swarmId, id)
    if (existing) throw new SwarmError('TASK_EXISTS', `task '${id}' already exists`)
    if (!TASK_STATES.has(state)) throw new SwarmError('INVALID_ARGS', `unknown task state '${state}'`)
    if (Number.isFinite(done) && done < 0) throw new SwarmError('INVALID_ARGS', 'done must be a non-negative integer')
    if (Number.isFinite(total) && total < 0) throw new SwarmError('INVALID_ARGS', 'total must be a non-negative integer')

    const task = await this.store.putTask(swarmId, {
      id,
      title,
      threadId: thread,
      ...(owner === undefined ? {} : { owner }),
      state,
      ...(detail === undefined ? {} : { detail }),
      ...(done === undefined ? {} : { done }),
      ...(total === undefined ? {} : { total }),
      updatedAt: Date.now(),
    })
    await this.event(swarmId, { type: 'task.create', taskId: id, threadId: thread, actor, state })
    await this.recomputeThread(swarmId, thread, actor)
    this.publish(swarmId)
    return normalizeTask(task)
  }

  /**
   * Update a task, then recompute its thread's state (CONTRACT §5).
   *
   * The recomputation is the point: a thread is `done` only when all its tasks
   * are, and `waiting` as soon as one is — so moving a single task must move
   * the thread without a second tool call from the coordinator.
   */
  async updateTask(swarmId, {
    id,
    title,
    thread,
    owner,
    state,
    detail,
    done,
    total,
    actor = ROOT_AGENT_NAME,
  }) {
    checkLength(id, 'id', LIMITS.id)
    const existing = await this.store.getTask(swarmId, id)
    if (!existing) throw new SwarmError('NO_TASK', `no task '${id}'`)
    if (state !== undefined && !TASK_STATES.has(state)) {
      throw new SwarmError('INVALID_ARGS', `unknown task state '${state}'`)
    }
    if (Number.isFinite(done) && done < 0) throw new SwarmError('INVALID_ARGS', 'done must be a non-negative integer')
    if (Number.isFinite(total) && total < 0) throw new SwarmError('INVALID_ARGS', 'total must be a non-negative integer')
    const threadId = thread ?? existing.threadId
    checkLength(threadId, 'thread', LIMITS.id)
    if (threadId !== existing.threadId) {
      const parent = await this.store.getThread(swarmId, threadId)
      if (!parent) throw new SwarmError('NO_THREAD', `no thread '${threadId}'`)
    }
    const task = await this.store.putTask(swarmId, {
      ...existing,
      ...(title === undefined ? {} : { title }),
      threadId,
      ...(owner === undefined ? {} : { owner }),
      ...(state === undefined ? {} : { state }),
      ...(detail === undefined ? {} : { detail }),
      ...(done === undefined ? {} : { done }),
      ...(total === undefined ? {} : { total }),
      updatedAt: Date.now(),
    })
    await this.event(swarmId, {
      type: 'task.update',
      taskId: id,
      threadId,
      actor,
      ...(state === undefined ? {} : { state }),
    })
    await this.recomputeThread(swarmId, threadId, actor)
    if (threadId !== existing.threadId) await this.recomputeThread(swarmId, existing.threadId, actor)
    this.publish(swarmId)
    return normalizeTask(task)
  }

  // ── board ───────────────────────────────────────────────────────────────

  /**
   * Append one post and wake the members it names.
   * @returns {Promise<{ post: object, woken: string[], unresolved: string[], undelivered: string[], duplicate: boolean, groups: string[] }>}
   */
  async post(swarmId, { author, text, kind = 'post', requestId, taskId, threadId, attachments }) {
    await this.store.ensureSwarm(swarmId)

    if (typeof text !== 'string' || text.trim() === '') {
      throw new SwarmError('EMPTY_POST', 'post text must not be empty')
    }
    if (text.length > this.config.maxPostChars) {
      throw new SwarmError(
        'POST_TOO_LONG',
        `post is ${text.length} chars; limit is ${this.config.maxPostChars}`,
      )
    }
    if (!POST_KINDS.has(kind)) throw new SwarmError('INVALID_ARGS', `unknown post kind '${kind}'`)
    if (taskId !== undefined && typeof taskId !== 'string') throw new SwarmError('INVALID_ARGS', 'taskId must be a string')
    if (threadId !== undefined && typeof threadId !== 'string') throw new SwarmError('INVALID_ARGS', 'threadId must be a string')
    if (requestId !== undefined && typeof requestId !== 'string') throw new SwarmError('INVALID_ARGS', 'requestId must be a string')
    checkLength(taskId, 'task_id', LIMITS.id)
    checkLength(threadId, 'thread_id', LIMITS.id)
    checkLength(requestId, 'request_id', LIMITS.requestId)
    let cleanAttachments
    if (attachments !== undefined) {
      if (!Array.isArray(attachments)) throw new SwarmError('INVALID_ARGS', 'attachments must be an array of {name, path}')
      if (attachments.length > LIMITS.attachments) {
        throw new SwarmError('INVALID_ARGS', `too many attachments (${attachments.length}); limit is ${LIMITS.attachments}`)
      }
      cleanAttachments = attachments.map((item, index) => {
        if (!item || typeof item !== 'object' || Array.isArray(item) || typeof item.name !== 'string' || typeof item.path !== 'string') {
          throw new SwarmError('INVALID_ARGS', `attachments[${index}] must be {name: string, path: string}`)
        }
        checkLength(item.name, `attachments[${index}].name`, LIMITS.attachmentName)
        checkLength(item.path, `attachments[${index}].path`, LIMITS.attachmentPath)
        return { name: item.name, path: item.path }
      })
    }

    const existing = await this.store.findPostByRequestId(swarmId, requestId)
    if (existing) {
      return { post: existing, woken: [], unresolved: [], undelivered: [], duplicate: true, groups: [] }
    }

    // Reconcile roster rows with the live subagent tree before delivery.
    await this.bindSessionIds(swarmId)

    const members = await this.store.listMembers(swarmId)
    const addressable = members.filter(member => !member.killed && member.retiredAt == null && !isBookkeeping(member))
    const raw = parseMentions(text)
    const { resolved, unresolved, groups } = resolveTargets(raw, addressable)
    const allNamed = raw.includes('all')

    const payload = {
      author,
      text,
      time: Date.now(),
      kind,
      mentions: resolved,
      ...(taskId === undefined ? {} : { taskId }),
      ...(threadId === undefined ? {} : { threadId }),
      ...(cleanAttachments === undefined ? {} : { attachments: cleanAttachments }),
      requestId,
    }
    const appended = typeof this.store.appendPostOnce === 'function'
      ? await this.store.appendPostOnce(swarmId, payload)
      : { post: await this.store.appendPost(swarmId, payload), duplicate: false }
    if (appended.duplicate) {
      // A concurrent call with the same requestId won the lock: return its
      // post and do not emit a second event, wake, or author-cursor update.
      return { post: appended.post, woken: [], unresolved: [], undelivered: [], duplicate: true, groups: [] }
    }
    const post = appended.post

    // Advance the author's own cursor so it does not re-read its own post.
    // A cursor bookkeeping failure must not fail a post that is already stored.
    if (members.some(member => member.name === author)) {
      try {
        await this.store.updateMember(swarmId, author, current => ({
          ...current,
          lastReadSeq: Math.max(Number.isInteger(current.lastReadSeq) ? current.lastReadSeq : 0, post.seq),
        }))
      } catch {
        // The post landed; the unread cursor is a minor UI state.
      }
    }

    await this.event(swarmId, { type: 'post', postSeq: post.seq, actor: author })
    this.lastActivity.set(swarmId, post.time)
    this.alerted.delete(swarmId)
    this.emitPost(swarmId, post.seq)

    const woken = []
    const undelivered = []
    for (const member of addressable) {
      if (member.name === author) continue
      if (!shouldWake(member, post, allNamed, groups)) continue
      const outcome = await this.deliver(swarmId, member, post)
      if (outcome === 'sent') woken.push(member.name)
      else if (outcome === 'failed') undelivered.push(member.name)
    }

    return { post, woken, unresolved, undelivered, duplicate: false, groups }
  }

  /**
   * Deliver one post into a member's inbox through the subagent tree.
   *
   * `sent` the inbox accepted it; `skipped` this seq was already delivered;
   * `failed` it will not reach the member (no session bound, no live root, or
   * delivery threw). An unbound member counts as failed, not skipped: a named
   * member nobody delivered to is the silent failure this field exposes.
   * @returns {Promise<'sent' | 'skipped' | 'failed'>}
   */
  async deliver(swarmId, member, post) {
    if (member.lastNotifiedSeq >= post.seq) return 'skipped'
    if (!member.sessionId) return 'failed'
    const root = this.rootAgentFor(swarmId)
    if (!root) return 'failed'

    const tag = hasDoneTag(post.text) ? ' [done]' : hasStallTag(post.text) ? ' [stall]' : ''
    const body = `@${member.name} board post #${post.seq} from ${post.author}${tag}\n\n${post.text}`

    try {
      await this.ctx.subagents.sendMessage(
        root,
        member.sessionId,
        [{ type: 'text', text: body }],
        { signal: AbortSignal.timeout(15_000) },
      )
    } catch {
      return 'failed'
    }
    try {
      await this.store.updateMember(swarmId, member.name, current => ({
        ...current,
        lastNotifiedSeq: Math.max(Number.isInteger(current.lastNotifiedSeq) ? current.lastNotifiedSeq : 0, post.seq),
      }))
    } catch {
      // Delivery already succeeded; worst case the member sees this post twice.
    }
    return 'sent'
  }

  /** The live Agent that owns this swarm's subagent tree. */
  rootAgentFor(swarmId) {
    if (!this.ctx.agents || typeof this.ctx.agents.list !== 'function') return undefined
    for (const agent of this.ctx.agents.list()) {
      if (agent.id === swarmId) return agent
    }
    return undefined
  }

  /** Read a board page and advance the reader's cursor, with v2 filters. */
  async read(swarmId, reader, since = 0, limit = 50, filters = {}) {
    if (!Number.isInteger(since) || since < 0) throw new SwarmError('INVALID_ARGS', 'since must be a non-negative integer')
    if (!Number.isInteger(limit) || limit < 0) throw new SwarmError('INVALID_ARGS', 'limit must be a non-negative integer')
    const board = await this.store.readBoard(swarmId)
    let latestSeq = 0
    for (const post of board) {
      if (Number.isInteger(post?.seq) && post.seq > latestSeq) latestSeq = post.seq
    }
    let rows = board.filter(post => Number.isInteger(post?.seq) && post.seq > since)
    if (typeof filters.member === 'string' && filters.member !== '') {
      const who = filters.member
      rows = rows.filter(post => post.author === who || (Array.isArray(post.mentions) && post.mentions.includes(who)))
    }
    if (typeof filters.thread === 'string' && filters.thread !== '') {
      rows = rows.filter(post => post.threadId === filters.thread)
    }
    if (typeof filters.task === 'string' && filters.task !== '') {
      rows = rows.filter(post => post.taskId === filters.task)
    }
    if (typeof filters.kind === 'string' && filters.kind !== '') {
      rows = rows.filter(post => post.kind === filters.kind)
    }
    const effectiveLimit = Math.min(limit, READ_PAGE_LIMIT)
    const truncated = rows.length > effectiveLimit
    const posts = truncated ? rows.slice(0, effectiveLimit) : rows

    const member = await this.store.getMember(swarmId, reader)
    if (member && posts.length > 0) {
      const highest = posts[posts.length - 1].seq
      try {
        await this.store.updateMember(swarmId, reader, current => ({
          ...current,
          lastReadSeq: Math.max(Number.isInteger(current.lastReadSeq) ? current.lastReadSeq : 0, highest),
        }))
      } catch {
        // A read must still return the posts when the cursor write fails.
      }
    }
    return {
      latestSeq,
      truncated,
      posts: posts.map(post => ({
        seq: safeInt(post.seq),
        author: typeof post.author === 'string' ? post.author : '',
        text: typeof post.text === 'string' ? post.text : '',
        time: safeInt(post.time),
        kind: typeof post.kind === 'string' ? post.kind : 'post',
        mentions: Array.isArray(post.mentions) ? post.mentions.filter(name => typeof name === 'string') : [],
        ...(typeof post.taskId === 'string' ? { taskId: post.taskId } : {}),
        ...(typeof post.threadId === 'string' ? { threadId: post.threadId } : {}),
        ...(Array.isArray(post.attachments)
          ? {
              attachments: post.attachments
                .filter(item => item && typeof item === 'object' && typeof item.name === 'string' && typeof item.path === 'string')
                .map(item => ({ name: item.name, path: item.path })),
            }
          : {}),
        ...(typeof post.requestId === 'string' ? { requestId: post.requestId } : {}),
      })),
    }
  }

  /**
   * Park until a post newer than `since` arrives, or the timeout expires.
   * Registers a wait handle and resolves from the post listener, with one timer
   * for the deadline. It never polls the board.
   * @returns {Promise<{ reason: 'post' | 'timeout' | 'aborted', seq: number }>}
   */
  async wait(swarmId, member, since, timeoutMs, signal) {
    const board = await this.store.readPosts(swarmId, 0, 1)
    if (board.latestSeq > since) {
      return { reason: 'post', seq: safeInt(board.latestSeq) }
    }
    if (signal?.aborted) return { reason: 'aborted', seq: safeInt(since) }

    await this.store.putWait(swarmId, { member, since, parkedAt: Date.now() })

    return new Promise(resolve => {
      let settled = false
      let unsubscribe = () => {}
      /** @type {ReturnType<typeof setTimeout>|undefined} */
      let timer
      const finish = (reason, seq) => {
        if (settled) return
        settled = true
        unsubscribe()
        if (timer) clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
        this.store.clearWait(swarmId, member)
          .catch(() => {})
          .finally(() => resolve({ reason, seq: safeInt(seq) }))
      }

      // Register the listener BEFORE re-checking the board. The pre-putWait
      // check above can race with a post that lands while the wait handle is
      // being persisted; without this re-check that post's event fires to no
      // listener and the waiter sleeps until timeout.
      unsubscribe = this.onPost(swarmId, seq => {
        if (seq > since) finish('post', seq)
      })

      timer = setTimeout(() => finish('timeout', since), timeoutMs)

      const onAbort = () => finish('aborted', since)
      if (signal) {
        if (signal.aborted) {
          finish('aborted', since)
          return
        }
        signal.addEventListener('abort', onAbort, { once: true })
      }
      this.store.readPosts(swarmId, 0, 1).then(page => {
        if (page.latestSeq > since) finish('post', page.latestSeq)
      }).catch(() => {})
    })
  }

  // ── stall monitor ───────────────────────────────────────────────────────

  /** Effective stall window for one swarm (per-swarm override, config default, built-in). */
  monitorStallMs(swarmId) {
    const override = this.stallMsBySwarm.get(swarmId)
    if (Number.isFinite(override) && override > 0) return override
    const fallback = this.config?.stallMs
    return Number.isFinite(fallback) && fallback > 0 ? fallback : DEFAULT_STALL_MS
  }

  /** Sweep interval: fast enough for the shortest configured window, capped at 30 s. */
  monitorIntervalMs() {
    const windows = [this.config?.stallMs, ...this.stallMsBySwarm.values()].filter(value => Number.isFinite(value) && value > 0)
    const shortest = windows.length > 0 ? Math.min(...windows) : DEFAULT_STALL_MS
    return Math.max(50, Math.min(shortest, 30_000))
  }

  /** Re-arm the timer after a per-swarm window changed while the monitor runs. */
  refreshMonitorInterval() {
    if (!this.monitorTimer) return
    clearInterval(this.monitorTimer)
    this.monitorTimer = setInterval(() => {
      void this.checkStalls()
    }, this.monitorIntervalMs())
    if (typeof this.monitorTimer.unref === 'function') this.monitorTimer.unref()
  }

  /**
   * Watch live swarms for silence and post one system alert per stall window.
   *
   * CONTRACT §2.4: when `status === 'live'` and no post has arrived for
   * `stallMs`, append exactly one system post authored `monitor` naming the
   * coordinator. The `alerted` set is the "once per window" gate; any new post
   * clears it, which is what makes the next silence a new window.
   *
   * @returns {() => void} stop function
   */
  startMonitor() {
    if (this.monitorTimer) return () => this.stopMonitor()
    this.monitorTimer = setInterval(() => {
      void this.checkStalls()
    }, this.monitorIntervalMs())
    if (typeof this.monitorTimer.unref === 'function') this.monitorTimer.unref()
    return () => this.stopMonitor()
  }

  /** One stall sweep across every known swarm. Never throws. */
  async checkStalls() {
    if (this.disposed || this.stallChecking) return
    this.stallChecking = true
    try {
      let swarms = []
      try {
        swarms = await this.store.listSwarms()
      } catch {
        return
      }
      if (this.disposed) return
      const now = Date.now()
      for (const swarm of swarms) {
        if (this.disposed) return
        if (swarm?.status !== 'live') continue
        const swarmId = swarm.swarmId
        const stallMs = this.monitorStallMs(swarmId)
        let last = this.lastActivity.get(swarmId)
        if (!Number.isFinite(last)) {
          // A fresh runtime (host restart) has no in-memory activity yet. Use
          // the newest board post, not just meta.updatedAt: posts do not touch
          // meta, and alerting a swarm with a one-minute-old post would be a
          // false stall on every restart.
          let board = []
          try {
            board = await this.store.readBoard(swarmId)
          } catch {
            board = []
          }
          let boardLast = 0
          for (const post of board) {
            if (Number.isFinite(post?.time) && post.time > boardLast) boardLast = post.time
          }
          last = Math.max(
            boardLast,
            Number.isFinite(swarm.updatedAt) ? swarm.updatedAt : 0,
            Number.isFinite(swarm.createdAt) ? swarm.createdAt : 0,
          )
          this.lastActivity.set(swarmId, last)
        }
        // A running member is activity, not silence: never alert over a turn
        // that is still working.
        let active = false
        try {
          const members = await this.store.listMembers(swarmId)
          const { live } = await this.liveTree(swarmId)
          active = members.some(member =>
            !member.killed
            && member.retiredAt == null
            && !isBookkeeping(member)
            && live.get(member.name)?.active === true)
        } catch {
          active = false
        }
        if (active) {
          this.lastActivity.set(swarmId, now)
          this.alerted.delete(swarmId)
          continue
        }
        if (now - last < stallMs) continue
        if (this.alerted.has(swarmId)) continue
        this.alerted.add(swarmId)
        const text = `@${ROOT_AGENT_NAME} the swarm has been silent for ${Math.round(stallMs / 60000)} minutes. `
          + `You are the coordinator and this swarm's stall monitor: check the board, judge what is holding the turn, `
          + `and either reassign it or post the blocker with [stall] naming the exact error.`
        try {
          await this.post(swarmId, { author: 'monitor', text, kind: 'system' })
        } catch {
          // Let the next sweep retry instead of suppressing alerts forever.
          this.alerted.delete(swarmId)
        }
      }
    } finally {
      this.stallChecking = false
    }
  }

  stopMonitor() {
    if (this.monitorTimer) {
      clearInterval(this.monitorTimer)
      this.monitorTimer = undefined
    }
  }

  /** Stop every timer and drop every listener. */
  dispose() {
    this.disposed = true
    this.stopMonitor()
    this.subscribers.clear()
    this.listeners.clear()
    this.lastActivity.clear()
    this.alerted.clear()
    this.stallMsBySwarm.clear()
  }

  // ── fork inheritance ────────────────────────────────────────────────────

  /**
   * Inherit the parent swarm's board when this Session is a fork.
   *
   * DSH's "branch session" mints a new Session id, and the swarm id *is* the
   * root Session id — so a fork silently becomes a brand-new empty swarm. The
   * decided semantics are "derived swarm": at fork time the parent's posts up to
   * the cut are copied in, the roster is not.
   *
   * The parent is recovered from evidence inside the inherited event prefix:
   * `job/*` events carry `data.owner`; failing that, any tool result quoting
   * `swarmId: session-…`. Both passes take the most frequent candidate, because
   * a single stray hit must not decide lineage.
   *
   * Idempotent and never throws.
   * @returns {Promise<{ inherited: boolean, from?: string, posts?: number, atSeq?: number, reason?: string }>}
   */
  async inheritFromFork(swarmId) {
    const running = this.inheriting.get(swarmId)
    if (running) return running
    const run = this.inheritFromForkOnce(swarmId)
    this.inheriting.set(swarmId, run)
    try {
      return await run
    } finally {
      this.inheriting.delete(swarmId)
    }
  }

  /** The body of one inheritance run. */
  async inheritFromForkOnce(swarmId) {
    try {
      const meta = await this.store.getSwarm(swarmId)
      if (meta?.inheritedFrom) return { inherited: false, reason: 'already-inherited' }

      const agent = this.rootAgentFor(swarmId)
      const session = agent?.session
      if (!session || typeof session.snapshotEvents !== 'function') {
        return { inherited: false, reason: 'no-parent-swarm' }
      }
      if (session.header?.isSeeded !== true) {
        return { inherited: false, reason: 'not-a-fork' }
      }
      const cut = session.inheritedEventCount
      if (!Number.isSafeInteger(cut) || cut <= 0) {
        return { inherited: false, reason: 'no-fork-cut' }
      }
      const prefix = session.snapshotEvents().slice(0, cut)
      if (prefix.length === 0) {
        return { inherited: false, reason: 'no-fork-cut' }
      }
      const parentSwarmId = this.parentSwarmFromPrefix(prefix)
      if (!parentSwarmId) return { inherited: false, reason: 'no-parent-swarm' }

      const parent = await this.store.getSwarm(parentSwarmId)
      if (!parent) return { inherited: false, reason: 'no-parent-swarm' }

      const atSeq = cut - 1
      const atTime = prefix[prefix.length - 1]?.time
      if (!Number.isFinite(atTime)) return { inherited: false, reason: 'no-fork-cut' }

      const board = await this.store.readBoard(parentSwarmId)
      const kept = board
        .filter(post => Number.isFinite(post?.time) && post.time <= atTime)
        .sort((a, b) => a.seq - b.seq)

      const result = await this.store.importPosts(swarmId, kept)
      const copied = Number.isInteger(result?.copied) ? result.copied : 0
      if (result?.reason === 'board-not-empty') {
        await this.store.setInheritedFrom(swarmId, {
          swarmId: parentSwarmId,
          atSeq,
          atTime,
          posts: copied,
          reason: result.reason,
        })
        return { inherited: false, reason: 'board-not-empty' }
      }

      await this.store.setInheritedFrom(swarmId, {
        swarmId: parentSwarmId,
        atSeq,
        atTime,
        posts: copied,
        reason: result?.reason ?? 'imported',
      })
      this.publish(swarmId)
      return { inherited: true, from: parentSwarmId, posts: copied, atSeq }
    } catch (error) {
      return { inherited: false, reason: 'error: ' + messageOf(error) }
    }
  }

  /**
   * Find the parent swarm id inside a fork's inherited event prefix.
   *
   * Two independent signals, strongest first, each resolved by frequency:
   * `job/*` events carry `data.owner` (dense trail); otherwise a `tool/result`
   * quoting `swarmId: session-…` (weaker: it can quote another swarm).
   * @returns {string | undefined}
   */
  parentSwarmFromPrefix(prefix) {
    const SESSION_ID = /^session-[0-9a-f-]{36}$/

    const ownerCounts = new Map()
    for (const event of prefix) {
      if (event?.type !== 'job/registered' && event?.type !== 'job/settled') continue
      const owner = event.data?.owner
      if (typeof owner !== 'string' || !SESSION_ID.test(owner)) continue
      ownerCounts.set(owner, (ownerCounts.get(owner) ?? 0) + 1)
    }
    const byOwner = mostFrequent(ownerCounts)
    if (byOwner) return byOwner

    const QUOTED = /swarmId["\\: ]+?(session-[0-9a-f-]{36})/g
    const quotedCounts = new Map()
    for (const event of prefix) {
      if (event?.type !== 'tool/result') continue
      let json
      try {
        json = JSON.stringify(event.data)
      } catch {
        continue
      }
      if (typeof json !== 'string') continue
      for (const match of json.matchAll(QUOTED)) {
        const id = match[1]
        if (!SESSION_ID.test(id)) continue
        quotedCounts.set(id, (quotedCounts.get(id) ?? 0) + 1)
      }
    }
    return mostFrequent(quotedCounts)
  }
}
