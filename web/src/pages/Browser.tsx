import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import { api, type Drive, type Located, type Node, type SharedItem, type User } from '../api'
import { AddDialog, ConfirmDialog, errorText, NameDialog } from '../components/Dialogs'
import { DriveActions, NewDriveDialog, roleLabel } from '../components/Drives'
import { Icon, icons } from '../components/Icon'
import { InfoPanel, type InfoActions } from '../components/InfoPanel'
import { itemMenuFor, useItemActions } from '../components/ItemActions'
import {
  driveIcon,
  driveLabel,
  Empty,
  FileArea,
  Grid,
  hrefFor,
  List,
  PageHead,
  QuickAccess,
  Rail,
  useViewPrefs,
  ViewToggle,
  whereIs,
  type Crumb,
} from '../components/Items'
import { Header, Link, Sidebar, TabBar, usePhone, type Section } from '../components/Shell'
import { showToast } from '../components/Toast'
import { UploadPanel } from '../components/UploadPanel'
import { notifyChanged, onChanged } from '../events'
import { displayName, formatWhen } from '../format'
import { plural, useLocale, useT, type Translate } from '../i18n'
import { canDeleteForever } from '../itemMenu'
import { beforeNavigation, drivePath, folderPath, navigate, parseRoute, useNavigation, usePath, type ListName, type Route } from '../router'
import { captureFolderEntry, captureFolderReturn, getFolderChange, getFolderDenial, loadFolderView, playFolderMotion, subscribeFolderAccess, takePrefetched } from '../motion'
import { addUploads, onBatchDone } from '../uploads'
import { fromFolderInput, readDropped, UploadLimit } from '../uploadTree'
import { StorageView } from './Storage'
import { useSelection, useSelectionKeys } from '../selection'
import { batchMenu, SelectionBar, SelectionControls, useBatchActions } from '../components/SelectionBar'

// The editor (with TipTap) loads the first time a new file is made.
const Editor = lazy(() => import('../editor/Editor'))

// uploadReadError says why dropped or chosen folders weren't added.
function uploadReadError(t: Translate, err: unknown): string {
  if (err instanceof UploadLimit) return t(err.kind === 'files' ? 'upload.tooMany' : 'upload.tooDeep', { max: err.max })
  return t('upload.unreadable')
}

