// Car dealership (553): the three printed papers of a car sale, as plain HTML opened in a new
// window and printed - Sales invoice / receipt, Sale agreement, Vehicle delivery / gate pass.
// The agreement is a plain template the dealer should have their lawyer check before relying on it.

import type { CarVehicle } from "@/lib/api/generic-cars"
import { CONDITIONS, GATE_PASS_DOCS, carTitle, labelOf } from "./cars"

import { companyToday } from "@/lib/regional/business-time"
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!))

const STYLE = `
  body{font-family:Arial,Helvetica,sans-serif;color:#111;margin:32px;font-size:13px}
  h1{font-size:20px;margin:0}h2{font-size:14px;margin:18px 0 6px;border-bottom:1px solid #ccc;padding-bottom:3px}
  table{width:100%;border-collapse:collapse}td,th{padding:4px 6px;text-align:left;vertical-align:top}
  .grid td{border:1px solid #ddd}.r{text-align:right}.muted{color:#666}.big{font-size:15px;font-weight:bold}
  .head{display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:12px}
  .sign{display:flex;gap:40px;margin-top:48px}.sign div{flex:1;border-top:1px solid #333;padding-top:4px}
  .box{display:inline-block;width:12px;height:12px;border:1px solid #333;margin-right:6px;vertical-align:middle;text-align:center;line-height:12px;font-size:11px}
  @media print{body{margin:12mm}}
`

function page(title: string, body: string): string {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${STYLE}</style></head><body>${body}</body></html>`
}

export function printHtml(html: string) {
  const w = window.open("", "_blank", "width=900,height=1000")
  if (!w) { alert("Allow pop-ups for this site to print."); return }
  w.document.open(); w.document.write(html); w.document.close()
  w.focus(); setTimeout(() => w.print(), 300)
}

function header(business: string, title: string, ref: string, date: string) {
  return `<div class="head"><div><h1>${esc(business)}</h1><div class="muted">Car dealership</div></div>
    <div class="r"><div class="big">${esc(title)}</div><div>No. ${esc(ref)}</div><div>Date: ${esc(date)}</div></div></div>`
}

function carTable(c: CarVehicle) {
  const rows: [string, unknown][] = [
    ["Vehicle", carTitle(c)], ["Chassis no. (VIN)", c.vin], ["Registration no.", c.plateNo || "Not yet registered"],
    ["Condition", labelOf(CONDITIONS, c.condition)], ["Colour", c.exteriorColour], ["Engine", c.engineCc ? `${c.engineCc} cc ${c.fuelType ?? ""}` : c.fuelType],
    ["Gearbox", c.transmission], ["Mileage", c.mileage != null ? `${c.mileage.toLocaleString()} ${c.mileageUnit ?? "km"}` : ""], ["Stock no.", c.stockNumber],
  ]
  return `<table class="grid">${rows.filter(([, v]) => v).map(([k, v]) => `<tr><td style="width:35%">${esc(k)}</td><td>${esc(v)}</td></tr>`).join("")}</table>`
}

function buyerBlock(c: CarVehicle) {
  const s = c.sale!
  const lines = s.buyerType === "Company"
    ? [s.companyName, s.companyTin ? `TIN ${s.companyTin}` : "", s.companyRegNo ? `Reg. ${s.companyRegNo}` : "", `Contact: ${s.buyerName}`]
    : [s.buyerName, s.buyerGhanaCard ? `Ghana Card ${s.buyerGhanaCard}` : ""]
  return [...lines, s.buyerPhone, s.buyerEmail, s.buyerAddress].filter(Boolean).map(esc).join("<br>")
}

/** 554: the dealer's warranty words (invoice) and extra agreement terms, from Dealership settings. */
export interface PrintExtras { warrantyText?: string | null; agreementTerms?: string | null }

export function invoiceHtml(c: CarVehicle, business: string, fmt: (n: number) => string, extras: PrintExtras = {}): string {
  const s = c.sale!
  const money: [string, number, boolean?][] = [
    ["Agreed price", s.agreedPrice], ...(s.discount > 0 ? [["Discount", -s.discount] as [string, number]] : []),
    ["Total", s.saleTotal, true], ...(s.tradeInValue > 0 ? [[`Trade-in${s.tradeInLabel ? ` (${s.tradeInLabel})` : ""}`, -s.tradeInValue] as [string, number]] : []),
    ["Paid to date (incl. trade-in)", s.amountPaid], ["Balance due", s.balance, true],
  ]
  const plan = s.paymentPlan === "Instalment" && s.instalments.length
    ? `<h2>Payment plan</h2><table class="grid"><tr><th>#</th><th>Due</th><th class="r">Amount</th></tr>${s.instalments.map((i) => `<tr><td>${i.dueNo}</td><td>${esc(i.dueDate)}</td><td class="r">${esc(fmt(i.amount))}</td></tr>`).join("")}</table>`
    : s.paymentPlan === "BankFinance" ? `<h2>Financing</h2><p>Balance financed by ${esc(s.bankName)}${s.bankFacilityRef ? `, facility ${esc(s.bankFacilityRef)}` : ""}.</p>` : ""
  return page(`Invoice ${s.receiptNumber ?? ""}`, `${header(business, "SALES INVOICE / RECEIPT", s.receiptNumber ?? String(s.genericSaleId), s.saleDate)}
    <table><tr><td style="width:50%"><b>Sold to</b><br>${buyerBlock(c)}</td><td></td></tr></table>
    <h2>Vehicle</h2>${carTable(c)}
    <h2>Amount</h2><table class="grid">${money.map(([k, v, b]) => `<tr><td>${esc(k)}</td><td class="r ${b ? "big" : ""}">${esc(fmt(v))}</td></tr>`).join("")}</table>
    ${plan}
    ${extras.warrantyText ? `<h2>Warranty</h2><p>${esc(extras.warrantyText)}</p>` : ""}
    <p class="muted" style="margin-top:16px">Registration / transfer at DVLA: ${s.registrationBy === "Buyer" ? "done by the buyer" : "handled by the dealer"}.</p>
    <div class="sign"><div>For ${esc(business)}</div><div>Buyer</div></div>`)
}

