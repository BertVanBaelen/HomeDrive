import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { degrees, PDFBool, PDFDocument, PDFName, PDFString, StandardFonts } from '@cantoo/pdf-lib'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import type { Item } from '../src/pdf/place.ts'

// write.ts imports './place' without an extension, as the app does.
registerHooks({ resolve: (s, c, next) => next(s === './place' ? s + '.ts' : s, c) })
const { isSigned, TooLongError, UnwritableError, writePdf } = await import('../src/pdf/write.ts')

const font = readFileSync(new URL('../node_modules/@expo-google-fonts/inter/400Regular/Inter_400Regular.ttf', import.meta.url))
const standardFontDataUrl = fileURLToPath(new URL('../node_modules/pdfjs-dist/standard_fonts/', import.meta.url)).replaceAll('\\', '/')
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

async function form() {
  const doc = await PDFDocument.create()
  const page = doc.addPage([400, 600])
  page.drawText('Rental agreement', { x: 20, y: 560, size: 14 })
  const f = doc.getForm()
  f.createTextField('person.name').addToPage(page, { x: 20, y: 500, width: 200, height: 18 })
  const kept = f.createTextField('kept')
  kept.setText('Already here')
  kept.addToPage(page, { x: 20, y: 470, width: 200, height: 18 })
  const notes = f.createTextField('notes')
  notes.enableMultiline()
  notes.addToPage(page, { x: 20, y: 400, width: 200, height: 60 })
  f.createCheckBox('agree').addToPage(page, { x: 20, y: 370, width: 14, height: 14 })
  const radio = f.createRadioGroup('term')
  radio.addOptionToPage('one', page, { x: 20, y: 340, width: 14, height: 14 })
  radio.addOptionToPage('two', page, { x: 60, y: 340, width: 14, height: 14 })
  const drop = f.createDropdown('country')
  drop.addOptions(['België', 'Nederland'])
  drop.addToPage(page, { x: 20, y: 310, width: 120, height: 18 })
  return doc
}

interface Annotation { id: string; subtype: string; fieldName?: string; buttonValue?: string; rect: number[] }

async function read(bytes: Uint8Array, n = 1) {
  const task = getDocument({ data: bytes.slice(), standardFontDataUrl })
  const doc = await task.promise
  const page = await doc.getPage(n)
  const text = (await page.getTextContent()).items.flatMap((i) => ('str' in i && i.str.trim() ? [{ s: i.str, at: i.transform as number[] }] : []))
  const ops = await page.getOperatorList()
  const { info } = await doc.getMetadata()
  const out = {
    text: text.map((i) => i.s), at: (s: string) => text.find((i) => i.s.includes(s))?.at,
    annots: (await page.getAnnotations()) as Annotation[], info: info as Record<string, unknown>,
    box: { view: page.view, rotate: page.rotate, unit: page.userUnit }, ops: ops.fnArray.length,
  }
  await task.destroy()
  return out
}

const id = (r: Awaited<ReturnType<typeof read>>, name: string, i = 0) => r.annots.filter((a) => a.fieldName === name)[i].id
const empty = { values: {}, items: [], boxes: {} }

test('a form is filled in and flattened', async () => {
  const bytes = await (await form()).save()
  const before = await read(bytes)
  assert.equal(before.info.IsAcroFormPresent, true)
  const out = await writePdf(bytes, font, {
    ...empty,
    values: {
      'person.name': 'Łukasz Ωmega Đorđe', notes: 'first\nsecond', agree: { id: id(before, 'agree'), on: true },
      term: { id: id(before, 'term', 1), on: true }, country: ['België'],
    },
  })
  const after = await read(out)
  assert.deepEqual(after.annots, [])
  assert.equal(after.info.IsAcroFormPresent, false)
  for (const s of ['Rental agreement', 'Łukasz Ωmega Đorđe', 'Already here', 'first', 'second', 'België']) {
    assert.ok(after.text.some((t) => t.includes(s)), `${s} in ${after.text}`)
  }
  // The name is inside its field.
  const [, , , , x, y] = after.at('Łukasz')!
  assert.ok(x >= 20 && x < 40 && y > 500 && y < 518, `${x},${y}`)
  // The fields are out of the file, not only out of sight.
  assert.equal((await PDFDocument.load(out)).getForm().getFields().length, 0)
})

