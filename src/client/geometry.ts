/**
 * Hive geometry — pure maths for the Graph tab. No DOM, no React.
 *
 * Everything the Graph tab draws is derived here so the layout can be asserted
 * in Node without a browser: hexagon centres, flat-top polygon points, the
 * member sprite slots inside each hex, and the curved message arcs. The SVG
 * component only converts these numbers into attributes.
 *
 * Coordinate space: `layoutHive` works in the box it is given (`0..width`,
 * `0..height`). A flat-top hexagon of radius R (centre→vertex) is `2R` wide and
 * `sqrt(3)R` tall. Two flat-top hexes are tangent when their centres are
 * `sqrt(3)/2 * (R1 + R2)` apart; in that grid the six neighbour directions are
 * `(±0.75, ±0.433)` and `(0, ±0.866)` in units of `(R1 + R2)`.
 */
import type { Member, Task, Thread } from './types.ts'

/** Flat-top hexagon: vertices at 0°, 60°, …, 300°. */
export const HEX_ANGLE = Math.PI / 3

/** sqrt(3)/2 — the apothem factor that sets the minimum non-overlap distance. */
export const APOTHEM = Math.sqrt(3) / 2

export interface Point {
  x: number
  y: number
}

export interface HiveSlot {
  member: Member
  /** Sprite centre inside the layout box. */
  x: number
  y: number
  /** Sprite edge length in px (square; the sprite is drawn 1:1). */
  size: number
  /**
   * Horizontal room for this sprite's name label, in px.
   *
   * Names are truncated to this budget rather than to a fixed character count:
   * at 1400 px a 4-sprite hex has ~60 px per name, at 980 px ~43 px, and a fixed
   * count overflowed into the neighbouring column (visible as
   * `track-c…track-…` in the 980-wide screenshot).
   */
  labelRoom: number
  /** Baseline y of the member name (only meaningful for group sprites). */
  labelY: number
  /** Font size for the member name. */
  labelSize: number
}

export interface HiveGroup {
  /** Thread id, or `__other` for the overflow hex. */
  id: string
  title: string
  /** `done` / `total` task counts for this group. */
  done: number
  total: number
  /** Thread state; `mixed` for the Other hex (its members span threads). */
  state: 'moving' | 'waiting' | 'done' | 'mixed'
  cx: number
  cy: number
  r: number
  /** `"x,y x,y …"` flat-top polygon, ready for `<polygon points=…>`. */
  points: string
  /** Sprites laid out inside this hex, in layout-box coordinates. */
  slots: HiveSlot[]
  /** True when the group's tasks are all done (green border/fill). */
  complete: boolean
  /**
   * Members that do not fit as sprites at this radius. Rendered as a `+N`
   * counter instead of drawing a sprite over the hexagon's edge.
   */
  overflow?: number
  /** Baseline y of the `+N` counter; NaN when even the counter does not fit. */
  overflowY?: number
}

export interface HiveLayout {
  width: number
  height: number
  /** Radius of the centre (coordinator) hex. */
  centre: {
    cx: number
    cy: number
    r: number
    points: string
  }
  groups: HiveGroup[]
  /** Coordinator sprite slot (present even if the roster has no coordinator). */
  coordinator: HiveSlot | null
  groupRadius: number
  spriteSize: number
  centreSpriteSize: number
  /** Centre of the layout — the origin for message arcs. */
  origin: Point
  /** Which arrangement was used: the square ring or the wide belt. */
  arrangement: 'ring' | 'belt'
}

export interface HiveInput {
  threads: Thread[]
  tasks: Task[]
  members: Member[]
  width: number
  height: number
  /** Max group hexes around the centre (default 6, per CONTRACT §6.4). */
  maxGroups?: number
}

const MAX_GROUPS = 6

/** How much larger the coordinator hex is than a ring hex. */
const CENTRE_SCALE = 1.2

/** Extra separation between hexes so borders never touch (1 = tangent). */
const GAP = 1.03

/**
 * Ring slot offsets in units of `(centreR + groupR)`, in visual reading order.
 * Four groups is the reference layout (the four diagonals); five and six add
 * the top and then the bottom slot.
 */
const RING_ORDER: Record<number, Array<[number, number]>> = {
  1: [[0, -0.866]],
  2: [[-0.75, -0.433], [0.75, -0.433]],
  3: [[-0.75, -0.433], [0.75, -0.433], [-0.75, 0.433]],
  4: [[-0.75, -0.433], [0.75, -0.433], [-0.75, 0.433], [0.75, 0.433]],
  5: [[-0.75, -0.433], [0.75, -0.433], [0, -0.866], [-0.75, 0.433], [0.75, 0.433]],
  6: [[-0.75, -0.433], [0.75, -0.433], [0, -0.866], [-0.75, 0.433], [0.75, 0.433], [0, 0.866]],
}

