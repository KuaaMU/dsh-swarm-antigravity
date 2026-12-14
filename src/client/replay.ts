/**
 * Replay — genuinely historical state derivation for the Graph tab.
 *
 * The panel's live snapshot is the host's *current* truth. Replay must not leak
 * it: scrubbing to step 10 has to show the swarm as it was after the tenth post,
 * so a member added at step 40 is absent at step 10 and a task finished at step
 * 60 still reads `running` at step 30.
 *
 * Everything here is pure (no React, no DOM) and is asserted directly by the
 * verifier's tests, which is why the derivation lives in its own module instead
 * of inside `graph.tsx`.
 *
 * Step model (matches CONTRACT §6.4's `74 of 75 · #74 at 8:53 AM`): a step is a
 * *board post*, not a raw event. The event log interleaves lifecycle events
 * (`member.add`, `task.update`, …) with one `post` event per post, so the
 * timeline is derived by applying every event up to the selected post's seq.
 * That keeps the counter honest (75 steps for 75 posts) while the graph still
 * reflects lifecycle changes that happened between posts.
 */
import type {
  Event,
  Member,
  Post,
  Snapshot,
  Task,
  Thread,
} from './types.ts'
import { clock, elapsed } from './theme.ts'
import { coordinator, coordinatorAuthor } from './format.ts'

export type PacingMode = 'even' | 'real'

/** A scrub step: the board post that defines it. */
export interface ReplayStep {
  /** 1-based step number. */
  step: number
  /** The `post` event at this step. */
  event: Event
  /** Board seq of the post (equal to `event.postSeq`). */
  postSeq: number
  time: number
}

/** Derived swarm state at one step. Never contains live-only information. */
export interface ReplayState {
  step: number
  total: number
  /** True when the step is the newest one (the panel's live view). */
  live: boolean
  /** The post event at this step (null when the board is empty). */
  event: Event | null
  time: number
  startedAt: number
  /** The board post "just sent" at this step. */
  post: Post | null
  /** Board posts up to and including this step. */
  posts: Post[]
  /** Roster as it existed at this step. */
  members: Member[]
  tasks: Task[]
  threads: Thread[]
  /** Posts in the recent window, oldest first — the blue arcs. */
  recent: Post[]
  /** Member names with a waiting/blocked task at this step — the yellow arrows. */
  waitingOn: string[]
  /** Members that authored a recent post. */
  senders: string[]
}

/** How long before the cutoff a post still counts as "active". */
const ACTIVE_WINDOW_MS = 12 * 60 * 1000

/**
 * How many recent posts contribute arcs.
 *
 * The reference draws four arcs, one per member the coordinator briefed in its
 * last sweep. Three posts was too tight — a couple of un-mentioned posts left
 * the graph with a single arc and the "Message just sent" legend unexplained.
 * Twelve posts over a bounded time window keeps the arcs to the genuinely
 * recent conversation without depending on how chatty the swarm is.
 */
const RECENT_WINDOW = 12

/** Posts older than this (relative to the step) never draw an arc. */
const RECENT_WINDOW_MS = 90 * 60 * 1000

/** Steps for a snapshot: one per board post, falling back to the posts array. */
export function replaySteps(events: Event[]): ReplayStep[] {
  const out: ReplayStep[] = []
  for (const event of events ?? []) {
    if (event.type !== 'post' || typeof event.postSeq !== 'number') continue
    out.push({
      step: out.length + 1,
      event,
      postSeq: event.postSeq,
      time: event.time,
    })
  }
  return out
}

/**
 * Steps for a whole snapshot.
 *
 * `events` is authoritative. Older hosts (v0.1) wrote no events at all, so a
 * snapshot whose event log has no `post` events still replays: each post becomes
 * a synthetic step, and state is derived from `addedAt`/`updatedAt` timestamps.
 */
export function stepsOf(snapshot: Snapshot): ReplayStep[] {
  const steps = replaySteps(snapshot.events)
  if (steps.length > 0) return steps
  return (snapshot.posts ?? []).map((post, index) => ({
    step: index + 1,
    event: {
      seq: index + 1,
      time: post.time,
      type: 'post',
      actor: post.author,
      postSeq: post.seq,
    },
    postSeq: post.seq,
    time: post.time,
  }))
}

/** The live step number (0 when the swarm has no posts yet). */
export function liveStep(snapshot: Snapshot): number {
  return stepsOf(snapshot).length
}

/** Clamp a requested step into `[0, total]`. */
export function clampStep(snapshot: Snapshot, step: number): number {
  const total = liveStep(snapshot)
  if (!Number.isFinite(step)) return total
  return Math.max(0, Math.min(total, Math.round(step)))
}