test('check boxes and radio buttons: only the chosen one is drawn as on', async () => {
  const bytes = await (await form()).save()
  const before = await read(bytes)
  const ops = async (values: Parameters<typeof writePdf>[2]['values']) => (await read(await writePdf(bytes, font, { ...empty, values }))).ops
  const none = await ops({})
  const agree = { agree: { id: id(before, 'agree'), on: true } }
  assert.ok((await ops(agree)) > none)
  assert.equal(await ops({ agree: { ...agree.agree, on: false } }), none)
  assert.equal(await ops({ term: { id: id(before, 'term', 0), on: true } }), await ops({ term: { id: id(before, 'term', 1), on: true } }))
})

test('items are written where they were placed, on a turned page too', async () => {
  for (const turn of [0, 90, 180, 270]) {
    const doc = await PDFDocument.create()
    const page = doc.addPage([400, 600])
    page.setCropBox(10, 20, 300, 500)
    page.setRotation(degrees(turn))
    // Content that leaves the page scaled: what is added must not be.
    page.node.normalize()
    page.drawText('scan', { x: 40, y: 40, size: 10 })
    const bytes = await doc.save()
    const { box } = await read(bytes)
    const item = (kind: Item['kind'], more: Partial<Item>): Item => ({ id: 1, page: 1, kind, x: 50, y: 60, w: 100, h: 12, ...more })
    const out = await writePdf(bytes, font, {
      ...empty, boxes: { 1: box },
      items: [item('text', { text: 'Placed ok', h: 14.4 }), item('signature', { png, y: 100, h: 40 }), item('tick', { w: 16, h: 16, y: 200 }), item('cross', { w: 16, h: 16, y: 230 })],
    })
    const task = getDocument({ data: out.slice(), standardFontDataUrl })
    const shown = await (await task.promise).getPage(1)
    const v = shown.getViewport({ scale: 1 })
    const at = (await shown.getTextContent()).items.flatMap((i) => ('str' in i && i.str === 'Placed ok' ? [i.transform as number[]] : []))[0]
    const [x, y] = v.convertToViewportPoint(at[4], at[5])
    assert.ok(Math.abs(x - 50) < 0.01 && Math.abs(y - (60 + 0.964 * 12)) < 0.01, `${turn}: ${x},${y}`)
    // Upright as shown: the text runs to the right.
    const [x2, y2] = v.convertToViewportPoint(at[4] + at[0], at[5] + at[1])
    assert.ok(x2 > x && Math.abs(y2 - y) < 0.01, `${turn}: direction ${x2 - x},${y2 - y}`)
    await task.destroy()
  }
})

test('a picture that is scaled or shifted lands in its field', async () => {
  const doc = await form()
  const widget = doc.getForm().getTextField('kept').acroField.getWidgets()[0]
  const helv = await doc.embedFont(StandardFonts.Helvetica)
  const look = doc.context.register(doc.context.stream('BT /F 20 Tf 100 105 Td (Shifted) Tj ET', {
    Type: 'XObject', Subtype: 'Form', BBox: [100, 100, 500, 136], Matrix: [1, 0, 0, 1, 7, 7], Resources: { Font: { F: helv.ref } },
  }))
  widget.setNormalAppearance(look)
  widget.setRectangle({ x: 20, y: 470, width: 200, height: 18 })
  const after = await read(await writePdf(await doc.save({ updateFieldAppearances: false }), font, empty))
  const [a, , , , x, y] = after.at('Shifted')!
  assert.ok(Math.abs(x - 20) < 0.01 && Math.abs(y - 472.5) < 0.01 && Math.abs(a - 10) < 0.01, `${a} ${x},${y}`)
})

test('hidden fields stay hidden, and links stay', async () => {
  const doc = await form()
  doc.getForm().getTextField('kept').acroField.getWidgets()[0].dict.set(PDFName.of('F'), doc.context.obj(2))
  const page = doc.getPage(0)
  page.node.addAnnot(doc.context.register(doc.context.obj({
    Type: 'Annot', Subtype: 'Link', Rect: [0, 0, 50, 50], A: { S: 'URI', URI: PDFString.of('https://example.com/') },
  })))
  const after = await read(await writePdf(await doc.save(), font, empty))
  assert.ok(!after.text.join().includes('Already here'))
  assert.deepEqual(after.annots.map((a) => a.subtype), ['Link'])
})

