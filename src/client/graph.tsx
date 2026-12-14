/**
 * Graph tab — the Antigravity "Hive" view, its Mentions mode and the replay
 * scrubber.
 *
 * Layout, top to bottom (CONTRACT §6.4):
 *   1. transport bar  — skip-to-start, prev, play/pause, next, slider, Live
 *   2. step line      — `74 of 75 · #74 at 8:53 AM (+14h 58m)`
 *   3. right controls — Hive|Mentions segmented, pacing, speed
 *   4. canvas         — flat-top hex hive, or the radial mentions graph
 *   5. legend         — Tasks done / Message just sent / Waiting on
 *   6. replay card    — the board post at the selected step (only when not live)
 *
 * The component is a pure function of `snapshot` plus its own UI state: every
 * historical value comes from `replay.stateAt`, never from the live snapshot, so
 * scrubbing cannot leak the present into the past.
 */
import { createElement as h, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, ReactElement } from 'react'
import { T, clock, shortName } from './theme.ts'
import type { Member, Post, Snapshot } from './types.ts'
import { spriteCells } from './avatars.tsx'
import { coordinatorAuthor } from './format.ts'
import {
  arcArrow,
  arcPath,
  arcPointAt,
  hexCaption,
  layoutHive,
  textWidth,
  type HiveGroup,
  type HiveLayout,
} from './geometry.ts'
import {
  clampStep,
  formatStep,
  mentionEdges,
  stateAt,
  stepPacing,
  stepsOf,
  type PacingMode,
  type ReplayState,
} from './replay.ts'

type Mode = 'hive' | 'mentions'

/** Speed multipliers offered by the transport. */
const SPEEDS = [1, 2, 4] as const

/** Minimum canvas height: the hive needs vertical room, but must fit a 720 px panel. */
const CANVAS_MIN = 200
/**
 * Height below which the canvas stops shrinking. On a 980×720 panel a replay
 * card under the graph used to squeeze the canvas to ~200 px, shrinking hexes
 * to the point where member sprites collapsed into `+N` counters and titles
 * became `Seed Pr…`. Below this floor the panel body scrolls instead.
 */
const CANVAS_FLOOR = 260

