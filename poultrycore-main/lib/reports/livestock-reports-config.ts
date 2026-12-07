// The livestock report catalogue -- poultry's lib/reports/poultry-reports-config.ts
// for livestock. ONE list, read by the All reports page (/livestock/reports)
// and the Reports menu, so the two can never disagree. Groups follow poultry's
// Reports menu: Sales, Money & Profit | Production & Output |
// Feed, Animals & Health | Overview & Dashboards.

import {
  Activity, Baby, BarChart3, Boxes, Calculator, CalendarDays, CalendarX, ClipboardCheck, ClipboardList, Coins, Egg, FileText, History,
  Landmark, Layers, LayoutDashboard, Package, PackageMinus, PawPrint, PieChart, Pill, Receipt, Scale, Skull, Syringe, TrendingUp,
  Truck, Users, Wallet, Wheat, type LucideIcon,
} from "lucide-react"

export interface LivestockReportEntry {
  id: string
  title: string
  description: string
  icon: LucideIcon
  href: string
  /** Shown only when the farm keeps an animal that gives it. */
  needs?: "eggs" | "milk" | "breeding"
}
export interface LivestockReportGroup { key: string; label: string; entries: LivestockReportEntry[] }

const R = (slug: string) => `/livestock/reports/${slug}`

export const LIVESTOCK_REPORT_GROUPS: LivestockReportGroup[] = [
  {
    key: "money",
    label: "Sales, Money & Profit",
    entries: [
      { id: "profit-loss", title: "Profit & Loss (Company)", description: "Company-wide revenue, expenses and net profit.", icon: Scale, href: "/livestock-profit-loss" },
      { id: "profit-loss-by-group", title: "Profit & Loss by Group", description: "Revenue, costs and profit per group.", icon: TrendingUp, href: R("profit-loss-by-group") },
      { id: "cost-per-output", title: "Cost per Output", description: "Total cost per egg, per litre of milk and per kg of growth.", icon: Calculator, href: R("cost-per-output") },
      { id: "sales", title: "Sales", description: "Sales by date, customer and what was sold.", icon: Coins, href: R("sales") },
      { id: "customer-balance", title: "Customer Balance", description: "Customer receivables.", icon: Users, href: R("customer-balance") },
      { id: "supplier-balance", title: "Supplier Balance", description: "Supplier payables.", icon: Truck, href: R("supplier-balance") },
      { id: "expense-summary", title: "Expense Summary", description: "Farm expenses by category, group and month.", icon: Receipt, href: R("expense-summary") },
      { id: "cash-movement", title: "Cash Movement", description: "Cash inflows and outflows.", icon: Wallet, href: R("cash-movement") },
      { id: "cash-flow", title: "Cash Flow Detail", description: "Where cash came from and what it went on.", icon: PieChart, href: "/livestock-cash-flow" },
      { id: "cash-accounts", title: "Cash Account Report", description: "Per-account opening, in, out and closing, with reconciliation status.", icon: Landmark, href: R("cash-accounts") },
      { id: "money-movement", title: "Money Movement", description: "Transfers, owner money, loans and repayments: none of it profit, except loan interest and fees.", icon: Wallet, href: R("money-movement") },
      { id: "daily-business-summary", title: "Daily Business Summary", description: "Each day: income, production, purchases, expenses, losses and cash.", icon: BarChart3, href: R("daily-business-summary") },
      { id: "closing-report", title: "Closing Report", description: "Every daily closing, with its checks.", icon: ClipboardList, href: "/livestock-daily-closing" },
    ],
  },
  {
    key: "production",
    label: "Production & Output",
    entries: [
      { id: "daily-production", title: "Daily Production", description: "Eggs, milk, deaths and feed by day and group.", icon: Egg, href: R("daily-production") },
      { id: "production", title: "Group Production Summary", description: "Compare production across groups.", icon: BarChart3, href: R("production") },
      { id: "per-head-production", title: "Per-Head Production", description: "Output relative to the animals there each day.", icon: Activity, href: R("per-head-production") },
      { id: "produce-stock", title: "Produce Stock Balance", description: "Eggs, milk and other produce on hand now.", icon: Boxes, href: R("produce-stock") },
      { id: "missing-records", title: "Missing Daily Records", description: "Groups missing daily records.", icon: CalendarX, href: "/livestock-missing-records" },
      { id: "stock-losses", title: "Stock Losses", description: "Stock lost, spoiled or damaged.", icon: PackageMinus, href: "/livestock-losses" },
    ],
  },
  {
    key: "feed-animals-health",
    label: "Feed, Animals & Health",
    entries: [
      { id: "feed", title: "Feed Usage", description: "Feed consumed by item and group.", icon: Wheat, href: R("feed") },
      { id: "feed-stock", title: "Feed Stock Balance", description: "Feed on hand and days remaining.", icon: Package, href: R("feed-stock") },
      { id: "feed-cost", title: "Feed Cost per Output", description: "Feed cost per egg, per litre and per kg of growth.", icon: Calculator, href: R("feed-cost") },
      { id: "animals-on-hand", title: "Animals on Hand", description: "Current animal count by group, and how it was reached.", icon: PawPrint, href: R("animals-on-hand") },
      { id: "mortality", title: "Deaths & Culls", description: "Deaths and mortality percentages.", icon: Skull, href: R("mortality") },
      { id: "animal-purchases", title: "Animal Purchase Reconciliation", description: "Every animal bought: in groups, waiting, sold or lost.", icon: ClipboardCheck, href: R("animal-purchases") },
      { id: "herd", title: "Herd Make-up", description: "Animals of each kind now, by sex and age.", icon: PawPrint, href: R("herd") },
      { id: "breeding", title: "Births & Litters", description: "Births, litter sizes and the best mothers.", icon: Baby, href: R("breeding"), needs: "breeding" },
      { id: "group-summary", title: "Group Summary", description: "One group's whole life on one page.", icon: Layers, href: R("group-summary") },
      { id: "growth", title: "Growth", description: "Weights, daily gain and feed per kg gained.", icon: Scale, href: "/livestock-weigh-ins" },
      { id: "medicine", title: "Medicine Usage", description: "Medicines used by item and group.", icon: Pill, href: R("medicine") },
      { id: "vaccination-schedule", title: "Vaccination Schedule", description: "Recorded and upcoming vaccinations.", icon: Syringe, href: R("vaccination-schedule") },
    ],
  },
  {
    key: "overview",
    label: "Overview & Dashboards",
    entries: [
      { id: "farm-summary", title: "Farm Summary", description: "High-level snapshot of the whole farm for the period.", icon: LayoutDashboard, href: R("farm-summary") },
      { id: "financial", title: "Financial Dashboard", description: "Revenue, expenses and net profit / loss, month by month.", icon: Wallet, href: R("financial") },
      { id: "daily", title: "Daily Report", description: "Daily output against daily costs, best and worst days.", icon: CalendarDays, href: R("daily") },
      { id: "driver-report", title: "Driver Report", description: "What each driver collected and what is short.", icon: FileText, href: "/livestock-deliveries" },
      { id: "changes", title: "Changes Report", description: "Every create, update and delete of records: who changed what, and when.", icon: History, href: R("changes") },
    ],
  },
]
