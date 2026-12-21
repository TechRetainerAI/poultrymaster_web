// 710: read an uploaded spreadsheet (CSV / TSV / Excel .xlsx) into rows of text cells,
// first row = headers. Dates in Excel cells come back as YYYY-MM-DD.
import { parseCsv } from "./tracking"

export const TABLE_ACCEPT = ".csv,.tsv,.txt,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`

export async function readTable(file: File): Promise<string[][]> {
  const name = file.name.toLowerCase()
  if (name.endsWith(".xls")) throw new Error("Old .xls files cannot be read. Save the sheet as .xlsx or CSV and try again.")
  if (name.endsWith(".xlsx")) {
    const { default: readXlsxFile } = await import("read-excel-file")
    const rows = await readXlsxFile(file)
    return rows
      .map((r) => r.map((c) => (c == null ? "" : c instanceof Date ? iso(c) : String(c).trim())))
      .filter((r) => r.some((c) => c !== ""))
  }
  return parseCsv(await file.text())
}
