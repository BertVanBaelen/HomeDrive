import { useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode, type Ref } from 'react'
import type { Drive, Located, Node, SortKey } from '../api'
import { displayName, formatSize, formatWhen } from '../format'
import { plural, useLocale, useT, type Locale, type MessageKey, type Translate } from '../i18n'
import { drivePath, folderPath, useBackLayer } from '../router'
import { ownsKeys, type useSelection } from '../selection'
import { availableMenuEntries, ContextMenu, type MenuOptions } from './ContextMenu'
import { fileTypes, Icon, icons } from './Icon'
import { linkByline } from './LinkCard'
import { Link } from './Shell'
import { Thumb } from './Thumb'

export type View = 'grid' | 'list'
export interface Sort {
  key: SortKey
  desc: boolean
}

// Per-browser conveniences; storage may be unavailable (private mode).
function stored<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key)
    return v ? (JSON.parse(v) as T) : fallback
  } catch {
    return fallback
  }
}
function store(key: string, v: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(v))
  } catch {
    // ignore
  }
}

export function useViewPrefs() {
  const [view, setViewState] = useState<View>(() => stored('hd.view', 'grid'))
  const [sort, setSortState] = useState<Sort>(() => stored('hd.sort', { key: 'name', desc: false }))
  const setView = (v: View) => {
    setViewState(v)
    store('hd.view', v)
  }
  const setSort = (s: Sort) => {
    setSortState(s)
    store('hd.sort', s)
  }
  return { view, setView, sort, setSort }
}

// driveLabel is what a drive is called: My Files, the shared drive's name,
// or the shared item's name.
export function driveLabel(t: Translate, d: Drive): string {
  return d.kind === 'personal' ? t('nav.myFiles') : d.name
}

// driveIcon is the icon for a drive's top folder; a shared item has none.
export function driveIcon(d: Drive): string | undefined {
  if (d.kind === 'share') return undefined
  return d.kind === 'personal' ? icons.home : icons.family
}

// hrefFor is a folder's URL: drive tops have short ones.
export function hrefFor(id: string, drives: Drive[]): string {
  const d = drives.find((x) => x.rootId === id)
  if (d) return d.kind === 'personal' ? '/' : drivePath(d.id)
  return folderPath(id)
}

// whereIs is "My Files / Documents" for an item listed outside its folder,
// "Shared with me / Holiday" inside something shared with the user.
export function whereIs(t: Translate, n: Located): string {
  if (n.drive.kind === 'share') return [t('nav.sharedWithMe'), ...n.path.map((c) => c.name)].join(' / ')
  return [driveLabel(t, n.drive), ...n.path.slice(1).map((c) => c.name)].join(' / ')
}

export function ViewToggle({ view, setView }: { view: View; setView: (v: View) => void }) {
  const t = useT()
  return (
    <div role="group" aria-label={t('view.label')} className="toggle">
      <button type="button" aria-label={t('view.gridAria')} aria-pressed={view === 'grid'} onClick={() => setView('grid')}>
        <Icon d={icons.grid} size={16} />
        <span>{t('view.grid')}</span>
      </button>
      <button type="button" aria-label={t('view.listAria')} aria-pressed={view === 'list'} onClick={() => setView('list')}>
        <Icon d={icons.list} size={16} />
        <span>{t('view.list')}</span>
      </button>
    </div>
  )
}

export interface Crumb {
  id?: string
  href?: string
  name: string
  // icon marks a drive's top folder (home for My Files).
  icon?: string
}

