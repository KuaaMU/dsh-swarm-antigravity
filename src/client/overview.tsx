/** @jsxRuntime classic */
/** @jsx h */
/**
 * Overview tab (CONTRACT §6.1).
 *
 * Vertical order, exactly like the reference: GOAL card → Running card →
 * progress card → Threads section → The team. Each block is a separate card so
 * the eye can land on the goal, then what is moving, then how far along, then
 * the threads and the roster.
 */
import { createElement as h, useMemo, useState } from 'react'
import type { CSSProperties } from 'react'
import { T, card } from './theme'
import type { Member, Snapshot, Task, Thread } from './types'
import {
  MONITOR_SUBTITLE,
  coordinator,
  memberForName,
  roleLabel,
  rosterMembers,
  runningTasks,
  taskSubState,
  threadProgress,
  threadStateLabel,
  threadTasks,
  waitingSummary,
} from './format'
import {
  Avatar,
  Chip,
  Dot,
  IconChevron,
  IconChevronRight,
  IconDone,
  IconRing,
  MemberChip,
  ProgressRing,
  SegBar,
  Spinner,
} from './controls'

const pad = '20px 22px'

/** Member lookup used by chips; missing members still render as a bare `@name`. */
function memberOf(snapshot: Snapshot, name: string | undefined): Member | undefined {
  return memberForName(snapshot, name)
}

function OwnerChip({ snapshot, name, onClick }: { snapshot: Snapshot; name?: string; onClick?: (name: string) => void }) {
  if (!name) return null
  const member = memberOf(snapshot, name)
  return h(MemberChip, {
    name,
    seed: member?.seed ?? 0,
    role: member?.role ?? 'worker',
    onClick: onClick ? () => onClick(name) : undefined,
  })
}

/* ------------------------------------------------------------------ GOAL */

function GoalCard({ snapshot }: { snapshot: Snapshot }) {
  const goal = snapshot.goal
  if (!goal) return null
  return h(
    'section',
    { style: { ...card(), padding: pad, flex: 'none' } as CSSProperties, 'data-testid': 'overview-goal' },
    h(
      'div',
      {
        style: {
          fontSize: 13,
          letterSpacing: 1.4,
          fontWeight: 600,
          color: T.muted,
          marginBottom: 8,
        },
      },
      'GOAL',
    ),
    h('div', { style: { fontSize: 18, fontWeight: 600, color: T.text, lineHeight: '25px' } }, goal.title),
    goal.description
      ? h(
          'div',
          {
            style: {
              marginTop: 6,
              fontSize: 15,
              color: T.muted,
              lineHeight: '21px',
            },
          },
          goal.description,
        )
      : null,
  )
}

/* --------------------------------------------------------------- Running */

function RunningRow({ snapshot, task, onMember }: { snapshot: Snapshot; task: Task; onMember?: (name: string) => void }) {
  const detail = task.detail || (task.owner ? memberOf(snapshot, task.owner)?.latestText || '' : '')
  return h(
    'div',
    {
      className: 'dsh-swarm-row',
      style: {
        display: 'flex',
        flexDirection: 'column',
        gap: 4,
        padding: '12px 20px',
        borderTop: `1px solid ${T.border}`,
      },
    },
    h(
      'div',
      { style: { display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 } },
      task.state === 'review'
        ? h(Spinner, { size: 19, color: T.blue })
        : task.state === 'running'
          ? h(Spinner, { size: 19, color: T.blue })
          : h(IconRing, { size: 19, color: T.yellow }),
      h(
        'span',
        {
          style: {
            fontSize: 15.5,
            fontWeight: 600,
            color: T.text,
            flex: 1,
            minWidth: 0,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          },
        },
        task.title,
      ),
      task.state === 'review' ? h(Chip, { tone: 'review' }, 'In review') : null,
      h(OwnerChip, { snapshot, name: task.owner, onClick: onMember }),
    ),
    detail
      ? h(
          'div',
          {
            style: {
              paddingLeft: 29,
              fontSize: 14.5,
              color: T.muted,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            },
          },
          detail,
        )
      : null,
  )
}

