import assert from 'node:assert/strict'
import { test } from 'node:test'
import { selectionReducer, selectionToggle } from '../src/selection.ts'

const items = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id }))
const ids = (s: Set<string>) => [...s].sort().join('')

test('a tap adds or removes one item', () => {
  let s = selectionToggle(new Set(), items, null, 'b', false)
  assert.equal(ids(s), 'b')
  s = selectionToggle(s, items, 'b', 'd', false)
  assert.equal(ids(s), 'bd')
  s = selectionToggle(s, items, 'd', 'b', false)
  assert.equal(ids(s), 'd')
})

test('Shift selects from the anchor, in either direction, keeping what was selected', () => {
  assert.equal(ids(selectionToggle(new Set(['a']), items, 'b', 'd', true)), 'abcd')
  assert.equal(ids(selectionToggle(new Set(), items, 'e', 'c', true)), 'cde')
})

test('Shift without an anchor, or with one that went away, is a tap', () => {
  assert.equal(ids(selectionToggle(new Set(), items, null, 'c', true)), 'c')
  assert.equal(ids(selectionToggle(new Set(['c']), items, 'gone', 'c', true)), '')
})

test('the selection given is not changed', () => {
  const before = new Set(['a'])
  selectionToggle(before, items, 'a', 'c', true)
  assert.equal(ids(before), 'a')
})

test('the selection never exceeds what a batch or zip request accepts', () => {
  const many = Array.from({ length: 550 }, (_, i) => ({ id: String(i).padStart(3, '0') }))
  let selected = new Set<string>()
  for (const item of many) selected = selectionToggle(selected, many, null, item.id, false)
  assert.equal(selected.size, 500)
  assert.ok(!selected.has('549'))
  assert.ok(selected.has('499'))
})

test('clearing the selection forgets the previous Shift anchor', () => {
  const cleared = selectionReducer({ ids: new Set(['b']), anchor: 'b' }, { type: 'clear' })
  assert.equal(ids(selectionReducer(cleared, { type: 'toggle', items, id: 'd', range: true }).ids), 'd')
})

test('batch completion clears its own selection, not the same item selected anew', () => {
  const submitted = { ids: new Set(['b']), anchor: 'b' }
  const complete = { type: 'clear', ifCurrent: submitted.ids } as const
  assert.equal(ids(selectionReducer(submitted, complete).ids), '')
  const newer = selectionReducer(submitted, { type: 'only', items, id: 'b' })
  const remaining = selectionReducer(newer, complete)
  assert.equal(ids(selectionReducer(remaining, { type: 'toggle', items, id: 'd', range: true }).ids), 'bcd')
})

test('selecting only one item replaces both the selection and the Shift anchor', () => {
  const only = selectionReducer({ ids: new Set(['a', 'b']), anchor: 'a' }, { type: 'only', items, id: 'd' })
  assert.equal(ids(only.ids), 'd')
  assert.equal(ids(selectionReducer(only, { type: 'toggle', items, id: 'e', range: true }).ids), 'de')
})

test('Select all takes the first 500 items in display order', () => {
  const descending = Array.from({ length: 502 }, (_, i) => ({ id: String(501 - i) }))
  const all = selectionReducer({ ids: new Set(['0']), anchor: '0' }, { type: 'all', items: descending })
  assert.equal(all.ids.size, 500)
  assert.equal([...all.ids][0], '501')
  assert.equal([...all.ids].at(-1), '2')
  assert.ok(!all.ids.has('1') && !all.ids.has('0'))
})

test('a Shift click with a removed anchor establishes a new range anchor', () => {
  const old = { ids: new Set(['a', 'gone']), anchor: 'gone' }
  const changed = selectionReducer(old, { type: 'prune', items })
  const first = selectionReducer(changed, { type: 'toggle', items, id: 'c', range: true })
  assert.equal(ids(first.ids), 'ac')
  assert.equal(ids(selectionReducer(first, { type: 'toggle', items, id: 'e', range: true }).ids), 'acde')
})

test('deselecting the final item resets the anchor', () => {
  const empty = selectionReducer({ ids: new Set(['b']), anchor: 'b' }, { type: 'toggle', items, id: 'b', range: false })
  assert.equal(ids(selectionReducer(empty, { type: 'toggle', items, id: 'e', range: true }).ids), 'e')
})