// PageHead is breadcrumb + back, title + count, page actions and the view
// toggle. note replaces the item count; the toggle shows when setView is set.
export function PageHead({
  crumbs,
  title,
  count = 0,
  note,
  view,
  setView,
  actions,
}: {
  crumbs: Crumb[]
  title: string
  count?: number
  note?: string
  view?: View
  setView?: (v: View) => void
  actions?: ReactNode
}) {
  const t = useT()
  const parent = crumbs.length > 1 ? crumbs[crumbs.length - 2] : null
  const parentHref = parent?.href
  const backLabel = parent ? t('crumbs.backTo', { name: parent.name }) : t('crumbs.back')
  return (
    <div className="page-head">
      <div className="page-head__text">
        {crumbs.length > 0 && (
          <nav aria-label={t('crumbs.label')} className="crumbs">
            {parentHref ? (
              <Link className="back-btn" href={parentHref} navigation="up" aria-label={backLabel}>
                <Icon d={icons.back} size={18} />
                <span className="back-btn__label">{backLabel}</span>
              </Link>
            ) : (
              <button type="button" className="back-btn" disabled aria-label={backLabel}>
                <Icon d={icons.back} size={18} />
                <span className="back-btn__label">{backLabel}</span>
              </button>
            )}
            <ol>
              {crumbs.map((c, i) => {
                const here = i === crumbs.length - 1
                const inner = (
                  <>
                    {c.icon && <Icon d={c.icon} size={16} />}
                    {c.name}
                  </>
                )
                return (
                  <li key={i}>
                    {i > 0 && <Icon d={icons.chevronRight} size={14} stroke="#9ca3af" />}
                    {here || !c.href ? (
                      <span className="crumb" aria-current={here ? 'page' : undefined}>{inner}</span>
                    ) : (
                      <Link className="crumb" href={c.href} navigation="up">{inner}</Link>
                    )}
                  </li>
                )
              })}
            </ol>
          </nav>
        )}
        <div className="page-title">
          <h1>{title}</h1>
          <span>{note ?? plural(t, 'count.items', count)}</span>
        </div>
      </div>
      <div className="page-head__actions">
        {actions}
        {view && setView && <ViewToggle view={view} setView={setView} />}
      </div>
    </div>
  )
}

export function Empty({ icon, title, body, children }: { icon: string; title: string; body: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <Icon d={icon} size={40} stroke="#6b7280" />
      <strong>{title}</strong>
      <span>{body}</span>
      {children}
    </div>
  )
}

type MenuAnchor = { id?: string; trigger: HTMLElement; fallback: HTMLElement; x: number; y: number }

