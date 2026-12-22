// Auto repair garage (616): the three printed papers of a job, shown in the print preview first
// (same way as the car dealership's papers):
//   Job card    - the workshop copy: vehicle, intake, complaint, condition, work to do, signatures;
//   Estimate    - the quote the customer approves: services & labour, parts, totals, deposit;
//   Bill        - the invoice / receipt: plate, mileage, itemised work, discounts, tax, deposit,
//                 payments, balance, warranty and the garage's own note.

import type { GarageJob, GarageLine } from "@/lib/api/generic-garage"
import { printHtml } from "./car-print"
import { stageOf, vehicleTitle } from "./garage"
import { fmtBusinessDate } from "@/lib/regional/business-time"
import { esc, kvTable, noteBlock, paperHeader, paperPage, totalsBox, type PaperHead } from "./paper"

export { printHtml }

// Report 64 (22 Dec): the shared Generic paper design (paper.ts), teal like the garage pages.
const page = (title: string, body: string) => paperPage(title, body, { accent: "garage" })

function header(business: string, title: string, j: GarageJob, date: string, status?: PaperHead["status"]) {
  return paperHeader({ business, tagline: "Auto repair workshop", title,
    facts: [["Job no.", j.jobNumber], ["Date", fmtBusinessDate(date)], ["Plate no.", j.vehicle.plateNumber]], status })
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
  return kvTable(rows, { pairs: true })
}

function linesTable(lines: GarageLine[], fmt: (n: number) => string, withPrices: boolean) {
  const group = (title: string, ls: GarageLine[]) => ls.length === 0 ? "" : `<h2>${esc(title)}</h2><table class="grid items"><tr><th>Description</th>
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
  return totalsBox(rows.map(([k, v, b]) => [k, fmt(v), b ? (k === "Total" ? "grand" : "due") : undefined]))
}

export function jobCardHtml(j: GarageJob, business: string): string {
  return page(`Job card ${j.jobNumber}`, `${header(business, "Job card", j, j.checkinDate, { text: stageOf(j.status).label, tone: "info" })}
    ${vehicleBlock(j)}
    <h2>Check-in</h2><table class="grid kv">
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
  return page(`Estimate ${j.jobNumber}`, `${header(business, "Estimate", j, today)}
    ${vehicleBlock(j)}
    <h2>Complaint</h2><div>${esc(j.complaint)}</div>
    ${j.diagnosis ? `<h2>Diagnosis</h2><div>${esc(j.diagnosis)}</div>` : ""}
    ${linesTable(j.lines, fmt, true)}
    ${totalsTable(j, fmt, false)}
    ${j.totals.suggestedDeposit > 0 && !j.billedAt ? `<p>Deposit requested before work starts: <b>${esc(fmt(j.totals.suggestedDeposit))}</b></p>` : ""}
    <p class="muted" style="margin-top:14px">This is an estimate. Any extra work found during the repair is done only after you approve it.</p>
    <div class="sign"><div>Customer: I approve this estimate</div><div>Date</div><div>Service adviser</div></div>`)
}

export function billHtml(j: GarageJob, business: string, fmt: (n: number) => string, note?: string | null): string {
  const paid = j.totals.balance <= 0
  return page(`Bill ${j.jobNumber}`, `${header(business, paid ? "Invoice / receipt" : "Invoice", j, j.billedDate ?? j.checkinDate,
      paid ? { text: "Paid in full", tone: "paid" } : { text: `Balance due ${fmt(j.totals.balance)}`, tone: "due" })}
    ${vehicleBlock(j)}
    ${j.diagnosis ? `<h2>Work done for</h2><div>${esc(j.diagnosis)}</div>` : ""}
    ${linesTable(j.lines, fmt, true)}
    ${totalsTable(j, fmt, true)}
    ${j.warrantyUntil || j.warrantyKm ? `<p>Warranty on this work: ${esc([j.warrantyUntil ? `until ${fmtBusinessDate(j.warrantyUntil)}` : "", j.warrantyKm ? `or ${j.warrantyKm.toLocaleString()} km` : ""].filter(Boolean).join(" "))}, whichever comes first.</p>` : ""}
    ${j.nextServiceDate || j.nextServiceMileage ? `<p>Next service due: ${esc([j.nextServiceDate ? fmtBusinessDate(j.nextServiceDate) : "", j.nextServiceMileage ? `${j.nextServiceMileage.toLocaleString()} km` : ""].filter(Boolean).join(" or "))}.</p>` : ""}
    ${noteBlock(note)}
    <div class="sign"><div>Received by (customer)</div><div>For ${esc(business)}</div></div>`)
}
