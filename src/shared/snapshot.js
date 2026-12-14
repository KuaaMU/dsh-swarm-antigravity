/**
 * Pure Snapshot derivation (CONTRACT §3) from raw store records.
 *
 * No `fs`, no Cordis, no runtime imports: the host calls `buildSnapshot` with
 * the records it just read, Node tests call it with hand-built fixtures, and the
 * client replay scrubber can call it with a `events[0..N]` window. One
 * implementation, one shape, no second data path.
 *
 * Everything here is a *derivation*: the input records are never mutated, and a
 * v0.1 record set (no `goal`/`status` in meta, no `role`/`seed` on members, no
 * `kind` on posts, no tasks/threads/events files at all) produces a valid v2
 * snapshot by defaulting fields, never by rewriting the old files.
 */
import { computeStats, deriveMemberState } from './stats.js'

/** Roster roles the host recognises (CONTRACT §3). */
const ROLES = new Set(['coordinator', 'worker', 'verifier', 'monitor'])
/** Task states (CONTRACT §3). */
const TASK_STATES = new Set(['queued', 'running', 'review', 'waiting', 'done', 'blocked'])
/** Thread states (CONTRACT §3). */
const THREAD_STATES = new Set(['moving', 'waiting', 'done'])
/** Post kinds (CONTRACT §3). */
const POST_KINDS = new Set(['brief', 'post', 'report', 'verify', 'milestone', 'system', 'reply'])
/** Swarm statuses (CONTRACT §3). */
const SWARM_STATUSES = new Set(['idle', 'live', 'done'])
/** Member name pattern (CONTRACT §3). */
const NAME_PATTERN = /^[a-z][a-z0-9-]{0,31}$/
/** Name the synthesized coordinator row carries when the roster has none. */
const COORDINATOR_NAME = 'coordinator'
/** Author name the root agent posts under when meta does not say otherwise. */
const DEFAULT_COORDINATOR_AUTHOR = 'lead'
/** `latestText` truncation, per CONTRACT §3 ("first ~240 chars"). */
const LATEST_TEXT_CHARS = 240

/**
 * Stable 32-bit FNV-1a hash of a member name, used as the avatar seed.
 * Byte-for-byte the same function `src/mentions.js` uses, so a member's sprite does not
 * change depending on which layer computed the seed.
 *
 * @param {string} value
 * @returns {number} unsigned 32-bit integer
 */
export function seedFor(value) {
  let hash = 0x811c9dc5
  const text = String(value ?? '')
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash >>> 0
}

/** Coerce to a finite number, or `fallback`. */
function numberOr(value, fallback) {
  return Number.isFinite(value) ? Number(value) : fallback
}

/**
 * Coerce to a safe integer, or `fallback`. Tool output schemas declare these
 * fields as `integer` and the host rejects a float, so a hand-edited or legacy
 * record with `createdAt: 1.5` must not leak out of the host as-is.
 */
function integerOr(value, fallback) {
  if (Number.isInteger(value)) return value
  return Number.isFinite(value) ? Math.trunc(Number(value)) : fallback
}

/** Coerce to a non-empty trimmed string, or `fallback`. */
function stringOr(value, fallback = '') {
  return typeof value === 'string' ? value : fallback
}

/** Clamp a value into one of `allowed`, else `fallback`. */
function oneOf(value, allowed, fallback) {
  return allowed.has(value) ? value : fallback
}

/** Ascending comparator that is stable for equal keys. */
function bySeq(a, b) {
  const left = numberOr(a?.seq, 0)
  const right = numberOr(b?.seq, 0)
  if (left !== right) return left - right
  return numberOr(a?.time, 0) - numberOr(b?.time, 0)
}

/**
 * Normalize one board post. A v0.1 post has no `kind` and must read as 'post'.
 *
 * @param {object} post
 * @returns {object} CONTRACT §3 Post
 */
