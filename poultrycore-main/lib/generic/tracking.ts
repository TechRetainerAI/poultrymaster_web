// 704: pure helpers for batch / serial entry (purchase lines, opening stock, imports).
// The database repeats every check; these only make the form honest while typing.

/** A batch row on a purchase / opening-stock line. Quantities are in the item's stock unit. */
export interface BatchEntry {
  batchId?: number | null
  lotNumber?: string | null
  manufacturer?: string | null
  mfgDate?: string | null
  expiryDate?: string | null
  quantity: number
}

/** One physical item on a purchase / opening-stock line. */
export interface UnitEntry {
  unitId?: number | null
  identifier: string
  identifiers?: Record<string, string>
  /** this item's own price (optional); the line's stock value is shared out in proportion */
  cost?: number | null
  condition?: string | null
  notes?: string | null
  internalRef?: string | null
}

export type TrackingEntry = BatchEntry | UnitEntry

/** Same rule as fngenericinventory_norm: no whitespace, upper case. */
export const normId = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, "").toUpperCase()

export const isUnitEntry = (e: TrackingEntry): e is UnitEntry => typeof (e as UnitEntry).identifier === "string"

/** Batch rows' total quantity. */
export const batchTotal = (rows: BatchEntry[] | null | undefined) =>
  (rows ?? []).reduce((s, r) => s + (Number(r.quantity) || 0), 0)

/** How much of a line is entered: batches by quantity, serial items by count. */
export function trackingProgress(method: "Batch" | "Serial", rows: TrackingEntry[] | null | undefined, required: number) {
  const entered = method === "Serial"
    ? (rows ?? []).filter((r) => isUnitEntry(r) && r.identifier.trim() !== "").length
    : batchTotal(rows as BatchEntry[])
  const done = Math.abs(entered - required) < 0.0005
  return { entered, required, done, over: entered - required > 0.0005 }
}

/** Identifiers entered more than once (after normalising), mapped to the row indexes that hold them. */
export function duplicateIdentifiers(values: string[]): Map<string, number[]> {
  const seen = new Map<string, number[]>()
  values.forEach((v, i) => {
    const n = normId(v)
    if (!n) return
    seen.set(n, [...(seen.get(n) ?? []), i])
  })
  return new Map([...seen].filter(([, ix]) => ix.length > 1))
}

/**
 * Share a total over weights, rounded to `dp` decimals, the last share taking the
 * remainder so the parts add up to the total exactly (mirrors fngenericpurchase_linetracking).
 */
export function spreadCost(total: number, weights: number[], dp = 4): number[] {
  if (weights.length === 0) return []
  const f = 10 ** dp
  const sum = weights.reduce((s, w) => s + w, 0)
  const out: number[] = []
  let left = Math.round(total * f)
  weights.forEach((w, i) => {
    if (i === weights.length - 1) { out.push(left / f); return }
    const part = sum > 0 ? Math.round((total * w / sum) * f) : Math.round((total / weights.length) * f)
    out.push(part / f)
    left -= part
  })
  return out
}

/** Minimal RFC 4180 CSV: quotes, doubled quotes, commas / newlines inside quotes, CRLF. Also reads tab-separated text. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, "")
  const firstLine = src.split(/\r?\n/, 1)[0] ?? ""
  const sep = firstLine.includes("\t") && !firstLine.includes(",") ? "\t" : ","
  const rows: string[][] = []
  let row: string[] = []
  let cell = ""
  let q = false
  for (let i = 0; i < src.length; i++) {
    const c = src[i]
    if (q) {
      if (c === '"') {
        if (src[i + 1] === '"') { cell += '"'; i++ } else q = false
      } else cell += c
      continue
    }
    if (c === '"' && cell === "") { q = true; continue }
    if (c === sep) { row.push(cell); cell = ""; continue }
    if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++
      row.push(cell); rows.push(row); row = []; cell = ""
      continue
    }
    cell += c
  }
  if (cell !== "" || row.length > 0) { row.push(cell); rows.push(row) }
  return rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some((c) => c !== ""))
}

export interface ImportColumn<K extends string> { key: K; label: string; aliases: string[]; required?: boolean }
export interface ImportRow<K extends string> { line: number; values: Partial<Record<K, string>>; errors: string[] }

/**
 * Map a CSV with a header row onto known columns (by name or alias, any case / spacing).
 * Returns the mapped rows, plus which columns were found and which required ones are missing.
 */
export function mapImport<K extends string>(table: string[][], columns: ImportColumn<K>[]) {
  const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "")
  const head = (table[0] ?? []).map(key)
  const index = new Map<K, number>()
  for (const col of columns) {
    const names = [col.key, col.label, ...col.aliases].map(key)
    const at = head.findIndex((h) => names.includes(h))
    if (at >= 0) index.set(col.key, at)
  }
  const missing = columns.filter((c) => c.required && !index.has(c.key)).map((c) => c.label)
  const rows: ImportRow<K>[] = table.slice(1).map((cells, i) => {
    const values: Partial<Record<K, string>> = {}
    index.forEach((at, k) => { const v = cells[at]; if (v != null && v !== "") values[k] = v })
    const errors = columns.filter((c) => c.required && !values[c.key]).map((c) => `${c.label} is empty`)
    return { line: i + 2, values, errors }
  })
  return { rows, found: [...index.keys()], missing }
}

/** A date typed or imported as 2027-01-31, 31/01/2027 or 31-01-2027; null when it cannot be read. */
export function parseDateLoose(s: string | null | undefined): string | null {
  const t = (s ?? "").trim()
  if (!t) return null
  let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/)
  let y: number, mo: number, d: number
  if (m) { y = +m[1]; mo = +m[2]; d = +m[3] } else {
    m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/)
    if (!m) return null
    d = +m[1]; mo = +m[2]; y = +m[3]
  }
  const dt = new Date(Date.UTC(y, mo - 1, d))
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`
}

/** A number typed or imported with thousands separators or a currency sign; null when it cannot be read. */
export function parseAmount(s: string | null | undefined): number | null {
  const t = (s ?? "").replace(/[^\d.\-]/g, "")
  if (!t) return null
  const n = Number(t)
  return Number.isFinite(n) ? n : null
}