export function Browser({ user, route, onSignOut }: { user: User; route: Route; onSignOut: () => void }) {
  const t = useT()
  const path = usePath()
  const main = useRef<HTMLElement>(null)
  const [drives, setDrives] = useState<Drive[] | null>(null)
  const [counts, setCounts] = useState({ trash: 0, starred: 0 })
  const [addOpen, setAddOpen] = useState(false)
  const [newDrive, setNewDrive] = useState(false)
  const [loadedFolder, setLoadedFolder] = useState<{ id: string; drive: Drive } | null>(null)
  const [error, setError] = useState('')

  useLayoutEffect(() => beforeNavigation((nav) => {
    const to = parseRoute(nav.to)
    if (main.current && to.name === 'files' && to.folderId) captureFolderEntry(nav, main.current, to.folderId)
    if (nav.kind === 'push' && (to.name === 'files' || to.name === 'drive')) window.scrollTo(0, 0)
  }), [])

  const reloadDrives = useCallback(
    () => api.drives().then(setDrives, (err) => setError(errorText(t, err))),
    [t],
  )
  useEffect(() => {
    reloadDrives()
    return onChanged((id) => id === 'drives' && reloadDrives())
  }, [reloadDrives])

  // Sidebar counts follow changes made anywhere in the app.
  useEffect(() => {
    const trash = () => api.trashList().then((l) => setCounts((c) => ({ ...c, trash: l.length })), () => {})
    const starred = () => api.starred().then((l) => setCounts((c) => ({ ...c, starred: l.length })), () => {})
    trash()
    starred()
    return onChanged((id) => {
      if (id === 'trash') trash()
      if (id === 'starred') starred()
    })
  }, [])

  useEffect(() => onBatchDone((n) => showToast(plural(t, 'toast.uploaded', n))), [t])

  // v1's /family address opens the Family drive, or the first shared one.
  useEffect(() => {
    if (route.name !== 'family' || !drives) return
    const shared = drives.filter((d) => d.kind === 'shared')
    const family = shared.find((d) => /^(family|familie)$/i.test(d.name)) ?? shared[0]
    navigate(family ? drivePath(family.id) : '/shared', true)
  }, [route.name, drives])

  // v1's Backup page is part of Storage.
  useEffect(() => {
    if (route.name === 'backup') navigate('/storage', true)
  }, [route.name])

  let section: Section = null
  let folderId: string | null = null
  let driveId: string | null = null
  let missing = false
  if (route.name === 'trash') section = 'trash'
  else if (route.name === 'storage') section = 'storage'
  else if (route.name === 'list' && route.list !== 'search') section = route.list
  else if (route.name === 'shared') section = 'sharedWithMe'
  else if (drives && route.name === 'drive') {
    section = 'shared'
    driveId = route.driveId
    const d = drives.find((x) => x.id === route.driveId && x.kind === 'shared')
    if (d) folderId = d.rootId
    else missing = true
  } else if (drives && route.name === 'files') {
    folderId = route.folderId ?? drives.find((d) => d.kind === 'personal')?.rootId ?? null
  }
  const folderDrive = loadedFolder?.id === folderId ? loadedFolder.drive : null
  if (drives && route.name === 'files') {
    if (!route.folderId || folderDrive?.kind === 'personal') section = 'files'
    else if (folderDrive?.kind === 'share') section = 'sharedWithMe'
    else if (folderDrive) {
      section = 'shared'
      driveId = folderDrive.id
    }
  }
  const canAdd = !!folderDrive && folderDrive.role !== 'viewer'
  const addBlocked = canAdd ? null : folderDrive ? 'nav.addViewOnly' : folderId ? 'nav.addUnavailable' : 'nav.addOpenFolder'

  return (
    <div className="app">
      <Header user={user} onSignOut={onSignOut} trashCount={counts.trash}
        query={route.name === 'list' && route.list === 'search' ? route.q : ''} />
      <div className="app-body">
        <Sidebar section={section} drives={drives ?? []} driveId={driveId} counts={counts} canAdd={canAdd}
          onAdd={() => setAddOpen(true)} onNewDrive={() => setNewDrive(true)} />
        <main ref={main} className="main">
          {error && <p className="form-error" role="alert">{error}</p>}
          {drives && folderId && (
            <FolderView key={`${path}:${folderId}`} folderId={folderId} drives={drives} user={user} addOpen={addOpen}
              setAddOpen={setAddOpen} onLoaded={setLoadedFolder} />
          )}
          {missing && (
            <Empty icon={icons.family} title={t('drive.missingTitle')} body={t('drive.missingBody')}>
              <Link href="/shared" navigation="tab" className="btn btn--primary">{t('drive.toShared')}</Link>
            </Empty>
          )}
          {drives && route.name === 'shared' && (
            <SharedView drives={drives} user={user} onNewDrive={() => setNewDrive(true)} />
          )}
          {drives && route.name === 'list' && (
            <LocatedView key={route.list === 'search' ? `search:${route.q}` : route.list} list={route.list} q={route.q} drives={drives} user={user} />
          )}
          {drives && route.name === 'trash' && <TrashView drives={drives} />}
          {drives && route.name === 'storage' && <StorageView drives={drives} user={user} />}
        </main>
      </div>
      <TabBar section={section} addBlocked={addBlocked} onAdd={() => setAddOpen(true)} />
      {newDrive && (
        <NewDriveDialog onClose={() => setNewDrive(false)}
          onCreated={async (d) => {
            await reloadDrives()
            setNewDrive(false)
            navigate(drivePath(d.id))
          }} />
      )}
    </div>
  )
}

type ItemActions = ReturnType<typeof useItemActions>

// infoActions wires the info panel's buttons for an item.
function infoActions(actions: ItemActions, n: Node, onOpen: () => void, unselect: () => void): InfoActions {
  return {
    onOpen,
    onRename: () => actions.rename(n),
    onMove: () => actions.move(n),
    onTrash: () => {
      unselect()
      actions.trash(n)
    },
    onStar: () => actions.star(n),
    onShare: () => actions.share(n),
    onDescribe: (text) => actions.describe(n, text),
  }
}

