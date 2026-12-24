import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { afterEach, beforeEach, test } from 'node:test'
import { transformWithOxc } from 'vite'
import type { Details, Node, SortKey } from '../src/api.ts'

// Node's strip-only loader cannot compile ApiError's parameter properties.
const apiUrl = new URL('../src/api.ts', import.meta.url)
const apiSource = await transformWithOxc(readFileSync(apiUrl, 'utf8'), 'api.ts')
const hooks = registerHooks({
  resolve(specifier, context, next) {
    return next(context.parentURL?.endsWith('/src/motion.ts') && /^\.\//.test(specifier) && !specifier.endsWith('.ts')
      ? `${specifier}.ts` : specifier, context)
  },
  load(url, context, next) {
    return url === apiUrl.href ? { format: 'module', source: apiSource.code, shortCircuit: true } : next(url, context)
  },
})
const motion = await import('../src/motion.ts')
const { setUnauthenticatedHandler } = await import('../src/api.ts')
hooks.deregister()

const node = (id: string, name = id): Node => ({
  id, name, driveId: 'drive', kind: 'folder', type: 'folder', size: 0, starred: false,
  createdAt: '2026-01-01T00:00:00Z', modifiedAt: '2026-01-01T00:00:00Z',
})
const details = (id: string): Details => ({
  node: node(id), drive: { id: 'drive', kind: 'personal', name: 'My Files', rootId: 'root', role: 'manager' },
  path: [{ id: 'root', name: 'My Files' }],
})
const refresh = (id: string, key: SortKey = 'name', desc = false) => motion.loadFolderView(id, key, desc, () => true)
const read = (id: string, key: SortKey = 'name', desc = false) => motion.takePrefetched(id, key, desc)
const originalFetch = globalThis.fetch
const data = (path: string) => {
  const [, id, children] = new URL(path, 'https://example.test').pathname.match(/\/nodes\/([^/]+)(\/children)?$/)!
  return children ? [node(`${id}-child`, path.split('?')[1])] : details(id)
}
beforeEach(() => {
  motion.setFolderSession('alice')
  globalThis.fetch = async (path) => Response.json(data(String(path)))
})
afterEach(() => {
  globalThis.fetch = originalFetch
  setUnauthenticatedHandler(() => {})
  motion.setFolderSession(null)
})

test('Back only zooms toward a real ancestor, and a breadcrumb skip lands on its visible branch', () => {
  const parents = [{ href: '/', id: 'root' }, { href: '/f/parent', id: 'parent' }]
  const back = { from: '/f/child', to: '/f/parent', kind: 'back' } as const
  assert.equal(motion.returnFolder(back, 'child', parents), 'child')
  assert.equal(motion.returnFolder({ ...back, to: '/', kind: 'up' }, 'child', parents), 'parent')
  assert.equal(motion.returnFolder({ ...back, to: '/f/sibling' }, 'child', parents), null)
  assert.equal(motion.returnFolder({ ...back, kind: 'tab' }, 'child', parents), null)
})

test('Back recognizes an ancestor with a query without confusing it with a sibling', () => {
  const parents = [{ href: '/d/drive', id: 'root' }, { href: '/f/parent', id: 'parent' }]
  const back = { from: '/f/child', to: '/d/drive?view=grid', kind: 'back' } as const
  assert.equal(motion.returnFolder(back, 'child', parents), 'parent')
  assert.equal(motion.returnFolder({ ...back, to: '/f/root?view=grid' }, 'child', parents), 'parent')
  assert.equal(motion.returnFolder({ ...back, to: '/f/sibling?folder=parent' }, 'child', parents), null)
})

test('folder cache reads do not consume or mix folders, sort fields, or sort directions', async () => {
  await refresh('parent')
  await refresh('parent', 'size')
  await refresh('parent', 'name', true)
  await refresh('child')
  assert.equal(read('parent')?.items[0].name, 'sort=name&order=asc')
  assert.equal(read('parent', 'size')?.items[0].name, 'sort=size&order=asc')
  assert.equal(read('parent', 'name', true)?.items[0].name, 'sort=name&order=desc')
  assert.equal(read('child')?.details.node.id, 'child')
  assert.equal(read('parent')?.details.node.id, 'parent')
})

test('only the ten most recently used folder/sort views survive', async () => {
  for (let i = 0; i < 10; i++) await refresh(`folder-${i}`)
  read('folder-0')
  await refresh('folder-10')
  assert.equal(read('folder-1'), null)
  assert.equal(read('folder-0')?.details.node.id, 'folder-0')
  assert.equal(read('folder-10')?.details.node.id, 'folder-10')
})

test('cache renders synchronously with a refresh pending; stale results cannot replace it', async () => {
  await refresh('parent')
  const release: (() => void)[] = []
  globalThis.fetch = (path) => new Promise((resolve) => {
    release.push(() => resolve(Response.json(String(path).endsWith('/parent') ? details('obsolete') : [])))
  })
  const pending = motion.loadFolderView('parent', 'name', false, () => false)
  assert.equal(read('parent')?.details.node.id, 'parent')
  for (const resolve of release) resolve()
  await pending
  assert.equal(read('parent')?.details.node.id, 'parent')
})

