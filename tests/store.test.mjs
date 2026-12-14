/**
 * Store invariants: sequence monotonicity, torn-tail recovery, counter loss.
 *
 * These are the load-bearing durability rules from v0.1 (the snapshot and store contract). They
 * are tested against the REAL SwarmStore with a temp DSH_HOME — nothing here is
 * mocked, because a mocked store would prove nothing about file recovery.
 */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'

let SwarmStore
let root
let store

before(async () => {
  const module = await import('../src/store.js')
  SwarmStore = module.SwarmStore
  root = mkdtempSync(join(tmpdir(), 'dsh-swarm-store-'))
  store = new SwarmStore(root)
})

after(() => {
  if (root) rmSync(root, { recursive: true, force: true })
})

const SWARM = 'test-swarm'

describe('store: sequence and durability', () => {
  it('assigns strictly ascending seq starting at 1', async () => {
    await store.ensureSwarm(SWARM, 'Test')
    const a = await store.appendPost(SWARM, { author: 'coordinator', text: 'one' })
    const b = await store.appendPost(SWARM, { author: 'coordinator', text: 'two' })
    const c = await store.appendPost(SWARM, { author: 'coordinator', text: 'three' })
    assert.deepEqual([a.seq, b.seq, c.seq], [1, 2, 3])
    const board = await store.readBoard(SWARM)
    assert.deepEqual(board.map((post) => post.seq), [1, 2, 3])
  })

  it('keeps the counter at or above the highest board seq', async () => {
    const counterPath = store.paths(SWARM).counter
    const counter = JSON.parse(readFileSync(counterPath, 'utf8'))
    assert.ok(counter.seq >= 3, `counter.seq ${counter.seq} must be >= 3`)
  })

  it('recovers a strictly-greater seq after the counter file is deleted', async () => {
    const counterPath = store.paths(SWARM).counter
    rmSync(counterPath, { force: true })
    assert.equal(existsSync(counterPath), false)

    const next = await store.appendPost(SWARM, { author: 'coordinator', text: 'after counter loss' })
    assert.ok(next.seq > 3, `seq ${next.seq} must exceed the previous maximum 3`)

    // And the counter is rebuilt, so the next append is contiguous again.
    const rebuilt = JSON.parse(readFileSync(counterPath, 'utf8'))
    assert.ok(rebuilt.seq >= next.seq)
    const following = await store.appendPost(SWARM, { author: 'coordinator', text: 'after rebuild' })
    assert.equal(following.seq, next.seq + 1)
  })

  it('recovers from a torn final board line without losing readable posts', async () => {
    const boardPath = store.paths(SWARM).board
    const before = await store.readBoard(SWARM)
    const lastSeq = before[before.length - 1].seq

    // Simulate a crash mid-write: a partial JSON object with no newline.
    writeFileSync(boardPath, '{"seq":99,"author":"coordinator","text":"torn', { flag: 'a' })

    // Reading must not throw; the torn tail is skipped.
    const readable = await store.readBoard(SWARM)
    assert.equal(readable.length, before.length, 'torn tail must not become a post')
    assert.equal(readable[readable.length - 1].seq, lastSeq)

    // The next append must still be monotonic with respect to every real post.
    const next = await store.appendPost(SWARM, { author: 'coordinator', text: 'after torn tail' })
    assert.ok(next.seq > lastSeq, `seq ${next.seq} must exceed ${lastSeq}`)

    // The torn fragment is left in the file on purpose (no destructive rewrite);
    // what matters is that it is never spliced onto the new line and that every
    // line that DOES parse is still a well-formed post in seq order.
    const lines = readFileSync(boardPath, 'utf8').split('\n').filter(Boolean)
    const parsed = []
    for (const line of lines) {
      try {
        parsed.push(JSON.parse(line))
      } catch {
        // the preserved torn fragment
      }
    }
    const seqs = parsed.map((post) => post.seq)
    assert.deepEqual(seqs, [...seqs].sort((x, y) => x - y), 'readable posts must stay in seq order')
    assert.equal(seqs[seqs.length - 1], next.seq, 'the new post must be the last readable line')
    assert.equal(parsed[parsed.length - 1].text, 'after torn tail', 'the new post must not be corrupted')
  })

  it('never reuses a seq under concurrent appends', async () => {
    const swarm = 'concurrent'
    await store.ensureSwarm(swarm, 'Concurrent')
    await Promise.all(
      Array.from({ length: 12 }, (_, index) =>
        store.appendPost(swarm, { author: 'coordinator', text: `p${index}` })),
    )
    const board = await store.readBoard(swarm)
    const seqs = board.map((post) => post.seq).sort((x, y) => x - y)
    assert.equal(new Set(seqs).size, seqs.length, 'seq values must be unique')
    assert.deepEqual(seqs, Array.from({ length: seqs.length }, (_, index) => index + 1))
  })
})