// SharedView is Shared with me: what people shared with the user, with who
// shared it and when. On a phone it is the Shared tab, which first lists
// the shared drives.
function SharedView({ drives, user, onNewDrive }: { drives: Drive[]; user: User; onNewDrive: () => void }) {
  const t = useT()
  const locale = useLocale()
  const phone = usePhone()
  const navigation = useNavigation()
  const filesRef = useRef<HTMLElement>(null)
  const headingId = useId()
  const { view, setView } = useViewPrefs()
  const [items, setItems] = useState<SharedItem[] | null>(null)
  const [error, setError] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const selection = useSelection(error ? null : items)
  const batch = useBatchActions(selection, error ? null : items, { drives })

  const load = useCallback(() => {
    api.sharedWithMe().then(
      (l) => {
        setItems(l)
        setError('')
      },
      (err) => setError(errorText(t, err)),
    )
  }, [t])
  useEffect(load, [load])
  useEffect(() => onChanged((id) => id === 'starred' && load()), [load])
  useLayoutEffect(() => {
    if (items && filesRef.current) playFolderMotion(navigation, filesRef.current)
  }, [items, navigation])
  useSelectionKeys(selection, !error && !!items?.length)

  const actions = useItemActions({ drives, me: user, reload: load })
  const where = useMemo(() => (n: Node) => whereIs(t, n as Located), [t])

  const title = t('nav.sharedWithMe')
  const sel = items?.find((n) => n.id === selected) ?? null
  const open = (n: Node) => actions.open(n, items ?? [], where)
  const info = (n: Node) => setSelected(selected === n.id ? null : n.id)
  const infoFor = (n: Node) => infoActions(actions, n, () => open(n), () => setSelected(null))
  const menuFor = (id: string) => {
    const n = !error && items?.find((n) => n.id === id)
    return n ? itemMenuFor(n, n.drive, infoFor(n), () => setSelected(n.id)) : undefined
  }

  let content: ReactNode = null
  if (error) content = <p className="form-error" role="alert">{error}</p>
  else if (items?.length === 0) {
    content = phone ? (
      <p className="shared-none">{t('empty.sharedWithMe.body')}</p>
    ) : (
      <Empty icon={icons.shared} title={t('empty.sharedWithMe.title')} body={t('empty.sharedWithMe.body')} />
    )
  } else if (items) {
    content = view === 'grid' ? (
      <Grid items={items} selected={selected} onOpen={open} onInfo={info}
        meta={(n) => `${t('shared.by', { name: n.sharedBy })} · ${formatWhen(n.sharedAt, t, locale)}`}
        selectedIds={selection.ids} onSelect={selection.toggle} />
    ) : (
      <List items={items} selected={selected} onOpen={open} onInfo={info} location={(n) => n.sharedBy}
        locationLabel={t('col.sharedBy')} date={{ label: t('col.sharedAt'), at: (n) => n.sharedAt }}
        selectedIds={selection.ids} onSelect={selection.toggle} />
    )
  }
  const files = (
    <div className="files-row">
      <FileArea areaRef={filesRef} label={phone ? undefined : title} forItem={menuFor} selection={selection}
        batch={batchMenu(batch, selection.ids.size, t)}>{content}</FileArea>
      {sel && (
        <InfoPanel node={sel} drive={sel.drive} location={where(sel)} readOnly={sel.drive.role === 'viewer'}
          onClose={() => setSelected(null)} actions={infoFor(sel)} />
      )}
    </div>
  )

  if (!phone) {
    if (!items && !error) return null
    return (
      <>
        <PageHead crumbs={[]} title={title} count={items?.length ?? 0} view={view} setView={setView}
          actions={<SelectionControls selection={selection} count={items?.length ?? 0} />} />
        {files}
        <SelectionBar actions={batch} />
        {batch.picker}
        {actions.elements}
      </>
    )
  }

  const shared = drives.filter((d) => d.kind === 'shared')
  const newButton = (cls: string) => (
    <button type="button" className={cls} onClick={onNewDrive}>
      <Icon d={icons.plus} size={18} width={2.25} />
      {t('drive.new')}
    </button>
  )
  return (
    <>
      <PageHead crumbs={[]} title={t('nav.sharedDrives')} note={plural(t, 'count.drives', shared.length)}
        actions={<>
          {shared.length > 0 && newButton('btn btn--small btn--primary')}
          <SelectionControls selection={selection} count={items?.length ?? 0} />
        </>} />
      {shared.length === 0 ? (
        <Empty icon={icons.family} title={t('empty.shared.title')} body={t('empty.shared.body')}>
          {newButton('btn btn--primary')}
        </Empty>
      ) : (
        <ul className="drive-list">
          {shared.map((d) => (
            <li key={d.id}>
              <Link href={drivePath(d.id)} className="drive-row">
                <span className="drive-row__icon" aria-hidden="true">
                  <Icon d={icons.family} size={22} />
                </span>
                <span className="drive-row__text">
                  <strong>{d.name}</strong>
                  <span>{roleLabel(t, d.role)}</span>
                </span>
                <Icon d={icons.chevronRight} size={18} stroke="#9ca3af" />
              </Link>
            </li>
          ))}
        </ul>
      )}
      <section className="shared-section" aria-labelledby={headingId}>
        <div className="shared-section__head">
          <h2 id={headingId}>{title}</h2>
          {!!items?.length && <ViewToggle view={view} setView={setView} />}
        </div>
        {(items || error) && files}
      </section>
      <SelectionBar actions={batch} />
      {batch.picker}
      {actions.elements}
    </>
  )
}

