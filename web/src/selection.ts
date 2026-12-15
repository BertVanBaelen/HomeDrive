import { useCallback, useEffect, useLayoutEffect, useReducer, useRef } from 'react'

export const maxSelection = 500

type Items = { id: string }[]
type SelectionState = { ids: Set<string>; anchor: string | null }
type SelectionAction =
  | { type: 'clear'; ifCurrent?: Set<string> }
  | { type: 'all' | 'prune'; items: Items }
  | { type: 'only'; items: Items; id: string }
  | { type: 'toggle'; items: Items; id: string; range: boolean }

const empty: SelectionState = { ids: new Set(), anchor: null }

export function selectionReducer(state: SelectionState, action: SelectionAction): SelectionState {
  switch (action.type) {
    case 'clear':
      return action.ifCurrent && action.ifCurrent !== state.ids ? state : empty
    case 'all':
      return { ids: new Set(action.items.slice(0, maxSelection).map((n) => n.id)), anchor: null }
    case 'prune': {
      if (!state.ids.size) return state
      const live = new Set(action.items.map((n) => n.id))
      const ids = new Set([...state.ids].filter((id) => live.has(id)))
      if (!ids.size) return empty
      const anchor = state.anchor && live.has(state.anchor) ? state.anchor : null
      return ids.size === state.ids.size && anchor === state.anchor ? state : { ids, anchor }
    }
    case 'only':
      return action.items.some((n) => n.id === action.id) ? { ids: new Set([action.id]), anchor: action.id } : state
    case 'toggle': {
      const { id, items, range } = action
      if (!items.some((n) => n.id === id)) return state
      const anchor = range && state.anchor && items.some((n) => n.id === state.anchor) ? state.anchor : null
      const ids = selectionToggle(state.ids, items, anchor, id, range)
      return ids.size ? { ids, anchor: anchor ?? id } : empty
    }
  }
}

// Keep IDs and their range anchor in the same update, even for batched clicks.
export function useSelection(items: Items | null) {
  const [{ ids }, dispatch] = useReducer(selectionReducer, empty)
  const clear = useCallback(() => dispatch({ type: 'clear' }), [])
  const clearSubmitted = useCallback(() => dispatch({ type: 'clear', ifCurrent: ids }), [ids])
  const toggle = useCallback((id: string, range: boolean) => dispatch({ type: 'toggle', items: items ?? [], id, range }), [items])
  const selectOnly = useCallback((id: string) => dispatch({ type: 'only', items: items ?? [], id }), [items])
  const selectAll = useCallback(() => dispatch({ type: 'all', items: items ?? [] }), [items])

  useLayoutEffect(() => dispatch({ type: 'prune', items: items ?? [] }), [items])

  return { ids, clear, clearSubmitted, toggle, selectOnly, selectAll }
}

export function selectionToggle(
  selected: Set<string>,
  items: { id: string }[],
  anchor: string | null,
  id: string,
  range: boolean,
): Set<string> {
  const next = new Set(selected)
  if (range && anchor) {
    const a = items.findIndex((n) => n.id === anchor)
    const b = items.findIndex((n) => n.id === id)
    if (a >= 0 && b >= 0) {
      for (let i = Math.min(a, b); i <= Math.max(a, b) && next.size < maxSelection; i++) next.add(items[i].id)
      return next
    }
  }
  if (next.has(id)) next.delete(id)
  else if (next.size < maxSelection) next.add(id)
  return next
}

// ownsKeys tells whether a key press is the file list's to handle: not
// while typing, and not while a dialog, the viewer or the editor is open.
export function ownsKeys(e: Pick<Event, 'target' | 'defaultPrevented'>): boolean {
  const target = e.target as HTMLElement | null
  if (e.defaultPrevented || target?.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return false
  return !document.querySelector('[aria-modal="true"], .editor')
}

// Ctrl/⌘+A belongs to the list and its controls. Esc still dismisses selection.
export function useSelectionKeys(selection: { ids: Set<string>; clear: () => void; selectAll: () => void }, hasItems: boolean) {
  const ref = useRef(selection)
  ref.current = selection
  useEffect(() => {
    if (!hasItems) return
    function keys(e: KeyboardEvent) {
      if (!ownsKeys(e)) return
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'a') {
        const scope = (e.target as Element | null)?.closest?.('[data-selection-scope]')
        if (!scope || (scope.getAttribute('data-selection-scope') === 'self' && e.target !== scope)) return
        e.preventDefault()
        ref.current.selectAll()
      } else if (e.key === 'Escape' && ref.current.ids.size) {
        e.preventDefault()
        ref.current.clear()
      }
    }
    document.addEventListener('keydown', keys)
    return () => document.removeEventListener('keydown', keys)
  }, [hasItems])
}
