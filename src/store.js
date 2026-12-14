/**
 * Swarm persistence: one append-only JSONL board per swarm, plus a roster,
 * task/thread records and an append-only event log.
 *
 * Why not `storageDomain`: a bundle installed by directory link is loaded from
 * its own path, and the profile that hosts it cannot resolve `zod` or
 * `@deepseek-ai/dsh-storage-domain` from disk — those ship inside the app
 * archive. So this store uses only Node built-ins, which every host has.
 *
 * Durability model:
 * - The board is append-only. `seq` is assigned under a per-swarm promise chain,
 *   so concurrent posts never share a number.
 * - Each post is one JSON line appended with `fs.appendFile`. The append is
 *   handed to the OS before the call resolves, but it is deliberately NOT
 *   fsynced (only the counter is), so a power cut can still lose recently
 *   written posts. A torn final line is dropped on read, so a crash costs at
 *   most the in-flight post.
 * - `seq` comes from a persisted high-water counter (`counter.json`), never
 *   derived from the board tail — a torn tail line must not cause seq reuse.
 *   Reservation (read max(counter, board) → write counter with fsync + atomic
 *   rename) happens under a cross-instance lock file, then the board line is
 *   appended, so on disk counter >= board max seq always: a failed counter
 *   write fails the post with the board untouched, and a crash between the
 *   two writes leaves a harmless reserved-seq gap. Losing a board line to a
 *   power cut is acceptable; reusing a seq is not.
 * - `events.jsonl` uses the SAME reservation protocol with its own high-water
 *   field (`eventSeq`) in the same counter file. It is one more file rather
 *   than a second counter because the reservation invariant is identical and a
 *   second lock file would double the ways two writers can deadlock.
 * - The roster, meta, tasks and threads are written through `writeJson`, which
 *   renames a temp file into place but does NOT fsync: losing them to a power
 *   cut costs at most one low-value rewrite. That is the accepted trade-off for
 *   those files; only the counter gets the fsync treatment, because it guards
 *   seq uniqueness.
 *
 * Back-compatibility: v0.1 swarm directories have `meta.json` without
 * `goal`/`status`/`updatedAt`, a roster without `role`/`seed`, and no
 * tasks/threads/events files at all. Reads derive the defaults in memory and
 * never rewrite the old files; only an explicit mutation writes, and it writes
 * a superset record. `src/shared/snapshot.js` owns the derivation of the
 * CONTRACT §3 shape from these raw records, so this file stays a plain
 * key-value/JSONL store with no opinion about the panel.
 */