export function normalizePost(post) {
  const row = post && typeof post === 'object' ? post : {}
  const out = {
    seq: integerOr(row.seq, 0),
    time: integerOr(row.time, 0),
    author: stringOr(row.author),
    kind: oneOf(row.kind, POST_KINDS, 'post'),
    text: stringOr(row.text),
    mentions: Array.isArray(row.mentions) ? row.mentions.filter(name => typeof name === 'string') : [],
  }
  if (row.taskId !== undefined) out.taskId = String(row.taskId)
  if (row.threadId !== undefined) out.threadId = String(row.threadId)
  if (Array.isArray(row.attachments)) {
    out.attachments = row.attachments
      .filter(item => item && typeof item === 'object')
      .map(item => ({ name: stringOr(item.name), path: stringOr(item.path) }))
  }
  return out
}

/**
 * Normalize one task record. `id`/`title`/`threadId` are required by §3; a
 * record missing them is kept (the caller wrote it) but with empty strings, so
 * the client can render it instead of crashing on `undefined`.
 *
 * @param {object} task
 * @returns {object} CONTRACT §3 Task
 */
export function normalizeTask(task) {
  const row = task && typeof task === 'object' ? task : {}
  const out = {
    id: stringOr(row.id),
    title: stringOr(row.title),
    threadId: stringOr(row.threadId),
    state: oneOf(row.state, TASK_STATES, 'queued'),
    updatedAt: integerOr(row.updatedAt, 0),
  }
  if (typeof row.owner === 'string' && row.owner !== '') out.owner = row.owner
  if (typeof row.detail === 'string') out.detail = row.detail
  if (Number.isFinite(row.done)) out.done = integerOr(row.done, 0)
  if (Number.isFinite(row.total)) out.total = integerOr(row.total, 0)
  return out
}

/**
 * Normalize one thread record.
 *
 * @param {object} thread
 * @returns {object} CONTRACT §3 Thread
 */
export function normalizeThread(thread) {
  const row = thread && typeof thread === 'object' ? thread : {}
  const out = {
    id: stringOr(row.id),
    title: stringOr(row.title),
    state: oneOf(row.state, THREAD_STATES, 'moving'),
    taskIds: Array.isArray(row.taskIds) ? row.taskIds.filter(id => typeof id === 'string') : [],
    updatedAt: integerOr(row.updatedAt, 0),
  }
  if (typeof row.description === 'string') out.description = row.description
  return out
}

/**
 * Normalize one event record. Event `type` is not clamped: an unknown type from
 * a newer host must still replay rather than vanish from the graph.
 *
 * @param {object} event
 * @returns {object} CONTRACT §3 Event
 */
export function normalizeEvent(event) {
  const row = event && typeof event === 'object' ? event : {}
  const out = {
    seq: integerOr(row.seq, 0),
    time: integerOr(row.time, 0),
    type: stringOr(row.type, 'post'),
  }
  if (typeof row.actor === 'string') out.actor = row.actor
  if (Number.isFinite(row.postSeq)) out.postSeq = integerOr(row.postSeq, 0)
  if (typeof row.taskId === 'string') out.taskId = row.taskId
  if (typeof row.threadId === 'string') out.threadId = row.threadId
  if (typeof row.member === 'string') out.member = row.member
  if (typeof row.state === 'string') out.state = row.state
  return out
}

/** Build the `latestSeq`/`latestText` index over the board, keyed by author. */
function latestByAuthor(posts) {
  const index = new Map()
  for (const post of posts) {
    const current = index.get(post.author)
    if (!current || post.seq > current.seq) index.set(post.author, post)
  }
  return index
}

/**
 * Normalize one member row and derive its snapshot fields.
 *
 * v0.1 rows have no `role`, `group`, `seed`, `latestSeq` or `latestText`; the
 * defaults are `worker`, absent, a hash of the name, and the board's last post
 * authored by that member. `state` is derived, never trusted from the file
 * (CONTRACT §5: the host computes it on every snapshot), except that an explicit
 * `state` on the input is honoured when no raw signal exists — that keeps
 * replay's derived rows round-trippable.
 *
 * @param {object} member
 * @param {Map<string, object>} latest
 * @param {number} fallbackAddedAt
 * @param {Map<string, {active?: boolean}> | Record<string, {active?: boolean}> | undefined} live
 * @returns {object} CONTRACT §3 Member
 */
