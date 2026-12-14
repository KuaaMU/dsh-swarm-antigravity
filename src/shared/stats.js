/**
 * Pure dashboard counters for one swarm (CONTRACT §3 `Stats`).
 *
 * No `fs`, no Cordis, no imports: the host snapshot builder, the client replay
 * scrubber and Node tests must all compute the same numbers from the same
 * records, so this is the single implementation.
 *
 * Membership rule (agreed with @runtime — the UI must show ONE number):
 *   stats.members = 1 (the coordinator) + active + standingBy
 *
 * - The coordinator is the root agent and is usually NOT a roster row, so it is
 *   counted implicitly. A roster that happens to carry an explicit
 *   `role: 'coordinator'` row is not counted a second time, and that row is
 *   excluded from the ACTIVE / STANDING BY / RETIRED buckets so the Members tab
 *   cannot show the same agent twice.
 * - Rows with `role: 'monitor'` are host bookkeeping (the stall monitor created
 *   by `swarm start`, CONTRACT §5) and are excluded from every bucket: the
 *   coordinator card already renders the monitor as its subtitle, so counting
 *   the row would grow a phantom member that never goes away.
 * - `retired` is reported separately and is NOT part of `members`, so
 *   `ACTIVE n / STANDING BY n / RETIRED n` never double-counts.
 * - `killed` rows are gone, not parked: they are excluded from every bucket.
 */

/** Every role the host may store on a roster row (CONTRACT §3). */
const ROLES = new Set(['coordinator', 'worker', 'verifier', 'monitor'])

/** True when a roster row is host bookkeeping rather than a visible member. */
function isMonitor(member) {
  return member?.role === 'monitor'
}

/** True when the row is the coordinator (implicit or explicit). */
function isCoordinator(member) {
  return member?.role === 'coordinator'
}

/**
 * True when a row belongs in the ACTIVE / STANDING BY / RETIRED groups.
 * Monitors and the coordinator are rendered elsewhere in the UI.
 */
function isVisible(member) {
  return Boolean(member) && !isMonitor(member) && !isCoordinator(member)
}

/**
 * Derive a member's state from raw roster fields plus liveness.
 *
 * Precedence is CONTRACT §5: killed > retired > (active if live) > standing_by.
 *
 * The three-way `live` argument is deliberate and load-bearing:
 * - `undefined` means "liveness is unknown" (a pure fixture, a replay window,
 *   a store row read without a subagent tree). A persisted `state` hint on the
 *   record is then honoured, which keeps an already-derived row round-trippable.
 * - `{active: true|false}` or a boolean means "liveness is KNOWN", and it wins
 *   over any stored hint. Honouring a stale `state: 'active'` here would report
 *   a parked worker as working, which is the exact bug the runtime's live map
 *   exists to prevent — the roster row is a cache, the subagent tree is truth.
 *
 * `killed` and `retired` are permanent and always win: a killed or retired
 * member must never be shown as active even if its session is still running.
 *
 * @param {{killed?: boolean, retiredAt?: number, state?: string}} member
 * @param {{active?: boolean} | boolean | undefined} live
 * @returns {'killed' | 'retired' | 'active' | 'standing_by'}
 */
export function deriveMemberState(member, live) {
  if (member?.killed === true || member?.state === 'killed') return 'killed'
  if (Number.isFinite(member?.retiredAt) || member?.state === 'retired') return 'retired'
  const known = typeof live === 'boolean' || (live && typeof live === 'object')
  if (known) {
    const active = typeof live === 'boolean' ? live : live.active === true
    return active ? 'active' : 'standing_by'
  }
  // Liveness unknown: fall back to whatever the record already says, else park.
  return member?.state === 'active' ? 'active' : 'standing_by'
}

