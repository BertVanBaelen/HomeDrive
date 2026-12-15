import { useEffect, useRef, useSyncExternalStore } from 'react'

// A tiny history router: the app only has a handful of routes.
//
//   /             My Files (top of the personal drive)
//   /d/<id>       the top of a shared drive
//   /shared       Shared with me (on a phone also the shared drives)
//   /family       v1's family drive: goes to the first shared drive
//   /f/<id>       a folder on any drive
//   /s/<token>    a public link's page, for visitors
//   /recent, /starred, /trash, /search?q=…
//   /storage (/backup, the admins' page in v1, goes there)
//   /account and /users (admins)
//   /login, /login/homeassistant (add-on option), /setup, /recover, /welcome, /save

const listeners = new Set<() => void>()
const installed = window.matchMedia('(display-mode: standalone)').matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true

type EntryKind = 'page' | 'layer' | 'root' | 'guard'

interface Hd {
  doc: string
  i: number
  kind: EntryKind
  from: string
  token?: string
}

type Entry = Pick<Hd, 'kind' | 'token'> & { path: string }
interface Trail {
  doc: string
  entries: Record<string, Entry>
}

const trailKey = 'hd.trail'
const trailSpan = 200
const activeLayers = new Map<string, { hd: Hd; close: () => void }>()

function randomId(): string {
  return Math.random().toString(36).slice(2) + Date.now().toString(36)
}

function hdState(): Hd | null {
  const hd = (history.state as { hd?: Hd } | null)?.hd
  return hd && typeof hd.doc === 'string' && Number.isSafeInteger(hd.i) && hd.i >= 0 &&
    ['page', 'layer', 'root', 'guard'].includes(hd.kind) ? hd : null
}

function readTrail(): Trail | null {
  try {
    const t = JSON.parse(sessionStorage.getItem(trailKey) ?? 'null')
    return t && typeof t.doc === 'string' && t.entries && typeof t.entries === 'object' ? t : null
  } catch {
    return null
  }
}

// The trail is tied to a branch of session history, not to a React mount or
// document load. Keep it in memory too, in case sessionStorage is disabled.
let trail = readTrail()

function record(hd: Hd, push: boolean) {
  const entries = trail?.doc === hd.doc ? trail.entries : {}
  entries[hd.i] = { path: here(), kind: hd.kind, token: hd.token }
  for (const k of Object.keys(entries)) {
    const n = Number(k)
    // The installed Home entry is also relevant after a long folder trail.
    if ((push && n > hd.i) || (n < hd.i - trailSpan && entries[k].kind !== 'guard')) delete entries[k]
  }
  trail = { doc: hd.doc, entries }
  try {
    sessionStorage.setItem(trailKey, JSON.stringify(trail))
  } catch {
    // Storage is optional; it is only needed across reloads.
  }
}

function here(): string {
  return location.pathname + location.search
}

function write(kind: EntryKind, path: string, replace: boolean, token?: string): Hd {
  const cur = hdState()
  const hd: Hd = { doc: cur?.doc ?? randomId(), i: cur ? cur.i + (replace ? 0 : 1) : 0, kind, from: here(), token }
  if (replace) history.replaceState({ ...history.state, hd }, '', path)
  else history.pushState({ hd }, '', path)
  record(hd, !replace)
  return hd
}

function current(): Hd {
  return hdState() ?? write('page', location.href, true)
}

type NavigationKind = 'push' | 'replace' | 'up' | 'tab' | 'back' | 'forward' | 'pop'
export type Navigation = Readonly<{ from: string; to: string; kind: NavigationKind }>
let navigation: Navigation | null = null
const motionListeners = new Set<(navigation: Navigation) => void>()

// Observe completed page changes; overlays and the guard do not change pages.
export function getNavigation(): Navigation | null {
  return navigation
}

export function useNavigation(): Navigation | null {
  return useSyncExternalStore(subscribe, getNavigation)
}

// The address has changed, but listeners have not replaced the outgoing DOM.
export function beforeNavigation(fn: (navigation: Navigation) => void) {
  motionListeners.add(fn)
  return () => { motionListeners.delete(fn) }
}

let guardTimer: number | undefined
let homeGuard = { visible: false, stay }

function setGuard(visible: boolean) {
  window.clearTimeout(guardTimer)
  guardTimer = visible ? window.setTimeout(stay, 4000) : undefined
  if (homeGuard.visible !== visible) homeGuard = { visible, stay }
}

function stay() {
  if (!homeGuard.visible || hdState()?.kind !== 'root') return
  write('guard', '/', false)
  setGuard(false)
  publish('push')
}

export function getHomeGuard(): { visible: boolean; stay: () => void } {
  return homeGuard
}

export function useHomeGuard(): { visible: boolean; stay: () => void } {
  return useSyncExternalStore(subscribe, getHomeGuard)
}

