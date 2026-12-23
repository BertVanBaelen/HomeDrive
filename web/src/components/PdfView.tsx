import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { AnnotationMode, getDocument, GlobalWorkerOptions, type PDFDocumentProxy, type PDFPageProxy } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { useT } from '../i18n'
import { mostVisiblePage } from '../zoom'
import { useZoomControls } from './ZoomStage'

// pdf.js parses the file in a worker served from our own origin, so the
// Content-Security-Policy stays as strict as for the rest of the app. This
// module is loaded only when a PDF is opened.
GlobalWorkerOptions.workerSrc = workerUrl

const maxWidth = 900
const zoomMin = 0.5
const zoomMax = 3
// Browsers (iPhones first) refuse canvases much larger than this; past it,
// a page is drawn at a lower resolution instead of not at all.
const maxCanvasPixels = 16_000_000

// PdfView shows every page of a PDF, one below the other, with a zoom bar.
// Pages are drawn when they come near the screen, sharp at every zoom.
// Zooming keeps the point under the pointer (or the middle) in place. With
// an overlay (to fill the PDF in) that is laid over every page drawn, and
// form fields are left to it; scale is the page's size to its own points.
export default function PdfView({ url, overlay, onOpen, onFail }: {
  url: string
  overlay?: (page: PDFPageProxy, scale: number) => ReactNode
  onOpen?: (doc: PDFDocumentProxy) => void
  onFail?: (err: unknown) => void
}) {
  const t = useT()
  const { shown, reveal } = useZoomControls()
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null)
  const [failed, setFailed] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [zoom, setZoom] = useState(1)
  const zoomRef = useRef(1)
  const [page, setPage] = useState(1)
  const anchor = useRef<{ x: number; y: number; ratio: number } | null>(null)
  const tell = useRef({ onOpen, onFail })
  tell.current = { onOpen, onFail }

  useEffect(() => {
    let live = true
    const task = getDocument({ url, withCredentials: true })
    task.promise.then((doc) => {
      if (!live) return
      setDoc(doc)
      tell.current.onOpen?.(doc)
    }, (err) => {
      if (!live) return
      setFailed(true)
      tell.current.onFail?.(err)
    })
    return () => {
      live = false
      task.destroy()
    }
  }, [url])

  // Follow the available width (window resizes, info drawer opening).
  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(Math.min(maxWidth, el.clientWidth - 24)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const zoomBy = useCallback((f: (z: number) => number, at?: { x: number; y: number }) => {
    const el = box.current
    const z = zoomRef.current
    const n = Math.max(zoomMin, Math.min(zoomMax, Math.round(f(z) * 100) / 100))
    if (!el || n === z) return
    const point = at ?? { x: el.clientWidth / 2, y: el.clientHeight / 2 }
    if (anchor.current) anchor.current.ratio *= n / z
    else anchor.current = { ...point, ratio: n / z }
    zoomRef.current = n
    setZoom(n)
  }, [])

  // Keep the anchor point where it was once the pages have their new size.
  useLayoutEffect(() => {
    const el = box.current
    const a = anchor.current
    anchor.current = null
    if (!el || !a) return
    el.scrollLeft = (el.scrollLeft + a.x) * a.ratio - a.x
    el.scrollTop = (el.scrollTop + a.y) * a.ratio - a.y
  }, [zoom])

  // Intercept two fingers before the browser consumes the gesture as a pan.
  // A single finger is left entirely to the scroll container.
  useEffect(() => {
    const el = box.current
    if (!el) return
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      reveal()
      const r = el.getBoundingClientRect()
      zoomBy((z) => z * Math.exp(-e.deltaY / 300), { x: e.clientX - r.left, y: e.clientY - r.top })
    }
    const distance = (a: Touch, b: Touch) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1
    let pinch: { distance: number; zoom: number; mid: { x: number; y: number } } | undefined
    const start = (e: TouchEvent) => {
      if (e.touches.length !== 2) return
      if (e.cancelable) e.preventDefault()
      reveal()
      const a = e.touches[0]
      const b = e.touches[1]
      const r = el.getBoundingClientRect()
      pinch = {
        distance: distance(a, b),
        zoom: zoomRef.current,
        mid: { x: (a.clientX + b.clientX) / 2 - r.left, y: (a.clientY + b.clientY) / 2 - r.top },
      }
    }
    const move = (e: TouchEvent) => {
      if (!pinch || e.touches.length !== 2) return
      if (e.cancelable) e.preventDefault()
      reveal()
      const scale = pinch.zoom * distance(e.touches[0], e.touches[1]) / pinch.distance
      zoomBy(() => scale, pinch.mid)
    }
    const end = () => { pinch = undefined }
    const gesture = (e: Event) => e.preventDefault()
    el.addEventListener('wheel', wheel, { passive: false })
    el.addEventListener('touchstart', start, { passive: false })
    el.addEventListener('touchmove', move, { passive: false })
    el.addEventListener('touchend', end)
    el.addEventListener('touchcancel', end)
    el.addEventListener('gesturestart', gesture, { passive: false })
    el.addEventListener('gesturechange', gesture, { passive: false })
    return () => {
      el.removeEventListener('wheel', wheel)
      el.removeEventListener('touchstart', start)
      el.removeEventListener('touchmove', move)
      el.removeEventListener('touchend', end)
      el.removeEventListener('touchcancel', end)
      el.removeEventListener('gesturestart', gesture)
      el.removeEventListener('gesturechange', gesture)
    }
  }, [reveal, zoomBy])

  const laidOut = width > 0
  useEffect(() => {
    const el = box.current
    if (!el || !doc || !laidOut) return
    const pages = el.querySelectorAll('.pdf__page')
    const updatePage = () => {
      const r = el.getBoundingClientRect()
      const left = r.left + el.clientLeft
      const top = r.top + el.clientTop
      const next = mostVisiblePage(pages.length, (i) => pages[i].getBoundingClientRect(), {
        left, top, right: left + el.clientWidth, bottom: top + el.clientHeight,
      })
      if (next !== undefined) setPage(next + 1)
    }
    el.addEventListener('scroll', updatePage, { passive: true })
    const resize = new ResizeObserver(updatePage)
    resize.observe(el)
    pages.forEach((p) => resize.observe(p))
    updatePage()
    return () => {
      el.removeEventListener('scroll', updatePage)
      resize.disconnect()
    }
  }, [doc, laidOut])

  const pageWidth = Math.round(width * zoom)
  return (
    <div className="pdf-viewer" onClick={reveal}>
      <div ref={box} className={'pdf' + (zoom > 1 ? ' pdf--zoomed' : '')}>
        {failed && <p className="viewer__none">{t('viewer.pdfFailed')}</p>}
        {!doc && !failed && <p className="pdf__loading">{t('loading')}</p>}
        {doc &&
          laidOut &&
          Array.from({ length: doc.numPages }, (_, i) => <PdfPage key={i} doc={doc} n={i + 1} width={pageWidth} overlay={overlay} />)}
      </div>
      {doc && (
        <div className={'zoom-bar pdf__zoom' + (shown ? ' zoom-bar--shown' : '')} role="group" aria-label={t('zoom.label')}>
          <button type="button" disabled={zoom <= zoomMin} aria-label={t('zoom.out')} onClick={() => zoomBy((z) => z - 0.25)}>−</button>
          <span>{Math.round(zoom * 100)}%</span>
          <button type="button" disabled={zoom >= zoomMax} aria-label={t('zoom.in')} onClick={() => zoomBy((z) => z + 0.25)}>+</button>
          <button type="button" disabled={zoom === 1} onClick={() => zoomBy(() => 1)}>{t('zoom.fit')}</button>
          <span className="pdf__current-page">{t('viewer.pdfPageOf', { n: page, total: doc.numPages })}</span>
        </div>
      )}
    </div>
  )
}

