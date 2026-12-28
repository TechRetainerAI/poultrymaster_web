"use client"

// Car dealership -> Car reports (Phase 4, Part 17): 16 reports from spgenericcar_reports, all built on
// the Generic records (purchases, sales, cost layers, payments, debts, reservations). Stock reports
// count owned cars only; consignment reports are separate. Profit uses each car's own cost; revenue is
// net of tax. Cost columns are empty for people not allowed to see cost (the server leaves them out).
// Every report filters by dates and, when projects are on, by project / contract, and exports to CSV.

import { Suspense, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Download, Loader2 } from "lucide-react"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { ProjectsOffNote } from "@/components/generic/cars/projects-off-note"
import { CarShell } from "@/components/generic/cars/car-shell"
import { CAR_REPORTS, getCarReport, type CarReport, type CarReportKind } from "@/lib/api/generic-car-dealer"
import { getProjectOptions, type ProjectOption } from "@/lib/api/generic-projects"
import { useProjectsEnabled } from "@/hooks/use-generic-projects"
import { STATUSES } from "@/lib/generic/cars"
import { companyToday } from "@/lib/regional/business-time"
import { cn } from "@/lib/utils"

type Col = { key: string; label: string; money?: boolean; cost?: boolean; right?: boolean }
const M = (key: string, label: string, cost = false): Col => ({ key, label, money: true, cost, right: true })
const N = (key: string, label: string): Col => ({ key, label, right: true })
const T = (key: string, label: string): Col => ({ key, label })
const CAR: Col = T("vehicle", "Vehicle")

const STOCK: Col[] = [CAR, T("status", "Stage"), T("location", "Location"), T("acquisition", "Came in as"), T("supplier", "Supplier"), T("acquiredOn", "Acquired"),
  N("daysSinceAcquisition", "Days owned"), M("purchaseCost", "Purchase", true), M("additionalCosts", "Additional", true), M("completeCost", "Complete cost", true), M("askingPrice", "Asking"), T("project", "Project")]
const SALES_PNL: Col[] = [T("saleDate", "Date"), CAR, T("buyer", "Buyer"), M("revenue", "Revenue"), M("purchaseCost", "Purchase", true), M("additionalCosts", "Additional", true),
  M("lateCosts", "Late costs", true), M("cogs", "Cost of sale", true), M("grossProfit", "Gross profit", true), M("directExpenses", "Direct expenses", true),
  M("commission", "Commission", true), M("profitAfterDirect", "After direct", true), N("marginPct", "Margin %")]
const RESERVE: Col[] = [T("reservationNumber", "Reservation"), CAR, T("customerName", "Customer"), T("reservedDate", "Reserved"), T("expiryDate", "Held until"),
  N("expiresInDays", "Days left"), M("agreedPrice", "Agreed price"), M("depositPaid", "Deposit paid"), M("depositLeft", "Not yet applied"), T("status", "Status"), T("handling", "Deposit")]
const CONSIGN: Col[] = [T("consignmentNumber", "Consignment"), CAR, T("ownerName", "Owner"), T("treatment", "Treatment"), T("startDate", "Since"), N("daysOnLot", "Days"),
  M("askingPrice", "Asking"), M("salePrice", "Sold for"), M("commissionEarned", "Our commission"), M("costsRecovered", "Costs recovered"), M("ownerShare", "Owner's share"),
  M("ownerStillOwed", "Still owed to owner"), T("status", "Status")]

