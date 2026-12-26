"use client"

// 702/710: convert an item that already has stock from quantity tracking to batch or
// individual (serial / VIN / IMEI) tracking. The stock on hand is split into the batches or
// items given; no stock, cost or money moves (the value before and after must match).
// Batch: stock not given a batch goes into a "before tracking" batch. Serial: every unit
// in stock needs its identifier.
import { useEffect, useMemo, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { ArrowLeft, FileUp, Loader2, Plus, Trash2 } from "lucide-react"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Label } from "@/components/ui/label"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { getProducts, type GenericProduct } from "@/lib/api/generic"
import {
  convertTracking, previewConvertTracking,
  type ConvertBatchLine, type ConvertResult, type ConvertUnitLine,
} from "@/lib/api/generic-inventory-tracking"
import { duplicateIdentifiers, mapImport, parseAmount, parseDateLoose, type ImportColumn } from "@/lib/generic/tracking"
import { readTable, TABLE_ACCEPT } from "@/lib/generic/read-table"

type Method = "Batch" | "Serial"
interface BatchDraft { lotNumber: string; manufacturer: string; mfgDate: string; expiryDate: string; quantity: string }
const EMPTY_BATCH: BatchDraft = { lotNumber: "", manufacturer: "", mfgDate: "", expiryDate: "", quantity: "" }
type UK = "identifier" | "condition" | "internalRef"
const UNIT_COLUMNS: ImportColumn<UK>[] = [
  { key: "identifier", label: "Identifier", aliases: ["serial", "serial number", "vin", "imei", "chassis"], required: true },
  { key: "condition", label: "Condition", aliases: ["state", "grade"] },
  { key: "internalRef", label: "Internal ref", aliases: ["stock no", "stock number", "ref"] },
]
type BK = "lotNumber" | "manufacturer" | "mfgDate" | "expiryDate" | "quantity"
const BATCH_COLUMNS: ImportColumn<BK>[] = [
  { key: "lotNumber", label: "Lot number", aliases: ["lot", "batch", "batch number"] },
  { key: "manufacturer", label: "Manufacturer", aliases: ["origin", "brand"] },
  { key: "mfgDate", label: "Manufacture date", aliases: ["mfg date", "manufactured"] },
  { key: "expiryDate", label: "Expiry date", aliases: ["expiry", "expires", "exp date"] },
  { key: "quantity", label: "Quantity", aliases: ["qty"], required: true },
]

