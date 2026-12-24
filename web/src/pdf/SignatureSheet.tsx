import { useEffect, useId, useRef, useState } from 'react'
import '@fontsource/caveat/latin-400.css'
import '@fontsource/caveat/latin-ext-400.css'
import { api, type SignatureKind } from '../api'
import { errorText, Modal } from '../components/Dialogs'
import { Icon, icons } from '../components/Icon'
import { showToast } from '../components/Toast'
import { useT } from '../i18n'
import { addDot, bounds, drawStrokes, initialsOf, type Inked } from './ink'
import type { Size } from './place'

// Picture is a signature ready to place: a PNG (base64) and its size.
export interface Picture extends Size {
  png: string
}

const ink = '#1e3a8a'
const maxW = 1600
const maxH = 600

// SignatureSheet offers the signature (or initials) saved with the account,
// or makes one: drawn, or typed in a handwriting font. What is made is kept
// with the account. With replace it goes straight to making one.
export default function SignatureSheet({ kind, replace, onUse, onClose }: {
  kind: SignatureKind
  replace?: boolean
  onUse: (p: Picture) => void
  onClose: () => void
}) {
  const t = useT()
  const [saved, setSaved] = useState<string | null | undefined>(replace ? null : undefined)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (replace) return
    let live = true
    api.signatures().then(
      (all) => live && setSaved(all.find((s) => s.kind === kind)?.png ?? null),
      (err) => {
        // Making one still works.
        if (live) setSaved(null)
        showToast(errorText(t, err), { error: true })
      },
    )
    return () => {
      live = false
    }
  }, [kind, replace])

  async function use(png: string) {
    try {
      const img = new Image()
      img.src = 'data:image/png;base64,' + png
      await img.decode()
      onUse({ png, w: img.naturalWidth, h: img.naturalHeight })
    } catch {
      showToast(t('error.invalid_signature'), { error: true })
    }
  }

  async function keep(canvas: HTMLCanvasElement) {
    setBusy(true)
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'))
    if (!blob) return setBusy(false)
    try {
      await api.saveSignature(kind, blob)
    } catch (err) {
      showToast(errorText(t, err), { error: true })
      // In a PDF it can still be used this once.
      if (replace) return setBusy(false)
    }
    await use(canvas.toDataURL('image/png').split(',')[1])
    setBusy(false)
  }

  async function remove() {
    setBusy(true)
    try {
      await api.deleteSignature(kind)
      setSaved(null)
    } catch (err) {
      showToast(errorText(t, err), { error: true })
    }
    setBusy(false)
  }

  return (
    <Modal title={t(`pdf.your.${kind}`)} onClose={onClose}>
      {saved === undefined && <p className="modal__body">{t('loading')}</p>}
      {saved && (
        <>
          <div className="sigtile">
            <button type="button" className="sigtile__use" disabled={busy} aria-label={t(`pdf.use.${kind}`)} onClick={() => use(saved)}>
              <img src={'data:image/png;base64,' + saved} alt="" />
            </button>
            <button type="button" className="icon-btn" disabled={busy} aria-label={t('pdf.deleteSaved')} title={t('pdf.deleteSaved')} onClick={remove}>
              <Icon d={icons.trash} />
            </button>
          </div>
          <p className="field__hint">{t('pdf.savedWith')}</p>
          <button type="button" className="btn" disabled={busy} onClick={() => setSaved(null)}>
            <Icon d={icons.plus} size={18} />
            {t(`pdf.new.${kind}`)}
          </button>
        </>
      )}
      {saved === null && <Make kind={kind} busy={busy} onMade={keep} />}
    </Modal>
  )
}