export function agreementHtml(c: CarVehicle, business: string, fmt: (n: number) => string, extras: PrintExtras = {}): string {
  const s = c.sale!
  const buyer = s.buyerType === "Company" ? `${s.companyName} (TIN ${s.companyTin ?? "—"}), represented by ${s.buyerName}` : `${s.buyerName}${s.buyerGhanaCard ? `, Ghana Card ${s.buyerGhanaCard}` : ""}`
  const pay = s.paymentPlan === "Full"
    ? `paid in full${s.tradeInValue > 0 ? `, including a trade-in valued at ${fmt(s.tradeInValue)}` : ""}`
    : s.paymentPlan === "BankFinance"
      ? `a down payment of ${fmt(s.deposit)}${s.tradeInValue > 0 ? ` and a trade-in valued at ${fmt(s.tradeInValue)}` : ""}, with the balance of ${fmt(s.saleTotal - s.deposit - s.tradeInValue)} paid by ${s.bankName}${s.bankFacilityRef ? ` under facility ${s.bankFacilityRef}` : ""}`
      : `a deposit of ${fmt(s.deposit)}${s.tradeInValue > 0 ? ` and a trade-in valued at ${fmt(s.tradeInValue)}` : ""}, with the balance paid in ${s.instalments.length} instalments as scheduled below`
  const sched = s.paymentPlan === "Instalment" && s.instalments.length
    ? `<table class="grid"><tr><th>#</th><th>Due date</th><th class="r">Amount</th></tr>${s.instalments.map((i) => `<tr><td>${i.dueNo}</td><td>${esc(i.dueDate)}</td><td class="r">${esc(fmt(i.amount))}</td></tr>`).join("")}</table>` : ""
  return page("Sale agreement", `${header(business, "VEHICLE SALE AGREEMENT", s.receiptNumber ?? String(s.genericSaleId), s.saleDate)}
    <p>This agreement is made on ${esc(s.saleDate)} between <b>${esc(business)}</b> (the Seller) and <b>${esc(buyer)}</b> (the Buyer).</p>
    <h2>1. The vehicle</h2>${carTable(c)}
    <h2>2. Price and payment</h2><p>The price is <b>${esc(fmt(s.saleTotal))}</b>${s.discount > 0 ? ` after a discount of ${esc(fmt(s.discount))}` : ""}, ${esc(pay)}.</p>${sched}
    <h2>3. Ownership</h2><p>Ownership passes to the Buyer when the price is paid in full. Until then the vehicle remains the property of the Seller${s.paymentPlan === "BankFinance" ? " or the financing bank, as agreed with the bank" : ""}.</p>
    <h2>4. Condition</h2><p>The Buyer has inspected the vehicle and accepts it in its present condition${c.condition === "BrandNew" ? ", subject to the manufacturer's warranty" : ""}. The recorded mileage is ${c.mileage != null ? esc(`${c.mileage.toLocaleString()} ${c.mileageUnit ?? "km"}`) : "as shown on the odometer"}.</p>
    <h2>5. Registration</h2><p>${s.registrationBy === "Buyer" ? "The Buyer will register the vehicle / complete the change of ownership at the DVLA. The Seller will hand over every document needed." : "The Seller will complete the first registration / change of ownership at the DVLA in the Buyer's name."}</p>
    <h2>6. Duties</h2><p>The Seller confirms that customs duty on the vehicle has been paid${c.icumsRef ? ` (declaration ${esc(c.icumsRef)})` : ""} and that, to the Seller's knowledge, the vehicle is free of any loan, lien or claim.</p>
    ${s.notes || extras.agreementTerms ? `<h2>7. Other terms</h2>${extras.agreementTerms ? `<p>${esc(extras.agreementTerms)}</p>` : ""}${s.notes ? `<p>${esc(s.notes)}</p>` : ""}` : ""}
    <div class="sign"><div>Seller: ${esc(business)}</div><div>Buyer: ${esc(s.buyerName)}</div><div>Witness</div></div>`)
}

