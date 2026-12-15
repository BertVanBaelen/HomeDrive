import { createContext, useContext } from 'react'
import { contentUrl, thumbUrl, zipUrl, type ContentUrl, type Node, type ThumbUrl } from '../api'

// ContentUrlContext tells thumbnails and the viewer where file contents
// are: the signed-in API by default, a link's API on its visitor page.
export const ContentUrlContext = createContext<ContentUrl>(contentUrl)

export function useContentUrl(): ContentUrl {
  return useContext(ContentUrlContext)
}

// ThumbUrlContext does the same for saved links' thumbnails.
export const ThumbUrlContext = createContext<ThumbUrl>(thumbUrl)

export function useThumbUrl(): ThumbUrl {
  return useContext(ThumbUrlContext)
}

export function itemDownloadUrl(node: Node, content: ContentUrl = contentUrl, zip = zipUrl): string {
  return node.kind === 'folder' ? zip(node.id) : content(node.id, true)
}

export function downloadFile(href: string) {
  const link = document.createElement('a')
  link.href = href
  link.download = ''
  document.body.append(link)
  link.click()
  link.remove()
}