function Make({ kind, busy, onMade }: { kind: SignatureKind; busy: boolean; onMade: (c: HTMLCanvasElement) => void }) {
  const t = useT()
  const [typing, setTyping] = useState(false)
  const [strokes, setStrokes] = useState<Inked[][]>([])
  const [text, setText] = useState('')
  const nameId = useId()

  useEffect(() => {
    let live = true
    api.me().then((u) => live && setText((s) => s || (kind === 'initials' ? initialsOf(u.name) : u.name)), () => {})
    return () => {
      live = false
    }
  }, [kind])

  const ready = typing ? !!text.trim() : strokes.length > 0
  async function use() {
    const canvas = typing ? await typed(text.trim()) : drawn(strokes)
    if (canvas) onMade(canvas)
  }

  return (
    <>
      <div className="sigtabs" role="group" aria-label={t('pdf.how')}>
        <button type="button" aria-pressed={!typing} onClick={() => setTyping(false)}>{t('pdf.draw')}</button>
        <button type="button" aria-pressed={typing} onClick={() => setTyping(true)}>{t('pdf.type')}</button>
      </div>
      {typing ? (
        <div className="field">
          <label htmlFor={nameId}>{t(`pdf.typed.${kind}`)}</label>
          <input id={nameId} value={text} maxLength={60} autoComplete="off" spellCheck={false} onChange={(e) => setText(e.target.value)} />
          <div className="sigpad sigpad--typed" aria-hidden="true">{text}</div>
        </div>
      ) : (
        <Pad strokes={strokes} onStrokes={setStrokes} />
      )}
      <div className="modal__foot modal__foot--split">
        <button type="button" className="btn" disabled={busy || !ready} onClick={() => (typing ? setText('') : setStrokes([]))}>{t('pdf.clear')}</button>
        <button type="button" className="btn btn--primary" disabled={busy || !ready} onClick={use}>{t('pdf.use')}</button>
      </div>
    </>
  )
}

function Pad({ strokes, onStrokes }: { strokes: Inked[][]; onStrokes: (s: Inked[][]) => void }) {
  const t = useT()
  const canvas = useRef<HTMLCanvasElement>(null)
  const pen = useRef<{ id: number; line: Inked[] } | null>(null)

  function paint(extra: Inked[][] = []) {
    const el = canvas.current!
    const ratio = window.devicePixelRatio || 1
    el.width = el.clientWidth * ratio
    el.height = el.clientHeight * ratio
    const c = el.getContext('2d')!
    c.scale(ratio, ratio)
    c.strokeStyle = c.fillStyle = ink
    drawStrokes(c, [...strokes, ...extra])
  }
  useEffect(paint, [strokes])

  function add(e: React.PointerEvent) {
    const p = pen.current
    if (!p || p.id !== e.pointerId) return
    const r = canvas.current!.getBoundingClientRect()
    // All the points since the last frame, for a rounder line.
    const events = e.nativeEvent.getCoalescedEvents?.() ?? []
    for (const m of events.length ? events : [e.nativeEvent]) {
      p.line = addDot(p.line, { x: m.clientX - r.left, y: m.clientY - r.top, t: m.timeStamp })
    }
    paint([p.line])
  }
  function end(e: React.PointerEvent) {
    const p = pen.current
    if (!p || p.id !== e.pointerId) return
    pen.current = null
    onStrokes([...strokes, p.line])
  }
  return (
    <canvas ref={canvas} className="sigpad" role="img" aria-label={t('pdf.pad')}
      onPointerDown={(e) => {
        if (pen.current || e.button) return
        e.currentTarget.setPointerCapture(e.pointerId)
        pen.current = { id: e.pointerId, line: [] }
        add(e)
      }}
      onPointerMove={add} onPointerUp={end} onPointerCancel={end} />
  )
}

function canvasOf(w: number, h: number, scale: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const s = Math.min(scale, maxW / w, maxH / h)
  const el = document.createElement('canvas')
  el.width = Math.max(1, Math.floor(w * s))
  el.height = Math.max(1, Math.floor(h * s))
  const c = el.getContext('2d')!
  c.scale(s, s)
  c.strokeStyle = c.fillStyle = ink
  return [el, c]
}

function drawn(strokes: Inked[][]): HTMLCanvasElement | null {
  const b = bounds(strokes)
  if (!b) return null
  const [el, c] = canvasOf(b.w, b.h, 3)
  c.translate(-b.x, -b.y)
  drawStrokes(c, strokes)
  return el
}

async function typed(text: string): Promise<HTMLCanvasElement> {
  const font = '100px Caveat, cursive'
  await document.fonts.load(font, text).catch(() => {})
  const probe = document.createElement('canvas').getContext('2d')!
  probe.font = font
  const m = probe.measureText(text)
  const left = m.actualBoundingBoxLeft + 6
  const top = m.actualBoundingBoxAscent + 6
  const [el, c] = canvasOf(left + m.actualBoundingBoxRight + 6, top + m.actualBoundingBoxDescent + 6, 3)
  c.font = font
  c.fillText(text, left, top)
  return el
}
