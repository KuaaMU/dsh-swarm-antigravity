/**
 * Runtime: thread/task state recomputation and the mutation subscription.
 *
 * Exercises the REAL `src/runtime.js` against the REAL `SwarmStore` in a temp
 * directory. The `ctx` is a small fake — that is the host boundary, not the thing
 * under test — but everything below it is production code.
 *
 * The two behaviours that matter and are easy to get subtly wrong:
 *   - moving ONE task must move its thread (`done` only when all are done,
 *     `waiting` as soon as one is), with no second call from the coordinator;
 *   - `subscribe` must fire on EVERY mutation, not just posts, or the Members and
 *     Tasks tabs lag behind the board until someone posts.
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'

let root
let SwarmStore
let SwarmRuntime
let store
let runtime

/** Minimal fake of the Cordis host surface the runtime touches. */
function makeCtx() {
  const messages = []
  const rootAgent = { id: 'root-session', kind: 'root' }
  return {
    messages,
    rootAgent,
    subagents: {
      rootOf: () => rootAgent,
      listDescendants: () => [],
      startActivation: async () => ({ id: 'child-session' }),
      sendMessage: async (target, payload) => {
        messages.push({ target, payload })
        return { ok: true }
      },
      interrupt: async () => ({ ok: true }),
    },
    systemPrompt: { section: () => {} },
    tools: { register: () => {} },
    effect: (fn) => (typeof fn === 'function' ? fn() : undefined),
  }
}

before(async () => {
  const storeModule = await import('../src/store.js')
  const runtimeModule = await import('../src/runtime.js')
  SwarmStore = storeModule.SwarmStore
  SwarmRuntime = runtimeModule.SwarmRuntime ?? runtimeModule.default ?? runtimeModule.Swarm
  root = mkdtempSync(join(tmpdir(), 'dsh-swarm-runtime-'))
  store = new SwarmStore(root)
  const ctx = makeCtx()
  runtime = new SwarmRuntime({ store, ctx, config: {} })
})

after(() => {
  try {
    runtime?.dispose?.()
  } catch {
    // dispose must not throw; if it does the test below reports it
  }
  if (root) rmSync(root, { recursive: true, force: true })
})

const SWARM = 'runtime-swarm'

describe('runtime: thread recomputation from tasks', () => {
  it('starts a thread moving', async () => {
    await runtime.start(SWARM, { title: 'Swarm', goalTitle: 'G', goalDescription: 'D' })
    const thread = await runtime.createThread(SWARM, { id: 'th', title: 'Thread' })
    assert.equal(thread.state, 'moving')
  })

  it('keeps the thread moving while a task is queued', async () => {
    await runtime.createTask(SWARM, { id: 'a', title: 'A', thread: 'th' })
    assert.equal((await store.getThread(SWARM, 'th')).state, 'moving')
  })

  it('moves the thread to waiting when one task is waiting', async () => {
    await runtime.createTask(SWARM, { id: 'b', title: 'B', thread: 'th' })
    await runtime.updateTask(SWARM, { id: 'a', state: 'waiting' })
    assert.equal((await store.getThread(SWARM, 'th')).state, 'waiting', 'one waiting task must make the thread waiting')
  })

  it('returns the thread to moving when nothing waits', async () => {
    await runtime.updateTask(SWARM, { id: 'a', state: 'running' })
    assert.equal((await store.getThread(SWARM, 'th')).state, 'moving')
  })

  it('is done only when EVERY task is done', async () => {
    await runtime.updateTask(SWARM, { id: 'a', state: 'done' })
    assert.equal((await store.getThread(SWARM, 'th')).state, 'moving', 'one of two done is not done')
    await runtime.updateTask(SWARM, { id: 'b', state: 'done' })
    assert.equal((await store.getThread(SWARM, 'th')).state, 'done')
  })

  it('reopens a done thread when a task is reopened', async () => {
    await runtime.updateTask(SWARM, { id: 'b', state: 'running' })
    assert.equal((await store.getThread(SWARM, 'th')).state, 'moving', 'a reopened task must reopen the thread')
  })

  it('blocked counts as waiting, per the swarm contract', async () => {
    await runtime.updateTask(SWARM, { id: 'b', state: 'blocked' })
    assert.equal((await store.getThread(SWARM, 'th')).state, 'waiting')
  })

  it('recomputes the old thread when a task moves to another thread', async () => {
    await runtime.createThread(SWARM, { id: 'th2', title: 'Thread 2' })
    await runtime.updateTask(SWARM, { id: 'b', thread: 'th2', state: 'done' })
    const original = await store.getThread(SWARM, 'th')
    assert.equal(original.taskIds.includes('b'), false, 'the moved task must leave the old thread')
    assert.equal((await store.getThread(SWARM, 'th2')).state, 'done')
  })

  it('rejects a task in a thread that does not exist', async () => {
    await assert.rejects(
      () => runtime.createTask(SWARM, { id: 'c', title: 'C', thread: 'nope' }),
      /no thread/i,
    )
  })

  it('rejects an unknown task state', async () => {
    await assert.rejects(
      () => runtime.updateTask(SWARM, { id: 'a', state: 'finished' }),
      /unknown task state/i,
    )
  })
})

