"use client"

// Stock movement ledger: every stock in and out (bought, sold, returned,
// adjusted, own use, loaded, moved between projects) with the balance after
// each one. Reads the whole history up to the end date so each product opens
// on its true balance at the start of the period.

import { useEffect, useMemo, useState } from "react"
import { GenericReportShell } from "@/components/generic/reports/generic-report-shell"
import { KpiTile, ReportGrid, useReportGrid, type GridColumn } from "@/components/generic/reports/report-grid"
import { FilterSelect, Findings, useReportRange, type Finding } from "@/components/generic/reports/report-parts"
import { getStockMovements, type GenericStockMovement } from "@/lib/api/generic"
import { movementLabel, runningBalances, signedValue } from "@/lib/generic/stock-report-math"

type Row = { id: number; productId: number; product: string; date: string; type: string; label: string; ref: string; reason: string
  qtyIn: number; qtyOut: number; balance: number; unitCost: number | null; value: number; by: string }

const refOf = (m: GenericStockMovement) => (m.referenceType && m.referenceId ? `${m.referenceType.replace(/^Generic/, "")} #${m.referenceId}` : m.referenceType ?? "")

export default function StockLedgerPage() {
  const range = useReportRange()
  const [product, setProduct] = useState("all")
  const [type, setType] = useState("all")
  const [hideZero, setHideZero] = useState(true)
  const [all, setAll] = useState<GenericStockMovement[]>([])
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!range.to || (range.from && range.from > range.to)) return
    let alive = true
    setBusy(true); setError(null)
    getStockMovements(undefined, range.to)
      .then((r) => { if (alive) setAll(r ?? []) })
      .catch((e) => { if (alive) setError(e?.message ?? String(e)) })
      .finally(() => { if (alive) setBusy(false) })
    return () => { alive = false }
  }, [range.to])

  const ledger = useMemo(() => {
    const input = all.map((m) => ({ id: m.genericStockMovementId, productId: m.genericProductId, date: m.movementDate, quantity: Number(m.quantity || 0), m }))
    return runningBalances(input, range.from)
  }, [all, range.from])

  const products = useMemo(() => {
    const names = new Map<number, string>()
    for (const m of all) names.set(m.genericProductId, m.productName ?? `Product #${m.genericProductId}`)
    return [...names.entries()].sort((a, b) => a[1].localeCompare(b[1]))
  }, [all])
  const types = useMemo(() => [...new Set(ledger.inPeriod.map((x) => x.m.movementType))].sort((a, b) => movementLabel(a).localeCompare(movementLabel(b))), [ledger])

  const rows = useMemo<Row[]>(() => ledger.inPeriod
    .filter((x) => (product === "all" || String(x.productId) === product) && (type === "all" || x.m.movementType === type) && (!hideZero || x.quantity !== 0))
    .map(({ m, id, quantity }) => ({
      id, productId: m.genericProductId, product: m.productName ?? `Product #${m.genericProductId}`, date: m.movementDate,
      type: m.movementType, label: movementLabel(m.movementType), ref: refOf(m), reason: m.reason ?? m.notes ?? "",
      qtyIn: quantity > 0 ? quantity : 0, qtyOut: quantity < 0 ? -quantity : 0, balance: ledger.balances.get(id) ?? 0,
      unitCost: m.unitCost == null ? null : Number(m.unitCost), value: signedValue(m), by: m.approvedBy || m.createdBy || "",
    })), [ledger, product, type, hideZero])

  const single = product !== "all"
  const columns = useMemo<GridColumn<Row>[]>(() => [
    { key: "date", header: "Date", value: (r) => r.date, format: "date" },
    ...(single ? [] : [{ key: "product", header: "Product", value: (r: Row) => r.product, primary: true as const, render: (r: Row) => <span className="font-medium text-slate-900">{r.product}</span> }]),
    { key: "what", header: "What happened", value: (r) => r.label, format: "text", primary: single,
      render: (r) => <span>{r.label}{r.reason ? <span className="block text-xs text-slate-500 truncate max-w-[18rem]" title={r.reason}>{r.reason}</span> : null}</span> },
    { key: "ref", header: "Reference", value: (r) => r.ref, format: "text", cellClassName: () => "text-slate-600" },
    { key: "in", header: "In", value: (r) => r.qtyIn || null, format: "num", total: "sum", cellClassName: () => "text-emerald-700" },
    { key: "out", header: "Out", value: (r) => r.qtyOut || null, format: "num", total: "sum", cellClassName: () => "text-rose-700" },
    { key: "balance", header: "Balance after", value: (r) => r.balance, format: "num", noSort: true, cellClassName: () => "font-semibold" },
    { key: "unit", header: "Unit cost", value: (r) => r.unitCost, format: "money" },
    { key: "value", header: "Value", value: (r) => r.value, format: "money", total: "sum" },
    { key: "by", header: "By", value: (r) => r.by, format: "text" },
  ], [single])
  // Oldest first: a running balance reads top to bottom.
  const grid = useReportGrid(columns, rows, { sort: { key: "date", dir: "asc" }, totalsLabel: `Total · ${rows.length} movements` })

  const inQty = rows.reduce((a, r) => a + r.qtyIn, 0)
  const outQty = rows.reduce((a, r) => a + r.qtyOut, 0)
  const pid = single ? Number(product) : null
  const opening = pid != null ? ledger.opening.get(pid) ?? 0 : null
  const closing = pid != null ? (opening ?? 0) + ledger.inPeriod.filter((x) => x.productId === pid).reduce((a, x) => a + x.quantity, 0) : null
  const productName = pid != null ? products.find(([id]) => id === pid)?.[1] : undefined

  const findings: Finding[] = []
  const negative = new Set(ledger.inPeriod.filter((x) => (ledger.balances.get(x.id) ?? 0) < 0 && (product === "all" || String(x.productId) === product)).map((x) => x.m.productName ?? String(x.productId)))
  if (negative.size) findings.push({ tone: "warn", text: <>The balance went below zero for <b>{[...negative].slice(0, 3).join(", ")}</b>{negative.size > 3 ? ` and ${negative.size - 3} more` : ""}: stock went out before it was recorded coming in.</> })
  const noCost = rows.filter((r) => r.qtyIn > 0 && !r.unitCost).length
  if (noCost) findings.push({ tone: "info", text: <>{noCost} {noCost === 1 ? "movement" : "movements"} came in with no unit cost, so {noCost === 1 ? "its" : "their"} value is zero.</> })

  return (
    <GenericReportShell
      title="Stock movement ledger"
      description="Every stock in and out, with the balance after each one: where your stock went."
      busy={busy}
      error={error}
      onClearError={() => setError(null)}
      {...range.shellProps}
      onClearFilters={() => { setProduct("all"); setType("all"); setHideZero(true) }}
      filters={<>
        <FilterSelect id="ledger-product" label="Product" value={product} onChange={setProduct}>
          <option value="all">All products</option>
          {products.map(([id, name]) => <option key={id} value={String(id)}>{name}</option>)}
        </FilterSelect>
        <FilterSelect id="ledger-type" label="What" value={type} onChange={setType}>
          <option value="all">Everything</option>
          {types.map((t) => <option key={t} value={t}>{movementLabel(t)}</option>)}
        </FilterSelect>
        <label className="flex items-center gap-1.5 text-sm text-slate-700">
          <input type="checkbox" checked={hideZero} onChange={(e) => setHideZero(e.target.checked)} className="h-4 w-4 accent-emerald-600" />
          Hide moves between projects
        </label>
      </>}
      filterSummary={{ Product: productName ?? "", What: type === "all" ? "" : movementLabel(type) }}
      summary={single ? <>
        <KpiTile label="Opening balance" value={(opening ?? 0).toLocaleString()} hint={`On ${range.from}`} />
        <KpiTile label="In" value={inQty.toLocaleString()} tone="good" />
        <KpiTile label="Out" value={outQty.toLocaleString()} />
        <KpiTile label="Closing balance" value={(closing ?? 0).toLocaleString()} tone={(closing ?? 0) < 0 ? "bad" : undefined} hint={`On ${range.to}`} />
      </> : <>
        <KpiTile label="Movements" value={rows.length.toLocaleString()} />
        <KpiTile label="Units in" value={inQty.toLocaleString()} tone="good" />
        <KpiTile label="Units out" value={outQty.toLocaleString()} />
        <KpiTile label="Products moved" value={String(new Set(rows.map((r) => r.productId)).size)} hint="Pick one for its balance" />
      </>}
      pdf={() => grid.pdf({
        title: productName ? `Stock movement ledger · ${productName}` : "Stock movement ledger", recordLabel: "movements", orientation: "landscape",
        summaryCards: single
          ? [{ label: "Opening", value: (opening ?? 0).toLocaleString() }, { label: "In", value: inQty.toLocaleString() }, { label: "Out", value: outQty.toLocaleString() }, { label: "Closing", value: (closing ?? 0).toLocaleString() }]
          : [{ label: "Movements", value: rows.length.toLocaleString() }, { label: "Units in", value: inQty.toLocaleString() }, { label: "Units out", value: outQty.toLocaleString() }],
      })}
      mobileCards={false}
    >
      {findings.length > 0 && <div className="mb-4 print:hidden"><Findings items={findings} /></div>}
      {single && opening != null && (
        <p className="mb-2 text-sm text-slate-600">Opening balance on {range.from}: <b>{opening.toLocaleString()}</b>{productName ? ` ${productName}` : ""}.</p>
      )}
      <ReportGrid grid={grid} rowKey={(r) => r.id} empty="No stock moved in this period." />
      {!single && <p className="mt-3 text-xs text-slate-500 print:hidden">&quot;Balance after&quot; is that product&apos;s own balance. Sorted oldest first so it reads down the page; pick a product for its opening and closing balance.</p>}
    </GenericReportShell>
  )
}