/**
 * Horizontal "belt" offsets, in units of (centreR + groupR), for wide-and-short
 * canvases (the 980x720 panel gives the graph a ~300 px tall band). The ring
 * above is near-square, so in a 3:1 box it either overflows vertically or
 * shrinks until its labels collide. A belt spends the width instead: hexes sit
 * left and right of the coordinator at the same height, which is the only
 * arrangement that keeps them large in a letterbox.
 *
 * Same-row spacing of 1.0 unit is safe because two flat-top hexes of radius r
 * are disjoint when their centres are more than APOTHEM * (r1 + r2) = 0.866
 * units apart, and 1.0 > 0.866.
 */
const BELT_ORDER: Record<number, Array<[number, number]>> = {
  1: [[1, 0]],
  2: [[-1, 0], [1, 0]],
  3: [[-1, -0.5], [1, 0.5], [2, 0.5]],
  4: [[-1, -0.5], [1, -0.5], [-2, 0.5], [2, 0.5]],
  5: [[-1, -0.5], [1, -0.5], [-2, 0.5], [2, 0.5], [3, 0]],
  6: [[-1, -0.5], [1, -0.5], [-2, 0.5], [2, 0.5], [-3, 0], [3, 0]],
}

const round2 = (n: number): number => Math.round(n * 100) / 100

/** Vertices of a flat-top hexagon centred at (cx, cy) with radius r. */
export function hexPoints(cx: number, cy: number, r: number): string {
  const out: string[] = []
  for (let i = 0; i < 6; i += 1) {
    const a = i * HEX_ANGLE
    out.push(`${round2(cx + r * Math.cos(a))},${round2(cy + r * Math.sin(a))}`)
  }
  return out.join(' ')
}

/** Vertices as points (useful for tests and for hit-testing if ever needed). */
export function hexVertices(cx: number, cy: number, r: number): Point[] {
  return Array.from({ length: 6 }, (_, i) => {
    const a = i * HEX_ANGLE
    return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) }
  })
}

/**
 * Curved arc between two points, used for "message just sent" edges.
 *
 * `curve` is the perpendicular bow as a fraction of the distance, so the
 * visual curvature is scale-free: a small hive curves like a large one. Returns
 * a quadratic `d` attribute. Never a straight line.
 */
export function arcPath(from: Point, to: Point, curve = 0.16): string {
  const c = arcControl(from, to, curve)
  return `M ${round2(from.x)} ${round2(from.y)} Q ${round2(c.x)} ${round2(c.y)} ${round2(to.x)} ${round2(to.y)}`
}

/** Control point of the arc (exposed so arcs and dots agree exactly). */
export function arcControl(from: Point, to: Point, curve = 0.16): Point {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const dist = Math.hypot(dx, dy)
  if (dist < 0.001) return { ...from }
  const bow = curve * dist
  return {
    x: (from.x + to.x) / 2 + (-dy / dist) * bow,
    y: (from.y + to.y) / 2 + (dx / dist) * bow,
  }
}

/** Point on the arc at t∈[0,1] (quadratic Bézier), for the little node dot. */
export function arcPointAt(from: Point, to: Point, curve = 0.16, t = 0.5): Point {
  const c = arcControl(from, to, curve)
  const u = 1 - t
  return {
    x: u * u * from.x + 2 * u * t * c.x + t * t * to.x,
    y: u * u * from.y + 2 * u * t * c.y + t * t * to.y,
  }
}

/** Arrowhead polygon at `to`, pointing along the arc's tangent. */
export function arcArrow(from: Point, to: Point, curve = 0.16): string {
  const near = arcPointAt(from, to, curve, 0.9)
  const dx = to.x - near.x
  const dy = to.y - near.y
  const len = Math.hypot(dx, dy) || 1
  const ux = dx / len
  const uy = dy / len
  const size = 7
  const bx = to.x - ux * size
  const by = to.y - uy * size
  const px = -uy * size * 0.55
  const py = ux * size * 0.55
  return `M ${round2(to.x)} ${round2(to.y)} L ${round2(bx + px)} ${round2(by + py)} L ${round2(bx - px)} ${round2(by - py)} Z`
}

/** A member's group key: explicit group, else their thread, else `__other`. */
export function groupKeyOf(member: Member): string {
  if (member.group) return member.group
  if (member.threadId) return member.threadId
  return '__other'
}

/** Which tasks belong to a thread (`thread.taskIds` first, `task.threadId` fallback). */
export function threadTasks(thread: Thread, tasks: Task[]): Task[] {
  const byId = new Map(tasks.map((t) => [t.id, t]))
  const seen = new Set<string>()
  const out: Task[] = []
  for (const id of thread.taskIds ?? []) {
    const task = byId.get(id)
    if (task) {
      out.push(task)
      seen.add(id)
    }
  }
  for (const task of tasks) {
    if (!seen.has(task.id) && task.threadId === thread.id) out.push(task)
  }
  return out
}

