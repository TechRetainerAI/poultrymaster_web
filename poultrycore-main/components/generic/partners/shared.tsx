"use client"

// Partners & Capital — small building blocks shared by every partnership page.

import { useEffect, useMemo, useState } from "react"
import { Check, ChevronsUpDown, Download, FileText, Info, Loader2, Printer } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent } from "@/components/ui/card"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { ProjectFilter } from "@/components/generic/projects/project-filter"
import { useGenericModules } from "@/hooks/use-generic-modules"
import { usePermissions } from "@/hooks/use-permissions"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { cn } from "@/lib/utils"
import { getCashAccounts } from "@/lib/api/generic"
import { exportTableToPdf, type PdfExportOptions } from "@/lib/utils/pdf-export"
import { downloadCsv } from "@/lib/utils/download-csv"
import { filterFromScope, scopeFromFilter, KIND_LABELS } from "@/lib/generic/partner-math"
import { checkMovement, getImpact, type Impact, type Partner, type PartnerMovement } from "@/lib/api/generic-partners"

import { companyToday } from "@/lib/regional/business-time"
import { companyCurrency } from "@/lib/currency"
// ---------------------------------------------------------------- module + access

/**
 * The withdrawal type to start with for a partner, from what they actually hold:
 * undistributed profit is paid out first (Profit distribution); a partner with
 * no profit gets Capital withdrawal. "Record withdrawal" used to always start on
 * Capital withdrawal, which warned "more than capital (0.00)" for a partner whose
 * money was all profit.
 */
export async function suggestWithdrawalType(partnerId: number): Promise<{ movement: PartnerMovement; reason: string } | null> {
  try {
    const c = await checkMovement({ partnerId, movement: "CapitalWithdrawal", amount: 0 })
    return c.currentBalance > 0
      ? { movement: "ProfitDistribution", reason: "Chosen because this partner has undistributed profit to pay out." }
      : { movement: "CapitalWithdrawal", reason: "Chosen because this partner has no undistributed profit." }
  } catch { return null }
}

export function usePartnershipsEnabled() {
  const m = useGenericModules()
  return {
    enabled: Boolean(m.settings?.enablePartnerships),
    projectsEnabled: Boolean(m.settings?.enableProjects),
    loading: m.isLoading,
  }
}

/** Button-level permissions. The server enforces the same keys; this only hides what would be refused. */
export function usePartnerAccess() {
  const p = usePermissions()
  const can = (k: string) => Boolean(p.isAdmin || p.can?.(k))
  return {
    viewBalances: can("generic.partner-balances.view"),
    viewStatements: can("generic.partner-statements.view"),
    exportStatements: can("generic.partner-statements.export"),
    managePartners: can("generic.partners.create") || can("generic.partners.edit"),
    editPartners: can("generic.partners.edit"),
    agreements: can("generic.partner-agreements.create") || can("generic.partner-agreements.edit"),
    approveAgreements: can("generic.partner-agreements.approve"),
    recordCapital: can("generic.partner-capital.create"),
    approveCapital: can("generic.partner-capital.approve"),
    reverseCapital: can("generic.partner-capital.reverse"),
    calculate: can("generic.partner-allocations.create"),
    approveAllocations: can("generic.partner-allocations.approve"),
    reverseAllocations: can("generic.partner-allocations.reverse"),
    prepareDistributions: can("generic.partner-distributions.create"),
    approveDistributions: can("generic.partner-distributions.approve"),
    voidDistributions: can("generic.partner-distributions.reverse"),
    loans: can("generic.partner-loans.create"),
    approveLoans: can("generic.partner-loans.approve"),
    reverseLoans: can("generic.partner-loans.reverse"),
    projects: can("generic.partner-projects.edit"),
    settings: can("generic.partnership-settings.edit"),
    exportReports: can("generic.reports-partnership.export"),
  }
}

// ---------------------------------------------------------------- data hooks

export type CashAccount = { genericCashAccountId: number; accountName: string; isActive: boolean; currentBalance?: number; allowNegativeBalance?: boolean }

export function useCashAccounts() {
  const [accounts, setAccounts] = useState<CashAccount[]>([])
  useEffect(() => {
    getCashAccounts().then((a) => setAccounts((a as unknown as CashAccount[]).filter((x) => x.isActive !== false))).catch(() => setAccounts([]))
  }, [])
  return accounts
}

// ---------------------------------------------------------------- filters & pickers

/** The shared Project / Contract filter, single choice, as the partner API's `project` value. */
export function PartnerScopeFilter({ value, onChange, className }: { value: string; onChange: (v: string) => void; className?: string }) {
  return <ProjectFilter value={filterFromScope(value)} onChange={(v) => onChange(scopeFromFilter(v))} multiple={false} className={className} />
}

