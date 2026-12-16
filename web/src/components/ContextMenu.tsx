import { Fragment, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { useT, type MessageKey } from '../i18n'
import { itemMenuEntries, type ItemMenuContext, type ItemMenuId, type MenuActions } from '../itemMenu'
import { fileTypes, Icon, icons } from './Icon'

export interface MenuOptions {
  context: ItemMenuContext
  actions: MenuActions
  heading?: string
  starred?: boolean
  view?: 'grid' | 'list'
  busy?: boolean
}

export function availableMenuEntries(options: MenuOptions) {
  return itemMenuEntries(options.context).filter(({ id }) => options.actions[id])
}

const presentation: Record<ItemMenuId, readonly [MessageKey, string, string?]> = {
  open: ['info.open', icons.eye, 'Enter'],
  share: ['info.share', icons.share],
  download: ['info.download', icons.download],
  rename: ['info.rename', icons.pencil, 'F2'],
  move: ['info.move', icons.move],
  star: ['info.star', icons.star],
  details: ['menu.details', icons.info, 'Alt+Enter'],
  trash: ['info.delete', icons.trash, 'Delete'],
  restore: ['info.restore', icons.restore],
  deleteForever: ['trash.deleteForever', icons.trash],
  newFolder: ['folder.newTitle', icons.folderAdd],
  upload: ['add.upload', icons.upload],
  uploadFolder: ['add.uploadFolder', icons.cloudUpload],
  newDocument: ['menu.newDocument', fileTypes.text.d],
  newSpreadsheet: ['menu.newSpreadsheet', fileTypes.sheet.d],
  grid: ['view.gridAria', icons.grid],
  list: ['view.listAria', icons.list],
}

export function ContextMenu({ options, x, y, onClose }: {
  options: MenuOptions
  x: number
  y: number
  onClose: (restoreFocus?: boolean) => void
}) {
  const t = useT()
  const ref = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  close.current = onClose
  const { actions, context, heading, starred, view, busy } = options
  const entries = availableMenuEntries(options)
  const [active, setActive] = useState<ItemMenuId>()
  const activeId = entries.some(({ id }) => id === active) ? active : entries[0]?.id
  const items = () => [...(ref.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])]

  useLayoutEffect(() => {
    const menu = ref.current!
    const position = () => {
      const { width, height } = menu.getBoundingClientRect()
      const edge = 4
      const fit = (point: number, size: number, limit: number) =>
        Math.max(edge, Math.min(point + size + edge > limit ? point - size : point, limit - size - edge))
      menu.style.left = `${fit(x, width, document.documentElement.clientWidth)}px`
      menu.style.top = `${fit(y, height, document.documentElement.clientHeight)}px`
    }
    position()
    const observer = new ResizeObserver(position)
    observer.observe(menu)
    window.addEventListener('resize', position)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', position)
    }
  }, [x, y])

  useLayoutEffect(() => {
    const menu = ref.current!
    if (!menu.contains(document.activeElement)) menu.querySelector<HTMLButtonElement>('[tabindex="0"]')?.focus()
  }, [activeId, x, y])

  useEffect(() => {
    const outside = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) close.current()
    }
    document.addEventListener('pointerdown', outside, true)
    return () => document.removeEventListener('pointerdown', outside, true)
  }, [])

  function keys(e: KeyboardEvent<HTMLDivElement>) {
    e.stopPropagation()
    if (e.key === 'Escape' || e.key === 'Tab') {
      if (e.key === 'Escape') e.preventDefault()
      onClose()
      return
    }
    const all = items()
    const i = all.indexOf(document.activeElement as HTMLButtonElement)
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1
      : e.key === 'ArrowDown' ? (i + 1) % all.length
      : e.key === 'ArrowUp' ? (i - 1 + all.length) % all.length : -1
    if (next < 0) return
    e.preventDefault()
    all[next]?.focus()
  }

  return createPortal(
    <div ref={ref} role="menu" aria-label={heading || t('menu.label')} className="context-menu"
      onKeyDown={keys} onContextMenu={(e) => e.preventDefault()}
      onBlur={(e) => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) onClose(false) }}>
      {heading && <div className="context-menu__heading" aria-hidden="true">{heading}</div>}
      {entries.map(({ id, group }, index) => {
        const [key, icon, shortcut] = presentation[id]
        const label = id === 'download' && context.kind === 'selection' ? t('info.zip')
          : id === 'star' && starred ? t('info.unstar')
          : ['share', 'move', 'rename'].includes(id) ? t(key) + '…' : t(key)
        const danger = id === 'trash' || id === 'deleteForever'
        return (
          <Fragment key={id}>
            {index > 0 && group !== entries[index - 1].group && <div role="separator" className="context-menu__separator" />}
            <button type="button" role="menuitem" className={danger ? 'context-menu__danger' : undefined}
              tabIndex={id === activeId ? 0 : -1} aria-keyshortcuts={shortcut} aria-disabled={busy || undefined}
              aria-current={view === id || undefined} onFocus={() => setActive(id)}
              onClick={() => {
                if (busy) return
                onClose()
                actions[id]?.()
              }}>
              <Icon d={icon} size={16} />
              <span>{label}</span>
              {(shortcut || view === id) && <kbd aria-hidden="true">{view === id ? '✓' : shortcut === 'Delete' ? 'Del' : shortcut}</kbd>}
            </button>
          </Fragment>
        )
      })}
    </div>,
    document.body,
  )
}