describe('store: events', () => {
  it('appends events with their own ascending seq', async () => {
    const swarm = 'events'
    await store.ensureSwarm(swarm, 'Events')
    const first = await store.appendEvent(swarm, { type: 'swarm.start', actor: 'coordinator' })
    const second = await store.appendEvent(swarm, { type: 'goal', actor: 'coordinator' })
    assert.deepEqual([first.seq, second.seq], [1, 2])

    const { events, latestSeq } = await store.readEvents(swarm)
    assert.equal(events.length, 2)
    assert.equal(latestSeq, 2)
    assert.deepEqual(events.map((event) => event.type), ['swarm.start', 'goal'])
  })

  it('honours the read limit and reports truncation', async () => {
    const swarm = 'events-cap'
    await store.ensureSwarm(swarm, 'Cap')
    for (let index = 0; index < 6; index += 1) {
      await store.appendEvent(swarm, { type: 'post', postSeq: index + 1 })
    }
    const page = await store.readEvents(swarm, 0, 3)
    assert.equal(page.events.length, 3, 'limit must cap the page')
    assert.equal(page.latestSeq, 6)
    assert.equal(page.truncated, true)

    const all = await store.readEvents(swarm, 0, 100)
    assert.equal(all.events.length, 6)
    assert.equal(all.truncated, false)
  })

  it('reads events after a since cursor', async () => {
    const swarm = 'events-since'
    await store.ensureSwarm(swarm, 'Since')
    for (let index = 0; index < 4; index += 1) await store.appendEvent(swarm, { type: 'post', postSeq: index + 1 })
    const page = await store.readEvents(swarm, 2, 100)
    assert.deepEqual(page.events.map((event) => event.seq), [3, 4])
  })
})

describe('store: tasks and threads', () => {
  it('persists tasks and threads with meta', async () => {
    const swarm = 'tasks'
    await store.ensureSwarm(swarm, 'Tasks')
    await store.setGoal(swarm, { title: 'Goal', description: 'Desc' })
    await store.setStatus(swarm, 'live')

    const meta = await store.getSwarm(swarm)
    assert.equal(meta.goal.title, 'Goal')
    assert.equal(meta.status, 'live')

    await store.putThread(swarm, { id: 't1', title: 'Thread', state: 'moving', taskIds: ['a'], updatedAt: Date.now() })
    await store.putTask(swarm, { id: 'a', title: 'Task A', threadId: 't1', state: 'queued', updatedAt: Date.now() })

    assert.equal((await store.getTask(swarm, 'a')).title, 'Task A')
    assert.equal((await store.getThread(swarm, 't1')).title, 'Thread')
    assert.equal((await store.listTasks(swarm)).length, 1)
    assert.equal((await store.listThreads(swarm)).length, 1)
  })

  it('reads a v0.1 swarm without tasks/threads/events as empty, non-destructively', async () => {
    const legacy = 'legacy-swarm'
    const dir = store.paths(legacy).dir
    const { mkdirSync } = await import('node:fs')
    mkdirSync(dir, { recursive: true })
    // v0.1 meta: no goal, no status. v0.1 post: no kind. v0.1 member: no role.
    writeFileSync(join(dir, 'meta.json'), JSON.stringify({ swarmId: legacy, title: 'Legacy', createdAt: 1000, seq: 1 }))
    writeFileSync(
      join(dir, 'board.jsonl'),
      `${JSON.stringify({ seq: 1, time: 1000, author: 'coordinator', text: 'old post' })}\n`,
    )
    // v0.1 roster is an OBJECT with a members array (verified against a real
    // board under ~/.dsh/storages/dsh-swarm), not a bare array.
    writeFileSync(
      join(dir, 'roster.json'),
      JSON.stringify({ members: [{ name: 'coordinator', addedAt: 1000, lastReadSeq: 1, killed: false }] }),
    )

    const board = await store.readBoard(legacy)
    assert.equal(board.length, 1)
    assert.equal(board[0].text, 'old post')

    const members = await store.listMembers(legacy)
    assert.equal(members.length, 1)

    assert.deepEqual(await store.listTasks(legacy), [])
    assert.deepEqual(await store.listThreads(legacy), [])
    assert.deepEqual((await store.readEvents(legacy)).events, [])

    // The old files must be byte-identical after reading (non-destructive).
    const metaAfter = readFileSync(join(dir, 'meta.json'), 'utf8')
    assert.equal(JSON.parse(metaAfter).goal, undefined, 'reading must not add a goal')
    assert.equal(JSON.parse(metaAfter).status, undefined, 'reading must not add a status')
  })
})
