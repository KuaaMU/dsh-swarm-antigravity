/** @jsxRuntime classic */
/** @jsx h */
/**
 * The floating Swarm panel (CONTRACT §6).
 *
 * A dark, resizable window: header (title, live dot, maximise, close), tab bar,
 * one scrolling body per tab. Nothing here fetches data — `useSwarmData` owns
 * that — and nothing here draws a tab's contents; the panel is the frame plus
 * the cross-tab state (active tab, board filters, panel geometry).
 *
 * Geometry lives in `localStorage` as `{x, y, width, height, maximized}`. The
 * default is 980×860 clamped to the viewport (CONTRACT §6), and a saved rect
 * that no longer fits a smaller window is clamped on read rather than thrown
 * away, so a laptop does not inherit a 4K window's coordinates.
 */
import { createElement as h, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { T } from './theme'
import type { Snapshot, TabDef } from './types'
import { useSwarmData } from './data'
import { clamp, defaultSize } from './format'
import { Dot, IconButton, IconClose, IconMaximize, usePanelStyles } from './controls'
import { OverviewTab } from './overview'
import { BoardTab } from './board'
import { MembersTab } from './members'
import { GraphTab } from './graph'

export type TabId = TabDef['id']

const GEOMETRY_KEY = 'dsh-swarm.panel-geometry'
const MIN_WIDTH = 640
const MIN_HEIGHT = 420
/** Default/maximum panel size as a share of the viewport (CONTRACT §6). */
const MAX_WIDTH_RATIO = 0.96
const MAX_HEIGHT_RATIO = 0.92

interface Geometry {
  x: number
  y: number
  width: number
  height: number
  maximized: boolean
}

/** Viewport-safe default geometry: 980×860, clamped to 96vw / 92vh. */
function initialGeometry(): Geometry {
  const size = defaultSize()
  const vw = typeof window === 'undefined' ? 1400 : window.innerWidth
  const vh = typeof window === 'undefined' ? 900 : window.innerHeight
  return {
    x: Math.max(8, Math.round((vw - size.width) / 2)),
    y: Math.max(8, Math.round((vh - size.height) / 2)),
    width: size.width,
    height: size.height,
    maximized: false,
  }
}

/**
 * Clamp a saved or resized rect fully into the current viewport.
 *
 * The old clamp only guaranteed 120 px of the panel stayed on screen, so a
 * geometry saved on a 4K display reopened as a sliver on a laptop (or after a
 * window resize). Keeping the whole panel visible is the predictable behaviour:
 * it can never be dragged or restored somewhere the user cannot reach it.
 */
function fitGeometry(geometry: Geometry, vw: number, vh: number): Geometry {
  const maxWidth = Math.max(320, Math.round(vw * MAX_WIDTH_RATIO))
  const maxHeight = Math.max(240, Math.round(vh * MAX_HEIGHT_RATIO))
  const width = clamp(geometry.width, Math.min(MIN_WIDTH, maxWidth), maxWidth)
  const height = clamp(geometry.height, Math.min(MIN_HEIGHT, maxHeight), maxHeight)
  return {
    ...geometry,
    width,
    height,
    x: clamp(geometry.x, 0, Math.max(0, vw - width)),
    y: clamp(geometry.y, 0, Math.max(0, vh - height)),
  }
}

/** Read the saved geometry, clamped into the current viewport. */
function readGeometry(): Geometry {
  const fallback = initialGeometry()
  if (typeof window === 'undefined') return fallback
  try {
    const raw = window.localStorage.getItem(GEOMETRY_KEY)
    if (!raw) return fallback
    const parsed = JSON.parse(raw) as Partial<Geometry>
    const width = Number(parsed.width)
    const height = Number(parsed.height)
    const x = Number(parsed.x)
    const y = Number(parsed.y)
    if (!Number.isFinite(width) || !Number.isFinite(height)) return fallback
    return fitGeometry(
      {
        width: Math.round(width),
        height: Math.round(height),
        x: Number.isFinite(x) ? Math.round(x) : fallback.x,
        y: Number.isFinite(y) ? Math.round(y) : fallback.y,
        maximized: Boolean(parsed.maximized),
      },
      window.innerWidth,
      window.innerHeight,
    )
  } catch {
    return fallback
  }
}

function saveGeometry(geometry: Geometry): void {
  try {
    window.localStorage.setItem(GEOMETRY_KEY, JSON.stringify(geometry))
  } catch {
    // Remembering the window size is not worth breaking the panel over.
  }
}

export interface PanelProps {
  /** Root session id: the swarm's identity in every HTTP call. */
  sessionId?: string
  /** Called by the close button and by Esc. */
  onClose?: () => void
  /**
   * Where keyboard focus lands when the panel opens. `tab` is used when the
   * panel was opened from the keyboard (Alt+S) so the tab bar is immediately
   * operable; a pointer-opened panel focuses its container instead and does not
   * paint a focus ring over the chrome.
   */
  initialFocus?: 'panel' | 'tab'
}

/** Badge numbers come from `stats`, never recomputed from arrays (CONTRACT §2.10). */
function tabsFor(snapshot: Snapshot | null): TabDef[] {
  const stats = snapshot?.stats
  return [
    { id: 'overview', label: 'Overview' },
    { id: 'board', label: 'Board', badge: stats?.posts ?? snapshot?.posts.length },
    { id: 'members', label: 'Members', badge: stats?.members },
    { id: 'graph', label: 'Graph' },
  ]
}

export function Panel({ sessionId = '', onClose, initialFocus = 'panel' }: PanelProps) {
  usePanelStyles()
  const data = useSwarmData(sessionId)
  // Two Sessions can each have the panel open; ids for the tablist/tabpanel
  // must be unique per instance or aria-controls/aria-labelledby cross-talk.
  const idBase = useId()
  const tabId = (id: TabId): string => `${idBase}-tab-${id}`
  const panelId = `${idBase}-tabpanel`
  const [tab, setTab] = useState<TabId>('overview')
  const [geometry, setGeometry] = useState<Geometry>(readGeometry)
  // Board filters are shared across tabs: clicking a member on Overview or
  // Members must land on a filtered Board, and the funnel edits the same state.
  const [memberFilter, setMemberFilter] = useState<string | undefined>(undefined)
  const [threadFilter, setThreadFilter] = useState<string | undefined>(undefined)
  const drag = useRef<{ mode: 'move' | 'resize'; startX: number; startY: number; base: Geometry } | null>(null)
  const panelRef = useRef<HTMLElement | null>(null)
  const tabRefs = useRef<Record<TabId, HTMLButtonElement | null>>({
    overview: null,
    board: null,
    members: null,
    graph: null,
  })

  const tabs = useMemo(() => tabsFor(data.snapshot), [data.snapshot])

  // Persist geometry only when it settles: a drag writes on pointerup, not on
  // every mousemove, so the panel does not thrash localStorage at 60 fps.
  const commit = useCallback((next: Geometry) => {
    setGeometry(next)
    saveGeometry(next)
  }, [])

  // Move focus into the panel when it opens and hand it back to whatever
  // opened it (the Swarm seat, or the composer when toggled with Alt+S) when it
  // closes, so keyboard users are never dropped on <body>.
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    if (initialFocus === 'tab') tabRefs.current[tab]?.focus({ preventScroll: true })
    else panelRef.current?.focus({ preventScroll: true })
    return () => {
      const active = document.activeElement
      const inside = active instanceof HTMLElement
        && (panelRef.current?.contains(active) || active.closest('[data-testid="swarm-panel"]') !== null)
      if (previous && previous.isConnected && (inside || active === null || active === document.body)) {
        previous.focus({ preventScroll: true })
      }
    }
    // Mount/unmount only. `tab`/`initialFocus` are deliberately read once for
    // the initial seat.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // Esc closes the panel unless a nested control already consumed it (the
      // funnel popover stops propagation for exactly this reason).
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
      event.preventDefault()
      onClose?.()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  /** Arrow/Home/End move between the four tabs while focus is in the tablist. */
  const onTabKeyDown = (event: { key: string; preventDefault: () => void }) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' && event.key !== 'Home' && event.key !== 'End') return
    const index = tabs.findIndex((entry) => entry.id === tab)
    let nextIndex: number
    if (event.key === 'Home') nextIndex = 0
    else if (event.key === 'End') nextIndex = tabs.length - 1
    else nextIndex = (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length
    const next = tabs[nextIndex]
    if (!next) return
    event.preventDefault()
    setTab(next.id)
    tabRefs.current[next.id]?.focus({ preventScroll: true })
  }

  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      const active = drag.current
      if (!active) return
      const dx = event.clientX - active.startX
      const dy = event.clientY - active.startY
      const vw = window.innerWidth
      const vh = window.innerHeight
      if (active.mode === 'move') {
        setGeometry({
          ...active.base,
          x: clamp(active.base.x + dx, 0, Math.max(0, vw - active.base.width)),
          y: clamp(active.base.y + dy, 0, Math.max(0, vh - active.base.height)),
        })
      } else {
        // A resize from the bottom-right grip must not push the panel past the
        // right/bottom edge, so cap by the room left from its current origin
        // as well as the 96vw / 92vh viewport rule.
        const maxWidth = Math.max(320, Math.min(Math.round(vw * MAX_WIDTH_RATIO), vw - active.base.x))
        const maxHeight = Math.max(240, Math.min(Math.round(vh * MAX_HEIGHT_RATIO), vh - active.base.y))
        setGeometry({
          ...active.base,
          width: clamp(active.base.width + dx, Math.min(MIN_WIDTH, maxWidth), maxWidth),
          height: clamp(active.base.height + dy, Math.min(MIN_HEIGHT, maxHeight), maxHeight),
        })
      }
    }
    const onUp = () => {
      if (!drag.current) return
      drag.current = null
      setGeometry((current) => {
        saveGeometry(current)
        return current
      })
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    // Pointer capture is lost when the window loses focus; settle the geometry
    // instead of leaving a drag armed forever.
    window.addEventListener('blur', onUp)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      window.removeEventListener('blur', onUp)
    }
  }, [])

  // A viewport that shrinks under a floating panel must bring it back on screen
  // (maximised panels already fill the viewport).
  useEffect(() => {
    const onResize = () => {
      setGeometry((current) => {
        if (current.maximized) return current
        const next = fitGeometry(current, window.innerWidth, window.innerHeight)
        if (
          next.width !== current.width ||
          next.height !== current.height ||
          next.x !== current.x ||
          next.y !== current.y
        ) {
          saveGeometry(next)
          return next
        }
        return current
      })
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const beginDrag = (mode: 'move' | 'resize') => (event: { clientX: number; clientY: number; preventDefault: () => void }) => {
    event.preventDefault()
    drag.current = { mode, startX: event.clientX, startY: event.clientY, base: geometry }
  }

  const onHeaderPointerDown = (event: {
    target: unknown
    clientX: number
    clientY: number
    preventDefault: () => void
  }) => {
    if (geometry.maximized) return
    const target = event.target as HTMLElement | null
    if (
      target &&
      typeof target.closest === 'function' &&
      target.closest('button, a, input, select, textarea, [role="button"]')
    ) {
      return
    }
    beginDrag('move')(event)
  }

  const openMember = (name: string) => {
    setMemberFilter(name || undefined)
    setThreadFilter(undefined)
    setTab('board')
  }
  const style: CSSProperties = geometry.maximized
    ? {
        position: 'fixed',
        left: 0,
        top: 0,
        width: '100vw',
        height: '100vh',
        borderRadius: 0,
        border: 'none',
      }
    : {
        position: 'fixed',
        left: geometry.x,
        top: geometry.y,
        width: geometry.width,
        height: geometry.height,
        borderRadius: T.radius,
        border: `1px solid ${T.border}`,
      }

  const liveState = data.phase === 'error'
    ? (data.problem === 'notFound' ? 'reconnecting' : 'offline')
    : data.live ? 'live' : 'reconnecting'
  const liveLabel = liveState === 'live' ? 'Live' : liveState === 'offline' ? 'Offline' : 'Reconnecting…'
  const liveColor = liveState === 'live' ? T.green : liveState === 'offline' ? T.red : T.yellow

  return h(
    'section',
    {
      className: 'dsh-swarm-root',
      style: {
        ...style,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        background: T.panel,
        color: T.text,
        colorScheme: 'dark',
        boxShadow: '0 28px 90px rgba(0,0,0,0.6), 0 2px 12px rgba(0,0,0,0.4)',
        font: `15px/1.5 ${T.font}`,
        zIndex: 60,
      },
      ref: panelRef,
      tabIndex: -1,
      'data-testid': 'swarm-panel',
      'aria-label': 'Swarm',
    },
    /* header ---------------------------------------------------------- */
    h(
      'header',
      {
        onPointerDown: onHeaderPointerDown,
        style: {
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          flex: '0 0 auto',
          padding: '14px 16px 12px 20px',
          cursor: geometry.maximized ? 'default' : 'move',
          userSelect: 'none',
          touchAction: 'none',
        },
      },
      h(
        'div',
        { style: { display: 'flex', flexDirection: 'column', minWidth: 0, flex: 1 } },
        h(
          'span',
          {
            style: {
              fontSize: 20,
              fontWeight: 600,
              letterSpacing: 0.1,
              color: T.text,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            },
            title: data.snapshot?.title || 'Swarm',
          },
          data.snapshot?.title || 'Swarm',
        ),
        data.snapshot && data.snapshot.status !== 'live'
          ? h(
              'span',
              { style: { fontSize: 12.5, color: T.dim, letterSpacing: 0.3 } },
              data.snapshot.status === 'done' ? 'Swarm finished' : 'Swarm idle',
            )
          : null,
      ),
      h(
        'div',
        { style: { display: 'flex', alignItems: 'center', gap: 6, flex: 'none' } },
        h(Dot, { color: liveColor, size: 8, pulse: liveState === 'live' }),
        h(
          'span',
          {
            style: {
              fontSize: 13.5,
              color: liveState === 'live' ? T.muted : liveColor,
              whiteSpace: 'nowrap',
              marginRight: 6,
            },
            'data-testid': 'live-state',
          },
          liveLabel,
        ),
        h(
          IconButton,
          {
            label: geometry.maximized ? 'Restore the panel size' : 'Maximise the panel',
            onClick: () => commit({ ...geometry, maximized: !geometry.maximized }),
          },
          h(IconMaximize, { size: 17, maximized: geometry.maximized }),
        ),
        h(IconButton, { label: 'Close', onClick: () => onClose?.() }, h(IconClose, { size: 18 })),
      ),
    ),
    /* tabs ------------------------------------------------------------ */
    h(
      'div',
      {
        role: 'tablist',
        'aria-label': 'Swarm sections',
        onKeyDown: onTabKeyDown,
        style: {
          display: 'flex',
          alignItems: 'stretch',
          gap: 26,
          padding: '0 20px',
          borderBottom: `1px solid ${T.border}`,
          flex: '0 0 auto',
          overflowX: 'auto',
          overflowY: 'hidden',
        },
      },
      ...tabs.map((entry) =>
        h(
          'button',
          {
            key: entry.id,
            type: 'button',
            role: 'tab',
            id: tabId(entry.id),
            'aria-selected': tab === entry.id,
            'aria-controls': panelId,
            tabIndex: tab === entry.id ? 0 : -1,
            className: 'dsh-swarm-tab',
            ref: (node: HTMLButtonElement | null) => {
              tabRefs.current[entry.id] = node
            },
            onClick: () => setTab(entry.id),
            style: {
              appearance: 'none',
              border: 'none',
              borderBottom: `2px solid ${tab === entry.id ? T.text : 'transparent'}`,
              background: 'transparent',
              color: tab === entry.id ? T.text : T.muted,
              fontSize: 15,
              padding: '11px 1px 12px',
              cursor: 'pointer',
              fontFamily: 'inherit',
              whiteSpace: 'nowrap',
              flex: 'none',
              display: 'inline-flex',
              alignItems: 'baseline',
              gap: 7,
            },
          },
          entry.label,
          entry.badge !== undefined && entry.badge > 0
            ? h('span', { style: { fontSize: 13.5, color: T.dim } }, String(entry.badge))
            : null,
        ),
      ),
    ),
    /* body ------------------------------------------------------------ */
    h(
      'div',
      {
        style: {
          flex: 1,
          minHeight: 0,
          display: 'flex',
          flexDirection: 'column',
          background: T.panel,
        },
        id: panelId,
        role: 'tabpanel',
        'aria-labelledby': tabId(tab),
      },
      /*
       * Offline with a stale snapshot.
       *
       * The panel keeps rendering the last good frame rather than blanking — a
       * board you can still read beats an empty box — but it MUST say the data
       * is stale and MUST offer a way back. Without this banner the reader sees
       * a plausible board that silently stopped updating and no retry control,
       * because the full-page retry only renders when there is no snapshot at
       * all.
       */
      data.phase === 'error' && data.snapshot
        ? h(
            'div',
            {
              style: {
                flex: 'none',
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                padding: '7px 20px',
                background: 'rgba(217,122,122,0.10)',
                borderBottom: '1px solid rgba(217,122,122,0.30)',
                color: T.red,
                fontSize: 13,
              },
              'data-testid': 'stale-banner',
              role: 'status',
            },
            data.problem === 'notFound'
              ? 'Swarm no longer found — showing the last snapshot.'
              : data.problem === 'refused'
                ? 'Host rejected the update — showing the last snapshot.'
                : 'Host unreachable — showing the last snapshot.',
            h('span', { style: { flex: 1 } }),
            h(
              'button',
              {
                type: 'button',
                onClick: () => data.refresh(),
                style: {
                  padding: '2px 10px',
                  borderRadius: 7,
                  border: `1px solid rgba(217,122,122,0.45)`,
                  background: 'transparent',
                  color: T.red,
                  fontSize: 12.5,
                  cursor: 'pointer',
                  fontFamily: 'inherit',
                },
              },
              'Retry',
            ),
          )
        : null,
      h(
        'div',
        {
          className: 'dsh-swarm-scroll',
          // The Overview/Graph wrapper is the scroll container; let keyboard
          // users scroll it. Board and Members have their own inner scrollers.
          tabIndex: tab === 'board' || tab === 'members' ? undefined : 0,
          style: {
            flex: 1,
            minHeight: 0,
            overflowY: tab === 'board' || tab === 'members' ? 'hidden' : 'auto',
            overflowX: 'hidden',
          },
        },
        renderBody({ data, tab, openMember, memberFilter, threadFilter, setMemberFilter, setThreadFilter }),
      ),
    ),
    /* resize grip ------------------------------------------------------ */
    geometry.maximized
      ? null
      : h('div', {
          onPointerDown: beginDrag('resize'),
          title: 'Drag to resize',
          'aria-hidden': true,
          style: {
            position: 'absolute',
            right: 0,
            bottom: 0,
            width: 18,
            height: 18,
            cursor: 'nwse-resize',
            touchAction: 'none',
            color: T.muted,
            opacity: 0.5,
            backgroundImage:
              'linear-gradient(135deg, transparent 45%, currentColor 45%, currentColor 55%, transparent 55%),'
              + 'linear-gradient(135deg, transparent 70%, currentColor 70%, currentColor 80%, transparent 80%)',
          },
        }),
  )
}

/** Tab body dispatch, kept out of the frame markup so both stay readable. */
function renderBody({
  data,
  tab,
  openMember,
  memberFilter,
  threadFilter,
  setMemberFilter,
  setThreadFilter,
}: {
  data: ReturnType<typeof useSwarmData>
  tab: TabId
  openMember: (name: string) => void
  memberFilter?: string
  threadFilter?: string
  setMemberFilter: (name: string | undefined) => void
  setThreadFilter: (id: string | undefined) => void
}) {
  if (data.phase === 'error' && !data.snapshot) {
    const notFound = data.problem === 'notFound'
    const title = notFound
      ? 'No swarm in this session yet'
      : data.problem === 'refused'
        ? 'The host could not load this swarm'
        : 'The swarm host is unreachable'
    const detail = notFound
      ? 'Start one with the swarm start tool (or /swarm). This panel follows it as soon as it exists.'
      : data.error || 'No snapshot arrived.'
    return h(
      'div',
      {
        role: 'status',
        style: {
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 10,
          height: '100%',
          minHeight: 260,
          padding: '0 32px',
          textAlign: 'center',
        },
      },
      h('div', { style: { fontSize: 15.5, color: T.text, fontWeight: 600 } }, title),
      h('div', { style: { fontSize: 14, color: T.muted, maxWidth: 520, lineHeight: '20px' } }, detail),
      h(
        'button',
        {
          type: 'button',
          onClick: () => data.refresh(),
          style: {
            marginTop: 4,
            padding: '7px 16px',
            borderRadius: 9,
            border: `1px solid ${T.border}`,
            background: T.card,
            color: T.text,
            fontSize: 14,
            cursor: 'pointer',
            fontFamily: 'inherit',
          },
        },
        'Retry',
      ),
    )
  }
  if (!data.snapshot) {
    return h(
      'div',
      {
        role: 'status',
        style: {
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          height: '100%',
          minHeight: 220,
          color: T.muted,
          fontSize: 14.5,
        },
      },
      'Loading the swarm…',
    )
  }
  const snapshot = data.snapshot
  switch (tab) {
    case 'board':
      return h(BoardTab, {
        snapshot,
        memberFilter,
        threadFilter,
        onMemberFilter: setMemberFilter,
        onThreadFilter: setThreadFilter,
      })
    case 'members':
      return h(MembersTab, { snapshot, onMember: openMember })
    case 'graph':
      return h(GraphTab, { snapshot })
    default:
      return h(OverviewTab, { snapshot, onMember: openMember })
  }
}
