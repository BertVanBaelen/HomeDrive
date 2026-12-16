import assert from 'node:assert/strict'
import { test } from 'node:test'
import { itemMenuEntries, type ItemMenuContext } from '../src/itemMenu.ts'

const ids = (context: ItemMenuContext) => itemMenuEntries(context).map(({ id }) => id)
const item = { parentId: 'folder' }
const manager = { canShare: true }
const available = () => {}

test('viewers can open, download, star and see details without getting a mutation', () => {
  assert.deepEqual(ids({ kind: 'item', node: item }), ['open', 'download', 'star', 'details'])
})

test('item mutation and drive-level sharing are separate permissions', () => {
  assert.deepEqual(ids({ kind: 'item', node: { ...item, canChange: true }, drive: manager }), [
    'open', 'share', 'download', 'rename', 'move', 'star', 'details', 'trash',
  ])
  assert.deepEqual(ids({ kind: 'item', node: { ...item, canChange: true } }), [
    'open', 'download', 'rename', 'move', 'star', 'details', 'trash',
  ])
  assert.deepEqual(ids({ kind: 'item', node: item, drive: manager }), [
    'open', 'share', 'download', 'star', 'details',
  ])
})

test('an editable share root is still not movable, renameable, trashable or re-shareable', () => {
  const shareRoot = { ...item, canEdit: true }
  assert.deepEqual(ids({ kind: 'item', node: shareRoot, drive: { canShare: false } }), [
    'open', 'download', 'star', 'details',
  ])
  assert.deepEqual(ids({ kind: 'item', node: {}, drive: manager }), ['open', 'download', 'details'])
})

test('selection menus expose only the available batch actions', () => {
  assert.deepEqual(ids({
    kind: 'selection', actions: { download: available, move: available, star: available, trash: available },
  }), ['download', 'move', 'star', 'trash'])
  assert.deepEqual(ids({ kind: 'selection', actions: { download: available, star: available } }), ['download', 'star'])
  assert.deepEqual(ids({ kind: 'selection', actions: { restore: available, deleteForever: available } }), [
    'restore', 'deleteForever',
  ])
})

test('folder background always offers views but offers creation only when add is allowed', () => {
  assert.deepEqual(ids({ kind: 'empty', canAdd: false }), ['grid', 'list'])
  assert.deepEqual(ids({ kind: 'empty', canAdd: true }), [
    'newFolder', 'upload', 'uploadFolder', 'newDocument', 'newSpreadsheet', 'grid', 'list',
  ])
})

test('Trash offers no live actions and gates restore and permanent deletion independently', () => {
  assert.deepEqual(ids({ kind: 'trash', node: item }), ['details'])
  assert.deepEqual(ids({ kind: 'trash', node: { ...item, canChange: true } }), ['restore', 'details'])
  assert.deepEqual(ids({ kind: 'trash', node: item, drive: manager }), ['deleteForever', 'details'])
  assert.deepEqual(ids({ kind: 'trash', node: { ...item, canChange: true }, drive: manager }), [
    'restore', 'deleteForever', 'details',
  ])
})

test('link visitors get only Open and Download', () => {
  assert.deepEqual(ids({ kind: 'link' }), ['open', 'download'])
})
