import {
  concatTransformationMatrix, degrees, drawObject, layoutMultilineText, LineCapStyle, PDFArray, PDFBool, PDFCheckBox, PDFDict, PDFDocument, PDFDropdown,
  PDFName, PDFNumber, PDFOptionList, PDFRadioGroup, PDFHexString, PDFRef, PDFSignature, PDFStream, PDFString, PDFTextField, popGraphicsState,
  pushGraphicsState, rgb, type PDFField, type PDFFont, type PDFPage, type PDFWidgetAnnotation,
} from '@cantoo/pdf-lib'
import fontkit from '@cantoo/fontkit'
import { autoSize, baseline, fontSize, isText, lineHeight, marks, markWidth, toPage, type Item, type PageBox } from './place'

// Writes what was filled in and placed into the pages of a PDF. Nothing
// stays a form field: the result looks the same in every app.

// FieldValue is a field's new value: text, the options chosen (as shown),
// or for check boxes and radio buttons the annotation (its pdf.js ID)
// that was switched, and whether it is on. (as is what it means, for the
// page to show boxes that go together.)
export type FieldValue = string | string[] | { id: string; on: boolean; as?: string }

export interface Filled {
  values: Record<string, FieldValue> // by field name
  items: Item[]
  boxes: Record<number, PageBox> // by page number, for the pages with items
}

// UnwritableError is for text with characters the font doesn't have.
export class UnwritableError extends Error {
  chars: string
  constructor(chars: string) {
    super('characters the font lacks: ' + chars)
    this.chars = chars
  }
}

// TooLongError is for text that doesn't fit in its field, even written small.
export class TooLongError extends Error {
  field: string
  constructor(field: string) {
    super('text too long for ' + field)
    this.field = field
  }
}

const ink = rgb(0.067, 0.094, 0.153)
const name = (s: string) => PDFName.of(s)

// isSigned tells whether a digital signature is in the PDF; changing the
// file would break it. An empty signature field doesn't count.
export async function isSigned(bytes: Uint8Array): Promise<boolean> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false })
  return doc.getForm().getFields().some((f) => f instanceof PDFSignature && !!f.acroField.V())
}

export async function writePdf(bytes: Uint8Array, fontBytes: Uint8Array, { values, items, boxes }: Filled): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false })
  doc.setModificationDate(new Date())
  doc.registerFontkit(fontkit)
  const font = await doc.embedFont(fontBytes, { subset: true })
  const known = new Set(font.getCharacterSet())
  const lacking = (s: string) => [...s].filter((c) => c !== '\n' && !known.has(c.codePointAt(0)!))

  const texts = [...Object.values(values).flatMap((v) => (typeof v === 'string' || Array.isArray(v) ? v : [])), ...items.map((it) => it.text ?? '')]
  const missing = new Set(texts.flatMap((s) => lacking(clean(s))))
  if (missing.size) throw new UnwritableError([...missing].join(' '))

  fillFields(doc, font, values, (s) => !lacking(s).length)
  for (const it of items) await drawItem(doc, font, it, boxes[it.page])
  return doc.save({ updateFieldAppearances: false })
}

const clean = (s: string) => s.normalize('NFC').replace(/\r\n?/g, '\n').replace(/\t/g, '    ')