test('a downgraded folder refresh invalidates earlier sorts but not another folder', async () => {
  await refresh('parent')
  await refresh('parent', 'size', true)
  await refresh('unrelated')
  globalThis.fetch = async (path) => String(path).endsWith('/parent')
    ? Response.json({ ...details('parent'), drive: { ...details('parent').drive, role: 'viewer' } })
    : Response.json(data(String(path)))
  await refresh('parent', 'size')
  assert.equal(read('parent'), null)
  assert.equal(read('parent', 'size', true), null)
  assert.equal(read('parent', 'size')?.details.drive.role, 'viewer')
  assert.equal(read('unrelated')?.details.drive.role, 'manager')
})

test('a background refresh that removes item Trash permission still invalidates cached sorts', async () => {
  const listing = (canChange: boolean) => async (path: unknown) => String(path).includes('/children?')
    ? Response.json([{ ...node('file'), canChange }, node('other')]) : Response.json(details('parent'))
  globalThis.fetch = listing(true)
  await refresh('parent')
  globalThis.fetch = listing(false)
  await motion.loadFolderView('parent', 'size', false, () => false)
  assert.equal(read('parent'), null)
  assert.equal(read('parent', 'size'), null)
})

test('a late downgrade invalidates earlier sorts without overwriting a newer confirmation', async () => {
  await refresh('parent')
  let finish!: (response: Response) => void
  globalThis.fetch = async (path) => String(path).endsWith('/parent')
    ? new Promise((resolve) => { finish = resolve })
    : Response.json(data(String(path)))
  const older = refresh('parent', 'size')
  globalThis.fetch = async (path) => Response.json(data(String(path)))
  await refresh('parent', 'size')
  finish(Response.json({ ...details('parent'), drive: { ...details('parent').drive, role: 'viewer' } }))
  await older
  assert.equal(read('parent'), null)
  assert.equal(read('parent', 'size')?.details.drive.role, 'manager')
})

test('a late success cannot recache permissions contradicted by a newer sort', async () => {
  let finish!: (response: Response) => void
  globalThis.fetch = async (path) => String(path).endsWith('/parent')
    ? new Promise((resolve) => { finish = resolve })
    : Response.json(data(String(path)))
  const older = refresh('parent')
  globalThis.fetch = async (path) => String(path).endsWith('/parent')
    ? Response.json({ ...details('parent'), drive: { ...details('parent').drive, role: 'viewer' } })
    : Response.json(data(String(path)))
  await refresh('parent', 'size')
  finish(Response.json(details('parent')))
  await older
  assert.equal(read('parent'), null)
  assert.equal(read('parent', 'size')?.details.drive.role, 'viewer')
})

test('a view already on screen is outdated once an earlier refresh reports other rights', async () => {
  await refresh('parent')
  const shown = read('parent')!
  let told = 0
  const stop = motion.subscribeFolderAccess(() => { told++ })
  let finish!: (response: Response) => void
  globalThis.fetch = async (path) => String(path).endsWith('/parent')
    ? new Promise((resolve) => { finish = resolve })
    : Response.json(data(String(path)))
  // Started on the previous visit, so the page no longer waits for it.
  const earlier = motion.loadFolderView('parent', 'name', false, () => false)
  assert.equal(motion.getFolderChange('parent'), undefined)
  finish(Response.json({ ...details('parent'), drive: { ...details('parent').drive, role: 'viewer' } }))
  await earlier
  const change = motion.getFolderChange('parent')!
  assert.ok(change.request > shown.request)
  assert.equal(change.details.drive.role, 'viewer')
  assert.equal(told, 1)
  // The page's own refresh is newer, and other folders are left alone.
  globalThis.fetch = async (path) => Response.json(data(String(path)))
  assert.ok((await refresh('parent')).request > change.request)
  assert.equal(motion.getFolderChange('unrelated'), undefined)
  stop()
})

test('403 refresh evicts every sort of the denied folder, but not another folder', async () => {
  await refresh('parent')
  await refresh('parent', 'size')
  await refresh('unrelated')
  globalThis.fetch = async (path) => String(path).endsWith('/parent')
    ? Response.json({ error: 'forbidden' }, { status: 403 }) : Response.json(data(String(path)))
  await assert.rejects(async () => refresh('parent'), { status: 403 })
  assert.equal(read('parent'), null)
  assert.equal(read('parent', 'size'), null)
  assert.equal(read('unrelated')?.details.node.id, 'unrelated')
})

test('a denied refresh still evicts the view after leaving the folder', async () => {
  await refresh('parent')
  globalThis.fetch = async () => Response.json({ error: 'not_found' }, { status: 404 })
  await assert.rejects(() => motion.loadFolderView('parent', 'name', false, () => false), { status: 404 })
  assert.equal(read('parent'), null)
})

