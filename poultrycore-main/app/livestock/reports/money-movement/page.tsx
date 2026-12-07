"use client"

// Money Movement -- poultry's: transfers between accounts, owner money in and
// out, loans received and repaid. None of it is revenue or expense, except
// loan interest and fees (existing data).
import { useFmt } from "@/lib/currency"
import { getOwnerMoney, listLoans, listTransfers } from "@/lib/api/livestock"
import { LivestockReport, useReportRange, useReportNow, type RSection } from "@/components/livestock/livestock-report"

interface Row { key: string; date: string; kind: string; description: string; moneyIn: number; moneyOut: number; onPL: number }
export default function LivestockMoneyMovementReport() {
  const fmt = useFmt()
  const r = useReportRange(async (from, to) => {
    const [transfers, owner, loans] = await Promise.all([listTransfers(), getOwnerMoney({ from, to }), listLoans()])
    const inRange = (d: string) => d.slice(0, 10) >= from && d.slice(0, 10) <= to
    const rows: Row[] = []
    for (const t of transfers) if (t.status === "Approved" && inRange(t.date))
      rows.push({ key: `t${t.transferId}`, date: t.date, kind: "Transfer", description: `${t.fromName} → ${t.toName}${t.transferNumber ? ` · ${t.transferNumber}` : ""}`, moneyIn: t.amount, moneyOut: t.amount, onPL: 0 })
    for (const e of owner.entries) if (e.status === "Posted")
      rows.push({ key: `o${e.entryId}`, date: e.date, kind: e.direction === "In" ? "Owner put in" : "Owner took out", description: [e.entryNumber, e.ownerName, e.accountName].filter(Boolean).join(" · "),
        moneyIn: e.direction === "In" ? e.amount : 0, moneyOut: e.direction === "Out" ? e.amount : 0, onPL: 0 })
    for (const l of loans) {
      if (l.status !== "Draft" && l.status !== "Cancelled" && l.status !== "Reversed" && inRange(l.date))
        rows.push({ key: `l${l.loanId}`, date: l.date, kind: "Loan received", description: `${l.loanNumber} · ${l.lender}`, moneyIn: l.amountReceived ?? l.amount, moneyOut: 0, onPL: l.upfrontFees ?? 0 })
      for (const p of l.repayments) if (p.status === "Posted" && inRange(p.date))
        rows.push({ key: `r${p.repaymentId}`, date: p.date, kind: "Loan repayment", description: `${l.loanNumber} · principal ${fmt(p.principal)}`, moneyIn: 0, moneyOut: p.total, onPL: p.interest + p.fees })
    }
    return rows.sort((a, b) => b.date.localeCompare(a.date))
  })
  const rows = r.data ?? []
  const sum = (k: string, f: (x: Row) => number) => rows.filter((x) => x.kind === k).reduce((t, x) => t + f(x), 0)
  return (
    <LivestockReport title="Money Movement" description="Transfers, owner money, loans and repayments: none of it profit, except loan interest and fees." range={r}
      tiles={[
        { label: "Moved between accounts", value: fmt(sum("Transfer", (x) => x.moneyIn)) },
        { label: "Owner put in", value: fmt(sum("Owner put in", (x) => x.moneyIn)), accent: "green" },
        { label: "Owner took out", value: fmt(sum("Owner took out", (x) => x.moneyOut)), accent: "rose" },
        { label: "Borrowed", value: fmt(sum("Loan received", (x) => x.moneyIn)), accent: "indigo" },
        { label: "Repaid", value: fmt(sum("Loan repayment", (x) => x.moneyOut)) },
        { label: "Interest & fees (on P&L)", value: fmt(rows.reduce((t, x) => t + x.onPL, 0)), accent: "rose" },
      ]}
      sections={[{ rows, rowKey: (x) => x.key, empty: "No transfers, owner money or loans in these dates.", cols: [
        { label: "Date", value: (x) => x.date, kind: "date" },
        { label: "Kind", value: (x) => x.kind },
        { label: "Description", value: (x) => x.description },
        { label: "In", value: (x) => x.moneyIn || null, kind: "money" },
        { label: "Out", value: (x) => x.moneyOut || null, kind: "money" },
        { label: "On P&L", value: (x) => x.onPL || null, kind: "money", total: true },
      ] } as RSection<Row>]} />
  )
}
