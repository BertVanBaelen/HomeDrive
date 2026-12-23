import { api, ApiError, type Details, type Node, type SortKey } from './api'
import type { Navigation } from './router'

const duration = 420
const easing = 'cubic-bezier(0.2, 0.8, 0.2, 1)'

export function reducedMotion(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
}

interface FolderView {
  details: Details
  items: Node[]
  request: number
}

interface FolderDenial {
  request: number
  error: ApiError
}

const cacheKey = (folderId: string, key: SortKey, desc: boolean) => `${folderId}:${key}:${desc}`
let session: {
  id: string
  request: number
  views: Map<string, FolderView>
  denials: Map<string, FolderDenial>
  changes: Map<string, FolderView>
  listeners: Set<() => void>
} | null = null

export function setFolderSession(id: string | null) {
  if (id === (session?.id ?? null)) return
  session = id === null ? null : { id, request: 0, views: new Map(), denials: new Map(), changes: new Map(), listeners: new Set() }
  transitions = new WeakMap()
}

export function getFolderDenial(folderId: string): FolderDenial | undefined {
  return session?.denials.get(folderId)
}

// The last view in which the rights differed from an earlier one: that
// earlier one is outdated, also where it is on screen.
export function getFolderChange(folderId: string): FolderView | undefined {
  return session?.changes.get(folderId)
}

export function subscribeFolderAccess(listener: () => void) {
  const listeners = session?.listeners
  listeners?.add(listener)
  return () => { listeners?.delete(listener) }
}

export function takePrefetched(folderId: string, key: SortKey, desc: boolean): FolderView | null {
  const k = cacheKey(folderId, key, desc)
  const views = session?.views
  const view = views?.get(k)
  if (!views || !view) return null
  views.delete(k)
  views.set(k, view)
  return view
}

function folderDenied(err: unknown): err is ApiError {
  return err instanceof ApiError && (err.status === 401 || err.status === 403 || err.status === 404)
}

function nodeAccessChanged(before: Node, after: Node) {
  return !!before.canChange !== !!after.canChange || !!before.canEdit !== !!after.canEdit || before.editor !== after.editor
}

export async function loadFolderView(folderId: string, key: SortKey, desc: boolean, isCurrent: () => boolean): Promise<FolderView> {
  const owner = session
  const isSessionCurrent = () => session === owner
  const request = owner ? ++owner.request : 0
  // A sibling can fail first; its rejection must not hide an eventual denial.
  const check = <T>(pending: Promise<T>) => pending.catch((error: unknown) => {
    if (owner && session === owner && folderDenied(error) && request > (owner.denials.get(folderId)?.request ?? 0)) {
      owner.denials.set(folderId, { request, error })
      for (const [k, view] of owner.views) {
        if (k.startsWith(`${folderId}:`) && view.request <= request) owner.views.delete(k)
      }
      owner.listeners.forEach((listener) => listener())
    }
    throw error
  })
  const [details, items] = await Promise.all([
    check(api.node(folderId, isSessionCurrent)), check(api.children(folderId, key, desc, isSessionCurrent)),
  ])
  const denial = owner?.denials.get(folderId)
  if (denial && denial.request > request) throw denial.error
  const view = { details, items, request }
  if (owner && session === owner) {
    const k = cacheKey(folderId, key, desc)
    const views = owner.views
    const siblings = [...views].filter(([key]) => key.startsWith(`${folderId}:`))
    const byId = new Map(items.map((item) => [item.id, item]))
    let changed = false
    let superseded = false
    for (const [key, cached] of siblings) {
      const before = cached.details
      const differs = before.drive.role !== details.drive.role || !!before.drive.canShare !== !!details.drive.canShare ||
        nodeAccessChanged(before.node, details.node) || cached.items.some((item) => {
          const current = byId.get(item.id)
          return current !== undefined && nodeAccessChanged(item, current)
        })
      if (cached.request < request) changed ||= differs
      else superseded ||= differs || key === k
    }
    if (changed) {
      for (const [key, cached] of siblings) if (cached.request < request) views.delete(key)
      if (request > (owner.changes.get(folderId)?.request ?? 0)) owner.changes.set(folderId, view)
      owner.listeners.forEach((listener) => listener())
    }
    if (!superseded && isCurrent()) {
      views.delete(k)
      views.set(k, view)
      if (views.size > 10) views.delete(views.keys().next().value!)
    }
  }
  return view
}