let observed = { path: here(), hd: hdState() }
type Intent = { kind: NavigationKind; push?: string }
let pending: { doc: string; i: number; intent?: Intent } | undefined
const deferredLayers = new Set<() => void>()

function travel(cur: Hd, i: number, intent?: Intent) {
  pending = { doc: cur.doc, i, intent }
  history.go(i - cur.i)
}

function publish(kind: NavigationKind) {
  const from = observed.path
  const path = here()
  const hd = hdState()
  observed = { path, hd }
  if (from !== path) {
    navigation = { from, to: path, kind }
    for (const fn of motionListeners) fn(navigation)
  }
  const closed = [...activeLayers.entries()].reverse().filter(([, layer]) =>
    from !== path || layer.hd.doc !== hd?.doc || layer.hd.i > hd.i ||
    (layer.hd.i === hd.i && layer.hd.token !== hd.token))
  for (const [token] of closed) activeLayers.delete(token)
  listeners.forEach((fn) => fn())
  for (const [, layer] of closed) layer.close()
}

function known(cur: Hd): Trail['entries'] {
  return trail?.doc === cur.doc ? trail.entries : {}
}

function isActive(token?: string): boolean {
  return !!token && activeLayers.has(token)
}

// Skip orphan layers toward a known destination. At the end of the trail
// (or on reload), fall back to the underlying entry for the same page.
function restoreEntry(cur: Hd, direction = 0, intent?: Intent): boolean {
  // A completed auth redirect can leave a Forward slot for Home. It
  // should not make Back land on Home twice before showing the guard.
  if (installed && cur.kind === 'page' && here() === '/') {
    const home = homeIndex(cur)
    if (home !== undefined && home < cur.i) {
      travel(cur, home, intent)
      return true
    }
  }
  if (cur.kind !== 'layer' || isActive(cur.token)) return false
  const entries = known(cur)
  function destination(step: number, path?: string) {
    for (let i = cur.i + step; entries[i] && (path === undefined || entries[i].path === path); i += step) {
      if (entries[i].kind !== 'layer' || isActive(entries[i].token)) return i
    }
  }
  const i = (direction ? destination(direction) : undefined) ?? destination(-1, here())
  if (i !== undefined) {
    travel(cur, i, intent)
    return true
  }
  write('page', location.href, true)
  return false
}

window.addEventListener('popstate', () => {
  const target = hdState()
  const from = observed.hd
  const intent = target && target.doc === pending?.doc && target.i === pending.i ? pending.intent : undefined
  const offset = from && target && from.doc === target.doc ? target.i - from.i : 0
  pending = undefined
  if (target && restoreEntry(target, Math.sign(offset), intent)) return
  setGuard(installed && offset < 0 && from?.kind === 'guard' && target?.kind === 'root')
  if (intent?.push) write('page', intent.push, false)
  publish(intent?.kind ?? (offset < 0 ? 'back' : offset > 0 ? 'forward' : 'pop'))
  for (const register of deferredLayers) {
    if (pending) break
    deferredLayers.delete(register)
    register()
  }
})

const launch = hdState()
if (!launch && installed) {
  const address = location.href
  const atHome = here() === '/'
  write('root', '/', true)
  write('guard', atHome ? address : '/', false)
  if (!atHome) write('page', address, false)
} else if (installed && launch?.kind === 'root') {
  write('guard', '/', false)
} else if (launch) {
  if (!known(launch)[launch.i]) record(launch, false)
  restoreEntry(launch)
} else current()
observed = { path: here(), hd: hdState() }

function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

// usePath is the current path with its query string.
export function usePath(): string {
  return useSyncExternalStore(subscribe, () => observed.path)
}

function openPage(path: string, replace: boolean, kind: NavigationKind) {
  if (pending || path === here()) return
  if (homeGuard.visible) stay()
  const cur = current()
  const overwrite = replace || cur.kind === 'layer'
  const next = write(overwrite && cur.kind === 'guard' ? 'guard' : 'page', path, overwrite)
  if (installed && replace && path === '/' && kind === 'replace') {
    // Replace the expired auth address as well as landing on the armed Home.
    const home = homeIndex(next)
    if (home !== undefined && home < next.i) return travel(next, home, { kind })
  }
  publish(kind)
}

export function navigate(path: string, replace = false) {
  openPage(path, replace, replace ? 'replace' : 'push')
}

function pageBehind(cur: Hd, matches: (path: string) => boolean): number | undefined {
  const entries = known(cur)
  for (let i = cur.i - 1; entries[i]; i--) {
    const entry = entries[i]
    if (entry.kind !== 'layer' && entry.kind !== 'root' && matches(entry.path)) return i
  }
}

function homeIndex(cur: Hd): number | undefined {
  const entries = known(cur)
  return Object.keys(entries).map(Number).find((i) => i <= cur.i && entries[i].kind === 'guard')
}