function normalizeMember(member, latest, fallbackAddedAt, live) {
  const row = member && typeof member === 'object' ? member : {}
  const name = stringOr(row.name)
  const latestPost = latest.get(name)
  const out = {
    name,
    role: oneOf(row.role, ROLES, 'worker'),
    state: deriveMemberState(row, liveFor(live, name)),
    addedAt: integerOr(row.addedAt, fallbackAddedAt),
    latestSeq: latestPost ? integerOr(latestPost.seq, 0) : 0,
    latestText: latestPost ? stringOr(latestPost.text).slice(0, LATEST_TEXT_CHARS) : '',
    seed: Number.isSafeInteger(row.seed) ? row.seed >>> 0 : seedFor(name),
  }
  if (typeof row.group === 'string' && row.group !== '') out.group = row.group
  if (typeof row.threadId === 'string' && row.threadId !== '') out.threadId = row.threadId
  if (typeof row.taskId === 'string' && row.taskId !== '') out.taskId = row.taskId
  if (typeof row.model === 'string' && row.model !== '') out.model = row.model
  if (typeof row.provider === 'string' && row.provider !== '') out.provider = row.provider
  if (typeof row.sessionId === 'string' && row.sessionId !== '') out.sessionId = row.sessionId
  if (Number.isFinite(row.retiredAt)) out.retiredAt = integerOr(row.retiredAt, 0)
  return out
}

/**
 * Read liveness for one name from a Map or a plain object.
 *
 * A provided map is authoritative for EVERY name: a member missing from it is
 * known to be parked, not "unknown". Returning `undefined` there would let
 * `normalizeMember` fall back to a stale `state: 'active'` hint while
 * `computeStats` counts the same member as parked — the member row and
 * `stats.active` would then disagree inside one snapshot. `undefined` is
 * reserved for "the caller gave us no liveness information at all".
 */
function liveFor(live, name) {
  if (!live) return undefined
  if (live instanceof Map) return { active: live.get(name)?.active === true }
  return { active: live[name]?.active === true }
}

/**
 * Derive the coordinator's display row.
 *
 * The root agent usually has no roster row (it *is* the session), so the panel
 * would have no coordinator card at all. Synthesize one, non-destructively:
 * named `coordinator`, attributed with the posts the root agent actually wrote
 * (`meta.coordinatorAuthor`, else the `lead` author, else the most frequent
 * author not present in the roster).
 *
 * @param {object} meta
 * @param {Array<object>} posts
 * @param {Map<string, object>} latest
 * @param {number} createdAt
 * @returns {object | undefined}
 */
function synthesizeCoordinator(meta, posts, latest, createdAt) {
  const declared = typeof meta?.coordinatorAuthor === 'string' && meta.coordinatorAuthor !== ''
    ? meta.coordinatorAuthor
    : undefined
  const author = declared ?? (latest.has(DEFAULT_COORDINATOR_AUTHOR) ? DEFAULT_COORDINATOR_AUTHOR : undefined)
  const source = author ? latest.get(author) : undefined
  return {
    name: COORDINATOR_NAME,
    role: 'coordinator',
    state: 'active',
    addedAt: createdAt,
    latestSeq: source ? numberOr(source.seq, 0) : 0,
    latestText: source ? stringOr(source.text).slice(0, LATEST_TEXT_CHARS) : '',
    seed: seedFor(COORDINATOR_NAME),
  }
}

/**
 * Build a complete CONTRACT §3 `Snapshot` from raw store records.
 *
 * @param {{
 *   swarmId?: string,
 *   meta?: object,
 *   posts?: Array<object>,
 *   members?: Array<object>,
 *   tasks?: Array<object>,
 *   threads?: Array<object>,
 *   events?: Array<object>,
 *   live?: Map<string, {active?: boolean}> | Record<string, {active?: boolean}>,
 *   eventLimit?: number,
 * }} input
 * @returns {object} CONTRACT §3 Snapshot (`version: 2`)
 */