export function GraphTab(props: { snapshot: Snapshot; initialMode?: Mode; initialStep?: number }): ReactElement {
  const snapshot = props.snapshot
  const steps = useMemo(() => stepsOf(snapshot), [snapshot])
  const total = steps.length
  const live = total

  // `initialStep` is a real seam (the harness uses `?step=N` for replay
  // screenshots). Clamp it on mount and seed `wasLive` from it — the old code
  // always jumped to live on the first effect run, silently ignoring the prop.
  const initialStep = props.initialStep == null
    ? live
    : Math.max(0, Math.min(live, Math.round(props.initialStep)))
  const [step, setStep] = useState<number>(initialStep)
  const [playing, setPlaying] = useState(false)
  const [mode, setMode] = useState<Mode>(props.initialMode ?? 'hive')
  const [pacing, setPacing] = useState<PacingMode>('even')
  const [speed, setSpeed] = useState<number>(1)

  // The host's synthesized coordinator row is named `coordinator` while its
  // posts are authored as the root agent; resolve that alias everywhere the
  // graph matches a post author to a member (arcs, mention edges).
  const coordinatorAlias = useMemo(() => coordinatorAuthor(snapshot), [snapshot])
  const coordinatorName = useMemo(
    () => snapshot.members.find((member) => member.role === 'coordinator')?.name ?? coordinatorAlias,
    [snapshot, coordinatorAlias],
  )
  const resolveName = useCallback(
    (name: string) => (name === coordinatorAlias ? coordinatorName : name),
    [coordinatorAlias, coordinatorName],
  )

  // A new snapshot arrives (live stream, tab switch): follow the newest step
  // unless the user is scrubbing history. `wasLive` is tracked in a ref so the
  // "follow" decision is made against the *previous* value, not the new one.
  const wasLive = useRef(initialStep >= live)
  const prevTotal = useRef(total)
  useEffect(() => {
    const previous = prevTotal.current
    prevTotal.current = total
    if (total === previous) return
    // Following includes the case where the user let playback run to the end:
    // that sets `step === previous`, even though only `seek`/`goLive` flip the
    // ref. `step >= previous` treats "at the old live edge" as live.
    if (wasLive.current || step >= previous || total < step) {
      setStep(total)
      wasLive.current = true
    }
  }, [total, step])

  const atLive = step >= total
  const clamped = Math.max(0, Math.min(total, step))
  const derived = useMemo(() => stateAt(snapshot, clamped), [snapshot, clamped])
  const stepEvents = useMemo(() => steps.map((entry) => entry.event), [steps])
  const pacingPlan = useMemo(() => stepPacing(stepEvents, pacing), [stepEvents, pacing])

  // Playback: advance one step per duration, scaled by the speed multiplier.
  // `durations[step]` is the delay before advancing step → step+1 (step 0 is
  // the pre-first-post state). Reading `durations[step + 1]` here skipped the
  // first interval and fell back to 600 ms on the final step.
  useEffect(() => {
    if (!playing || total === 0) return undefined
    if (step >= total) {
      setPlaying(false)
      return undefined
    }
    const base = pacingPlan.durations[step] ?? 600
    const delay = Math.max(60, Math.round(base / speed))
    const timer = setTimeout(() => {
      setStep((current) => {
        const value = current + 1
        if (value >= total) setPlaying(false)
        return Math.min(total, value)
      })
    }, delay)
    return () => clearTimeout(timer)
  }, [playing, step, total, pacingPlan, speed])

  const seek = (next: number): void => {
    const value = clampStep(snapshot, next)
    setStep(value)
    wasLive.current = value >= total
    if (value < total) setPlaying(false)
  }

  const goLive = (): void => {
    setPlaying(false)
    setStep(total)
    wasLive.current = true
  }

  const togglePlay = (): void => {
    if (total === 0) return
    if (step >= total) {
      // Play from the start when parked at the end — the reference behaviour of
      // a replay control whose thumb is already at the right edge.
      setStep(0)
      wasLive.current = false
      setPlaying(true)
      return
    }
    setPlaying((value) => !value)
  }

  const stepEvent = derived.event
  const stepLabel = formatStep(derived.step, total, stepEvent, derived.startedAt)

  return h(
    'div',
    {
      style: {
        display: 'flex',
        flexDirection: 'column',
        gap: 0,
        height: '100%',
        // The canvas has a minimum height, so a replay card can push the legend
        // and card past the panel body's height. Keep that overflow scrollable
        // in the panel body instead of clipping it here.
        overflow: 'visible',
        color: T.text,
      },
    },
    // ── transport bar ───────────────────────────────────────────────────────
    h(
      'div',
      { style: styles.bar },
      h(IconButton, {
        label: 'Skip to start',
        onClick: () => {
          setPlaying(false)
          seek(0)
        },
        disabled: total === 0,
        icon: 'start',
      }),
      h(IconButton, {
        label: 'Previous step',
        onClick: () => seek(step - 1),
        disabled: step <= 0,
        icon: 'prev',
      }),
      h(IconButton, {
        label: playing ? 'Pause' : 'Play',
        onClick: togglePlay,
        disabled: total === 0,
        icon: playing ? 'pause' : 'play',
        primary: true,
      }),
      h(IconButton, {
        label: 'Next step',
        onClick: () => seek(step + 1),
        disabled: step >= total,
        icon: 'next',
      }),
      h('input', {
        type: 'range',
        min: 0,
        max: Math.max(1, total),
        step: 1,
        value: Math.min(clamped, Math.max(1, total)),
        'aria-label': 'Replay step',
        'aria-valuetext': stepLabel,
        onChange: (event: { target: { value: string } }) => seek(Number(event.target.value)),
        style: styles.slider,
      }),
      h(
        'button',
        {
          type: 'button',
          onClick: goLive,
          style: {
            ...styles.liveLabel,
            color: atLive ? T.green : T.muted,
            cursor: atLive ? 'default' : 'pointer',
          },
          title: atLive ? 'Showing the newest step' : 'Jump to the newest step',
          'aria-pressed': atLive,
        },
        h('span', {
          style: {
            width: 7,
            height: 7,
            borderRadius: 999,
            background: atLive ? T.green : T.dim,
            boxShadow: atLive ? `0 0 6px ${T.green}` : 'none',
            display: 'inline-block',
          },
        }),
        'Live',
      ),
    ),

    // ── step line + right controls ──────────────────────────────────────────
    h(
      'div',
      { style: styles.stepRow },
      h(
        'div',
        { style: styles.stepLine, title: stepLabel },
        stepLabel,
      ),
      h(
        'div',
        { style: styles.rightControls },
        h(Segmented, {
          value: mode,
          options: [
            { id: 'hive', label: 'Hive' },
            { id: 'mentions', label: 'Mentions' },
          ],
          onChange: (id: string) => setMode(id as Mode),
        }),
        h(Select, {
          label: 'Pacing',
          value: pacing,
          options: [
            { id: 'even', label: 'Even pacing' },
            { id: 'real', label: 'Real time' },
          ],
          onChange: (id: string) => setPacing(id as PacingMode),
        }),
        h(Select, {
          label: 'Playback speed',
          value: String(speed),
          options: SPEEDS.map((value) => ({ id: String(value), label: `${value}x` })),
          onChange: (id: string) => setSpeed(Number(id)),
          compact: true,
        }),
      ),
    ),

    // ── canvas ─────────────────────────────────────────────────────────────
    h(
      'div',
      { style: styles.canvasWrap },
      mode === 'hive'
        ? h(HiveCanvas, { state: derived, resolveName })
        : h(MentionsCanvas, { state: derived, resolveName }),
    ),

    // ── legend ─────────────────────────────────────────────────────────────
    h(
      'div',
      { style: styles.legend },
      legendItem(T.green, 'Tasks done'),
      legendItem(T.blue, 'Message just sent'),
      legendItem(T.yellow, 'Waiting on', true),
    ),

    // ── replay card ────────────────────────────────────────────────────────
    !atLive && derived.post
      ? h(ReplayCard, { post: derived.post, step: derived.step, total })
      : null,
  )
}