function PdfPage({ doc, n, width, overlay }: {
  doc: PDFDocumentProxy
  n: number
  width: number
  overlay?: (page: PDFPageProxy, scale: number) => ReactNode
}) {
  const t = useT()
  const canvas = useRef<HTMLCanvasElement>(null)
  const drawn = useRef(false)
  const [ratio, setRatio] = useState(1.414) // A4 until the page says otherwise
  const [visible, setVisible] = useState(n <= 2)
  const [shown, setShown] = useState<{ page: PDFPageProxy; width: number } | null>(null)
  const filling = !!overlay

  useEffect(() => {
    const el = canvas.current
    if (!el || visible) return
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setVisible(true), { rootMargin: '600px 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [visible])

  useEffect(() => {
    if (!visible) return
    let cancelled = false
    let task: { cancel: () => void } | null = null
    // Wait for a zoom to settle before drawing at the new size; the browser
    // stretches the old drawing meanwhile. The first drawing doesn't wait.
    const timer = setTimeout(() => {
      doc.getPage(n).then((page) => {
        if (cancelled || !canvas.current) return
        const base = page.getViewport({ scale: 1 })
        setRatio(base.height / base.width)
        setShown({ page, width: base.width })
        let scale = (width / base.width) * (window.devicePixelRatio || 1)
        const pixels = base.width * base.height * scale * scale
        if (pixels > maxCanvasPixels) scale *= Math.sqrt(maxCanvasPixels / pixels)
        const viewport = page.getViewport({ scale })
        const el = canvas.current
        el.width = Math.floor(viewport.width)
        el.height = Math.floor(viewport.height)
        const render = page.render({ canvas: el, viewport, annotationMode: filling ? AnnotationMode.ENABLE_FORMS : AnnotationMode.ENABLE })
        task = render
        render.promise.catch(() => {})
        drawn.current = true
      })
    }, drawn.current ? 150 : 0)
    return () => {
      cancelled = true
      clearTimeout(timer)
      task?.cancel()
    }
  }, [doc, n, width, visible, filling])

  const style = { width: `${width}px`, height: `${Math.round(width * ratio)}px` }
  const picture = (
    <canvas ref={canvas} className={overlay ? undefined : 'pdf__page'} aria-label={t('viewer.pdfPage', { n })} role="img" style={style} />
  )
  return overlay ? (
    <div className="pdf__page" style={style}>
      {picture}
      {shown && overlay(shown.page, width / shown.width)}
    </div>
  ) : picture
}
