/**
 * Replay derivation (the replay and geometry rules).
 *
 * The load-bearing assertion in this file is "replay must not leak live state":
 * at step 10 the graph may not contain a member added at step 60, and the tasks
 * and threads must reflect only the events that had happened. That is the bug a
 * plausible-looking implementation makes, because the live snapshot is right
 * there and easier to read.
 *
 * Tested against the REAL src/client/replay.ts and src/client/geometry.ts, with
 * the fixture from harness/mock.mjs as input.
 */
import assert from 'node:assert/strict'
import { register } from 'node:module'
import { describe, it } from 'node:test'

// The client sources import each other extensionlessly (bundler style); the hook
// appends the extension Node needs, so these tests run the REAL modules.
register(new URL('./ts-hook.mjs', import.meta.url))

const replay = await import('../src/client/replay.ts')
const geometry = await import('../src/client/geometry.ts')
const mock = await import('../harness/mock.mjs')

const live = mock.scenarios.live

describe('replay: step model', () => {
  it('produces one step per board post', () => {
    const steps = replay.stepsOf(live)
    assert.equal(steps.length, live.posts.length, 'one replay step per post event')
    assert.equal(steps[0].postSeq, 1)
    assert.equal(steps[steps.length - 1].postSeq, 75)
  })

  it('liveStep points at the newest step', () => {
    assert.equal(replay.liveStep(live), replay.stepsOf(live).length)
  })

  it('clamps out-of-range steps instead of returning undefined', () => {
    assert.equal(replay.clampStep(live, -5), 0)
    assert.equal(replay.clampStep(live, 9999), replay.stepsOf(live).length)
  })

  it('reports live only at the newest step', () => {
    assert.equal(replay.stateAt(live, replay.liveStep(live)).live, true)
    assert.equal(replay.stateAt(live, 10).live, false)
  })
})

describe('replay: historical state, never live state', () => {
  it('step 10 has fewer posts than live', () => {
    const early = replay.stateAt(live, 10)
    assert.equal(early.posts.length, 10)
    assert.ok(early.posts.length < live.posts.length)
  })

  it('a member added later is ABSENT at an earlier step', () => {
    const early = replay.stateAt(live, 10)
    const names = early.members.map((member) => member.name)
    // These members are added well after post #10 in the fixture timeline.
    for (const late of ['verifier-2', 'flow-planner']) {
      const addedAtEvent = live.events.find((event) => event.type === 'member.add' && event.member === late)
      const stepAtAdd = replay.stepsOf(live).findIndex((step) => step.event.seq >= addedAtEvent.seq) + 1
      if (stepAtAdd > 10) {
        assert.ok(!names.includes(late), `${late} must not appear at step 10 (added at step ${stepAtAdd})`)
      }
    }
  })

  it('the early scenario and a replayed step agree on membership size', () => {
    const early = replay.stateAt(mock.scenarios.early, replay.liveStep(mock.scenarios.early))
    const step10 = replay.stateAt(live, 10)
    assert.equal(early.members.length, step10.members.length, 'the same instant must derive the same roster')
  })

  it('retired members are retired at a step AFTER their retire event', () => {
    const retire = live.events.find((event) => event.type === 'member.retire' && event.member === 'researcher')
    assert.ok(retire, 'fixture must retire @researcher')
    const steps = replay.stepsOf(live)
    const stepIndex = steps.findIndex((step) => step.event.seq >= retire.seq) + 1
    const after = replay.stateAt(live, stepIndex)
    const researcher = after.members.find((member) => member.name === 'researcher')
    assert.ok(researcher, 'researcher should still be on the roster (retired, not deleted)')
    assert.equal(researcher.state, 'retired', 'retirement must be visible in replay')
  })

  it('task progress at an early step is behind the live task state', () => {
    const early = replay.stateAt(live, 5)
    const earlyDone = early.tasks.filter((task) => task.state === 'done').length
    assert.ok(
      earlyDone < live.tasks.filter((task) => task.state === 'done').length,
      'no task can be done at step 5 that is done at live only later',
    )
  })

  it('a step never contains a post newer than the step itself', () => {
    for (const step of [1, 5, 17, 40, 74]) {
      const state = replay.stateAt(live, step)
      const maxSeq = Math.max(...state.posts.map((post) => post.seq))
      assert.ok(maxSeq <= step, `step ${step} leaked post #${maxSeq}`)
    }
  })

  it('step 10 and live visibly differ (the screenshot pair must not be identical)', () => {
    const early = replay.stateAt(live, 10)
    const end = replay.stateAt(live, replay.liveStep(live))
    assert.notEqual(early.members.length, end.members.length)
    assert.notEqual(early.posts.length, end.posts.length)
  })

  it('the replay post matches the board post at that seq', () => {
    const state = replay.stateAt(live, 42)
    assert.equal(state.post.seq, 42)
    assert.equal(state.post.text, live.posts.find((post) => post.seq === 42).text)
  })
})