function fillFields(doc: PDFDocument, font: PDFFont, values: Record<string, FieldValue>, writable: (s: string) => boolean) {
  const raw = doc.catalog.lookup(name('AcroForm'))
  if (!(raw instanceof PDFDict)) {
    if (Object.keys(values).length) throw new Error('the form is gone')
    return
  }
  adoptWidgets(doc)
  // The pictures of the fields may be out of date when the form says so.
  const stale = raw.lookup(name('NeedAppearances')) === PDFBool.True
  const fields = doc.getForm().getFields()
  const todo = new Set(Object.keys(values))
  for (const f of fields) {
    const v = values[f.getName()]
    if (v === undefined) {
      refresh(doc, f, font, stale, writable)
      continue
    }
    if (typeof v === 'string' && f instanceof PDFTextField) {
      f.disableRichFormatting()
      f.setText(clean(v))
      drawText(doc, f, font)
    } else if (Array.isArray(v) && (f instanceof PDFDropdown || f instanceof PDFOptionList)) {
      if (v.length) f.select(v.map(clean))
      else f.clear()
      drawText(doc, f, font)
    } else if (typeof v === 'object' && !Array.isArray(v) && (f instanceof PDFCheckBox || f instanceof PDFRadioGroup)) {
      if (!setButton(doc, f, v)) continue
    } else continue
    todo.delete(f.getName())
  }
  // Rather no file than one that silently lacks what was filled in.
  if (todo.size) throw new Error('fields not found: ' + [...todo].join(', '))
  flatten(doc, fields)
}

// adoptWidgets adds fields that are on a page but, against the rules, not in
// the form's list, so they are filled in like the others.
function adoptWidgets(doc: PDFDocument) {
  const { acroForm } = doc.getForm()
  const listed = new Set(acroForm.getFields().map(([, ref]) => ref))
  for (const page of doc.getPages()) {
    for (let [ref, dict] of widgetsOf(page)) {
      // Up to the field the widget belongs to; a file can't make it a circle.
      for (let depth = 0; depth < 50; depth++) {
        const up = dict.get(name('Parent'))
        const parent = dict.lookup(name('Parent'))
        if (!(up instanceof PDFRef) || !(parent instanceof PDFDict)) break
        ref = up
        dict = parent
      }
      if (!ref || listed.has(ref) || !dict.has(name('T'))) continue
      listed.add(ref)
      acroForm.addField(ref)
    }
  }
}

function widgetsOf(page: PDFPage): [PDFRef | undefined, PDFDict][] {
  const annots = page.node.Annots()
  const out: [PDFRef | undefined, PDFDict][] = []
  for (let i = 0; i < (annots?.size() ?? 0); i++) {
    const ref = annots!.get(i)
    const dict = annots!.lookup(i)
    if (dict instanceof PDFDict && dict.lookup(name('Subtype')) === name('Widget')) out.push([ref instanceof PDFRef ? ref : undefined, dict])
  }
  return out
}

// refresh draws a field nobody changed, when it has no picture (or an old
// one). A value it can't draw keeps the picture there is.
function refresh(doc: PDFDocument, f: PDFField, font: PDFFont, stale: boolean, writable: (s: string) => boolean) {
  try {
    if (f instanceof PDFTextField) {
      const text = f.getText()
      if (text && writable(text) && (stale || f.needsAppearancesUpdate())) drawText(doc, f, font)
    } else if (f instanceof PDFDropdown || f instanceof PDFOptionList) {
      const chosen = f.getSelected()
      if (chosen.length && chosen.every(writable) && (stale || f.needsAppearancesUpdate())) drawText(doc, f, font)
    }
  } catch (err) {
    console.warn('field kept as it was', f.getName(), err)
  }
}