/**
 * Derive the swarm at `step`.
 *
 * Rules (each one is what makes replay historical rather than a re-skin of the
 * live snapshot):
 *   - roster: only members with a `member.add` at or before the cutoff exist;
 *     a member retired later is still active here; one retired earlier is not.
 *   - tasks/threads: state comes from the last `task.*`/`thread.*` event at or
 *     before the cutoff, never from the live record.
 *   - posts: everything up to the step's post seq.
 *   - at the final step the host's own member states are used, because "Live"
 *     means the host's truth, and the derivation is only a reconstruction.
 */
export function stateAt(snapshot: Snapshot, step: number): ReplayState {
  const steps = stepsOf(snapshot)
  const total = steps.length
  const clamped = Math.max(0, Math.min(total, Math.round(step)))
  const isLive = total > 0 && clamped >= total
  const current = clamped > 0 ? steps[clamped - 1] ?? null : null
  const cutoffSeq = isLive ? Number.POSITIVE_INFINITY : current ? current.event.seq : -1
  const cutoffTime = isLive ? Number.POSITIVE_INFINITY : current ? current.time : -1
  const startedAt = snapshot.createdAt || (steps[0]?.time ?? 0)

  const posts = (snapshot.posts ?? []).filter((post) =>
    isLive ? true : current ? post.seq <= current.postSeq : false,
  )
  const events = (snapshot.events ?? []).filter((event) => event.seq <= cutoffSeq)
  // The host's synthesized coordinator is named `coordinator` even though its
  // posts are authored as the root agent (`lead`). The alias is an identity,
  // not live state, so resolving it here does not leak the present into replay.
  const lead = coordinator(snapshot)
  const alias = coordinatorAuthor(snapshot)
  const members = deriveMembers(snapshot, events, posts, cutoffTime, isLive, lead, alias)
  const tasks = deriveTasks(snapshot, events, cutoffTime, isLive, alias, lead.name)
  const threads = deriveThreads(snapshot, events, tasks, cutoffTime, isLive)
  // Recent = the last few posts, and only those close in time to the step, so
  // scrubbing through a quiet period does not keep stale arcs on screen.
  const recentAll = posts.slice(Math.max(0, posts.length - RECENT_WINDOW))
  const recent = recentAll.filter(
    (post) => cutoffTime - post.time <= RECENT_WINDOW_MS || isLive,
  )
  const waitingOn = [
    ...new Set(
      tasks
        .filter((task) => task.state === 'waiting' || task.state === 'blocked')
        .map((task) => task.owner)
        .filter((name): name is string => Boolean(name)),
    ),
  ]
  const senders = [...new Set(recent.map((post) => post.author))]

  return {
    step: clamped,
    total,
    live: isLive,
    event: current?.event ?? null,
    time: current?.time ?? startedAt,
    startedAt,
    post: current ? posts.find((post) => post.seq === current.postSeq) ?? null : null,
    posts,
    members,
    tasks,
    threads,
    recent,
    waitingOn,
    senders,
  }
}

function deriveMembers(
  snapshot: Snapshot,
  events: Event[],
  posts: Post[],
  cutoffTime: number,
  isLive: boolean,
  lead: Member,
  alias: string,
): Member[] {
  const base = new Map((snapshot.members ?? []).map((member) => [member.name, member]))
  const derived = new Map<string, Member>()
  let sawAdd = false

  for (const event of events) {
    if (event.type === 'member.add' && event.member) {
      sawAdd = true
      const source = base.get(event.member)
      if (!source) continue
      derived.set(event.member, {
        ...source,
        addedAt: event.time,
        state: 'standing_by',
        retiredAt: undefined,
      })
    } else if ((event.type === 'member.retire' || event.type === 'member.kill') && event.member) {
      const member = derived.get(event.member)
      if (!member) continue
      if (event.type === 'member.retire') {
        member.retiredAt = event.time
        member.state = 'retired'
      } else {
        member.state = 'killed'
      }
    }
  }

  // Back-compat: a host that predates the event log has no member.add rows, so
  // fall back to the roster's own addedAt (the closest thing to history it has).
  if (!sawAdd) {
    for (const member of snapshot.members ?? []) {
      if (isLive || member.addedAt <= cutoffTime) {
        derived.set(member.name, { ...member })
      }
    }
  }

  // The coordinator is implicit in the event log: the host synthesizes its row
  // from `meta` and emits `swarm.start`, not `member.add`. A real swarm's log
  // therefore has no `member.add` for it, and the old derivation dropped the
  // coordinator from every replay step (and from live, since the live branch
  // only patches members that already exist). Seed it from `swarm.start` so the
  // hive always has its centre and the coordinator's posts have an owner.
  if (!derived.has(lead.name)) {
    const start = events.find((event) => event.type === 'swarm.start')
    const source = base.get(lead.name) ?? lead
    derived.set(lead.name, {
      ...source,
      addedAt: source.addedAt || (start?.time ?? snapshot.createdAt) || 0,
      state: 'standing_by',
      retiredAt: undefined,
    })
  }

  const lastByAuthor = new Map<string, Post>()
  for (const post of posts) {
    const author = post.author === alias ? lead.name : post.author
    lastByAuthor.set(author, post)
  }

  for (const member of derived.values()) {
    const last = lastByAuthor.get(member.name)
    member.latestSeq = last?.seq ?? 0
    member.latestText = last ? last.text.slice(0, 240) : ''
    if (member.state === 'retired' || member.state === 'killed') continue
    if (last && cutoffTime - last.time <= ACTIVE_WINDOW_MS) member.state = 'active'
    else member.state = 'standing_by'
  }

  // At the newest step the host's own state wins: it sees the subagent tree,
  // which events cannot describe (a worker parked in `swarm_wait` is
  // standing_by even though its last post was seconds ago).
  if (isLive) {
    for (const member of derived.values()) {
      const source = base.get(member.name)
      if (source) member.state = source.state
    }
  }

  // Stable order: coordinator first, then roster order, so the hive does not
  // reshuffle as members come and go.
  const order = new Map((snapshot.members ?? []).map((member, index) => [member.name, index]))
  return [...derived.values()]
    // The stall monitor is host bookkeeping (CONTRACT §6 / stats.js): it is
    // excluded from every visible bucket, so the graph must not grow a hex for
    // it either.
    .filter((member) => member.role !== 'monitor')
    .sort((left, right) => {
      const leftCoord = left.role === 'coordinator' ? -1 : 0
      const rightCoord = right.role === 'coordinator' ? -1 : 0
      if (leftCoord !== rightCoord) return leftCoord - rightCoord
      return (order.get(left.name) ?? 0) - (order.get(right.name) ?? 0)
    })
}

