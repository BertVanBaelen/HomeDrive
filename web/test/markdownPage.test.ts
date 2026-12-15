import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import { Editor, type JSONContent } from '@tiptap/core'
import { Markdown, MarkdownManager } from '@tiptap/markdown'
import { marked } from 'marked'
import type { MdToken } from '../src/editor/session.ts'

registerHooks({ resolve: (s, c, next) => next(s.startsWith('.') && !/\.\w+$/.test(s) ? s + '.ts' : s, c) })
const { pageExtensions, sameMeaning, serializePage } = await import('../src/editor/markdownSchema.ts')
const { markdownText, pageUnsafe, readText, writeText } = await import('../src/editor/session.ts')

// The page editor's Markdown, as MarkdownEditor gets it.
const md = new MarkdownManager({ extensions: pageExtensions })
const serialize = (doc: JSONContent) => serializePage(md, doc)
const page = (s: string) => serialize(md.parse(s))
const unsafe = (s: string) => pageUnsafe(marked.lexer(s) as unknown as MdToken[])
const opens = (s: string) => !unsafe(s) && sameMeaning(page(s), s)

test('saving a lone empty paragraph can reopen that paragraph', () => {
  const blank = { type: 'paragraph', content: [] }
  const { format } = readText('\uFEFFwords\r\n')
  const saved = writeText(markdownText(serialize({ type: 'doc', content: [blank] }), format), format)
  assert.equal(saved, '\uFEFF&nbsp;\r\n')
  assert.deepEqual(md.parse(readText(saved).text).content, [blank])
})

test('a supported document keeps an intentional final blank paragraph after save', () => {
  const original = 'Words\n\n&nbsp;\n'
  const { text, format } = readText(original)
  const saved = markdownText(page(text), format)
  assert.equal(saved, original)
  assert.deepEqual(md.parse(saved), md.parse(original))
})

test('editing text on Page keeps existing final newlines on save and reopen', (t) => {
  const open = (raw: string) => {
    const { text, format } = readText(raw)
    const editor = new Editor({
      element: null, extensions: [...pageExtensions, Markdown], content: text, contentType: 'markdown',
    })
    t.after(() => editor.destroy())
    return { editor, text, format }
  }
  for (const [before, after] of [
    ['\uFEFFWords\r\n\r\n\r\n', '\uFEFFEdited\r\n\r\n\r\n'],
    ['Words\n\n&nbsp;\n\n\n\n', 'Edited\n\n&nbsp;\n\n\n\n'],
  ]) {
    const { editor, text, format } = open(before)
    const original = { text, rendered: serializePage(editor.markdown!, editor.getJSON()) }
    editor.commands.insertContentAt({ from: 1, to: 6 }, { type: 'text', text: 'Edited' })
    const saved = writeText(markdownText(serializePage(editor.markdown!, editor.getJSON(), original), format), format)
    assert.equal(saved, after)
    assert.deepEqual(open(saved).editor.getJSON(), editor.getJSON())
  }
})

test('files the page editor opens keep their meaning, and a second save changes nothing', () => {
  const files = [
    '# T\n\nA & B &amp; C\n\n- a\n  - b\n\n1. x\n2. y\n\n> **q** and *e*\n\n```js\nx<y\n```\n\n---\n\n[l](https://a.b) `c` \\* not\n\nline  \nbreak',
    '#### four\n\n###### six',
    'A\n\n\n\nB',
    '3. three\n4. four',
    '* star\n* more',
    'Title\n=====',
    '_e_ __s__ ***both***',
    '[a *b*](mailto:x@y.z) <https://a.b>',
    '> > nested',
    '    indented',
    'snake_case_word a\\\\b',
  ]
  for (const f of files) {
    assert.ok(opens(f), f)
    const once = page(f)
    assert.equal(page(once), once, f)
  }
})

test('files the page editor would change in meaning stay as text', () => {
  for (const f of ['\\- not a list', '1\\. not a list', '\\+ x', '0. zero\n1. one']) {
    assert.ok(!unsafe(f), f)
    assert.ok(!sameMeaning(page(f), f), f)
  }
})

test('sameMeaning ignores empty lines only', () => {
  assert.ok(sameMeaning('a\n\n\n\n\n\nb', 'a\n\n&nbsp;\n\nb'))
  assert.ok(sameMeaning('* a\n* b\n', '- a\n- b'))
  assert.ok(!sameMeaning('# a', 'a'))
  assert.ok(!sameMeaning('\\# a', '# a'))
})

test('generated supported documents retain meaning and serialize stably', () => {
  const blocks = [
    '# H1', '###### H6', 'plain *em* **strong**', '~~ literal', '`a < b`  \nnext',
    '- a\n  - b', '3. c\n4. d', '> quotation', '```js\none < two\n```',
    '[web](https://example.com) and [mail](mailto:x@example.com)', '---',
  ]
  // A fixed seed makes failures reproducible; an empty paragraph is also
  // included at the beginning, between blocks, or at the end.
  let seed = 12345
  const pick = (n: number) => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 16) % n
  for (let i = 0; i < 64; i++) {
    const sample = new Set<string>()
    const length = 2 + pick(5)
    while (sample.size < length) sample.add(blocks[pick(blocks.length)])
    const parts = [...sample]
    parts.splice(pick(parts.length + 1), 0, '&nbsp;')
    const source = parts.join('\n\n')
    const once = page(source)
    assert.ok(!unsafe(source) && !unsafe(once) && sameMeaning(once, source), source)
    assert.equal(once.split('\n').filter((line) => line === '&nbsp;').length, 1, source)
    assert.equal(page(once), once, source)
  }
})