type Ancestor = { href?: string; id?: string }

// A skipped breadcrumb returns into the first folder on that branch, not
// into a grandchild that the destination does not list.
export function returnFolder(nav: Navigation, folderId: string, parents: Ancestor[]): string | null {
  if (nav.kind !== 'up' && nav.kind !== 'back') return null
  const path = nav.to.split('?', 1)[0]
  const i = parents.findIndex((p) => p.href?.split('?', 1)[0] === path || (!!p.id && path === `/f/${p.id}`))
  return i >= 0 ? parents[i + 1]?.id ?? folderId : null
}

type Snapshot = { rect: DOMRect; clone: HTMLElement }
type Transition =
  | { kind: 'grid-in'; rect: DOMRect; minis: Map<string, DOMRect> }
  | { kind: 'grid-out'; target: string; cards: Snapshot[] }
  | { kind: 'list-in'; rect?: DOMRect }
  | { kind: 'list-out'; target: string; rect?: DOMRect }

let transitions = new WeakMap<Navigation, Transition>()

function visible(el?: HTMLElement | null): DOMRect | undefined {
  if (!el) return
  const r = el.getBoundingClientRect()
  const clip = el.closest('.table')?.getBoundingClientRect()
  const app = el.closest('.app')
  const header = app?.querySelector('.app-header')?.getBoundingClientRect()
  const tabs = app?.querySelector('.tabbar')?.getBoundingClientRect()
  const left = Math.max(r.left, 0, clip?.left ?? 0)
  const right = Math.min(r.right, window.innerWidth, clip?.right ?? Infinity)
  const top = Math.max(r.top, 0, header?.bottom ?? 0, clip?.top ?? 0)
  const bottom = Math.min(r.bottom, window.innerHeight, tabs?.height ? tabs.top : Infinity, clip?.bottom ?? Infinity)
  if (right > left && bottom > top) return r
}

const inWideList = () => window.matchMedia('(min-width: 1100px)').matches
const item = (root: HTMLElement, scope: string, id: string) =>
  root.querySelector<HTMLElement>(`${scope} [data-node="${CSS.escape(id)}"]`)
const label = (el?: HTMLElement | null) => el?.querySelector<HTMLElement>('[data-motion-name]')

export function captureFolderEntry(nav: Navigation, root: HTMLElement, folderId: string) {
  if (reducedMotion() || (nav.kind !== 'push' && nav.kind !== 'forward')) return
  const thumb = item(root, '.grid', folderId)?.querySelector<HTMLElement>('[data-thumb]')
  const rect = visible(thumb)
  if (rect && thumb) {
    const minis = new Map<string, DOMRect>()
    for (const mini of thumb.querySelectorAll<HTMLElement>('[data-mini]')) {
      const bounds = visible(mini)
      if (bounds) minis.set(mini.dataset.mini!, bounds)
    }
    transitions.set(nav, { kind: 'grid-in', rect, minis })
  } else {
    const row = item(root, '.table', folderId)
    if (row) transitions.set(nav, { kind: 'list-in', rect: inWideList() ? visible(label(row)) : undefined })
  }
}