export interface HiveBucket {
  id: string
  title: string
  members: Member[]
  /**
   * Tasks attributed to this hex — exactly one hex per task, so the hex
   * captions sum to the coordinator's `N of M done` (CONTRACT §6.4 / the
   * reference's 1/1 + 1/2 + 1/1 + 4/4 = 7 of 8).
   */
  tasks: Task[]
  /** Convenience mirrors of the task counts, so callers need not recount. */
  done: number
  total: number
}

/** `phase2-quality` → `Phase 2 Quality`; used when no thread names the group. */
export function prettifyGroup(id: string): string {
  if (id === '__other') return 'Other'
  return id
    .replace(/[-_]+/g, ' ')
    .replace(/([a-z])(\d)/gi, '$1 $2')
    .replace(/\b\w/g, (letter) => letter.toUpperCase())
}

/**
 * Assign every non-coordinator member to one group bucket.
 *
 * A member's group is their explicit `group`, else the `threadId` they were
 * added for, else `__other`. Buckets follow the thread list order (the
 * coordinator's own order), then first appearance; the overflow bucket is last.
 * Retired members stay in their own group (dimmed) rather than moving to Other —
 * moving them would rewrite history and make the hive jump during replay.
 */
export function bucketMembers(members: Member[], threads: Thread[], maxGroups = MAX_GROUPS): HiveBucket[] {
  const coordinator = members.find((m) => m.role === 'coordinator')
  // The stall monitor is host bookkeeping (CONTRACT §6 / stats.js), never a
  // visible member: it must not grow an `Other` hex of its own.
  const rest = members.filter((m) => m !== coordinator && m.role !== 'monitor')

  const order: string[] = []
  const push = (id: string): void => {
    if (!order.includes(id)) order.push(id)
  }
  for (const t of threads) push(t.id)
  for (const m of rest) push(groupKeyOf(m))

  const buckets = new Map<string, Member[]>()
  for (const id of order) buckets.set(id, [])
  for (const m of rest) {
    const key = groupKeyOf(m)
    const bucket = buckets.get(key)
    if (bucket) bucket.push(m)
    else buckets.set(key, [m])
  }

  // Empty groups would render as dead space around the hive; drop them.
  const nonEmpty = order.filter((id) => (buckets.get(id)?.length ?? 0) > 0)
  // The ring has six slots, so groups + the overflow hex must never exceed six:
  // a seventh hex would wrap onto slot 0 and overlap it. When there is overflow,
  // five groups + Other is the layout that still honours "≤6 groups".
  const room = nonEmpty.length > maxGroups ? maxGroups - 1 : maxGroups
  const kept = nonEmpty.slice(0, Math.max(1, room))
  const overflow = nonEmpty.slice(Math.max(1, room))

  const result: HiveBucket[] = kept.map((id) => ({
    id,
    title: id,
    members: buckets.get(id) ?? [],
    tasks: [],
    done: 0,
    total: 0,
  }))
  const spill = overflow.flatMap((id) => buckets.get(id) ?? [])
  if (spill.length > 0) {
    const other = result.find((b) => b.id === '__other')
    if (other) other.members.push(...spill)
    else result.push({ id: '__other', title: 'Other', members: spill, tasks: [], done: 0, total: 0 })
  }
  return result
}

/**
 * Attach tasks + a human title to each bucket.
 *
 * Tasks belong to a group when their owner is one of its members; a thread's
 * tasks also count when the bucket *is* that thread. That makes the `done/total`
 * under a hex agree with the Overview tab instead of inventing a second notion
 * of progress, and it keeps a thread's progress visible even before its tasks
 * have owners.
 *
 * The title prefers the thread the group *is* (a thread id used as a group id),
 * and otherwise prettifies the group id — the coordinator's own naming
 * (`@zoom`, `@verify`) is the honest caption, whereas borrowing a thread title
 * would label two hexes identically and imply work they do not own.
 */
export function resolveBuckets(
  members: Member[],
  threads: Thread[],
  tasks: Task[],
  maxGroups = MAX_GROUPS,
): HiveBucket[] {
  const buckets = bucketMembers(members, threads, maxGroups)
  const threadTitle = new Map(threads.map((t) => [t.id, t.title]))

  // Every task is counted in EXACTLY ONE hex. The two natural rules — "the hex
  // whose thread this task belongs to" and "the hex where its owner lives" —
  // overlap whenever a member's group IS a thread id (CONTRACT §2.5), which
  // double-counted three tasks in the fixture and made a 2-task thread caption
  // `0/5`. The reference resolves it by sum: hex totals must equal
  // `tasksTotal` and hex done counts must equal `stats.tasksDone`.
  //
  // Precedence: a hex that *is* a thread owns all of that thread's tasks; a
  // group hex takes only tasks whose thread has no hex of its own and whose
  // owner lives in a hex. A task with no thread hex whose owner has no hex
  // (e.g. a coordinator-owned task) is counted only in the centre total; this
  // is a known display limitation documented in the README.
  const byOwner = new Map<string, HiveBucket>()
  for (const bucket of buckets) {
    for (const member of bucket.members) byOwner.set(member.name, bucket)
    bucket.tasks = []
  }
  const byId = new Map(buckets.map((bucket) => [bucket.id, bucket]))
  for (const task of tasks) {
    const threadBucket = byId.get(task.threadId)
    const target = threadBucket ?? (task.owner ? byOwner.get(task.owner) : undefined)
    if (target) target.tasks.push(task)
  }
  for (const bucket of buckets) {
    bucket.total = bucket.tasks.length
    bucket.done = bucket.tasks.filter((task) => task.state === 'done').length
  }

  for (const bucket of buckets) {
    if (bucket.id === '__other') {
      bucket.title = 'Other'
      continue
    }
    bucket.title = threadTitle.get(bucket.id) ?? prettifyGroup(bucket.id)
  }
  return buckets
}

