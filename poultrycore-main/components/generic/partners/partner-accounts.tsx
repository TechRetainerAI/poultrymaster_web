"use client"

// Partner Accounts (Phase 3): each partner's whole financial relationship with
// the business, one row per partner. Capital comes from the partner ledger
// (fngenericpartner_positions via the partner list); profit figures come from
// the one sharing calculation (567). A partner account is a ledger position,
// NOT a cash account: none of these amounts is money the partner can spend.

import { useEffect, useMemo, useState } from "react"
import { Eye, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { useFmt } from "@/lib/currency"
import { getPartnerSharing, listPartners, type Partner, type PartnerSharing } from "@/lib/api/generic-partners"
import { BALANCE_NOT_CASH } from "@/lib/generic/partner-math"
import { Hint, StatusBadge } from "./shared"
import { sharingModeLabel } from "./sharing-mode"

const pct = (v?: number | null) => (v == null ? "—" : `${Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 })}%`)

export interface PartnerAccountRow {
  partner: Partner
  netCapital: number
  estimated: number
  approved: number
  distributed: number
  estimatedUndistributed: number
  formalUndistributed: number
  estimatedInterest: number
  formalInterest: number
  eligible: number
}

/** Capital (ledger) + profit (one calculation) for every partner, same scope and date. */
export function usePartnerAccounts(scope: string, asOf?: string) {
  const [rows, setRows] = useState<PartnerAccountRow[] | null>(null)
  const [sharing, setSharing] = useState<PartnerSharing | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [hidden, setHidden] = useState(false)
  useEffect(() => {
    setRows(null); setError(null)
    Promise.all([listPartners(scope, asOf || undefined), getPartnerSharing({ project: scope, asOf: asOf || undefined })])
      .then(([list, sh]) => {
        setSharing(sh)
        setHidden(list.partners.some((p) => p.balancesHidden))
        const by = new Map(sh.partners.map((x) => [x.partnerId, x]))
        setRows(list.partners.map((p) => {
          const s = by.get(p.partnerId)
          const cap = p.netCapital ?? 0
          const eu = s?.estimatedUndistributed ?? 0
          const fu = s?.formalUndistributed ?? 0
          return {
            partner: p, netCapital: cap, estimated: s?.estimated ?? 0, approved: s?.approved ?? 0, distributed: s?.distributed ?? 0,
            estimatedUndistributed: eu, formalUndistributed: fu, estimatedInterest: cap + eu, formalInterest: cap + fu, eligible: s?.eligible ?? 0,
          }
        }))
      })
      .catch((e) => setError(e?.message ?? String(e)))
  }, [scope, asOf])
  return { rows, sharing, error, hidden }
}

export function PartnerAccountsTab({ scope, onOpenPartner }: { scope: string; onOpenPartner: (id: number) => void }) {
  const fmt = useFmt()
  const [asOf, setAsOf] = useState("")
  const [status, setStatus] = useState("Active")
  const [search, setSearch] = useState("")
  const { rows, sharing, error, hidden } = usePartnerAccounts(scope, asOf)
  const formal = sharing?.mode === "FORMAL"
  const showApproved = formal || (sharing?.totals.approved ?? 0) !== 0

  const shown = useMemo(() => (rows ?? []).filter((r) =>
    (status === "All" || r.partner.status === status || (status === "Active" && r.partner.status !== "Exited" && r.partner.status !== "Inactive"))
    && (!search.trim() || `${r.partner.name} ${r.partner.partnerCode}`.toLowerCase().includes(search.trim().toLowerCase()))), [rows, status, search])
  const sum = (k: keyof Omit<PartnerAccountRow, "partner">) => shown.reduce((t, r) => t + (r[k] as number), 0)

  if (error) return <p className="p-3 text-sm text-rose-700">{error}</p>
  if (!rows) return <div className="flex items-center gap-2 p-4 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
  if (hidden) return <p className="p-3 text-sm text-slate-500">You can see the partners but not their balances.</p>

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2 rounded border bg-white p-2">
        <div className="space-y-1"><Label className="text-xs">Balances as of</Label><Input type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} className="w-40" /></div>
        <div className="space-y-1"><Label className="text-xs">Status</Label>
          <Select value={status} onValueChange={setStatus}><SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="Active">Active</SelectItem><SelectItem value="Exited">Exited</SelectItem><SelectItem value="All">All</SelectItem></SelectContent></Select></div>
        <Input placeholder="Search partner…" value={search} onChange={(e) => setSearch(e.target.value)} className="w-56" />
        <span className="ml-auto text-xs text-slate-500">{sharingModeLabel(sharing?.mode)} · {asOf ? `cumulative to ${asOf}` : "cumulative to today"}</span>
      </div>

      <div className="overflow-x-auto rounded border bg-white">
        <Table className="text-sm">
          <TableHeader>
            <TableRow>
              <TableHead>Partner</TableHead>
              <TableHead className="text-right">Ownership</TableHead>
              <TableHead className="text-right">Net invested capital <Hint text="Opening capital + contributions − capital withdrawals and settlements." /></TableHead>
              <TableHead className="text-right">Estimated share <Hint text="The partner's share of profit or loss, live from the P&L by the agreements." /></TableHead>
              {showApproved && <TableHead className="text-right">Approved share</TableHead>}
              <TableHead className="text-right">Profit distributed</TableHead>
              <TableHead className="text-right">Undistributed</TableHead>
              <TableHead className="text-right">Estimated interest <Hint text="Net invested capital + estimated undistributed profit. An accounting position, not market value and not cash." /></TableHead>
              {showApproved && <TableHead className="text-right">Formal interest <Hint text="Net invested capital + approved undistributed profit." /></TableHead>}
              <TableHead className="text-right">Eligible to distribute</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="w-10" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.length === 0 && <TableRow><TableCell colSpan={12} className="py-6 text-center text-slate-500">No partners match.</TableCell></TableRow>}
            {shown.map((r) => (
              <TableRow key={r.partner.partnerId}>
                <TableCell>
                  <button type="button" className="font-medium text-slate-900 hover:underline" onClick={() => onOpenPartner(r.partner.partnerId)}>{r.partner.name}</button>
                  <div className="text-xs text-slate-400">{r.partner.partnerCode}{r.partner.projectOnly ? " · project-only" : ""}</div>
                </TableCell>
                <TableCell className="text-right tabular-nums">{pct(r.partner.ownershipPct)}</TableCell>
                <TableCell className="text-right tabular-nums">{fmt(r.netCapital)}</TableCell>
                <TableCell className={`text-right tabular-nums ${r.estimated < 0 ? "text-rose-700" : ""}`}>{fmt(r.estimated)}</TableCell>
                {showApproved && <TableCell className="text-right tabular-nums">{fmt(r.approved)}</TableCell>}
                <TableCell className="text-right tabular-nums">{fmt(r.distributed)}</TableCell>
                <TableCell className="text-right tabular-nums">{fmt(formal ? r.formalUndistributed : r.estimatedUndistributed)}</TableCell>
                <TableCell className="text-right font-medium tabular-nums">{fmt(r.estimatedInterest)}</TableCell>
                {showApproved && <TableCell className="text-right tabular-nums">{fmt(r.formalInterest)}</TableCell>}
                <TableCell className={`text-right font-semibold tabular-nums ${r.eligible < 0 ? "text-rose-700" : "text-emerald-700"}`}>{fmt(r.eligible)}</TableCell>
                <TableCell><StatusBadge status={r.partner.status} /></TableCell>
                <TableCell><Button size="sm" variant="ghost" title="View account" onClick={() => onOpenPartner(r.partner.partnerId)}><Eye className="h-4 w-4" /></Button></TableCell>
              </TableRow>
            ))}
          </TableBody>
          {shown.length > 0 && (
            <TableFooter><TableRow className="font-semibold">
              <TableCell>Total ({shown.length})</TableCell><TableCell />
              <TableCell className="text-right tabular-nums">{fmt(sum("netCapital"))}</TableCell>
              <TableCell className="text-right tabular-nums">{fmt(sum("estimated"))}</TableCell>
              {showApproved && <TableCell className="text-right tabular-nums">{fmt(sum("approved"))}</TableCell>}
              <TableCell className="text-right tabular-nums">{fmt(sum("distributed"))}</TableCell>
              <TableCell className="text-right tabular-nums">{fmt(sum(formal ? "formalUndistributed" : "estimatedUndistributed"))}</TableCell>
              <TableCell className="text-right tabular-nums">{fmt(sum("estimatedInterest"))}</TableCell>
              {showApproved && <TableCell className="text-right tabular-nums">{fmt(sum("formalInterest"))}</TableCell>}
              <TableCell className="text-right tabular-nums">{fmt(shown.reduce((t, r) => t + Math.max(r.eligible, 0), 0))}</TableCell>
              <TableCell /><TableCell />
            </TableRow></TableFooter>
          )}
        </Table>
      </div>
      <p className="text-xs text-slate-500">{BALANCE_NOT_CASH} Partner loans are kept apart and are not in these figures.</p>
    </div>
  )
}
