import { api, ApiError, type Node, type Upload } from '../api'
import { notifyChanged } from '../events'

// sendUpload sends the content of an upload just started, and completes it.
export async function sendUpload(up: Upload, content: Blob): Promise<Node> {
  for (let at = 0; at < content.size; ) {
    const { received } = await api.uploadChunk(up.id, at, content.slice(at, at + up.chunkSize))
    if (received <= at) throw new ApiError(500, 'internal')
    at = received
  }
  return api.completeUpload(up.id)
}

// saveCopy uploads content as a new file named name next to node, or in My
// Files when node's folder is gone or closed to the user meanwhile, or
// when mine asks for that.
export async function saveCopy(node: Node, name: string, content: Blob, mine = false): Promise<Node> {
  let folder = node.parentId ?? ''
  let up: Upload | undefined
  try {
    if (!mine) up = await api.createUpload(folder, name, content.size)
  } catch (err) {
    if (!(err instanceof ApiError && ['not_found', 'forbidden', 'read_only'].includes(err.code))) throw err
  }
  if (!up) {
    const own = (await api.drives()).find((d) => d.kind === 'personal')
    if (!own) throw new ApiError(404, 'not_found')
    folder = own.rootId
    up = await api.createUpload(folder, name, content.size)
  }
  const copy = await sendUpload(up, content)
  notifyChanged(folder)
  return copy
}