// -----------------------------------------------------------------------------
// transport pieces
// -----------------------------------------------------------------------------

const styles: Record<string, CSSProperties> = {
  bar: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    padding: '12px 2px 6px',
    flex: '0 0 auto',
  },
  slider: {
    flex: '1 1 auto',
    minWidth: 80,
    height: 22,
    accentColor: T.blue,
    cursor: 'pointer',
  },
  liveLabel: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    border: 'none',
    background: 'transparent',
    font: 'inherit',
    fontSize: 14,
    padding: '2px 4px',
    flex: '0 0 auto',
  },
  stepRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    flexWrap: 'wrap',
    padding: '2px 2px 10px',
    flex: '0 0 auto',
  },
  stepLine: {
    fontSize: 14,
    color: T.muted,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    minWidth: 0,
  },
  rightControls: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
  },
  canvasWrap: {
    flex: '1 1 auto',
    minHeight: CANVAS_FLOOR,
    display: 'flex',
    alignItems: 'stretch',
    justifyContent: 'center',
    position: 'relative',
    overflow: 'hidden',
  },
  legend: {
    display: 'flex',
    alignItems: 'center',
    gap: 18,
    flexWrap: 'wrap',
    padding: '8px 2px 4px',
    fontSize: 13,
    color: T.muted,
    flex: '0 0 auto',
  },
}

function legendItem(color: string, label: string, dashed = false): ReactElement {
  return h(
    'span',
    { style: { display: 'inline-flex', alignItems: 'center', gap: 8 } },
    h(
      'svg',
      { width: 30, height: 8, viewBox: '0 0 30 8', 'aria-hidden': 'true' },
      h('line', {
        x1: 0,
        y1: 4,
        x2: 30,
        y2: 4,
        stroke: color,
        strokeWidth: 2,
        strokeDasharray: dashed ? '4 3' : undefined,
        strokeLinecap: 'round',
      }),
      dashed
        ? h('path', { d: 'M23 1 L29 4 L23 7 Z', fill: color })
        : null,
    ),
    label,
  )
}

interface IconButtonProps {
  label: string
  icon: 'start' | 'prev' | 'play' | 'pause' | 'next'
  onClick: () => void
  disabled?: boolean
  primary?: boolean
}

function IconButton({ label, icon, onClick, disabled, primary }: IconButtonProps): ReactElement {
  const paths: Record<IconButtonProps['icon'], string> = {
    start: 'M7 4 L7 16 M17 4 L8.5 10 L17 16 Z',
    prev: 'M15 4 L6.5 10 L15 16 Z',
    play: 'M7 4 L16 10 L7 16 Z',
    pause: 'M7 4 L10 4 L10 16 L7 16 Z M13 4 L16 4 L16 16 L13 16 Z',
    next: 'M5 4 L13.5 10 L5 16 Z',
  }
  return h(
    'button',
    {
      type: 'button',
      title: label,
      'aria-label': label,
      onClick,
      disabled: Boolean(disabled),
      style: {
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: primary ? 34 : 30,
        height: primary ? 34 : 30,
        padding: 0,
        borderRadius: 8,
        border: `1px solid ${primary ? 'transparent' : T.border}`,
        background: primary ? T.card3 : 'transparent',
        color: disabled ? T.dim : primary ? T.text : T.muted,
        cursor: disabled ? 'default' : 'pointer',
        opacity: disabled ? 0.55 : 1,
        flex: '0 0 auto',
      },
    },
    h(
      'svg',
      {
        width: 18,
        height: 18,
        viewBox: '0 0 20 20',
        fill: 'currentColor',
        stroke: 'currentColor',
        strokeWidth: 1.4,
        'aria-hidden': 'true',
      },
      h('path', { d: paths[icon], fill: primary ? 'currentColor' : 'currentColor', strokeLinejoin: 'round' }),
    ),
  )
}

