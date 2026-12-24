import interUrl from '@expo-google-fonts/inter/400Regular/Inter_400Regular.ttf?url'
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'
import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { api, ApiError, contentUrl, type Node } from '../api'
import { errorText, Modal } from '../components/Dialogs'
import { trapTab } from '../components/focus'
import { fileTypes, Icon, icons } from '../components/Icon'
import PdfView from '../components/PdfView'
import { showToast } from '../components/Toast'
import { saveCopy, sendUpload } from '../editor/saveCopy'
import { displayName, formatDateTime } from '../format'
import { useLocale, useT, type MessageKey } from '../i18n'
import { closeMotion } from '../motion'
import { useBackLayer } from '../router'
import { Fields } from './Fields'
import {
  begin, change, dateText, isText, placeAt, redo, shownSize, sizeOf, textSize, undo, withText, type History, type Item, type ItemKind,
  type PageBox,
} from './place'
import { Placed } from './Placed'
import SignatureSheet, { type Picture } from './SignatureSheet'
import type { FieldValue } from './write'

const maxBytes = 50 << 20
const maxPages = 500

interface Work {
  items: Item[]
  values: Record<string, FieldValue>
}

const paths = {
  undo: 'M3 10h10a5 5 0 015 5v2M3 10l5-5M3 10l5 5',
  redo: 'M21 10H11a5 5 0 00-5 5v2m15-7l-5-5m5 5l-5 5',
  calendar: 'M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z',
}
const tools: { kind: ItemKind; glyph: React.ReactNode }[] = [
  { kind: 'text', glyph: <b className="fill__glyph">T</b> },
  { kind: 'date', glyph: <Icon d={paths.calendar} /> },
  { kind: 'tick', glyph: <Icon d={icons.check} width={2.5} /> },
  { kind: 'cross', glyph: <Icon d={icons.close} width={2.5} /> },
  { kind: 'signature', glyph: <Icon d={icons.pencil} /> },
  { kind: 'initials', glyph: <b className="fill__glyph fill__glyph--small">AB</b> },
]

let probe: CanvasRenderingContext2D | null = null
function measure(line: string): number {
  probe ??= document.createElement('canvas').getContext('2d')!
  probe.font = '100px "Inter Variable"'
  return probe.measureText(line).width / 100
}

// whyNot says why a PDF can only be read here, or ''.
async function whyNot(doc: PDFDocumentProxy): Promise<MessageKey | ''> {
  if (doc.numPages > maxPages) return 'pdf.tooLarge'
  const info = (await doc.getMetadata()).info as Record<string, unknown>
  if (info.EncryptFilterName) return 'pdf.locked'
  if (info.IsXFAPresent) return 'pdf.xfa'
  // Also set for a signature field that is still empty, so look closer.
  if (info.IsSignaturesPresent && (await (await import('./write')).isSigned(await doc.getData()))) return 'pdf.signed'
  return ''
}

// Problems another try won't solve; what was filled in can go in a copy.
const lostFile = ['edit_conflict', 'lock_lost', 'locked', 'locked_self', 'not_found', 'forbidden', 'read_only', 'not_editable']