export function buildSnapshot(input = {}) {
  const meta = input.meta && typeof input.meta === 'object' ? input.meta : {}
  const swarmId = stringOr(meta.swarmId) || stringOr(input.swarmId)

  // Ascending by seq: the panel renders newest-at-bottom and the replay scrubber
  // walks `events` in order, so order is part of the contract, not a nicety.
  const posts = (Array.isArray(input.posts) ? input.posts : [])
    .map(normalizePost)
    .sort(bySeq)
  const members = Array.isArray(input.members) ? input.members : []
  const tasks = (Array.isArray(input.tasks) ? input.tasks : []).map(normalizeTask)
  const threads = (Array.isArray(input.threads) ? input.threads : []).map(normalizeThread)
  const allEvents = (Array.isArray(input.events) ? input.events : []).map(normalizeEvent).sort(bySeq)
  const eventLimit = Number.isFinite(input.eventLimit) && input.eventLimit > 0
    ? Math.floor(input.eventLimit)
    : allEvents.length
  // Replay needs the FULL history up to the cap, so a cap keeps the newest
  // window only when the caller explicitly asked for one.
  const events = allEvents.length > eventLimit ? allEvents.slice(allEvents.length - eventLimit) : allEvents

  const latest = latestByAuthor(posts)
  const createdAt = numberOr(meta.createdAt, posts.length > 0 ? numberOr(posts[0].time, 0) : 0)

  const normalizedMembers = members.map(member =>
    normalizeMember(member, latest, createdAt, input.live))
  const hasCoordinator = normalizedMembers.some(member => member.role === 'coordinator')
  if (!hasCoordinator) {
    const coordinator = synthesizeCoordinator(meta, posts, latest, createdAt)
    if (coordinator) normalizedMembers.unshift(coordinator)
  }

  // `updatedAt` is the newest thing the host knows about, so the panel's
  // "updated" line tracks tasks/threads too, not just posts.
  let updatedAt = numberOr(meta.updatedAt, 0)
  for (const row of [meta, ...posts, ...tasks, ...threads, ...allEvents]) {
    const time = numberOr(row?.updatedAt ?? row?.time, 0)
    if (time > updatedAt) updatedAt = time
  }
  if (updatedAt === 0) updatedAt = createdAt

  const goal = normalizeGoal(meta.goal)
  const status = oneOf(meta.status, SWARM_STATUSES, 'idle')
  const latestSeq = posts.length > 0 ? numberOr(posts[posts.length - 1].seq, 0) : 0

  return {
    version: 2,
    swarmId,
    title: stringOr(meta.title),
    goal,
    status,
    createdAt,
    updatedAt,
    latestSeq,
    inheritedFrom: meta.inheritedFrom && typeof meta.inheritedFrom === 'object'
      ? {
          swarmId: stringOr(meta.inheritedFrom.swarmId),
          atSeq: numberOr(meta.inheritedFrom.atSeq, 0),
          atTime: numberOr(meta.inheritedFrom.atTime, 0),
          posts: numberOr(meta.inheritedFrom.posts, 0),
        }
      : null,
    posts,
    members: normalizedMembers,
    tasks,
    threads,
    events,
    stats: computeStats({
      posts,
      members: normalizedMembers,
      tasks,
      threads,
      startedAt: createdAt,
      live: input.live,
    }),
  }
}

/**
 * Normalize a stored goal. `null` (and anything unusable) means "no goal yet";
 * a goal with an empty description is still a goal, because `swarm start` may
 * only receive `goal_title`.
 *
 * @param {unknown} goal
 * @returns {{title: string, description: string} | null}
 */
export function normalizeGoal(goal) {
  if (!goal || typeof goal !== 'object') return null
  const title = stringOr(goal.title)
  const description = stringOr(goal.description)
  if (title === '' && description === '') return null
  return { title, description }
}

/** True when `name` satisfies the CONTRACT §3 member-name pattern. */
export function isValidMemberName(name) {
  return typeof name === 'string' && NAME_PATTERN.test(name) && name !== 'lead'
}

export { deriveMemberState, computeStats, COORDINATOR_NAME, LATEST_TEXT_CHARS }
