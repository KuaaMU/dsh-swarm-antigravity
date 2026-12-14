/** @jsxRuntime classic */
/** @jsx h */
/**
 * Board tab (CONTRACT §6.2).
 *
 * A reverse-chronological log of every post, newest at the bottom, with the
 * two things the coordinator actually needs to read: who was addressed and what
 * was said. Rows collapse to six lines; "Show more" expands in place. The list
 * only auto-scrolls when the reader is already near the bottom, so reading old
 * posts is not interrupted by a new frame.
 */
import {
  createElement as h,
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { T, postStamp } from './theme'
import type { MemberRole, Post, PostKind, Snapshot } from './types'
import { coordinator, coordinatorAuthor, kindLabel, matchesQuery, runs } from './format'
import { ActiveFilter, Avatar, FunnelFilter, SearchField, type BoardFilter } from './controls'

const KINDS: PostKind[] = ['brief', 'post', 'report', 'verify', 'milestone', 'system', 'reply']

/** Inline styling for one run of post text (code / mention / link / plain). */
function RunSpan({ run }: { run: ReturnType<typeof runs>[number] }) {
  if (run.type === 'bold') {
    return h('strong', { style: { fontWeight: 600, color: T.text } }, run.value)
  }
  if (run.type === 'code') {
    return h(
      'code',
      {
        style: {
          fontFamily: T.mono,
          fontSize: '0.92em',
          padding: '1px 5px',
          borderRadius: 5,
          background: T.card3,
          color: '#cfd6e4',
        },
      },
      run.value,
    )
  }
  if (run.type === 'mention') {
    return h(
      'span',
      {
        style: {
          color: T.blue,
          background: 'rgba(111,159,224,0.12)',
          borderRadius: 4,
          padding: '0 2px',
        },
      },
      `@${run.value}`,
    )
  }
  if (run.type === 'link') {
    return h('span', { style: { color: T.blue, textDecoration: 'underline', textDecorationColor: 'rgba(111,159,224,0.4)' } }, run.value)
  }
  return h('span', null, run.value)
}

/** Render a body with code/mention/link treatments, preserving line breaks. */
function Body({ text }: { text: string }) {
  const paragraphs = text.split('\n')
  return h(
    'div',
    { style: { fontSize: 15, lineHeight: '23px', color: '#c9ced8', wordBreak: 'break-word', overflowWrap: 'anywhere' } },
    ...paragraphs.map((line, index) =>
      h(
        'div',
        { key: index },
        ...runs(line).map((run, runIndex) => h(RunSpan, { key: runIndex, run })),
      ),
    ),
  )
}

interface PostRowProps {
  post: Post
  authorRole: MemberRole
  authorSeed: number
  expanded: boolean
  onToggle: (seq: number) => void
  onMember: (name: string) => void
}

function PostRow({
  post,
  authorRole,
  authorSeed,
  expanded,
  onToggle,
  onMember,
}: PostRowProps) {
  const role = authorRole
  const seed = authorSeed
  const bodyId = useId()
  // Whether this post really exceeds six lines is MEASURED, not guessed from a
  // character count: a short post full of narrow characters can wrap past six
  // lines while a long one with wide characters does not, and a guessed
  // threshold either hides "Show more" where it is needed or shows it where the
  // whole post already fits.
  const body = useRef<HTMLDivElement | null>(null)
  const [collapsible, setCollapsible] = useState(false)

  useLayoutEffect(() => {
    const node = body.current
    if (!node) return
    // Only measure while collapsed. Expanded, the clamp is off, so
    // scrollHeight === clientHeight and the measurement would report "fits" and
    // remove the very button the reader just pressed.
    if (expanded) return undefined
    const measure = () => setCollapsible(node.scrollHeight > node.clientHeight + 2)
    measure()
    if (typeof ResizeObserver === 'function') {
      const observer = new ResizeObserver(measure)
      observer.observe(node)
      return () => observer.disconnect()
    }
    return undefined
  }, [post.text, expanded])

  return h(
    'article',
    {
      className: 'dsh-swarm-row',
      style: {
        display: 'flex',
        gap: 14,
        padding: '16px 20px',
        borderBottom: `1px solid ${T.borderSoft}`,
      },
      'data-testid': `post-${post.seq}`,
    },
    h(Avatar, { seed, role, size: 44, name: post.author, dimmed: role === 'monitor' }),
    h(
      'div',
      { style: { flex: 1, minWidth: 0 } },
      h(
        'div',
        { style: { display: 'flex', alignItems: 'baseline', gap: 8, minWidth: 0 } },
        h(
          'button',
          {
            type: 'button',
            onClick: () => onMember(post.author),
            title: `Filter the board to @${post.author}`,
            style: {
              border: 'none',
              background: 'transparent',
              padding: 0,
              font: 'inherit',
              fontSize: 15.5,
              fontWeight: 700,
              color: T.text,
              cursor: 'pointer',
              flex: 'none',
            },
          },
          `@${post.author}`,
        ),
        (post.mentions ?? []).length > 0
          ? h(
              'span',
              {
                style: {
                  display: 'inline-flex',
                  alignItems: 'baseline',
                  gap: 6,
                  fontSize: 15,
                  color: T.dim,
                  minWidth: 0,
                  overflow: 'hidden',
                  whiteSpace: 'nowrap',
                },
              },
              '→',
              h(
                'span',
                {
                  style: {
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  },
                },
                (post.mentions ?? []).map((name) => `@${name}`).join(' '),
              ),
            )
          : null,
        h('span', { style: { flex: 1, minWidth: 8 } }),
        h(
          'span',
          {
            style: {
              fontSize: 13.5,
              color: T.muted,
              whiteSpace: 'nowrap',
              flex: 'none',
              letterSpacing: 0.1,
            },
          },
          postStamp(post.seq, post.time),
        ),
      ),
      h(
        'div',
        { style: { marginTop: 6 } },
        h(
          'div',
          {
            ref: body,
            id: bodyId,
            className: expanded ? undefined : 'dsh-swarm-clamp-6',
            style: { position: 'relative' },
          },
          h(Body, { text: post.text }),
        ),
        collapsible
          ? h(
              'button',
              {
                type: 'button',
                'aria-expanded': expanded,
                'aria-controls': bodyId,
                onClick: () => onToggle(post.seq),
                style: {
                  marginTop: 4,
                  padding: 0,
                  border: 'none',
                  background: 'transparent',
                  color: T.muted,
                  fontSize: 14,
                  cursor: 'pointer',
                  fontFamily: 'inherit',
                },
              },
              expanded ? 'Show less' : 'Show more',
            )
          : null,
      ),
    ),
  )
}

/** Compare the fields PostRow actually renders, not object identity: the host
 * sends a fresh snapshot (and fresh record objects) on every SSE frame, so a
 * plain `memo` would re-render every row on every mutation anyway. */
function samePost(left: Post, right: Post): boolean {
  if (
    left.seq !== right.seq ||
    left.text !== right.text ||
    left.author !== right.author ||
    left.time !== right.time ||
    left.kind !== right.kind
  ) {
    return false
  }
  const leftMentions = left.mentions ?? []
  const rightMentions = right.mentions ?? []
  if (leftMentions.length !== rightMentions.length) return false
  for (let index = 0; index < leftMentions.length; index += 1) {
    if (leftMentions[index] !== rightMentions[index]) return false
  }
  return true
}

function samePostRow(previous: PostRowProps, next: PostRowProps): boolean {
  return (
    previous.expanded === next.expanded &&
    previous.authorRole === next.authorRole &&
    previous.authorSeed === next.authorSeed &&
    samePost(previous.post, next.post)
  )
}

const PostRowMemo = memo(PostRow, samePostRow)

export interface BoardProps {
  snapshot: Snapshot
  /** Pre-applied member filter (clicking a member or the avatar strip). */
  memberFilter?: string
  onMemberFilter?: (name: string | undefined) => void
  /** Pre-applied thread filter. */
  threadFilter?: string
  onThreadFilter?: (id: string | undefined) => void
}

export function BoardTab({ snapshot, memberFilter, onMemberFilter, threadFilter, onThreadFilter }: BoardProps) {
  const [query, setQuery] = useState('')
  // Typing stays responsive on a large board: the field updates immediately and
  // the (much more expensive) filter pass catches up in a deferred render.
  const deferredQuery = useDeferredValue(query)
  const [filter, setFilter] = useState<BoardFilter>({})
  const [expanded, setExpanded] = useState<Record<number, boolean>>({})
  const scroller = useRef<HTMLDivElement | null>(null)
  // The board opens at the oldest post (like the reference) and only follows
  // new frames once the reader is near the bottom. The initial measurement in
  // the scroll effect counts the "everything fits" case as being at the bottom.
  const nearBottom = useRef(false)

  // The parent owns the member/thread filter so clicking a member on Overview
  // or Members lands here already filtered; the funnel edits the same state.
  const effective: BoardFilter = {
    member: memberFilter ?? filter.member,
    thread: threadFilter ?? filter.thread,
    kind: filter.kind,
  }

  // The host's synthesized coordinator is named `coordinator` while its posts
  // are authored under the root agent's name. Matching a member filter against
  // both names makes the Members/Overview coordinator entry actually find the
  // coordinator's posts instead of an empty board.
  const coordinatorName = useMemo(() => coordinator(snapshot).name, [snapshot])
  const coordinatorAlias = useMemo(() => coordinatorAuthor(snapshot), [snapshot])
  const memberByName = useMemo(() => {
    const map = new Map<string, (typeof snapshot.members)[number]>()
    for (const member of snapshot.members) map.set(member.name, member)
    if (coordinatorAlias && !map.has(coordinatorAlias)) map.set(coordinatorAlias, coordinator(snapshot))
    return map
  }, [snapshot, coordinatorAlias])

  const posts = useMemo(() => {
    const sorted = [...snapshot.posts].sort((a, b) => a.seq - b.seq)
    const selected = effective.member
    const coordinatorTargets = new Set<string>()
    if (selected && (selected === coordinatorName || selected === coordinatorAlias)) {
      coordinatorTargets.add(coordinatorName)
      if (coordinatorAlias) coordinatorTargets.add(coordinatorAlias)
    }
    return sorted.filter((post) => {
      if (selected) {
        const mentions = post.mentions ?? []
        const authorMatch = post.author === selected || coordinatorTargets.has(post.author)
        const mentionMatch = mentions.includes(selected) || mentions.some((name) => coordinatorTargets.has(name))
        if (!authorMatch && !mentionMatch) return false
      }
      if (effective.thread && post.threadId !== effective.thread) return false
      if (effective.kind && post.kind !== effective.kind) return false
      return matchesQuery(post, deferredQuery)
    })
  }, [snapshot.posts, effective.member, effective.thread, effective.kind, deferredQuery, coordinatorName, coordinatorAlias])

  // Track whether the reader is parked at the bottom. Only then does a new
  // frame scroll; otherwise the view would jump away mid-sentence.
  useEffect(() => {
    const node = scroller.current
    if (!node) return
    const update = () => {
      const distance = node.scrollHeight - node.scrollTop - node.clientHeight
      nearBottom.current = distance < 120
    }
    // Measure once on mount: if the whole board fits, the reader IS at the
    // bottom, and the first post that pushes it past the fold must be followed.
    update()
    node.addEventListener('scroll', update, { passive: true })
    return () => node.removeEventListener('scroll', update)
  }, [])

  useEffect(() => {
    const node = scroller.current
    if (!node || !nearBottom.current) return
    node.scrollTop = node.scrollHeight
  }, [posts.length, snapshot.latestSeq])

  const setMember = useCallback((name: string | undefined) => {
    if (onMemberFilter) onMemberFilter(name)
    setFilter((current) => ({ ...current, member: undefined }))
  }, [onMemberFilter])
  const setThread = useCallback((id: string | undefined) => {
    if (onThreadFilter) onThreadFilter(id)
    setFilter((current) => ({ ...current, thread: undefined }))
  }, [onThreadFilter])
  const toggleExpanded = useCallback((seq: number) => {
    setExpanded((current) => ({ ...current, [seq]: !current[seq] }))
  }, [])
  const filtersActive = Boolean(query || effective.member || effective.thread || effective.kind)

  const memberNames = snapshot.members
    .filter((member) => member.role !== 'monitor')
    .map((member) => member.name)
  const threadOptions = snapshot.threads.map((thread) => ({ id: thread.id, title: thread.title }))
  const activePills: { label: string; clear: () => void }[] = []
  if (effective.member) activePills.push({ label: `@${effective.member}`, clear: () => setMember(undefined) })
  if (effective.thread) {
    const title = snapshot.threads.find((thread) => thread.id === effective.thread)?.title || effective.thread
    activePills.push({ label: title, clear: () => setThread(undefined) })
  }
  if (effective.kind) activePills.push({ label: kindLabel(effective.kind), clear: () => setFilter((c) => ({ ...c, kind: undefined })) })

  return h(
    'div',
    { style: { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }, 'data-testid': 'tab-board' },
    h(
      'div',
      { style: { padding: '14px 20px 10px', flex: 'none' } },
      h(
        'div',
        { style: { display: 'flex', alignItems: 'center', gap: 10 } },
        h(
          'div',
          { style: { flex: 1, minWidth: 0 } },
          h(
            SearchField,
            { value: query, onChange: setQuery, placeholder: 'Search' },
          ),
        ),
        h(FunnelFilter, {
          filter: effective,
          onChange: (next) => {
            if (next.member !== effective.member) setMember(next.member)
            if (next.thread !== effective.thread) setThread(next.thread)
            setFilter((current) => ({ ...current, kind: next.kind }))
          },
          members: memberNames,
          threads: threadOptions,
          kinds: KINDS,
        }),
      ),
      activePills.length > 0
        ? h(
            'div',
            { style: { display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10 } },
            ...activePills.map((pill) => h(ActiveFilter, { key: pill.label, label: pill.label, onClear: pill.clear })),
          )
        : null,
    ),
    h(
      'div',
      {
        ref: scroller,
        className: 'dsh-swarm-scroll',
        tabIndex: 0,
        role: 'region',
        'aria-label': 'Board posts',
        style: {
          flex: 1,
          minHeight: 0,
          overflowY: 'auto',
          overflowX: 'hidden',
          paddingBottom: 8,
        },
      },
      posts.length === 0
        ? h(
            'div',
            {
              role: 'status',
              style: {
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
                height: '100%',
                minHeight: 240,
                padding: '0 32px',
                textAlign: 'center',
              },
            },
            h(
              'div',
              { style: { fontSize: 15, color: T.muted } },
              snapshot.posts.length === 0
                ? "No posts yet — the coordinator's brief will appear here."
                : 'No posts match these filters.',
            ),
            filtersActive
              ? h(
                  'button',
                  {
                    type: 'button',
                    onClick: () => {
                      setQuery('')
                      setMember(undefined)
                      setThread(undefined)
                      setFilter({})
                    },
                    style: {
                      border: 'none',
                      background: 'transparent',
                      color: T.blue,
                      fontSize: 14,
                      cursor: 'pointer',
                      fontFamily: 'inherit',
                    },
                  },
                  'Clear filters',
                )
              : null,
          )
        : h(
            'div',
            null,
            ...posts.map((post) =>
              h(PostRowMemo, {
                key: post.seq,
                post,
                authorRole: memberByName.get(post.author)?.role ?? 'worker',
                authorSeed: memberByName.get(post.author)?.seed ?? 0,
                expanded: Boolean(expanded[post.seq]),
                onToggle: toggleExpanded,
                onMember: setMember,
              }),
            ),
          ),
    ),
  )
}
