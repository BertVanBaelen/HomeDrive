import assert from 'node:assert/strict'
import { test } from 'node:test'

class Clock {
  now = 0
  nextId = 0
  tasks = new Map<number, { at: number; run: () => void }>()
  set = (run: () => void, ms = 0) => {
    const id = ++this.nextId
    this.tasks.set(id, { at: this.now + ms, run })
    return id
  }
  clear = (id: number) => { this.tasks.delete(id) }

  async advance(ms = 0) {
    const until = this.now + ms
    for (;;) {
      await Promise.resolve()
      const next = [...this.tasks].sort((a, b) => a[1].at - b[1].at)[0]
      if (!next || next[1].at > until) break
      const [id, { at, run }] = next
      this.tasks.delete(id)
      this.now = at
      run()
    }
    this.now = until
  }
}

let load = 0

function browser(initial: string, mode: 'standalone' | 'ios' | 'tab' = 'standalone', traversalDelay = 0) {
  const clock = new Clock()
  const entries = [{ path: '/previous-site', state: null as unknown }, { path: initial, state: null as unknown }]
  const storage = new Map<string, string>()
  let display: EventTarget
  let router: typeof import('../src/router.ts')
  let i = 1
  const url = () => new URL(entries[i].path, 'https://example.test')
  const path = () => url().pathname + url().search
  const history = {
    get state() { return entries[i].state },
    get length() { return entries.length },
    replaceState(state: unknown, _: string, target = entries[i].path) {
      entries[i] = { path: target, state: structuredClone(state) }
    },
    pushState(state: unknown, _: string, target = entries[i].path) {
      entries.splice(++i, Infinity, { path: target, state: structuredClone(state) })
    },
    go(delta: number) {
      clock.set(() => {
        if (!entries[i + delta]) return
        i += delta
        display.dispatchEvent(new Event('popstate'))
      }, traversalDelay)
    },
    back() { this.go(-1) },
    forward() { this.go(1) },
  }
  const matchMedia = (query: string) => ({ matches: mode === 'standalone' && query === '(display-mode: standalone)' })
  async function reload() {
    display = Object.assign(new EventTarget(), { matchMedia, setTimeout: clock.set, clearTimeout: clock.clear })
    for (const [name, value] of Object.entries({
      window: display, matchMedia, navigator: { standalone: mode === 'ios' }, history,
      sessionStorage: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) },
      location: { get pathname() { return url().pathname }, get search() { return url().search },
        get hash() { return url().hash }, get href() { return url().href }, get origin() { return url().origin } },
    })) Object.defineProperty(globalThis, name, { configurable: true, value })
    router = await import(`../src/router.ts?load=${++load}`)
  }
  return {
    clock, history, path, reload,
    get router() { return router },
    async back() { history.back(); await clock.advance() },
    async forward() { history.forward(); await clock.advance() },
  }
}

const first = '/f/00000000-0000-0000-0000-000000000001'
const child = '/f/00000000-0000-0000-0000-000000000002'
const link = '/s/ABCDEFGHIJKLMNOPQRSTUV?n=00000000-0000-0000-0000-000000000001'

for (const [name, launch, mode] of [
  ['share', '/save?status=received', 'standalone'],
  ['public link (iOS)', link, 'ios'],
  ['notification', first, 'standalone'],
] as const) {
  test(`installed ${name} launches at its address and backs through guarded Home`, async () => {
    const b = browser(launch, mode)
    await b.reload()
    assert.equal(b.path(), launch)
    await b.back()
    assert.equal(b.path(), '/')
    assert.equal(b.router.getHomeGuard().visible, false)
    b.history.back()
    assert.equal(b.router.getHomeGuard().visible, false, 'the traversal has not fired yet')
    await b.clock.advance()
    assert.equal(b.router.getHomeGuard().visible, true)
    await b.back()
    assert.equal(b.path(), '/previous-site')
  })
}

test('Stay (also used by the outside tap) and 4000 ms rearm Home', async () => {
  const b = browser('/')
  await b.reload()
  await b.back()
  assert.equal(b.router.getHomeGuard().visible, true)
  b.router.getHomeGuard().stay()
  assert.equal(b.router.getHomeGuard().visible, false)
  await b.back()
  await b.clock.advance(3999)
  assert.equal(b.router.getHomeGuard().visible, true)
  await b.clock.advance(1)
  assert.equal(b.router.getHomeGuard().visible, false)
  await b.back()
  assert.equal(b.router.getHomeGuard().visible, true)
})

