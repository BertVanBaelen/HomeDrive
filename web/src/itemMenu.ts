import type { Drive, Node } from './api'

type Item = Pick<Node, 'parentId' | 'canChange'>
type Access = Pick<Drive, 'canShare'>
type BatchId = 'download' | 'move' | 'star' | 'trash' | 'restore' | 'deleteForever'
export type ItemMenuId = BatchId | 'open' | 'share' | 'rename' | 'details' | 'newFolder' | 'upload'
  | 'uploadFolder' | 'newDocument' | 'newSpreadsheet' | 'grid' | 'list'
export type MenuActions = Partial<Record<ItemMenuId, () => void>>

export type ItemMenuContext =
  | { kind: 'item' | 'trash'; node: Item; drive?: Access }
  | { kind: 'selection'; actions: Partial<Record<BatchId, () => void>> }
  | { kind: 'empty'; canAdd: boolean }
  | { kind: 'link' }

export interface ItemMenuEntry {
  id: ItemMenuId
  group: number
}

export function canDeleteForever(drive?: Access) {
  return !!drive?.canShare
}

export function itemPermissions(node: Item, drive?: Access) {
  return {
    change: !!node.canChange,
    share: !!node.parentId && !!drive?.canShare,
    star: !!node.parentId,
  }
}

export function itemMenuEntries(context: ItemMenuContext): ItemMenuEntry[] {
  const out: ItemMenuEntry[] = []
  const group = (number: number, ...ids: (ItemMenuId | false)[]) => {
    for (const id of ids) if (id) out.push({ id, group: number })
  }
  switch (context.kind) {
    case 'item': {
      const { change, share, star } = itemPermissions(context.node, context.drive)
      group(0, 'open')
      group(1, share && 'share', 'download')
      group(2, change && 'rename', change && 'move', star && 'star', 'details')
      group(3, change && 'trash')
      break
    }
    case 'selection': {
      const { actions } = context
      group(0, !!actions.download && 'download', !!actions.move && 'move', !!actions.star && 'star', !!actions.restore && 'restore')
      group(1, !!actions.trash && 'trash', !!actions.deleteForever && 'deleteForever')
      break
    }
    case 'empty':
      if (context.canAdd) group(0, 'newFolder', 'upload', 'uploadFolder', 'newDocument', 'newSpreadsheet')
      group(1, 'grid', 'list')
      break
    case 'trash':
      group(0, !!context.node.canChange && 'restore', canDeleteForever(context.drive) && 'deleteForever')
      group(1, 'details')
      break
    case 'link':
      group(0, 'open', 'download')
      break
  }
  return out
}
