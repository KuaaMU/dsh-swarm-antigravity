/**
 * Mention parsing and group resolution (the mention and wake rules; `@fix` wakes the group).
 *
 * Tested against the REAL src/mentions.js. The point of these cases is the
 * negative ones: quoted text and code blocks must never wake anybody, and a
 * retired member must never be addressable — those are the failures that look
 * like working software.
 */
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

const { parseMentions, resolveTargets, resolveMentions, shouldWake, stripMentionInertText } =
  await import('../src/mentions.js')

const ROSTER = [
  { name: 'coordinator', role: 'coordinator' },
  { name: 'track-single', role: 'worker', group: 'zoom' },
  { name: 'track-interp', role: 'worker', group: 'zoom' },
  { name: 'flow-planner', role: 'worker', group: 'flow' },
  { name: 'verifier-2', role: 'verifier', group: 'verify' },
  { name: 'old-worker', role: 'worker', group: 'zoom', retiredAt: 1000 },
  { name: 'dead-worker', role: 'worker', killed: true },
]

describe('mentions: parsing', () => {
  it('parses plain mentions once, in order', () => {
    assert.deepEqual(parseMentions('@track-single and @verifier-2 and @track-single'), ['track-single', 'verifier-2'])
  })

  it('does not parse a mention out of an inline code span', () => {
    assert.deepEqual(parseMentions('Run `@track-single` yourself'), [])
  })

  it('does not parse a mention out of a fenced code block', () => {
    const text = 'Example:\n```\n@track-single please do this\n```\nDone.'
    assert.deepEqual(parseMentions(text), [])
  })

  it('does not parse a mention out of a block quote', () => {
    assert.deepEqual(parseMentions('> @track-single said hello'), [])
  })

  it('still parses a real mention next to an inert one', () => {
    const text = 'Quoting `@track-single` here, but @verifier-2 should act.'
    assert.deepEqual(parseMentions(text), ['verifier-2'])
  })

  it('does not treat an email address as a mention', () => {
    assert.deepEqual(parseMentions('mail me at foo@track-single.com'), [])
  })

  it('keeps stripMentionInertText from eating surrounding prose', () => {
    const stripped = stripMentionInertText('before `@x` after')
    assert.ok(stripped.includes('before'), 'prose before the span survives')
    assert.ok(stripped.includes('after'), 'prose after the span survives')
  })
})

describe('mentions: group resolution', () => {
  it('@group resolves to every live member of the group', () => {
    const result = resolveTargets(['zoom'], ROSTER)
    assert.deepEqual(result.resolved.sort(), ['track-interp', 'track-single'])
    assert.deepEqual(result.groups, ['zoom'])
  })

  it('never resolves a retired or killed member through its group', () => {
    const result = resolveTargets(['zoom'], ROSTER)
    assert.ok(!result.resolved.includes('old-worker'), 'retired member must not be woken by its group')
    assert.ok(!result.resolved.includes('dead-worker'), 'killed member must not be woken')
  })

  it('a direct name wins over the group with the same name', () => {
    // A member literally named `zoom` must be addressed directly, not expanded.
    const roster = [...ROSTER, { name: 'zoom', role: 'worker' }]
    const result = resolveTargets(['zoom'], roster)
    assert.deepEqual(result.resolved, ['zoom'])
    assert.deepEqual(result.groups, [])
  })

  it('@group-N addresses slot N of the group', () => {
    const result = resolveTargets(['zoom-1'], ROSTER)
    assert.deepEqual(result.resolved, ['track-single'])
  })

  it('@group-N addresses one slot without also matching the whole group', () => {
    const result = resolveTargets(['zoom-2'], ROSTER)
    assert.deepEqual(result.resolved, ['track-interp'])
    assert.deepEqual(result.groups, [], 'an indexed slot must not wake every member of the group')
  })

  it('@group-N prefers a literal member of that name when one exists', () => {
    const roster = [...ROSTER, { name: 'zoom-2', role: 'worker' }]
    const result = resolveTargets(['zoom-2'], roster)
    assert.deepEqual(result.resolved, ['zoom-2'])
    assert.deepEqual(result.groups, [], 'a literal match must not also expand the group')
  })

  it('reports an unknown token as unresolved', () => {
    const result = resolveTargets(['nobody'], ROSTER)
    assert.deepEqual(result.resolved, [])
    assert.deepEqual(result.unresolved, ['nobody'])
  })

  it('@all resolves to every addressable member only', () => {
    const result = resolveTargets(['all'], ROSTER)
    assert.ok(result.resolved.includes('coordinator'))
    assert.ok(!result.resolved.includes('old-worker'))
    assert.ok(!result.resolved.includes('dead-worker'))
  })

  it('the v0.1 name-list resolver still expands @all', () => {
    const result = resolveMentions(['all', 'nobody'], ['a', 'b'])
    assert.deepEqual(result.resolved.sort(), ['a', 'b'])
    assert.deepEqual(result.unresolved, ['nobody'])
  })
})

describe('mentions: shouldWake', () => {
  const post = (mentions) => ({ mentions })

  it('wakes a named member', () => {
    assert.equal(shouldWake(ROSTER[1], post(['track-single']), false), true)
  })

  it('does not wake an unnamed member', () => {
    assert.equal(shouldWake(ROSTER[1], post(['verifier-2']), false), false)
  })

  it('wakes every member on @all', () => {
    assert.equal(shouldWake(ROSTER[1], post([]), true), true)
  })

  it('wakes by group match', () => {
    assert.equal(shouldWake(ROSTER[1], post([]), false, ['zoom']), true)
    assert.equal(shouldWake(ROSTER[3], post([]), false, ['zoom']), false, 'a different group must not wake')
  })

  it('never wakes a retired member, even when named directly', () => {
    assert.equal(shouldWake(ROSTER[5], post(['old-worker']), true, ['zoom']), false)
  })

  it('never wakes a killed member', () => {
    assert.equal(shouldWake(ROSTER[6], post(['dead-worker']), true), false)
  })

  it('wakes an "anything" member for every post', () => {
    assert.equal(shouldWake({ name: 'x', wakeMode: 'anything' }, post([]), false), true)
  })
})