export function gatePassHtml(c: CarVehicle, business: string): string {
  const s = c.sale!
  const g = s.gatePass ?? {}
  const tick = (b?: boolean) => `<span class="box">${b ? "✓" : ""}</span>`
  const docs = GATE_PASS_DOCS.map((d) => `<div>${tick(g.documents?.includes(d))}${esc(d)}</div>`).join("")
  return page("Gate pass", `${header(business, "VEHICLE DELIVERY / GATE PASS", s.receiptNumber ?? String(s.genericSaleId), s.deliveredDate ?? companyToday())}
    <p>Released to: <b>${esc(s.receivedBy || s.buyerName)}</b>${s.buyerPhone ? ` · ${esc(s.buyerPhone)}` : ""}</p>
    <h2>Vehicle</h2>${carTable(c)}
    <h2>Handed over</h2>
    <div>Keys: <b>${esc(g.keys ?? c.keyCount ?? "")}</b> &nbsp; Fuel: <b>${esc(g.fuelLevel ?? "")}</b> &nbsp; Mileage out: <b>${esc(g.mileageOut ?? "")}</b></div>
    <div style="margin-top:6px">${tick(g.spareTyre)}Spare tyre ${tick(g.jackAndTools)}Jack &amp; tools ${tick(g.triangle)}Warning triangle ${tick(g.fireExtinguisher)}Fire extinguisher ${tick(g.manual)}Owner's manual</div>
    <h2>Documents</h2><div style="columns:2">${docs}</div>
    ${g.remarks ? `<h2>Remarks</h2><p>${esc(g.remarks)}</p>` : ""}
    <p class="muted" style="margin-top:16px">Balance outstanding at release: ${s.balance > 0 ? "YES" : "None"}.</p>
    <div class="sign"><div>Released by (${esc(business)})</div><div>Received by</div><div>Security / gate</div></div>`)
}