import { appendFile, mkdir, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'

/** Root directory for this plugin's data. */
const DEFAULT_ROOT = () => {
  const home = process.env.DSH_HOME || join(process.env.HOME || '.', '.dsh')
  return join(home, 'storages', 'dsh-swarm')
}

/** Swarm statuses accepted by `setStatus` (CONTRACT §3). */
const SWARM_STATUSES = new Set(['idle', 'live', 'done'])

/** Default cap for `readEvents` (CONTRACT §4: replay needs up to 4000). */
export const EVENT_READ_LIMIT = 4000

/**
 * One swarm's directory name. `encodeURIComponent` keeps path separators out
 * of the segment, but it leaves `.` and `..` unchanged — and `join(root,
 * 'swarms', '..')` escapes the storage root. Reject those (and empty ids)
 * rather than letting an HTTP `?swarm=` or a caller write at the root.
 */
function swarmDirName(swarmId) {
  if (
    typeof swarmId !== 'string'
    || swarmId === ''
    || swarmId === '.'
    || swarmId === '..'
    || swarmId.includes('\u0000')
    || swarmId.includes('/')
    || swarmId.includes('\\')
  ) {
    throw new RangeError(`invalid swarm id '${String(swarmId)}'`)
  }
  const name = encodeURIComponent(swarmId)
  if (name === '.' || name === '..' || name === '') throw new RangeError(`invalid swarm id '${swarmId}'`)
  return name
}

/** One swarm's on-disk layout. */
function swarmPaths(root, swarmId) {
  const dir = join(root, 'swarms', swarmDirName(swarmId))
  return {
    dir,
    board: join(dir, 'board.jsonl'),
    counter: join(dir, 'counter.json'),
    roster: join(dir, 'roster.json'),
    meta: join(dir, 'meta.json'),
    tasks: join(dir, 'tasks.json'),
    threads: join(dir, 'threads.json'),
    events: join(dir, 'events.jsonl'),
  }
}

/**
 * Read a JSON file, returning `fallback` only when it does not exist.
 *
 * A permission/IO error or corrupt JSON propagates instead of becoming
 * `fallback`: silently treating a corrupt roster/tasks file as empty would
 * make the next mutation overwrite it and lose every record in it. Callers
 * that can heal a damaged file (the seq counter) catch this themselves.
 */
async function readJson(path, fallback) {
  let text
  try {
    text = await readFile(path, 'utf8')
  } catch (error) {
    if (error && error.code === 'ENOENT') return fallback
    throw error
  }
  try {
    return JSON.parse(text)
  } catch (error) {
    throw new Error(`corrupt JSON record ${path}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/**
 * Temp-file name for an atomic write. Unique per attempt (not per process):
 * two SwarmStore instances in one process share `process.pid`, so a pid-only
 * suffix would make concurrent writes collide on the same temp file.
 */
function tempName(path) {
  return `${path}.${process.pid}.${randomUUID()}.tmp`
}

/** Write a JSON file atomically through a temp sibling and a rename. */
async function writeJson(path, value) {
  await mkdir(dirname(path), { recursive: true })
  const temp = tempName(path)
  try {
    await writeFile(temp, JSON.stringify(value, null, 2), 'utf8')
    await rename(temp, path)
  } catch (error) {
    await rm(temp, { force: true }).catch(() => {})
    throw error
  }
}

/**
 * Write the high-water counter: fsync the temp file, then atomically rename it
 * into place, so after a crash the counter on disk is either the old or the new
 * value — never partial. A failure here must propagate and fail the post.
 *
 * `eventSeq` is preserved verbatim when the caller does not advance it, so a
 * board append can never reset the event high-water mark (and vice versa). It is
 * omitted from the file when zero so a swarm that has never emitted an event
 * keeps the exact v0.1 `{ "seq": n }` shape on disk.
 */
async function writeCounterFile(path, seq, eventSeq = 0) {
  await mkdir(dirname(path), { recursive: true })
  const temp = tempName(path)
  const payload = Number.isInteger(eventSeq) && eventSeq > 0 ? { seq, eventSeq } : { seq }
  const handle = await open(temp, 'w')
  try {
    await handle.writeFile(JSON.stringify(payload), 'utf8')
    await handle.sync()
  } catch (error) {
    await handle.close().catch(() => {})
    await rm(temp, { force: true }).catch(() => {})
    throw error
  }
  await handle.close()
  await rename(temp, path)
}

/**
 * Read both high-water marks from the counter file. The counter is
 * authoritative when present and holds an integer (a float or other junk is
 * corrupt and ignored, because a non-integer seq would violate the tool schema
 * downstream). Missing or unreadable → 0, which the file scan then raises.
 */
async function readCounterValues(paths) {
  // A corrupt counter is recoverable: the board/event scans below raise the
  // floor again. Do not let it wedge every append.
  let existing
  try {
    existing = await readJson(paths.counter, undefined)
  } catch {
    existing = undefined
  }
  return {
    seq: existing && Number.isInteger(existing.seq) ? existing.seq : 0,
    eventSeq: existing && Number.isInteger(existing.eventSeq) ? existing.eventSeq : 0,
  }
}

/**
 * Read the high-water seq for one append-only file, reconciled against the
 * file's max seq. The counter value is a floor, so a counter that lags the file
 * — a crash in some historical write order, or a hand-repaired file — heals
 * instead of reusing an on-disk seq. This runs under the reservation lock, so
 * every writer sees the same truth. The per-instance cache only skips the file
 * scan (the O(n) part); the tiny counter.json read is never skipped. It is
 * refreshed under the same lock, so it can never be ahead of what any writer
 * committed.
 *
 * @param {object} paths
 * @param {Map<string, number>} cache
 * @param {string} swarmId
 * @param {string} file append-only JSONL file to scan for a higher floor
 * @param {number} floor the counter value (`seq` or `eventSeq`)
 */
async function readHighWater(paths, cache, swarmId, file, floor) {
  let seq = Number.isInteger(floor) ? floor : 0
  const cached = cache.get(swarmId)
  // The cache may only short-circuit when the counter file actually backs it.
  // With the counter missing (`floor === 0`) the cache can be stale-low — a
  // second instance, or a hand-repaired directory, may have written further
  // ahead — and trusting it would hand out a seq that already exists on disk.
  // A missing counter is already an abnormal path, so the extra scan is free
  // where it matters and never runs on the normal append path.
  if (seq > 0 && Number.isInteger(cached) && cached >= seq) {
    return cached
  }
  try {
    const text = await readFile(file, 'utf8')
    for (const row of parseBoard(text)) {
      if (Number.isInteger(row.seq) && row.seq > seq) seq = row.seq
    }
  } catch {
    // No file yet: a fresh swarm starting from 0.
  }
  cache.set(swarmId, seq)
  return seq
}

/**
 * Run `critical` while holding the swarm's exclusive lock file, so two
 * SwarmStore instances in the same process (or two processes) cannot
 * interleave their work: the per-instance `serial()` chain only serializes one
 * instance. The lock is taken with O_EXCL (`'wx'`) creation; a lock older than
 * LOCK_STALE_MS is considered abandoned (its holder crashed) and is broken.
 * The wait deadline is strictly greater than LOCK_STALE_MS (see
 * LOCK_WAIT_MS), so a waiter always outlives the staleness horizon: a crashed
 * holder's lock is guaranteed breakable before the waiter gives up.
 */
const LOCK_STALE_MS = 10_000
const LOCK_WAIT_MS = LOCK_STALE_MS + 2_000

/**
 * Lock timing constants, exported for tests: the invariant
 * `LOCK_WAIT_MS > LOCK_STALE_MS` must hold, or a waiter could time out while
 * the holder's lock still looks fresh — every post failing for a window
 * after a crash.
 */
export const LOCK_TIMING = { staleMs: LOCK_STALE_MS, waitMs: LOCK_WAIT_MS }

async function withLock(paths, critical) {
  const lockPath = `${paths.counter}.lock`
  await mkdir(paths.dir, { recursive: true })
  const deadline = Date.now() + LOCK_WAIT_MS
  for (;;) {
    const token = await tryTakeLock(lockPath)
    if (token) {
      try {
        return await critical()
      } finally {
        await releaseLock(lockPath, token).catch(() => {})
      }
    }
    if (Date.now() > deadline) throw new Error('swarm lock timeout')
    await new Promise(resolve => setTimeout(resolve, 5))
  }
}

/**
 * Release a lock only when it is still ours. If the lock was declared stale
 * and broken while this critical section was running (e.g. a slow fsync), the
 * lock file now belongs to another writer; deleting it would let a third
 * writer in alongside that one.
 */
async function releaseLock(lockPath, token) {
  try {
    const current = await readFile(lockPath, 'utf8')
    if (current !== token) return
  } catch {
    return
  }
  await rm(lockPath, { force: true }).catch(() => {})
}

/** O_EXCL lock attempt; breaks the lock when it is stale. Returns its token. */
async function tryTakeLock(lockPath) {
  const token = `${process.pid}:${randomUUID()}`
  try {
    const handle = await open(lockPath, 'wx')
    await handle.writeFile(token, 'utf8')
    await handle.close()
    return token
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
    const stats = await stat(lockPath).catch(() => null)
    if (stats && Date.now() - stats.mtimeMs < LOCK_STALE_MS) return undefined
    // Move the stale lock out of the way atomically. Only one waiter can win
    // the rename, so two waiters cannot both delete each other's fresh lock
    // (the old `rm` + retry loop could, after a stale lock).
    const staleToken = await readFile(lockPath, 'utf8').catch(() => null)
    const stalePath = `${lockPath}.stale.${process.pid}.${randomUUID()}`
    try {
      await rename(lockPath, stalePath)
    } catch {
      return undefined
    }
    const movedToken = await readFile(stalePath, 'utf8').catch(() => null)
    if (staleToken !== null && movedToken !== staleToken) {
      // The lock changed between the staleness test and our rename: we moved a
      // live lock. Put it back if the path is still free.
      if (movedToken !== null) {
        await writeFile(lockPath, movedToken, { flag: 'wx' }).catch(() => {})
      }
    }
    await rm(stalePath, { force: true }).catch(() => {})
    // Retry the exclusive create immediately on the next loop pass.
    return undefined
  }
}

/**
 * Repair a torn JSONL tail before appending: a crash mid-append can leave a
 * final line without its `\n`. Appending after such a fragment would splice
 * the new record onto the fragment — one long corrupt line that parseBoard
 * drops, silently losing the new record and reusing its seq. If the file is
 * non-empty and does not end with `\n`, append one newline first. Must run
 * under the same lock as the append that follows.
 */
async function repairTail(file) {
  const stats = await stat(file).catch(() => null)
  if (!stats || stats.size === 0) return
  const handle = await open(file, 'r')
  try {
    const buffer = Buffer.alloc(1)
    const { bytesRead } = await handle.read({ buffer, position: stats.size - 1 })
    if (bytesRead === 1 && buffer[0] !== 0x0a) {
      await appendFile(file, '\n', 'utf8')
    }
  } finally {
    await handle.close()
  }
}

/**
 * Parse a JSONL file, dropping a torn trailing line.
 * @returns {Array<object>}
 */
function parseBoard(text) {
  const out = []
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (trimmed === '') continue
    try {
      out.push(JSON.parse(trimmed))
    } catch {
      // A torn write from a crash; the rest of the file is still valid.
    }
  }
  return out
}

/** Highest integer `seq` in a parsed JSONL log (0 when empty/none). */
function highestSeq(rows) {
  let max = 0
  for (const row of rows) {
    if (Number.isInteger(row?.seq) && row.seq > max) max = row.seq
  }
  return max
}

/**
 * Normalize a meta record to the CONTRACT §3 swarm shape *in memory only*.
 *
 * v0.1 meta has only `{swarmId, title, createdAt}`. Deriving `goal: null`,
 * `status: 'idle'` and `updatedAt: createdAt` here is what makes an old swarm
 * directory render as a valid v2 snapshot without rewriting its file.
 *
 * @param {object} meta raw record from disk (may be a v0.1 one)
 * @param {string} swarmId
 * @returns {object}
 */
function normalizeMeta(meta, swarmId) {
  const raw = meta && typeof meta === 'object' && !Array.isArray(meta) ? meta : {}
  const intOr = (value, fallback) => (Number.isFinite(value) ? Math.trunc(Number(value)) : fallback)
  const createdAt = intOr(raw.createdAt, 0)
  return {
    ...raw,
    swarmId: typeof raw.swarmId === 'string' && raw.swarmId !== '' ? raw.swarmId : swarmId,
    title: typeof raw.title === 'string' ? raw.title : '',
    goal: raw.goal && typeof raw.goal === 'object' && !Array.isArray(raw.goal)
      ? { title: String(raw.goal.title ?? ''), description: String(raw.goal.description ?? '') }
      : null,
    status: SWARM_STATUSES.has(raw.status) ? raw.status : 'idle',
    createdAt,
    updatedAt: intOr(raw.updatedAt, createdAt),
    inheritedFrom: raw.inheritedFrom && typeof raw.inheritedFrom === 'object' && !Array.isArray(raw.inheritedFrom)
      ? raw.inheritedFrom
      : null,
  }
}

/** Reads and writes one swarm's records. */
export class SwarmStore {
  /** @param {string} [root] Overrides the data root; used by tests. */
  constructor(root = DEFAULT_ROOT()) {
    this.root = root
    /** @type {Map<string, Promise<unknown>>} per-swarm write chain */
    this.chains = new Map()
    /** @type {Map<string, object[]>} parsed board cache */
    this.boardCache = new Map()
    /** @type {Map<string, object[]>} parsed event-log cache */
    this.eventsCache = new Map()
    /**
     * In-memory counter cache, keyed by swarmId. Reserve-and-append is the
     * only mutating path, so after the first load this cache tracks the
     * high-water mark without rescanning the board file (the cross-instance
     * lock re-reads counter.json each reservation; the cache only skips the
     * board scan, never the authoritative counter).
     * @type {Map<string, number>}
     */
    this.counterCache = new Map()
    /** @type {Map<string, number>} event-seq twin of `counterCache` */
    this.eventCounterCache = new Map()
  }

  /**
   * Serialize writes per swarm so seq assignment cannot interleave.
   *
   * This chain is in-process only (a second SwarmStore instance has its own);
   * the cross-instance guarantee for the append-only files comes from
   * `withLock`. Every mutating method routes through here so that two awaits in
   * one host can never observe a half-applied roster or task write.
   */
  serial(swarmId, operation) {
    const previous = this.chains.get(swarmId) ?? Promise.resolve()
    const next = previous.then(operation, operation)
    // Keep the chain alive but never reject it, so one failure cannot poison it.
    this.chains.set(swarmId, next.catch(() => {}))
    return next
  }

  paths(swarmId) {
    return swarmPaths(this.root, swarmId)
  }

  // ── swarm meta ──────────────────────────────────────────────────────────

  /**
   * Read one swarm's meta with v0.1 defaults derived in memory.
   * @returns {Promise<object | undefined>} `{swarmId,title,goal,status,createdAt,updatedAt,inheritedFrom,seq}`
   */
  async getSwarm(swarmId) {
    const meta = await readJson(this.paths(swarmId).meta, undefined)
    if (!meta) return undefined
    const board = await this.readBoard(swarmId)
    return { ...normalizeMeta(meta, swarmId), seq: highestSeq(board) }
  }

  /**
   * Create the swarm when absent; returns the record.
   *
   * Runs on the serial chain because "read, then create" is a check-then-act:
   * two concurrent callers would otherwise both see no meta and both write,
   * and the second write would drop fields the first one set.
   */
  async ensureSwarm(swarmId, title = '') {
    return this.serial(swarmId, async () => {
      const existing = await readJson(this.paths(swarmId).meta, undefined)
      if (existing) return this.getSwarm(swarmId)
      const now = Date.now()
      const record = {
        swarmId,
        title,
        goal: null,
        status: 'idle',
        createdAt: now,
        updatedAt: now,
      }
      await writeJson(this.paths(swarmId).meta, record)
      return { ...record, seq: 0 }
    })
  }

  async setTitle(swarmId, title) {
    return this.updateMeta(swarmId, { title: String(title ?? '') })
  }

  /**
   * Set or clear the goal. `null` clears it (CONTRACT §3: `goal | null`); a
   * partial object keeps whatever was there, so `{title}` alone does not wipe a
   * description the coordinator wrote earlier.
   *
   * @param {string} swarmId
   * @param {{title?: string, description?: string} | null} goal
   */
  async setGoal(swarmId, goal) {
    if (goal === null || goal === undefined) {
      return this.updateMeta(swarmId, { goal: null })
    }
    if (typeof goal !== 'object') throw new TypeError('goal must be an object or null')
    // Read the previous goal INSIDE the serial section: reading it outside
    // would let two concurrent partial updates both start from the same old
    // value, and the loser's field would silently vanish.
    return this.mutateMeta(swarmId, (previous) => {
      const current = previous.goal ?? null
      return {
        goal: {
          title: goal.title === undefined ? current?.title ?? '' : String(goal.title),
          description: goal.description === undefined
            ? current?.description ?? ''
            : String(goal.description),
        },
      }
    })
  }

  /**
   * Set the swarm status (CONTRACT §3 `SwarmStatus`). Rejects an unknown value
   * rather than silently coercing: a typo'd status would otherwise leave the
   * swarm looking idle and the stall monitor disabled, with nothing in the log.
   *
   * @param {string} swarmId
   * @param {'idle'|'live'|'done'} status
   */
  async setStatus(swarmId, status) {
    if (!SWARM_STATUSES.has(status)) {
      throw new TypeError(`unknown swarm status '${status}' (expected idle|live|done)`)
    }
    return this.updateMeta(swarmId, { status })
  }

  /**
   * Read-modify-write the meta file under the serial chain, stamping
   * `updatedAt`. Absent meta is created first so a mutation never writes a
   * record without `createdAt`/`swarmId` (which `getSwarm` and `listSwarms`
   * both key off).
   *
   * @param {string} swarmId
   * @param {object} patch fields to merge into the stored record
   * @returns {Promise<object>} the normalized record, including `seq`
   */
  async updateMeta(swarmId, patch) {
    return this.mutateMeta(swarmId, () => patch)
  }

  /**
   * Read-modify-write the meta file inside ONE serial section, letting the
   * patch be computed from the record currently on disk. `updateMeta` is the
   * plain-merge form of this; `setGoal` uses it to merge a partial goal without
   * a read-then-write race.
   *
   * @param {string} swarmId
   * @param {(previous: object) => object} computePatch
   * @returns {Promise<object>} the normalized record, including `seq`
   */
  async mutateMeta(swarmId, computePatch) {
    return this.serial(swarmId, async () => {
      const raw = await readJson(this.paths(swarmId).meta, undefined)
      const base = raw ?? { swarmId, title: '', createdAt: Date.now() }
      const next = { ...base, ...computePatch(base), updatedAt: Date.now() }
      await writeJson(this.paths(swarmId).meta, next)
      return this.getSwarm(swarmId)
    })
  }

  /**
   * Record that this swarm was forked from another one. The record is stored
   * verbatim under `meta.inheritedFrom` and rides out through `getSwarm`'s
   * `{ ...meta }` spread, so callers can show lineage without a second read.
   *
   * The store deliberately does not interpret the record: it neither fills in
   * nor strips fields, so the shape below is a caller-side contract, not an
   * enforced one. That matters for `posts` and `reason`, which exist as a pair:
   * `posts` is the number of posts ACTUALLY copied (0 when the copy was
   * refused), and `reason` disambiguates the two states that both report 0 —
   * a parent board that was genuinely empty (`imported`) and a copy refused
   * because this swarm had already posted on its own (`board-not-empty`).
   * `reason` is optional because records written before it existed are still
   * read by the panel and the tool schema.
   * @param {{swarmId: string, atSeq: number, atTime: number, posts: number, reason?: 'imported' | 'board-not-empty'}} record
   * @returns {Promise<object>} the written meta record
   */
  async setInheritedFrom(swarmId, record) {
    return this.updateMeta(swarmId, { inheritedFrom: record })
  }

  /** Every swarm this machine knows about, most recently active first. */
  async listSwarms() {
    const dir = join(this.root, 'swarms')
    if (!existsSync(dir)) return []
    const { readdir } = await import('node:fs/promises')
    const entries = await readdir(dir, { withFileTypes: true })
    const out = []
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      let swarmId
      try {
        swarmId = decodeURIComponent(entry.name)
      } catch {
        // Not a directory this store wrote (an undecodable percent escape or a
        // stray directory): skip it instead of making every swarm unreadable.
        continue
      }
      if (swarmId === '.' || swarmId === '..' || swarmId === '') continue
      try {
        const record = await this.getSwarm(swarmId)
        if (record) out.push(record)
      } catch {
        // One unreadable swarm directory must not hide every other swarm
        // (nor stop the stall sweep or the panel's fallback lookup).
      }
    }
    // `updatedAt` first, not `createdAt`: a swarm resumed after a fork or an
    // upgrade is the "most recent" one the panel should open, even though its
    // creation time is older than a swarm that has never been touched again.
    return out.sort((a, b) =>
      (b.updatedAt ?? b.createdAt) - (a.updatedAt ?? a.createdAt)
      || b.createdAt - a.createdAt
      || String(b.swarmId).localeCompare(String(a.swarmId)))
  }

  /** True when this swarm has been created (its meta file exists). */
  async hasSwarm(swarmId) {
    if (typeof swarmId !== 'string' || swarmId === '') return false
    try {
      return existsSync(this.paths(swarmId).meta)
    } catch {
      return false
    }
  }

  /** The swarm id a caller should default to when none was passed. */
  async mostRecentSwarmId() {
    const swarms = await this.listSwarms()
    return swarms[0]?.swarmId
  }

  // ── board ───────────────────────────────────────────────────────────────

  /**
   * Read the board, using a cache keyed by file mtime-independent line count.
   * @returns {Promise<object[]>}
   */
  async readBoard(swarmId) {
    const path = this.paths(swarmId).board
    try {
      const text = await readFile(path, 'utf8')
      const rows = parseBoard(text)
      this.boardCache.set(swarmId, rows)
      return rows
    } catch (error) {
      if (error && error.code === 'ENOENT') {
        this.boardCache.delete(swarmId)
        return []
      }
      throw error
    }
  }

  /** @returns {Promise<object | undefined>} */
  async getPost(swarmId, seq) {
    const rows = await this.readBoard(swarmId)
    return rows.find(row => row.seq === seq)
  }

  /** Idempotency lookup by request id. */
  async findPostByRequestId(swarmId, requestId) {
    if (!requestId) return undefined
    const rows = await this.readBoard(swarmId)
    return rows.find(row => row.requestId === requestId)
  }

  /**
   * Append one post. The whole mutation — seq reservation, counter commit,
   * torn-tail repair, and the board append — runs as ONE critical section,
   * held under the swarm's cross-instance lock file (the per-instance
   * `serial()` chain serializes this instance; the lock file serializes every
   * instance). Reservation commits the counter (fsync + atomic rename) BEFORE
   * the board line, so on disk counter >= board max seq always; the append is
   * inside the same section, so board lines land in seq order. The in-memory
   * counter cache keeps the normal path off the board rescan.
   *
   * Missing CONTRACT §3 fields are defaulted here rather than trusted from the
   * caller: `time` (a post with no timestamp renders as 1970 on the Board),
   * `kind` (v0.1 posts read as 'post'), `author` and `mentions`. A caller that
   * supplies them is never overridden.
   *
   * @returns {Promise<object>} the stored post
   */
  async appendPost(swarmId, post) {
    const paths = this.paths(swarmId)
    return this.serial(swarmId, () =>
      withLock(paths, () => this.appendPostLocked(paths, swarmId, post)),
    )
  }

  /**
   * Append one post unless a post with the same `requestId` already exists.
   * The dedupe check and the append share ONE lock, so two concurrent callers
   * racing on the same idempotency key cannot both append.
   * @returns {Promise<{post: object, duplicate: boolean}>}
   */
  async appendPostOnce(swarmId, post) {
    const paths = this.paths(swarmId)
    return this.serial(swarmId, () =>
      withLock(paths, async () => {
        if (post?.requestId) {
          const existing = (await this.readBoard(swarmId)).find(row => row.requestId === post.requestId)
          if (existing) return { post: existing, duplicate: true }
        }
        return { post: await this.appendPostLocked(paths, swarmId, post), duplicate: false }
      }),
    )
  }

  /** The body of one post append; caller holds the serial chain and lock. */
  async appendPostLocked(paths, swarmId, post) {
    // Reserve the seq and commit the counter FIRST (fsync + atomic rename): if
    // that write fails, the board is untouched and the post fails cleanly. A
    // crash between the two writes leaves a harmless gap (a reserved seq with
    // no post) — counter >= board max seq on disk always, so a seq is never
    // reused.
    const counter = await readCounterValues(paths)
    const seq = (await readHighWater(paths, this.counterCache, swarmId, paths.board, counter.seq)) + 1
    // Preserve the event high-water mark: a board append must never reset it,
    // or the next appendEvent would reuse an event seq.
    await writeCounterFile(paths.counter, seq, counter.eventSeq)
    this.counterCache.set(swarmId, seq)
    const stored = {
      ...post,
      seq,
      time: Number.isFinite(post?.time) ? Number(post.time) : Date.now(),
      kind: typeof post?.kind === 'string' ? post.kind : 'post',
      author: typeof post?.author === 'string' ? post.author : '',
      mentions: Array.isArray(post?.mentions) ? post.mentions : [],
    }
    // Repair a torn (newline-less) tail BEFORE appending, or the new line
    // would splice onto the fragment and be lost on parse.
    await repairTail(paths.board)
    await appendFile(paths.board, JSON.stringify(stored) + '\n', 'utf8')
    this.boardCache.delete(swarmId)
    return stored
  }

  /**
   * Copy a batch of posts into an EMPTY board, preserving each post's seq.
   *
   * Used when a Session forks: the child swarm inherits the parent's board up
   * to the fork point instead of starting blank. Seq values are carried over
   * verbatim (never renumbered), so inherited posts keep the numbers the parent
   * board and any quoted "@#12" reference already use.
   *
   * Runs as ONE critical section under the same cross-instance lock as
   * `appendPost`, plus this instance's `serial()` chain. Ordering inside it
   * mirrors `appendPost`'s invariant — counter BEFORE board — so a crash
   * leaves counter >= board max seq and the next append never reuses a seq.
   * An empty board is a precondition, not a best effort: once any post exists
   * this returns `{copied: 0, reason: 'board-not-empty'}` and writes no posts,
   * so a re-run can never duplicate or interleave into a live board.
   *
   * `meta.json` is established FIRST, before the board write, and only when
   * absent. This is load-bearing rather than tidiness: `getSwarm()` and
   * `listSwarms()` both key off the meta file, so a board without one is a
   * swarm that exists on disk and is invisible to every reader — the exact
   * "panel is blank but the history is there" failure this method exists to
   * fix. Creating it first means every crash window leaves a READABLE swarm:
   * dying before the board append yields a visible, empty swarm that the next
   * import fills in truthfully; dying after it yields a visible swarm with its
   * posts. The reverse order (meta last) leaves a swarm holding a full board
   * that nothing can see, and the `board-not-empty` refusal returns before it
   * could ever be repaired.
   *
   * Accepted trade-off, per review: in the narrow window where the board was
   * copied but the lineage was not yet recorded, the retry sees a non-empty
   * board, is refused, and records `{posts: 0, reason: 'board-not-empty'}`.
   * That understates the copy, and an understatement is the safe direction —
   * claiming a copy that never happened is the defect this path replaced.
   *
   * @param {Array<{seq: number}>} posts
   * @returns {Promise<{copied: number, reason?: 'board-not-empty'}>}
   */
  async importPosts(swarmId, posts) {
    if (!Array.isArray(posts) || posts.length === 0) return { copied: 0 }
    const paths = this.paths(swarmId)
    return this.serial(swarmId, () =>
      withLock(paths, async () => {
        // Make the swarm readable before anything is written to the board, and
        // never overwrite an existing record: `title` and `inheritedFrom` are
        // written by other methods and must survive this one.
        if (!(await readJson(paths.meta, undefined))) {
          const now = Date.now()
          await writeJson(paths.meta, {
            swarmId,
            title: '',
            goal: null,
            status: 'idle',
            createdAt: now,
            updatedAt: now,
          })
        }
        // The emptiness check must happen INSIDE the lock: a concurrent
        // appendPost between the check and the write would otherwise be
        // duplicated or interleaved.
        if ((await this.readBoard(swarmId)).length > 0) {
          return { copied: 0, reason: 'board-not-empty' }
        }
        const maxSeq = posts.reduce(
          (max, row) => (Number.isInteger(row?.seq) && row.seq > max ? row.seq : max), 0)
        // Commit the counter FIRST, exactly as appendPost does: the next
        // appendPost must reserve maxSeq + 1 even if the board write dies.
        const counter = await readCounterValues(paths)
        await writeCounterFile(paths.counter, maxSeq, counter.eventSeq)
        this.counterCache.set(swarmId, maxSeq)
        // A torn tail cannot exist on a board we just proved empty, but the
        // repair keeps this path identical to appendPost's write sequence.
        await repairTail(paths.board)
        await appendFile(paths.board, posts.map(row => JSON.stringify(row) + '\n').join(''), 'utf8')
        this.boardCache.delete(swarmId)
        return { copied: posts.length }
      }),
    )
  }

  /** Read posts with `seq > since`, ascending, capped at `limit`. */
  async readPosts(swarmId, since = 0, limit = 50) {
    const rows = await this.readBoard(swarmId)
    const latestSeq = highestSeq(rows)
    const filtered = rows.filter(row => row.seq > since)
    const truncated = filtered.length > limit
    return {
      posts: truncated ? filtered.slice(0, limit) : filtered,
      latestSeq,
      truncated,
    }
  }

  // ── roster ──────────────────────────────────────────────────────────────

  /** @returns {Promise<object[]>} */
  async listMembers(swarmId) {
    const roster = await readJson(this.paths(swarmId).roster, { members: [] })
    return Array.isArray(roster.members) ? roster.members : []
  }

  /** @returns {Promise<object | undefined>} */
  async getMember(swarmId, name) {
    const members = await this.listMembers(swarmId)
    return members.find(member => member.name === name)
  }

  /**
   * Replace one member row, or append it when absent.
   *
   * The row is stored as given: v2 fields (`role`, `group`, `threadId`,
   * `taskId`, `model`, `provider`, `retiredAt`, `seed`) are the runtime's to
   * set, and v0.1 rows without them stay readable. Deriving defaults belongs to
   * `buildSnapshot`, so there is exactly one place that decides what a missing
   * `role` means.
   */
  async putMember(swarmId, member) {
    return this.serial(swarmId, async () => {
      const members = await this.listMembers(swarmId)
      const index = members.findIndex(current => current.name === member.name)
      if (index >= 0) members[index] = member
      else members.push(member)
      await writeJson(this.paths(swarmId).roster, { members })
      return member
    })
  }

  /** Apply a change to one member row. */
  async updateMember(swarmId, name, change) {
    return this.serial(swarmId, async () => {
      const members = await this.listMembers(swarmId)
      const index = members.findIndex(member => member.name === name)
      if (index < 0) throw new Error(`no member named '${name}'`)
      members[index] = change(members[index])
      await writeJson(this.paths(swarmId).roster, { members })
      return members[index]
    })
  }

  // ── wait handles ────────────────────────────────────────────────────────

  /** Park one waiter. One handle per member; parking again replaces it. */
  async putWait(swarmId, wait) {
    return this.serial(swarmId, async () => {
      const roster = await readJson(this.paths(swarmId).roster, { members: [], waits: [] })
      const waits = Array.isArray(roster.waits) ? roster.waits : []
      const index = waits.findIndex(current => current.member === wait.member)
      if (index >= 0) waits[index] = wait
      else waits.push(wait)
      await writeJson(this.paths(swarmId).roster, { ...roster, waits })
      return wait
    })
  }

  async clearWait(swarmId, member) {
    return this.serial(swarmId, async () => {
      const roster = await readJson(this.paths(swarmId).roster, { members: [], waits: [] })
      const waits = Array.isArray(roster.waits) ? roster.waits : []
      const next = waits.filter(wait => wait.member !== member)
      if (next.length === waits.length) return false
      await writeJson(this.paths(swarmId).roster, { ...roster, waits: next })
      return true
    })
  }

  /** @returns {Promise<object[]>} */
  async listWaits(swarmId) {
    const roster = await readJson(this.paths(swarmId).roster, { members: [], waits: [] })
    return Array.isArray(roster.waits) ? roster.waits : []
  }

  // ── tasks ───────────────────────────────────────────────────────────────

  /**
   * Read one swarm's task records.
   *
   * Stored as a bare JSON array (there is no ordering requirement: the panel
   * sorts by `updatedAt` and the Graph groups by `threadId`). A missing file is
   * a v0.1 swarm with no tasks yet, not an error. The `{tasks: [...]}` wrapper
   * is also accepted on read so a hand-written or future file still loads.
   *
   * @returns {Promise<object[]>}
   */
  async listTasks(swarmId) {
    const stored = await readJson(this.paths(swarmId).tasks, [])
    if (Array.isArray(stored)) return stored
    if (stored && Array.isArray(stored.tasks)) return stored.tasks
    return []
  }

  /** @returns {Promise<object | undefined>} */
  async getTask(swarmId, id) {
    const tasks = await this.listTasks(swarmId)
    return tasks.find(task => task.id === id)
  }

  /**
   * Insert or replace one task record (upsert by `id`).
   *
   * The store does not validate the state machine or recompute thread state —
   * that is `runtime.createTask/updateTask` (CONTRACT §5). It does stamp
   * `updatedAt` when the caller omitted it, because a task row with no timestamp
   * sorts to the top of the Overview forever.
   *
   * @param {string} swarmId
   * @param {{id: string}} task
   * @returns {Promise<object>} the stored task
   */
  async putTask(swarmId, task) {
    if (!task || typeof task !== 'object') throw new TypeError('task must be an object')
    if (typeof task.id !== 'string' || task.id === '') throw new TypeError('task.id is required')
    return this.serial(swarmId, async () => {
      const tasks = await this.listTasks(swarmId)
      const stored = {
        ...task,
        updatedAt: Number.isFinite(task.updatedAt) ? Number(task.updatedAt) : Date.now(),
      }
      const index = tasks.findIndex(current => current.id === stored.id)
      if (index >= 0) tasks[index] = stored
      else tasks.push(stored)
      await writeJson(this.paths(swarmId).tasks, tasks)
      return stored
    })
  }

  // ── threads ─────────────────────────────────────────────────────────────

  /**
   * Read one swarm's thread records. Same storage and tolerance as
   * `listTasks`: a bare array, with `{threads: [...]}` accepted on read.
   *
   * @returns {Promise<object[]>}
   */
  async listThreads(swarmId) {
    const stored = await readJson(this.paths(swarmId).threads, [])
    if (Array.isArray(stored)) return stored
    if (stored && Array.isArray(stored.threads)) return stored.threads
    return []
  }

  /** @returns {Promise<object | undefined>} */
  async getThread(swarmId, id) {
    const threads = await this.listThreads(swarmId)
    return threads.find(thread => thread.id === id)
  }

  /**
   * Insert or replace one thread record (upsert by `id`).
   *
   * `taskIds` is normalized to a string array so the UI's `done/total`
   * arithmetic never has to defend against a caller that passed a Set or
   * `undefined`. State recomputation belongs to the runtime.
   *
   * @param {string} swarmId
   * @param {{id: string}} thread
   * @returns {Promise<object>} the stored thread
   */
  async putThread(swarmId, thread) {
    if (!thread || typeof thread !== 'object') throw new TypeError('thread must be an object')
    if (typeof thread.id !== 'string' || thread.id === '') throw new TypeError('thread.id is required')
    return this.serial(swarmId, async () => {
      const threads = await this.listThreads(swarmId)
      const stored = {
        ...thread,
        taskIds: Array.isArray(thread.taskIds) ? thread.taskIds.filter(id => typeof id === 'string') : [],
        updatedAt: Number.isFinite(thread.updatedAt) ? Number(thread.updatedAt) : Date.now(),
      }
      const index = threads.findIndex(current => current.id === stored.id)
      if (index >= 0) threads[index] = stored
      else threads.push(stored)
      await writeJson(this.paths(swarmId).threads, threads)
      return stored
    })
  }

  // ── events ──────────────────────────────────────────────────────────────

  /**
   * Read the append-only event log, ascending by seq.
   *
   * Mirrors `readPosts`: `seq > since`, first `limit` records, `truncated` when
   * more remain. The default cap is CONTRACT §4's 4000 — replay needs the full
   * history up to that, and a caller that asks for less gets a leading window
   * (the graph scrubs forward, so the beginning is the part it cannot rebuild).
   *
   * @param {string} swarmId
   * @param {number} [since]
   * @param {number} [limit]
   * @returns {Promise<{events: object[], latestSeq: number, truncated: boolean}>}
   */
  async readEvents(swarmId, since = 0, limit = EVENT_READ_LIMIT) {
    const rows = await this.readEventLog(swarmId)
    const latestSeq = highestSeq(rows)
    const filtered = rows.filter(row => row.seq > since)
    const truncated = filtered.length > limit
    return {
      events: truncated ? filtered.slice(0, limit) : filtered,
      latestSeq,
      truncated,
    }
  }

  /** Every event on disk, ascending (cached like the board). */
  async readEventLog(swarmId) {
    const path = this.paths(swarmId).events
    try {
      const text = await readFile(path, 'utf8')
      const rows = parseBoard(text)
      this.eventsCache.set(swarmId, rows)
      return rows
    } catch (error) {
      if (error && error.code === 'ENOENT') {
        this.eventsCache.delete(swarmId)
        return []
      }
      throw error
    }
  }

  /**
   * Append one event, assigning its seq under the same reservation protocol as
   * `appendPost` (counter fsync + atomic rename first, torn-tail repair, then
   * the line). The event seq is an independent high-water mark stored as
   * `eventSeq` in the same `counter.json`, so a board append and an event
   * append can never hand out the same number to different sequences and a
   * crash between the two writes leaves a gap, never a reuse.
   *
   * @param {string} swarmId
   * @param {{type: string, time?: number}} event
   * @returns {Promise<object>} the stored event, with `seq`
   */
  async appendEvent(swarmId, event) {
    if (!event || typeof event !== 'object') throw new TypeError('event must be an object')
    const paths = this.paths(swarmId)
    return this.serial(swarmId, () =>
      withLock(paths, async () => {
        const counter = await readCounterValues(paths)
        const seq = (await readHighWater(
          paths, this.eventCounterCache, swarmId, paths.events, counter.eventSeq)) + 1
        await writeCounterFile(paths.counter, counter.seq, seq)
        this.eventCounterCache.set(swarmId, seq)
        const stored = {
          ...event,
          seq,
          time: Number.isFinite(event.time) ? Number(event.time) : Date.now(),
        }
        await repairTail(paths.events)
        await appendFile(paths.events, JSON.stringify(stored) + '\n', 'utf8')
        this.eventsCache.delete(swarmId)
        return stored
      }),
    )
  }
}