test('switching installed tabs replaces the Home branch without growing the stack', async () => {
  const b = browser('/save')
  await b.reload()
  for (const path of ['/recent', '/shared', '/starred', '/recent', '/recent']) {
    b.router.goTop(path)
    await b.clock.advance()
    assert.equal(b.path(), path)
    assert.equal(b.history.length, 4)
  }
  await b.back()
  assert.equal(b.path(), '/')
  assert.equal(b.router.getHomeGuard().visible, false)
  await b.back()
  assert.equal(b.router.getHomeGuard().visible, true)
})

test('Save completion returns to the installed Home entry, and Open can navigate from it', async () => {
  const b = browser('/save')
  await b.reload()
  b.router.goTop('/')
  await b.clock.advance()
  assert.equal(b.path(), '/')
  b.router.navigate(first)
  await b.back()
  assert.equal(b.path(), '/')
  await b.back()
  assert.equal(b.router.getHomeGuard().visible, true)
})

test('ordinary tabs keep native Back and sign-up redirects replace their entry', async () => {
  const b = browser('/', 'tab')
  await b.reload()
  b.router.navigate('/welcome')
  b.router.navigate('/recent', true)
  await b.back()
  assert.equal(b.path(), '/')
  await b.forward()
  assert.equal(b.path(), '/recent')
  b.router.navigateTab('/starred')
  await b.back()
  assert.equal(b.path(), '/recent')
  await b.back()
  assert.equal(b.path(), '/')
  await b.back()
  assert.equal(b.path(), '/previous-site')
})

test('installed sign-up replace reaches Home without reopening setup on Back or Forward', async () => {
  const b = browser('/welcome')
  await b.reload()
  b.router.navigate('/', true)
  await b.clock.advance()
  assert.equal(b.path(), '/')
  await b.forward()
  assert.equal(b.path(), '/')
  await b.back()
  assert.equal(b.router.getHomeGuard().visible, true)
})

test('Back closes only the top layer; Keep editing restores the editor over its viewer', async () => {
  const b = browser(first, 'tab')
  await b.reload()
  const closed: string[] = []
  const closeEditor = () => {
    closed.push('editor')
    if (closed.length === 1) {
      b.router.openBackLayer(closeEditor)
      b.router.openBackLayer(() => closed.push('confirmation'))
    }
  }
  b.router.openBackLayer(() => closed.push('viewer'))
  b.router.openBackLayer(closeEditor)
  await b.back()
  assert.deepEqual(closed, ['editor'])
  b.router.closeBackLayer(() => assert.fail('the confirmation has an entry'))
  await b.clock.advance()
  assert.deepEqual(closed, ['editor', 'confirmation'])
  await b.back()
  assert.deepEqual(closed, ['editor', 'confirmation', 'editor'])
  await b.back()
  assert.deepEqual(closed, ['editor', 'confirmation', 'editor', 'viewer'])
  assert.equal(b.path(), first)
})

test('replacing an unmounted layer in the same turn does not close the new layer', async () => {
  const b = browser(first, 'tab')
  await b.reload()
  const closed: string[] = []
  const closeMenu = b.router.openBackLayer(() => assert.fail('menu was already unmounted'))
  closeMenu()
  b.router.openBackLayer(() => closed.push('dialog'))
  await b.clock.advance()
  assert.deepEqual(closed, [])
  await b.back()
  assert.deepEqual(closed, ['dialog'])
  await b.back()
  assert.equal(b.path(), '/previous-site')
})

test('a conflict opened after cleanup queued Back survives that traversal', async () => {
  const b = browser('/save', 'tab', 10)
  await b.reload()
  const removePicker = b.router.openBackLayer(() => assert.fail('the picker is already unmounted'))
  removePicker()
  await b.clock.advance()

  let skipped = false
  b.clock.set(() => { b.router.openBackLayer(() => { skipped = true }) }, 5)
  await b.clock.advance(10)
  assert.equal(skipped, false, 'only a new Back should skip the conflict')
  assert.equal(b.path(), '/save')

  b.history.back()
  await b.clock.advance(10)
  assert.equal(skipped, true)
  assert.equal(b.path(), '/save')
})

test('Back and Forward skip a closed selection between a folder and Account', async () => {
  const b = browser(first, 'tab')
  await b.reload()
  const closed: string[] = []
  b.router.openBackLayer(() => closed.push('selection'))
  b.router.openBackLayer(() => closed.push('avatar'))
  b.router.navigateTab('/account')
  assert.deepEqual(closed, ['avatar', 'selection'])

  await b.back()
  assert.equal(b.path(), first)
  assert.deepEqual(b.router.getNavigation(), { from: '/account', to: first, kind: 'back' })
  await b.forward()
  assert.equal(b.path(), '/account')
  assert.deepEqual(b.router.getNavigation(), { from: first, to: '/account', kind: 'forward' })
  assert.deepEqual(closed, ['avatar', 'selection'])
})

