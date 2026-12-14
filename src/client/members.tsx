/** @jsxRuntime classic */
/** @jsx h */
/**
 * Members tab (CONTRACT §6.3).
 *
 * Coordinator row first (it is not a roster row in the host, so it is
 * synthesized from the snapshot), then three collapsible buckets — ACTIVE,
 * STANDING BY, RETIRED — in that order. Clicking any row opens the Board
 * filtered to that member.
 *
 * The bucket rules come from `stats.ts` (monitors and the coordinator are
 * excluded there), and this file repeats the same filter rather than trusting
 * counts: a snapshot built by an older host must still render correctly.
 */
import { createElement as h, useMemo, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { T, card } from './theme'
import type { Member, Post, Snapshot } from './types'
import {
  MONITOR_SUBTITLE,
  coordinator,
  coordinatorAuthor,
  memberTask,
  modelLabel,
  roleLabel,
  rosterMembers,
  seqLabel,
  statusWord,
} from './format'
import { Avatar, Dot, IconChevron, SearchField } from './controls'

/** Avatar frame size per CONTRACT §6.3 (52 px on member rows). */
const ROW_AVATAR = 52

function MemberRow({
  snapshot,
  member,
  onClick,
  dimmed,
}: {
  snapshot: Snapshot
  member: Member
  onClick: (name: string) => void
  dimmed?: boolean
}) {
  const task = memberTask(snapshot, member)
  const status = statusWord(member)
  const active = member.state === 'active'

  // Reference layout (CONTRACT §6.3):
  //   active      → `@name  Working`            right `model · #seq`
  //                 task title
  //                 task detail / latest text (2 lines)
  //   standing by → `@name  <task title>`       right `model · #seq`
  //                 latest text (2 lines)
  // The role word is only the fallback when the member has no task at all.
  const slotText = active ? status : task ? task.title : roleLabel(member.role)
  const slotColor = active ? T.blue : T.muted
  const secondLine = active && task ? task.title : ''
  const body = active && task ? task.detail || member.latestText : member.latestText

  return h(
    'button',
    {
      type: 'button',
      className: 'dsh-swarm-member-row',
      onClick: () => onClick(member.name),
      title: `Show @${member.name} on the board`,
      style: {
        display: 'flex',
        alignItems: 'flex-start',
        gap: 14,
        width: '100%',
        padding: '13px 8px',
        border: 'none',
        background: 'transparent',
        color: 'inherit',
        cursor: 'pointer',
        font: 'inherit',
        textAlign: 'left',
        opacity: dimmed ? 0.55 : 1,
      },
      'data-testid': `member-${member.name}`,
    },
    h(
      'span',
      { style: { position: 'relative', display: 'inline-flex', flex: 'none' } },
      h(Avatar, {
        seed: member.seed,
        role: member.role,
        size: ROW_AVATAR,
        ring: active ? T.green : undefined,
        dimmed: dimmed || member.state === 'retired' || member.state === 'killed',
        name: member.name,
      }),
      active
        ? h('span', {
            style: {
              position: 'absolute',
              // The badge sits INSIDE the avatar corner rather than straddling
              // it. A negative offset or a transform makes the positioned
              // wrapper report the overflow through scrollWidth, which is how a
              // 2px decoration turns into a phantom horizontal scrollbar in a
              // narrow panel. Inside the frame it costs nothing.
              right: 1,
              bottom: 1,
              width: 11,
              height: 11,
              borderRadius: '50%',
              background: T.green,
              border: `2px solid ${T.panel}`,
            },
            title: 'Working now',
          })
        : null,
    ),
    h(
      'div',
      { style: { flex: 1, minWidth: 0 } },
      h(
        'div',
        { style: { display: 'flex', alignItems: 'baseline', gap: 10, minWidth: 0 } },
        h('span', { style: { fontSize: 15.5, fontWeight: 600, color: T.text, whiteSpace: 'nowrap' } }, `@${member.name}`),
        h(
          'span',
          {
            style: {
              fontSize: 14.5,
              color: slotColor,
              flex: 1,
              minWidth: 0,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            },
          },
          slotText,
        ),
        h(
          'span',
          { style: { fontSize: 13.5, color: T.dim, whiteSpace: 'nowrap', flex: 'none' } },
          `${modelLabel(member)} · ${seqLabel(member.latestSeq)}`,
        ),
      ),
      secondLine
        ? h(
            'div',
            {
              style: {
                fontSize: 14.5,
                color: T.muted,
                marginTop: 3,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              },
            },
            secondLine,
          )
        : null,
      body
        ? h(
            'div',
            {
              className: 'dsh-swarm-clamp-2',
              style: {
                fontSize: 14.5,
                color: T.muted,
                marginTop: 3,
                lineHeight: '20px',
                opacity: member.state === 'retired' ? 0.75 : 1,
              },
            },
            body,
          )
        : null,
    ),
  )
}

function CoordinatorRow({ snapshot, onClick }: { snapshot: Snapshot; onClick: (name: string) => void }) {
  const lead = coordinator(snapshot)
  const author = coordinatorAuthor(snapshot)
  let latest: Post | undefined
  for (let index = snapshot.posts.length - 1; index >= 0; index -= 1) {
    const post = snapshot.posts[index]
    if (post && post.author === author) {
      latest = post
      break
    }
  }
  const text = latest?.text || lead.latestText
  return h(
    'button',
    {
      type: 'button',
      className: 'dsh-swarm-member-row',
      onClick: () => onClick(lead.name),
      title: 'Show the coordinator on the board',
      style: {
        display: 'flex',
        alignItems: 'flex-start',
        gap: 14,
        width: '100%',
        padding: '6px 8px 16px',
        border: 'none',
        borderBottom: `1px solid ${T.border}`,
        background: 'transparent',
        color: 'inherit',
        cursor: 'pointer',
        font: 'inherit',
        textAlign: 'left',
      },
      'data-testid': 'member-coordinator',
    },
    h(Avatar, { seed: lead.seed, role: 'coordinator', size: ROW_AVATAR, name: lead.name }),
    h(
      'div',
      { style: { flex: 1, minWidth: 0 } },
      h(
        'div',
        { style: { display: 'flex', alignItems: 'baseline', gap: 10, minWidth: 0 } },
        h('span', { style: { fontSize: 15.5, fontWeight: 600, color: T.text } }, `@${lead.name}`),
        h('span', { style: { fontSize: 14.5, color: T.muted, flex: 1, minWidth: 0 } }, 'Coordinator'),
        h(
          'span',
          { style: { fontSize: 13.5, color: T.dim, whiteSpace: 'nowrap', flex: 'none' } },
          `${modelLabel(lead)} · ${seqLabel(latest?.seq ?? lead.latestSeq)}`,
        ),
      ),
      h('div', { style: { fontSize: 13.5, color: T.dim, marginTop: 2 } }, MONITOR_SUBTITLE),
      text
        ? h(
            'div',
            {
              className: 'dsh-swarm-clamp-2',
              style: { fontSize: 14.5, color: T.muted, marginTop: 4, lineHeight: '20px' },
            },
            text,
          )
        : null,
    ),
  )
}

function Group({
  title,
  count,
  children,
  collapsed,
  onToggle,
  divider,
}: {
  title: string
  count: number
  children?: ReactNode
  collapsed: boolean
  onToggle: () => void
  divider?: boolean
}) {
  return h(
    'div',
    { style: { marginTop: divider ? 10 : 18 } },
    h(
      'button',
      {
        type: 'button',
        onClick: onToggle,
        'aria-expanded': !collapsed,
        style: {
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          width: '100%',
          padding: '8px 8px',
          border: 'none',
          borderTop: divider ? `1px solid ${T.border}` : 'none',
          background: 'transparent',
          color: 'inherit',
          cursor: 'pointer',
          font: 'inherit',
          textAlign: 'left',
        },
      },
      h(
        'span',
        {
          style: {
            fontSize: 13,
            letterSpacing: 1.1,
            fontWeight: 600,
            color: T.muted,
            flex: 'none',
          },
        },
        title,
      ),
      h('span', { style: { fontSize: 13, color: T.dim, flex: 1 } }, String(count)),
      // The reference shows the disclosure chevron only on a collapsed group,
      // pointing DOWN (the direction the rows will appear). `open` here means
      // "rotate 180°", so a collapsed group must pass false. An expanded group
      // still toggles on click, it just does not advertise it.
      collapsed ? h(IconChevron, { size: 16, open: false }) : null,
    ),
    collapsed ? null : children,
  )
}

export interface MembersProps {
  snapshot: Snapshot
  onMember: (name: string) => void
}

export function MembersTab({ snapshot, onMember }: MembersProps) {
  const [query, setQuery] = useState('')
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({ retired: true })

  const roster = useMemo(
    () => rosterMembers(snapshot),
    [snapshot.members],
  )

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase().replace(/^@/, '')
    if (!needle) return roster
    return roster.filter((member) => {
      if (member.name.toLowerCase().includes(needle)) return true
      if (member.latestText.toLowerCase().includes(needle)) return true
      if (roleLabel(member.role).toLowerCase().includes(needle)) return true
      const task = memberTask(snapshot, member)
      return Boolean(task && task.title.toLowerCase().includes(needle))
    })
  }, [roster, query, snapshot])

  const active = filtered.filter((member) => member.state === 'active')
  const standing = filtered.filter((member) => member.state === 'standing_by')
  const retired = filtered.filter((member) => member.state === 'retired' || member.state === 'killed')
  const lead = coordinator(snapshot)
  const alias = coordinatorAuthor(snapshot)
  const leadNeedle = query.trim().toLowerCase().replace(/^@/, '')
  const showCoordinator =
    !query.trim() ||
    lead.name.toLowerCase().includes(leadNeedle) ||
    alias.toLowerCase().includes(leadNeedle) ||
    'coordinator'.includes(query.trim().toLowerCase())

  const toggle = (key: string) => setCollapsed((current) => ({ ...current, [key]: !current[key] }))

  return h(
    'div',
    { style: { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }, 'data-testid': 'tab-members' },
    h(
      'div',
      { style: { padding: '14px 20px 8px', flex: 'none' } },
      h(SearchField, { value: query, onChange: setQuery, placeholder: 'Search members' }),
    ),
    h(
      'div',
      {
        className: 'dsh-swarm-scroll',
        tabIndex: 0,
        role: 'region',
        'aria-label': 'Members',
        style: { flex: 1, minHeight: 0, overflowY: 'auto', overflowX: 'hidden', padding: '8px 20px 24px' },
      },
      showCoordinator ? h(CoordinatorRow, { snapshot, onClick: onMember }) : null,
      active.length > 0
        ? h(
            Group,
            {
              title: 'ACTIVE',
              count: active.length,
              collapsed: Boolean(collapsed.active),
              onToggle: () => toggle('active'),
            },
            ...active.map((member) => h(MemberRow, { key: member.name, snapshot, member, onClick: onMember })),
          )
        : null,
      standing.length > 0
        ? h(
            Group,
            {
              title: 'STANDING BY',
              count: standing.length,
              collapsed: Boolean(collapsed.standing),
              onToggle: () => toggle('standing'),
            },
            ...standing.map((member) => h(MemberRow, { key: member.name, snapshot, member, onClick: onMember })),
          )
        : null,
      retired.length > 0
        ? h(
            Group,
            {
              title: 'RETIRED',
              count: retired.length,
              collapsed: Boolean(collapsed.retired),
              onToggle: () => toggle('retired'),
              divider: true,
            },
            ...retired.map((member) =>
              h(MemberRow, { key: member.name, snapshot, member, onClick: onMember, dimmed: true }),
            ),
          )
        : null,
      active.length === 0 && standing.length === 0 && retired.length === 0
        ? h(
            'div',
            {
              style: {
                ...card({ padding: '22px 20px' }),
                color: T.muted,
                fontSize: 14.5,
                marginTop: 14,
              } as CSSProperties,
            },
            query.trim() ? 'No members match that search.' : 'No workers yet — the coordinator has not added any.',
          )
        : null,
      snapshot.members.some((member) => member.role === 'monitor')
        ? h(
            'div',
            {
              style: {
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                marginTop: 18,
                padding: '10px 12px',
                borderRadius: 10,
                border: `1px solid ${T.border}`,
                color: T.dim,
                fontSize: 13,
              },
            },
            h(Dot, { color: T.purple, size: 7 }),
            'The stall monitor is host bookkeeping, not a member — it is shown on the coordinator card.',
          )
        : null,
    ),
  )
}