function FolderView({
  folderId,
  drives,
  user,
  addOpen,
  setAddOpen,
  onLoaded,
}: {
  folderId: string
  drives: Drive[]
  user: User
  addOpen: boolean
  setAddOpen: (b: boolean) => void
  onLoaded: (folder: { id: string; drive: Drive } | null) => void
}) {
  const t = useT()
  const navigation = useNavigation()
  const { view, setView, sort, setSort } = useViewPrefs()
  // A visited folder can render before its background refresh resolves.
  const [folder, setFolder] = useState(() => takePrefetched(folderId, sort.key, sort.desc))
  const denial = useSyncExternalStore(subscribeFolderAccess, () => getFolderDenial(folderId))
  // A request from an earlier visit can still report other rights: show that
  // view until this page's own refresh, not the outdated edit controls.
  const changed = useSyncExternalStore(subscribeFolderAccess, () => getFolderChange(folderId))
  const latest = folder && changed && changed.request > folder.request ? changed : folder
  const blocked = denial && denial.request >= (latest?.request ?? 0) ? denial : undefined
  const details = blocked ? null : latest?.details ?? null
  const items = blocked ? null : latest?.items ?? null
  const [quick, setQuick] = useState<Located[]>([])
  const [error, setError] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const [newFolder, setNewFolder] = useState(false)
  const [editing, setEditing] = useState<{ node: Node; lockId: string } | null>(null)
  const creating = useRef(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const folderInput = useRef<HTMLInputElement>(null)
  const filesRef = useRef<HTMLElement>(null)
  const motionPlayed = useRef(false)
  const selection = useSelection(items)
  const drive = details?.drive
  const batch = useBatchActions(selection, items, { drives, drive })

  useLayoutEffect(() => {
    const files = filesRef.current
    if (motionPlayed.current || !items || !files) return
    const play = () => {
      motionPlayed.current = true
      playFolderMotion(navigation, files)
    }
    // History restores scroll after popstate, so measure the restored view.
    if (navigation?.kind === 'back' || navigation?.kind === 'up') {
      const frame = requestAnimationFrame(play)
      return () => cancelAnimationFrame(frame)
    }
    play()
  }, [items, navigation])

  const requests = useRef<{ load: () => void; latest?: symbol } | null>(null)
  const loadFolder = useCallback(function loadFolder() {
    const active = requests.current
    if (active?.load !== loadFolder) return
    const request = active.latest = Symbol()
    const isCurrent = () => requests.current === active && active.latest === request
    loadFolderView(folderId, sort.key, sort.desc, isCurrent).then(
      (next) => {
        if (!isCurrent()) return
        setFolder(next)
        setError('')
      },
      (err) => {
        if (isCurrent()) setError(errorText(t, err))
      },
    )
  }, [folderId, sort.key, sort.desc, t])

  useLayoutEffect(() => {
    if (!blocked) return
    setFolder((current) => current && current.request > blocked.request ? current : null)
    setAddOpen(false)
  }, [blocked, setAddOpen])
  useLayoutEffect(() => onLoaded(details ? { id: folderId, drive: details.drive } : null), [details, folderId, onLoaded])
  useLayoutEffect(() => {
    requests.current = { load: loadFolder }
    return () => { requests.current = null }
  }, [loadFolder])
  useEffect(loadFolder, [loadFolder])
  // Mutations may finish after the sort changes; refresh the current view.
  const load = useCallback(() => requests.current?.load(), [])
  useLayoutEffect(() => onChanged((id) => id === folderId && load()), [folderId, load])

  useSelectionKeys(selection, !!items?.length)

  const readOnly = !drive || drive.role === 'viewer'
  const isRoot = !!details && details.node.id === details.drive.rootId
  const isMyFiles = isRoot && drive?.kind === 'personal'
  const title = !details ? '' : isRoot ? driveLabel(t, details.drive) : details.node.name

  // Starred folders as quick access at the top of My Files.
  useEffect(() => {
    if (!isMyFiles) return
    const loadQuick = () => api.starred().then((l) => setQuick(l.filter((n) => n.kind === 'folder')), () => {})
    loadQuick()
    return onChanged((id) => id === 'starred' && loadQuick())
  }, [isMyFiles])

  const actions = useItemActions({ drives, me: user, reload: load })
  const sel = items?.find((n) => n.id === selected) ?? null

  // Inside something shared with the user, the path starts at the shared
  // item: the folders above it aren't theirs to see.
  const inShare = details?.drive.kind === 'share'
  const crumbs = useMemo<Crumb[]>(() => details
    ? [
        ...(inShare ? [{ name: t('nav.sharedWithMe'), href: '/shared', icon: icons.shared }] : []),
        ...[
          { id: details.drive.rootId, name: driveLabel(t, details.drive), icon: driveIcon(details.drive) },
          ...details.path.slice(1),
          ...(isRoot ? [] : [{ id: details.node.id, name: details.node.name }]),
        ].map((c) => ({ ...c, href: inShare ? folderPath(c.id) : hrefFor(c.id, drives) })),
      ]
    : [], [details, drives, inShare, isRoot, t])
  useLayoutEffect(() => beforeNavigation((nav) => {
    if (filesRef.current) captureFolderReturn(nav, folderId, crumbs.slice(0, -1), filesRef.current)
  }), [crumbs, folderId])
  const location = crumbs.map((c) => c.name).join(' / ')

  // Drop files anywhere to upload into this folder.
  useEffect(() => {
    if (readOnly) return
    let depth = 0
    const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes('Files')
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return
      depth++
      setDragging(true)
    }
    const leave = (e: DragEvent) => {
      if (hasFiles(e) && --depth <= 0) setDragging(false)
    }
    const over = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault()
    }
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      depth = 0
      setDragging(false)
      if (!e.dataTransfer) return
      readDropped(e.dataTransfer).then(
        (dropped) => {
          if (dropped.length) addUploads(dropped, folderId, title)
        },
        (err) => showToast(uploadReadError(t, err), { error: true }),
      )
    }
    window.addEventListener('dragenter', enter)
    window.addEventListener('dragleave', leave)
    window.addEventListener('dragover', over)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('dragenter', enter)
      window.removeEventListener('dragleave', leave)
      window.removeEventListener('dragover', over)
      window.removeEventListener('drop', drop)
    }
  }, [readOnly, folderId, title, t])

  if (blocked || (error && !details)) {
    return <p className="form-error" role="alert">{blocked ? errorText(t, blocked.error) : error}</p>
  }
  if (!details || !items) return null

  const open = (n: Node) => actions.open(n, items, () => location)
  const info = (n: Node) => setSelected(selected === n.id ? null : n.id)
  const infoFor = (n: Node) => infoActions(actions, n, () => open(n), () => setSelected(null))
  const menuFor = (id: string) => {
    const n = items.find((n) => n.id === id)
    return n && itemMenuFor(n, drive, infoFor(n), () => setSelected(n.id))
  }
  const upload = () => {
    setAddOpen(false)
    fileInput.current?.click()
  }
  const uploadFolder = () => {
    setAddOpen(false)
    folderInput.current?.click()
  }
  async function createFolder(name: string) {
    await api.createFolder(folderId, name)
    setAddOpen(false)
    setNewFolder(false)
    load()
    showToast(t('toast.folderCreated'))
  }
  async function createFile(kind: 'markdown' | 'sheet') {
    if (creating.current) return
    creating.current = true
    try {
      const made = await api.createFile(folderId, t(kind === 'sheet' ? 'editor.newSheet' : 'editor.newDoc'))
      setAddOpen(false)
      load()
      setEditing(made)
    } catch (err) {
      showToast(errorText(t, err), { error: true })
    } finally {
      creating.current = false
    }
  }

  const empty = items.length === 0 && (
    <Empty icon={icons.folder} title={t('empty.folder.title')} body={t('empty.folder.body')}>
      {!readOnly && (
        <button type="button" className="btn btn--primary" onClick={() => setAddOpen(true)}>
          <Icon d={icons.plus} size={18} width={2.25} />
          {t('empty.add')}
        </button>
      )}
    </Empty>
  )
  return (
    <>
      <PageHead crumbs={crumbs} title={title} count={items.length} view={view} setView={setView}
        actions={<>
          {isRoot && details.drive.kind === 'shared' && (
            <DriveActions drive={details.drive} me={user}
              onChanged={() => {
                load()
                notifyChanged('drives')
              }} />
          )}
          <SelectionControls selection={selection} count={items.length} />
        </>} />
      <UploadPanel />
      {isMyFiles && <QuickAccess folders={quick} drives={drives} />}

      <div className="files-row">
        <FileArea areaRef={filesRef} label={title} forItem={menuFor} selection={selection}
          batch={batchMenu(batch, selection.ids.size, t)}
          background={{
            context: { kind: 'empty', canAdd: !readOnly }, view,
            actions: {
              newFolder: () => setNewFolder(true), upload, uploadFolder,
              newDocument: () => createFile('markdown'), newSpreadsheet: () => createFile('sheet'),
              grid: () => setView('grid'), list: () => setView('list'),
            },
          }}>
          {view === 'grid' ? (
            empty || <Grid items={items} selected={selected} onOpen={open} onInfo={info}
              selectedIds={selection.ids} onSelect={selection.toggle} />
          ) : (
            <div className="list-wrap">
              {!isRoot && <Rail crumbs={crumbs} />}
              {empty || <List items={items} selected={selected} sort={sort} setSort={setSort} onOpen={open} onInfo={info}
                selectedIds={selection.ids} onSelect={selection.toggle} />}
            </div>
          )}
        </FileArea>
        {sel && (
          <InfoPanel
            node={sel}
            drive={details.drive}
            location={location}
            readOnly={readOnly}
            onClose={() => setSelected(null)}
            actions={infoFor(sel)}
          />
        )}
      </div>

      {!readOnly && (
        <p className="drop-hint">
          <Icon d={icons.cloudUpload} size={16} />
          {t('drop.hint')}
        </p>
      )}
      {dragging && (
        <div className="drop-overlay" aria-hidden="true">
          <div>
            <Icon d={icons.cloudUpload} size={28} />
            {t('drop.overlay', { folder: title })}
          </div>
        </div>
      )}

      <SelectionBar actions={batch} />
      {batch.picker}

      <input ref={fileInput} type="file" multiple hidden
        onChange={(e) => {
          if (e.target.files?.length) addUploads([...e.target.files], folderId, title)
          e.target.value = ''
        }} />
      <input ref={folderInput} type="file" multiple hidden {...{ webkitdirectory: '' }}
        onChange={(e) => {
          if (e.target.files?.length) {
            try {
              addUploads(fromFolderInput(e.target.files), folderId, title)
            } catch (err) {
              showToast(uploadReadError(t, err), { error: true })
            }
          }
          e.target.value = ''
        }} />

      {addOpen && !readOnly && (
        <AddDialog
          folderName={title}
          onClose={() => setAddOpen(false)}
          onUpload={upload}
          onUploadFolder={uploadFolder}
          onCreateFolder={createFolder}
          onNewFile={createFile}
        />
      )}
      {newFolder && !readOnly && (
        <NameDialog title={t('folder.newTitle')} subtitle={t('add.in', { folder: title })} label={t('folder.name')}
          initial="" placeholder={t('folder.placeholder')} submit={t('folder.create')} onClose={() => setNewFolder(false)}
          onSubmit={(name) => createFolder(name || t('folder.placeholder'))} />
      )}
      {editing && (
        <Suspense fallback={null}>
          <Editor node={editing.node} lockId={editing.lockId}
            onClose={() => {
              setEditing(null)
              load()
              notifyChanged('storage')
            }} />
        </Suspense>
      )}
      {actions.elements}
    </>
  )
}