test('Forward ignores a closed editor while its lower viewer remains active', async () => {
  const b = browser(first, 'tab')
  await b.reload()
  const closed: string[] = []
  b.router.openBackLayer(() => closed.push('viewer'))
  b.router.openBackLayer(() => closed.push('editor'))
  await b.back()
  await b.forward()
  assert.deepEqual(closed, ['editor'])
  await b.back()
  assert.deepEqual(closed, ['editor', 'viewer'])
})

test('reload and Forward skip orphan layer entries and keep the real page trail', async () => {
  const b = browser('/')
  await b.reload()
  b.router.navigate(first)
  b.router.openBackLayer(() => assert.fail('a pre-reload overlay is not mounted'))
  b.router.openBackLayer(() => assert.fail('a pre-reload overlay is not mounted'))
  await b.reload()
  await b.clock.advance()
  assert.equal(b.path(), first)
  await b.forward()
  assert.equal(b.path(), first)
  await b.back()
  assert.equal(b.path(), '/')
  await b.back()
  assert.equal(b.router.getHomeGuard().visible, true)
})

test('navigation reports outgoing and target paths for router calls, Back and Forward', async () => {
  const b = browser('/')
  await b.reload()
  b.router.navigate(first)
  assert.deepEqual(b.router.getNavigation(), { from: '/', to: first, kind: 'push' })
  b.router.navigate(child)
  b.router.goUp(first)
  assert.deepEqual(b.router.getNavigation(), { from: first, to: child, kind: 'push' })
  await b.clock.advance()
  assert.deepEqual(b.router.getNavigation(), { from: child, to: first, kind: 'up' })
  await b.forward()
  assert.deepEqual(b.router.getNavigation(), { from: first, to: child, kind: 'forward' })
  await b.back()
  assert.deepEqual(b.router.getNavigation(), { from: child, to: first, kind: 'back' })
  b.router.goTop('/recent')
  await b.clock.advance()
  assert.deepEqual(b.router.getNavigation(), { from: first, to: '/recent', kind: 'tab' })
  b.router.goUp(first)
  assert.deepEqual(b.router.getNavigation(), { from: '/recent', to: first, kind: 'up' })
})

test('breadcrumbs travel to a known ancestor instead of visiting the child again on Back', async () => {
  const b = browser('/', 'tab')
  await b.reload()
  b.router.navigate(first)
  b.router.navigate(child)
  b.router.goUp('/')
  await b.clock.advance()
  assert.equal(b.path(), '/')
  await b.back()
  assert.equal(b.path(), '/previous-site')
})

test('in-app Back returns to the actual ancestor entry even if it has a query', async () => {
  const b = browser('/', 'tab')
  await b.reload()
  const parent = `${first}?view=grid`
  b.router.navigate(parent)
  b.router.navigate(child)
  b.router.goUp(first)
  await b.clock.advance()
  assert.equal(b.path(), parent)
  await b.forward()
  assert.equal(b.path(), child)
})

test('in-app Back distinguishes folders whose IDs are in a public link query', async () => {
  const b = browser('/', 'tab')
  await b.reload()
  const sharedFolder = link.split('?')[0]
  b.router.navigate(sharedFolder)
  b.router.navigate(link)
  b.router.goUp(sharedFolder)
  await b.clock.advance()
  assert.equal(b.path(), sharedFolder)
  await b.forward()
  assert.equal(b.path(), link)
})

test('page motion observes slow Back and breadcrumb skips, never same-path layer traffic', async () => {
  const b = browser('/', 'tab')
  await b.reload()
  b.router.navigate(first)
  b.router.navigate(child)
  const completed: unknown[] = []
  const stop = b.router.beforeNavigation((nav) => completed.push(nav))
  b.router.openBackLayer(() => {})
  await b.back()
  assert.deepEqual(b.router.getNavigation(), { from: first, to: child, kind: 'push' })
  await b.clock.advance(2_501)
  await b.back()
  await b.forward()
  b.router.goUp('/')
  await b.clock.advance()
  b.router.navigateTab(first)
  assert.deepEqual(completed, [
    { from: child, to: first, kind: 'back' },
    { from: first, to: child, kind: 'forward' },
    { from: child, to: '/', kind: 'up' },
    { from: '/', to: first, kind: 'tab' },
  ])
  stop()
})
