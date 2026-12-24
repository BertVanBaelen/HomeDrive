// What a user puts on the pages of a PDF, and the math for it. Positions are
// in points on the page as it is shown at 100%: x from the left, y from the
// top, with the page turned the way it is displayed. So zoom never moves
// anything, and toPage turns a position into the page's own coordinates.

export type ItemKind = 'text' | 'date' | 'tick' | 'cross' | 'signature' | 'initials'

export interface Item {
  id: number
  page: number // from 1
  kind: ItemKind
  x: number
  y: number
  w: number
  h: number
  text?: string // text and date
  png?: string // signature and initials: base64
}

export interface Size {
  w: number
  h: number
}

// PageBox is how pdf.js shows a page: the visible part of it (in the page's
// coordinates), how far it is turned clockwise, and the size of its unit.
export interface PageBox {
  view: number[] // x0, y0, x1, y1
  rotate: number
  unit: number
}

export function shownSize({ view: [x0, y0, x1, y1], rotate, unit }: PageBox): Size {
  const w = (x1 - x0) * unit
  const h = (y1 - y0) * unit
  return rotate % 180 ? { w: h, h: w } : { w, h }
}

export function toPage({ view: [x0, y0, x1, y1], rotate, unit }: PageBox, x: number, y: number): { x: number; y: number } {
  x /= unit
  y /= unit
  switch (((rotate % 360) + 360) % 360) {
    case 90:
      return { x: x0 + y, y: y0 + x }
    case 180:
      return { x: x1 - x, y: y0 + y }
    case 270:
      return { x: x1 - y, y: y1 - x }
  }
  return { x: x0 + x, y: y1 - y }
}

// A line of text is this many times its font size high, and its baseline
// this far down: what the browser does with Inter at line-height 1.2.
export const lineHeight = 1.2
export const baseline = 0.964
export const textSize = 12

export const isText = (it: Pick<Item, 'kind'>) => it.kind === 'text' || it.kind === 'date'
const lines = (text = '') => text.split('\n')
export const fontSize = (it: Item) => it.h / lines(it.text).length / lineHeight

// autoSize is the font size of a form field that leaves it to the app.
export const autoSize = (multiline: boolean, height: number) => (multiline ? 12 : Math.min(12, height * 0.7))

// Measure gives the width of one line of text at a font size of 1.
export type Measure = (line: string) => number

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(Math.max(min, max), n))
const inside = <T extends Item>(it: T, page: Size): T => ({ ...it, x: clamp(it.x, 0, page.w - it.w), y: clamp(it.y, 0, page.h - it.h) })

// withText changes a text and gives it the room it needs, at the same size.
export function withText(it: Item, text: string, measure: Measure, page: Size, size = fontSize(it)): Item {
  const w = Math.max(size / 2, ...lines(text).map((l) => measure(l) * size))
  return inside({ ...it, text, w, h: lines(text).length * lineHeight * size }, page)
}

// sizeOf is how big something is when it is placed.
export function sizeOf(kind: ItemKind, page: Size, picture?: Size): Size {
  if (!picture) return { w: 16, h: 16 }
  const [w, h] = kind === 'initials' ? [70, 28] : [160, 56]
  const s = Math.min(Math.min(w, page.w / 2) / picture.w, h / picture.h)
  return { w: picture.w * s, h: picture.h * s }
}

// placeAt puts an item around the point tapped; text starts there.
export function placeAt(it: Item, at: { x: number; y: number }, page: Size): Item {
  return inside({ ...it, x: isText(it) ? at.x : at.x - it.w / 2, y: at.y - it.h / 2 }, page)
}

export const moveBy = (it: Item, dx: number, dy: number, page: Size) => inside({ ...it, x: it.x + dx, y: it.y + dy }, page)

// scaleBy resizes from the top left corner, in proportion: not under 6
// points high (per line), and not off the page.
export function scaleBy(it: Item, factor: number, page: Size): Item {
  const min = (6 * lines(it.text).length) / it.h
  const f = clamp(factor, Math.min(1, min), Math.min((page.w - it.x) / it.w, (page.h - it.y) / it.h))
  return { ...it, w: it.w * f, h: it.h * f }
}

// The date is today's, the way the app's language writes it.
export const dateText = (locale: string, now = new Date()) =>
  now.toLocaleDateString(locale === 'nl' ? 'nl-BE' : 'en-US', { day: '2-digit', month: '2-digit', year: 'numeric' })

// ✓ and ✗ as lines in a square of 24.
export const marks: Record<'tick' | 'cross', [number, number][][]> = {
  tick: [[[4, 13], [9.5, 18.5], [20, 6]]],
  cross: [[[5, 5], [19, 19]], [[19, 5], [5, 19]]],
}
export const markWidth = 2.75

// History is the work with undo and redo. Changes with the same key, one
// after the other, are one step: the letters typed into a field.
export interface History<T> {
  past: T[]
  now: T
  future: T[]
  key?: string
}

export const begin = <T>(now: T): History<T> => ({ past: [], now, future: [] })

export function change<T>(h: History<T>, now: T, key?: string): History<T> {
  return { past: key && key === h.key ? h.past : [...h.past, h.now], now, future: [], key }
}

export function undo<T>(h: History<T>): History<T> {
  return h.past.length ? { past: h.past.slice(0, -1), now: h.past.at(-1)!, future: [h.now, ...h.future] } : h
}

export function redo<T>(h: History<T>): History<T> {
  return h.future.length ? { past: [...h.past, h.now], now: h.future[0], future: h.future.slice(1) } : h
}