// One delegated scope for cards, table rows and the folder background.
export function FileArea({ label, areaRef, children, forItem, background, selection, batch }: {
  label?: string
  areaRef?: Ref<HTMLElement>
  children: ReactNode
  forItem: (id: string) => MenuOptions | undefined
  background?: MenuOptions
  selection?: Pick<ReturnType<typeof useSelection>, 'ids' | 'selectOnly' | 'clear'>
  batch?: MenuOptions
}) {
  const [anchor, setAnchor] = useState<MenuAnchor>()
  const lastTouch = useRef(false)
  const rowOf = (target: EventTarget | null) => (target as Element | null)?.closest<HTMLElement>('[data-node]')
  const triggerFor = (row: HTMLElement) => row.querySelector<HTMLElement>('.row__open, .card__open') ?? row
  const forTarget = (id?: string) => id
    ? selection?.ids.has(id) && selection.ids.size > 1 ? batch : forItem(id)
    : background
  const options = anchor && forTarget(anchor.id)
  const hasMenu = !!options && availableMenuEntries(options).length > 0
  const close = (restoreFocus = true) => {
    setAnchor(undefined)
    if (restoreFocus && anchor) {
      const target = anchor.trigger.isConnected ? anchor.trigger : anchor.fallback
      if (target.isConnected) target.focus({ preventScroll: true })
    }
  }
  // Right-click can open both in one render; register the selection first.
  useBackLayer(!!selection?.ids.size, () => selection?.clear())
  useBackLayer(hasMenu, close)
  useLayoutEffect(() => {
    if (anchor && !hasMenu) {
      setAnchor(undefined)
      if (anchor.fallback.isConnected) anchor.fallback.focus({ preventScroll: true })
    }
  }, [anchor, hasMenu])

  function show(row: HTMLElement | null | undefined, area: HTMLElement, x: number, y: number, focused?: HTMLElement) {
    const id = row?.dataset.node
    const menu = forTarget(id)
    if (!menu || !availableMenuEntries(menu).length) return false
    if (id && selection && !selection.ids.has(id)) selection.selectOnly(id)
    if (!id) selection?.clear()
    setAnchor({ id, trigger: focused ?? (row ? triggerFor(row) : area), fallback: area, x, y })
    return true
  }

  return (
    <section ref={areaRef} className={background ? 'files files--context-background' : 'files'} aria-label={label}
      tabIndex={background ? 0 : -1} data-selection-scope={background && selection ? 'self' : undefined}
      onPointerDownCapture={(e) => { lastTouch.current = e.pointerType === 'touch' }}
      onContextMenu={(e) => {
        if (!ownsKeys(e)) return
        const target = e.target as Element
        const row = rowOf(target)
        const control = target.closest<HTMLElement>('button, a')
        if (!row && (!background || control || target.closest('nav'))) return
        if (e.nativeEvent instanceof PointerEvent && e.nativeEvent.pointerType
          ? e.nativeEvent.pointerType === 'touch' : lastTouch.current) {
          e.preventDefault()
          return
        }
        if (show(row, e.currentTarget, e.clientX, e.clientY, control ?? undefined)) e.preventDefault()
      }}
      onKeyDown={(e) => {
        if (!ownsKeys(e) || e.nativeEvent.isComposing || e.ctrlKey || e.metaKey) return
        const target = e.target as HTMLElement
        const row = rowOf(target)
        const { key } = e
        if (!e.altKey && (key === 'ContextMenu' || (key === 'F10' && e.shiftKey))) {
          if (!row && target !== e.currentTarget) return
          const rect = target.getBoundingClientRect()
          if (show(row, e.currentTarget, rect.left, rect.bottom, target)) e.preventDefault()
          return
        }
        if (e.shiftKey || (row ? target !== triggerFor(row) : target !== e.currentTarget)) return
        // A focused Open button already handles unmodified Enter natively.
        const id = e.altKey ? key === 'Enter' && 'details'
          : key === 'F2' ? 'rename' : key === 'Delete' ? 'trash' : key === 'Enter' && !row && 'open'
        if (!id) return
        const focusedId = row?.dataset.node
        const selectedId = selection?.ids.size === 1 ? selection.ids.values().next().value : undefined
        const targetId = focusedId ?? selectedId
        const useBatch = id === 'trash' && selection && selection.ids.size > 1 &&
          (!focusedId || selection.ids.has(focusedId))
        const active = useBatch ? batch : targetId ? forItem(targetId) : undefined
        const run = active?.actions[id]
        if (!active || active.busy || !run || !availableMenuEntries(active).some((entry) => entry.id === id)) return
        e.preventDefault()
        if (!e.repeat) run()
      }}>
      {children}
      {anchor && options && hasMenu && <ContextMenu key={anchor.id ?? ''} options={options} x={anchor.x} y={anchor.y} onClose={close} />}
    </section>
  )
}

// A light stagger on first appearance, capped so long lists are quick.
const delay = (i: number) => ({ animationDelay: `${Math.min(i, 8) * 15}ms` })

function sizeLabel(n: Node, t: Translate, locale: Locale) {
  return n.kind === 'folder' ? plural(t, 'count.items', n.childCount ?? 0) : formatSize(n.size, locale)
}

function StarMark() {
  const t = useT()
  return (
    <svg role="img" aria-label={t('item.starred')} width="14" height="14" viewBox="0 0 24 24" fill="#f59e0b" stroke="#f59e0b"
      strokeWidth="1.5" strokeLinejoin="round" className="star-mark">
      <path d={icons.star} />
    </svg>
  )
}