for (const deniedPart of ['details', 'children']) {
  test(`a late ${deniedPart} denial evicts stale sorts even after the other request failed`, async () => {
    await refresh('parent')
    await refresh('parent', 'size')
    let deny!: (response: Response) => void
    globalThis.fetch = async (path) => (String(path).includes('/children?') === (deniedPart === 'children'))
      ? new Promise((resolve) => { deny = resolve })
      : Response.json({ error: 'internal' }, { status: 500 })
    await assert.rejects(() => refresh('parent'), { status: 500 })
    deny(Response.json({ error: 'forbidden' }, { status: 403 }))
    await new Promise(setImmediate)
    assert.equal(read('parent'), null)
    assert.equal(read('parent', 'size'), null)
  })
}

test('an older denial evicts stale sorts without discarding an independently confirmed newer view', async () => {
  await refresh('parent')
  let deny!: (response: Response) => void
  globalThis.fetch = async (path) => String(path).endsWith('/parent')
    ? new Promise((resolve) => { deny = resolve })
    : Response.json(data(String(path)))
  const old = motion.loadFolderView('parent', 'name', false, () => false)
  globalThis.fetch = async (path) => Response.json(data(String(path)))
  await refresh('parent', 'size')
  deny(Response.json({ error: 'forbidden' }, { status: 403 }))
  await assert.rejects(old, { status: 403 })
  assert.equal(read('parent'), null)
  assert.equal(read('parent', 'size')?.items[0].name, 'sort=size&order=asc')
})

test('an older pending success cannot restore a folder after a newer denial', async () => {
  const release: (() => void)[] = []
  globalThis.fetch = (path) => new Promise((resolve) => release.push(() => resolve(Response.json(data(String(path))))))
  const pending = refresh('parent', 'size')
  globalThis.fetch = async () => Response.json({ error: 'not_found' }, { status: 404 })
  await assert.rejects(() => refresh('parent'), { status: 404 })
  for (const resolve of release) resolve()
  await pending.catch(() => {})
  assert.equal(read('parent', 'size'), null)
})

test('a denial after switching accounts leaves the new account’s view alone', async () => {
  let deny!: (response: Response) => void
  globalThis.fetch = async (path) => String(path).endsWith('/parent')
    ? new Promise((resolve) => { deny = resolve })
    : Response.json(data(String(path)))
  const pending = refresh('parent')
  motion.setFolderSession('bob')
  globalThis.fetch = async (path) => Response.json(data(String(path)))
  await refresh('parent')
  deny(Response.json({ error: 'forbidden' }, { status: 403 }))
  await assert.rejects(pending, { status: 403 })
  assert.equal(read('parent')?.details.node.id, 'parent')
})

for (const endpoint of ['details', 'children'] as const) {
  test(`a stale ${endpoint} 401 cannot sign out a newer session`, async () => {
    setUnauthenticatedHandler(() => motion.setFolderSession(null))
    let deny!: (response: Response) => void
    globalThis.fetch = async (path) => (String(path).includes('/children?') === (endpoint === 'children'))
      ? new Promise((resolve) => { deny = resolve })
      : Response.json(data(String(path)))
    const pending = refresh('parent')

    motion.setFolderSession(null)
    motion.setFolderSession(endpoint === 'details' ? 'bob' : 'alice')
    globalThis.fetch = async (path) => Response.json(data(String(path)))
    await refresh('parent')
    deny(Response.json({ error: 'unauthenticated' }, { status: 401 }))
    await assert.rejects(pending, { status: 401, code: 'unauthenticated' })
    assert.equal(read('parent')?.details.node.id, 'parent')
  })
}

test('a genuine folder 401 still signs out the current session after leaving the folder', async () => {
  await refresh('parent')
  await refresh('unrelated')
  setUnauthenticatedHandler(() => motion.setFolderSession(null))
  globalThis.fetch = async (path) => String(path).endsWith('/parent')
    ? Response.json({ error: 'unauthenticated' }, { status: 401 }) : Response.json(data(String(path)))
  await assert.rejects(() => motion.loadFolderView('parent', 'name', false, () => false), {
    status: 401, code: 'unauthenticated',
  })
  assert.equal(read('unrelated'), null)
})

test('identity changes and logout drop views, including requests from the old session', async () => {
  await refresh('parent')
  assert.equal(read('parent')?.details.node.id, 'parent')
  const release: (() => void)[] = []
  globalThis.fetch = (path) => new Promise((resolve) => release.push(() => resolve(Response.json(data(String(path))))))
  const pending = refresh('old-user')
  motion.setFolderSession('bob')
  assert.equal(read('parent'), null)
  motion.setFolderSession(null)
  motion.setFolderSession('alice')
  for (const resolve of release) resolve()
  await pending
  assert.equal(read('old-user'), null)
})
