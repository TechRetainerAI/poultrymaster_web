"use client"

// Compare Partners (Phase 5): pick partners and compare their financial
// positions side by side, for the company or one project, as of a date.
// Same figures as Partner Accounts (usePartnerAccounts: the partner ledger for
// capital + the one sharing calculation for profit) -- nothing recalculated.

import { Suspense, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { ArrowLeft, Columns3, Loader2 } from "lucide-react"
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Checkbox } from "@/components/ui/checkbox"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { useLogout } from "@/hooks/use-logout"
import { useAuthStore } from "@/lib/store/auth-store"
import { useFmt, useFmtShort } from "@/lib/currency"
import { BALANCE_NOT_CASH } from "@/lib/generic/partner-math"
import { usePartnerAccounts, type PartnerAccountRow } from "@/components/generic/partners/partner-accounts"
import { partnerColor } from "@/components/generic/partners/overview"
import { PartnerScopeFilter, usePartnerAccess } from "@/components/generic/partners/shared"
import { sharingModeLabel } from "@/components/generic/partners/sharing-mode"

type Metric = { key: string; label: string; value: (r: PartnerAccountRow, projects: number) => number | string | null; money?: boolean; note?: string }

function ComparePartners() {
  const router = useRouter()
  const params = useSearchParams()
  const logout = useLogout()
  const fmt = useFmt()
  const fmtShort = useFmtShort()
  const access = usePartnerAccess()
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const [scope, setScope] = useState(params.get("project") ?? "all")
  const [asOf, setAsOf] = useState("")
  const { rows, sharing, error, hidden } = usePartnerAccounts(scope, asOf)
  const [picked, setPicked] = useState<Set<number> | null>(null)

  useEffect(() => { if (activeFarmType && activeFarmType !== "Generic") router.replace("/dashboard") }, [activeFarmType, router])
  // default: every active partner
  useEffect(() => {
    if (rows && picked === null) setPicked(new Set(rows.filter((r) => r.partner.status === "Active").map((r) => r.partner.partnerId)))
  }, [rows, picked])

  const projectsOf = useMemo(() => {
    const m = new Map<number, number>()
    for (const p of sharing?.partners ?? []) m.set(p.partnerId, p.byProject.filter((x) => x.projectId != null && x.estimated !== 0).length)
    return m
  }, [sharing])
  const chosen = (rows ?? []).filter((r) => picked?.has(r.partner.partnerId))
  const formal = sharing?.mode === "FORMAL"
  const showApproved = formal || (sharing?.totals.approved ?? 0) !== 0

  const metrics: Metric[] = [
    { key: "own", label: "Ownership", value: (r) => (r.partner.ownershipPct == null ? null : `${Number(r.partner.ownershipPct).toLocaleString(undefined, { maximumFractionDigits: 2 })}%`) },
    { key: "in", label: "Capital contributed", money: true, value: (r) => (r.partner.openingCapital ?? 0) + (r.partner.contributed ?? 0) },
    { key: "out", label: "Capital withdrawn", money: true, value: (r) => (r.partner.capitalWithdrawn ?? 0) + (r.partner.settlements ?? 0) },
    { key: "net", label: "Net invested capital", money: true, value: (r) => r.netCapital },
    { key: "est", label: "Estimated profit share", money: true, value: (r) => r.estimated },
    ...(showApproved ? [{ key: "appr", label: "Approved profit share", money: true, value: (r: PartnerAccountRow) => r.approved }] : []),
    { key: "dist", label: "Profit distributed", money: true, value: (r) => r.distributed },
    { key: "und", label: "Undistributed profit", money: true, value: (r) => (formal ? r.formalUndistributed : r.estimatedUndistributed) },
    { key: "elig", label: "Remaining eligible distribution", money: true, value: (r) => r.eligible },
    { key: "ei", label: "Estimated financial interest", money: true, value: (r) => r.estimatedInterest },
    ...(showApproved ? [{ key: "fi", label: "Formal financial interest", money: true, value: (r: PartnerAccountRow) => r.formalInterest }] : []),
    { key: "proj", label: "Projects with a profit share", value: (r, n) => n },
    { key: "loans", label: "Loans outstanding (partner owes / company owes)", value: (r) => `${fmt(r.partner.loanToPartner ?? 0)} / ${fmt(r.partner.loanFromPartner ?? 0)}` },
    { key: "ratio", label: "Estimated share ÷ net invested capital", value: (r) => (r.netCapital > 0 ? `${((r.estimated / r.netCapital) * 100).toFixed(1)}%` : "—"),
      note: "A simple ratio over the whole history to the chosen date — not an annual return. Partners who invested at different times are not directly comparable on it." },
  ]

  const chart = chosen.map((r) => ({ name: r.partner.name, capital: r.netCapital, estimated: r.estimated, distributed: r.distributed, eligible: Math.max(r.eligible, 0) }))

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-y-auto p-4 md:p-6 space-y-4">
          <Link href="/generic-partners" className="text-sm text-slate-600 hover:underline inline-flex items-center gap-1"><ArrowLeft className="h-4 w-4" />Partners &amp; Capital</Link>
          <div>
            <h1 className="text-2xl font-semibold text-slate-900 flex items-center gap-2"><Columns3 className="h-6 w-6 text-emerald-600" />Compare partners</h1>
            <p className="text-sm text-slate-500 max-w-3xl">Each partner's capital, profit share, payments and position side by side — for the whole company or one project. {sharingModeLabel(sharing?.mode)}.</p>
          </div>

          {!access.viewBalances || hidden ? <p className="text-sm text-slate-500">You can see the partners but not their balances.</p> : (
            <>
              <div className="flex flex-wrap items-end gap-3 rounded border bg-white p-2">
                <PartnerScopeFilter value={scope} onChange={setScope} />
                <div className="space-y-1"><Label className="text-xs">As of</Label><Input type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} className="w-40" /></div>
                <span className="text-xs text-slate-500">{asOf ? `Cumulative to ${asOf}` : "Cumulative to today"}{scope !== "all" ? " · only the part that belongs to the chosen project" : ""}</span>
              </div>

              {error && <p className="text-sm text-rose-700">{error}</p>}
              {!rows ? <div className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div> : (
                <>
                  <div className="flex flex-wrap gap-3 rounded border bg-white p-2 text-sm">
                    {rows.map((r) => (
                      <label key={r.partner.partnerId} className="flex items-center gap-1.5">
                        <Checkbox checked={!!picked?.has(r.partner.partnerId)}
                          onCheckedChange={(v) => setPicked((s) => { const n = new Set(s ?? []); v ? n.add(r.partner.partnerId) : n.delete(r.partner.partnerId); return n })} />
                        {r.partner.name}<span className="text-xs text-slate-400">{r.partner.partnerCode}</span>
                      </label>
                    ))}
                  </div>

                  {chosen.length === 0 ? <p className="text-sm text-slate-500">Pick at least one partner.</p> : (
                    <>
                      <div className="overflow-x-auto rounded border bg-white">
                        <Table className="text-sm">
                          <TableHeader><TableRow>
                            <TableHead className="min-w-[14rem]">Metric</TableHead>
                            {chosen.map((r, i) => (
                              <TableHead key={r.partner.partnerId} className="text-right">
                                <span className="mr-1 inline-block h-2.5 w-2.5 rounded-full" style={{ background: partnerColor(i) }} />
                                <Link className="hover:underline" href={`/generic-partners/${r.partner.partnerId}${scope !== "all" ? `?project=${scope}` : ""}`}>{r.partner.name}</Link>
                              </TableHead>
                            ))}
                          </TableRow></TableHeader>
                          <TableBody>
                            {metrics.map((m) => (
                              <TableRow key={m.key}>
                                <TableCell className="text-slate-600">{m.label}{m.note && <div className="text-[11px] text-slate-400">{m.note}</div>}</TableCell>
                                {chosen.map((r) => {
                                  const v = m.value(r, projectsOf.get(r.partner.partnerId) ?? 0)
                                  return <TableCell key={r.partner.partnerId} className={`text-right tabular-nums ${typeof v === "number" && v < 0 ? "text-rose-700" : ""}`}>
                                    {v == null ? "—" : m.money && typeof v === "number" ? fmt(v) : String(v)}</TableCell>
                                })}
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </div>

                      <Card>
                        <CardHeader className="pb-2"><CardTitle className="text-base">Capital, profit share, payments and what is still eligible</CardTitle></CardHeader>
                        <CardContent>
                          <ResponsiveContainer width="100%" height={280}>
                            <BarChart data={chart} barGap={2} margin={{ left: 8, right: 8 }}>
                              <CartesianGrid vertical={false} stroke="#e5e7eb" />
                              <XAxis dataKey="name" tick={{ fontSize: 11 }} tickLine={false} />
                              <YAxis tickFormatter={(v) => fmtShort(v)} tick={{ fontSize: 11 }} width={64} axisLine={false} tickLine={false} />
                              <Tooltip formatter={(v: number) => fmt(v)} />
                              <Legend wrapperStyle={{ fontSize: 12 }} />
                              <Bar dataKey="capital" name="Net invested capital" fill={partnerColor(0)} radius={[4, 4, 0, 0]} />
                              <Bar dataKey="estimated" name="Estimated profit share" fill={partnerColor(2)} radius={[4, 4, 0, 0]} />
                              <Bar dataKey="distributed" name="Profit distributed" fill={partnerColor(1)} radius={[4, 4, 0, 0]} />
                              <Bar dataKey="eligible" name="Still eligible" fill={partnerColor(3)} radius={[4, 4, 0, 0]} />
                            </BarChart>
                          </ResponsiveContainer>
                        </CardContent>
                      </Card>
                    </>
                  )}
                </>
              )}
              <p className="text-xs text-slate-500">{BALANCE_NOT_CASH}</p>
            </>
          )}
        </main>
      </div>
    </div>
  )
}

export default function Page() {
  return <Suspense fallback={null}><ComparePartners /></Suspense>
}