const COLUMNS: Record<CarReportKind, Col[]> = {
  stock: STOCK,
  available: [CAR, T("location", "Location"), N("daysAvailable", "Days on sale"), M("completeCost", "Complete cost", true), M("askingPrice", "Asking"), T("project", "Project")],
  aging: [CAR, T("status", "Stage"), T("acquiredOn", "Acquired"), N("daysSinceAcquisition", "Days owned"), N("daysSinceReceipt", "Days since received"),
    N("daysInTransit", "Days in transit"), N("daysAvailable", "Days on sale"), N("daysReserved", "Days reserved"), M("completeCost", "Complete cost", true), M("askingPrice", "Asking")],
  pipeline: [CAR, T("status", "Stage"), T("shipment", "Shipment"), T("eta", "ETA"), N("daysInTransit", "Days in transit"), T("supplier", "Supplier"),
    T("currency", "Currency"), N("foreignPrice", "Foreign price"), N("exchangeRate", "Rate"), M("purchaseCost", "Purchase", true)],
  acquisitions: [CAR, T("acquiredOn", "Acquired"), T("acquisition", "Came in as"), T("supplier", "Supplier"), T("currency", "Currency"), N("foreignPrice", "Foreign price"),
    N("exchangeRate", "Rate"), M("purchaseCost", "Purchase", true), T("project", "Project")],
  landedcost: [CAR, T("status", "Stage"), M("purchaseCost", "Purchase", true), M("additionalCosts", "Additional costs", true), M("completeCost", "Complete cost", true), M("stockValue", "Value held", true)],
  sales: [T("saleDate", "Date"), T("receiptNumber", "Receipt"), CAR, T("buyer", "Buyer"), T("salesperson", "Salesperson"), M("saleTotal", "Sale total"),
    M("discount", "Discount"), M("revenue", "Revenue (net of tax)"), M("salePaid", "Paid"), M("saleBalance", "Owed"), N("daysToSale", "Days to sell")],
  profitability: SALES_PNL,
  projects: [T("project", "Project"), T("saleDate", "Date"), CAR, M("revenue", "Revenue"), M("cogs", "Cost of sale", true), M("grossProfit", "Gross profit", true), M("profitAfterDirect", "After direct", true)],
  salesperson: [T("salesperson", "Salesperson"), N("vehiclesSold", "Vehicles sold"), M("revenue", "Revenue"), M("grossProfit", "Gross profit", true), M("averageDiscount", "Average discount"),
    M("commissionEarned", "Commission earned"), M("commissionPaid", "Commission paid"), M("commissionOutstanding", "Commission owed"), N("reservationsConverted", "Reservations converted")],
  deposits: RESERVE,
  reservations: RESERVE,
  balances: [T("saleDate", "Date"), T("receiptNumber", "Receipt"), T("customer", "Buyer"), T("vehicles", "Vehicles"), M("total", "Total"), M("paid", "Paid"), M("balance", "Owed"), N("daysOwing", "Days owing")],
  consignmentstock: CONSIGN,
  consignmentsettlements: CONSIGN,
  release: [T("saleDate", "Sold"), CAR, T("buyer", "Buyer"), M("balance", "Still owed"), N("daysWaiting", "Days waiting"), T("releaseCheck", "What is stopping release")],
}
const TOTAL_LABELS: Record<string, string> = {
  count: "Count", over90: "Over 90 days", stockValue: "Value held", completeCost: "Complete cost", cogs: "Cost of sale", revenue: "Revenue", commission: "Commission",
  grossProfit: "Gross profit", directExpenses: "Direct expenses", profitAfterDirect: "After direct", active: "Active", depositsHeld: "Deposits held", balance: "Owed",
  ownerShare: "Owners' share", ownerStillOwed: "Still owed to owners", commissionEarned: "Our commission",
}
const MONEY_TOTALS = new Set(["stockValue", "completeCost", "cogs", "revenue", "commission", "grossProfit", "directExpenses", "profitAfterDirect", "depositsHeld", "balance", "ownerShare", "ownerStillOwed", "commissionEarned"])

export default function CarReportsPage() {
  return <Suspense fallback={null}><CarReports /></Suspense>
}

