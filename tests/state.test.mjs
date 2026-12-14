/**
 * Pure derivation: member state precedence, stats, thread recomputation.
 *
 * Runs against the REAL `src/shared/stats.js` and `src/shared/snapshot.js` that
 * the host uses to build every snapshot, so a rule change there fails here.
 *
 * The stats block is additionally cross-checked against the fixture's own
 * INDEPENDENT implementation in `harness/mock.mjs`: if either transcription of
 * "members = coordinator + active + standing by" drifts, one of them fails.
 */
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

const { deriveMemberState, computeStats, deriveThreadState, isVisible } = await import('../src/shared/stats.js')
const { buildSnapshot } = await import('../src/shared/snapshot.js')
const mock = await import('../harness/mock.mjs')

describe('deriveMemberState precedence', () => {
  it('killed beats retired', () => {
    assert.equal(deriveMemberState({ killed: true, retiredAt: 5 }), 'killed')
  })

  it('retired beats active', () => {
    assert.equal(deriveMemberState({ retiredAt: 5 }, { active: true }), 'retired')
  })

  it('active wins over standing_by when live', () => {
    assert.equal(deriveMemberState({}, { active: true }), 'active')
  })

  it('is standing_by with no liveness signal', () => {
    assert.equal(deriveMemberState({}), 'standing_by')
    assert.equal(deriveMemberState({}, { active: false }), 'standing_by')
  })

  it('accepts a boolean liveness flag as well as an object', () => {
    assert.equal(deriveMemberState({}, true), 'active')
    assert.equal(deriveMemberState({}, false), 'standing_by')
  })

  it('an explicit killed state is honoured even without the flag', () => {
    assert.equal(deriveMemberState({ state: 'killed' }), 'killed')
  })
})

describe('isVisible (which rows the Members tab groups)', () => {
  it('excludes coordinator and monitor rows from the member groups', () => {
    assert.equal(isVisible({ role: 'coordinator' }), false)
    assert.equal(isVisible({ role: 'monitor' }), false)
    assert.equal(isVisible({ role: 'worker' }), true)
    assert.equal(isVisible({ role: 'verifier' }), true)
  })
})

describe('computeStats', () => {
  const members = [
    { name: 'coordinator', role: 'coordinator' },
    { name: 'a', role: 'worker', state: 'active' },
    { name: 'b', role: 'worker', state: 'standing_by' },
    { name: 'c', role: 'worker', retiredAt: 1 },
    { name: 'd', role: 'worker', killed: true },
    { name: 'monitor', role: 'monitor' },
  ]
  const tasks = [
    { id: '1', state: 'done', owner: 'a' },
    { id: '2', state: 'waiting', owner: 'v' },
    { id: '3', state: 'waiting', owner: 'v' },
    { id: '4', state: 'blocked', owner: 'w' },
    { id: '5', state: 'waiting' },
  ]
  const threads = [{ id: 't1', state: 'moving' }, { id: 't2', state: 'done' }, { id: 't3', state: 'waiting' }]

  it('counts members as coordinator + active + standing by', () => {
    const stats = computeStats({ posts: 7, members, tasks, threads, startedAt: 42 })
    assert.equal(stats.posts, 7)
    assert.equal(stats.active, 1)
    assert.equal(stats.standingBy, 1)
    assert.equal(stats.members, 1 + 1 + 1)
  })

  it('reports retired separately and never inside members', () => {
    const stats = computeStats({ members, tasks, threads })
    assert.equal(stats.retired, 1)
    assert.equal(stats.members, 3, 'retired must not inflate the Members badge')
  })

  it('never counts a killed or monitor row', () => {
    const stats = computeStats({ members: [{ name: 'd', role: 'worker', killed: true }, { name: 'm', role: 'monitor' }] })
    assert.equal(stats.active, 0)
    assert.equal(stats.standingBy, 0)
    assert.equal(stats.retired, 0)
    assert.equal(stats.members, 1, 'only the coordinator remains')
  })

  it('aggregates waitingOn by owner, descending, skipping ownerless tasks', () => {
    const stats = computeStats({ members, tasks, threads })
    assert.deepEqual(stats.waitingOn, [
      { name: 'v', count: 2 },
      { name: 'w', count: 1 },
    ])
    assert.ok(!stats.waitingOn.some((row) => row.name === ''), 'an ownerless waiting task must not invent a name')
  })

  it('counts done tasks and open threads', () => {
    const stats = computeStats({ members, tasks, threads })
    assert.equal(stats.tasksDone, 1)
    assert.equal(stats.tasksTotal, 5)
    assert.equal(stats.threadsOpen, 2)
  })

  it('treats a thread with no tasks as open, not done', () => {
    assert.equal(computeStats({ threads: [{ id: 'empty', state: 'moving' }] }).threadsOpen, 1)
  })
})

describe('deriveThreadState (state recomputation)', () => {
  it('is done only when every task is done', () => {
    assert.equal(deriveThreadState([{ state: 'done' }, { state: 'done' }]), 'done')
  })

  it('is waiting when any task is waiting or blocked', () => {
    assert.equal(deriveThreadState([{ state: 'done' }, { state: 'waiting' }]), 'waiting')
    assert.equal(deriveThreadState([{ state: 'blocked' }]), 'waiting')
  })

  it('is moving otherwise, including for an empty thread', () => {
    assert.equal(deriveThreadState([{ state: 'running' }]), 'moving')
    assert.equal(deriveThreadState([]), 'moving')
  })

  it('waiting wins over a partially-done thread', () => {
    assert.equal(deriveThreadState([{ state: 'done' }, { state: 'running' }, { state: 'waiting' }]), 'waiting')
  })
})

