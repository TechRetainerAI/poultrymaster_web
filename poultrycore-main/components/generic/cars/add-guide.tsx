"use client"

// "Which button do I use?" for a car dealership (migrations 553/554), on Products & Services.
// Same idea as Clothing's add guide: a car is added through the car form (chassis number, papers,
// purchase and costs); spare parts and accessories are normal items. It can be hidden; the choice
// is kept in localStorage (the link brings it back).

import { useEffect, useState } from "react"
import { Car, HelpCircle, Wrench, X } from "lucide-react"
import { Button } from "@/components/ui/button"

const KEY = "cars.addGuide.hidden"

/** Categories for what a dealer sells besides cars. */
export const CAR_PART_CATEGORIES = [
  "Spare parts", "Tyres & rims", "Batteries", "Oils & fluids", "Filters", "Brake parts", "Lights & electricals",
  "Accessories", "Car care & detailing", "Floor mats & seat covers", "Car electronics", "Tools & safety kits",
]

export const CAR_PART_UNITS = ["piece", "pair", "set", "litre", "gallon", "bottle", "box", "tyre", "kit"]

export function CarAddGuide({ onNewCar, onNewPart }: { onNewCar: () => void; onNewPart: () => void }) {
  const [hidden, setHidden] = useState(true)
  useEffect(() => { setHidden(localStorage.getItem(KEY) === "1") }, [])
  const hide = (v: boolean) => { setHidden(v); localStorage.setItem(KEY, v ? "1" : "0") }

  if (hidden) {
    return (
      <button onClick={() => hide(false)} className="inline-flex items-center gap-1 text-xs text-indigo-700 hover:underline">
        <HelpCircle className="h-3.5 w-3.5" /> Add a car or a part: which one do I use?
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
            <span className="grid h-8 w-8 place-items-center rounded-lg bg-indigo-600 text-white"><Car className="h-4 w-4" /></span>
            <div className="font-semibold text-indigo-900">Add a car</div>
          </div>
          <p className="mt-2 text-sm text-slate-600">
            For <strong>every vehicle you sell</strong>: brand new, home used (foreign used) or Ghana used, bought, imported
            or on consignment. The car form takes the <strong>chassis number (VIN)</strong>, make, model, year, mileage,
            customs and DVLA papers, the price you paid and your asking price. Each car is one item with a stock of 1.
          </p>
          <div className="mt-2 rounded-md bg-indigo-50 px-2 py-1.5 text-xs text-indigo-900">
            e.g. “Toyota Corolla 2016, silver, chassis JTDBR32E…” → one car with its own page, costs and papers
          </div>
          <Button size="sm" className="mt-3 bg-indigo-600 hover:bg-indigo-700" onClick={onNewCar}>Add a car</Button>
        </div>
        <div className="rounded-lg border bg-white p-3">
          <div className="flex items-center gap-2">
            <span className="grid h-8 w-8 place-items-center rounded-lg bg-slate-700 text-white"><Wrench className="h-4 w-4" /></span>
            <div className="font-semibold text-slate-900">New part / accessory</div>
          </div>
          <p className="mt-2 text-sm text-slate-600">
            For <strong>things you sell many of</strong>: spare parts, tyres, batteries, oil, floor mats, car care. They are
            normal items with a quantity in stock, sold at the normal till (Sales).
          </p>
          <div className="mt-2 rounded-md bg-slate-50 px-2 py-1.5 text-xs text-slate-700">
            e.g. “Corolla front brake pads”, “Engine oil 5W-30 (4 L)”, “Rubber floor mats (set)”
          </div>
          <Button size="sm" variant="outline" className="mt-3" onClick={onNewPart}>New part / accessory</Button>
        </div>
      </div>
      <p className="mt-3 text-xs text-slate-500">
        Cars also appear in this list (unit “vehicle”). Editing one opens its car page, where its details, costs and papers live.
      </p>
    </div>
  )
}