// LocatedView lists items from across the drives: Recent, Starred or
// search results.
function LocatedView({ list, q, drives, user }: { list: ListName; q: string; drives: Drive[]; user: User }) {
  const t = useT()
  const { view, setView } = useViewPrefs()
  const [items, setItems] = useState<Located[] | null>(null)
  const [error, setError] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const selection = useSelection(error ? null : items)
  const batch = useBatchActions(selection, items, { drives })

  const load = useCallback(() => {
    const fetch = list === 'recent' ? api.recent() : list === 'starred' ? api.starred() : api.search(q)
    fetch.then((nodes) => {
      setItems(nodes)
      setError('')
    }, (err) => setError(errorText(t, err)))
  }, [list, q, t])
  useEffect(load, [load])
  useEffect(() => onChanged((id) => id === 'starred' && load()), [load])
  useSelectionKeys(selection, !error && !!items?.length)

  const actions = useItemActions({ drives, me: user, reload: load })
  const where = useMemo(() => (n: Node) => whereIs(t, n as Located), [t])

  if (error) return <p className="form-error" role="alert">{error}</p>
  if (!items) return null

  const title = list === 'search' ? t('search.title', { q }) : t(list === 'recent' ? 'nav.recent' : 'nav.starred')
  const crumbs: Crumb[] = [
    { name: t('nav.myFiles'), icon: icons.home, href: '/' },
    { name: list === 'search' ? t('search.crumb') : title },
  ]
  const empty = {
    recent: [icons.recent, t('empty.recent.title'), t('empty.recent.body')],
    starred: [icons.star, t('empty.starred.title'), t('empty.starred.body')],
    search: [icons.search, t('empty.search.title'), t('empty.search.body')],
  }[list]
  const sel = items.find((n) => n.id === selected) ?? null
  const open = (n: Node) => actions.open(n, items, where)
  const info = (n: Node) => setSelected(selected === n.id ? null : n.id)
  const infoFor = (n: Node) => infoActions(actions, n, () => open(n), () => setSelected(null))
  const menuFor = (id: string) => {
    const n = items.find((n) => n.id === id)
    return n && itemMenuFor(n, n.drive, infoFor(n), () => setSelected(n.id))
  }

  return (
    <>
      <PageHead crumbs={crumbs} title={title} count={items.length} view={view} setView={setView}
        actions={<SelectionControls selection={selection} count={items.length} />} />
      <div className="files-row">
        <FileArea label={title} forItem={menuFor} selection={selection} batch={batchMenu(batch, selection.ids.size, t)}>
          {items.length === 0 ? (
            <Empty icon={empty[0]} title={empty[1]} body={empty[2]} />
          ) : view === 'grid' ? (
            <Grid items={items} selected={selected} onOpen={open} onInfo={info}
              selectedIds={selection.ids} onSelect={selection.toggle} />
          ) : (
            <List items={items} selected={selected} onOpen={open} onInfo={info} location={where}
              selectedIds={selection.ids} onSelect={selection.toggle} />
          )}
        </FileArea>
        {sel && (
          <InfoPanel
            node={sel}
            drive={sel.drive}
            location={where(sel)}
            readOnly={sel.drive.role === 'viewer'}
            onClose={() => setSelected(null)}
            actions={infoFor(sel)}
          />
        )}
      </div>
      <SelectionBar actions={batch} />
      {batch.picker}
      {actions.elements}
    </>
  )
}