// An ancestor can be more than one Back away (breadcrumbs and the rail).
export function goUp(target: string) {
  if (pending) return
  const path = target.split('?', 1)[0]
  const route = parseRoute(target)
  // Signed-in folders are identified by pathname; a public link can encode its folder in the query.
  const pathnameOnly = path === '/' || route.name === 'drive' || route.name === 'shared' ||
    (route.name === 'files' && route.folderId !== null)
  const matches = (entry: string) => pathnameOnly ? entry.split('?', 1)[0] === path : entry === target
  if (matches(here())) return
  const cur = current()
  const i = pageBehind(cur, matches)
  if (i !== undefined) travel(cur, i, { kind: 'up' })
  else openPage(target, true, 'up')
}

// Installed tabs share one branch off Home. In ordinary tabs, Save can
// still return to its previous Home while section links stay native.
export function goTop(path = '/') {
  if (pending) return
  if (homeGuard.visible) stay()
  if (path === here()) return
  const cur = current()
  if (installed) {
    const home = homeIndex(cur)
    if (home !== undefined && home < cur.i) return travel(cur, home, { kind: 'tab', push: path === '/' ? undefined : path })
    openPage(path, home === undefined || path === '/', 'tab')
  } else {
    const i = pageBehind(cur, (entry) => entry === path)
    if (i !== undefined) travel(cur, i, { kind: 'tab' })
    else openPage(path, true, 'tab')
  }
}

export function navigateTab(path: string) {
  if (installed) goTop(path)
  else openPage(path, false, 'tab')
}

export function openBackLayer(close: () => void): () => void {
  const token = randomId()
  function register() {
    const cur = current()
    const hd = write('layer', location.href, cur.kind === 'layer' && !isActive(cur.token), token)
    activeLayers.set(token, { hd, close })
    observed.hd = hd
  }
  // Do not let an already scheduled traversal consume this layer.
  if (pending) deferredLayers.add(register)
  else register()
  return () => {
    if (deferredLayers.delete(register)) return
    activeLayers.delete(token)
    // Let another surface (or StrictMode's remount) reuse this entry
    // before scheduling an asynchronous Back.
    queueMicrotask(() => {
      const top = hdState()
      if (pending || top?.token !== token) return
      if (!restoreEntry(top)) publish('pop')
    })
  }
}

// Changing key reinstates a layer when Back could not close its surface.
export function useBackLayer(open: boolean, close: () => void, key = 0) {
  const ref = useRef(close)
  ref.current = close
  useEffect(() => open ? openBackLayer(() => ref.current()) : undefined, [open, key])
}

export function closeBackLayer(close: () => void) {
  if (pending) return
  const hd = hdState()
  if (hd?.kind === 'layer' && isActive(hd.token)) travel(hd, hd.i - 1)
  else close()
}

export type ListName = 'recent' | 'starred' | 'search'

export type Route =
  | { name: 'files'; folderId: string | null }
  | { name: 'drive'; driveId: string }
  | { name: 'shared' }
  | { name: 'family' }
  | { name: 'list'; list: ListName; q: string }
  | { name: 'trash' }
  | { name: 'storage' }
  | { name: 'account' }
  | { name: 'users' }
  | { name: 'backup' }
  | { name: 'login' }
  | { name: 'homeassistantLogin' }
  | { name: 'setup' }
  | { name: 'recover' }
  | { name: 'welcome' }
  | { name: 'save' }
  | { name: 'link'; token: string; nodeId: string | null }

export function parseRoute(full: string): Route {
  const url = new URL(full, location.origin)
  const path = url.pathname
  if (path === '/login/homeassistant') return { name: 'homeassistantLogin' }
  switch (path) {
    case '/login':
    case '/setup':
    case '/recover':
    case '/welcome':
    case '/save':
    case '/trash':
    case '/storage':
    case '/shared':
    case '/family':
    case '/account':
    case '/users':
    case '/backup':
      return { name: path.slice(1) } as Route
    case '/recent':
    case '/starred':
      return { name: 'list', list: path.slice(1) as ListName, q: '' }
    case '/search':
      return { name: 'list', list: 'search', q: url.searchParams.get('q') ?? '' }
  }
  const m = /^\/f\/([0-9a-f-]{36})$/.exec(path)
  if (m) return { name: 'files', folderId: m[1] }
  const d = /^\/d\/([0-9a-f-]{36})$/.exec(path)
  if (d) return { name: 'drive', driveId: d[1] }
  // A folder inside the link is ?n=<id>, so the address stays one link.
  const s = /^\/s\/([A-Za-z0-9_-]{22})$/.exec(path)
  if (s) {
    const n = url.searchParams.get('n')
    return { name: 'link', token: s[1], nodeId: n && /^[0-9a-f-]{36}$/.test(n) ? n : null }
  }
  return { name: 'files', folderId: null }
}

export function folderPath(id: string): string {
  return `/f/${id}`
}

export function drivePath(id: string): string {
  return `/d/${id}`
}

export function linkPath(token: string, nodeId?: string): string {
  return `/s/${token}${nodeId ? `?n=${nodeId}` : ''}`
}