// drawText makes the picture of a field with text, at the size its form asks
// for, or smaller when that doesn't fit. Left alone, pdf-lib cuts off what
// doesn't fit, and fills a field without a size with letters as big as it.
function drawText(doc: PDFDocument, f: PDFTextField | PDFDropdown | PDFOptionList, font: PDFFont) {
  const multiline = f instanceof PDFTextField && f.isMultiline()
  const combed = f instanceof PDFTextField && f.isCombed()
  const text = f instanceof PDFTextField ? (f.getText() ?? '') : f instanceof PDFDropdown ? (f.getSelected()[0] ?? '') : ''
  for (const w of combed ? [] : f.acroField.getWidgets()) {
    const own = [w.dict, f.acroField.dict, doc.getForm().acroForm.dict].map((d) => d.lookup(name('DA')))
    const da = own.find((o) => o instanceof PDFString || o instanceof PDFHexString)?.decodeText() ?? ''
    const tf = /\/\S+\s+(-?[\d.]+)\s+Tf/
    const rect = w.getRectangle()
    const turned = (w.getAppearanceCharacteristics()?.getRotation() ?? 0) % 180 !== 0
    const [width, height] = (turned ? [rect.height, rect.width] : [rect.width, rect.height]).map((n) => n - 2 * ((w.getBorderStyle()?.getWidth() ?? 0) + 1))
    const fits = (size: number) => {
      if (!multiline) return font.widthOfTextAtSize(text, size) <= width
      const { lines, lineHeight } = layoutMultilineText(text, { alignment: f.getAlignment(), fontSize: size, font, bounds: { x: 0, y: 0, width, height } })
      return lines.length * lineHeight <= height && lines.every((l) => l.width <= width)
    }
    let size = Number(tf.exec(da)?.[1]) || autoSize(multiline || f instanceof PDFOptionList, turned ? rect.width : rect.height)
    while (text && !fits(size)) {
      if (size <= 4) throw new TooLongError(f.acroField.dict.lookupMaybe(name('TU'), PDFString, PDFHexString)?.decodeText() ?? f.getName())
      size = Math.max(4, size - 0.5)
    }
    w.setDefaultAppearance(`${da.replace(tf, '')} /Inter ${size} Tf`)
  }
  f.updateAppearances(font)
}

// setButton switches a check box or radio button. Boxes of one field with
// the same meaning go together. It is false when the button isn't found.
function setButton(doc: PDFDocument, f: PDFCheckBox | PDFRadioGroup, { id, on }: { id: string; on: boolean }): boolean {
  const widgets = f.acroField.getWidgets()
  const chosen = widgets.find((w) => idOf(doc, w) === id)
  if (!chosen) return false
  const state = chosen.getOnValue()
  for (const w of widgets) {
    const own = w.getOnValue()
    const hit = on && (w === chosen || (f instanceof PDFCheckBox && !!state && own === state))
    w.setAppearanceState(hit && own ? own : name('Off'))
    // A button without pictures gets a plain tick.
    if (hit && !own) w.dict.set(name('HdTick'), PDFBool.True)
  }
  return true
}

// idOf is the ID pdf.js gives an annotation: "12R", or "12R3" with a
// generation number.
function idOf(doc: PDFDocument, w: PDFWidgetAnnotation): string {
  const ref = doc.context.getObjectRef(w.dict)
  return ref ? `${ref.objectNumber}R${ref.generationNumber || ''}` : ''
}

// flatten draws every field's picture on its page and removes the form.
// pdf-lib has a flatten too, but it puts pictures that are scaled, turned or
// don't start at 0,0 in the wrong place.
function flatten(doc: PDFDocument, fields: PDFField[]) {
  for (const page of doc.getPages()) {
    const widgets = widgetsOf(page)
    if (!widgets.length) continue
    const gone = new Set(widgets.map(([, dict]) => dict))
    const keep = doc.context.obj([])
    const annots = page.node.Annots()!
    for (let i = 0; i < annots.size(); i++) if (!gone.has(annots.lookup(i) as PDFDict)) keep.push(annots.get(i))
    for (const [ref, dict] of widgets) {
      drawWidget(page, dict)
      if (ref) doc.context.delete(ref)
    }
    page.node.set(name('Annots'), keep)
  }
  for (const f of fields) doc.context.delete(f.ref)
  doc.catalog.delete(name('AcroForm'))
  // Rights to fill in this very file, granted by its signature: void now.
  doc.catalog.delete(name('Perms'))
}

const numbers = (o: unknown): number[] =>
  o instanceof PDFArray ? Array.from({ length: o.size() }, (_, i) => o.lookup(i, PDFNumber).asNumber()) : []

