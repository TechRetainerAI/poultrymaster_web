"use client"

/**
 * 710: opening inventory from a spreadsheet (CSV or Excel). One row per batch, or per
 * individually tracked item, or per plain item. Check first (nothing is saved), then post:
 * every row is posted or none is.
 */
import { useRef, useState } from "react"
import { Download, FileUp, Loader2 } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { mapImport, parseAmount, parseDateLoose, type ImportColumn } from "@/lib/generic/tracking"
import { readTable, TABLE_ACCEPT } from "@/lib/generic/read-table"
import { openingImport, type OpeningImportResult, type OpeningImportRow } from "@/lib/api/generic-inventory-tracking"

type K = "product" | "sku" | "quantity" | "unitCost" | "lotNumber" | "manufacturer" | "mfgDate" | "expiryDate" | "identifier" | "condition" | "date"
const COLUMNS: ImportColumn<K>[] = [
  { key: "product", label: "Item", aliases: ["product", "productname", "item name", "name"] },
  { key: "sku", label: "SKU", aliases: ["code", "item code", "barcode"] },
  { key: "quantity", label: "Quantity", aliases: ["qty", "units"] },
  { key: "unitCost", label: "Unit cost", aliases: ["cost", "cost price", "unit price", "price"] },
  { key: "lotNumber", label: "Lot number", aliases: ["lot", "batch", "batch number", "batch no", "lot no"] },
  { key: "manufacturer", label: "Manufacturer", aliases: ["origin", "brand"] },
  { key: "mfgDate", label: "Manufacture date", aliases: ["mfg date", "manufactured", "production date"] },
  { key: "expiryDate", label: "Expiry date", aliases: ["expiry", "expires", "exp date", "best before"] },
  { key: "identifier", label: "Identifier", aliases: ["serial", "serial number", "vin", "imei", "chassis", "chassis number"] },
  { key: "condition", label: "Condition", aliases: ["state", "grade"] },
  { key: "date", label: "Opening date", aliases: ["as of", "date"] },
]
const TEMPLATE = "Item,SKU,Quantity,Unit cost,Lot number,Expiry date,Manufacturer,Identifier,Condition\n" +
  "Paracetamol 500mg,,200,1.20,L2301,2027-06-30,Acme Pharma,,\n" +
  "Toyota Corolla 2018,,1,85000,,,,JTDBR32E720012345,Used\n" +
  "Cement 50kg,,120,68,,,,,\n"

