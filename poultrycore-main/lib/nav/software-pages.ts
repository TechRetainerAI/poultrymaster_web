// The SaaS / software company pages in the order the work is done. One list for the Operations menu (top, side and phone) and
// for the row of tabs on the pages, so the two always agree. Kept to what a software company does every day (30 Dec 2026):
// what was taken out is in the folder "later update". Customers and Software settings are opened from Setup.

import {
  BarChart3, FileSignature, FileText, Gauge, KanbanSquare, Laptop, LifeBuoy, Server, Target, type LucideIcon,
} from "lucide-react"

export interface SoftwarePage { href: string; label: string; icon: LucideIcon }

export const SOFTWARE_PAGES: SoftwarePage[] = [
  { href: "/generic-software/overview", label: "Overview", icon: Gauge },
  { href: "/generic-software/products", label: "Software products", icon: Laptop },
  { href: "/generic-software/leads", label: "Leads", icon: Target },
  { href: "/generic-software/quotes", label: "Quotes", icon: FileText },
  { href: "/generic-software/agreements", label: "Agreements", icon: FileSignature },
  { href: "/generic-software/board", label: "Tasks", icon: KanbanSquare },
  { href: "/generic-software", label: "Support desk", icon: LifeBuoy },
  { href: "/generic-software/hosting", label: "Hosting and domains", icon: Server },
  { href: "/generic-software/reports", label: "Software reports", icon: BarChart3 },
]
