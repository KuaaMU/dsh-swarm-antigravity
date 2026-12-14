/** @jsxRuntime classic */
/** @jsx h */
/**
 * Shared presentation primitives for the Swarm panel.
 *
 * Everything the four tabs repeat — icons, the pixel-avatar frame, chips,
 * segmented progress, the search field, the funnel filter — lives here once so
 * the tabs stay layout-only. Styling is inline from `theme.ts` tokens plus one
 * injected stylesheet for the states inline styles cannot express (`:hover`,
 * `:focus-visible`, scrollbars, line clamping).
 *
 * Avatars are NOT implemented here: `./avatars` is @graph's module
 * (`avatarSvg(seed, role, size)`). If it is absent at build time the bundler
 * leaves a bare `require` that throws, which this file catches and renders as a
 * neutral rounded square — never a second avatar system.
 */
import { createElement as h, useEffect, useId, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { T, chip as chipStyle } from './theme'
import type { MemberRole, PostKind } from './types'
import { kindLabel } from './format'

/* ------------------------------------------------------------------ icons */

const SVG = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round' } as const

export function IconSearch({ size = 18, color = T.muted }: { size?: number; color?: string }) {
  return h(
    'svg',
    { width: size, height: size, viewBox: '0 0 24 24', style: { color, flex: 'none' }, 'aria-hidden': true, ...SVG },
    h('circle', { cx: 11, cy: 11, r: 7 }),
    h('path', { d: 'M16.5 16.5 21 21' }),
  )
}

export function IconFunnel({ size = 18, color = T.muted }: { size?: number; color?: string }) {
  return h(
    'svg',
    { width: size, height: size, viewBox: '0 0 24 24', style: { color, flex: 'none' }, 'aria-hidden': true, ...SVG },
    h('path', { d: 'M4 5h16l-6 7.5V20l-4-2.2v-5.3L4 5Z' }),
  )
}

export function IconClose({ size = 18 }: { size?: number }) {
  return h(
    'svg',
    { width: size, height: size, viewBox: '0 0 24 24', 'aria-hidden': true, ...SVG },
    h('path', { d: 'M6 6l12 12M18 6 6 18' }),
  )
}

export function IconMaximize({ size = 17, maximized = false }: { size?: number; maximized?: boolean }) {
  return h(
    'svg',
    { width: size, height: size, viewBox: '0 0 24 24', 'aria-hidden': true, ...SVG },
    maximized
      ? h('path', { d: 'M9 4v5H4M15 20v-5h5M20 9h-5V4M4 15h5v5' })
      : h('path', { d: 'M4 9V4h5M20 15v5h-5M15 4h5v5M9 20H4v-5' }),
  )
}

export function IconChevron({ size = 16, open = false, color = T.muted }: { size?: number; open?: boolean; color?: string }) {
  return h(
    'svg',
    {
      width: size,
      height: size,
      viewBox: '0 0 24 24',
      style: {
        color,
        flex: 'none',
        transform: open ? 'rotate(180deg)' : 'none',
        transition: 'transform 120ms ease',
      },
      'aria-hidden': true,
      ...SVG,
    },
    h('path', { d: 'm6 9 6 6 6-6' }),
  )
}

export function IconChevronRight({ size = 16, color = T.muted }: { size?: number; color?: string }) {
  return h(
    'svg',
    { width: size, height: size, viewBox: '0 0 24 24', style: { color, flex: 'none' }, 'aria-hidden': true, ...SVG },
    h('path', { d: 'm9 6 6 6-6 6' }),
  )
}

/** Spinner ring: the "working on it" glyph on Running rows and thread tasks. */
export function Spinner({ size = 18, color = T.blue, spinning = true }: { size?: number; color?: string; spinning?: boolean }) {
  return h(
    'svg',
    {
      width: size,
      height: size,
      viewBox: '0 0 24 24',
      style: { color, flex: 'none', animation: spinning ? 'dsh-swarm-spin 1.1s linear infinite' : 'none' },
      'aria-hidden': true,
      ...SVG,
    },
    h('circle', { cx: 12, cy: 12, r: 8, opacity: 0.35 }),
    h('path', { d: 'M20 12a8 8 0 0 0-8-8' }),
  )
}

/** Completed glyph: a tick inside a soft circle (completed task rows). */
export function IconDone({ size = 18, color = T.green }: { size?: number; color?: string }) {
  return h(
    'svg',
    { width: size, height: size, viewBox: '0 0 24 24', style: { color, flex: 'none' }, 'aria-hidden': true, ...SVG },
    h('path', { d: 'm5 12.5 4.5 4.5L19 7.5' }),
  )
}

/** Hollow ring: an open task / a not-yet-started thread task. */
export function IconRing({ size = 18, color = T.yellow }: { size?: number; color?: string }) {
  return h(
    'svg',
    { width: size, height: size, viewBox: '0 0 24 24', style: { color, flex: 'none' }, 'aria-hidden': true, ...SVG },
    h('circle', { cx: 12, cy: 12, r: 8 }),
  )
}

/** Donut used by the "N of M tasks done" card. */
export function ProgressRing({ size = 20, value = 0 }: { size?: number; value?: number }) {
  const radius = 8
  const circumference = 2 * Math.PI * radius
  const clamped = Math.min(1, Math.max(0, value))
  return h(
    'svg',
    { width: size, height: size, viewBox: '0 0 24 24', style: { flex: 'none' }, 'aria-hidden': true },
    h('circle', { cx: 12, cy: 12, r: radius, fill: 'none', stroke: T.border, strokeWidth: 2.6 }),
    h('circle', {
      cx: 12,
      cy: 12,
      r: radius,
      fill: 'none',
      stroke: T.green,
      strokeWidth: 2.6,
      strokeLinecap: 'round',
      strokeDasharray: `${circumference * clamped} ${circumference}`,
      transform: 'rotate(-90 12 12)',
    }),
  )
}

/** Small hive glyph for the header seat button (not Google artwork). */
export function HiveGlyph({ size = 13 }: { size?: number }) {
  return h(
    'svg',
    { width: size, height: size, viewBox: '0 0 24 24', style: { flex: 'none' }, 'aria-hidden': true },
    ...([
      [12, 5],
      [6, 12],
      [18, 12],
      [12, 19],
    ] as const).map(([cx, cy]) =>
      h('path', {
        key: `${cx}-${cy}`,
        d: 'M12 1.5l4.2 2.4v4.8L12 11.1 7.8 8.7V3.9L12 1.5Z',
        transform: `translate(${cx - 12} ${cy - 6}) scale(0.86)`,
        fill: 'currentColor',
        opacity: 0.9,
      }),
    ),
  )
}

/* ----------------------------------------------------------------- avatars */

type AvatarFn = (seed: number, role: MemberRole, size: number) => unknown

let avatarFn: AvatarFn | null | undefined

/**
 * Resolve @graph's avatar renderer once.
 *
 * A static `import` would make this package unbuildable until `avatars.tsx`
 * lands; a `require` inside try/catch is inlined by the bundler when the module
 * exists and throws harmlessly when it does not. That keeps the panel and the
 * avatar module independently shippable without a second sprite system.
 */
function resolveAvatar(): AvatarFn | null {
  if (avatarFn !== undefined) return avatarFn
  try {
    const mod = require('./avatars') as { avatarSvg?: AvatarFn } | undefined
    avatarFn = mod && typeof mod.avatarSvg === 'function' ? mod.avatarSvg : null
  } catch {
    avatarFn = null
  }
  return avatarFn
}

export interface AvatarProps {
  seed: number
  role: MemberRole
  size: number
  /** Ring color; omitted means no ring. */
  ring?: string
  /** Dim the sprite (retired members). */
  dimmed?: boolean
  name?: string
}

/**
 * One member sprite in its rounded frame.
 *
 * The frame is ours (a rounded square, like the reference); the pixels come from
 * @graph. Without that module the frame renders an empty neutral tile, which
 * reads as "no artwork yet" rather than as a broken image.
 */
export function Avatar({ seed, role, size, ring, dimmed, name }: AvatarProps) {
  const render = resolveAvatar()
  let sprite: ReactNode = null
  if (render) {
    try {
      sprite = render(seed, role, size) as ReactNode
    } catch {
      sprite = null
    }
  }
  return h(
    'span',
    {
      style: {
        position: 'relative',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: size,
        height: size,
        flex: 'none',
        borderRadius: Math.round(size * 0.22),
        background: T.card2,
        border: `1px solid ${T.border}`,
        boxShadow: ring ? `0 0 0 2px ${T.bg}, 0 0 0 3.5px ${ring}` : 'none',
        opacity: dimmed ? 0.55 : 1,
        overflow: 'hidden',
      },
      title: name ? `@${name}` : undefined,
      // The member's name is always rendered next to the sprite (member chip,
      // board author line, roster row, graph caption), so the artwork itself is
      // decorative and should not add a second "worker avatar" label to the
      // accessible name of the surrounding button.
      'aria-hidden': true,
      'data-avatar-missing': render ? undefined : 'true',
    },
    sprite,
  )
}

/* ------------------------------------------------------------------- chips */

export function Chip({
  children,
  tone,
  title,
  onClick,
}: {
  children?: ReactNode
  tone?: 'review' | 'muted' | 'waiting' | 'done'
  title?: string
  onClick?: () => void
}) {
  const colors: Record<string, { bg: string; fg: string }> = {
    review: { bg: T.blueDim, fg: T.blue },
    waiting: { bg: T.yellowDim, fg: T.yellow },
    done: { bg: T.greenDim, fg: T.green },
    muted: { bg: T.card3, fg: T.muted },
  }
  const palette = tone ? colors[tone] : undefined
  const style = {
    ...chipStyle(palette ? { background: palette.bg, color: palette.fg } : {}),
    cursor: onClick ? 'pointer' : undefined,
    border: 'none',
    font: 'inherit',
    fontSize: 12,
  } as CSSProperties
  if (onClick) {
    return h('button', { type: 'button', style, title, onClick }, children)
  }
  return h('span', { style, title }, children)
}

/** Member chip: pixel avatar + `@name`, as on Running rows. */
export function MemberChip({
  name,
  seed,
  role,
  size = 18,
  onClick,
}: {
  name: string
  seed: number
  role: MemberRole
  size?: number
  onClick?: () => void
}) {
  const style = {
    ...chipStyle(),
    gap: 7,
    padding: '3px 9px 3px 3px',
    background: T.card3,
    color: T.text,
    cursor: onClick ? 'pointer' : undefined,
    border: 'none',
    font: 'inherit',
  } as CSSProperties
  const content = [
    h(Avatar, { seed, role, size, name }),
    h('span', { style: { fontSize: 12.5, color: T.muted } }, `@${name}`),
  ]
  // A clickable chip is a control, not a span: it must be reachable by Tab and
  // activatable with Enter/Space (Overview's task owner chips filter the Board).
  if (onClick) {
    return h(
      'button',
      { type: 'button', style, title: `@${name}`, onClick },
      ...content,
    )
  }
  return h('span', { style, title: `@${name}` }, ...content)
}

/* ------------------------------------------------------------- small parts */

export function Dot({ color, size = 8, pulse = false }: { color: string; size?: number; pulse?: boolean }) {
  return h('span', {
    style: {
      width: size,
      height: size,
      borderRadius: '50%',
      background: color,
      flex: 'none',
      boxShadow: `0 0 0 3px ${color}22`,
      animation: pulse ? 'dsh-swarm-pulse 1.8s ease-in-out infinite' : 'none',
    },
    'aria-hidden': true,
  })
}

export function IconButton({
  label,
  onClick,
  children,
  active,
}: {
  label: string
  onClick: () => void
  children?: ReactNode
  active?: boolean
}) {
  return h(
    'button',
    {
      type: 'button',
      className: 'dsh-swarm-iconbtn',
      title: label,
      'aria-label': label,
      onClick,
      style: {
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: 28,
        height: 28,
        flex: 'none',
        borderRadius: 8,
        border: 'none',
        background: active ? T.card3 : 'transparent',
        color: active ? T.text : T.muted,
        cursor: 'pointer',
        padding: 0,
      },
    },
    children,
  )
}

/**
 * Segmented progress: one short bar per task, filled green as tasks complete.
 * Antigravity draws the same shape and prints `done/total` beside it.
 */
export function SegBar({
  done,
  total,
  color,
  width = 13,
  height = 4,
}: {
  done: number
  total: number
  color: string
  width?: number
  height?: number
}) {
  // One bar per task, capped so a 40-task thread cannot push the row apart.
  const count = Math.max(1, Math.min(total || 1, 10))
  return h(
    'span',
    { style: { display: 'inline-flex', gap: 2, alignItems: 'center', flex: 'none' }, 'aria-hidden': true },
    ...Array.from({ length: count }, (_, index) =>
      h('span', {
        key: index,
        style: {
          width,
          height,
          borderRadius: 2,
          background: index < done ? T.green : color,
          opacity: index < done ? 1 : 0.75,
        },
      }),
    ),
  )
}

/** Search field shared by Board and Members. */
export function SearchField({
  value,
  onChange,
  placeholder,
  children,
}: {
  value: string
  onChange: (value: string) => void
  placeholder: string
  children?: ReactNode
}) {
  return h(
    'div',
    {
      className: 'dsh-swarm-search',
      style: {
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        height: 46,
        padding: '0 14px',
        borderRadius: 12,
        background: T.card,
        border: `1px solid ${T.border}`,
        flex: 'none',
      },
    },
    h(IconSearch, { size: 18 }),
    h('input', {
      className: 'dsh-swarm-search-input',
      value,
      onChange: (event: { target: { value: string } }) => onChange(event.target.value),
      placeholder,
      'aria-label': placeholder,
      autoComplete: 'off',
      spellCheck: false,
      style: {
        flex: 1,
        minWidth: 0,
        background: 'transparent',
        border: 'none',
        outline: 'none',
        color: T.text,
        fontSize: 15,
        fontFamily: T.font,
      },
    }),
    children,
  )
}

/** One selectable line in the funnel popover. */
function FilterRow({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
  return h(
    'button',
    {
      type: 'button',
      className: 'dsh-swarm-filter-row',
      onClick,
      'aria-pressed': active,
      style: {
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        width: '100%',
        padding: '6px 10px',
        border: 'none',
        borderRadius: 8,
        background: active ? T.card3 : 'transparent',
        color: active ? T.text : T.muted,
        fontSize: 13,
        textAlign: 'left',
        cursor: 'pointer',
        fontFamily: 'inherit',
        overflow: 'hidden',
        whiteSpace: 'nowrap',
        textOverflow: 'ellipsis',
      },
    },
    label,
  )
}

export interface BoardFilter {
  member?: string
  thread?: string
  kind?: PostKind
}

/**
 * Funnel button + popover: filter the board by member, thread or post kind.
 * The button shows a dot while a filter is active so the board never looks
 * mysteriously short.
 */
export function FunnelFilter({
  filter,
  onChange,
  members,
  threads,
  kinds,
}: {
  filter: BoardFilter
  onChange: (filter: BoardFilter) => void
  members: string[]
  threads: { id: string; title: string }[]
  kinds: PostKind[]
}) {
  const [open, setOpen] = useState(false)
  const popoverId = useId()
  const box = useRef<HTMLDivElement | null>(null)
  const button = useRef<HTMLButtonElement | null>(null)
  const wasOpen = useRef(false)
  const focusBack = useRef(false)
  const active = Boolean(filter.member || filter.thread || filter.kind)

  useEffect(() => {
    if (!open) {
      // Closing via pick/Esc returns focus to the funnel button (the row that
      // had focus is being removed). Clicking outside keeps focus where the
      // user clicked instead.
      if (wasOpen.current) {
        wasOpen.current = false
        if (focusBack.current) button.current?.focus({ preventScroll: true })
      }
      focusBack.current = false
      return undefined
    }
    wasOpen.current = true
    focusBack.current = true
    box.current?.querySelector<HTMLButtonElement>('.dsh-swarm-filter-row')?.focus({ preventScroll: true })
    const onDown = (event: MouseEvent) => {
      if (box.current && !box.current.contains(event.target as Node)) {
        focusBack.current = false
        setOpen(false)
      }
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        // Only close the popover: Esc also closes the panel, and a click that
        // opened a filter should not throw the whole surface away.
        event.stopPropagation()
        event.preventDefault()
        focusBack.current = true
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [open])

  const pick = (patch: BoardFilter) => {
    onChange({ ...filter, ...patch })
    setOpen(false)
  }

  return h(
    'div',
    { ref: box, style: { position: 'relative', flex: 'none' } },
    h(
      'button',
      {
        type: 'button',
        className: 'dsh-swarm-iconbtn',
        ref: button,
        title: active ? 'Filters active' : 'Filter posts',
        'aria-label': 'Filter posts',
        'aria-expanded': open,
        'aria-haspopup': 'true',
      'aria-controls': open ? popoverId : undefined,
        onClick: () => setOpen((value) => !value),
        style: {
          position: 'relative',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          width: 34,
          height: 34,
          borderRadius: 9,
          border: 'none',
          background: open || active ? T.card3 : 'transparent',
          color: active ? T.text : T.muted,
          cursor: 'pointer',
        },
      },
      h(IconFunnel, { size: 18 }),
      active
        ? h('span', {
            style: {
              position: 'absolute',
              top: 6,
              right: 6,
              width: 6,
              height: 6,
              borderRadius: '50%',
              background: T.blue,
            },
          })
        : null,
    ),
    open
      ? h(
          'div',
          {
            id: popoverId,
            role: 'group',
            'aria-label': 'Filter posts',
            style: {
              position: 'absolute',
              top: 40,
              right: 0,
              zIndex: 5,
              width: 240,
              maxHeight: 380,
              overflowY: 'auto',
              padding: 8,
              borderRadius: 12,
              border: `1px solid ${T.border}`,
              background: T.card,
              boxShadow: '0 16px 40px rgba(0,0,0,0.5)',
            },
          },
          h('div', { style: { fontSize: 11, letterSpacing: 0.8, color: T.dim, padding: '4px 10px' } }, 'MEMBER'),
          h(FilterRow, { label: 'Anyone', active: !filter.member, onClick: () => pick({ member: undefined }) }),
          ...members.map((name) =>
            h(FilterRow, {
              key: `m-${name}`,
              label: `@${name}`,
              active: filter.member === name,
              onClick: () => pick({ member: name }),
            }),
          ),
          h('div', { style: { height: 1, background: T.border, margin: '6px 4px' } }),
          h('div', { style: { fontSize: 11, letterSpacing: 0.8, color: T.dim, padding: '4px 10px' } }, 'THREAD'),
          h(FilterRow, { label: 'Any thread', active: !filter.thread, onClick: () => pick({ thread: undefined }) }),
          ...threads.map((thread) =>
            h(FilterRow, {
              key: `t-${thread.id}`,
              label: thread.title,
              active: filter.thread === thread.id,
              onClick: () => pick({ thread: thread.id }),
            }),
          ),
          h('div', { style: { height: 1, background: T.border, margin: '6px 4px' } }),
          h('div', { style: { fontSize: 11, letterSpacing: 0.8, color: T.dim, padding: '4px 10px' } }, 'KIND'),
          h(FilterRow, { label: 'Any kind', active: !filter.kind, onClick: () => pick({ kind: undefined }) }),
          ...kinds.map((kind) =>
            h(FilterRow, {
              key: `k-${kind}`,
              label: kindLabel(kind),
              active: filter.kind === kind,
              onClick: () => pick({ kind }),
            }),
          ),
        )
      : null,
  )
}

/** Removable filter pill shown above the board when a filter is active. */
export function ActiveFilter({
  label,
  onClear,
}: {
  label: string
  onClear: () => void
}) {
  return h(
    'button',
    {
      type: 'button',
      onClick: onClear,
      title: 'Clear filter',
      'aria-label': `Clear filter ${label}`,
      style: {
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        padding: '3px 8px 3px 10px',
        borderRadius: 999,
        border: `1px solid ${T.border}`,
        background: T.card2,
        color: T.text,
        fontSize: 12,
        cursor: 'pointer',
        fontFamily: 'inherit',
      },
    },
    label,
    h(IconClose, { size: 12 }),
  )
}

/* ------------------------------------------------------------------- styles */

const STYLE_ID = 'dsh-swarm-panel-styles'
const CSS = `
.dsh-swarm-root, .dsh-swarm-root * { box-sizing: border-box; }
.dsh-swarm-root:focus, .dsh-swarm-root:focus-visible { outline: none; }
.dsh-swarm-root ::-webkit-scrollbar { width: 10px; height: 10px; }
.dsh-swarm-root ::-webkit-scrollbar-track { background: transparent; }
.dsh-swarm-root ::-webkit-scrollbar-thumb { background: #2b303a; border-radius: 999px; border: 3px solid #14171d; }
.dsh-swarm-root ::-webkit-scrollbar-thumb:hover { background: #3a414d; }
.dsh-swarm-root button:focus-visible, .dsh-swarm-root input:focus-visible, .dsh-swarm-root select:focus-visible {
  outline: 2px solid #6f9fe0; outline-offset: 1px;
}
.dsh-swarm-scroll:focus-visible { outline: 2px solid #6f9fe0; outline-offset: -2px; }
.dsh-swarm-search:focus-within { border-color: #6f9fe0 !important; box-shadow: 0 0 0 2px rgba(111,159,224,0.25); }
.dsh-swarm-root input::placeholder { color: #9aa1ad; opacity: 1; }
.dsh-swarm-iconbtn:hover { background: #262b34 !important; color: #e8eaee !important; }
.dsh-swarm-filter-row:hover { background: #262b34 !important; color: #e8eaee !important; }
.dsh-swarm-row { transition: background 90ms ease; }
.dsh-swarm-row:hover { background: rgba(255,255,255,0.028); }
.dsh-swarm-member-row { transition: background 90ms ease; }
.dsh-swarm-member-row:hover { background: rgba(255,255,255,0.03); }
.dsh-swarm-tab { transition: color 90ms ease; }
.dsh-swarm-tab:hover { color: #e8eaee !important; }
.dsh-swarm-clamp-2 { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.dsh-swarm-clamp-6 { display: -webkit-box; -webkit-line-clamp: 6; -webkit-box-orient: vertical; overflow: hidden; }
@keyframes dsh-swarm-spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
@keyframes dsh-swarm-pulse { 0%,100% { opacity: 1; } 50% { opacity: 0.45; } }
@media (prefers-reduced-motion: reduce) {
  .dsh-swarm-root * { animation-duration: 0.001ms !important; animation-iteration-count: 1 !important; transition: none !important; }
}
`

/** Inject the panel stylesheet once per document. */
export function usePanelStyles(): void {
  useEffect(() => {
    if (typeof document === 'undefined') return
    if (document.getElementById(STYLE_ID)) return
    const node = document.createElement('style')
    node.id = STYLE_ID
    node.textContent = CSS
    document.head.appendChild(node)
  }, [])
}