describe('fixture vs host: stats agree', () => {
  for (const [name, snapshot] of Object.entries(mock.scenarios)) {
    it(`scenario "${name}" computes identical stats in both implementations`, () => {
      const mine = mock.computeStats(snapshot)
      const host = computeStats({
        posts: snapshot.posts,
        members: snapshot.members,
        tasks: snapshot.tasks,
        threads: snapshot.threads,
        startedAt: snapshot.createdAt,
      })
      assert.deepEqual(host, mine, 'harness/mock.mjs and src/shared/stats.js must not drift')
    })
  }
})

describe('fixture: every scenario satisfies src/client/types.ts', () => {
  for (const [name, snapshot] of Object.entries(mock.scenarios)) {
    it(`scenario "${name}" validates`, () => {
      assert.equal(mock.validateSnapshot(snapshot), true)
    })
  }

  it('the live scenario matches the reference screenshots', () => {
    const live = mock.scenarios.live
    assert.equal(live.version, 2)
    assert.equal(live.title, 'Sketchnote Omni Animation Prompt Lab')
    assert.equal(live.goal.title, 'Logical section order and zoom sketchnote animations')
    assert.equal(
      live.goal.description,
      'Detect logical section flows and compare composited sub-videos vs native Omni zoom.',
    )
    assert.equal(live.posts.length, 75, 'Board badge must read 75')
    assert.equal(live.stats.members, 5, 'Members badge must read 5')
    assert.equal(live.tasks.length, 8)
    assert.equal(live.threads.length, 4)
    assert.equal(live.stats.tasksDone, 3)
    assert.deepEqual(live.stats.waitingOn, [{ name: 'verifier-2', count: 2 }])
    assert.equal(live.threads.filter((thread) => thread.state === 'done').length, 1, 'one thread done')
    assert.equal(live.members.filter((member) => member.state === 'retired').length, 5, 'five retired')
    assert.equal(live.members.filter((member) => member.state === 'active').length, 3, 'coordinator + 2 workers active')
  })

  it('the live board spans roughly fifteen hours and has mixed kinds', () => {
    const live = mock.scenarios.live
    const span = live.posts[live.posts.length - 1].time - live.posts[0].time
    assert.ok(span > 13 * 3600_000 && span < 17 * 3600_000, `span ${span} should be ~15h`)
    const kinds = new Set(live.posts.map((post) => post.kind))
    for (const kind of ['brief', 'post', 'report', 'verify', 'milestone', 'system', 'reply']) {
      assert.ok(kinds.has(kind), `expected a "${kind}" post in the fixture`)
    }
    assert.ok(live.posts.filter((post) => post.text.length > 300).length >= 3, 'several long bodies')
  })

  it('makeSnapshot overrides fields and keeps stats consistent', () => {
    const snapshot = mock.makeSnapshot({ title: 'Renamed' })
    assert.equal(snapshot.title, 'Renamed')
    assert.equal(mock.validateSnapshot(snapshot), true)
    assert.equal(snapshot.posts.length, 75, 'makeSnapshot must deep-clone, not mutate the scenario')
    assert.equal(mock.scenarios.live.title, 'Sketchnote Omni Animation Prompt Lab')
  })

  it('mutate() adds exactly one post and one event', () => {
    const before = mock.scenarios.live
    const after = mock.mutate(before)
    assert.equal(after.posts.length, before.posts.length + 1)
    assert.equal(after.latestSeq, before.latestSeq + 1)
    assert.equal(after.events.length, before.events.length + 1)
    assert.equal(mock.validateSnapshot(after), true)
    assert.equal(before.posts.length, 75, 'mutate must not modify its input')
  })
})

describe('buildSnapshot: host builder reproduces the fixture', () => {
  it('builds a version-2 snapshot from raw records', () => {
    const snapshot = buildSnapshot({
      swarmId: 'demo',
      meta: { swarmId: 'demo', title: 'T', createdAt: 1000, status: 'live', goal: { title: 'G', description: 'D' } },
      posts: [{ seq: 1, time: 1000, author: 'coordinator', text: 'hello' }],
      members: [{ name: 'coordinator', role: 'coordinator', addedAt: 1000 }],
      tasks: [],
      threads: [],
      events: [],
    })
    assert.equal(snapshot.version, 2)
    assert.equal(snapshot.title, 'T')
    assert.equal(snapshot.status, 'live')
    assert.equal(snapshot.posts.length, 1)
    assert.equal(snapshot.posts[0].kind, 'post', 'a v0.1 post without kind reads as "post"')
  })

  it('synthesizes a coordinator row when the roster has none', () => {
    const snapshot = buildSnapshot({
      swarmId: 's',
      meta: { swarmId: 's', createdAt: 1 },
      posts: [{ seq: 1, time: 1, author: 'coordinator', text: 'hi' }],
      members: [],
    })
    const coordinator = snapshot.members.find((member) => member.role === 'coordinator')
    assert.ok(coordinator, 'a snapshot without a coordinator row is unrenderable')
    assert.equal(coordinator.name, 'coordinator')
  })

  it('derives member latestSeq/latestText from the board', () => {
    const snapshot = buildSnapshot({
      swarmId: 's',
      meta: { swarmId: 's', createdAt: 1 },
      posts: [
        { seq: 1, time: 1, author: 'coordinator', text: 'first' },
        { seq: 2, time: 2, author: 'w', text: 'second' },
      ],
      members: [{ name: 'w', role: 'worker', addedAt: 1 }],
    })
    const worker = snapshot.members.find((member) => member.name === 'w')
    assert.equal(worker.latestSeq, 2)
    assert.equal(worker.latestText, 'second')
  })
})