function deriveTasks(
  snapshot: Snapshot,
  events: Event[],
  cutoffTime: number,
  isLive: boolean,
  alias: string,
  coordinatorName: string,
): Task[] {
  const base = new Map((snapshot.tasks ?? []).map((task) => [task.id, task]))
  const derived = new Map<string, Task>()
  let sawTaskEvent = false

  for (const event of events) {
    if (event.type !== 'task.create' && event.type !== 'task.update') continue
    if (!event.taskId) continue
    sawTaskEvent = true
    const source = base.get(event.taskId)
    const existing = derived.get(event.taskId)
    if (!source && !existing) continue
    const record: Task = existing ?? { ...(source as Task), state: 'queued' }
    if (event.state) record.state = event.state as Task['state']
    record.updatedAt = event.time
    derived.set(event.taskId, record)
  }

  if (!sawTaskEvent) {
    for (const task of snapshot.tasks ?? []) {
      if (isLive || task.updatedAt <= cutoffTime) derived.set(task.id, { ...task })
    }
  }

  if (isLive) {
    // The live task rows carry `detail`, which events do not record.
    for (const [id, task] of derived) {
      const source = base.get(id)
      if (source) {
        task.state = source.state
        task.detail = source.detail
        task.updatedAt = source.updatedAt
      }
    }
  }
  // Tasks the coordinator owns are stamped with its author alias; map them back
  // so bucket ownership and the waiting arrows find the coordinator's hex.
  if (alias && alias !== coordinatorName) {
    for (const task of derived.values()) {
      if (task.owner === alias) task.owner = coordinatorName
    }
  }
  return [...derived.values()]
}

function deriveThreads(
  snapshot: Snapshot,
  events: Event[],
  tasks: Task[],
  cutoffTime: number,
  isLive: boolean,
): Thread[] {
  const base = new Map((snapshot.threads ?? []).map((thread) => [thread.id, thread]))
  const derived = new Map<string, Thread>()
  let sawThreadEvent = false

  for (const event of events) {
    if (event.type !== 'thread.create' && event.type !== 'thread.update') continue
    if (!event.threadId) continue
    sawThreadEvent = true
    const source = base.get(event.threadId)
    const existing = derived.get(event.threadId)
    if (!source && !existing) continue
    const record: Thread = existing ?? { ...(source as Thread), state: 'moving' }
    if (event.state) record.state = event.state as Thread['state']
    record.updatedAt = event.time
    derived.set(event.threadId, record)
  }

  if (!sawThreadEvent) {
    for (const thread of snapshot.threads ?? []) {
      if (isLive || thread.updatedAt <= cutoffTime) derived.set(thread.id, { ...thread })
    }
  }

  const alive = new Set(tasks.map((task) => task.id))
  for (const thread of derived.values()) {
    thread.taskIds = (thread.taskIds ?? []).filter((id) => alive.has(id))
    if (isLive) {
      const source = base.get(thread.id)
      if (source) thread.state = source.state
    }
  }
  return [...derived.values()]
}