/**
 * Half-width of a flat-top hexagon of radius `r` at vertical offset `dy`.
 *
 * The hex has vertices at 0°, 60°, … so its top and bottom are flat edges and
 * its widest point is the middle. Content placed near the top/bottom must be
 * narrower than content at the centre — that is exactly what was violated by
 * the old fixed 2×2 sprite grid, whose lower row of names ran outside the
 * tapering edge.
 */
export function hexHalfWidth(r: number, dy: number): number {
  const h = (r * Math.sqrt(3)) / 2
  if (Math.abs(dy) >= h) return 0
  return r - Math.abs(dy) / Math.sqrt(3)
}

/**
 * Average advance of one glyph, as a fraction of the font size.
 *
 * Measured from the rendered caption boxes in the harness: the panel's sans
 * stack averages ~0.58 em per glyph, so 0.56 under-estimated and let the last
 * character of a full-width name sit outside the tapering edge.
 */
const GLYPH_EM = 0.6

/**
 * Advance width of one character, in em, for the panel's sans stack.
 *
 * A per-character table instead of a flat average: real strings average
 * 0.53–0.60 em, so a single constant either under-shot (the old 0.56 let the
 * last glyph cross the slope) or needlessly shrank every title. The values are
 * rounded-up DejaVu Sans advances, so the estimate errs a couple of percent
 * wide — the safe direction for a containment check.
 */
function glyphEm(ch: string): number {
  if (ch === ' ') return 0.32
  if ("iljltfrI.,:;!|'`".includes(ch)) return 0.34
  if ('mwMW'.includes(ch)) return 0.95
  if (ch >= 'A' && ch <= 'Z') return 0.74
  if (ch >= '0' && ch <= '9') return 0.64
  if (ch === '-' || ch === '_') return 0.36
  if (ch === '&') return 0.72
  // An ellipsis is a full em in DejaVu Sans; the old 0.62 under-count shaved
  // the margin off exactly the ellipsized titles this fit is meant to protect.
  if (ch === '…') return 1
  return 0.62
}

/**
 * Width of `text` at `fontSize`, in px, using the same per-glyph estimate the
 * wrapper and the renderer use to decide whether a line fits. Exported so the
 * label truncation in `graph.tsx` truncates to the same budget the geometry
 * guarantees.
 */
export function textWidth(text: string, fontSize: number): number {
  let em = 0
  for (const ch of text) em += glyphEm(ch)
  return em * fontSize
}

/**
 * How far the browser's text box reaches above / below its baseline, in em.
 *
 * SVG text boxes are the *layout* box, not the ink box: at 9–13 px the box is
 * ~1.5 em tall (≈1.15 em above the baseline, ≈0.35 em below). Fitting only the
 * baseline width is what let the top of a title cross the upper hex edge.
 */
const TEXT_ASCENT = 1.15
const TEXT_DESCENT = 0.35

/** Keep captions this far inside the polygon so the stroke never clips them. */
const TEXT_MARGIN = 2

/**
 * Widest line the hex can hold for a caption line with its baseline at
 * `-0.6 r`, accounting for the part of the text box that rises into the
 * hexagon's narrow top.
 */
function captionInner(r: number, fontSize: number): number {
  const top = -r * 0.6 - fontSize * TEXT_ASCENT
  return (hexHalfWidth(r, top) - TEXT_MARGIN) * 2
}

/**
 * Wrap a group title into at most two lines that fit inside the hex.
 *
 * Rather than a greedy fill (which produced `Prompt` / `Optimization Tracks`
 * — the second line wider than the first and spilling out of the hex), this
 * tries every split point and picks the one that minimises the widest line.
 * If even the best split cannot fit, the second line is ellipsized at the
 * budget, so a caption can never exceed the polygon.
 */