export default function ConvertTrackingPage() {
  const router = useRouter()
  const logout = useLogout()
  const { toast } = useToast()
  const gh = useFmt()
  const fileRef = useRef<HTMLInputElement>(null)

  const [product, setProduct] = useState<GenericProduct | null>(null)
  const [method, setMethod] = useState<Method>("Batch")
  const [batches, setBatches] = useState<BatchDraft[]>([{ ...EMPTY_BATCH }])
  const [idText, setIdText] = useState("")
  const [reason, setReason] = useState("")
  const [preview, setPreview] = useState<ConvertResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<"preview" | "post" | null>(null)

  useEffect(() => {
    const id = Number(new URLSearchParams(window.location.search).get("productId"))
    if (!id) return
    getProducts().then((ps) => setProduct(ps.find((p) => p.genericProductId === id) ?? null))
      .catch((e) => toast({ title: "Could not load the item", description: e?.message, variant: "destructive" }))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const stock = Number(product?.currentStock ?? 0)
  const unit = product?.unitOfMeasure || "units"
  const units: ConvertUnitLine[] = useMemo(() => idText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((line) => {
    const [identifier, condition, internalRef] = line.split(/\t|,/).map((c) => c.trim())
    return { identifier, condition: condition || null, internalRef: internalRef || null }
  }), [idText])
  const dups = useMemo(() => duplicateIdentifiers(units.map((u) => u.identifier)), [units])
  const batchTotal = batches.reduce((a, b) => a + (Number(b.quantity) || 0), 0)

  useEffect(() => { setPreview(null); setError(null) }, [method, batches, idText])

  function assignments(): (ConvertBatchLine | ConvertUnitLine)[] {
    if (method === "Serial") return units
    return batches.filter((b) => Number(b.quantity) > 0).map((b) => ({
      lotNumber: b.lotNumber.trim() || null, manufacturer: b.manufacturer.trim() || null,
      mfgDate: b.mfgDate || null, expiryDate: b.expiryDate || null, quantity: Number(b.quantity),
    }))
  }

  function problem(): string | null {
    if (!product) return "Item not found."
    if (method === "Serial") {
      if (stock !== Math.trunc(stock)) return `${stock} ${unit} is not a whole number of items.`
      if (units.length !== stock) return `${stock} in stock: enter exactly ${stock} identifiers (${units.length} entered).`
      if (dups.size > 0) return `Listed twice: ${[...dups.keys()].slice(0, 5).join(", ")}.`
    } else if (batchTotal > stock + 0.0005) {
      return `The batches add up to ${batchTotal}, more than the ${stock} ${unit} in stock.`
    }
    return null
  }

  async function run(post: boolean) {
    const p = problem()
    if (p) { setError(p); return }
    if (post && reason.trim().length < 3) { setError("Give a reason for the conversion."); return }
    setBusy(post ? "post" : "preview"); setError(null)
    try {
      if (!post) setPreview(await previewConvertTracking(product!.genericProductId, method, assignments()))
      else {
        const r = await convertTracking(product!.genericProductId, method, assignments(), reason.trim())
        toast({ title: `${product!.productName} is now tracked by ${method === "Batch" ? "batch" : "individual item"}`, description: `${r.pieces} piece(s), value unchanged at ${gh(r.value)}` })
        router.push(`/generic-inventory-units?productId=${product!.genericProductId}&tab=${method === "Batch" ? "batches" : "items"}`)
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally { setBusy(null) }
  }

  async function onFile(f: File | undefined) {
    if (!f) return
    try {
      const table = await readTable(f)
      if (method === "Serial") {
        const m = mapImport(table, UNIT_COLUMNS)
        if (m.missing.length) { setError(`Missing column: ${m.missing.join(", ")}`); return }
        setIdText(m.rows.filter((r) => r.values.identifier).map((r) => [r.values.identifier, r.values.condition ?? "", r.values.internalRef ?? ""].join("\t").replace(/\t+$/, "")).join("\n"))
      } else {
        const m = mapImport(table, BATCH_COLUMNS)
        if (m.missing.length) { setError(`Missing column: ${m.missing.join(", ")}`); return }
        setBatches(m.rows.map((r) => ({
          lotNumber: r.values.lotNumber ?? "", manufacturer: r.values.manufacturer ?? "",
          mfgDate: parseDateLoose(r.values.mfgDate) ?? "", expiryDate: parseDateLoose(r.values.expiryDate) ?? "",
          quantity: String(parseAmount(r.values.quantity) ?? ""),
        })))
      }
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
  }

  const setB = (i: number, k: keyof BatchDraft, v: string) => setBatches((bs) => bs.map((b, j) => (j === i ? { ...b, [k]: v } : b)))

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-y-auto p-4 md:p-6">
          <div className="mx-auto max-w-4xl space-y-4">
            <div className="flex items-center gap-3">
              <button onClick={() => router.back()} className="rounded-full p-1 transition hover:bg-slate-200" title="Go back"><ArrowLeft className="h-5 w-5 text-slate-600" /></button>
              <div>
                <h1 className="text-xl font-semibold text-slate-900">Start tracking stock on hand{product ? `: ${product.productName}` : ""}</h1>
                <p className="text-sm text-slate-500">
                  {product ? `${stock} ${unit} in stock.` : "Loading…"} The stock is split into batches or individual items. No stock, cost or money changes.
                </p>
              </div>
            </div>

            {product && product.trackingMethod && product.trackingMethod !== "Quantity" ? (
              <Card><CardContent className="p-4 text-sm">This item is already tracked by {product.trackingMethod === "Batch" ? "batch" : "individual item"}.</CardContent></Card>
            ) : (
              <Card><CardContent className="space-y-4 p-4">
                <div className="grid grid-cols-2 gap-2">
                  {(["Batch", "Serial"] as Method[]).map((m) => (
                    <button key={m} type="button" onClick={() => setMethod(m)}
                      className={`rounded-md border px-3 py-2 text-left ${method === m ? "border-indigo-500 bg-indigo-50 ring-1 ring-indigo-500" : "border-slate-200 hover:bg-slate-50"}`}>
                      <div className="text-sm font-semibold">{m === "Batch" ? "Batch / lot" : "Individual items"}</div>
                      <div className="text-xs text-slate-500">{m === "Batch" ? "Lot numbers and expiry dates (medicine, food, chemicals)" : "One serial / VIN / IMEI per item (vehicles, phones, machines)"}</div>
                    </button>
                  ))}
                </div>

                <div className="flex gap-2">
                  <input ref={fileRef} type="file" accept={TABLE_ACCEPT} className="hidden" onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = "" }} />
                  <Button variant="outline" size="sm" onClick={() => fileRef.current?.click()}><FileUp className="mr-1 h-4 w-4" />Import CSV / Excel</Button>
                </div>

                {method === "Batch" ? (
                  <div className="space-y-2">
                    <Table>
                      <TableHeader><TableRow><TableHead>Lot number</TableHead><TableHead>Manufacturer</TableHead><TableHead>Made</TableHead><TableHead>Expiry</TableHead><TableHead className="w-28">Quantity</TableHead><TableHead /></TableRow></TableHeader>
                      <TableBody>
                        {batches.map((b, i) => (
                          <TableRow key={i}>
                            <TableCell><Input value={b.lotNumber} onChange={(e) => setB(i, "lotNumber", e.target.value)} /></TableCell>
                            <TableCell><Input value={b.manufacturer} onChange={(e) => setB(i, "manufacturer", e.target.value)} /></TableCell>
                            <TableCell><Input type="date" value={b.mfgDate} onChange={(e) => setB(i, "mfgDate", e.target.value)} /></TableCell>
                            <TableCell><Input type="date" value={b.expiryDate} onChange={(e) => setB(i, "expiryDate", e.target.value)} /></TableCell>
                            <TableCell><Input inputMode="decimal" value={b.quantity} onChange={(e) => setB(i, "quantity", e.target.value)} /></TableCell>
                            <TableCell><Button variant="ghost" size="icon" onClick={() => setBatches((bs) => bs.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button></TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                    <div className="flex items-center justify-between text-sm">
                      <Button variant="outline" size="sm" onClick={() => setBatches((bs) => [...bs, { ...EMPTY_BATCH }])}><Plus className="mr-1 h-4 w-4" />Add batch</Button>
                      <span className={batchTotal > stock ? "text-red-700" : "text-slate-600"}>
                        {batchTotal} of {stock} {unit} in batches{batchTotal < stock ? ` · ${+(stock - batchTotal).toFixed(3)} go into a "before tracking" batch` : ""}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-1">
                    <Label>Identifiers — one item per line (optionally: identifier, condition, internal ref)</Label>
                    <Textarea rows={10} className="font-mono text-sm" value={idText} onChange={(e) => setIdText(e.target.value)} placeholder={"JTDBR32E720012345, Used\nJTDBR32E720012346, New"} />
                    <div className={`text-sm ${units.length !== stock || dups.size ? "text-red-700" : "text-emerald-700"}`}>
                      {units.length} of {stock} entered{dups.size ? ` · listed twice: ${[...dups.keys()].slice(0, 3).join(", ")}` : ""}
                    </div>
                  </div>
                )}

                <div className="space-y-1">
                  <Label>Reason</Label>
                  <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Start recording lot numbers for recalls" />
                </div>

                {error && <p className="rounded-md border border-red-200 bg-red-50 p-2 text-sm text-red-800">{error}</p>}
                {preview && (
                  <p className="rounded-md border border-emerald-200 bg-emerald-50 p-2 text-sm text-emerald-800">
                    Ready: {preview.quantity} {unit} become {preview.pieces} {method === "Batch" ? "batch piece(s)" : "item(s)"}; stock value stays {gh(preview.value)}.
                    {Number(preview.pretracking ?? 0) > 0 && ` ${preview.pretracking} ${unit} go into a "before tracking" batch.`}
                  </p>
                )}

                <div className="flex justify-end gap-2">
                  <Button variant="outline" disabled={busy != null} onClick={() => run(false)}>{busy === "preview" && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Check</Button>
                  <Button disabled={busy != null || !preview} onClick={() => run(true)}>{busy === "post" && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Convert</Button>
                </div>
              </CardContent></Card>
            )}
          </div>
        </main>
      </div>
    </div>
  )
}