function RunningCard({ snapshot, onMember }: { snapshot: Snapshot; onMember?: (name: string) => void }) {
  const tasks = runningTasks(snapshot)
  if (tasks.length === 0) return null
  return h(
    'section',
    { style: { ...card(), flex: 'none' } as CSSProperties, 'data-testid': 'overview-running' },
    h(
      'div',
      { style: { display: 'flex', alignItems: 'center', gap: 10, padding: '14px 20px 12px' } },
      h(Dot, { color: T.blue, size: 9, pulse: true }),
      h('span', { style: { fontSize: 17, fontWeight: 600, color: T.text } }, 'Running'),
      h('span', { style: { fontSize: 15, color: T.muted } }, String(tasks.length)),
    ),
    ...tasks.map((task) =>
      h(RunningRow, { key: task.id, snapshot, task, onMember }),
    ),
  )
}

/* -------------------------------------------------------------- Progress */

function DoneRow({ snapshot, task, onMember }: { snapshot: Snapshot; task: Task; onMember?: (name: string) => void }) {
  const detail = task.detail || (task.owner ? memberOf(snapshot, task.owner)?.latestText || '' : '')
  return h(
    'div',
    {
      className: 'dsh-swarm-row',
      style: {
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        padding: '10px 20px 10px 44px',
        borderTop: `1px solid ${T.border}`,
      },
    },
    h(
      'div',
      { style: { flex: 1, minWidth: 0 } },
      h(
        'div',
        {
          style: {
            fontSize: 15,
            fontWeight: 600,
            color: T.text,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          },
        },
        task.title,
      ),
      detail
        ? h(
            'div',
            {
              style: {
                fontSize: 14,
                color: T.muted,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              },
            },
            detail,
          )
        : null,
    ),
    h(OwnerChip, { snapshot, name: task.owner, onClick: onMember }),
  )
}

function ProgressCard({ snapshot, onMember }: { snapshot: Snapshot; onMember?: (name: string) => void }) {
  const [expanded, setExpanded] = useState(false)
  const done = snapshot.tasks.filter((task) => task.state === 'done')
  const total = snapshot.stats.tasksTotal || snapshot.tasks.length
  const doneCount = snapshot.stats.tasksDone || done.length
  const waiting = waitingSummary(snapshot)
  const openThreads = snapshot.stats.threadsOpen

  return h(
    'section',
    { style: { ...card(), flex: 'none' } as CSSProperties, 'data-testid': 'overview-progress' },
    h(
      'button',
      {
        type: 'button',
        onClick: () => setExpanded((value) => !value),
        'aria-expanded': expanded,
        style: {
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          width: '100%',
          padding: '14px 18px',
          border: 'none',
          background: 'transparent',
          color: 'inherit',
          cursor: 'pointer',
          font: 'inherit',
          textAlign: 'left',
        },
      },
      h(ProgressRing, { size: 22, value: total > 0 ? doneCount / total : 0 }),
      h('span', { style: { fontSize: 15.5, fontWeight: 600, color: T.text } }, `${doneCount} of ${total} tasks done`),
      h('span', { style: { flex: 1 } }),
      waiting
        ? h(
            'span',
            {
              style: {
                display: 'inline-flex',
                alignItems: 'center',
                gap: 7,
                fontSize: 14,
                color: T.muted,
                whiteSpace: 'nowrap',
              },
            },
            h(Dot, { color: T.yellow, size: 7 }),
            waiting.text,
          )
        : null,
      h(
        'span',
        { style: { fontSize: 14, color: T.muted, whiteSpace: 'nowrap' } },
        `${openThreads} thread${openThreads === 1 ? '' : 's'} open`,
      ),
      h(IconChevron, { size: 17, open: expanded }),
    ),
    expanded && done.length > 0
      ? h('div', { style: { borderTop: `1px solid ${T.border}` } }, ...done.map((task) => h(DoneRow, { key: task.id, snapshot, task, onMember })))
      : null,
    expanded && done.length === 0
      ? h(
          'div',
          { style: { padding: '4px 20px 16px', fontSize: 14, color: T.dim } },
          'No completed tasks yet.',
        )
      : null,
  )
}

/* --------------------------------------------------------------- Threads */

function ThreadTaskRow({ snapshot, task, onMember }: { snapshot: Snapshot; task: Task; onMember?: (name: string) => void }) {
  const sub = taskSubState(task).text
  const tone = task.state === 'done' ? T.green : task.state === 'review' || task.state === 'running' ? T.blue : T.yellow
  const glyph =
    task.state === 'done'
      ? h(IconDone, { size: 18, color: T.green })
      : task.state === 'running' || task.state === 'review'
        ? h(Spinner, { size: 18, color: T.blue })
        : h(IconRing, { size: 18, color: T.yellow })
  return h(
    'div',
    {
      className: 'dsh-swarm-row',
      style: { display: 'flex', alignItems: 'center', gap: 10, padding: '9px 20px 9px 24px' },
    },
    glyph,
    h(
      'div',
      { style: { flex: 1, minWidth: 0 } },
      h(
        'div',
        {
          style: {
            fontSize: 15,
            color: T.text,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          },
        },
        task.title,
      ),
      h(
        'div',
        {
          style: {
            fontSize: 13.5,
            color: task.state === 'done' ? T.green : tone,
            marginTop: 1,
          },
        },
        sub,
      ),
    ),
    h(OwnerChip, { snapshot, name: task.owner, onClick: onMember }),
  )
}