export function PartnerSelect({
  partners, value, onChange, placeholder = "Choose a partner", allowAll, includeExited = false, className, disabled,
}: {
  partners: Pick<Partner, "partnerId" | "name" | "partnerCode" | "status">[]
  value: number | null
  onChange: (id: number | null) => void
  placeholder?: string
  allowAll?: string
  includeExited?: boolean
  className?: string
  disabled?: boolean
}) {
  const [open, setOpen] = useState(false)
  const list = partners.filter((p) => includeExited || p.status !== "Exited" || p.partnerId === value)
  const current = partners.find((p) => p.partnerId === value)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" role="combobox" disabled={disabled} className={cn("w-full justify-between font-normal", className)}>
          <span className="truncate">{current ? `${current.partnerCode} — ${current.name}` : (value == null && allowAll) ? allowAll : placeholder}</span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="p-0 w-[--radix-popover-trigger-width] min-w-64" align="start">
        <Command>
          <CommandInput placeholder="Search partners" />
          <CommandList>
            <CommandEmpty>No partner found.</CommandEmpty>
            <CommandGroup>
              {allowAll && (
                <CommandItem value={`__all ${allowAll}`} onSelect={() => { onChange(null); setOpen(false) }}>
                  <Check className={cn("mr-2 h-4 w-4", value == null ? "opacity-100" : "opacity-0")} />{allowAll}
                </CommandItem>
              )}
              {list.map((p) => (
                <CommandItem key={p.partnerId} value={`${p.partnerCode} ${p.name}`} onSelect={() => { onChange(p.partnerId); setOpen(false) }}>
                  <Check className={cn("mr-2 h-4 w-4", value === p.partnerId ? "opacity-100" : "opacity-0")} />
                  <span className="truncate">{p.partnerCode} — {p.name}</span>
                  {p.status !== "Active" && <span className="ml-auto text-xs text-slate-500">{p.status}</span>}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

// ---------------------------------------------------------------- display

export function Hint({ text }: { text: string }) {
  return (
    <TooltipProvider delayDuration={150}>
      <Tooltip>
        <TooltipTrigger asChild>
          <button type="button" className="inline-flex text-slate-400 hover:text-slate-600" aria-label="What does this mean?">
            <Info className="h-3.5 w-3.5" />
          </button>
        </TooltipTrigger>
        <TooltipContent className="max-w-xs text-xs">{text}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}

export function Kpi({ label, value, hint, tone, sub }: { label: string; value: string; hint?: string; tone?: "good" | "bad" | "warn" | "muted"; sub?: string }) {
  return (
    <Card className="shadow-none">
      <CardContent className="p-3">
        <div className="flex items-center gap-1 text-xs text-slate-500">{label}{hint && <Hint text={hint} />}</div>
        <div className={cn("text-lg font-semibold tabular-nums",
          tone === "good" && "text-emerald-700", tone === "bad" && "text-rose-700",
          tone === "warn" && "text-amber-700", tone === "muted" && "text-slate-500")}>{value}</div>
        {sub && <div className="text-[11px] text-slate-500">{sub}</div>}
      </CardContent>
    </Card>
  )
}

const STATUS_TONE: Record<string, string> = {
  Active: "bg-emerald-100 text-emerald-800", Approved: "bg-emerald-100 text-emerald-800", Posted: "bg-emerald-100 text-emerald-800",
  Paid: "bg-emerald-100 text-emerald-800", Repaid: "bg-emerald-100 text-emerald-800",
  Draft: "bg-amber-100 text-amber-800", Pending: "bg-amber-100 text-amber-800", PartPaid: "bg-sky-100 text-sky-800",
  Inactive: "bg-slate-100 text-slate-700", Retired: "bg-slate-100 text-slate-700", Exited: "bg-slate-200 text-slate-700",
  Reversed: "bg-rose-100 text-rose-800", Cancelled: "bg-slate-100 text-slate-600", PaymentReversed: "bg-rose-100 text-rose-800",
}
export function StatusBadge({ status }: { status: string }) {
  const label = status === "PartPaid" ? "Part paid" : status === "PaymentReversed" ? "Payment reversed" : status
  return <Badge className={cn("font-normal hover:bg-inherit", STATUS_TONE[status] ?? "bg-slate-100 text-slate-700")}>{label}</Badge>
}

export const kindLabel = (k: string) => KIND_LABELS[k] ?? k

export function Money({ value, signed }: { value: number | null | undefined; signed?: boolean }) {
  const fmt = useFmt()
  const v = Number(value ?? 0)
  return <span className={cn("tabular-nums", signed && v < 0 && "text-rose-700")}>{fmt(v)}</span>
}

// ---------------------------------------------------------------- Transaction Impact

/** "View Transaction Impact": every effect read from the posted rows (549 spgenericpartner_impact). */
export function ImpactDialog({ source, onOpenChange }: { source: { type: string; id: number; title?: string } | null; onOpenChange: (o: boolean) => void }) {
  const fmt = useFmt()
  const [data, setData] = useState<Impact | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    setData(null); setError(null)
    if (!source) return
    getImpact(source.type, source.id).then(setData).catch((e) => setError(e?.message ?? String(e)))
  }, [source])
  return (
    <Dialog open={!!source} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Transaction impact{source?.title ? ` — ${source.title}` : ""}</DialogTitle>
          <DialogDescription>Read from the records actually posted. Nothing here is estimated.</DialogDescription>
        </DialogHeader>
        {error && <p className="text-sm text-rose-700">{error}</p>}
        {!data && !error && <Loader2 className="h-5 w-5 animate-spin text-slate-400" />}
        {data && (
          <div className="space-y-3 text-sm">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <Kpi label="Cash account" value={data.cash.rows.length ? fmt(data.cash.net) : "No effect"} />
              <Kpi label="Cash flow" value={data.cashFlow.activity ? `${fmt(data.cashFlow.net)} · ${data.cashFlow.activity}` : "No effect"} />
              <Kpi label="Profit & Loss" value="No effect" sub={data.profitAndLoss.note} />
              <Kpi label="Partner accounts" value={fmt(data.partnerAccounts.filter((a) => a.posted).reduce((s, a) => s + a.amount, 0))} />
            </div>
            {data.cash.rows.length > 0 && (
              <Table>
                <TableHeader><TableRow><TableHead>Cash movement</TableHead><TableHead>Account</TableHead><TableHead className="text-right">Amount</TableHead></TableRow></TableHeader>
                <TableBody>{data.cash.rows.map((r, i) => (
                  <TableRow key={i}><TableCell>{r.description}</TableCell><TableCell>{r.account}</TableCell><TableCell className="text-right"><Money value={r.amount} signed /></TableCell></TableRow>
                ))}</TableBody>
              </Table>
            )}
            {data.partnerAccounts.length > 0 && (
              <Table>
                <TableHeader><TableRow><TableHead>Partner</TableHead><TableHead>Effect</TableHead><TableHead>Project</TableHead><TableHead className="text-right">Amount</TableHead></TableRow></TableHeader>
                <TableBody>{data.partnerAccounts.map((r, i) => (
                  <TableRow key={i} className={r.posted ? "" : "text-slate-400"}>
                    <TableCell>{r.partnerName}</TableCell>
                    <TableCell>{kindLabel(r.kind)} · {r.account}{r.posted ? "" : " (pending)"}</TableCell>
                    <TableCell>{r.project}</TableCell>
                    <TableCell className="text-right"><Money value={r.amount} signed /></TableCell>
                  </TableRow>
                ))}</TableBody>
              </Table>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

// ---------------------------------------------------------------- exports

/**
 * CSV / PDF / Print. `check` is called first: it hits the server's /export
 * route, so a user without the export permission is refused by the server,
 * not just by a hidden button.
 */
export function ExportButtons({ pdf, check, disabled, canExport = true }: {
  pdf: PdfExportOptions
  check?: () => Promise<unknown>
  disabled?: boolean
  canExport?: boolean
}) {
  const { toast } = useToast()
  const [busy, setBusy] = useState(false)
  const run = async (what: "csv" | "pdf") => {
    setBusy(true)
    try {
      if (check) await check()
      if (what === "pdf") await exportTableToPdf(pdf)
      else {
        const rows = (pdf.rows as any[]).map((row) => Array.isArray(row) ? row : pdf.columns.map((c) => (c.key ? row[c.key] : "")))
        downloadCsv((pdf.filename ?? pdf.title).toLowerCase().replace(/[^a-z0-9]+/g, "-"), [...pdf.columns.map((c) => c.header), "Currency"], rows.map((r) => [...r, companyCurrency().code]))
      }
    } catch (e: any) {
      toast({ title: "Could not export", description: e?.message ?? String(e), variant: "destructive" })
    } finally {
      setBusy(false)
    }
  }
  if (!canExport) return null
  return (
    <div className="flex gap-2 print:hidden">
      <Button variant="outline" size="sm" disabled={disabled || busy} onClick={() => run("csv")}><Download className="h-4 w-4 mr-1" />CSV</Button>
      <Button variant="outline" size="sm" disabled={disabled || busy} onClick={() => run("pdf")}>
        {busy ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <FileText className="h-4 w-4 mr-1" />}PDF
      </Button>
      <Button variant="outline" size="sm" disabled={disabled} onClick={() => window.print()}><Printer className="h-4 w-4 mr-1" />Print</Button>
    </div>
  )
}

/** Today / start of year as yyyy-mm-dd. */
export const todayIso = () => companyToday()
export const yearStartIso = () => `${new Date().getFullYear()}-01-01`

export function useRequestKey(deps: unknown[]) {
  // One key per form opening, so a double click or a retry never creates two records.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => `${Date.now()}-${Math.random().toString(36).slice(2)}`, deps)
}