export function captureFolderReturn(nav: Navigation, folderId: string, parents: Ancestor[], files: HTMLElement) {
  const target = returnFolder(nav, folderId, parents)
  if (!target || reducedMotion()) return
  if (files.querySelector('.list-wrap')) {
    const rail = files.querySelector<HTMLElement>(`.rail [data-rail-id="${CSS.escape(target)}"]`)
    transitions.set(nav, { kind: 'list-out', target, rect: inWideList() ? visible(label(rail)) : undefined })
  } else {
    const cards: Snapshot[] = []
    for (const card of files.querySelectorAll<HTMLElement>('.grid [data-node]')) {
      const rect = visible(card)
      if (rect) cards.push({ rect, clone: card.cloneNode(true) as HTMLElement })
    }
    transitions.set(nav, { kind: 'grid-out', target, cards })
  }
}

function play(el: HTMLElement, frames: Keyframe[], ms = duration, fill: FillMode = 'backwards') {
  return el.animate(frames, { duration: ms, easing, fill })
}

export function fadeIn(el: HTMLElement) {
  if (!reducedMotion() && typeof el.animate === 'function') return play(el, [{ opacity: 0 }, { opacity: 1 }], 220)
}

function transformTo(from: DOMRect, to: DOMRect) {
  return `translate(${to.left - from.left}px, ${to.top - from.top}px) scale(${to.width / from.width}, ${to.height / from.height})`
}

function moveName(el: HTMLElement, from: DOMRect, to: DOMRect) {
  return play(el, [{ transform: `translate(${from.left - to.left}px, ${from.top - to.top}px)` }, { transform: 'none' }])
}

export function playFolderMotion(nav: Navigation | null, files: HTMLElement) {
  if (!nav || reducedMotion() || typeof files.animate !== 'function') return
  const motion = transitions.get(nav)
  if (!motion) return
  transitions.delete(nav)
  files.classList.add('folder-motion')
  if (motion.kind === 'grid-in' && files.querySelector('.grid')) {
    zoomIn(motion, files)
  } else if (motion.kind === 'grid-out' && files.querySelector('.grid')) {
    const card = item(files, '.grid', motion.target)
    const rect = visible(card)
    if (rect && card) zoomOut(files, card, rect, motion.cards)
    else fadeIn(files)
  } else if (motion.kind === 'list-in' && inWideList() && motion.rect) {
    const name = label(files.querySelector<HTMLElement>('.rail [aria-current="page"]'))
    const to = visible(name)
    const body = files.querySelector<HTMLElement>('.list-wrap > :is(.table, .empty)')
    if (to && name) {
      moveName(name, motion.rect, to)
      if (body) play(body, [{ transform: 'translateX(40px)', opacity: 0 }, { transform: 'none', opacity: 1 }])
    } else fadeIn(files)
  } else if (motion.kind === 'list-out' && inWideList() && motion.rect) {
    const name = label(item(files, '.table', motion.target))
    const to = visible(name)
    if (name && to) {
      const table = name.closest<HTMLElement>('.table')!
      table.classList.add('table--motion-overflow')
      const reset = () => table.classList.remove('table--motion-overflow')
      void moveName(name, motion.rect, to).finished.then(reset, reset)
      const target = name.closest('.row')
      for (const row of table.querySelectorAll<HTMLElement>('.row')) if (row !== target && visible(row)) fadeIn(row)
    } else fadeIn(files)
  } else fadeIn(files)
}