export function wrapTitle(title: string, r: number, fontSize: number): string[] {
  const text = String(title ?? '').trim()
  if (!text) return []
  // Width available where the text box's TOP crosses the hexagon's slope.
  const inner = captionInner(r, fontSize)
  const fits = (line: string): boolean => textWidth(line, fontSize) <= inner
  if (fits(text)) return [text]

  const words = text.split(/\s+/).filter(Boolean)
  // Best balanced split into two lines. On a near-tie (within 2%) prefer the
  // split with the LONGER first line: "Prompt Optimization" / "Tracks" reads
  // as a title, "Prompt" / "Optimization Tracks" reads as a widow. Measuring
  // by character count made those exact ties; measuring by pixels does not, so
  // the tolerance keeps the reference's choice.
  const candidates: Array<{ left: string; right: string; leftWidth: number; width: number }> = []
  for (let i = 1; i < words.length; i += 1) {
    const left = words.slice(0, i).join(' ')
    const right = words.slice(i).join(' ')
    const leftWidth = textWidth(left, fontSize)
    candidates.push({ left, right, leftWidth, width: Math.max(leftWidth, textWidth(right, fontSize)) })
  }
  if (candidates.length === 0) return [ellipsize(text, inner, fontSize)]
  const narrowest = Math.min(...candidates.map((candidate) => candidate.width))
  const chosen = candidates
    .filter((candidate) => candidate.width <= narrowest * 1.02)
    .reduce((a, b) => (b.leftWidth > a.leftWidth ? b : a))
  if (chosen.width <= inner) return [chosen.left, chosen.right]
  // Still too wide: keep the balanced split and ellipsize whichever line does
  // not fit (never the right one unconditionally: "Phase-2 Quality" is the
  // long half, and clipping "Verification" would hide the wrong words).
  return [ellipsize(chosen.left, inner, fontSize), ellipsize(chosen.right, inner, fontSize)]
}

/** Longest prefix of `text` that fits `inner`, with a trailing ellipsis. */
function ellipsize(text: string, inner: number, fontSize: number): string {
  if (textWidth(text, fontSize) <= inner) return text
  let cut = text.length
  while (cut > 1 && textWidth(`${text.slice(0, cut - 1)}…`, fontSize) > inner) cut -= 1
  return `${text.slice(0, Math.max(1, cut - 1))}…`
}

/** Caption metrics for a group hex, shared by the layout and the renderer. */
export interface HexCaption {
  lines: string[]
  titleSize: number
  countSize: number
  /** Baseline y of the first title line. */
  titleY: number
  /** Baseline y of the `done/total` line. */
  countY: number
  /** Bottom of the caption block — sprites must start below this. */
  blockBottom: number
}

/**
 * Compute the caption block for a hex centred at (cx, cy) with radius r.
 *
 * The font auto-shrinks: a long thread title ("Prompt Optimization Tracks") is
 * rendered at the largest size at which its balanced two-line wrap still fits
 * inside the hex, instead of being ellipsized at a fixed size. The reference
 * does the same — its long titles are visibly smaller than its short ones — and
 * an ellipsized caption is a real information loss for the user.
 */
export function hexCaption(title: string, cy: number, r: number): HexCaption {
  const maxSize = Math.max(12, Math.min(17, Math.round(r * 0.13)))
  const minSize = 9
  let titleSize = maxSize
  let lines: string[] = []
  for (let size = maxSize; size >= minSize; size -= 1) {
    const wrapped = wrapTitle(title, r, size)
    const inner = captionInner(r, size)
    const widest = Math.max(...wrapped.map((line) => textWidth(line, size)), 0)
    if (widest <= inner && !wrapped.some((line) => line.endsWith('…'))) {
      titleSize = size
      lines = wrapped
      break
    }
    if (size === minSize) {
      // Even the minimum does not fit without truncation: keep the wrap, which
      // `wrapTitle` already ellipsized to the same top-of-box budget.
      titleSize = minSize
      lines = wrapped
    }
  }
  const countSize = Math.max(11, Math.min(15, Math.round(r * 0.1)))
  const titleY = cy - r * 0.6
  const countY = titleY + lines.length * (titleSize + 2) + 3
  return {
    lines,
    titleSize,
    countSize,
    titleY,
    countY,
    blockBottom: countY + 4,
  }
}

/** Smallest sprite worth drawing inside a hex; below this a name is unreadable. */
const SPRITE_MIN = 12
/** Maximum sprites before the rest become a `+N` counter. */
const SPRITE_MAX = 4
/** Interior padding from the polygon: the 1.4 px stroke must never clip content. */
const SPRITE_MARGIN = 3
/** Vertical gap between two sprite rows. */
const SPRITE_ROW_GAP = 4
/** Gap between a sprite's bottom edge and its name's baseline. */
const LABEL_PAD = 2
/** A 4-character ellipsized name still needs this much room; else the row fails. */
const MIN_LABEL_ROOM = 4 * 9 * GLYPH_EM + 2
/** `+N` counter font size and its line box height. */
const COUNTER_SIZE = 10
const COUNTER_LINE = 15
/** Half-width the `+N` counter needs (half of "+9" plus a little air). */
const COUNTER_MIN_HALF = 12

