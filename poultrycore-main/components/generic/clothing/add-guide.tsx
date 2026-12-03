"use client"

// "Which button do I use?" for a clothing shop (migration 528): New style vs New item.
// Shown on Products & Services and on Styles & sizes. It can be hidden; the choice is kept
// in localStorage so it does not come back on every visit (the "?" button shows it again).

import { useEffect, useState } from "react"
import { HelpCircle, Package, Shirt, X } from "lucide-react"
import { Button } from "@/components/ui/button"

const KEY = "clothing.addGuide.hidden"

export function ClothingAddGuide({ onNewStyle, onNewItem }: { onNewStyle?: () => void; onNewItem?: () => void }) {
  const [hidden, setHidden] = useState(true)
  useEffect(() => { setHidden(localStorage.getItem(KEY) === "1") }, [])
  const hide = (v: boolean) => { setHidden(v); localStorage.setItem(KEY, v ? "1" : "0") }

  if (hidden) {
    return (
      <button onClick={() => hide(false)} className="inline-flex items-center gap-1 text-xs text-indigo-700 hover:underline">
        <HelpCircle className="h-3.5 w-3.5" /> New style or New item: which one do I use?
      </button>
    )
  }

  return (
    <div className="relative rounded-xl border border-indigo-100 bg-gradient-to-br from-indigo-50/70 to-white p-4">
      <button onClick={() => hide(true)} className="absolute right-2 top-2 rounded-full p-1 text-slate-400 hover:bg-white hover:text-slate-600" title="Hide">
        <X className="h-4 w-4" />
      </button>
      <div className="mb-3 text-sm font-semibold text-slate-800">Which one do I use?</div>
      <div className="grid gap-3 md:grid-cols-2">
        <div className="rounded-lg border border-indigo-200 bg-white p-3">
          <div className="flex items-center gap-2">
            <span className="grid h-8 w-8 place-items-center rounded-lg bg-indigo-600 text-white"><Shirt className="h-4 w-4" /></span>
            <div className="font-semibold text-indigo-900">New style (sizes × colours)</div>
          </div>
          <p className="mt-2 text-sm text-slate-600">
            For <strong>one design sold in several sizes or colours</strong>. You fill one form and one price grid, and it makes a
            separate item for every size and colour, each with its own stock and barcode, kept together as one style.
          </p>
          <div className="mt-2 rounded-md bg-indigo-50 px-2 py-1.5 text-xs text-indigo-900">
            e.g. “Men's slim jeans” in W30, W32, W34 × Blue, Black → <strong>6 items</strong> in one style
          </div>
          {onNewStyle && <Button size="sm" className="mt-3 bg-indigo-600 hover:bg-indigo-700" onClick={onNewStyle}>New style</Button>}
        </div>
        <div className="rounded-lg border bg-white p-3">
          <div className="flex items-center gap-2">
            <span className="grid h-8 w-8 place-items-center rounded-lg bg-slate-700 text-white"><Package className="h-4 w-4" /></span>
            <div className="font-semibold text-slate-900">New item</div>
          </div>
          <p className="mt-2 text-sm text-slate-600">
            For <strong>one single thing</strong>: an item with no sizes (belt, bag, cap), a one-off piece in one size, or a
            <strong> bale</strong> you buy whole (switch on “This is a bale”). It makes exactly one item.
          </p>
          <div className="mt-2 rounded-md bg-slate-50 px-2 py-1.5 text-xs text-slate-700">
            e.g. “Leather belt”, “Mixed T-shirt bale”, “T-shirt Grade A – M” (what a bale is sorted into)
          </div>
          {onNewItem && <Button size="sm" variant="outline" className="mt-3" onClick={onNewItem}>New item</Button>}
        </div>
      </div>
      <p className="mt-3 text-xs text-slate-500">
        Both end up as normal items in Products &amp; Services, and both are sold at the Clothing till / counter. A style's sizes are
        edited together in Styles &amp; sizes.
      </p>
    </div>
  )
}