// SharedMark tells those who can share that an item is shared.
function SharedMark() {
  const t = useT()
  return (
    <svg role="img" aria-label={t('item.shared')} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#166534"
      strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="star-mark">
      <path d={icons.shared} />
    </svg>
  )
}

interface ItemsProps<T extends Node> {
  items: T[]
  selected: string | null
  onOpen: (n: T) => void
  // Without onInfo there is no ⓘ button (link visitors).
  onInfo?: (n: T) => void
  selectedIds?: Set<string>
  onSelect?: (id: string, range: boolean) => void
}

type TouchPress = {
  button: HTMLButtonElement
  pointer: number
  x: number
  y: number
  timer?: ReturnType<typeof setTimeout>
  blockClick: boolean
}

function stopPress(press: TouchPress) {
  clearTimeout(press.timer)
  press.timer = undefined
}

// Share activation between rows and cards; only the actual open button
// participates, not the independent selection or info controls.
function useItemActivation<T extends Node>(onOpen: ItemsProps<T>['onOpen'], onSelect: ItemsProps<T>['onSelect'], selecting: boolean) {
  const touch = useRef<TouchPress>(null)
  const select = useRef(onSelect)
  select.current = onSelect
  useLayoutEffect(() => () => { if (touch.current) stopPress(touch.current) }, [])

  return (n: T): ButtonHTMLAttributes<HTMLButtonElement> => {
    if (!onSelect) return { onClick: () => onOpen(n) }
    return {
      onPointerDown(e) {
        const previous = touch.current
        if (previous) {
          stopPress(previous)
          if (e.pointerType === 'touch' && !e.isPrimary) {
            previous.blockClick = true
            return
          }
        }
        touch.current = null
        if (e.pointerType !== 'touch' || !e.isPrimary || e.button !== 0) return
        const press: TouchPress = {
          button: e.currentTarget, pointer: e.pointerId, x: e.clientX, y: e.clientY, blockClick: false,
        }
        touch.current = press
        press.timer = setTimeout(() => {
          press.timer = undefined
          if (!press.button.isConnected || !select.current) return
          press.blockClick = true
          select.current(n.id, false)
          navigator.vibrate?.(20)
        }, 500)
      },
      onPointerMove(e) {
        const press = touch.current
        if (press?.pointer !== e.pointerId || Math.hypot(press.x - e.clientX, press.y - e.clientY) <= 8) return
        stopPress(press)
        press.blockClick = true
      },
      onPointerUp(e) {
        const press = touch.current
        if (press?.pointer === e.pointerId) stopPress(press)
      },
      onPointerCancel(e) {
        const press = touch.current
        if (press?.pointer !== e.pointerId) return
        stopPress(press)
        press.blockClick = true
      },
      onLostPointerCapture(e) {
        const press = touch.current
        if (press?.pointer !== e.pointerId || press.timer === undefined) return
        stopPress(press)
        press.blockClick = true
      },
      onClick(e) {
        if (e.detail) {
          const press = touch.current
          const fromTouch = press?.button === e.currentTarget ||
            (e.nativeEvent instanceof PointerEvent && e.nativeEvent.pointerType === 'touch')
          touch.current = null
          if (press) stopPress(press)
          if (fromTouch && press?.button === e.currentTarget && press.blockClick) return
          if (e.shiftKey || e.ctrlKey || e.metaKey || (fromTouch && selecting)) {
            onSelect(n.id, e.shiftKey)
            return
          }
        }
        onOpen(n)
      },
    }
  }
}