/**
 * Out-parameter for `placeSprites`: what could not be drawn inside this hex.
 *
 * The lookup is by member, not by index: the caller compares `members.length`
 * with `slots.length`, so nothing is silently dropped without a counter.
 */
export interface SpriteOverflow {
  /** Members with no sprite slot in this hex. */
  overflow: number
  /** Baseline y of the `+N` counter; NaN when even the counter does not fit. */
  counterY: number
}

/** Label font size for a sprite of `size` px. */
function labelSizeFor(size: number): number {
  return Math.max(9, Math.min(13, Math.round(size * 0.36)))
}

/** Height of one row: the sprite plus the full box of its name. */
function rowHeightFor(size: number, labelSize: number): number {
  return size + LABEL_PAD + (TEXT_ASCENT + TEXT_DESCENT) * labelSize
}

/**
 * Sprite arrangements to try, most reference-like first.
 *
 * A 3-member hex is normally two on top and one centred below; a single row of
 * three is only a fallback because it squeezes every name. Three rows are the
 * last resort and usually lose on height, which is exactly why the old code's
 * fixed `rows = 2` silently overflowed instead of trying a shape that fits.
 */
function rowPatterns(n: number): number[][] {
  if (n <= 0) return [[]]
  if (n === 1) return [[1]]
  if (n === 2) return [[2], [1, 1]]
  if (n === 3) return [[2, 1], [3], [1, 1, 1]]
  return [[2, 2], [3, 1], [4], [2, 1, 1], [1, 1, 1, 1]]
}

/**
 * Try to place `visible` sprites in `bandTop..bandBottom` at the largest size
 * that keeps every sprite rect AND every name rect inside the polygon.
 *
 * A sprite is a square: its farthest point from the row centre in x is the
 * half-diagonal's x projection, `size / 2`, and that corner sits at the row's
 * top or bottom edge — the same y that is farthest from the hex centre. So
 * testing `|dx| + size / 2 <= hexHalfWidth(r, worstDy)` bounds the corner, not
 * just the centre line.
 *
 * The old code checked only the row's centre against `hexHalfWidth`, so a row
 * near the bottom edge was accepted even though the hexagon tapers to zero
 * half-width there and the name's box (which reaches well above and below its
 * baseline) crossed the sloped edge. This test uses the row's *worst* y — the
 * sprite top, the sprite bottom, the name's top and the name's bottom — so the
 * whole row must fit at the narrowest point it occupies.
 */
function fitRows(
  members: Member[],
  visible: number,
  cx: number,
  cy: number,
  r: number,
  maxSize: number,
  bandTop: number,
  bandBottom: number,
): { slots: HiveSlot[]; counterY: number } | null {
  const hidden = members.length - visible
  const hasCounter = hidden > 0
  const band = bandBottom - bandTop
  if (band <= 0) return null

  // Prefer the arrangement shape first, then the largest sprite that fits it:
  // a 3-member hex stays two-on-top-one-centred even when a single row of three
  // could carry a 3 px larger sprite. The reference reads as a cluster, and a
  // row of three squeezes every name to four characters.
  for (const pattern of rowPatterns(visible)) {
    for (let size = maxSize; size >= SPRITE_MIN; size -= 1) {
      const labelSize = labelSizeFor(size)
      const rowHeight = rowHeightFor(size, labelSize)
      const labelOffset = size / 2 + LABEL_PAD + TEXT_ASCENT * labelSize
      const rows = pattern.length
      const rowsHeight = rows * rowHeight + Math.max(0, rows - 1) * SPRITE_ROW_GAP
      const counterGap = hasCounter && rows > 0 ? SPRITE_ROW_GAP : 0
      const blockHeight = rowsHeight + (hasCounter ? counterGap + COUNTER_LINE : 0)
      if (blockHeight > band) continue
      const blockTop = bandTop + (band - blockHeight) / 2

      const slots: HiveSlot[] = []
      let index = 0
      let ok = true
      for (let row = 0; row < rows && ok; row += 1) {
        const count = pattern[row] as number
        const rowCentre = blockTop + row * (rowHeight + SPRITE_ROW_GAP) + size / 2
        const labelY = rowCentre + labelOffset
        // The narrowest y the row occupies. `hexHalfWidth` shrinks with |dy|,
        // so the farthest extent from the centre is the binding constraint.
        const dyWorst = Math.max(
          Math.abs(rowCentre - size / 2 - cy),
          Math.abs(rowCentre + size / 2 - cy),
          Math.abs(labelY - TEXT_ASCENT * labelSize - cy),
          Math.abs(labelY + TEXT_DESCENT * labelSize - cy),
        )
        if (dyWorst >= r * APOTHEM - 0.5) {
          ok = false
          break
        }
        const half = hexHalfWidth(r, dyWorst) - SPRITE_MARGIN
        if (size / 2 > half) {
          ok = false
          break
        }
        let step = 0
        if (count > 1) {
          // Widest row that still fits at this row's narrowest y, but never so
          // spread that the sprites stop reading as a cluster.
          step = Math.min(size * 1.85, (2 * half - size) / (count - 1))
          if (step < size + 4) {
            ok = false
            break
          }
        }
        const dxMax = count > 1 ? ((count - 1) / 2) * step : 0
        // A name may use the gap to its neighbour, never the whole hex width:
        // that was the bug that made two 131 px labels collide 73 px apart.
        const room = count > 1
          ? Math.min(step - 6, 2 * (half - dxMax) - 4)
          : 2 * half - 4
        if (room < MIN_LABEL_ROOM) {
          ok = false
          break
        }
        for (let col = 0; col < count; col += 1) {
          const member = members[index] as Member
          index += 1
          const dx = count > 1 ? (col - (count - 1) / 2) * step : 0
          slots.push({ member, x: cx + dx, y: rowCentre, size, labelRoom: room, labelY, labelSize })
        }
      }
      if (!ok) continue

      let counterY = Number.NaN
      if (hasCounter) {
        const counterTop = blockTop + rowsHeight + counterGap
        counterY = counterTop + TEXT_ASCENT * COUNTER_SIZE
        const dy = Math.max(
          Math.abs(counterTop - cy),
          Math.abs(counterTop + COUNTER_LINE - cy),
        )
        if (dy >= r * APOTHEM - 0.5 || hexHalfWidth(r, dy) - SPRITE_MARGIN < COUNTER_MIN_HALF) continue
      }
      return { slots, counterY }
    }
  }
  return null
}

