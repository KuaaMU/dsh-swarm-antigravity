/**
 * Pure presentation helpers for the Swarm panel.
 *
 * Everything here is a pure function of the snapshot data — no DOM, no React,
 * no timers — so the same rules produce the same words in every tab. The
 * tokens/formatting primitives that already existed (`postStamp`, `clock`,
 * `elapsed`, `stateColor`, `memberColor`, `shortName`) stay in `theme.ts`;
 * this file only adds what is specific to the Swarm semantics.
 */
import type { Member, MemberRole, PostKind, Snapshot, Task, Thread } from './types'

/** Uppercase label Antigravity prints for each member role. */
export function roleLabel(role: MemberRole | undefined): string {
  switch (role) {
    case 'coordinator':
      return 'Coordinator'
    case 'verifier':
      return 'Verifier'
    case 'monitor':
      return 'Monitor'
    default:
      return 'Worker'
  }
}

/** The single status word on a Members row (CONTRACT §6.3). */
export function statusWord(member: Member): string {
  switch (member.state) {
    case 'active':
      return 'Working'
    case 'retired':
      return 'Retired'
    case 'killed':
      return 'Gone'
    default:
      return 'Standing by'
  }
}

/** Human label for a post kind, used by the funnel filter. */
export function kindLabel(kind: PostKind): string {
  switch (kind) {
    case 'brief':
      return 'Brief'
    case 'report':
      return 'Report'
    case 'verify':
      return 'Verify'
    case 'milestone':
      return 'Milestone'
    case 'system':
      return 'System'
    case 'reply':
      return 'Reply'
    default:
      return 'Post'
  }
}

/** `gemini-4-hydrogen-xhigh` → the model column on Members rows. */
export function modelLabel(member: Member): string {
  return member.model || member.provider || '—'
}

/**
 * Task a member currently owns.
 *
 * Preference order: the task the host attached to the member, then the member's
 * newest unfinished task, then their newest finished one. The last fallback
 * matters on Members rows: a worker whose task just landed still reads as
 * "what this member did" instead of dropping back to the bare role word.
 */
export function memberTask(snapshot: Snapshot, member: Member): Task | undefined {
  if (member.taskId) {
    const byId = snapshot.tasks.find((task) => task.id === member.taskId)
    if (byId) return byId
  }
  // The host's synthesized coordinator row is named `coordinator`, while its
  // posts and any task it owns are authored as the root agent's name (`lead`
  // by default). Treat that alias as the coordinator's work.
  const alias = member.role === 'coordinator' ? coordinatorAuthor(snapshot) : undefined
  const owned = snapshot.tasks.filter(
    (task) => task.owner === member.name || (alias !== undefined && task.owner === alias),
  )
  if (owned.length === 0) return undefined
  const unfinished = owned
    .filter((task) => task.state !== 'done')
    .sort((a, b) => b.updatedAt - a.updatedAt)
  if (unfinished.length > 0) return unfinished[0]
  return [...owned].sort((a, b) => b.updatedAt - a.updatedAt)[0]
}

/** `done/total` for one thread, computed from its task ids (never from labels). */
export function threadProgress(snapshot: Snapshot, thread: Thread): { done: number; total: number } {
  const tasks = thread.taskIds
    .map((id) => snapshot.tasks.find((task) => task.id === id))
    .filter((task): task is Task => Boolean(task))
  const total = tasks.length
  const done = tasks.filter((task) => task.state === 'done').length
  return { done, total }
}

/** Tasks belonging to a thread, in thread order. */
export function threadTasks(snapshot: Snapshot, thread: Thread): Task[] {
  return thread.taskIds
    .map((id) => snapshot.tasks.find((task) => task.id === id))
    .filter((task): task is Task => Boolean(task))
}

/** The state label next to a thread title (`Waiting on @verifier` / `Moving` / `Done`). */
export function threadStateLabel(snapshot: Snapshot, thread: Thread): string {
  if (thread.state === 'done') return 'Done'
  if (thread.state === 'moving') return 'Moving'
  const blocked = threadTasks(snapshot, thread).filter(
    (task) => task.state === 'waiting' || task.state === 'blocked',
  )
  const owner = blocked.find((task) => task.owner)?.owner
  return owner ? `Waiting on @${owner}` : 'Waiting'
}

/** Sub-state under a task row inside a thread (`Waiting on @verifier`, `In review`). */
export function taskSubState(task: Task): { text: string; tone: 'waiting' | 'review' | 'muted' } {
  switch (task.state) {
    case 'waiting':
    case 'blocked':
      return { text: task.owner ? `Waiting on @${task.owner}` : 'Waiting', tone: 'waiting' }
    case 'review':
      return { text: 'In review', tone: 'review' }
    case 'running':
      return { text: task.detail || 'Running', tone: 'muted' }
    case 'done':
      return { text: 'Done', tone: 'muted' }
    default:
      return { text: task.detail || 'Queued', tone: 'muted' }
  }
}

/** Members that belong in the Members tab buckets (no monitor, no coordinator). */
export function rosterMembers(snapshot: Snapshot): Member[] {
  return snapshot.members.filter((member) => member.role !== 'monitor' && member.role !== 'coordinator')
}

/** The coordinator row, synthesized when the roster has none (CONTRACT §6.1). */
export function coordinator(snapshot: Snapshot): Member {
  const explicit = snapshot.members.find((member) => member.role === 'coordinator')
  if (explicit) return explicit
  const latest = snapshot.posts.at(-1)
  return {
    name: latest?.author || 'coordinator',
    role: 'coordinator',
    state: snapshot.status === 'live' ? 'active' : 'standing_by',
    addedAt: snapshot.createdAt,
    latestSeq: snapshot.latestSeq,
    latestText: latest?.text || '',
    seed: 1,
  }
}

