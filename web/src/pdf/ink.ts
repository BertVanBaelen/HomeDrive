// The drawing pad's line: like a pen, smoothed and thinner when it moves
// fast.

export interface Dot {
  x: number
  y: number
  t: number // ms
}

export interface Inked extends Dot {
  w: number // the line's width here
}

const thin = 1.2
const thick = 3.6

// addDot appends a point to a stroke with the width the line has there. The
// width follows the speed slowly, so it never jumps.
export function addDot(stroke: Inked[], dot: Dot): Inked[] {
  const last = stroke.at(-1)
  if (!last) return [{ ...dot, w: (thin + thick) / 2 }]
  const moved = Math.hypot(dot.x - last.x, dot.y - last.y)
  if (moved < 1) return stroke
  const speed = moved / Math.max(1, dot.t - last.t) // px per ms
  const target = Math.max(thin, thick - speed * 1.3)
  return [...stroke, { ...dot, w: last.w * 0.7 + target * 0.3 }]
}

export function bounds(strokes: Inked[][]): { x: number; y: number; w: number; h: number } | null {
  const all = strokes.flat()
  if (!all.length) return null
  const x0 = Math.min(...all.map((d) => d.x)) - thick
  const y0 = Math.min(...all.map((d) => d.y)) - thick
  return { x: x0, y: y0, w: Math.max(...all.map((d) => d.x)) + thick - x0, h: Math.max(...all.map((d) => d.y)) + thick - y0 }
}

export function drawStrokes(c: CanvasRenderingContext2D, strokes: Inked[][]) {
  c.lineCap = c.lineJoin = 'round'
  for (const s of strokes) {
    if (s.length === 1) {
      c.beginPath()
      c.arc(s[0].x, s[0].y, s[0].w / 2, 0, 2 * Math.PI)
      c.fill()
    }
    // Curves from middle to middle, bent by the points between them.
    for (let i = 1; i < s.length; i++) {
      const [a, b, d] = [s[Math.max(0, i - 2)], s[i - 1], s[i]]
      c.beginPath()
      c.lineWidth = d.w
      c.moveTo((a.x + b.x) / 2, (a.y + b.y) / 2)
      c.quadraticCurveTo(b.x, b.y, i === s.length - 1 ? d.x : (b.x + d.x) / 2, i === s.length - 1 ? d.y : (b.y + d.y) / 2)
      c.stroke()
    }
  }
}

// initialsOf makes "BVB" of "Bert Van Baelen".
export const initialsOf = (name: string) =>
  name.split(/[\s-]+/).filter(Boolean).map((w) => [...w][0].toLocaleUpperCase()).join('').slice(0, 6)
