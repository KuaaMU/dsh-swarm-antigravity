/**
 * Original pixel mascots for the Swarm panel — 12×12 sprites, no images.
 *
 * Each member gets a deterministic creature derived from `seed` (the host's
 * FNV-1a hash of the name, mirrored by `seedOf`) and `role`:
 *
 *   - 4 silhouettes  (bee, long-ears, antennae, wide)
 *   - 6 palettes     (gold coordinator, purple verifier, teal/green/blue
 *                     workers, grey monitor)
 *   - 1 sleepy variant for retired / killed members (closed eyes, no highlight)
 *
 * Everything is drawn as `<rect>` cells on a 12×12 grid with
 * `shape-rendering="crispEdges"`, so it stays pixel-sharp from 20 px to 96 px
 * and cannot drift with a font or a CSS zoom level. Art is drawn by hand here:
 * no Google artwork, no emoji, no external files.
 *
 * IMPORTANT: this module deliberately uses `React.createElement` instead of
 * JSX. The plugin bundle must `require("react")` and nothing else; the automatic
 * JSX runtime would add a `require("react/jsx-runtime")`, which the build guard
 * (scripts/build.mjs) rejects as an unsupported external.
 */
import { createElement as h } from 'react'
import type { CSSProperties, ReactElement } from 'react'
import type { MemberRole, MemberState } from './types.ts'

/** Palette slots a sprite cell can resolve to. */
export interface AvatarPalette {
  /** Main body colour. */
  body: string
  /** Top-lit body colour (the highlight band). */
  light: string
  /** Shade / stripe colour. */
  dark: string
  /** Darkest edge, used for feet and separators. */
  edge: string
  /** Wing / cap base. */
  wing: string
  /** Wing highlight. */
  wingLight: string
  /** Eye white. */
  eye: string
  /** Pupil. */
  pupil: string
  /** Cheek blush. */
  cheek: string
}

/**
 * Six palettes. Workers pick teal/green/blue from the seed so a group of four
 * workers reads as individuals rather than clones.
 */
export const PALETTES: Record<'coordinator' | 'verifier' | 'teal' | 'green' | 'blue' | 'monitor', AvatarPalette> = {
  coordinator: {
    body: '#e8b93c',
    light: '#ffdc7a',
    dark: '#b57d1c',
    edge: '#5e3f0e',
    wing: '#c3c9d6',
    wingLight: '#eef2fa',
    eye: '#fbfdff',
    pupil: '#2b2210',
    cheek: '#e88a5a',
  },
  verifier: {
    body: '#8b5fd0',
    light: '#c8a4f4',
    dark: '#5c3a9e',
    edge: '#2a1c4d',
    wing: '#c3c9d6',
    wingLight: '#eef2fa',
    eye: '#fbfdff',
    pupil: '#1d1530',
    cheek: '#d98ac8',
  },
  teal: {
    body: '#3fbfa8',
    light: '#93e8d8',
    dark: '#1f7f74',
    edge: '#0f3b36',
    wing: '#c3c9d6',
    wingLight: '#eef2fa',
    eye: '#fbfdff',
    pupil: '#0d2a27',
    cheek: '#e8a0b8',
  },
  green: {
    body: '#6cc45a',
    light: '#aef09a',
    dark: '#3a8a33',
    edge: '#1a3a17',
    wing: '#c3c9d6',
    wingLight: '#eef2fa',
    eye: '#fbfdff',
    pupil: '#14260f',
    cheek: '#e8a0b8',
  },
  blue: {
    body: '#4f8fe8',
    light: '#9cc6ff',
    dark: '#2a5ea8',
    edge: '#142a4a',
    wing: '#c3c9d6',
    wingLight: '#eef2fa',
    eye: '#fbfdff',
    pupil: '#0e1c33',
    cheek: '#e8a0b8',
  },
  monitor: {
    body: '#8b93a1',
    light: '#c3cad6',
    dark: '#5c6472',
    edge: '#242830',
    wing: '#b3b9c4',
    wingLight: '#e2e6ee',
    eye: '#f2f5fa',
    pupil: '#1b1f26',
    cheek: '#a8a0a8',
  },
}

