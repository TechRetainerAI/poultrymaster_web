import {
  BarChart3, Bird, Egg, HelpCircle, Receipt, Rocket, ShoppingCart, UserCog, type LucideIcon,
} from "lucide-react"

/**
 * One icon and accent text colour per Help Center category, shared by the
 * Setup Guide and the Help Center. The tile colours come from toneFor's badge
 * (lib/help/poultry-help-content.ts), so a subject is the same colour
 * everywhere.
 */
const CATEGORY_LOOK: Record<string, { icon: LucideIcon; accent: string }> = {
  "Getting Started": { icon: Rocket, accent: "text-emerald-700" },
  "Flocks & Birds": { icon: Bird, accent: "text-amber-700" },
  "Production & Eggs": { icon: Egg, accent: "text-sky-700" },
  "Sales & Customers": { icon: ShoppingCart, accent: "text-violet-700" },
  "Expenses & Purchases": { icon: Receipt, accent: "text-rose-700" },
  "Money & Reports": { icon: BarChart3, accent: "text-indigo-700" },
  "Account & Access": { icon: UserCog, accent: "text-slate-700" },
}

export const lookFor = (category: string) =>
  CATEGORY_LOOK[category] ?? { icon: HelpCircle, accent: "text-indigo-700" }