function Segmented(props: {
  value: string
  options: { id: string; label: string }[]
  onChange: (id: string) => void
  label?: string
}): ReactElement {
  return h(
    'div',
    {
      style: {
        display: 'inline-flex',
        padding: 3,
        gap: 2,
        background: T.card,
        border: `1px solid ${T.border}`,
        borderRadius: 10,
      },
      role: 'group',
      'aria-label': props.label ?? 'Graph mode',
    },
    props.options.map((option) =>
      h(
        'button',
        {
          key: option.id,
          type: 'button',
          'aria-pressed': props.value === option.id,
          onClick: () => props.onChange(option.id),
          style: {
            border: 'none',
            borderRadius: 8,
            padding: '5px 12px',
            fontSize: 13,
            font: 'inherit',
            background: props.value === option.id ? T.card3 : 'transparent',
            color: props.value === option.id ? T.text : T.muted,
            cursor: 'pointer',
          },
        },
        option.label,
      ),
    ),
  )
}

function Select(props: {
  label: string
  value: string
  options: { id: string; label: string }[]
  onChange: (id: string) => void
  compact?: boolean
}): ReactElement {
  return h(
    'label',
    {
      style: {
        position: 'relative',
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
        fontSize: 13,
        color: T.muted,
      },
      title: props.label,
    },
    h(
      'select',
      {
        'aria-label': props.label,
        value: props.value,
        onChange: (event: { target: { value: string } }) => props.onChange(event.target.value),
        style: {
          appearance: 'none',
          border: 'none',
          background: 'transparent',
          color: T.muted,
          font: 'inherit',
          fontSize: 13,
          padding: props.compact ? '4px 18px 4px 4px' : '4px 18px 4px 2px',
          cursor: 'pointer',
        },
      },
      props.options.map((option) =>
        h('option', { key: option.id, value: option.id, style: { background: T.card, color: T.text } }, option.label),
      ),
    ),
    h(
      'svg',
      {
        width: 12,
        height: 12,
        viewBox: '0 0 12 12',
        style: { position: 'absolute', right: 2, pointerEvents: 'none' },
        'aria-hidden': 'true',
      },
      h('path', { d: 'M2.5 4.5 L6 8 L9.5 4.5', fill: 'none', stroke: T.muted, strokeWidth: 1.4, strokeLinecap: 'round' }),
    ),
  )
}

// -----------------------------------------------------------------------------
// hive canvas
// -----------------------------------------------------------------------------

/**
 * Measure the canvas so the SVG is drawn at its real pixel size.
 *
 * The hive is laid out in absolute pixels (hexes, sprites, arcs), so it needs a
 * measured box rather than a viewBox scale: a scaled viewBox would blur the
 * pixel sprites. A ResizeObserver keeps it correct through panel resizes and
 * the maximise toggle.
 */