/** Retired / killed sprites are desaturated, not recoloured: same shape, no life. */
export const SLEEPY_PALETTE: AvatarPalette = {
  body: '#565b64',
  light: '#6d737d',
  dark: '#3e434b',
  edge: '#23272e',
  wing: '#4a4f58',
  wingLight: '#5a606a',
  eye: '#6b7280',
  pupil: '#2b2f36',
  cheek: '#4a4f58',
}

/** Stable 32-bit FNV-1a hash of a member name — the same one the host uses. */
export function seedOf(name: string): number {
  let hash = 0x811c9dc5
  for (let index = 0; index < name.length; index += 1) {
    hash ^= name.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash >>> 0
}

/** Pick the palette for a member. Workers split teal/green/blue by seed. */
export function paletteFor(seed: number, role: MemberRole): AvatarPalette {
  const n = Math.abs(seed | 0)
  switch (role) {
    case 'coordinator':
      return PALETTES.coordinator
    case 'verifier':
      return PALETTES.verifier
    case 'monitor':
      return PALETTES.monitor
    default: {
      const pick = n % 3
      return pick === 0 ? PALETTES.teal : pick === 1 ? PALETTES.green : PALETTES.blue
    }
  }
}

/**
 * Sprite templates. One character per cell on a 12×12 grid:
 *
 *   `.` empty          `B` body        `L` body light   `D` body dark
 *   `O` edge           `E` eye white   `P` pupil        `C` cheek
 *   `W` wing           `w` wing light  `A` antenna/ear (edge colour)
 */
export const SILHOUETTES: readonly string[][] = [
  // 0 — "bee": side view, wing cap, one big glossy eye, striped abdomen.
  [
    '............',
    '.....WWW....',
    '....WWWWw...',
    '....WWWW....',
    '..OOOOOOOO..',
    '.OLLLLLLLLO.',
    '.OLEELLLLDO.',
    '.OLEPELLLDD.',
    '.OLLLLLLLDD.',
    '.OLCLLBBBDD.',
    '..OLLBBBDD..',
    '...OO..OO...',
  ],
  // 1 — "twins": front view, two eyes, two wing caps.
  [
    '............',
    '...WW..WW...',
    '..WWW..WWW..',
    '..OWW..WWO..',
    '..OOOOOOOO..',
    '.OLLLLLLLLO.',
    '.OLEELLEEO..',
    '.OLEPLLPEO..',
    '.OLLLLLLLLO.',
    '.OLCLLLLCLO.',
    '.OBDDBDDBO..',
    '..OO.OO.O...',
  ],
  // 2 — "long-ears": tall ears, two eyes, squat body.
  [
    '.A........A.',
    '.A........A.',
    '.AO......OA.',
    '.AOO....OOA.',
    '..OOOOOOOO..',
    '.OLLLLLLLLO.',
    '.OLEELLEEO..',
    '.OLEPLLPEO..',
    '.OLLLLLLLLO.',
    '.OLCLLLLCLO.',
    '.OBBDDDBBO..',
    '..OO..OO....',
  ],
  // 3 — "antennae": bulb-tipped antennae, two eyes, tiny feet.
  [
    '..A......A..',
    '...A....A...',
    '...OO..OO...',
    '..OOOOOOOO..',
    '.OLLLLLLLLO.',
    '.OLEELLEEO..',
    '.OLEPLLPEO..',
    '.OLLLLLLLLO.',
    '.OLCLLLLCLO.',
    '.OBDLBBLDBO.',
    '..OBBBBBBO..',
    '...OO.OO....',
  ],
]

/**
 * Resolve a template into coloured cells.
 *
 * `sleepy` closes the eyes (the white eye cells become a dark lash line) and
 * drops the lit highlight, which is what makes a retired mascot look asleep
 * rather than merely dimmed. The panel also lowers its opacity to 55%.
 */
export function spriteCells(
  seed: number,
  role: MemberRole,
  options: { state?: MemberState; sleepy?: boolean } = {},
): { x: number; y: number; color: string }[] {
  const n = Math.abs(seed | 0)
  const sleepy = options.sleepy === true || options.state === 'retired' || options.state === 'killed'
  const palette = sleepy ? SLEEPY_PALETTE : paletteFor(n, role)
  const template = SILHOUETTES[n % SILHOUETTES.length] as string[]
  const flip = ((n >> 3) & 1) === 1
  const blink = ((n >> 5) & 1) === 1
  const cells: { x: number; y: number; color: string }[] = []

  for (let y = 0; y < template.length; y += 1) {
    const row = template[y] as string
    for (let x = 0; x < row.length; x += 1) {
      const symbol = row[x] as string
      if (symbol === '.') continue
      let color: string
      switch (symbol) {
        case 'B':
          color = palette.body
          break
        case 'L':
          color = sleepy ? palette.body : palette.light
          break
        case 'D':
          color = palette.dark
          break
        case 'O':
          color = palette.edge
          break
        case 'A':
          color = palette.edge
          break
        case 'W':
          color = palette.wing
          break
        case 'w':
          color = sleepy ? palette.wing : palette.wingLight
          break
        case 'C':
          color = palette.cheek
          break
        case 'E':
          color = sleepy ? palette.dark : palette.eye
          break
        case 'P':
          color = sleepy ? palette.dark : palette.pupil
          break
        default:
          color = palette.body
      }
      // A one-cell "blink" on some seeds: the lower eye row becomes a lash line.
      if (blink && !sleepy && y === 6 && (symbol === 'E' || symbol === 'P')) {
        color = palette.dark
      }
      const px = flip ? 11 - x : x
      cells.push({ x: px, y, color })
    }
  }
  return cells
}

export interface AvatarOptions {
  /** Member state — `retired` / `killed` render the sleepy variant. */
  state?: MemberState
  /** Force the sleepy variant regardless of state. */
  sleepy?: boolean
  /** Accessible label; defaults to a generic description. */
  title?: string
  /** Extra style merged onto the <svg>. */
  style?: CSSProperties
}

const SVG_BASE: CSSProperties = {
  display: 'block',
  shapeRendering: 'crispEdges',
  overflow: 'visible',
}

/**
 * The pixel sprite as a React element.
 *
 * Signature per CONTRACT §6.6: `avatarSvg(seed, role, size)`. The optional
 * fourth argument is additive (retired dimming), so every existing call site
 * keeps working.
 */
export function avatarSvg(
  seed: number,
  role: MemberRole,
  size: number,
  options: AvatarOptions = {},
): ReactElement {
  const cells = spriteCells(seed, role, options)
  const px = Math.max(8, Math.round(size))
  const label = options.title ?? `${role} avatar`
  return h(
    'svg',
    {
      width: px,
      height: px,
      viewBox: '0 0 12 12',
      shapeRendering: 'crispEdges',
      role: 'img',
      'aria-label': label,
      style: { ...SVG_BASE, ...options.style },
      focusable: 'false',
    },
    cells.map((cell, index) =>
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

/**
 * The same sprite as a standalone SVG string.
 *
 * Used by contact-sheet tooling and by anything that needs to serialise the
 * art (docs, tests). Kept in sync with `avatarSvg` by construction: both read
 * `spriteCells`.
 */
export function avatarMarkup(
  seed: number,
  role: MemberRole,
  size: number,
  options: AvatarOptions = {},
): string {
  const cells = spriteCells(seed, role, options)
  const px = Math.max(8, Math.round(size))
  const rects = cells
    .map((cell) => `<rect x="${cell.x}" y="${cell.y}" width="1" height="1" fill="${cell.color}"/>`)
    .join('')
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 12 12" ` +
    `shape-rendering="crispEdges" role="img" aria-label="${options.title ?? `${role} avatar`}">${rects}</svg>`
  )
}

/** Convenience for panels: a member-shaped call that also applies the state. */
export function avatarFor(
  member: { seed?: number; name: string; role: MemberRole; state?: MemberState },
  size: number,
  options: AvatarOptions = {},
): ReactElement {
  const seed = typeof member.seed === 'number' && member.seed > 0 ? member.seed : seedOf(member.name)
  return avatarSvg(seed, member.role, size, { ...options, state: options.state ?? member.state })
}
