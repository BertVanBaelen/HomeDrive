import type { KeyboardEvent } from 'react'

const tabbable = 'button:not(:disabled), input, textarea, select, [contenteditable="true"], [tabindex="0"]'

// trapTab keeps Tab inside a full-screen view.
export function trapTab(e: KeyboardEvent, root: HTMLElement) {
  const all = [...root.querySelectorAll<HTMLElement>(tabbable)]
  const i = all.indexOf(document.activeElement as HTMLElement)
  const to = e.shiftKey ? (i <= 0 ? all.at(-1) : null) : i === all.length - 1 ? all[0] : null
  if (!to) return
  e.preventDefault()
  to.focus()
}
