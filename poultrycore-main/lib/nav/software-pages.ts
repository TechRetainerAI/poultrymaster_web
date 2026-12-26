// The SaaS / software company pages in the order the work is done, reports and settings last. One list for the Operations menu
// (top, side and phone) and for the row of tabs on the pages, so the two always agree.

import {
  BarChart3, BookOpen, FileDiff, FileSignature, FileText, Gauge, Handshake, KanbanSquare, KeyRound, Laptop,
  LifeBuoy, Package, Rocket, Server, ServerCrash, Settings, Target, Timer, UserMinus, Users, type LucideIcon,
} from "lucide-react"

export interface SoftwarePage { href: string; label: string; icon: LucideIcon }

export const SOFTWARE_PAGES: SoftwarePage[] = [
  { href: "/generic-software/overview", label: "Overview", icon: Gauge },
  { href: "/generic-software/products", label: "Software products", icon: Laptop },
  { href: "/generic-software/leads", label: "Leads", icon: Target },
  { href: "/generic-software/quotes", label: "Quotes", icon: FileText },
  { href: "/generic-software/clients", label: "Customer accounts", icon: Users },
  { href: "/generic-software/agreements", label: "Agreements", icon: FileSignature },
  { href: "/generic-software/onboarding", label: "Onboarding", icon: Rocket },
  { href: "/generic-software/licences", label: "Licences", icon: KeyRound },
  { href: "/generic-software", label: "Support desk", icon: LifeBuoy },
  { href: "/generic-software/articles", label: "Help articles", icon: BookOpen },
  { href: "/generic-software/board", label: "Development board", icon: KanbanSquare },
  { href: "/generic-software/releases", label: "Releases", icon: Package },
  { href: "/generic-software/time", label: "Time log", icon: Timer },
  { href: "/generic-software/changes", label: "Change requests", icon: FileDiff },
  { href: "/generic-software/outages", label: "Outages", icon: ServerCrash },
  { href: "/generic-software/hosting", label: "Hosting and domains", icon: Server },
  { href: "/generic-software/resellers", label: "Resellers", icon: Handshake },
  { href: "/generic-software/win-back", label: "Win-back", icon: UserMinus },
  { href: "/generic-software/reports", label: "Software reports", icon: BarChart3 },
  { href: "/generic-software/settings", label: "Software settings", icon: Settings },
]
