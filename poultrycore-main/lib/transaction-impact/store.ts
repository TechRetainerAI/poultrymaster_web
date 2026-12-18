// =============================================================================
// Transaction Impact drawer state. Any page opens the ONE drawer with
// openImpact(type, id); there is no per-page impact logic. A stack lets the user
// follow a related record (sale -> its later payment) and come back.
// =============================================================================

import { create } from "zustand"

export interface ImpactTarget { type: string; id: string }

interface ImpactState {
  stack: ImpactTarget[]
  open: boolean
  asOf: string | null
  openImpact: (type: string, id: string | number) => void
  push: (type: string, id: string | number) => void
  back: () => void
  close: () => void
  setAsOf: (d: string | null) => void
}

export const useImpactStore = create<ImpactState>((set) => ({
  stack: [],
  open: false,
  asOf: null,
  openImpact: (type, id) => set({ stack: [{ type, id: String(id) }], open: true, asOf: null }),
  push: (type, id) => set((s) => ({ stack: [...s.stack, { type, id: String(id) }] })),
  back: () => set((s) => ({ stack: s.stack.length > 1 ? s.stack.slice(0, -1) : s.stack })),
  close: () => set({ open: false }),
  setAsOf: (d) => set({ asOf: d }),
}))

/** Convenience for row actions: `onClick={() => openImpact("sale", row.id)}`. */
export function openImpact(type: string, id: string | number) {
  useImpactStore.getState().openImpact(type, id)
}

/** The full Explorer page URL for a record. */
export function impactPageHref(type: string, id: string | number) {
  return `/transaction-impact?type=${encodeURIComponent(type)}&id=${encodeURIComponent(String(id))}`
}