function useBox(): { ref: (node: HTMLElement | null) => void; width: number; height: number } {
  const [box, setBox] = useState({ width: 900, height: 420 })
  const nodeRef = useRef<HTMLElement | null>(null)
  const measure = useCallback((): void => {
    const node = nodeRef.current
    if (!node) return
    const rect = node.getBoundingClientRect()
    if (rect.width > 0 && rect.height > 0) {
      setBox((current) =>
        Math.abs(current.width - rect.width) < 1 && Math.abs(current.height - rect.height) < 1
          ? current
          : { width: rect.width, height: rect.height },
      )
    }
  }, [])
  const ref = useCallback(
    (node: HTMLElement | null): void => {
      nodeRef.current = node
      if (node) measure()
    },
    [measure],
  )
  useEffect(() => {
    const node = nodeRef.current
    if (!node) return undefined
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null
    observer?.observe(node)
    // Fallback for environments without ResizeObserver: the panel's own size
    // changes (maximise/resize/drag) are still followed via window resize, and
    // the initial measurement above covers the first paint.
    window.addEventListener('resize', measure)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [measure])
  return { ref, ...box }
}

function HiveCanvas(props: {
  state: ReplayState
  resolveName: (name: string) => string
}): ReactElement {
  const { state, resolveName } = props
  const { ref, width, height } = useBox()
  const layout = useMemo(
    () =>
      layoutHive({
        threads: state.threads,
        tasks: state.tasks,
        members: state.members,
        width: Math.max(320, width),
        height: Math.max(CANVAS_MIN, height),
      }),
    [state.threads, state.tasks, state.members, width, height],
  )

  // Arcs: coordinator (or the post's author) → each mentioned member, for posts
  // in the recent window. Only members present in the layout are drawn, so an
  // arc cannot point at a hex that does not exist yet at this step.
  const arcs = useMemo(() => {
    const slotOf = new Map<string, { x: number; y: number }>()
    if (layout.coordinator) slotOf.set(layout.coordinator.member.name, { x: layout.coordinator.x, y: layout.coordinator.y })
    for (const group of layout.groups) {
      for (const slot of group.slots) slotOf.set(slot.member.name, { x: slot.x, y: slot.y })
    }
    const out: { key: string; d: string; arrow: string; dot: { x: number; y: number } }[] = []
    // Deduplicate by (author → target): twelve recent posts mention the same
    // member repeatedly, and stacking identical arcs just thickens one line.
    const seen = new Set<string>()
    for (const post of state.recent) {
      const fromName = resolveName(post.author)
      const from = slotOf.get(fromName) ?? layout.origin
      const targets = (post.mentions ?? [])
        .map(resolveName)
        .filter((name) => slotOf.has(name))
      for (const target of targets) {
        const key = `${fromName}:${target}`
        if (seen.has(key)) continue
        seen.add(key)
        const to = slotOf.get(target) as { x: number; y: number }
        out.push({
          key,
          d: arcPath(from, to, 0.14),
          arrow: arcArrow(from, to, 0.14),
          dot: arcPointAt(from, to, 0.14, 0.18),
        })
      }
    }
    return out
  }, [state.recent, layout, resolveName])

  // Waiting arrows: dashed yellow, from the coordinator to every member that
  // currently owns a waiting/blocked task.
  const waiting = useMemo(() => {
    const slotOf = new Map<string, { x: number; y: number }>()
    if (layout.coordinator) slotOf.set(layout.coordinator.member.name, { x: layout.coordinator.x, y: layout.coordinator.y })
    for (const group of layout.groups) {
      for (const slot of group.slots) slotOf.set(slot.member.name, { x: slot.x, y: slot.y })
    }
    const out: { key: string; d: string; arrow: string }[] = []
    for (const name of state.waitingOn) {
      const target = resolveName(name)
      const to = slotOf.get(target)
      if (!to) continue
      const from = layout.origin
      out.push({ key: target, d: arcPath(from, to, -0.1), arrow: arcArrow(from, to, -0.1) })
    }
    return out
  }, [state.waitingOn, layout, resolveName])

  const doneTasks = state.tasks.filter((task) => task.state === 'done').length

  return h(
    'div',
    { ref, style: { position: 'relative', width: '100%', height: '100%', minHeight: 0 } },
    h(
      'svg',
      {
        width: '100%',
        height: '100%',
        viewBox: `0 0 ${Math.max(320, width)} ${Math.max(CANVAS_MIN, height)}`,
        preserveAspectRatio: 'xMidYMid meet',
        role: 'img',
        'aria-label': `Hive graph: ${layout.groups.length} groups, ${doneTasks} of ${state.tasks.length} tasks done, ${state.members.length} members`,
        style: { display: 'block', overflow: 'visible' },
      },
      // arcs under the hexes so the lines read as going *behind* the cards
      h(
        'g',
        { 'aria-hidden': 'true' },
        ...arcs.map((arc) =>
          h(
            'g',
            { key: arc.key },
            h('path', {
              d: arc.d,
              fill: 'none',
              stroke: T.blue,
              strokeWidth: 1.8,
              strokeLinecap: 'round',
              opacity: 0.9,
            }),
            h('circle', { cx: arc.dot.x, cy: arc.dot.y, r: 3, fill: T.blue }),
          ),
        ),
      ),
      ...layout.groups.map((group) => h(GroupHex, { key: group.id, group })),
      h(CentreHex, { layout, state }),
      // dashed waiting arrows sit on top: they are the "you are blocked" cue
      h(
        'g',
        { 'aria-hidden': 'true' },
        ...waiting.map((arc) =>
          h(
            'g',
            { key: arc.key },
            h('path', {
              d: arc.d,
              fill: 'none',
              stroke: T.yellow,
              strokeWidth: 1.8,
              strokeDasharray: '6 5',
              strokeLinecap: 'round',
              opacity: 0.95,
            }),
            h('path', { d: arc.arrow, fill: T.yellow }),
          ),
        ),
      ),
    ),
  )
}

/** One group hex: polygon, title, done/total and its member sprites. */
function GroupHex(props: { group: HiveGroup }): ReactElement {
  const { group } = props
  const complete = group.complete
  const stroke = complete ? T.green : T.border
  const fill = complete ? 'rgba(124,201,139,0.10)' : 'rgba(32,36,44,0.92)'
  // Caption metrics come from the layout so the sprite block can be positioned
  // against the same numbers (and never overlap the title).
  const caption = hexCaption(group.title, group.cy, group.r)

  return h(
    'g',
    null,
    // Tooltip (and accessible text) with the full title + count; the visible
    // caption may wrap or ellipsize on a narrow 980 px canvas.
    h('title', null, `${group.title} — ${group.done}/${group.total} done`),
    h('polygon', {
      points: group.points,
      fill,
      stroke,
      strokeWidth: complete ? 2 : 1.4,
      strokeLinejoin: 'round',
    }),
    ...caption.lines.map((line, index) =>
      h(
        'text',
        {
          key: `t${index}`,
          x: group.cx,
          y: caption.titleY + index * (caption.titleSize + 2),
          textAnchor: 'middle',
          fill: T.text,
          fontSize: caption.titleSize,
          fontWeight: 600,
          fontFamily: T.font,
        },
        line,
      ),
    ),
    h(
      'text',
      {
        x: group.cx,
        y: caption.countY,
        textAnchor: 'middle',
        fill: T.muted,
        fontSize: caption.countSize,
        fontFamily: T.font,
      },
      `${group.done}/${group.total}`,
    ),
    ...group.slots.map((slot) =>
      h(Sprite, {
        key: slot.member.name,
        member: slot.member,
        x: slot.x,
        y: slot.y,
        size: slot.size,
        labelY: slot.labelY,
        labelSize: slot.labelSize,
        labelRoom: slot.labelRoom,
      }),
    ),
    // Members that do not fit as sprites at this radius: a `+N` counter drawn
    // where the layout reserved room for it (never a sprite over the edge).
    (group.overflow ?? 0) > 0 && Number.isFinite(group.overflowY ?? Number.NaN)
      ? h(
          'text',
          {
            x: group.cx,
            y: group.overflowY,
            textAnchor: 'middle',
            fill: T.muted,
            fontSize: 10,
            fontFamily: T.font,
          },
          `+${group.overflow}`,
        )
      : null,
  )
}

/** The coordinator hex: the biggest sprite plus the two-line caption. */
function CentreHex(props: {
  layout: HiveLayout
  state: ReplayState
}): ReactElement {
  const { layout, state } = props
  const done = state.tasks.filter((task) => task.state === 'done').length
  const total = state.tasks.length
  const captionSize = Math.max(15, Math.min(20, Math.round(layout.centre.r * 0.13)))
  const subSize = Math.max(13, Math.min(16, Math.round(layout.centre.r * 0.105)))
  const sprite = layout.coordinator
  const coordinator = sprite?.member ?? state.members.find((member) => member.role === 'coordinator')
  const caption = coordinator && coordinator.role !== 'coordinator'
    ? `@${shortName(coordinator.name, 12)}`
    : 'Coordinator'

  return h(
    'g',
    null,
    h('title', null, `${caption} — ${done} of ${total} tasks done`),
    h('polygon', {
      points: layout.centre.points,
      fill: 'rgba(27,30,37,0.96)',
      stroke: total > 0 && done === total ? T.green : T.border,
      strokeWidth: total > 0 && done === total ? 2 : 1.4,
      strokeLinejoin: 'round',
    }),
    sprite
      ? h(Sprite, {
          member: sprite.member,
          x: sprite.x,
          y: sprite.y,
          size: sprite.size,
          labelY: 0,
          labelSize: 12,
          hideLabel: true,
        })
      : null,
    h(
      'text',
      {
        x: layout.centre.cx,
        y: layout.centre.cy + layout.centre.r * 0.42,
        textAnchor: 'middle',
        fill: T.text,
        fontSize: captionSize,
        fontWeight: 600,
        fontFamily: T.font,
      },
      caption,
    ),
    h(
      'text',
      {
        x: layout.centre.cx,
        y: layout.centre.cy + layout.centre.r * 0.42 + subSize + 6,
        textAnchor: 'middle',
        fill: T.muted,
        fontSize: subSize,
        fontFamily: T.font,
      },
      `${done} of ${total} done`,
    ),
  )
}

/** Truncate a name to the pixel room its slot guarantees, with an ellipsis. */
function fitName(name: string, room: number, fontSize: number): string {
  if (textWidth(name, fontSize) <= room) return name
  let cut = name.length
  while (cut > 1 && textWidth(`${name.slice(0, cut - 1)}…`, fontSize) > room) cut -= 1
  return `${name.slice(0, Math.max(1, cut - 1))}…`
}

/** A member sprite plus its name, drawn in SVG user units (1 unit = 1 px). */
function Sprite(props: {
  member: Member
  x: number
  y: number
  size: number
  labelY: number
  labelRoom?: number
  labelSize?: number
  hideLabel?: boolean
}): ReactElement {
  const { member, x, y, size } = props
  const retired = member.state === 'retired' || member.state === 'killed'
  const half = size / 2
  const labelSize = props.labelSize ?? Math.max(10, Math.min(13, Math.round(size * 0.36)))
  // Truncate to the *pixel* room this slot has, not to a character count: the
  // layout guarantees `labelRoom` px, so the name is cut by measured width.
  // Without this, a 4-sprite hex at 980 px width rendered `track-c…track-…`
  // with the two labels overlapping.
  const room = props.labelRoom ?? size * 3
  const name = fitName(member.name, room, labelSize)
  const sleepy = retired
  const sprite = spriteFor(member, size, sleepy)
  const stateLabel = member.state === 'killed' ? ' (killed)' : retired ? ' (retired)' : ''
  return h(
    'g',
    { opacity: retired ? 0.55 : 1 },
    // Hover tooltip keeps the full member name available even when the visible
    // label had to be truncated to the slot's pixel budget on a narrow canvas.
    h('title', null, `@${member.name}${stateLabel}`),
    h(
      'g',
      { transform: `translate(${x - half} ${y - half})` },
      sprite,
    ),
    props.hideLabel
      ? null
      : h(
          'text',
          {
            x,
            y: props.labelY,
            textAnchor: 'middle',
            fill: T.muted,
            fontSize: labelSize,
            fontFamily: T.font,
          },
          name,
        ),
  )
}

/**
 * The sprite inside the hive SVG.
 *
 * Rather than nesting another `<svg>` per member (which would re-parse the
 * viewBox for every sprite on every replay tick), the cells from `avatars` are
 * emitted as `<rect>`s inside one `<g>` scaled by `size / 12`. That is the same
 * art the Members/Board tabs draw through `avatarSvg`, from one source of truth.
 */
function spriteFor(member: Member, size: number, sleepy: boolean): ReactElement {
  const seed = typeof member.seed === 'number' && member.seed > 0 ? member.seed : 0
  const cells = spriteCells(seed, member.role, { sleepy })
  const scale = size / 12
  return h(
    'g',
    { transform: `scale(${scale})`, shapeRendering: 'crispEdges' },
    ...cells.map((cell, index) =>
      h('rect', {
        key: index,
        x: cell.x,
        y: cell.y,
        width: 1,
        height: 1,
        fill: cell.color,
      }),
    ),
  )
}

// -----------------------------------------------------------------------------
// mentions canvas
// -----------------------------------------------------------------------------

/**
 * Mentions mode: members on a circle, edges weighted by mention count.
 *
 * The coordinator anchors the centre (it authors most mentions); everyone else
 * is placed around it in roster order, which keeps positions stable between
 * steps so the eye can follow a single member through the replay.
 */
function MentionsCanvas(props: {
  state: ReplayState
  resolveName: (name: string) => string
}): ReactElement {
  const { state, resolveName } = props
  const { ref, width, height } = useBox()
  const edges = useMemo(
    () => mentionEdges(state.posts, state.members, resolveName),
    [state.posts, state.members, resolveName],
  )

  const w = Math.max(320, width)
  const hgt = Math.max(CANVAS_MIN, height)
  const cx = w / 2
  const cy = hgt / 2
  // The ring radius must leave room for a name under each node, so it is
  // derived from the *short* side and capped by the label width: on a wide
  // canvas a radius based on width alone pushed the outer names off-screen.
  const sprite0 = Math.max(26, Math.min(44, Math.round(Math.min(w, hgt) * 0.055)))
  const ring = Math.max(
    70,
    Math.min(w / 2 - sprite0 * 2.6, hgt / 2 - sprite0 * 2.2),
  )

  const visible = state.members.filter((member) => member.role !== 'monitor')
  const coordinator = visible.find((member) => member.role === 'coordinator')
  const others = visible.filter((member) => member !== coordinator)
  const positions = new Map<string, { x: number; y: number }>()
  if (coordinator) positions.set(coordinator.name, { x: cx, y: cy })
  others.forEach((member, index) => {
    const angle = (Math.PI * 2 * index) / Math.max(1, others.length) - Math.PI / 2
    // Elliptical ring: widen it only as far as the canvas allows, so names on
    // the left and right stay inside the box.
    const rx = Math.min(ring * 1.5, w / 2 - sprite0 * 2.4)
    positions.set(member.name, {
      x: cx + Math.cos(angle) * rx,
      y: cy + Math.sin(angle) * ring,
    })
  })

  const maxCount = Math.max(1, ...edges.map((edge) => edge.count))
  const sprite = sprite0

  return h(
    'div',
    { ref, style: { position: 'relative', width: '100%', height: '100%', minHeight: 0 } },
    h(
      'svg',
      {
        width: '100%',
        height: '100%',
        viewBox: `0 0 ${w} ${hgt}`,
        preserveAspectRatio: 'xMidYMid meet',
        role: 'img',
        'aria-label': `Mentions graph: ${visible.length} members, ${edges.length} edges`,
        style: { display: 'block', overflow: 'visible' },
      },
      ...edges.map((edge) => {
        const from = positions.get(edge.from)
        const to = positions.get(edge.to)
        if (!from || !to) return null
        const weight = 1 + (edge.count / maxCount) * 2.4
        return h(
          'g',
          { key: `${edge.from}:${edge.to}` },
          h('title', null, `${edge.from} → ${edge.to} (${edge.count})`),
          h('path', {
            d: arcPath(from, to, 0.12),
            fill: 'none',
            stroke: kindColor(edge.kind),
            strokeWidth: weight,
            strokeLinecap: 'round',
            opacity: 0.55,
          }),
        )
      }),
      ...visible.map((member) => {
        const point = positions.get(member.name)
        if (!point) return null
        const retired = member.state === 'retired' || member.state === 'killed'
        return h(
          'g',
          { key: member.name, opacity: retired ? 0.55 : 1 },
          h(
            'title',
            null,
            `@${member.name}${member.state === 'killed' ? ' (killed)' : retired ? ' (retired)' : ''}`,
          ),
          h('circle', {
            cx: point.x,
            cy: point.y,
            r: sprite * 0.72,
            fill: 'rgba(32,36,44,0.9)',
            stroke: member.state === 'active' ? T.green : T.border,
            strokeWidth: member.state === 'active' ? 2 : 1,
          }),
          h('g', { transform: `translate(${point.x - sprite / 2} ${point.y - sprite / 2})` }, spriteFor(member, sprite, retired)),
          h(
            'text',
            {
              x: point.x,
              y: point.y + sprite * 0.72 + 15,
              textAnchor: 'middle',
              fill: T.muted,
              fontSize: 12,
              fontFamily: T.font,
            },
            shortName(member.name, Math.max(9, Math.floor((ring * 1.5) / 8))),
          ),
        )
      }),
    ),
  )
}

/** Edge tint by dominant post kind — briefs read blue, verifies purple, etc. */
function kindColor(kind: Post['kind']): string {
  switch (kind) {
    case 'brief':
      return T.blue
    case 'verify':
      return T.purple
    case 'report':
      return T.green
    case 'milestone':
      return T.green
    case 'system':
      return T.yellow
    default:
      return T.blue
  }
}

// -----------------------------------------------------------------------------
// replay card
// -----------------------------------------------------------------------------

/** The board post at the selected step: author, mentions, time, body. */
function ReplayCard(props: { post: Post; step: number; total: number }): ReactElement {
  const { post } = props
  return h(
    'div',
    {
      style: {
        flex: '0 0 auto',
        marginTop: 8,
        padding: '14px 16px',
        background: T.card,
        border: `1px solid ${T.border}`,
        borderRadius: T.radius,
        maxHeight: 190,
        overflow: 'auto',
      },
    },
    h(
      'div',
      { style: { display: 'flex', alignItems: 'baseline', gap: 8, marginBottom: 6, flexWrap: 'wrap' } },
      h('span', { style: { fontWeight: 700, fontSize: 14, color: T.text } }, post.author),
      post.mentions.length > 0
        ? h(
            'span',
            { style: { color: T.muted, fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis' } },
            '→ ',
            post.mentions.map((name) => `@${name}`).join(' '),
          )
        : null,
      h('span', { style: { marginLeft: 'auto', color: T.dim, fontSize: 12, whiteSpace: 'nowrap' } }, clock(post.time)),
    ),
    h(
      'div',
      {
        style: {
          fontSize: 13.5,
          lineHeight: 1.55,
          color: T.muted,
          whiteSpace: 'pre-wrap',
          wordBreak: 'break-word',
        },
      },
      post.text,
    ),
  )
}

export default GraphTab
