// Auto repair garage (616): the three printed papers of a job, as plain HTML opened in a new
// window and printed (same way as the car dealership's papers):
//   Job card    - the workshop copy: vehicle, intake, complaint, condition, work to do, signatures;
//   Estimate    - the quote the customer approves: services & labour, parts, totals, deposit;
//   Bill        - the invoice / receipt: plate, mileage, itemised work, discounts, tax, deposit,
//                 payments, balance, warranty and the garage's own note.

import type { GarageJob, GarageLine } from "@/lib/api/generic-garage"
import { printHtml } from "./car-print"
import { stageOf, vehicleTitle } from "./garage"
import { fmtBusinessDate } from "@/lib/regional/business-time"

export { printHtml }

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!))

const STYLE = `
  body{font-family:Arial,Helvetica,sans-serif;color:#111;margin:28px;font-size:13px}
  h1{font-size:20px;margin:0}h2{font-size:14px;margin:16px 0 6px;border-bottom:1px solid #ccc;padding-bottom:3px}
  table{width:100%;border-collapse:collapse}td,th{padding:4px 6px;text-align:left;vertical-align:top}
  .grid td,.grid th{border:1px solid #ddd}.grid th{background:#f4f4f4}.r{text-align:right}.muted{color:#666}
  .big{font-size:15px;font-weight:bold}.head{display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:10px}
  .sign{display:flex;gap:40px;margin-top:44px}.sign div{flex:1;border-top:1px solid #333;padding-top:4px}
  .tot td{padding:3px 6px}.tot .b td{font-weight:bold;border-top:1px solid #333}
  @media print{body{margin:12mm}}
`

const page = (title: string, body: string) =>
  `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${STYLE}</style></head><body>${body}</body></html>`

function header(business: string, title: string, j: GarageJob, date: string) {
  return `<div class="head"><div><h1>${esc(business)}</h1><div class="muted">Auto repair workshop</div></div>
    <div class="r"><div class="big">${esc(title)}</div><div>Job no. ${esc(j.jobNumber)}</div><div>Date: ${esc(fmtBusinessDate(date))}</div></div></div>`
}

function vehicleBlock(j: GarageJob) {
  const v = j.vehicle
  const rows: [string, unknown][] = [
    ["Customer", [j.customerName, j.customerPhone].filter(Boolean).join(" · ")],
    ["Vehicle", `${vehicleTitle(v)} (${v.vehicleType === "Motorbike" ? "motorbike" : "car"})`],
    ["Plate no.", v.plateNumber], ["Chassis no. (VIN)", v.vin], ["Colour", v.colour],
    ["Mileage in", j.mileageIn != null ? `${j.mileageIn.toLocaleString()} km` : ""],
    ["Mileage out", j.mileageOut != null ? `${j.mileageOut.toLocaleString()} km` : ""],
  ]
  return `<table class="grid">${rows.filter(([, x]) => x).map(([k, x]) => `<tr><td style="width:30%">${esc(k)}</td><td>${esc(x)}</td></tr>`).join("")}</table>`
}

function linesTable(lines: GarageLine[], fmt: (n: number) => string, withPrices: boolean) {
  const group = (title: string, ls: GarageLine[]) => ls.length === 0 ? "" : `<h2>${esc(title)}</h2><table class="grid"><tr><th>Description</th>
    ${withPrices ? `<th class="r">Qty</th><th class="r">Price</th><th class="r">Amount</th>` : `<th class="r">Qty</th><th>Mechanic</th><th>Done</th>`}</tr>
    ${ls.map((l) => `<tr><td>${esc(l.description)}${l.lineType === "OwnerPart" ? " <i>(customer's own)</i>" : ""}${l.lineType === "Outside" ? " <i>(outside work)</i>" : ""}${!l.approved ? " <b>(awaiting approval)</b>" : ""}</td>
      ${withPrices
        ? `<td class="r">${esc(l.quantity)}</td><td class="r">${l.lineType === "OwnerPart" ? "—" : esc(fmt(l.unitPrice))}</td><td class="r">${l.lineType === "OwnerPart" ? "—" : esc(fmt(l.amount))}</td>`
        : `<td class="r">${esc(l.quantity)}</td><td>${esc(l.staffName ?? "")}</td><td>${l.done ? "✓" : ""}</td>`}</tr>`).join("")}</table>`
  return group("Services & labour", lines.filter((l) => l.lineType === "Labour" || l.lineType === "Outside"))
    + group("Parts", lines.filter((l) => l.lineType === "Part" || l.lineType === "OwnerPart"))
}

