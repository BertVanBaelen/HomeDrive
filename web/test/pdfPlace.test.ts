import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { PDFDocument, degrees } from '@cantoo/pdf-lib'
import * as p from '../src/pdf/place.ts'

const page = { w: 600, h: 800 }
const item = (kind: p.ItemKind, w: number, h: number, more = {}): p.Item => ({ id: 1, page: 1, kind, x: 100, y: 100, w, h, ...more })
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} is not ${b}`)

test('positions match where pdf.js shows them, for every rotation', async () => {
  const doc = await PDFDocument.create()
  for (const r of [0, 90, 180, 270]) {
    const pg = doc.addPage([600, 800])
    pg.setCropBox(30, 50, 400, 500)
    pg.setRotation(degrees(r))
  }
  const task = getDocument({ data: await doc.save() })
  const pdf = await task.promise
  for (let n = 1; n <= 4; n++) {
    const pg = await pdf.getPage(n)
    const box = { view: pg.view, rotate: pg.rotate, unit: pg.userUnit }
    const v = pg.getViewport({ scale: 1 })
    assert.deepEqual(p.shownSize(box), { w: v.width, h: v.height })
    for (const [x, y] of [[0, 0], [120, 40], [v.width, v.height]]) {
      const [ux, uy] = v.convertToPdfPoint(x, y)
      const got = p.toPage(box, x, y)
      near(got.x, ux)
      near(got.y, uy)
    }
  }
  await task.destroy()
})

test('a larger page unit scales the page, not the place', () => {
  const box = { view: [0, 0, 100, 200], rotate: 0, unit: 2 }
  assert.deepEqual(p.shownSize(box), { w: 200, h: 400 })
  assert.deepEqual(p.toPage(box, 200, 400), { x: 100, y: 0 })
})

test('items stay on the page', () => {
  const tick = item('tick', 16, 16)
  assert.deepEqual((({ x, y }) => [x, y])(p.placeAt(tick, { x: 2, y: 799 }, page)), [0, 784])
  assert.deepEqual((({ x, y }) => [x, y])(p.moveBy(tick, 9999, -9999, page)), [584, 0])
  const text = p.placeAt(item('text', 50, 14.4, { text: 'a' }), { x: 200, y: 300 }, page)
  assert.equal(text.x, 200)
})

test('resizing keeps the proportions, with limits', () => {
  const sig = item('signature', 160, 40)
  const twice = p.scaleBy(sig, 2, page)
  assert.deepEqual([twice.w, twice.h, twice.x, twice.y], [320, 80, 100, 100])
  assert.equal(p.scaleBy(sig, 0.001, page).h, 6)
  const most = p.scaleBy(sig, 1000, page)
  assert.deepEqual([most.w, most.h], [500, 125])
})

test('text gets the room it needs at its own size', () => {
  const measure = (s: string) => s.length / 2
  let it = p.withText(item('text', 0, 0), 'abcd', measure, page, 10)
  assert.deepEqual([it.w, it.h, p.fontSize(it)], [20, 12, 10])
  it = p.withText(p.scaleBy(it, 2, page), 'abcd\nabcdefgh', measure, page)
  near(p.fontSize(it), 20)
  near(it.w, 80)
  near(it.h, 48)
})

test('signatures fit, with their proportions', () => {
  assert.deepEqual(p.sizeOf('signature', page, { w: 1600, h: 400 }), { w: 160, h: 40 })
  const initials = p.sizeOf('initials', page, { w: 100, h: 100 })
  near(initials.w, 28)
  near(initials.h, 28)
  assert.deepEqual(p.sizeOf('tick', page), { w: 16, h: 16 })
})

test('dates are written as the language does', () => {
  const day = new Date(2026, 10, 3)
  assert.equal(p.dateText('nl', day), '03/11/2026')
  assert.equal(p.dateText('en', day), '11/03/2026')
})

test('undo and redo, with typing as one step', () => {
  let h = p.begin('')
  for (const s of ['a', 'ab', 'abc']) h = p.change(h, s, 'field')
  h = p.change(h, 'abc!')
  assert.equal((h = p.undo(h)).now, 'abc')
  assert.equal((h = p.undo(h)).now, '')
  assert.equal(p.undo(h), h)
  assert.equal((h = p.redo(h)).now, 'abc')
  // Typing on after an undo is a new step.
  h = p.change(h, 'abcd', 'field')
  assert.deepEqual([p.undo(h).now, h.future.length], ['abc', 0])
})