function TrashView({ drives }: { drives: Drive[] }) {
  const t = useT()
  const { view, setView } = useViewPrefs()
  const [items, setItems] = useState<Located[] | null>(null)
  const [error, setError] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const selection = useSelection(error ? null : items)
  const [confirm, setConfirm] = useState<'empty' | Located | { count: number; submit: () => Promise<void> } | null>(null)
  const batch = useBatchActions(selection, items, {
    drives, trashed: true, onDeleteForever: (nodes, submit) => setConfirm({ count: nodes.length, submit }),
  })

  const load = useCallback(() => {
    api.trashList().then(setItems, (err) => setError(errorText(t, err)))
  }, [t])
  useEffect(load, [load])
  useEffect(() => onChanged((id) => id === 'trash' && load()), [load])
  useSelectionKeys(selection, !error && !!items?.length)

  const where = (n: Node) => whereIs(t, n as Located)
  const sel = items?.find((n) => n.id === selected) ?? null

  async function restore(n: Located) {
    try {
      await api.restore(n.id)
      setSelected(null)
      notifyChanged('trash')
      notifyChanged('starred')
      showToast(t('toast.restored', { folder: where(n) }))
    } catch (err) {
      showToast(errorText(t, err), { error: true })
    }
  }

  if (error) return <p className="form-error" role="alert">{error}</p>
  if (!items) return null
  const info = (n: Node) => setSelected(selected === n.id ? null : n.id)
  const deletable = (n: Located) => canDeleteForever(n.drive)
  const restoreFor = (n: Located) => n.canChange ? () => restore(n) : undefined
  const deleteFor = (n: Located) => deletable(n) ? () => setConfirm(n) : undefined
  return (
    <>
      <PageHead crumbs={[]} title={t('nav.trash')} count={items.length} view={view} setView={setView}
        actions={<>
          {items.some(deletable) && (
            <button type="button" className="btn btn--small btn--danger" onClick={() => setConfirm('empty')}>
              <Icon d={icons.trash} size={16} />
              {t('trash.empty')}
            </button>
          )}
          <SelectionControls selection={selection} count={items.length} />
        </>} />
      <div className="files-row">
        <FileArea label={t('nav.trash')} selection={selection} batch={batchMenu(batch, selection.ids.size, t)}
          forItem={(id) => {
            const node = items.find((n) => n.id === id)
            return node && {
              context: { kind: 'trash', node, drive: node.drive },
              heading: node.name,
              actions: { details: () => setSelected(node.id), restore: restoreFor(node), deleteForever: deleteFor(node) },
            }
          }}>
          {items.length === 0 ? (
            <Empty icon={icons.trash} title={t('empty.trash.title')} body={t('empty.trash.body')} />
          ) : view === 'grid' ? (
            <Grid items={items} selected={selected} onOpen={(n) => setSelected(n.id)} onInfo={info}
              selectedIds={selection.ids} onSelect={selection.toggle} />
          ) : (
            <List items={items} selected={selected} onOpen={(n) => setSelected(n.id)} onInfo={info} trashed location={where}
              selectedIds={selection.ids} onSelect={selection.toggle} />
          )}
        </FileArea>
        {sel && (
          <InfoPanel node={sel} drive={sel.drive} location={where(sel)} readOnly={sel.drive.role === 'viewer'}
            onClose={() => setSelected(null)} onRestore={restoreFor(sel)} onDeleteForever={deleteFor(sel)} />
        )}
      </div>
      <SelectionBar actions={batch} />
      {confirm === 'empty' && (
        <ConfirmDialog title={t('trash.emptyTitle')} body={t('trash.emptyBody')} confirm={t('trash.empty')}
          onClose={() => setConfirm(null)}
          onConfirm={async () => {
            await api.emptyTrash()
            setConfirm(null)
            setSelected(null)
            notifyChanged('trash')
            notifyChanged('starred')
            showToast(t('toast.trashEmptied'))
          }} />
      )}
      {confirm && confirm !== 'empty' && 'submit' in confirm && (
        <ConfirmDialog title={t('trash.deleteSelectedTitle', { count: confirm.count })}
          body={t('trash.deleteSelectedBody')} confirm={t('trash.deleteForever')}
          onClose={() => setConfirm(null)}
          onConfirm={async () => {
            await confirm.submit()
            setConfirm((current) => current === confirm ? null : current)
          }} />
      )}
      {confirm && confirm !== 'empty' && 'id' in confirm && (
        <ConfirmDialog title={t('trash.deleteTitle', { name: displayName(confirm) })} body={t('trash.deleteBody')}
          confirm={t('trash.deleteForever')} onClose={() => setConfirm(null)}
          onConfirm={async () => {
            await api.deleteForever(confirm.id)
            setConfirm(null)
            setSelected(null)
            notifyChanged('trash')
            notifyChanged('starred')
            showToast(t('toast.deletedForever'))
          }} />
      )}
    </>
  )
}