function drawWidget(page: PDFPage, dict: PDFDict) {
  const flags = dict.lookup(name('F'))
  if (flags instanceof PDFNumber && flags.asNumber() & (2 | 32)) return // hidden, or not shown on screen
  const r = numbers(dict.lookup(name('Rect')))
  if (r.length !== 4) return
  const [x0, x1] = [Math.min(r[0], r[2]), Math.max(r[0], r[2])]
  const [y0, y1] = [Math.min(r[1], r[3]), Math.max(r[1], r[3])]
  if (dict.has(name('HdTick'))) {
    const s = Math.min(x1 - x0, y1 - y0) / 24
    drawMark(page, 'tick', s, (x, y) => ({ x: x0 + x * s, y: y1 - y * s }))
    return
  }
  const ap = dict.lookup(name('AP'))
  if (!(ap instanceof PDFDict)) return
  let ref = ap.get(name('N'))
  let look = ap.lookup(name('N'))
  if (look instanceof PDFDict) {
    const state = dict.lookup(name('AS'))
    if (!(state instanceof PDFName)) return
    ref = look.get(state)
    look = look.lookup(state)
  }
  if (!(look instanceof PDFStream) || !(ref instanceof PDFRef)) return
  const box = numbers(look.dict.lookup(name('BBox')))
  if (box.length !== 4) return
  const m = numbers(look.dict.lookup(name('Matrix')))
  const [a, b, c, d, e, f] = m.length === 6 ? m : [1, 0, 0, 1, 0, 0]
  // The box turned by the picture's matrix, then fitted to the field.
  const xs = [box[0], box[2]].flatMap((x) => [box[1], box[3]].map((y) => a * x + c * y + e))
  const ys = [box[0], box[2]].flatMap((x) => [box[1], box[3]].map((y) => b * x + d * y + f))
  const [left, bottom] = [Math.min(...xs), Math.min(...ys)]
  const [w, h] = [Math.max(...xs) - left, Math.max(...ys) - bottom]
  if (!w || !h) return
  const [sx, sy] = [(x1 - x0) / w, (y1 - y0) / h]
  look.dict.set(name('Type'), name('XObject'))
  look.dict.set(name('Subtype'), name('Form'))
  page.pushOperators(
    pushGraphicsState(),
    concatTransformationMatrix(sx, 0, 0, sy, x0 - left * sx, y0 - bottom * sy),
    drawObject(page.node.newXObject('HdField', ref)),
    popGraphicsState(),
  )
}

function drawMark(page: PDFPage, kind: 'tick' | 'cross', scale: number, at: (x: number, y: number) => { x: number; y: number }) {
  for (const line of marks[kind]) {
    for (let i = 1; i < line.length; i++) {
      page.drawLine({
        start: at(...line[i - 1]), end: at(...line[i]), thickness: markWidth * scale, color: ink, lineCap: LineCapStyle.Round,
      })
    }
  }
}

async function drawItem(doc: PDFDocument, font: PDFFont, it: Item, box: PageBox) {
  const page = doc.getPage(it.page - 1)
  const rotate = degrees(box.rotate)
  if (it.png) {
    const image = await doc.embedPng(it.png)
    page.drawImage(image, { ...toPage(box, it.x, it.y + it.h), width: it.w / box.unit, height: it.h / box.unit, rotate })
  } else if (isText(it)) {
    const size = fontSize(it)
    clean(it.text ?? '').split('\n').forEach((line, i) => {
      if (line) page.drawText(line, { ...toPage(box, it.x, it.y + (i * lineHeight + baseline) * size), size: size / box.unit, font, color: ink, rotate })
    })
  } else if (it.kind === 'tick' || it.kind === 'cross') {
    const s = it.w / 24
    drawMark(page, it.kind, s / box.unit, (x, y) => toPage(box, it.x + x * s, it.y + y * s))
  }
}