test('a field missing from the form’s list is filled in too', async () => {
  const doc = await form()
  const { acroForm } = doc.getForm()
  const [, ref] = acroForm.getAllFields().find(([f]) => f.getPartialName() === 'notes')!
  const fields = acroForm.dict.lookup(PDFName.of('Fields')) as unknown as { indexOf(r: unknown): number; remove(i: number): void }
  fields.remove(fields.indexOf(ref))
  const after = await read(await writePdf(await doc.save(), font, { ...empty, values: { notes: 'orphan' } }))
  assert.ok(after.text.includes('orphan'))
})

test('nothing is lost silently', async () => {
  const bytes = await (await form()).save()
  await assert.rejects(writePdf(bytes, font, { ...empty, values: { nowhere: 'x' } }), /not found/)
  await assert.rejects(writePdf(bytes, font, { ...empty, values: { agree: { id: '9999R', on: true } } }), /not found/)
  await assert.rejects(writePdf(bytes, font, { ...empty, values: { notes: 'ok 漢 😀' } }), (e) => e instanceof UnwritableError && e.chars === '漢 😀')
})

test('text has the size its form asks for, smaller when it does not fit', async () => {
  const doc = await PDFDocument.create()
  const page = doc.addPage([400, 600])
  const helv = await doc.embedFont(StandardFonts.Helvetica)
  // As forms are made elsewhere: the size is only in the form's own default.
  const field = (T: string, Rect: number[], Ff: number, DA?: string) => {
    const ref = doc.context.register(doc.context.obj({
      Type: 'Annot', Subtype: 'Widget', FT: 'Tx', T: PDFString.of(T), Rect, Ff, P: page.ref, ...(DA && { DA: PDFString.of(DA) }),
    }))
    page.node.addAnnot(ref)
    doc.getForm().acroForm.addField(ref)
  }
  const { acroForm } = doc.getForm()
  acroForm.dict.set(PDFName.of('DA'), PDFString.of('/Helv 0 Tf 0 g'))
  acroForm.dict.set(PDFName.of('DR'), doc.context.obj({ Font: { Helv: helv.ref } }))
  field('auto', [20, 500, 380, 600], 1 << 12)
  field('sized', [20, 440, 380, 460], 0, '1 0 0 rg /Helv 9 Tf')
  field('narrow', [20, 400, 120, 420], 0)
  field('small', [20, 380, 40, 390], 0)
  const bytes = await doc.save({ updateFieldAppearances: false })
  const values = { auto: 'short', sized: 'nine', narrow: 'a name that is long for it' }
  const after = await read(await writePdf(bytes, font, { ...empty, values }))
  const size = (s: string) => after.at(s)![3]
  assert.equal(size('short'), 12)
  assert.equal(size('nine'), 9)
  assert.ok(size('a name') < 9 && size('a name') > 6, String(size('a name')))
  await assert.rejects(writePdf(bytes, font, { ...empty, values: { small: 'far too much for this' } }), (e) => e instanceof TooLongError && e.field === 'small')
})

test('only a real signature counts as signed', async () => {
  const doc = await form()
  const sig = doc.context.obj({ FT: 'Sig', T: PDFString.of('sign here'), Type: 'Annot', Subtype: 'Widget', Rect: [20, 20, 200, 60], P: doc.getPage(0).ref })
  const ref = doc.context.register(sig)
  doc.getPage(0).node.addAnnot(ref)
  doc.getForm().acroForm.addField(ref)
  doc.getForm().acroForm.dict.set(PDFName.of('SigFlags'), doc.context.obj(3))
  doc.getForm().acroForm.dict.set(PDFName.of('NeedAppearances'), PDFBool.True)
  const unsigned = await doc.save()
  assert.equal((await read(unsigned)).info.IsSignaturesPresent, true)
  assert.equal(await isSigned(unsigned), false)
  assert.deepEqual((await read(await writePdf(unsigned, font, empty))).annots, [])
  sig.set(PDFName.of('V'), doc.context.obj({ Type: 'Sig', Filter: 'Adobe.PPKLite' }))
  assert.equal(await isSigned(await doc.save()), true)
})