function ThreadCard({
  snapshot,
  thread,
  onMember,
}: {
  snapshot: Snapshot
  thread: Thread
  onMember?: (name: string) => void
}) {
  // Done threads start collapsed, everything else starts open (CONTRACT §6.1).
  const [open, setOpen] = useState(thread.state !== 'done')
  const progress = threadProgress(snapshot, thread)
  const tasks = threadTasks(snapshot, thread)
  const dot = thread.state === 'done' ? T.green : thread.state === 'moving' ? T.blue : T.yellow
  const label = threadStateLabel(snapshot, thread)
  const waiting = thread.state === 'waiting'

  return h(
    'section',
    {
      style: {
        ...card({
          border: `1px solid ${waiting ? 'rgba(216,180,92,0.32)' : T.border}`,
        }),
        overflow: 'hidden',
        flex: 'none',
      } as CSSProperties,
      'data-testid': `thread-${thread.id}`,
    },
    h(
      'button',
      {
        type: 'button',
        onClick: () => setOpen((value) => !value),
        'aria-expanded': open,
        style: {
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          width: '100%',
          padding: '14px 18px 10px',
          border: 'none',
          background: 'transparent',
          color: 'inherit',
          cursor: 'pointer',
          font: 'inherit',
          textAlign: 'left',
        },
      },
      h(Dot, { color: dot, size: 8 }),
      h(
        'span',
        {
          style: {
            fontSize: 16,
            fontWeight: 600,
            color: T.text,
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          },
        },
        thread.title,
      ),
      h('span', { style: { fontSize: 14.5, color: T.muted, whiteSpace: 'nowrap', flex: 'none' } }, label),
      h('span', { style: { flex: 1 } }),
      h(SegBar, {
        done: progress.done,
        total: progress.total,
        color: thread.state === 'done' ? T.green : thread.state === 'moving' ? T.blue : T.yellow,
        width: 13,
        height: 4,
      }),
      h('span', { style: { fontSize: 14, color: T.muted, minWidth: 30, textAlign: 'right' } }, `${progress.done}/${progress.total}`),
      h(IconChevronRight, { size: 16 }),
    ),
    thread.description
      ? h(
          'div',
          {
            style: {
              padding: '0 18px 12px 36px',
              fontSize: 15,
              color: T.muted,
              lineHeight: '21px',
            },
          },
          thread.description,
        )
      : null,
    open && tasks.length > 0
      ? h(
          'div',
          { style: { borderTop: `1px solid ${T.border}`, paddingBottom: 6 } },
          ...tasks.map((task) => h(ThreadTaskRow, { key: task.id, snapshot, task, onMember })),
        )
      : null,
    open && tasks.length === 0
      ? h('div', { style: { padding: '0 18px 14px 36px', fontSize: 14, color: T.dim } }, 'No tasks in this thread yet.')
      : null,
  )
}

/* ------------------------------------------------------------- The team */

