import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addDot, bounds, initialsOf, type Inked } from '../src/pdf/ink.ts'

const draw = (step: number) => {
  let s: Inked[] = []
  for (let i = 0; i < 30; i++) s = addDot(s, { x: i * step, y: 0, t: i * 10 })
  return s
}

test('a fast line is thinner than a slow one, and never jumps', () => {
  const [slow, fast] = [draw(2), draw(40)]
  assert.ok(fast.at(-1)!.w < slow.at(-1)!.w)
  for (const s of [slow, fast]) for (let i = 1; i < s.length; i++) assert.ok(Math.abs(s[i].w - s[i - 1].w) < 0.5)
})

test('a hand held still adds nothing', () => {
  const s = addDot([], { x: 5, y: 5, t: 0 })
  assert.equal(addDot(s, { x: 5.2, y: 5, t: 50 }), s)
})

test('the drawing is cut to what was drawn', () => {
  assert.equal(bounds([]), null)
  const b = bounds([draw(2)])!
  assert.ok(b.w > 58 && b.w < 70 && b.h < 10)
})

test('initials', () => {
  assert.equal(initialsOf('Bert Van Baelen'), 'BVB')
  assert.equal(initialsOf(' élise  Dupont-Maes '), 'ÉDM')
  assert.equal(initialsOf(''), '')
})
