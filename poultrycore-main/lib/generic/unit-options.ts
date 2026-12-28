// Units a product can be bought or sold in. Shared by the Record Purchase and
// New Sale forms so both unit dropdowns offer the same list.

import type { GenericProduct, GenericUnitOfMeasure, GenericUomConversion } from "@/lib/api/generic"
import { DEFAULT_UNITS } from "@/lib/generic/default-units"

/** Case- and space-insensitive unit comparison. */
export const sameUnit = (a?: string | null, b?: string | null) =>
  (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase()

/**
 * Unit names for a plain unit picker: the company's saved units, then the general
 * list (a new company has saved none yet). The value already held is always offered,
 * spelled as saved, so the picker never shows blank.
 */
export function unitNameOptions(saved: Pick<GenericUnitOfMeasure, "unitName" | "isActive">[], current?: string | null): string[] {
  const out: string[] = []
  const add = (name?: string | null) => {
    const u = (name ?? "").trim()
    if (u && !out.some((o) => sameUnit(o, u))) out.push(u)
  }
  add(current)
  for (const u of saved) if (u.isActive !== false) add(u.unitName)
  for (const u of DEFAULT_UNITS) add(u)
  return out
}

/** The product's base stock unit, or "unit" when setup left it blank. */
export function baseUnitOf(p?: GenericProduct | null) {
  return (p?.unitOfMeasure ?? "").trim() || "unit"
}

/**
 * The product's units from its setup: the base unit, every conversion to or from
 * the base unit (product-specific first, then farm-wide), its purchase and sales
 * units; then every other unit (the company's saved units, then the general list)
 * so the unit can be switched on the form. factor = base units in one of that
 * unit; null = not known yet (the form asks for it).
 */
export function unitOptionsFor(p: GenericProduct | undefined, conversions: GenericUomConversion[], allUnits: string[] = []) {
  const base = baseUnitOf(p)
  const out: { unit: string; factor: number | null }[] = [{ unit: base, factor: 1 }]
  const add = (unit: string | null | undefined, factor: number | null) => {
    const u = (unit ?? "").trim()
    if (!u) return
    const hit = out.find((o) => sameUnit(o.unit, u))
    if (!hit) out.push({ unit: u, factor })
    else if (hit.factor == null && factor != null) hit.factor = factor
  }
  const convs = [
    ...conversions.filter((c) => c.isActive !== false && p && c.genericProductId === p.genericProductId),
    ...conversions.filter((c) => c.isActive !== false && c.genericProductId == null),
  ]
  for (const c of convs) {
    if (sameUnit(c.toUnit, base) && c.conversionFactor > 0) add(c.fromUnit, Number(c.conversionFactor))
    else if (sameUnit(c.fromUnit, base) && c.conversionFactor > 0) add(c.toUnit, 1 / Number(c.conversionFactor))
  }
  add(p?.purchaseUnit, null)
  add(p?.salesUnit, null)
  for (const u of allUnits) add(u, null)
  for (const u of DEFAULT_UNITS) add(u, null)
  return out
}