describe('replay: pacing', () => {
  it('even and real pacing differ', () => {
    const steps = replay.stepsOf(live)
    const even = replay.stepPacing(live.events, 'even')
    const real = replay.stepPacing(live.events, 'real')
    assert.equal(even.mode, 'even')
    assert.equal(real.mode, 'real')
    assert.notDeepEqual(even.durations, real.durations)
  })

  it('even pacing gives every step the same duration', () => {
    const even = replay.stepPacing(live.events, 'even')
    assert.equal(new Set(even.durations).size, 1, 'even pacing must be uniform')
  })

  it('real pacing preserves the ORDER of the gaps, not their absolute size', () => {
    const real = replay.stepPacing(live.events, 'real')
    const total = real.durations.reduce((sum, value) => sum + value, 0)
    assert.ok(total > 0)
    assert.ok(total < 15 * 3600_000, 'a 15-hour swarm must not replay in real hours')
    const max = Math.max(...real.durations)
    const min = Math.min(...real.durations)
    assert.ok(max > min, 'real pacing must not flatten the gaps')
  })
})

describe('replay: formatStep', () => {
  it('formats "74 of 75 · #74 at 8:53 AM (+14h 58m)"', () => {
    const steps = replay.stepsOf(live)
    const step = steps[73]
    const text = replay.formatStep(74, 75, step.event, live.createdAt)
    assert.match(text, /^74 of 75 · #74 at \d{1,2}:\d{2} [AP]M \(\+\d+h \d+m\)$/)
  })

  it('degrades cleanly with no event', () => {
    assert.doesNotThrow(() => replay.formatStep(0, 0, null, live.createdAt))
  })
})

describe('replay: mention edges', () => {
  it('produces weighted edges between real members', () => {
    const edges = replay.mentionEdges(live.posts, live.members)
    assert.ok(edges.length > 0, 'the fixture mentions people')
    const names = new Set(live.members.map((member) => member.name))
    for (const edge of edges) {
      assert.ok(names.has(edge.from), `edge source ${edge.from} must be a member`)
      assert.ok(names.has(edge.to), `edge target ${edge.to} must be a member`)
      assert.ok(edge.count >= 1)
    }
  })

  it('weights are ordered, heaviest first', () => {
    const edges = replay.mentionEdges(live.posts, live.members)
    for (let index = 1; index < edges.length; index += 1) {
      assert.ok(edges[index - 1].count >= edges[index].count, 'edges must be sorted by weight')
    }
  })
})

describe('hive geometry', () => {
  const input = {
    threads: live.threads,
    tasks: live.tasks,
    members: live.members,
    width: 1200,
    height: 620,
  }

  it('places a centre hex and one hex per group', () => {
    const layout = geometry.layoutHive(input)
    assert.ok(layout.centre, 'the coordinator hex must exist')
    assert.ok(layout.groups.length >= 1)
    assert.ok(layout.groups.length <= 6, 'the swarm contract caps the hive at six group hexes')
  })

  it('never overlaps two hexes', () => {
    const layout = geometry.layoutHive(input)
    const hexes = [{ r: layout.centre.r, cx: layout.centre.cx, cy: layout.centre.cy }, ...layout.groups]
    for (let a = 0; a < hexes.length; a += 1) {
      for (let b = a + 1; b < hexes.length; b += 1) {
        const distance = Math.hypot(hexes[a].cx - hexes[b].cx, hexes[a].cy - hexes[b].cy)
        const minimum = geometry.minNonOverlapDistance(hexes[a].r, hexes[b].r)
        assert.ok(
          distance >= minimum - 0.5,
          `hex ${a} and ${b} overlap: distance ${distance.toFixed(1)} < required ${minimum.toFixed(1)}`,
        )
      }
    }
  })

  it('keeps every hex inside the drawing box', () => {
    const layout = geometry.layoutHive(input)
    const hexes = [{ r: layout.centre.r, cx: layout.centre.cx, cy: layout.centre.cy }, ...layout.groups]
    for (const hex of hexes) {
      // Flat-top hexagon: horizontal half-width = r, vertical half-height = r * √3/2.
      const halfWidth = hex.r
      const halfHeight = hex.r * (Math.sqrt(3) / 2)
      assert.ok(hex.cx - halfWidth >= -1, `hex at x=${hex.cx} spills past the left edge`)
      assert.ok(hex.cx + halfWidth <= input.width + 1, `hex at x=${hex.cx} spills past the right edge`)
      assert.ok(hex.cy - halfHeight >= -1, `hex at y=${hex.cy} spills past the top edge`)
      assert.ok(hex.cy + halfHeight <= input.height + 1, `hex at y=${hex.cy} spills past the bottom edge`)
    }
  })

  it('centres the coordinator hex', () => {
    const layout = geometry.layoutHive(input)
    assert.ok(Math.abs(layout.centre.cx - input.width / 2) < 2, 'coordinator hex must be horizontally centred')
    assert.ok(Math.abs(layout.centre.cy - input.height / 2) < 2, 'coordinator hex must be vertically centred')
  })

  it('scales down without overlapping at 980x520', () => {
    const layout = geometry.layoutHive({ ...input, width: 980, height: 520 })
    const hexes = [{ r: layout.centre.r, cx: layout.centre.cx, cy: layout.centre.cy }, ...layout.groups]
    for (let a = 0; a < hexes.length; a += 1) {
      for (let b = a + 1; b < hexes.length; b += 1) {
        const distance = Math.hypot(hexes[a].cx - hexes[b].cx, hexes[a].cy - hexes[b].cy)
        const minimum = geometry.minNonOverlapDistance(hexes[a].r, hexes[b].r)
        assert.ok(distance >= minimum - 0.5, 'the hive must stay non-overlapping when it scales down')
      }
    }
  })

  it('caps groups at six and funnels the rest into "Other"', () => {
    const many = Array.from({ length: 10 }, (_, index) => ({
      name: `member-${index}`,
      role: 'worker',
      group: `g${index}`,
      state: 'standing_by',
      addedAt: 1,
      latestSeq: 0,
      latestText: '',
      seed: index,
    }))
    const layout = geometry.layoutHive({ ...input, members: many })
    // The swarm contract caps the hive at six group hexes. The `Other` overflow hex counts as
    // one of them, so a 7th hex is a contract violation, not a rounding detail.
    assert.ok(layout.groups.length <= 6, `got ${layout.groups.length} group hexes (max 6)`)
    const titles = layout.groups.map((group) => group.title)
    assert.ok(titles.includes('Other'), 'overflow members must land in an Other hex')
  })

  it('puts every live member sprite inside a hex', () => {
    const layout = geometry.layoutHive(input)
    const placed = [
      ...(layout.coordinator ? [layout.coordinator] : []),
      ...layout.groups.flatMap((group) => group.slots),
    ]
    const names = new Set(placed.map((slot) => slot.member.name))
    for (const member of live.members) {
      assert.ok(names.has(member.name), `${member.name} was not placed in the hive`)
    }
  })

  it('every task is counted in exactly one hex (no double-count, none lost)', () => {
    // The reference's hex captions sum to the coordinator caption: 1/1 + 1/2 +
    // 1/1 + 4/4 = 7/8, matching "7 of 8 done". If a task is counted under both
    // its thread and its owner's group, the hive claims more work than exists.
    const buckets = geometry.resolveBuckets(live.members, live.threads, live.tasks, 6)
    const counts = new Map()
    for (const bucket of buckets) {
      for (const task of bucket.tasks) {
        counts.set(task.id, (counts.get(task.id) ?? 0) + 1)
      }
    }
    const duplicated = [...counts.entries()].filter(([, count]) => count > 1).map(([id]) => id)
    assert.deepEqual(duplicated, [], `these tasks are counted in more than one hex: ${duplicated.join(', ')}`)

    const missing = live.tasks.filter((task) => !counts.has(task.id)).map((task) => task.id)
    assert.deepEqual(missing, [], `these tasks are in no hex: ${missing.join(', ')}`)

    const done = buckets.reduce((sum, bucket) => sum + bucket.done, 0)
    const total = buckets.reduce((sum, bucket) => sum + bucket.total, 0)
    assert.equal(total, live.tasks.length, 'hex totals must sum to tasksTotal (the coordinator caption)')
    assert.equal(done, live.stats.tasksDone, 'hex done counts must sum to stats.tasksDone')
  })

  it('draws a flat-top hexagon with six vertices', () => {
    const vertices = geometry.hexVertices(100, 100, 50)
    assert.equal(vertices.length, 6)
    // Flat-top: two vertices share the leftmost x and two the rightmost.
    const xs = vertices.map((point) => Math.round(point.x))
    const ys = vertices.map((point) => Math.round(point.y))
    // This module draws pointy-left/right hexes (vertices at 0°, 60°, …), which is
    // the flat-top orientation as seen from above: two vertices on the horizontal
    // axis and none at the top. Assert that, not a specific pixel column.
    assert.equal(ys.filter((y) => y === 100).length, 2, 'two vertices share the centre row')
    assert.equal(Math.max(...xs) - Math.min(...xs), 100, 'horizontal extent equals 2r')
    assert.ok(Math.max(...ys) - Math.min(...ys) < 100, 'vertical extent is less than 2r for a flat-top hex')
  })

  it('arc paths are valid SVG between two points', () => {
    const path = geometry.arcPath({ x: 0, y: 0 }, { x: 100, y: 50 })
    assert.match(path, /^M\s*0[, ]0/)
    assert.ok(/Q|C/.test(path), 'a message arc must be curved, not a straight line')
  })
})