// FillSign fills in and signs a PDF, full screen. With its edit lock
// (lockId) the result becomes the file's next version; without, for people
// who can only look at the file, a copy in My Files. onClose gets the file
// as it is then.
export default function FillSign({ node, lockId, onClose }: { node: Node; lockId?: string; onClose: (node: Node) => void }) {
  const t = useT()
  const locale = useLocale()
  // The file as it is under the lock: the list it was opened from may be old.
  const [file, setFile] = useState<Node | null>(lockId ? null : node)
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null)
  const [blocked, setBlocked] = useState<MessageKey | '' | null>(node.size > maxBytes ? 'pdf.tooLarge' : null)
  const [work, setWork] = useState<History<Work>>(() => begin({ items: [], values: {} }))
  const [tool, setTool] = useState<{ kind: ItemKind; picture?: Picture } | null>(null)
  const [active, setActive] = useState<number | null>(null)
  const [editing, setEditing] = useState<number | null>(null)
  const [sheet, setSheet] = useState<{ kind: 'signature' | 'initials'; keys: boolean } | null>(null)
  const [asking, setAsking] = useState<'save' | 'close' | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<ApiError | null>(null)
  const [days, setDays] = useState(0)
  const root = useRef<HTMLDivElement>(null)
  const boxes = useRef<Record<number, PageBox>>({})
  const nextId = useRef(1)
  const lock = useRef(lockId)
  const { items, values } = work.now
  const dirty = work.past.length > 0
  const ready = !!doc && blocked === '' && !busy
  const signed = items.some((it) => it.kind === 'signature')

  // Back closes what is on top; while it asks, this stays open below.
  const [layer, setLayer] = useState(0)
  useBackLayer(true, () => {
    flushSync(() => setLayer((k) => k + 1))
    close()
  }, layer)

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    root.current?.focus()
    return () => before?.focus?.()
  }, [])

  // Keep the edit lock while this is open, and give it back.
  useEffect(() => {
    if (!lockId) return
    let live = true
    api.node(node.id).then(
      (d) => live && setFile(d.node),
      (err) => {
        if (!live) return
        setFile(node)
        setProblem(err instanceof ApiError ? err : new ApiError(0, 'network'))
      },
    )
    api.storage().then((s) => live && setDays(s.retentionDays), () => {})
    const timer = setInterval(() => api.renewLock(node.id, lock.current!).catch(() => {}), 30_000)
    const release = () => api.releaseLock(node.id, lock.current!)
    window.addEventListener('pagehide', release)
    return () => {
      live = false
      clearInterval(timer)
      window.removeEventListener('pagehide', release)
      release()
    }
  }, [])

  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  // Phones lay the keyboard over the page: end above it, with the field
  // being filled in in view.
  useEffect(() => {
    const vv = window.visualViewport
    if (!vv) return
    const fit = () => {
      const hidden = Math.max(0, window.innerHeight - vv.height - vv.offsetTop)
      root.current?.style.setProperty('padding-bottom', vv.scale === 1 && hidden > 80 ? `${hidden}px` : '0')
      const el = document.activeElement
      if (hidden > 80 && el?.closest('.pdf__page')) el.scrollIntoView({ block: 'center' })
    }
    vv.addEventListener('resize', fit)
    return () => vv.removeEventListener('resize', fit)
  }, [])

  function opened(d: PDFDocumentProxy) {
    setDoc(d)
    if (blocked === null) whyNot(d).then(setBlocked, () => setBlocked('pdf.unreadable'))
  }

  const commit = (now: Work, key?: string) => setWork((h) => change(h, now, key))
  const setItem = (it: Item, key?: string) => commit({ values, items: items.map((o) => (o.id === it.id ? it : o)) }, key)

  function remove(id: number) {
    const empty = items.find((o) => o.id === id)?.text?.trim() === ''
    // A new text left empty was never there: nothing to save or undo.
    if (empty && work.key === 'text' + id && !work.past.at(-1)?.items.some((o) => o.id === id)) setWork({ ...undo(work), future: [] })
    else commit({ values, items: items.filter((o) => o.id !== id) })
    setEditing(null)
    setActive(null)
    root.current?.focus()
  }

  function place(use: NonNullable<typeof tool>, page: number, at?: { x: number; y: number }) {
    const size = shownSize(boxes.current[page])
    const id = nextId.current++
    let it: Item = { id, page, kind: use.kind, x: 0, y: 0, ...sizeOf(use.kind, size, use.picture), png: use.picture?.png }
    if (isText(it)) it = withText(it, it.kind === 'date' ? dateText(locale) : '', measure, size, textSize)
    it = placeAt(it, at ?? { x: size.w / 2, y: size.h / 2 }, size)
    commit({ values, items: [...items, it] }, isText(it) ? 'text' + id : undefined)
    setActive(id)
    setEditing(it.kind === 'text' ? id : null)
    // Forms have many boxes to tick; the rest goes in one place.
    if (it.kind !== 'tick' && it.kind !== 'cross') setTool(null)
    return id
  }

  // placeHere is for the keyboard: in the middle of what is on screen, from
  // where the arrow keys move it.
  function placeHere(use: NonNullable<typeof tool>) {
    const stage = root.current!.querySelector('.pdf')!.getBoundingClientRect()
    const mid = { x: stage.x + stage.width / 2, y: stage.y + stage.height / 2 }
    const away = (r: DOMRect) => Math.max(r.top - mid.y, mid.y - r.bottom, 0)
    const pages = [...root.current!.querySelectorAll<HTMLElement>('[data-page]')]
    const el = pages.sort((a, b) => away(a.getBoundingClientRect()) - away(b.getBoundingClientRect()))[0]
    if (!el) return
    const n = Number(el.dataset.page)
    const r = el.getBoundingClientRect()
    const scale = r.width / shownSize(boxes.current[n]).w
    let id = 0
    flushSync(() => {
      id = place(use, n, { x: (mid.x - r.x) / scale, y: (mid.y - r.y) / scale })
      setTool(null)
    })
    if (use.kind !== 'text') root.current!.querySelector<HTMLElement>(`[data-item="${id}"]`)?.focus()
  }

  function pick(kind: ItemKind, keys: boolean) {
    if (kind === 'signature' || kind === 'initials') return setSheet({ kind, keys })
    if (keys) return placeHere({ kind })
    setTool(tool?.kind === kind ? null : { kind })
    setActive(null)
  }

  const finish = (saved: Node) => closeMotion(root.current, () => onClose(saved), 'translateY(40px)')

  function close() {
    if (busy || root.current?.inert) return
    if (dirty) setAsking('close')
    else finish(file ?? node)
  }

  async function save(copy: boolean) {
    if (!doc || !file) return
    setAsking(null)
    setTool(null)
    setBusy(true)
    try {
      const [{ writePdf }, font] = await Promise.all([
        import('./write'),
        fetch(interUrl).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new ApiError(r.status, 'internal')))),
      ])
      const bytes = await writePdf(await doc.getData(), new Uint8Array(font), { ...work.now, boxes: boxes.current })
      const content = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/pdf' })
      if (lockId && !copy) {
        const saved = await saveVersion(file, content)
        showToast(t('pdf.saved', { name: displayName(saved) }))
        finish(saved)
      } else {
        const name = t(signed ? 'pdf.copySigned' : 'pdf.copyFilled', { name: displayName(file) }) + '.pdf'
        const made = await saveCopy(file, name, content, !lockId)
        showToast(t('editor.copySaved', { name: made.name }))
        finish(file)
      }
    } catch (err) {
      setBusy(false)
      if (err instanceof ApiError && lostFile.includes(err.code)) return setProblem(err)
      let text = err instanceof ApiError ? errorText(t, err) : ''
      if (err instanceof Error && 'chars' in err) text = t('pdf.unwritable', { chars: String(err.chars) })
      if (err instanceof Error && 'field' in err) text = t('pdf.tooLong', { field: String(err.field) })
      if (!text) console.error(err)
      showToast(text || t('pdf.failed'), { error: true })
    }
  }

  // saveVersion takes the lock again if it lapsed (a laptop that slept). If
  // the file changed meanwhile, the version still says so.
  async function saveVersion(f: Node, content: Blob): Promise<Node> {
    const start = () => api.createEditUpload(f.id, lock.current!, f.version ?? '', content.size)
    const up = await start().catch(async (err) => {
      if (!(err instanceof ApiError && err.code === 'lock_lost')) throw err
      lock.current = (await api.takeLock(f.id)).lockId
      return start()
    })
    return sendUpload(up, content)
  }

  function onKey(e: React.KeyboardEvent) {
    if ((e.target as HTMLElement).closest('.modal')) return
    const ctrl = e.ctrlKey || e.metaKey
    if (e.key === 'Escape') {
      e.stopPropagation()
      if (tool) setTool(null)
      else if (active !== null) {
        setActive(null)
        root.current?.focus()
      } else close()
    } else if (ctrl && !e.altKey && e.key.toLowerCase() === 'z') step(e.shiftKey ? redo : undo)
    else if (ctrl && !e.altKey && e.key.toLowerCase() === 'y') step(redo)
    else if (e.key === 'Tab') return trapTab(e, root.current!)
    else return
    e.preventDefault()
  }
  const step = (f: typeof undo) => {
    if (!ready) return
    setEditing(null)
    setWork((h) => f(h))
  }

  function overlay(page: PDFPageProxy, scale: number) {
    const n = page.pageNumber
    const box = (boxes.current[n] ??= { view: page.view, rotate: page.rotate, unit: page.userUnit })
    const size = shownSize(box)
    return (
      <div data-page={n} className={'fill-layer' + (tool ? ' fill-layer--placing' : '')}
        onClick={(e) => {
          if (!tool) return setActive(null)
          if (!ready) return
          const r = e.currentTarget.getBoundingClientRect()
          place(tool, n, { x: (e.clientX - r.x) / scale, y: (e.clientY - r.y) / scale })
        }}>
        <Fields page={page} scale={scale} values={values} disabled={!ready}
          onValue={(name, v) => commit({ items, values: { ...values, [name]: v } }, typeof v === 'string' ? 'field' + name : undefined)} />
        {items.filter((it) => it.page === n).map((it) => (
          <Placed key={it.id} item={it} scale={scale} page={size} disabled={!ready} active={active === it.id} editing={editing === it.id}
            onSelect={() => setActive(it.id)} onChange={setItem} onDelete={() => remove(it.id)}
            onText={(text) => setItem(withText(it, text, measure, size), 'text' + it.id)}
            onEdit={(on) => {
              if (on) return setEditing(it.id)
              if (editing !== it.id) return
              setEditing(null)
              if (!it.text?.trim()) remove(it.id)
            }} />
        ))}
      </div>
    )
  }

  const who = problem?.body
  const note = problem
    ? problem.code === 'edit_conflict' && typeof who?.at === 'string'
      ? t('editor.conflict', { name: String(who.by || t('editor.someone')), date: formatDateTime(who.at, locale) })
      : errorText(t, problem)
    : blocked && t(blocked)
  const where = !lockId ? t('pdf.saveCopyBody') : days ? t('pdf.saveBody', { days }) : t('pdf.saveBodyShort')
  return (
    <div ref={root} role="dialog" aria-modal="true" aria-label={`${t('pdf.fillSign')}: ${displayName(node)}`} tabIndex={-1}
      className="editor fill" onKeyDown={onKey}>
      <div className="editor__head">
        <button type="button" className="editor__close" aria-label={t('common.close')} title={t('common.close')} disabled={busy} onClick={close}>
          <Icon d={icons.close} />
        </button>
        <Icon d={fileTypes.pdf.d} stroke={fileTypes.pdf.c} />
        <div className="editor__titles">
          <strong className="fill__name">{displayName(node)}</strong>
          <span className="fill__sub" role="status">{busy ? t('editor.saving') : t('pdf.fillSign')}</span>
        </div>
        <button type="button" className="editor__tool" aria-label={t('editor.undo')} title={t('editor.undo')} disabled={!ready || !work.past.length}
          onClick={() => step(undo)}>
          <Icon d={paths.undo} size={18} />
        </button>
        <button type="button" className="editor__tool" aria-label={t('editor.redo')} title={t('editor.redo')} disabled={!ready || !work.future.length}
          onClick={() => step(redo)}>
          <Icon d={paths.redo} size={18} />
        </button>
        <button type="button" className="btn btn--primary" disabled={!ready || !dirty || !!problem} onClick={() => setAsking('save')}>
          {t('account.save')}
        </button>
      </div>
      {note && (
        <div className="editor__bar" role="alert">
          <p>{note}</p>
          {problem && dirty && (
            <button type="button" className="btn btn--small" disabled={busy} onClick={() => save(true)}>
              <Icon d={icons.copy} size={16} />
              {t('editor.saveCopy')}
            </button>
          )}
        </div>
      )}
      <div className="editor__main fill__stage">
        {file && (
          <PdfView url={contentUrl(node.id)} overlay={overlay} onOpen={opened}
            onFail={(err) => setBlocked((err as Error)?.name === 'PasswordException' ? 'pdf.locked' : 'pdf.unreadable')} />
        )}
      </div>
      {!blocked && (
        <div className="fill__tools" role="toolbar" aria-label={t('pdf.tools')}>
          {tools.map(({ kind, glyph }) => (
            <button key={kind} type="button" aria-pressed={tool?.kind === kind} disabled={!ready}
              // A click without a pointer came from the keyboard.
              onClick={(e) => pick(kind, e.detail === 0)}>
              {glyph}
              {t(`pdf.${kind === 'signature' ? 'sign' : kind}`)}
            </button>
          ))}
        </div>
      )}
      {tool && <p className="fill__hint" role="status">{t('pdf.tapPage')}</p>}
      {sheet && (
        <SignatureSheet kind={sheet.kind} onClose={() => setSheet(null)}
          onUse={(picture) => {
            setSheet(null)
            if (sheet.keys) placeHere({ kind: sheet.kind, picture })
            else setTool({ kind: sheet.kind, picture })
          }} />
      )}
      {asking && (
        <Modal title={t('pdf.saveTitle', { name: displayName(node) })} onClose={() => setAsking(null)}>
          <p className="modal__body">{problem ? note : where}</p>
          <div className="modal__foot modal__foot--wrap">
            {/* First, so it has the focus: Enter never throws the work away. */}
            <button type="button" className="btn" onClick={() => setAsking(null)}>{t('editor.keepEditing')}</button>
            {asking === 'close' && (
              <button type="button" className="btn btn--danger" onClick={() => {
                setAsking(null)
                finish(file ?? node)
              }}>
                {t('pdf.discard')}
              </button>
            )}
            <button type="button" className="btn btn--primary" onClick={() => save(!!problem)}>
              {t(problem ? 'editor.saveCopy' : 'account.save')}
            </button>
          </div>
        </Modal>
      )}
    </div>
  )
}