/**
 * Per-step durations in milliseconds at 1× speed.
 *
 * `even` gives every step the same beat — what you want when reading a board
 * with irregular gaps. `real` compresses the actual event-time gaps into a
 * similar total, so a burst of posts flashes past and a long pause lingers,
 * without a 14-hour swarm taking 14 hours to replay.
 */
export interface Pacing {
  mode: PacingMode
  /**
   * `durations[i]` is the delay (ms, at 1×) before advancing from step `i` to
   * step `i + 1`; `durations[0]` is the wait before the first post appears when
   * playback starts from the empty step 0. Playback reads `durations[step]`.
   */
  durations: number[]
  total: number
  /** Wall-clock length of a 1× playback. */
  span: number
}

export const EVEN_SPAN_MS = 48_000
export const REAL_SPAN_MS = 60_000

export function stepPacing(events: Event[], mode: PacingMode = 'even'): Pacing {
  const steps = replaySteps(events)
  const count = steps.length
  const durations = new Array<number>(count).fill(0)
  if (count === 0) return { mode, durations, total: 0, span: 0 }

  if (mode === 'even') {
    const each = Math.round(EVEN_SPAN_MS / count)
    for (let i = 0; i < count; i += 1) durations[i] = each
    return { mode, durations, total: count, span: each * count }
  }

  const gaps: number[] = []
  let sum = 0
  for (let i = 1; i < count; i += 1) {
    const gap = Math.max(0, (steps[i] as ReplayStep).time - (steps[i - 1] as ReplayStep).time)
    gaps.push(gap)
    sum += gap
  }
  if (sum <= 0) {
    const each = Math.round(REAL_SPAN_MS / count)
    for (let i = 0; i < count; i += 1) durations[i] = each
    return { mode, durations, total: count, span: each * count }
  }
  const MIN = 90
  const MAX = 4000
  for (let i = 1; i < count; i += 1) {
    const share = (gaps[i - 1] as number) / sum
    durations[i] = Math.max(MIN, Math.min(MAX, Math.round(share * REAL_SPAN_MS)))
  }
  // The first step appears immediately, like the reference scrubber.
  durations[0] = 0
  const span = durations.reduce((acc, value) => acc + value, 0)
  return { mode, durations, total: count, span }
}

/**
 * `74 of 75 · #74 at 8:53 AM (+14h 58m)`
 *
 * Falls back to `74 of 75` when there is no event yet (empty board), so the
 * transport bar never renders `undefined`.
 */
export function formatStep(n: number, total: number, event: Event | null, startedAt: number): string {
  if (!event) return `${n} of ${total}`
  const stamp = typeof event.postSeq === 'number' ? `#${event.postSeq} ` : ''
  const when = `${stamp}at ${clock(event.time)}`
  const delta = startedAt > 0 ? ` (${elapsed(startedAt, event.time)})` : ''
  return `${n} of ${total} · ${when}${delta}`
}

/** Mention edge between two members, aggregated over a set of posts. */
export interface MentionEdge {
  from: string
  to: string
  count: number
  /** Dominant post kind on this edge — the graph tints the edge with it. */
  kind: Post['kind']
}

/**
 * Aggregate `@mentions` into weighted edges for Mentions mode.
 *
 * Self-mentions are dropped (they are noise, and they would draw a loop), and
 * edges to members that do not exist at the replayed step are dropped too, so
 * the mentions graph obeys the same history rules as the hive.
 */
export function mentionEdges(
  posts: Post[],
  members: Member[],
  resolveName: (name: string) => string = (name) => name,
): MentionEdge[] {
  const known = new Set(members.map((member) => member.name))
  const edges = new Map<string, { from: string; to: string; count: number; kinds: Map<string, number> }>()
  for (const post of posts) {
    if (!post.mentions) continue
    const from = resolveName(post.author)
    if (!known.has(from)) continue
    for (const rawTarget of post.mentions) {
      const target = resolveName(rawTarget)
      if (target === from || !known.has(target)) continue
      const key = `${from}→${target}`
      const edge = edges.get(key) ?? { from, to: target, count: 0, kinds: new Map() }
      edge.count += 1
      edge.kinds.set(post.kind, (edge.kinds.get(post.kind) ?? 0) + 1)
      edges.set(key, edge)
    }
  }
  return [...edges.values()]
    .map((edge) => {
      let kind: Post['kind'] = 'post'
      let best = -1
      for (const [candidate, count] of edge.kinds) {
        if (count > best) {
          best = count
          kind = candidate as Post['kind']
        }
      }
      return { from: edge.from, to: edge.to, count: edge.count, kind }
    })
    .sort((left, right) => right.count - left.count || left.from.localeCompare(right.from))
}