function CarReports() {
  const params = useSearchParams()
  const { toast } = useToast()
  const fmt = useFmt()
  const t = companyToday()
  const [kind, setKind] = useState<CarReportKind>((params.get("kind") as CarReportKind) || "stock")
  const [from, setFrom] = useState(`${t.slice(0, 4)}-01-01`)
  const [to, setTo] = useState(t)
  const [projectId, setProjectId] = useState("all")
  const [projects, setProjects] = useState<ProjectOption[]>([])
  const { enabled: projectsOn, isLoading: projectsLoading } = useProjectsEnabled()
  const [data, setData] = useState<CarReport | null>(null)
  const [loading, setLoading] = useState(false)

  useEffect(() => { if (projectsOn) getProjectOptions(true).then(setProjects).catch(() => {}) }, [projectsOn])
  useEffect(() => {
    setLoading(true)
    getCarReport(kind, { from, to, projectId: projectId === "all" ? null : Number(projectId) })
      .then(setData)
      .catch((e) => { setData(null); toast({ title: "Could not load the report", description: e?.message, variant: "destructive" }) })
      .finally(() => setLoading(false))
  }, [kind, from, to, projectId, toast])

  const meta = CAR_REPORTS.find((r) => r.kind === kind)!
  const cols = useMemo(() => {
    let base = COLUMNS[kind] ?? []
    // landed cost: one column per kind of additional cost these cars have (shipping, duty, clearing…)
    if (kind === "landedcost") {
      const kinds = [...new Set((data?.rows ?? []).flatMap((r) => ((r as any).breakdown ?? []).map((b: any) => String(b.category))))].sort()
      const at = base.findIndex((c) => c.key === "additionalCosts")
      base = [...base.slice(0, at), ...kinds.map((k) => M(`cost:${k}`, k, true)), ...base.slice(at)]
    }
    const shown = base.filter((c) => !c.cost || data?.canSeeCost)
    if (shown.length || !data?.rows.length) return shown
    return Object.keys(data.rows[0]).filter((k) => typeof data.rows[0][k] !== "object").map((k) => T(k, k))
  }, [kind, data])
  const rows = useMemo(() => ((data?.rows ?? []) as Record<string, any>[]).map((r) => {
    if (kind !== "landedcost" || !Array.isArray(r.breakdown)) return r
    const out = { ...r }
    for (const b of r.breakdown) out[`cost:${b.category}`] = (out[`cost:${b.category}`] ?? 0) + Number(b.amount)
    return out
  }), [data, kind])
  const totals = (data?.totals ?? {}) as Record<string, any>

  // the currency is said once above the table, not in every cell, so the wide reports fit the screen
  const currency = fmt(0).replace(/[\d.,\s]/g, "")
  const amount = (n: number) => n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const cell = (r: Record<string, any>, c: Col): string => {
    const v = r[c.key]
    if (c.key === "vehicle") return [r.stockNumber, r.vehicle].filter(Boolean).join(" · ")
    if (c.key === "status") return STATUSES.find((s) => s.value === v)?.label ?? (v ?? "")
    if (c.key === "releaseCheck") return Array.isArray(v?.blocks) ? (v.blocks.join("; ") || "Ready") : ""
    if (c.key === "vehicles" && Array.isArray(v)) return v.join(", ")
    if (v == null) return "—"
    if (c.money) return amount(Number(v))
    return String(v)
  }

  function exportCsv() {
    const esc = (s: string) => `"${s.replace(/"/g, '""')}"`
    const lines = [cols.map((c) => esc(c.label)).join(","), ...rows.map((r) => cols.map((c) => esc(c.money ? String(r[c.key] ?? "") : cell(r, c))).join(","))]
    const blob = new Blob([lines.join("\n")], { type: "text/csv" })
    const a = document.createElement("a")
    a.href = URL.createObjectURL(blob); a.download = `car-${kind}-${from}-to-${to}.csv`; a.click(); URL.revokeObjectURL(a.href)
  }

  const groups = Array.from(new Set(CAR_REPORTS.map((r) => r.group)))
  return (
    <CarShell wide title="Car reports" subtitle={meta.label}
      actions={<Button variant="outline" onClick={exportCsv} disabled={!rows.length}><Download className="h-4 w-4 mr-1" /> Export CSV</Button>}>
      <div className="grid gap-4 2xl:grid-cols-[220px_1fr]">
        {/* the list of reports sits beside the table only on a wide screen; otherwise the table gets the room */}
        <label className="block max-w-md space-y-1 text-xs text-slate-600 2xl:hidden">Report
          <Select value={kind} onValueChange={(v) => setKind(v as CarReportKind)}>
            <SelectTrigger className="bg-white"><SelectValue /></SelectTrigger>
            <SelectContent>
              {groups.map((g) => (
                <SelectGroup key={g}><SelectLabel>{g}</SelectLabel>
                  {CAR_REPORTS.filter((r) => r.group === g).map((r) => <SelectItem key={r.kind} value={r.kind}>{r.label}</SelectItem>)}
                </SelectGroup>
              ))}
            </SelectContent>
          </Select>
        </label>
        <nav className="hidden space-y-3 self-start 2xl:block rounded-lg border bg-white p-3 text-sm">
          {groups.map((g) => (
            <div key={g}>
              <div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-slate-400">{g}</div>
              {CAR_REPORTS.filter((r) => r.group === g).map((r) => (
                <button key={r.kind} onClick={() => setKind(r.kind)}
                  className={cn("block w-full rounded px-2 py-1 text-left", kind === r.kind ? "bg-indigo-600 text-white" : "text-slate-600 hover:bg-slate-100")}>{r.label}</button>
              ))}
            </div>
          ))}
        </nav>

        <div className="min-w-0 space-y-3">
          <div className="flex flex-wrap items-end gap-3 rounded-lg border bg-white p-3">
            <label className="space-y-1 text-xs text-slate-600">From<Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
            <label className="space-y-1 text-xs text-slate-600">To<Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
            {projectsOn && (
              <label className="w-56 space-y-1 text-xs text-slate-600">Project / contract
                <Select value={projectId} onValueChange={setProjectId}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="all">All</SelectItem>{projects.map((p) => <SelectItem key={p.projectId} value={String(p.projectId)}>{p.label}</SelectItem>)}</SelectContent>
                </Select>
              </label>
            )}
            {!projectsOn && !projectsLoading && kind === "projects" && <ProjectsOffNote className="mb-2" />}
            {loading && <Loader2 className="mb-2 h-4 w-4 animate-spin text-slate-400" />}
            {"cost" in meta && meta.cost && data && !data.canSeeCost && <span className="mb-2 text-xs text-amber-700">Cost columns are hidden for your account.</span>}
          </div>

          {Object.keys(totals).length > 0 && (
            <div className="grid gap-3 grid-cols-[repeat(auto-fill,minmax(min(100%,12rem),1fr))]">
              {Object.entries(totals).filter(([, v]) => v !== null && typeof v !== "object").map(([k, v]) => (
                <div key={k} className="rounded-lg border bg-white px-3 py-2">
                  <div className="text-[11px] uppercase tracking-wide text-slate-500">{TOTAL_LABELS[k] ?? k}</div>
                  <div className="text-lg font-semibold">{MONEY_TOTALS.has(k) ? fmt(Number(v)) : String(v)}</div>
                </div>
              ))}
            </div>
          )}

          {Array.isArray(totals.buckets) && totals.buckets.length > 0 && (
            <div className="flex flex-wrap gap-2 text-sm">{totals.buckets.map((b: any, i: number) => (
              <span key={i} className="rounded-full border bg-white px-3 py-1">{b.label ?? b.bucket}: <b>{b.count}</b>{b.value != null && data?.canSeeCost ? ` · ${fmt(Number(b.value))}` : ""}</span>
            ))}</div>
          )}

          {Array.isArray(totals.byProject) && totals.byProject.length > 0 && (
            <div className="overflow-x-auto rounded-lg border bg-white">
              <table className="w-full text-sm"><thead className="bg-slate-50 text-left text-xs text-slate-500"><tr><th className="px-3 py-2">Project</th><th className="px-3 py-2 text-right">Sold</th><th className="px-3 py-2 text-right">Revenue</th><th className="px-3 py-2 text-right">Gross profit</th><th className="px-3 py-2 text-right">After direct</th></tr></thead>
                <tbody>{totals.byProject.map((p: any, i: number) => (
                  <tr key={i} className="border-t"><td className="px-3 py-2">{p.project ?? "General"}</td><td className="px-3 py-2 text-right">{p.count}</td><td className="px-3 py-2 text-right">{fmt(Number(p.revenue ?? 0))}</td>
                    <td className="px-3 py-2 text-right">{p.grossProfit == null ? "—" : fmt(Number(p.grossProfit))}</td><td className="px-3 py-2 text-right">{p.profitAfterDirect == null ? "—" : fmt(Number(p.profitAfterDirect))}</td></tr>
                ))}</tbody></table>
            </div>
          )}

          {cols.some((c) => c.money) && currency && <p className="text-xs text-slate-500">Amounts are in {currency}.</p>}
          <div className="overflow-x-auto rounded-lg border bg-white">
            <table className="w-full text-[13px]" data-testid="car-report-table">
              <thead className="bg-slate-50 text-left text-xs text-slate-500"><tr>{cols.map((c) => <th key={c.key} className={cn("px-2 py-2 align-bottom", c.right && "text-right")}>{c.label}</th>)}</tr></thead>
              <tbody>
                {rows.length === 0 && <tr><td colSpan={cols.length || 1} className="px-3 py-10 text-center text-slate-400">{loading ? "Loading…" : "Nothing in this report for these dates."}</td></tr>}
                {rows.map((r, i) => (
                  <tr key={i} className="border-t">
                    {cols.map((c) => (
                      <td key={c.key} className={cn("px-2 py-2", c.right && "text-right whitespace-nowrap", c.money && Number(r[c.key]) < 0 && "text-rose-600")}>
                        {c.key === "vehicle" && r.vehicleId
                          ? <Link className="text-indigo-700 hover:underline" href={`/generic-cars/${r.vehicleId}`}>{cell(r, c)}</Link>
                          : cell(r, c)}
                        {c.key === "vehicle" && r.vin && <div className="font-mono text-[11px] text-slate-500">{r.vin}</div>}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </CarShell>
  )
}