function totalsTable(j: GarageJob, fmt: (n: number) => string, receipt: boolean) {
  const t = j.totals
  const rows: [string, number, boolean?][] = [
    ["Services & labour", t.labour], ["Parts", t.parts],
  ]
  if (t.labourDiscount) rows.push(["Discount on labour", -t.labourDiscount])
  if (t.partsDiscount) rows.push(["Discount on parts", -t.partsDiscount])
  if (t.tax) rows.push([`Tax${t.taxPct ? ` (${t.taxPct}%)` : ""}`, t.tax])
  rows.push(["Total", t.total, true])
  if (receipt) {
    for (const p of j.payments) rows.push([`${p.kind === "Deposit" ? "Deposit" : "Paid"} ${fmtBusinessDate(p.date)} (${p.method ?? ""})`, -p.amount])
    rows.push(["Balance", t.balance, true])
  } else if (t.deposits) {
    rows.push(["Deposit received", -t.deposits])
  }
  return `<table class="tot" style="width:55%;margin-left:auto;margin-top:10px">${rows.map(([k, v, b]) =>
    `<tr class="${b ? "b" : ""}"><td>${esc(k)}</td><td class="r">${esc(fmt(v))}</td></tr>`).join("")}</table>`
}

export function jobCardHtml(j: GarageJob, business: string): string {
  return page(`Job card ${j.jobNumber}`, `${header(business, "JOB CARD", j, j.checkinDate)}
    ${vehicleBlock(j)}
    <h2>Check-in</h2><table class="grid">
      <tr><td style="width:30%">Customer's complaint</td><td>${esc(j.complaint)}</td></tr>
      <tr><td>Fuel level</td><td>${esc(j.fuelLevel ?? "")}</td></tr>
      <tr><td>Condition seen</td><td>${esc(j.conditionNotes ?? "")}</td></tr>
      <tr><td>Items left in the vehicle</td><td>${esc(j.itemsLeft ?? "")}</td></tr>
      <tr><td>Promised for</td><td>${esc(j.promisedDate ? fmtBusinessDate(j.promisedDate) : "")}</td></tr>
      <tr><td>Stage</td><td>${esc(stageOf(j.status).label)}</td></tr>
      ${j.comebackOfJobNumber ? `<tr><td>Comeback of</td><td>${esc(j.comebackOfJobNumber)}${j.isWarranty ? " (warranty)" : ""}</td></tr>` : ""}
    </table>
    <h2>Diagnosis</h2><div style="min-height:40px">${esc(j.diagnosis ?? "")}</div>
    ${linesTable(j.lines, String, false)}
    <div class="sign"><div>Customer (vehicle left in this condition)</div><div>Service adviser</div><div>Mechanic</div></div>`)
}

export function estimateHtml(j: GarageJob, business: string, fmt: (n: number) => string, today: string): string {
  return page(`Estimate ${j.jobNumber}`, `${header(business, "ESTIMATE", j, today)}
    ${vehicleBlock(j)}
    <h2>Complaint</h2><div>${esc(j.complaint)}</div>
    ${j.diagnosis ? `<h2>Diagnosis</h2><div>${esc(j.diagnosis)}</div>` : ""}
    ${linesTable(j.lines, fmt, true)}
    ${totalsTable(j, fmt, false)}
    ${j.totals.suggestedDeposit > 0 && !j.billedAt ? `<p>Deposit requested before work starts: <b>${esc(fmt(j.totals.suggestedDeposit))}</b></p>` : ""}
    <p class="muted">This is an estimate. Any extra work found during the repair is done only after you approve it.</p>
    <div class="sign"><div>Customer: I approve this estimate</div><div>Date</div><div>Service adviser</div></div>`)
}

export function billHtml(j: GarageJob, business: string, fmt: (n: number) => string, note?: string | null): string {
  const paid = j.totals.balance <= 0
  return page(`Bill ${j.jobNumber}`, `${header(business, paid ? "INVOICE / RECEIPT" : "INVOICE", j, j.billedDate ?? j.checkinDate)}
    ${vehicleBlock(j)}
    ${j.diagnosis ? `<h2>Work done for</h2><div>${esc(j.diagnosis)}</div>` : ""}
    ${linesTable(j.lines, fmt, true)}
    ${totalsTable(j, fmt, true)}
    ${j.warrantyUntil || j.warrantyKm ? `<p>Warranty on this work: ${esc([j.warrantyUntil ? `until ${fmtBusinessDate(j.warrantyUntil)}` : "", j.warrantyKm ? `or ${j.warrantyKm.toLocaleString()} km` : ""].filter(Boolean).join(" "))}, whichever comes first.</p>` : ""}
    ${j.nextServiceDate || j.nextServiceMileage ? `<p>Next service due: ${esc([j.nextServiceDate ? fmtBusinessDate(j.nextServiceDate) : "", j.nextServiceMileage ? `${j.nextServiceMileage.toLocaleString()} km` : ""].filter(Boolean).join(" or "))}.</p>` : ""}
    ${note ? `<p>${esc(note)}</p>` : ""}
    <div class="sign"><div>Received by (customer)</div><div>For ${esc(business)}</div></div>`)
}