function place(el: HTMLElement, rect: DOMRect) {
  Object.assign(el.style, {
    left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px`,
  })
}

function zoomIn({ rect, minis }: Extract<Transition, { kind: 'grid-in' }>, files: HTMLElement) {
  const area = files.getBoundingClientRect()
  const ghost = document.createElement('div')
  ghost.className = 'zoom-ghost'
  ghost.setAttribute('aria-hidden', 'true')
  place(ghost, rect)
  files.append(ghost)
  const target = new DOMRect(area.left, area.top, area.width, Math.max(1, Math.min(area.height, window.innerHeight - area.top)))
  discard(ghost, play(ghost, [
    { transform: 'none', opacity: 0.9 }, { transform: transformTo(rect, target), opacity: 0 },
  ]))

  for (const card of files.querySelectorAll<HTMLElement>('.grid [data-node]')) {
    const to = visible(card)
    if (!to) continue
    const from = minis.get(card.dataset.node!) ?? new DOMRect(
      rect.left + rect.width / 2 - to.width * 0.15, rect.top + rect.height / 2 - to.height * 0.15,
      to.width * 0.3, to.height * 0.3,
    )
    play(card, [
      { transformOrigin: '0 0', transform: transformTo(to, from), opacity: 0.25 },
      { transformOrigin: '0 0', transform: 'none', opacity: 1 },
    ])
  }
}

function discard(el: HTMLElement, animation: Animation) {
  void animation.finished.then(() => el.remove(), () => el.remove())
}

function zoomOut(files: HTMLElement, target: HTMLElement, rect: DOMRect, cards: Snapshot[]) {
  const cx = rect.left + rect.width / 2
  const cy = rect.top + rect.height / 2
  for (const { rect: from, clone } of cards) {
    clone.classList.add('folder-motion-card')
    clone.inert = true
    clone.setAttribute('aria-hidden', 'true')
    place(clone, from)
    files.append(clone)
    discard(clone, play(clone, [
      { transform: 'none', opacity: 1 },
      { transform: `translate(${cx - from.left - from.width / 2}px, ${cy - from.top - from.height / 2}px) scale(0.12)`, opacity: 0 },
    ]))
  }
  for (const card of files.querySelectorAll<HTMLElement>('.grid [data-node]')) {
    if (card === target) play(card, [{ transform: 'scale(1.6)', opacity: 0 }, { transform: 'none', opacity: 1 }])
    else if (visible(card)) fadeIn(card)
  }
}

function thumbnail(id: string) {
  return visible(document.querySelector<HTMLElement>(`.grid [data-node="${CSS.escape(id)}"] [data-thumb]`))
}

function flipViewer(root: HTMLElement, id: string, closing: boolean): Animation | undefined {
  const thumb = thumbnail(id)
  const content = root.querySelector<HTMLElement>('.viewer__content')
  if (!thumb || !content) return
  const current = root.classList.contains('viewer--flip') ? getComputedStyle(content).transform : 'none'
  root.classList.add('viewer--flip')
  for (const animation of content.getAnimations()) animation.cancel()
  const frame = content.getBoundingClientRect()
  if (!frame.width || !frame.height) return
  const image = content.querySelector<HTMLImageElement>('.zoom-stage__content > img')
  const media = image?.naturalWidth ? image.getBoundingClientRect() : frame
  const sx = thumb.width / media.width
  const sy = thumb.height / media.height
  // Apply FLIP to the wrapper so the picture's own pan and scale stay intact.
  const x = thumb.left - frame.left - (media.left - frame.left) * sx
  const y = thumb.top - frame.top - (media.top - frame.top) * sy
  const frames = [
    { transformOrigin: '0 0', transform: `translate(${x}px, ${y}px) scale(${sx}, ${sy})`, opacity: 0.65 },
    { transformOrigin: '0 0', transform: closing ? current : 'none', opacity: 1 },
  ]
  return play(content, closing ? frames.reverse() : frames, duration, closing ? 'both' : 'backwards')
}

export function openViewerMotion(root: HTMLElement | null, id: string) {
  if (!root || reducedMotion() || typeof root.animate !== 'function') return
  const animation = flipViewer(root, id, false)
  return () => animation?.cancel()
}

export function closeMotion(root: HTMLElement | null, done: () => void, exit?: string | { thumbnailId: string }) {
  if (!root || reducedMotion() || typeof root.animate !== 'function') return done()
  if (root.inert) return
  root.inert = true
  const flip = typeof exit === 'object' && flipViewer(root, exit.thumbnailId, true)
  const slide = typeof exit === 'string'
  const animation = play(root, [
    { opacity: 1 }, { opacity: 0, ...(slide ? { transform: exit } : {}) },
  ], flip || slide ? duration : 220, 'both')
  const finish = () => { if (root.isConnected) done() }
  void animation.finished.then(finish, finish)
}