/**
 * The author name the coordinator's posts and tasks actually carry.
 *
 * The v2 host synthesizes the coordinator member under the fixed name
 * `coordinator` while the root agent writes posts (and can own tasks) under its
 * own name — `lead` in the current runtime. The synthesized row's `latestSeq`
 * points at a real post, which is enough to recover the alias without
 * guessing: if the coordinator has ever posted, its latest post names it.
 * Fixtures that already author as `coordinator` keep that name.
 */
export function coordinatorAuthor(snapshot: Snapshot): string {
  const lead = coordinator(snapshot)
  const posts = snapshot.posts ?? []
  if (posts.some((post) => post.author === lead.name)) return lead.name
  if (lead.latestSeq > 0) {
    const latest = posts.find((post) => post.seq === lead.latestSeq)
    if (latest && typeof latest.author === 'string' && latest.author !== '') return latest.author
  }
  return lead.name
}

/**
 * Resolve an author or owner name to its roster row, mapping the coordinator
 * alias recovered by `coordinatorAuthor` to the synthesized coordinator member.
 * Returns undefined for names the roster does not know (a bare `@name`).
 */
export function memberForName(snapshot: Snapshot, name: string | undefined): Member | undefined {
  if (!name) return undefined
  const direct = (snapshot.members ?? []).find((member) => member.name === name)
  if (direct) return direct
  if (name === coordinatorAuthor(snapshot)) return coordinator(snapshot)
  return undefined
}

/** The stall-monitor subtitle Antigravity prints under `Coordinator`. */
export const MONITOR_SUBTITLE = "You are this swarm's stall monitor"

/** `#74` or `#0` — the right-hand stamp tail on Members rows. */
export function seqLabel(seq: number): string {
  return `#${Number.isFinite(seq) ? seq : 0}`
}

/**
 * Split a post body into renderable runs: inline code, @mentions, links, text.
 *
 * One pass, one regex, no markdown parser: the board only needs these three
 * treatments (CONTRACT §6.2), and anything fancier would mis-render the
 * file paths and `--flags` the coordinator actually writes.
 */
export type Run =
  | { type: 'text'; value: string }
  | { type: 'bold'; value: string }
  | { type: 'code'; value: string }
  | { type: 'mention'; value: string }
  | { type: 'link'; value: string }

const RUN_RE = /\*\*([^*\n]+)\*\*|`([^`\n]+)`|@([a-z][a-z0-9-]{0,31})|(https?:\/\/[^\s<>()]+)/g

export function runs(text: string): Run[] {
  const out: Run[] = []
  let last = 0
  for (const match of text.matchAll(RUN_RE)) {
    const index = match.index ?? 0
    if (index > last) out.push({ type: 'text', value: text.slice(last, index) })
    if (match[1] !== undefined) out.push({ type: 'bold', value: match[1] })
    else if (match[2] !== undefined) out.push({ type: 'code', value: match[2] })
    else if (match[3] !== undefined) out.push({ type: 'mention', value: match[3] })
    else if (match[4] !== undefined) out.push({ type: 'link', value: match[4] })
    last = index + match[0].length
  }
  if (last < text.length) out.push({ type: 'text', value: text.slice(last) })
  return out.length > 0 ? out : [{ type: 'text', value: text }]
}

/** True when a post matches a free-text query (body, author, mentions, seq). */
export function matchesQuery(post: { author: string; text: string; mentions: string[]; seq: number }, query: string): boolean {
  const needle = query.trim().toLowerCase().replace(/^@/, '')
  if (!needle) return true
  if (post.author.toLowerCase().includes(needle)) return true
  if (post.text.toLowerCase().includes(needle)) return true
  if (post.mentions.some((name) => name.toLowerCase().includes(needle))) return true
  return String(post.seq) === needle.replace(/^#/, '')
}

/** `2 waiting on @verifier` (CONTRACT §6.1) from `stats.waitingOn`. */
export function waitingSummary(snapshot: Snapshot): { text: string; count: number } | null {
  const waiting = snapshot.stats.waitingOn.filter((entry) => entry.count > 0)
  if (waiting.length === 0) return null
  const total = waiting.reduce((sum, entry) => sum + entry.count, 0)
  const names = waiting.map((entry) => `@${entry.name}`).join(', ')
  return { text: `${total} waiting on ${names}`, count: total }
}

/**
 * Tasks currently in flight, in the order Antigravity lists them.
 *
 * `waiting`/`blocked` tasks are deliberately excluded: in the reference the
 * Running card holds what someone is actively doing, while a task that is
 * waiting on another member appears only under its thread (with the yellow
 * `Waiting on @name` sub-state). Including them here would show the same task
 * twice and inflate the card's count.
 */
export function runningTasks(snapshot: Snapshot): Task[] {
  const rank: Record<string, number> = { running: 0, review: 1, queued: 2 }
  return snapshot.tasks
    .filter((task) => task.state === 'running' || task.state === 'review' || task.state === 'queued')
    .sort((a, b) => (rank[a.state] ?? 9) - (rank[b.state] ?? 9) || a.updatedAt - b.updatedAt)
}

/** Clamp a number into a range. */
export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/** Viewport-safe default panel size (CONTRACT §6: 980×860, clamped). */
export function defaultSize(): { width: number; height: number } {
  const vw = typeof window === 'undefined' ? 1400 : window.innerWidth
  const vh = typeof window === 'undefined' ? 900 : window.innerHeight
  return { width: Math.min(980, Math.round(vw * 0.96)), height: Math.min(860, Math.round(vh * 0.92)) }
}