export function OpeningImportDialog({ open, onOpenChange, onPosted }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onPosted?: () => void
}) {
  const { toast } = useToast()
  const gh = useFmt()
  const fileRef = useRef<HTMLInputElement>(null)
  const [fileName, setFileName] = useState<string | null>(null)
  const [rows, setRows] = useState<OpeningImportRow[]>([])
  const [rowErrors, setRowErrors] = useState<{ line: number; errors: string[] }[]>([])
  const [missing, setMissing] = useState<string[]>([])
  const [result, setResult] = useState<OpeningImportResult | null>(null)
  const [busy, setBusy] = useState<"check" | "post" | null>(null)
  const [readError, setReadError] = useState<string | null>(null)

  function reset() { setFileName(null); setRows([]); setRowErrors([]); setMissing([]); setResult(null); setReadError(null) }

  async function onFile(f: File | undefined) {
    if (!f) return
    reset(); setFileName(f.name)
    try {
      const m = mapImport(await readTable(f), COLUMNS)
      const miss = [...m.missing]
      if (!m.found.includes("product") && !m.found.includes("sku")) miss.push("Item or SKU")
      if (!m.found.includes("quantity") && !m.found.includes("identifier")) miss.push("Quantity (or Identifier for individually tracked items)")
      setMissing(miss)
      const errs: { line: number; errors: string[] }[] = []
      const out: OpeningImportRow[] = []
      for (const r of m.rows) {
        const v = r.values
        const e: string[] = []
        const qty = v.quantity ? parseAmount(v.quantity) : null
        if (v.quantity && (qty == null || qty <= 0)) e.push("Quantity is not a number above 0")
        const cost = v.unitCost ? parseAmount(v.unitCost) : null
        if (v.unitCost && (cost == null || cost < 0)) e.push("Unit cost is not a number")
        const exp = v.expiryDate ? parseDateLoose(v.expiryDate) : null
        if (v.expiryDate && !exp) e.push("Expiry date cannot be read")
        const mfg = v.mfgDate ? parseDateLoose(v.mfgDate) : null
        if (v.mfgDate && !mfg) e.push("Manufacture date cannot be read")
        const date = v.date ? parseDateLoose(v.date) : null
        if (v.date && !date) e.push("Opening date cannot be read")
        if (!v.product && !v.sku) e.push("No item or SKU")
        if (!v.quantity && !v.identifier) e.push("No quantity or identifier")
        if (e.length) { errs.push({ line: r.line, errors: e }); continue }
        out.push({
          row: r.line, product: v.product, sku: v.sku, quantity: qty ?? undefined, unitCost: cost ?? undefined, cost: v.identifier ? cost ?? undefined : undefined,
          lotNumber: v.lotNumber, manufacturer: v.manufacturer, mfgDate: mfg ?? undefined, expiryDate: exp ?? undefined,
          identifier: v.identifier, condition: v.condition, date: date ?? undefined,
        })
      }
      setRows(out); setRowErrors(errs)
    } catch (e) {
      setReadError(e instanceof Error ? e.message : String(e))
    }
  }

  async function run(preview: boolean) {
    setBusy(preview ? "check" : "post")
    try {
      const r = await openingImport(rows, preview)
      setResult(r)
      if (!preview && r.posted) {
        toast({ title: "Opening inventory posted", description: `${r.items.length} item(s), ${gh(r.value)}` })
        onPosted?.(); onOpenChange(false); reset()
      }
    } catch (e) {
      toast({ title: "Import failed", description: e instanceof Error ? e.message : String(e), variant: "destructive" })
    } finally { setBusy(null) }
  }

  function downloadTemplate() {
    const url = URL.createObjectURL(new Blob([TEMPLATE], { type: "text/csv" }))
    const a = document.createElement("a"); a.href = url; a.download = "opening-inventory-template.csv"; a.click()
    URL.revokeObjectURL(url)
  }

  const canCheck = rows.length > 0 && rowErrors.length === 0 && missing.length === 0
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) reset(); onOpenChange(o) }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Import opening inventory</DialogTitle>
          <DialogDescription>
            Stock you owned before using the system, from a CSV or Excel sheet: one row per batch, per individually tracked item
            (its serial / VIN / IMEI), or per plain item. Items must already exist. Check the file first; posting saves every row or none.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <input ref={fileRef} type="file" accept={TABLE_ACCEPT} className="hidden" onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = "" }} />
            <Button variant="outline" size="sm" onClick={() => fileRef.current?.click()}><FileUp className="mr-1 h-4 w-4" />Choose file</Button>
            <Button variant="ghost" size="sm" onClick={downloadTemplate}><Download className="mr-1 h-4 w-4" />Template</Button>
            {fileName && <span className="self-center text-sm text-slate-600">{fileName}: {rows.length} row(s) read</span>}
          </div>
          {readError && <p className="text-sm text-red-700">{readError}</p>}
          {missing.length > 0 && <p className="text-sm text-red-700">Missing column(s): {missing.join(", ")}.</p>}
          {rowErrors.length > 0 && (
            <div className="rounded-md border border-red-200 bg-red-50 p-2 text-sm text-red-800">
              Fix these rows and choose the file again:
              <ul className="mt-1 list-disc pl-5">{rowErrors.slice(0, 20).map((r) => <li key={r.line}>Row {r.line}: {r.errors.join("; ")}</li>)}</ul>
              {rowErrors.length > 20 && <div>…and {rowErrors.length - 20} more.</div>}
            </div>
          )}
          {result && result.errors.length > 0 && (
            <div className="rounded-md border border-red-200 bg-red-50 p-2 text-sm text-red-800">
              Nothing was saved. Fix these and check again:
              <ul className="mt-1 list-disc pl-5">{result.errors.map((e, i) => <li key={i}>Row {e.rows ?? e.row}{e.productName ? ` (${e.productName})` : ""}: {e.message}</li>)}</ul>
            </div>
          )}
          {result && result.ok && result.items.length > 0 && (
            <Table>
              <TableHeader><TableRow><TableHead>Item</TableHead><TableHead>Tracked by</TableHead><TableHead className="text-right">Rows</TableHead><TableHead className="text-right">Quantity</TableHead><TableHead className="text-right">Value</TableHead></TableRow></TableHeader>
              <TableBody>
                {result.items.map((i) => (
                  <TableRow key={i.productId}>
                    <TableCell>{i.productName}</TableCell>
                    <TableCell className="text-xs">{i.method === "Serial" ? "Individual item" : i.method === "Batch" ? "Batch" : "Quantity"}</TableCell>
                    <TableCell className="text-right">{i.rows}</TableCell>
                    <TableCell className="text-right tabular-nums">{i.quantity}</TableCell>
                    <TableCell className="text-right tabular-nums">{gh(i.value)}</TableCell>
                  </TableRow>
                ))}
                <TableRow><TableCell colSpan={4} className="font-medium">Total opening value</TableCell><TableCell className="text-right font-semibold tabular-nums">{gh(result.value)}</TableCell></TableRow>
              </TableBody>
            </Table>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="outline" disabled={!canCheck || busy != null} onClick={() => run(true)}>
            {busy === "check" && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Check file
          </Button>
          <Button disabled={!canCheck || !result?.ok || busy != null} onClick={() => run(false)}>
            {busy === "post" && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Post opening inventory
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
