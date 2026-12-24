import { useRef, useState } from 'react'
import { Icon, icons } from '../components/Icon'
import { useT } from '../i18n'
import { fontSize, isText, lineHeight, marks, markWidth, moveBy, scaleBy, type Item, type Size } from './place'

const slack = 4 // px a finger may move and still tap

// Placed is something put on a page: drag it, resize it at its corner, tap
// a text again to change it. With the keyboard: the arrows, + and −, Enter
// and Delete.
export function Placed({ item, scale, page, active, editing, disabled, onSelect, onEdit, onText, onChange, onDelete }: {
  item: Item
  scale: number
  page: Size
  active: boolean
  editing: boolean
  disabled: boolean
  onSelect: () => void
  onEdit: (on: boolean) => void
  onText: (text: string) => void
  onChange: (it: Item, key?: string) => void
  onDelete: () => void
}) {
  const t = useT()
  const [live, setLive] = useState<Item | null>(null)
  const drag = useRef<{ x: number; y: number; size: boolean; was: boolean; now: Item | null } | null>(null)
  const it = live ?? item

  const down = (size: boolean) => (e: React.PointerEvent) => {
    if (editing && !size) return e.stopPropagation()
    if (disabled || !e.isPrimary || e.button) return
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { x: e.clientX, y: e.clientY, size, was: active, now: null }
    onSelect()
  }
  function move(e: React.PointerEvent) {
    const d = drag.current
    if (!d || !e.isPrimary) return
    e.stopPropagation()
    if (!d.now && Math.hypot(e.clientX - d.x, e.clientY - d.y) < slack) return
    const dx = (e.clientX - d.x) / scale
    const dy = (e.clientY - d.y) / scale
    d.now = d.size ? scaleBy(item, Math.max((item.w + dx) / item.w, (item.h + dy) / item.h), page) : moveBy(item, dx, dy, page)
    setLive(d.now)
  }
  function up(e: React.PointerEvent) {
    const d = drag.current
    if (!d || !e.isPrimary) return
    e.stopPropagation()
    drag.current = null
    setLive(null)
    if (e.type === 'pointercancel') return
    if (d.now) onChange(d.now)
    else if (!d.size && d.was && isText(item)) onEdit(true)
  }

  function key(e: React.KeyboardEvent) {
    if (editing || disabled || e.target !== e.currentTarget || e.ctrlKey || e.metaKey || e.altKey) return
    const step = e.shiftKey ? 10 : 1
    const by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key]
    if (by) onChange(moveBy(item, by[0], by[1], page), 'move' + item.id)
    else if (e.key === '+' || e.key === '=') onChange(scaleBy(item, 1.1, page), 'size' + item.id)
    else if (e.key === '-') onChange(scaleBy(item, 1 / 1.1, page), 'size' + item.id)
    else if (e.key === 'Delete' || e.key === 'Backspace') onDelete()
    else if (e.key === 'Enter' && isText(item)) onEdit(true)
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  const font = { fontSize: fontSize(it) * scale, lineHeight }
  return (
    <div role="group" tabIndex={0} data-item={item.id}
      aria-label={t('pdf.item', { name: isText(it) && it.text ? it.text : t(`pdf.${it.kind}`) })}
      className={'placed' + (active ? ' placed--on' : '') + (editing ? ' placed--editing' : '')}
      style={{ left: it.x * scale, top: it.y * scale, width: it.w * scale, height: it.h * scale }}
      onFocus={onSelect} onKeyDown={key} onClick={(e) => e.stopPropagation()}
      onPointerDown={down(false)} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      {it.png && <img src={'data:image/png;base64,' + it.png} alt="" draggable={false} />}
      {(it.kind === 'tick' || it.kind === 'cross') && (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={markWidth} strokeLinecap="round" aria-hidden="true">
          {marks[it.kind].map((line, i) => <polyline key={i} points={line.join(' ')} />)}
        </svg>
      )}
      {isText(it) && (editing ? (
        <textarea autoFocus className="placed__text" style={font} aria-label={t(`pdf.${it.kind}`)} value={it.text} wrap="off" rows={1}
          spellCheck={false} autoComplete="off" onChange={(e) => onText(e.target.value)} onBlur={() => onEdit(false)}
          onFocus={(e) => e.target.setSelectionRange(e.target.value.length, e.target.value.length)}
          onKeyDown={(e) => {
            if (e.key !== 'Escape') return
            e.preventDefault()
            e.stopPropagation()
            e.currentTarget.parentElement?.focus()
          }} />
      ) : (
        <div className="placed__text" style={font}>{it.text}</div>
      ))}
      {active && !disabled && (
        <>
          <button type="button" className="placed__delete" aria-label={t('pdf.delete')} title={t('pdf.delete')}
            onPointerDown={(e) => {
              // Keeps the text's focus, so its blur doesn't come first.
              e.preventDefault()
              e.stopPropagation()
            }} onClick={onDelete}>
            <Icon d={icons.close} size={14} width={2.5} />
          </button>
          <span className="placed__size" aria-hidden="true" onPointerDown={down(true)} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
        </>
      )}
    </div>
  )
}
