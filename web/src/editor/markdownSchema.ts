import type { JSONContent } from '@tiptap/core'
import { Paragraph } from '@tiptap/extension-paragraph'
import type { MarkdownManager } from '@tiptap/markdown'
import StarterKit from '@tiptap/starter-kit'
import { marked } from 'marked'
import { safeUrl } from './session'

const emptyParagraph = '&nbsp;'

// pageExtensions are what the Markdown page editor knows: no images, no
// HTML, no strike-through or underline, and links to web pages and e-mail
// only. Kept apart from the editor so tests can check the Markdown it
// writes without a browser.
export const pageExtensions = [
  StarterKit.configure({
    // The toolbar makes levels 1 to 3; files may have all six.
    heading: { levels: [1, 2, 3, 4, 5, 6] },
    paragraph: false,
    strike: false,
    underline: false,
    trailingNode: false,
    link: {
      openOnClick: false,
      autolink: false,
      protocols: [],
      defaultProtocol: 'https',
      isAllowedUri: (url) => safeUrl(url),
      HTMLAttributes: { target: '_blank', rel: 'noopener noreferrer nofollow' },
    },
  }),
  Paragraph.extend({
    renderMarkdown: (node, h, ctx) => {
      if (node.content?.length) return h.renderChildren(node.content)
      // A list marker already gives its first empty paragraph structure.
      return ctx?.parentType === 'listItem' && ctx.index === 0 ? '' : emptyParagraph
    },
  }),
]

function trailingCount(value: string, part: string): number {
  let end = value.length
  while (value.endsWith(part, end)) end -= part.length
  return (value.length - end) / part.length
}

export function serializePage(markdown: MarkdownManager, doc: JSONContent, original?: { text: string; rendered: string }): string {
  // MarkdownManager.serialize drops documents consisting only of empty paragraphs.
  const rendered = markdown.renderNodeToMarkdown(doc)
  if (!original) return rendered
  const newlines = trailingCount(original.text, '\n')
  if (newlines < 2 || newlines === original.text.length) return rendered
  // TipTap parses each pair of final newlines as an empty paragraph. Keep
  // the source spelling only if the edit did not change the trailing blanks.
  const blank = '\n\n' + emptyParagraph
  const blanks = trailingCount(rendered, blank)
  const implicit = Math.floor(newlines / 2)
  return blanks >= implicit && blanks === trailingCount(original.rendered, blank)
    ? rendered.slice(0, -implicit * blank.length) + original.text.slice(-newlines)
    : rendered
}

// sameMeaning tells whether two Markdown texts show the same, apart from
// empty lines. The page editor may write a file another way (other bullets,
// spacing), but never so it means something else: it doesn't escape every
// character that starts a block (\- \+ 1\.), and a list numbered from 0
// starts at 1.
export function sameMeaning(a: string, b: string): boolean {
  const html = (md: string) => (marked.parse(md, { async: false }) as string).replace(/<p>(?:&nbsp;)?<\/p>\n?/g, '')
  return html(a) === html(b)
}