/**
 * Place sprites inside a hex so that every sprite *and every name* stays inside
 * the polygon.
 *
 * The block is fitted against the vertical band below the caption and above
 * the bottom edge, and every row is constrained by the actual half-width
 * available at the worst y it occupies (`hexHalfWidth`), including the height
 * of the name's text box. When even a 12 px sprite cannot carry all members,
 * fewer are drawn and `report.overflow` tells the renderer to show `+N`.
 */
export function placeSprites(
  members: Member[],
  cx: number,
  cy: number,
  r: number,
  maxSize: number,
  captionBottom: number,
  report?: SpriteOverflow,
): HiveSlot[] {
  const visibleMax = Math.min(members.length, SPRITE_MAX)
  if (members.length === 0) {
    if (report) {
      report.overflow = 0
      report.counterY = Number.NaN
    }
    return []
  }
  const hexBottom = cy + r * APOTHEM
  const bandTop = Math.max(captionBottom, cy - r * 0.2)
  const bandBottom = hexBottom - SPRITE_MARGIN

  for (let visible = visibleMax; visible >= 0; visible -= 1) {
    const fit = fitRows(members, visible, cx, cy, r, maxSize, bandTop, bandBottom)
    if (!fit) continue
    if (report) {
      report.overflow = members.length - fit.slots.length
      report.counterY = fit.counterY
    }
    return fit.slots
  }
  if (report) {
    report.overflow = members.length
    report.counterY = Number.NaN
  }
  return []
}

/**
 * Layout the hive: one centre hex for the coordinator and up to six group
 * hexes around it. Guarantees (asserted in the tests):
 *   - every polygon vertex is inside `0..width × 0..height`
 *   - no two hexes overlap
 *   - the centre hex is centred on the box
 */
