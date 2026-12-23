import type { PDFPageProxy } from 'pdfjs-dist'
import { useEffect, useState, type CSSProperties } from 'react'
import { useT } from '../i18n'
import { autoSize } from './place'
import type { FieldValue } from './write'

// Field is a form field as pdf.js describes it, with its place on the page
// as shown.
interface Field {
  id: string
  name: string
  label: string
  kind: 'text' | 'choice' | 'check' | 'radio'
  readOnly: boolean
  x: number
  y: number
  w: number
  h: number
  fontSize: number
  align: number
  value: string | string[] // text, the options chosen (as shown), or the button's state
  as: string // what a button means when it is on
  multiline: boolean
  maxLength?: number
  options: string[]
  multiple: boolean
}

// The parts of pdf.js' annotation data used here; it types them as any.
interface Data {
  id: string
  subtype: string
  fieldType?: string
  fieldName?: string
  alternativeText?: string
  fieldValue?: unknown
  hidden?: boolean
  readOnly?: boolean
  noHTML?: boolean
  checkBox?: boolean
  radioButton?: boolean
  exportValue?: string
  buttonValue?: string
  multiLine?: boolean
  multiSelect?: boolean
  maxLen?: number
  textAlignment?: number
  options?: { exportValue: string; displayValue: string }[]
  defaultAppearanceData?: { fontSize?: number }
  rect: number[]
}

function fieldOf(a: Data, page: PDFPageProxy): Field | null {
  if (a.subtype !== 'Widget' || a.hidden || !a.fieldName) return null
  const kind = a.fieldType === 'Tx' ? 'text' : a.fieldType === 'Ch' ? 'choice' : a.checkBox ? 'check' : a.radioButton ? 'radio' : null
  // pdf.js draws these with the page: they can't be filled in.
  if (!kind || a.noHTML || (kind === 'text' && a.readOnly)) return null
  const v = page.getViewport({ scale: 1 })
  const [x0, y0] = v.convertToViewportPoint(a.rect[0], a.rect[1])
  const [x1, y1] = v.convertToViewportPoint(a.rect[2], a.rect[3])
  const h = Math.abs(y1 - y0)
  const options = a.options ?? []
  const list = (Array.isArray(a.fieldValue) ? a.fieldValue : [a.fieldValue]).filter((s): s is string => typeof s === 'string' && s !== '')
  return {
    id: a.id,
    name: a.fieldName,
    label: a.alternativeText || a.fieldName,
    kind,
    readOnly: !!a.readOnly || (kind === 'radio' && !a.buttonValue),
    x: Math.min(x0, x1),
    y: Math.min(y0, y1),
    w: Math.abs(x1 - x0),
    h,
    fontSize: a.defaultAppearanceData?.fontSize || autoSize(!!a.multiLine, h),
    align: a.textAlignment ?? 0,
    value: kind === 'choice' ? list.map((s) => options.find((o) => o.exportValue === s)?.displayValue ?? s) : (list[0] ?? ''),
    as: a.exportValue ?? a.buttonValue ?? '',
    multiline: !!a.multiLine,
    maxLength: a.maxLen || undefined,
    options: options.map((o) => o.displayValue),
    multiple: !!a.multiSelect,
  }
}

// Fields are a page's form fields, over the page, to fill in where they are.
export function Fields({ page, scale, values, disabled, onValue }: {
  page: PDFPageProxy
  scale: number
  values: Record<string, FieldValue>
  disabled: boolean
  onValue: (name: string, v: FieldValue) => void
}) {
  const t = useT()
  const [fields, setFields] = useState<Field[]>([])
  useEffect(() => {
    let live = true
    page.getAnnotations().then(
      (all) => live && setFields((all as Data[]).map((a) => fieldOf(a, page)).filter((f) => f !== null)),
      () => {},
    )
    return () => {
      live = false
    }
  }, [page])

  return fields.map((f) => {
    const v = values[f.name]
    const off = disabled || f.readOnly
    const style: CSSProperties = {
      left: f.x * scale, top: f.y * scale, width: f.w * scale, height: f.h * scale, fontSize: f.fontSize * scale,
      textAlign: (['left', 'center', 'right'] as const)[f.align],
    }
    const common = { 'aria-label': f.label, className: 'fill-field fill-field--' + f.kind + (f.readOnly ? ' fill-field--fixed' : ''), style }
    if (f.kind === 'text') {
      const text = typeof v === 'string' ? v : String(f.value)
      const props = { ...common, value: text, disabled: off, maxLength: f.maxLength, spellCheck: false, autoComplete: 'off' }
      return f.multiline
        ? <textarea key={f.id} {...props} onChange={(e) => onValue(f.name, e.target.value)} />
        : <input key={f.id} type="text" {...props} onChange={(e) => onValue(f.name, e.target.value)} />
    }
    if (f.kind === 'choice') {
      const chosen = Array.isArray(v) ? v : (f.value as string[])
      // A value that isn't in the list still shows.
      const options = [...new Set([...f.options, ...chosen])]
      return f.multiple ? (
        <select key={f.id} {...common} multiple value={chosen} disabled={off}
          onChange={(e) => onValue(f.name, [...e.target.selectedOptions].map((o) => o.value))}>
          {options.map((o) => <option key={o}>{o}</option>)}
        </select>
      ) : (
        <select key={f.id} {...common} value={chosen[0] ?? ''} disabled={off}
          onChange={(e) => onValue(f.name, e.target.value ? [e.target.value] : [])}>
          {!options.includes('') && <option value="" aria-label={t('pdf.noChoice')} />}
          {options.map((o) => <option key={o}>{o}</option>)}
        </select>
      )
    }
    const set = typeof v === 'object' && !Array.isArray(v) ? v : null
    const on = set ? set.on && (f.kind === 'radio' ? set.id === f.id : set.as === f.as) : !!f.as && f.value === f.as
    return (
      <input key={f.id} {...common} style={{ ...style, fontSize: Math.min(f.w, f.h) * scale * 0.85 }} type={f.kind === 'check' ? 'checkbox' : 'radio'}
        name={f.kind === 'radio' ? f.name : undefined} checked={on} disabled={off}
        onChange={(e) => onValue(f.name, { id: f.id, on: e.target.checked, as: f.as })} />
    )
  })
}
