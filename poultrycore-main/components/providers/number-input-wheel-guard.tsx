'use client'

import { useEffect } from 'react'

/**
 * Browsers change a focused <input type="number"> when the mouse wheel turns
 * over it, so users altered quantities and prices without noticing. When the
 * wheel turns over the focused number box, take focus off it: the value stays
 * as typed and the page scrolls as normal.
 */
export function NumberInputWheelGuard() {
  useEffect(() => {
    const onWheel = (e: WheelEvent) => {
      const el = e.target
      if (
        el instanceof HTMLInputElement &&
        el.type === 'number' &&
        document.activeElement === el
      ) {
        el.blur()
      }
    }
    document.addEventListener('wheel', onWheel, { capture: true, passive: true })
    return () => document.removeEventListener('wheel', onWheel, { capture: true })
  }, [])
  return null
}