/**
 * Compute the CONTRACT §3 `Stats` block.
 *
 * `posts` may be the board itself or just its length (a caller holding a capped
 * page passes the count it wants displayed). `waitingOn` aggregates tasks whose
 * state is `waiting` or `blocked` by owner name, descending by count and then
 * ascending by name so the order is stable across runs — the UI renders
 * "● 2 waiting on @verifier". Tasks with no owner are skipped: there is nobody
 * to wait on, and inventing a name would put a phantom chip in the Overview.
 *
 * @param {{
 *   posts?: Array<object> | number,
 *   members?: Array<object>,
 *   tasks?: Array<object>,
 *   threads?: Array<object>,
 *   startedAt?: number,
 *   live?: Map<string, {active?: boolean}> | Record<string, {active?: boolean}> | undefined,
 * }} input
 * @returns {{
 *   posts: number,
 *   members: number,
 *   active: number,
 *   standingBy: number,
 *   retired: number,
 *   tasksDone: number,
 *   tasksTotal: number,
 *   threadsOpen: number,
 *   waitingOn: Array<{name: string, count: number}>,
 *   startedAt: number,
 * }}
 */
export function computeStats(input = {}) {
  const posts = Array.isArray(input.posts)
    ? input.posts.length
    : Number.isFinite(input.posts) ? Number(input.posts) : 0
  const members = Array.isArray(input.members) ? input.members : []
  const tasks = Array.isArray(input.tasks) ? input.tasks : []
  const threads = Array.isArray(input.threads) ? input.threads : []
  const live = input.live

  /**
   * Liveness for one member, or `undefined` when the caller gave us no live map
   * at all. The distinction matters: `undefined` means "unknown" (honour the
   * stored hint), while `{active: false}` means "known to be parked". Returning
   * `false` for a missing map would silently demote every stored `active` row.
   */
  const isLive = (name) => {
    if (!live) return undefined
    if (live instanceof Map) return live.has(name) ? { active: live.get(name)?.active === true } : { active: false }
    return Object.prototype.hasOwnProperty.call(live, name)
      ? { active: live[name]?.active === true }
      : { active: false }
  }

  let active = 0
  let standingBy = 0
  let retired = 0

  for (const member of members) {
    if (!isVisible(member)) continue
    const state = deriveMemberState(member, isLive(member.name))
    if (state === 'active') active += 1
    else if (state === 'retired') retired += 1
    // 'killed' contributes to no bucket: the member is gone, not parked.
    else if (state === 'standing_by') standingBy += 1
  }

  let tasksDone = 0
  const waiting = new Map()
  for (const task of tasks) {
    if (!task) continue
    if (task.state === 'done') tasksDone += 1
    if (task.state === 'waiting' || task.state === 'blocked') {
      const owner = typeof task.owner === 'string' ? task.owner.trim() : ''
      if (owner === '') continue
      waiting.set(owner, (waiting.get(owner) ?? 0) + 1)
    }
  }

  const waitingOn = [...waiting.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))

  // "Open" = not done. A thread with no tasks still renders in the Threads
  // section, so it counts as open; `done` is the only closed state (§3).
  const threadsOpen = threads.filter(thread => thread?.state !== 'done').length

  return {
    posts,
    members: 1 + active + standingBy,
    active,
    standingBy,
    retired,
    tasksDone,
    tasksTotal: tasks.length,
    threadsOpen,
    waitingOn,
    startedAt: Number.isFinite(input.startedAt) ? Number(input.startedAt) : 0,
  }
}

/**
 * Recompute a thread's state from its tasks (CONTRACT §5 `swarm_task`):
 * `done` when every task is done, `waiting` when any task is waiting or
 * blocked, `moving` otherwise.
 *
 * Lives here rather than in the runtime so the store's verification, the
 * runtime's `updateTask`, and any test compute the same answer from the same
 * rule. An empty thread is `moving`: a thread with no tasks has not finished
 * anything, and calling it `done` would close it before its first task exists.
 *
 * @param {Array<{state?: string}>} tasks the tasks belonging to the thread
 * @returns {'moving' | 'waiting' | 'done'}
 */
export function deriveThreadState(tasks) {
  const list = Array.isArray(tasks) ? tasks : []
  if (list.length === 0) return 'moving'
  if (list.every(task => task?.state === 'done')) return 'done'
  if (list.some(task => task?.state === 'waiting' || task?.state === 'blocked')) return 'waiting'
  return 'moving'
}

/** Roles the host recognises, exported so tests can assert the vocabulary. */
export const MEMBER_ROLES = ROLES

export { isCoordinator, isMonitor, isVisible }
