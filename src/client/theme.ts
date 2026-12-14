/**
 * Design tokens + tiny style helpers for the Swarm panel.
 *
 * Derived from the Antigravity Swarm reference screenshots (see CONTRACT.md §6.5).
 * The panel is always dark, independent of the DSH theme, so every surface must
 * be styled from these tokens rather than host CSS variables.
 */

export const T = {
  bg: '#101216',
  panel: '#14171d',
  card: '#1b1e25',
  card2: '#20242c',
  card3: '#262b34',
  border: '#2b303a',
  borderSoft: 'rgba(255,255,255,0.06)',
  text: '#e8eaee',
  muted: '#9aa1ad',
  // Lightened from the reference's #6b7280: the old value was 2.9–3.9:1 on the
  // panel/card surfaces, below WCAG AA for the 12–14 px metadata it carries
  // (timestamps, model/seq labels, badges). This value stays under `muted` in
  // the hierarchy while clearing 4.5:1 on every surface the panel uses.
  dim: '#8e95a3',
  green: '#7cc98b',
  greenDim: 'rgba(124,201,139,0.18)',
  blue: '#6f9fe0',
  blueDim: 'rgba(111,159,224,0.16)',
  yellow: '#d8b45c',
  yellowDim: 'rgba(216,180,92,0.16)',
  purple: '#b48ce8',
  red: '#d97a7a',
  radius: 14,
  radiusSm: 10,
  font: 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  mono: 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace',
} as const

export type Tokens = typeof T

/** Card surface shared by Overview/Members/Board. */
export function card(extra?: Record<string, unknown>): Record<string, unknown> {
  return {
    background: T.card,
    border: `1px solid ${T.border}`,
    borderRadius: T.radius,
    ...extra,
  }
}

/** Small rounded chip used for member tags and statuses. */
export function chip(extra?: Record<string, unknown>): Record<string, unknown> {
  return {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    padding: '3px 8px',
    borderRadius: 999,
    background: T.card3,
    color: T.muted,
    fontSize: 12,
    lineHeight: '16px',
    whiteSpace: 'nowrap',
    ...extra,
  }
}

/** Status color for a member state. */
export function memberColor(state: string): string {
  switch (state) {
    case 'active':
      return T.blue
    case 'retired':
      return T.dim
    case 'killed':
      return T.red
    default:
      return T.yellow
  }
}

/** Status color for a task/thread state. */
export function stateColor(state: string): string {
  switch (state) {
    case 'done':
      return T.green
    case 'review':
      return T.blue
    case 'waiting':
    case 'blocked':
      return T.yellow
    case 'running':
      return T.blue
    default:
      return T.muted
  }
}

/** `#4 · Nov 24, 5:54 PM` — deterministic, locale-stable (en-US, short month). */
export function postStamp(seq: number, time: number): string {
  const d = new Date(time)
  const date = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
  const clock = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
  return `#${seq} · ${date}, ${clock}`
}

/** `8:53 AM` */
export function clock(time: number): string {
  return new Date(time).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
}

/** Elapsed span like Antigravity's `(+14h 58m)`. */
export function elapsed(from: number, to: number): string {
  const ms = Math.max(0, to - from)
  const minutes = Math.floor(ms / 60000)
  const hours = Math.floor(minutes / 60)
  const days = Math.floor(hours / 24)
  if (days > 0) return `+${days}d ${hours % 24}h`
  if (hours > 0) return `+${hours}h ${minutes % 60}m`
  if (minutes > 0) return `+${minutes}m`
  return '+0m'
}

/** Short `@name` for tight chips (keeps the start, ellipsizes the rest). */
export function shortName(name: string, max = 10): string {
  return name.length <= max ? name : `${name.slice(0, max - 1)}…`
}