export function layoutHive(input: HiveInput): HiveLayout {
  const width = Math.max(320, input.width)
  const height = Math.max(200, input.height)
  const maxGroups = Math.max(1, Math.min(MAX_GROUPS, input.maxGroups ?? MAX_GROUPS))
  const buckets = resolveBuckets(input.members, input.threads, input.tasks, maxGroups)
  const n = Math.max(1, buckets.length)

  // Pick the arrangement that lets the hexes be LARGEST. The ring is the
  // reference shape and wins on square-ish canvases; the belt wins when the
  // graph gets a letterbox band (the 980x720 panel), where the ring would
  // shrink to unreadable hexes. Trying both is more robust than an aspect
  // threshold: no threshold can know how much a particular panel leaves for
  // the canvas.
  const k = GAP * (CENTRE_SCALE + 1)
  const padX = 10
  const padY = 10

  interface Fit {
    groupR: number
    stretch: number
  }

  /** Largest group radius for one offset table, fitting the box's outer extent. */
  const fitFor = (table: Record<number, Array<[number, number]>>, cap: number): Fit => {
    const offsets = table[n] ?? table[6] ?? RING_ORDER[4] ?? []
    const maxOx = Math.max(0, ...offsets.map(([ox]) => Math.abs(ox)))
    const maxOy = Math.max(0, ...offsets.map(([, oy]) => Math.abs(oy)))
    // Fit against the OUTER extent, never the range: recentring by the range
    // midpoint shrinks the offset magnitude and drives the top hex into the
    // centre hex at n=1 and n=5; the geometry tests cover the n=1..6 sweep.
    // A lopsided hive sits off-centre, which is what the
    // reference does — the coordinator stays centred, groups spread around it.
    const halfSpanX = maxOx * k
    const halfSpanY = maxOy * k
    const fitW = (width / 2 - padX) / (halfSpanX + 1)
    const fitH = (height / 2 - padY) / (halfSpanY + APOTHEM)
    const fitCentreY = (height / 2 - padY) / (CENTRE_SCALE * APOTHEM)
    const fitCentreX = (width / 2 - padX) / CENTRE_SCALE
    const groupR = Math.max(26, Math.min(fitW, fitH, fitCentreY, fitCentreX, cap))
    const naturalHalfW = halfSpanX * groupR + groupR
    const roomHalfW = width / 2 - padX
    // A small stretch closes the gap a wide canvas leaves around a near-square
    // ring. Capped tightly: past ~12% the hexes read as scattered islands
    // rather than a hive (the reference keeps them visibly close).
    const stretch = Math.max(1, Math.min(1.12, roomHalfW / Math.max(1, naturalHalfW)))
    return { groupR, stretch }
  }

  const ringFit = fitFor(RING_ORDER, 200)
  const beltFit = fitFor(BELT_ORDER, 150)
  const useBelt = beltFit.groupR > ringFit.groupR * 1.02
  const arrangement: 'ring' | 'belt' = useBelt ? 'belt' : 'ring'
  const offsets = (useBelt ? BELT_ORDER : RING_ORDER)[n] ?? RING_ORDER[4] ?? []
  const groupR = useBelt ? beltFit.groupR : ringFit.groupR
  // The belt already fills the width, so extra horizontal stretch would only
  // scatter it; the ring may need a little to avoid a narrow column of hexes.
  const stretch = useBelt ? 1 : ringFit.stretch

  const centreR = groupR * CENTRE_SCALE
  const ringDist = k * groupR
  // The coordinator hex is always the centre of the canvas (CONTRACT §6.4 and
  // the geometry test both require it); the ring spreads around it.
  const cx = width / 2
  const cy = height / 2

  // Sprites shrink with the hex so their labels still fit inside it; below
  // ~22 px a name is unreadable, so the graph hides names instead of letting
  // them collide (see `labelBudget`).
  const spriteSize = Math.max(16, Math.min(52, Math.round(groupR * 0.34)))
  const centreSpriteSize = Math.max(28, Math.min(64, Math.round(centreR * 0.5)))

  const groups: HiveGroup[] = buckets.map((bucket, index) => {
    const [ox, oy] = offsets[index % offsets.length] as [number, number]
    const gx = cx + ox * ringDist * stretch
    const gy = cy + oy * ringDist
    const tasks = bucket.tasks
    const done = tasks.filter((t) => t.state === 'done').length
    const total = tasks.length
    const thread = input.threads.find((t) => t.id === bucket.id)
    let state: HiveGroup['state']
    if (bucket.id === '__other') state = 'mixed'
    else if (thread) state = thread.state
    else if (total > 0 && done === total) state = 'done'
    else if (tasks.some((t) => t.state === 'waiting' || t.state === 'blocked')) state = 'waiting'
    else state = 'moving'
    const caption = hexCaption(bucket.title, gy, groupR)
    const overflow: SpriteOverflow = { overflow: 0, counterY: Number.NaN }
    const slots = placeSprites(bucket.members, gx, gy, groupR, spriteSize, caption.blockBottom, overflow)
    return {
      id: bucket.id,
      title: bucket.title,
      done,
      total,
      state,
      cx: gx,
      cy: gy,
      r: groupR,
      points: hexPoints(gx, gy, groupR),
      slots,
      complete: total > 0 && done === total,
      overflow: overflow.overflow,
      overflowY: overflow.counterY,
    }
  })

  // Coordinator sprite: the roster's coordinator, or the first member when a
  // partial snapshot has no coordinator row (so the hive is never empty).
  const coordinatorMember =
    input.members.find((m) => m.role === 'coordinator')
    ?? input.members.find((m) => m.role !== 'monitor')
  const coordinator: HiveSlot | null = coordinatorMember
    ? {
        member: coordinatorMember,
        x: cx,
        y: cy - centreR * 0.16,
        size: centreSpriteSize,
        labelRoom: centreR * 1.4,
        labelY: 0,
        labelSize: 12,
      }
    : null

  return {
    width,
    height,
    centre: { cx, cy, r: centreR, points: hexPoints(cx, cy, centreR) },
    groups,
    coordinator,
    groupRadius: groupR,
    spriteSize,
    centreSpriteSize,
    origin: { x: cx, y: cy },
    arrangement,
  }
}

/** Distance between two hex centres; exposed so tests can assert no overlap. */
export function centreDistance(
  a: { cx: number; cy: number },
  b: { cx: number; cy: number },
): number {
  return Math.hypot(a.cx - b.cx, a.cy - b.cy)
}

/** Minimum centre distance at which two flat-top hexes are tangent. */
export function minNonOverlapDistance(r1: number, r2: number): number {
  return APOTHEM * (r1 + r2)
}