describe('runtime: subscribe fires on every mutation', () => {
  it('notifies on a post, a task update and a retire', async () => {
    const swarm = 'subscribe-swarm'
    await runtime.start(swarm, { title: 'S' })
    await runtime.createThread(swarm, { id: 't', title: 'T' })
    await runtime.createTask(swarm, { id: 'x', title: 'X', thread: 't' })

    const seen = []
    const unsubscribe = runtime.subscribe((swarmId) => seen.push(swarmId))
    try {
      await runtime.post(swarm, { author: 'coordinator', text: 'hello' })
      const afterPost = seen.length
      assert.ok(afterPost >= 1, 'a post must notify subscribers')

      await runtime.updateTask(swarm, { id: 'x', state: 'running' })
      assert.ok(seen.length > afterPost, 'a task update must notify subscribers (not just posts)')

      await runtime.addMember(swarm, { name: 'worker-1', role: 'worker' })
      const afterAdd = seen.length
      assert.ok(afterAdd > afterPost, 'adding a member must notify subscribers')

      await runtime.retireMember(swarm, 'worker-1')
      assert.ok(seen.length > afterAdd, 'retiring a member must notify subscribers')

      assert.ok(seen.every((id) => id === swarm), 'the listener receives the swarm id')
    } finally {
      unsubscribe()
    }

    const before = seen.length
    await runtime.post(swarm, { author: 'coordinator', text: 'after unsubscribe' })
    assert.equal(seen.length, before, 'an unsubscribed listener must stop receiving')
  })

  it('a throwing listener does not break the mutation', async () => {
    const swarm = 'throwing-swarm'
    await runtime.start(swarm, { title: 'S' })
    const unsubscribe = runtime.subscribe(() => {
      throw new Error('listener exploded')
    })
    try {
      // post() returns {post, woken, unresolved, undelivered, duplicate, groups}
      const result = await runtime.post(swarm, { author: 'coordinator', text: 'still lands' })
      assert.ok(result.post.seq >= 1, 'the post must still be stored')
      assert.equal(result.duplicate, false)
    } finally {
      unsubscribe()
    }
  })
})

describe('runtime: retire stops delivery', () => {
  it('does not deliver a later @mention to a retired member', async () => {
    const swarm = 'retire-swarm'
    await runtime.start(swarm, { title: 'S' })
    await runtime.addMember(swarm, { name: 'gone', role: 'worker' })
    await runtime.retireMember(swarm, 'gone')

    const ctxMessages = runtime.ctx.messages
    const before = ctxMessages.length
    await runtime.post(swarm, { author: 'coordinator', text: '@gone are you there?', mentions: ['gone'] })
    const delivered = ctxMessages.slice(before).filter((entry) => entry.target?.name === 'gone')
    assert.equal(delivered.length, 0, 'a retired member must never be woken again')
  })

  it('reports the retired state in the snapshot', async () => {
    const swarm = 'retire-snapshot'
    await runtime.start(swarm, { title: 'S' })
    await runtime.addMember(swarm, { name: 'done-worker', role: 'worker' })
    await runtime.retireMember(swarm, 'done-worker')
    const snapshot = await runtime.snapshot(swarm)
    const member = snapshot.members.find((row) => row.name === 'done-worker')
    assert.equal(member.state, 'retired')
    assert.ok(member.retiredAt, 'a retired member must carry retiredAt')
  })
})

describe('runtime: snapshot shape', () => {
  it('returns a version-2 snapshot', async () => {
    const swarm = 'snapshot-swarm'
    await runtime.start(swarm, { title: 'Snap', goalTitle: 'Goal', goalDescription: 'Desc' })
    await runtime.post(swarm, { author: 'coordinator', text: 'first' })
    const snapshot = await runtime.snapshot(swarm)

    assert.equal(snapshot.version, 2)
    assert.equal(snapshot.title, 'Snap')
    assert.equal(snapshot.goal.title, 'Goal')
    assert.equal(snapshot.status, 'live')
    assert.equal(snapshot.posts.length, 1)
    assert.equal(snapshot.latestSeq, 1)
    assert.ok(snapshot.stats, 'the snapshot must carry stats')
    assert.equal(snapshot.stats.posts, 1)
    assert.ok(Array.isArray(snapshot.events), 'the snapshot must carry events for replay')
    assert.ok(snapshot.events.length >= 1)
  })

  it('takes exactly one argument', () => {
    assert.equal(runtime.snapshot.length, 1, 'index.js calls snapshot(swarmId) — one argument')
  })

  it('carries the goal through setGoal', async () => {
    const swarm = 'goal-swarm'
    await runtime.start(swarm, { title: 'G' })
    await runtime.setGoal(swarm, { title: 'New goal', description: 'New desc' })
    const snapshot = await runtime.snapshot(swarm)
    assert.equal(snapshot.goal.title, 'New goal')
  })
})

describe('runtime: dispose', () => {
  it('stops the monitor without throwing', async () => {
    const disposable = new SwarmRuntime({ store, ctx: makeCtx(), config: {} })
    await disposable.startMonitor?.()
    assert.doesNotThrow(() => disposable.dispose())
    assert.doesNotThrow(() => disposable.dispose(), 'dispose must be idempotent')
  })
})
