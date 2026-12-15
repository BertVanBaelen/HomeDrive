import { useState } from 'react'
import { api, type Drive, type Node, type User } from '../api'
import { notifyChanged } from '../events'
import { useT } from '../i18n'
import { navigate } from '../router'
import { downloadFile, itemDownloadUrl } from './content'
import type { MenuOptions } from './ContextMenu'
import { errorText, MoveDialog, NameDialog } from './Dialogs'
import type { InfoActions } from './InfoPanel'
import { hrefFor } from './Items'
import { ShareDialog } from './Share'
import { showToast } from './Toast'
import { Viewer } from './Viewer'

type Dialog = { kind: 'rename' | 'move' | 'share'; node: Node } | null

interface ViewerState {
  files: Node[]
  index: number
  location: (n: Node) => string
}

export function itemMenuFor(node: Node, drive: Drive | undefined, info: InfoActions, details: () => void): MenuOptions {
  return {
    context: { kind: 'item', node, drive },
    heading: node.name,
    starred: node.starred,
    actions: {
      open: info.onOpen, share: info.onShare, rename: info.onRename, move: info.onMove, star: info.onStar, trash: info.onTrash,
      details, download: () => downloadFile(itemDownloadUrl(node)),
    },
  }
}

// useItemActions is what can be done to an item wherever it is listed:
// in its folder, in Recent, Starred or search results. elements holds the
// dialogs and viewer to render.
export function useItemActions({ drives, me, reload }: { drives: Drive[]; me: User; reload: () => void }) {
  const t = useT()
  const [dialog, setDialog] = useState<Dialog>(null)
  const [viewer, setViewer] = useState<ViewerState | null>(null)

  const fail = (err: unknown) => showToast(errorText(t, err), { error: true })

  // open goes into a folder (zooming in from its card), or shows a file
  // among the files of list.
  function open(n: Node, list: Node[], location: (n: Node) => string) {
    if (n.kind === 'folder') {
      navigate(hrefFor(n.id, drives))
      return
    }
    const files = list.filter((x) => x.kind === 'file')
    setViewer({ files, index: files.findIndex((f) => f.id === n.id), location })
  }

  async function star(n: Node) {
    try {
      await api.star(n.id, !n.starred)
      reload()
      notifyChanged('starred')
      showToast(t(n.starred ? 'toast.unstarred' : 'toast.starred'))
    } catch (err) {
      fail(err)
    }
  }

  // describe saves an item's description. It throws when that fails, so
  // the info panel keeps the text.
  async function describe(n: Node, text: string) {
    try {
      await api.describe(n.id, text)
      reload()
      showToast(t('toast.described'))
    } catch (err) {
      fail(err)
      throw err
    }
  }

  async function trash(n: Node) {
    const changed = () => {
      reload()
      notifyChanged('trash')
      notifyChanged('starred')
      if (n.parentId) notifyChanged(n.parentId)
    }
    try {
      await api.trash(n.id)
      changed()
      showToast(t('toast.trashed'), { undo: () => api.restore(n.id).then(changed, fail) })
    } catch (err) {
      fail(err)
    }
  }

  const elements = (
    <>
      {dialog?.kind === 'rename' && (
        <NameDialog
          title={t('rename.title')}
          label={t('rename.label')}
          initial={dialog.node.name}
          submit={t('rename.submit')}
          selectStem={dialog.node.kind === 'file'}
          onClose={() => setDialog(null)}
          onSubmit={async (name) => {
            await api.rename(dialog.node.id, name)
            setDialog(null)
            reload()
            showToast(t('toast.renamed'))
          }}
        />
      )}
      {dialog?.kind === 'move' && (
        <MoveDialog
          node={dialog.node}
          drives={drives}
          startFolder={dialog.node.parentId ?? drives[0].rootId}
          onClose={() => setDialog(null)}
          onMove={async (target, targetName) => {
            await api.move(dialog.node.id, target)
            setDialog(null)
            reload()
            notifyChanged(target)
            showToast(t('toast.moved', { folder: targetName }))
          }}
        />
      )}
      {dialog?.kind === 'share' && (
        <ShareDialog node={dialog.node} me={me}
          onClose={() => {
            setDialog(null)
            reload()
          }} />
      )}
      {viewer && viewer.files[viewer.index] && (
        <Viewer
          files={viewer.files}
          index={viewer.index}
          location={viewer.location(viewer.files[viewer.index])}
          onIndex={(index) => setViewer({ ...viewer, index })}
          onClose={() => setViewer(null)}
          onSaved={(node) => {
            setViewer((v) => v && { ...v, files: v.files.map((f) => (f.id === node.id ? { ...f, ...node } : f)) })
            reload()
            notifyChanged('storage')
          }}
        />
      )}
    </>
  )

  return {
    open,
    star,
    describe,
    trash,
    rename: (n: Node) => setDialog({ kind: 'rename', node: n }),
    move: (n: Node) => setDialog({ kind: 'move', node: n }),
    share: (n: Node) => setDialog({ kind: 'share', node: n }),
    elements,
  }
}