// Grid shows items as cards. meta replaces the line under the name.
export function Grid<T extends Node>({
  items,
  selected,
  onOpen,
  onInfo,
  meta: metaFor,
  selectedIds,
  onSelect,
}: ItemsProps<T> & { meta?: (n: T) => string }) {
  const t = useT()
  const locale = useLocale()
  const activate = useItemActivation(onOpen, onSelect, !!selectedIds?.size)
  return (
    <div className="grid" data-selection-scope={onSelect ? '' : undefined}>
      {items.map((n, i) => {
        const type = fileTypes[n.type]
        const name = displayName(n)
        let meta: string
        if (metaFor) meta = metaFor(n)
        else if (n.link) meta = `${linkByline(n.link)} · ${formatWhen(n.modifiedAt, t, locale)}`
        else {
          const size = sizeLabel(n, t, locale)
          const when = formatWhen(n.modifiedAt, t, locale)
          meta = n.kind === 'folder' ? `${size} · ${when}` : `${t(`short.${n.type}` as MessageKey)} · ${size} · ${when}`
        }
        return (
          <div key={n.id} data-node={n.id}
            className={'card' + (selected === n.id ? ' is-selected' : '') + (selectedIds?.has(n.id) ? ' is-multi-selected' : '')}
            style={delay(i)}>
            {onSelect && (
              <button type="button"
                className={'selection-circle' + (selectedIds?.has(n.id) ? ' is-on' : '')}
                aria-label={t(selectedIds?.has(n.id) ? 'selection.remove' : 'selection.add', { name })}
                aria-pressed={selectedIds?.has(n.id) ?? false}
                onClick={(e) => onSelect(n.id, e.shiftKey)}>
                {selectedIds?.has(n.id) && <span aria-hidden="true">✓</span>}
              </button>
            )}
            <button type="button" {...activate(n)} className={'card__open' + (onSelect ? ' selectable-item' : '')}
              aria-label={n.kind === 'folder' ? t('item.openFolder', { name }) : t('item.open', { name })}>
              <Thumb node={n} />
              <span className="card__title">
                <Icon d={type.d} size={18} stroke={type.c} fill={n.kind === 'folder' ? '#fef9c3' : 'none'} />
                <span className="card__name">{name}</span>
              </span>
              <span className="card__meta">
                {n.starred && <StarMark />}
                {n.shared && <SharedMark />}
                <span>{meta}</span>
              </span>
            </button>
            {onInfo && (
              <button type="button" className="round-btn" aria-label={t('item.info', { name })} aria-pressed={selected === n.id}
                onClick={() => onInfo(n)}>
                <Icon d={icons.info} />
              </button>
            )}
          </div>
        )
      })}
    </div>
  )
}