function TeamCard({ snapshot, onMember }: { snapshot: Snapshot; onMember?: (name: string) => void }) {
  const lead = coordinator(snapshot)
  const roster = rosterMembers(snapshot)
  const activeCount = roster.filter((member) => member.state === 'active').length

  return h(
    'section',
    { style: { flex: 'none' } as CSSProperties, 'data-testid': 'overview-team' },
    h('div', { style: { fontSize: 16, fontWeight: 600, color: T.text, margin: '6px 2px 10px' } }, 'The team'),
    h(
      'div',
      {
        style: {
          ...card({ padding: '18px 20px' }),
          display: 'flex',
          alignItems: 'center',
          gap: 16,
        } as CSSProperties,
      },
      h(Avatar, { seed: lead.seed, role: 'coordinator', size: 62, name: lead.name }),
      h(
        'div',
        { style: { minWidth: 0 } },
        h('div', { style: { fontSize: 17, fontWeight: 600, color: T.text } }, 'Coordinator'),
        h('div', { style: { fontSize: 14.5, color: T.muted, marginTop: 2 } }, MONITOR_SUBTITLE),
      ),
      h('span', { style: { flex: 1 } }),
      h(
        'span',
        { style: { fontSize: 13, color: T.muted, whiteSpace: 'nowrap' } },
        `${activeCount} active · ${snapshot.stats.standingBy} standing by`,
      ),
    ),
    h(
      'div',
      {
        style: {
          display: 'flex',
          gap: 14,
          padding: '16px 2px 4px',
          overflowX: 'auto',
          overflowY: 'hidden',
        },
      },
      h(
        'button',
        {
          type: 'button',
          onClick: () => onMember?.(''),
          title: 'Show every member on the board',
          style: {
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 6,
            width: 62,
            flex: 'none',
            padding: 0,
            border: 'none',
            background: 'transparent',
            cursor: 'pointer',
            font: 'inherit',
          },
        },
        h(
          'span',
          {
            style: {
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: 54,
              height: 54,
              borderRadius: 12,
              border: `1px solid ${T.border}`,
              background: T.card2,
              color: T.muted,
              fontSize: 13,
              fontWeight: 600,
            },
          },
          'All',
        ),
        h('span', { style: { fontSize: 12.5, color: T.muted, maxWidth: 62, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, 'All'),
      ),
      ...roster.map((member) =>
        h(
          'button',
          {
            key: member.name,
            type: 'button',
            onClick: () => onMember?.(member.name),
            title: `@${member.name} — ${roleLabel(member.role)}`,
            style: {
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 6,
              width: 62,
              flex: 'none',
              padding: 0,
              border: 'none',
              background: 'transparent',
              cursor: 'pointer',
              font: 'inherit',
            },
          },
          h(
            'span',
            { style: { position: 'relative', display: 'inline-flex' } },
            h(Avatar, {
              seed: member.seed,
              role: member.role,
              size: 54,
              ring: member.state === 'active' ? T.green : undefined,
              dimmed: member.state === 'retired' || member.state === 'killed',
              name: member.name,
            }),
            member.state === 'active'
              ? h('span', {
                  style: {
                    position: 'absolute',
                    right: 1,
                    bottom: 1,
                    width: 10,
                    height: 10,
                    borderRadius: '50%',
                    background: T.green,
                    border: `2px solid ${T.bg}`,
                  },
                })
              : null,
          ),
          h(
            'span',
            {
              style: {
                fontSize: 12.5,
                color: member.state === 'retired' ? T.dim : T.muted,
                maxWidth: 62,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              },
            },
            `@${member.name}`,
          ),
        ),
      ),
    ),
  )
}

/* ------------------------------------------------------------------ tab */

export interface OverviewProps {
  snapshot: Snapshot
  onMember?: (name: string) => void
}

export function OverviewTab({ snapshot, onMember }: OverviewProps) {
  // Reference order: what is blocked comes first (it needs a human), then what
  // is moving, then what is finished. Within a bucket, oldest update first so a
  // thread does not jump around while it is being read.
  const threads = useMemo(() => {
    const rank: Record<string, number> = { waiting: 0, moving: 1, done: 2 }
    return [...snapshot.threads].sort(
      (a, b) => (rank[a.state] ?? 3) - (rank[b.state] ?? 3) || a.updatedAt - b.updatedAt,
    )
  }, [snapshot.threads])
  return h(
    'div',
    {
      style: {
        display: 'flex',
        flexDirection: 'column',
        gap: 16,
        padding: '18px 20px 28px',
      },
      'data-testid': 'tab-overview',
    },
    h(GoalCard, { snapshot }),
    h(RunningCard, { snapshot, onMember }),
    h(ProgressCard, { snapshot, onMember }),
    threads.length > 0
      ? h(
          'div',
          { style: { display: 'flex', flexDirection: 'column', gap: 12 } },
          h('div', { style: { fontSize: 16, fontWeight: 600, color: T.text, margin: '4px 2px 0' } }, 'Threads'),
          ...threads.map((thread) => h(ThreadCard, { key: thread.id, snapshot, thread, onMember })),
        )
      : null,
    h(TeamCard, { snapshot, onMember }),
    threads.length === 0 && snapshot.tasks.length === 0 && snapshot.posts.length === 0
      ? h(
          'div',
          {
            style: {
              ...card({ padding: '24px 22px' }),
              color: T.muted,
              fontSize: 14.5,
            } as CSSProperties,
          },
          'This swarm has no threads yet. The coordinator creates them with swarm_thread and swarm_task.',
        )
      : null,
  )
}
