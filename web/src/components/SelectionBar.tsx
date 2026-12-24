import { useRef, useState } from 'react'
import { api, type Drive, type Node } from '../api'
import { notifyChanged } from '../events'
import { plural, useT, type Translate } from '../i18n'
import { canDeleteForever } from '../itemMenu'
import { maxSelection, type useSelection } from '../selection'
import type { MenuOptions } from './ContextMenu'
import { errorText, FolderPicker } from './Dialogs'
import { Icon, icons } from './Icon'
import { showToast } from './Toast'

type Selection = ReturnType<typeof useSelection>
type BatchRequest = Parameters<typeof api.batch>[0]
type BatchNode = Node & { drive?: Drive }

export async function runSelectionBatch(t: Translate, request: BatchRequest, nodes: Node[]) {
  const { done, skipped, affectedParentIds } = await api.batch(request)
  if (done.length) {
    const changed = new Set(['starred'])
    if (request.op === 'move' && request.parentId) changed.add(request.parentId).add('storage')
    if (request.op === 'trash' || request.op === 'restore' || request.op === 'deleteForever') changed.add('trash')
    if (request.op === 'restore' && affectedParentIds) {
      affectedParentIds.forEach((id) => changed.add(id))
    } else if (request.op !== 'deleteForever') {
      const succeeded = new Set(done)
      for (const n of nodes) {
        if (n.parentId && succeeded.has(n.id)) changed.add(n.parentId)
      }
    }
    changed.forEach(notifyChanged)
  }
  const parts = [plural(t, 'selection.done', done.length)]
  if (skipped.length) parts.push(plural(t, 'selection.skipped', skipped.length))
  showToast(parts.join(' · '), {
    error: done.length === 0,
    undo: request.op === 'trash' && done.length > 0 ? () => {
      void runSelectionBatch(t, { op: 'restore', ids: done }, nodes)
        .catch((err: unknown) => showToast(errorText(t, err), { error: true }))
    } : undefined,
  })
}

// The toolbar and context menu can use the same available actions.
export function useBatchActions(selection: Selection, nodes: BatchNode[] | null, {
  drives,
  drive,
  trashed = false,
  onDeleteForever,
}: {
  drives: Drive[]
  drive?: Drive
  trashed?: boolean
  onDeleteForever?: (nodes: BatchNode[], submit: () => Promise<void>) => void
}) {
  const t = useT()
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const [moving, setMoving] = useState<{ nodes: BatchNode[]; submit: (parentId: string) => Promise<void> } | null>(null)
  const selected = nodes?.filter((n) => selection.ids.has(n.id)) ?? []
  const ids = selected.map((n) => n.id)
  const canChangeAny = selected.some((n) => n.canChange)
  const allStarred = selected.every((n) => n.starred)

  async function run(action: () => Promise<void>) {
    if (running.current) return
    running.current = true
    setBusy(true)
    try {
      await action()
    } catch (err) {
      showToast(errorText(t, err), { error: true })
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  async function submit(op: BatchRequest['op'], { parentId, starred }: { parentId?: string; starred?: boolean } = {}) {
    await runSelectionBatch(t, { op, ids, parentId, starred }, selected)
    selection.clearSubmitted()
  }
  const parent = moving?.nodes.find((n) => n.canChange)?.parentId
  const startFolder = parent ?? drives[0]?.rootId
  return {
    busy,
    download: !trashed && ids.length ? () => run(() => api.zipMany(ids)) : undefined,
    move: !trashed && canChangeAny ? () => setMoving({ nodes: selected, submit: (parentId) => submit('move', { parentId }) }) : undefined,
    star: !trashed && selected.some((n) => n.parentId) ? () => run(() => submit('star', { starred: !allStarred })) : undefined,
    allStarred,
    trash: !trashed && canChangeAny ? () => run(() => submit('trash')) : undefined,
    restore: trashed && canChangeAny ? () => run(() => submit('restore')) : undefined,
    deleteForever: trashed && onDeleteForever && selected.some((n) => canDeleteForever(n.drive ?? drive))
      ? () => onDeleteForever(selected, () => submit('deleteForever')) : undefined,
    picker: moving && startFolder && (
      <FolderPicker
        title={t('selection.moveTitle')}
        submit={t('selection.moveHere')}
        drives={drives}
        startFolder={startFolder}
        currentId={moving.nodes.every((n) => n.parentId === parent) ? parent : undefined}
        onClose={() => setMoving(null)}
        onPick={async (parentId) => {
          await moving.submit(parentId)
          setMoving((current) => current === moving ? null : current)
        }}
      />
    ),
  }
}

export function SelectionControls({ selection, count }: { selection: Selection; count: number }) {
  const t = useT()
  const size = selection.ids.size
  if (!size) return null
  return (
    <div className="selection-controls" data-selection-scope="" role="group" aria-label={t('selection.controls')}>
      <button type="button" className="icon-btn" aria-label={t('selection.clear')} onClick={selection.clear}>
        <Icon d={icons.close} size={18} />
      </button>
      <span role="status">
        <strong>{plural(t, 'selection.count', size)}</strong>
        {size === maxSelection && count > maxSelection && <small>{t('selection.limit', { max: maxSelection })}</small>}
      </span>
      <button type="button" className="btn btn--small" onClick={selection.selectAll}>{t('selection.all')}</button>
    </div>
  )
}

export function batchMenu(actions: ReturnType<typeof useBatchActions>, count: number, t: Translate): MenuOptions {
  return {
    context: { kind: 'selection', actions },
    heading: plural(t, 'selection.count', count),
    actions,
    starred: actions.allStarred,
    busy: actions.busy,
  }
}

export function SelectionBar({ actions }: { actions: ReturnType<typeof useBatchActions> }) {
  const t = useT()
  if (!actions.download && !actions.restore && !actions.deleteForever) return null
  const action = (label: string, icon: string, run?: () => void, danger = false) => run && (
    <button type="button" className={'selection-action' + (danger ? ' selection-action--danger' : '')}
      disabled={actions.busy} onClick={run}>
      <Icon d={icon} size={18} /><span>{label}</span>
    </button>
  )
  return (
    <div className="selection-bar" data-selection-scope="" role="group" aria-label={t('selection.actions')}>
      {action(t('selection.download'), icons.download, actions.download)}
      {action(t('selection.move'), icons.folder, actions.move)}
      {action(t(actions.allStarred ? 'selection.unstar' : 'selection.star'), icons.star, actions.star)}
      {action(t('selection.trash'), icons.trash, actions.trash, true)}
      {action(t('selection.restore'), icons.restore, actions.restore)}
      {action(t('selection.deleteForever'), icons.trash, actions.deleteForever, true)}
    </div>
  )
}