// List shows items as table rows. location adds a column (titled
// locationLabel); date replaces the Modified column.
export function List<T extends Node>({
  items,
  selected,
  sort,
  setSort,
  onOpen,
  onInfo,
  trashed,
  location,
  locationLabel,
  date,
  selectedIds,
  onSelect,
}: ItemsProps<T> & {
  sort?: Sort
  setSort?: (s: Sort) => void
  trashed?: boolean
  location?: (n: T) => string
  locationLabel?: string
  date?: { label: string; at: (n: T) => string }
}) {
  const t = useT()
  const locale = useLocale()
  const activate = useItemActivation(onOpen, onSelect, !!selectedIds?.size)
  const col = (key: SortKey, label: string) => {
    if (!sort || !setSort) return <span>{label}</span>
    const active = sort.key === key
    return (
      <button type="button" aria-sort={active ? (sort.desc ? 'descending' : 'ascending') : undefined}
        onClick={() => setSort({ key, desc: active ? !sort.desc : key !== 'name' })}>
        {label}
        {active ? (sort.desc ? ' ↓' : ' ↑') : ''}
      </button>
    )
  }
  const variant = trashed ? ' table--trash' : location ? ' table--located' : ''
  const dateLabel = date ? date.label : trashed ? t('info.deleted') : null
  const dateOf = (n: T) => (date ? date.at(n) : trashed ? n.trashedAt! : n.modifiedAt)
  return (
    <div className={'table' + variant} data-selection-scope={onSelect ? '' : undefined}>
      <div className="table__inner">
        <div className="table__head">
          <span className="table__select-space" aria-hidden="true" />
          <div className="table__cols">
            {col('name', t('col.name'))}
            {dateLabel ? <span>{dateLabel}</span> : col('modified', t('col.modified'))}
            {!trashed && col('size', t('col.size'))}
            {location && <span>{locationLabel ?? t('col.location')}</span>}
          </div>
          <span />
        </div>
        {items.map((n, i) => {
          const type = fileTypes[n.type]
          const name = displayName(n)
          return (
            <div key={n.id} data-node={n.id}
              className={'row' + (selected === n.id ? ' is-selected' : '') + (selectedIds?.has(n.id) ? ' is-multi-selected' : '')} style={delay(i)}>
              {onSelect && (
                <button type="button"
                  className={'selection-circle selection-circle--row' + (selectedIds?.has(n.id) ? ' is-on' : '')}
                  aria-label={t(selectedIds?.has(n.id) ? 'selection.remove' : 'selection.add', { name })}
                  aria-pressed={selectedIds?.has(n.id) ?? false}
                  onClick={(e) => onSelect(n.id, e.shiftKey)}>
                  {selectedIds?.has(n.id) && <span aria-hidden="true">✓</span>}
                </button>
              )}
              <button type="button" {...activate(n)} className={'row__open' + (onSelect ? ' selectable-item' : '')}
                aria-label={n.kind === 'folder' ? t('item.openFolder', { name }) : t('item.open', { name })}>
                <span className="row__name">
                  <Icon d={type.d} stroke={type.c} fill={n.kind === 'folder' ? '#fef9c3' : 'none'} />
                  <span data-motion-name>{name}</span>
                  {n.starred && <StarMark />}
                  {n.shared && <SharedMark />}
                </span>
                <span className="row__cell">{formatWhen(dateOf(n), t, locale)}</span>
                {!trashed && <span className="row__cell">{sizeLabel(n, t, locale)}</span>}
                {location && <span className="row__cell">{location(n)}</span>}
              </button>
              <div className="row__actions">
                {onInfo && (
                  <button type="button" className="round-btn" aria-label={t('item.info', { name })}
                    aria-pressed={selected === n.id} onClick={() => onInfo(n)}>
                    <Icon d={icons.info} size={18} />
                  </button>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

// Rail is the vertical "You are here" breadcrumb next to the list.
export function Rail({ crumbs }: { crumbs: Crumb[] }) {
  const t = useT()
  return (
    <nav aria-label={t('rail.label')} className="rail">
      <span className="rail__title">{t('rail.here')}</span>
      {crumbs.map((c, d) => {
        const last = d === crumbs.length - 1
        return (
          <Link key={d} href={c.href ?? '/'} navigation="up" className="rail__item" aria-current={last ? 'page' : undefined}
            data-rail-id={c.id}
            style={{ paddingLeft: `${10 + d * 16}px` }}>
            {d > 0 && <span aria-hidden="true" className="rail__line" style={{ left: `${d * 16 - 2}px` }} />}
            {c.icon ? <Icon d={c.icon} size={18} /> : <Icon d={icons.folder} size={18} stroke="#a16207" fill="#fef9c3" />}
            <span data-motion-name>{c.name}</span>
          </Link>
        )
      })}
    </nav>
  )
}

// QuickAccess shows starred folders at the top of My Files.
export function QuickAccess({ folders, drives }: { folders: Located[]; drives: Drive[] }) {
  const t = useT()
  if (!folders.length) return null
  return (
    <section aria-label={t('quick.title')} className="quick">
      <h2>{t('quick.title')}</h2>
      <div className="quick__grid">
        {folders.map((f, i) => (
          <Link key={f.id} href={hrefFor(f.id, drives)} className="quick__item" style={delay(i)}>
            <Icon d={icons.folder} size={24} stroke="#a16207" fill="#fef9c3" />
            <span>
              <strong>{f.name}</strong>
              <span>{plural(t, 'count.items', f.childCount ?? 0)}</span>
            </span>
          </Link>
        ))}
      </div>
    </section>
  )
}
