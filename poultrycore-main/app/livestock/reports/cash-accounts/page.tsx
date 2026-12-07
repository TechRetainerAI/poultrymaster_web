"use client"

/**
 * Livestock Cash Account Report -- poultry's (app/poultry/reports/cash-accounts):
 * where the money sits, what moved through each account in the period, the
 * transfers, and which accounts need attention. The same shared report
 * (components/reports/cash-account-report) on livestock's accounts.
 *
 * No new backend. Each account's ledger is read up to the period end and split
 * at the period start by cashAccountsForPeriod, exactly as poultry does.
 * Livestock works balances out from the ledger every time, so there is no
 * stored balance to drift: Current and Calculated are the same figure.
 */

import { useCallback, useEffect, useMemo, useState } from "react"
import { ReportShell } from "@/components/reports/report-shell"
import {
  CashAccountSections, CashAccountTiles, buildCashAccountPdf,
  type CashAccountReportData,
} from "@/components/reports/cash-account-report"
import { getCashAccount, listCashAccountsFull, listTransfers } from "@/lib/api/livestock"
import { ACCOUNT_TYPE_LABEL } from "@/components/livestock/labels"
import {
  cashAccountsForPeriod, withinRange,
  type AccountStatusEntry, type LedgerEntry, type TransferEntry,
} from "@/lib/cash/cash-flow"
import { useFmt } from "@/lib/currency"
import { defaultReportRange } from "@/lib/date-ranges"

const EMPTY: CashAccountReportData = { rows: [], entries: [], transfers: [], fromDate: "", toDate: "" }

export default function LivestockCashAccountReportPage() {
  const fmtMoney = useFmt()
  const DEFAULT = defaultReportRange()
  const [fromDate, setFromDate] = useState(DEFAULT.from)
  const [toDate, setToDate] = useState(DEFAULT.to)
  const [data, setData] = useState<CashAccountReportData>(EMPTY)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setBusy(true); setError(null)
    try {
      const [accts, xfers] = await Promise.all([listCashAccountsFull(true), listTransfers().catch(() => [])])
      // Everything up to the period end, per account, so the rows before the
      // period can be summed into each account's opening figure.
      const ledgers = await Promise.all(accts.map((a) =>
        getCashAccount(a.accountId, undefined, toDate).then((d) => d.transactions).catch(() => [])))

      const accounts = accts.map((a) => ({
        accountId: a.accountId, accountName: a.name, accountType: ACCOUNT_TYPE_LABEL[a.accountType] ?? a.accountType,
        isActive: a.isActive, openingBalance: Number(a.openingBalance) || 0,
      }))
      const today = Date.now()
      const status: AccountStatusEntry[] = accts.map((a) => ({
        accountId: a.accountId, accountName: a.name, accountType: ACCOUNT_TYPE_LABEL[a.accountType] ?? a.accountType, isActive: a.isActive,
        currentBalance: Number(a.balance) || 0, ledgerBalance: Number(a.balance) || 0, cacheDrift: 0,
        lastReconciledAt: a.lastReconciled?.date ?? null,
        daysSinceReconciled: a.lastReconciled ? Math.max(0, Math.round((today - new Date(a.lastReconciled.date).getTime()) / 86400000)) : null,
        unclearedCount: Number(a.unclearedCount) || 0,
      }))
      // Reversed rows no longer count towards a balance, so they are left out.
      const allEntries: LedgerEntry[] = accts.flatMap((a, i) => (ledgers[i] ?? [])
        .filter((t: any) => !t.reversedAt)
        .map((t) => ({
          id: t.txId, accountId: a.accountId, accountName: a.name, transactionDate: t.date,
          transactionType: t.category ?? null, sourceType: t.sourceType ?? null, sourceId: null,
          amount: Number(t.amount) || 0, description: t.description ?? null,
        })))
      const transfers: TransferEntry[] = xfers.map((t) => ({
        id: t.transferId, fromAccountName: t.fromName, toAccountName: t.toName, transferDate: t.date,
        amount: Number(t.amount) || 0, status: t.status,
      }))

      setData({
        rows: cashAccountsForPeriod({ accounts, status, entries: allEntries, fromDate, toDate }),
        entries: allEntries.filter((e) => withinRange(e.transactionDate, fromDate, toDate)),
        transfers, fromDate, toDate,
      })
    } catch (e: any) {
      setError(e?.message ?? String(e))
      setData({ ...EMPTY, fromDate, toDate })
    } finally { setBusy(false) }
  }, [fromDate, toDate])

  useEffect(() => { void load() }, [load])

  const pdf = useMemo(
    () => buildCashAccountPdf({ data, fmtMoney, title: "Livestock Cash Account Report", filename: "livestock-cash-accounts" }),
    [data, fmtMoney],
  )

  return (
    <ReportShell
      backHref="/livestock/reports"
      title="Cash Account Report"
      description="Where your money sits, what moved through each account, and which accounts need attention."
      busy={busy} error={error} onClearError={() => setError(null)}
      fromDate={fromDate} toDate={toDate}
      onFromDateChange={setFromDate} onToDateChange={setToDate}
      mobileCards={false}
      pdf={pdf}
      summary={<CashAccountTiles data={data} fmtMoney={fmtMoney} />}
    >
      <CashAccountSections
        data={data}
        fmtMoney={fmtMoney}
        accountHref={(id) => `/livestock-cash-accounts/${id}`}
        reconcileHref="/livestock-cash-reconciliation"
        cashFlowHref="/livestock-cash-flow"
      />
    </ReportShell>
  )
}
