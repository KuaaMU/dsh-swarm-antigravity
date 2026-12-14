/**
 * Regression tests for host-layer fixes that are easy to undo by accident.
 *
 * These drive the REAL SwarmRuntime / SwarmStore and the REAL HTTP route
 * factory against a small fake host boundary (subagents, req/res). Nothing here
 * needs an installed DSH archive, so they run in CI.
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'

const { SwarmStore } = await import('../src/store.js')
const { SwarmRuntime } = await import('../src/runtime.js')
const { createRoutes } = await import('../index.js')

let root
let store
let runtime
let spawns
let messages
let interrupts
let spawnMode
const swarmAgents = new Map()

function makeCtx() {
  spawns = []
  messages = []
  interrupts = []
  spawnMode = 'ok'
  return {
    agents: { list: () => [...swarmAgents.values()] },
    subagents: {
      rootOf: (agent) => agent,
      listDescendants: () => [],
      startActivation: async (spec) => {
        spawns.push(spec)
        if (spawnMode === 'fail') throw new Error('no capacity')
        return { id: `child-${spawns.length}` }
      },
      sendMessage: async (target, sessionId, content) => {
        messages.push({ target, sessionId, content })
        return { ok: true }
      },
      interrupt: async (sessionId, authority) => {
        interrupts.push({ sessionId, authority })
        return { ok: true }
      },
    },
    systemPrompt: { section: () => {} },
    tools: { register: () => {} },
    effect: (fn) => (typeof fn === 'function' ? fn() : undefined),
  }
}

before(() => {
  root = mkdtempSync(join(tmpdir(), 'dsh-swarm-host-regressions-'))
  store = new SwarmStore(root)
  runtime = new SwarmRuntime({
    store,
    ctx: makeCtx(),
    config: { maxMembers: 12, maxPostChars: 500, waitTimeoutMs: 50 },
  })
})

after(() => {
  try {
    runtime?.dispose?.()
  } catch {
    // dispose must not throw; the suite still needs its temp directory removed
  }
  if (root) rmSync(root, { recursive: true, force: true })
})

const freshSwarm = async (id) => {
  swarmAgents.set(id, { id, kind: 'root' })
  await runtime.start(id, { title: 'Regression swarm' })
  return id
}

describe('host regressions: swarm add', () => {
  it('reports fork as unsupported and starts a fresh spawn provider', async () => {
    const swarm = await freshSwarm('fork-regression')
    spawns.length = 0
    const added = await runtime.addMember(swarm, {
      name: 'worker-fork',
      role: 'worker',
      brief: 'do the thing',
      fork: 'other-member',
    })
    assert.equal(added.fork, 'unsupported', 'named-member fork must be reported honestly')
    assert.equal(added.spawn.spawn, 'started')
    assert.equal(spawns[0].provider, 'spawn', 'the member must start on the fresh spawn provider')
    assert.equal(added.member.role, 'worker')
  })

  it('rejects host-only roles and unknown wake modes', async () => {
    const swarm = await freshSwarm('role-regression')
    await assert.rejects(
      runtime.addMember(swarm, { name: 'coord', role: 'coordinator' }),
      (error) => error.code === 'INVALID_ARGS' && /worker or verifier/.test(error.message),
    )
    await assert.rejects(
      runtime.addMember(swarm, { name: 'weird', role: 'worker', wakeMode: 'sometimes' }),
      (error) => error.code === 'INVALID_ARGS',
    )
  })

  it('validates an oversized brief before writing the roster or spawning', async () => {
    const swarm = await freshSwarm('brief-regression')
    spawns.length = 0
    await assert.rejects(
      runtime.addMember(swarm, { name: 'too-long', brief: 'x'.repeat(2000) }),
      (error) => error.code === 'POST_TOO_LONG',
    )
    assert.equal(await store.getMember(swarm, 'too-long'), undefined, 'no roster row may be left behind')
    assert.equal(spawns.length, 0, 'no subagent may be started for a rejected brief')
  })

  it('reserves the monitor row name for bookkeeping', async () => {
    const swarm = await freshSwarm('monitor-regression')
    await assert.rejects(
      runtime.addMember(swarm, { name: 'monitor', role: 'worker' }),
      (error) => error.code === 'MEMBER_EXISTS' && /reserved/.test(error.message),
    )
  })

  it('lets a failed spawn retry the same name, but never a started member', async () => {
    const swarm = await freshSwarm('retry-regression')
    spawnMode = 'fail'
    const failed = await runtime.addMember(swarm, { name: 'retry-me', brief: 'first try' })
    assert.equal(failed.spawn.spawn, 'failed')
    spawnMode = 'ok'
    const retried = await runtime.addMember(swarm, { name: 'retry-me', brief: 'second try' })
    assert.equal(retried.spawn.spawn, 'started', 'a member that never bound a session must be retryable')
    spawnMode = 'ok'
    await assert.rejects(
      runtime.addMember(swarm, { name: 'retry-me', brief: 'third try' }),
      (error) => error.code === 'MEMBER_EXISTS',
    )
  })
})

describe('host regressions: delivery and authority', () => {
  it('wakes only the addressed slot for @group-N', async () => {
    const swarm = await freshSwarm('slot-regression')
    for (const name of ['fix-a', 'fix-b']) {
      await runtime.addMember(swarm, { name, role: 'worker', group: 'fix' })
      await store.updateMember(swarm, name, (member) => ({ ...member, sessionId: `session-${name}` }))
    }
    messages.length = 0
    const result = await runtime.post(swarm, { author: 'coordinator', text: '@fix-2 take this' })
    assert.deepEqual(result.groups, [], 'an indexed slot must not resolve to the whole group')
    assert.deepEqual(result.woken, ['fix-b'])
    assert.deepEqual(messages.map((entry) => entry.sessionId), ['session-fix-b'])
  })

  it('interrupts with the DSH 0.3 ancestor authority', async () => {
    const swarm = await freshSwarm('kill-regression')
    await runtime.addMember(swarm, { name: 'runaway', role: 'worker', brief: 'work forever' })
    interrupts.length = 0
    const killed = await runtime.killMember(swarm, 'runaway')
    assert.equal(killed.interrupt, 'sent')
    assert.equal(interrupts.length, 1)
    assert.equal(interrupts[0].authority.kind, 'ancestor')
    assert.equal(interrupts[0].authority.agent, swarmAgents.get(swarm))
  })

  it('stores one row for concurrent posts sharing a request_id', async () => {
    const swarm = await freshSwarm('request-id-regression')
    const [first, second] = await Promise.all([
      runtime.post(swarm, { author: 'coordinator', text: 'same request', requestId: 'req-1' }),
      runtime.post(swarm, { author: 'coordinator', text: 'same request', requestId: 'req-1' }),
    ])
    assert.equal(first.post.seq, second.post.seq)
    assert.equal([first, second].filter((result) => result.duplicate).length, 1)
    const board = await store.readBoard(swarm)
    assert.equal(board.filter((post) => post.requestId === 'req-1').length, 1)
  })
})

describe('host regressions: read-only HTTP routes', () => {
  const fakeRes = () => ({
    statusCode: 200,
    headers: {},
    body: '',
    writableEnded: false,
    setHeader(name, value) { this.headers[name.toLowerCase()] = value },
    write(chunk) { this.body += chunk; return true },
    end(chunk) { if (chunk) this.body += chunk; this.writableEnded = true },
    flushHeaders() {},
  })

  const fakeReq = (method, url) => ({
    method,
    url,
    on() {},
  })

  const routes = createRoutes({
    runtime: {
      hasSwarm: async () => false,
      mostRecentSwarmId: async () => undefined,
      snapshot: async () => { throw new Error('not used') },
    },
    warn: () => {},
  })

  it('rejects non-GET requests with 405 and Allow: GET', async () => {
    for (const name of ['snapshot', 'stream', 'tree']) {
      const res = fakeRes()
      await routes[name](fakeReq('POST', `/plugins/dsh-swarm/${name}?swarm=x`), res)
      assert.equal(res.statusCode, 405, `${name} must reject POST`)
      assert.equal(res.headers.allow, 'GET')
    }
  })

  it('closes the stream after an unknown-swarm error frame', async () => {
    const res = fakeRes()
    routes.stream(fakeReq('GET', '/plugins/dsh-swarm/stream?swarm=missing'), res)
    await new Promise((resolve) => setTimeout(resolve, 30))
    assert.match(res.body, /"ok":false/)
    assert.equal(res.writableEnded, true, 'the stream must close instead of leaking an open connection')
  })
})
