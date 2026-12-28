// Car dealership (553): the three printed papers of a car sale - Sales invoice / receipt, Sale
// agreement, Vehicle delivery / gate pass. Since Report 64 (22 Dec) they use the shared Generic
// paper design (paper.ts) and open in the print preview first; nothing prints until Print is pressed.
// The agreement is a plain template the dealer should have their lawyer check before relying on it.

import type { CarVehicle } from "@/lib/api/generic-cars"
import type { CarQuote } from "@/lib/api/generic-car-dealer"
import { CONDITIONS, GATE_PASS_DOCS, carTitle, labelOf, paidAtSale, round2 } from "./cars"
import { esc, kvTable, paperHeader, paperPage, parties, totalsBox, noteBlock, type PaperAccent, type PaperHead } from "./paper"
import { showPrintPreview, type PrintPreviewOptions } from "./print-preview"

import { companyToday, fmtBusinessDate } from "@/lib/regional/business-time"

function page(title: string, body: string, accent: PaperAccent = "car"): string {
  return paperPage(title, body, { accent })
}

/** Opens the paper in the print preview (it used to print straight away in a pop-up). */
export function printHtml(html: string, opts: Partial<Omit<PrintPreviewOptions, "html">> = {}) {
  const title = opts.title ?? (html.match(/<title>([^<]*)<\/title>/)?.[1] ?? "Print").replace(/&amp;/g, "&")
  showPrintPreview({ ...opts, title, html })
}

const day = (d?: string | null) => (d ? fmtBusinessDate(d) : "")

function header(business: string, title: string, ref: string, date: string, status?: PaperHead["status"]) {
  return paperHeader({ business, tagline: "Car dealership", title, facts: [["No.", ref], ["Date", day(date)]], status })
}

function carTable(c: CarVehicle) {
  return kvTable([
    ["Vehicle", carTitle(c)], ["Chassis no. (VIN)", c.vin], ["Registration no.", c.plateNo || "Not yet registered"],
    ["Condition", labelOf(CONDITIONS, c.condition)], ["Colour", c.exteriorColour], ["Engine", c.engineCc ? `${c.engineCc} cc ${c.fuelType ?? ""}` : c.fuelType],
    ["Gearbox", c.transmission], ["Mileage", c.mileage != null ? `${c.mileage.toLocaleString()} ${c.mileageUnit ?? "km"}` : ""], ["Stock no.", c.stockNumber],
  ], { pairs: true })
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

/** Tax added to the agreed price (0 when the price already includes it). */
const taxOnTop = (s: NonNullable<CarVehicle["sale"]>) => {
  const over = round2(s.saleTotal - (s.agreedPrice - s.discount))
  return over > 0.004 ? over : 0
}

export function invoiceHtml(c: CarVehicle, business: string, fmt: (n: number) => string, extras: PrintExtras = {}): string {
  const s = c.sale!
  const money: [string, number, boolean?][] = [
    ["Agreed price", s.agreedPrice], ...(s.discount > 0 ? [["Discount", -s.discount] as [string, number]] : []),
    ...(taxOnTop(s) > 0 ? [["Tax", taxOnTop(s)] as [string, number]] : []),
    ["Total", s.saleTotal, true], ...(!taxOnTop(s) && (s.taxAmount ?? 0) > 0 ? [["Tax included in the price", s.taxAmount!] as [string, number]] : []),
    ...((s.carsOnSale ?? 1) > 1 && s.wholeSaleTotal != null ? [[`Whole sale (${s.carsOnSale} cars)`, s.wholeSaleTotal] as [string, number]] : []), ...(s.tradeInValue > 0 ? [[`Trade-in${s.tradeInLabel ? ` (${s.tradeInLabel})` : ""}`, -s.tradeInValue] as [string, number]] : []),
    ["Paid to date (incl. trade-in)", s.amountPaid], ["Balance due", s.balance, true],
  ]
  const plan = s.paymentPlan === "Instalment" && s.instalments.length
    ? `<h2>Payment plan</h2><table class="grid"><tr><th>#</th><th>Due</th><th class="r">Amount</th></tr>${s.instalments.map((i) => `<tr><td>${i.dueNo}</td><td>${esc(day(i.dueDate))}</td><td class="r">${esc(fmt(i.amount))}</td></tr>`).join("")}</table>`
    : s.paymentPlan === "BankFinance" ? `<h2>Financing</h2><p>Balance financed by ${esc(s.bankName)}${s.bankFacilityRef ? `, facility ${esc(s.bankFacilityRef)}` : ""}.</p>` : ""
  const status = s.balance > 0 ? { text: `Balance due ${fmt(s.balance)}`, tone: "due" as const } : { text: "Paid in full", tone: "paid" as const }
  return page(`Invoice ${s.receiptNumber ?? ""}`, `${header(business, "Sales invoice / receipt", s.receiptNumber ?? String(s.genericSaleId), s.saleDate, status)}
    ${parties([{ label: "Sold to", html: buyerBlock(c) }, { label: "Vehicle", html: `<b>${esc(carTitle(c))}</b>${c.vin ? `<br>VIN ${esc(c.vin)}` : ""}${c.plateNo ? `<br>Reg. ${esc(c.plateNo)}` : ""}` }])}
    <h2>Vehicle details</h2>${carTable(c)}
    <h2>Amount</h2>${totalsBox(money.map(([k, v, b]) => [k, fmt(v), b ? (k === "Total" ? "grand" : "due") : undefined]))}
    ${plan}
    ${extras.warrantyText ? `<h2>Warranty</h2>${noteBlock(extras.warrantyText)}` : ""}
    <p class="muted" style="margin-top:16px">Registration / transfer at DVLA: ${s.registrationBy === "Buyer" ? "done by the buyer" : "handled by the dealer"}.</p>
    <div class="sign"><div>For ${esc(business)}</div><div>Buyer</div></div>`)
}

/** A quotation, before anything is sold: what the customer is offered and until when. */
export function quotationHtml(q: CarQuote, business: string, fmt: (n: number) => string): string {
  const cars = q.vehicles.map((v) => `<tr><td>${esc(v.vehicle)}<br><span class="muted">VIN ${esc(v.vin)} · ${esc(v.stockNumber)}</span></td><td class="r">${esc(fmt(v.price))}</td></tr>`).join("")
  return page(`Quotation ${q.quoteNumber}`, `${header(business, "Vehicle quotation", q.quoteNumber, q.quoteDate ?? companyToday(),
      q.expiryDate ? { text: q.expired ? `Expired ${day(q.expiryDate)}` : `Valid until ${day(q.expiryDate)}`, tone: q.expired ? "due" : "paid" } : undefined)}
    ${parties([{ label: "Prepared for", html: `<b>${esc(q.customerName ?? "Customer")}</b>` }])}
    <h2>Vehicles</h2><table class="grid"><tr><th>Vehicle</th><th class="r">Price</th></tr>${cars}</table>
    ${totalsBox([["Total", fmt(q.total), "grand"], ...((q.taxAmount ?? 0) > 0 ? [["Tax in the total", fmt(q.taxAmount!)] as [string, string]] : [])])}
    <p class="muted" style="margin-top:16px">This is a quotation, not a sale: the car is not held until a deposit is taken or the sale is confirmed.</p>
    <div class="sign"><div>For ${esc(business)}</div><div>Customer</div></div>`)
}

export function agreementHtml(c: CarVehicle, business: string, fmt: (n: number) => string, extras: PrintExtras = {}): string {
  const s = c.sale!
  const buyer = s.buyerType === "Company" ? `${s.companyName} (TIN ${s.companyTin ?? "—"}), represented by ${s.buyerName}` : `${s.buyerName}${s.buyerGhanaCard ? `, Ghana Card ${s.buyerGhanaCard}` : ""}`
  const pay = s.paymentPlan === "Full"
    ? `paid in full${s.tradeInValue > 0 ? `, including a trade-in valued at ${fmt(s.tradeInValue)}` : ""}`
    : s.paymentPlan === "BankFinance"
      ? `a down payment of ${fmt(paidAtSale(s))}${s.tradeInValue > 0 ? ` and a trade-in valued at ${fmt(s.tradeInValue)}` : ""}, with the balance of ${fmt((s.wholeSaleTotal ?? s.saleTotal) - paidAtSale(s) - s.tradeInValue)} paid by ${s.bankName}${s.bankFacilityRef ? ` under facility ${s.bankFacilityRef}` : ""}`
      : `a deposit of ${fmt(paidAtSale(s))}${s.tradeInValue > 0 ? ` and a trade-in valued at ${fmt(s.tradeInValue)}` : ""}, with the balance paid in ${s.instalments.length} instalments as scheduled below`
  const sched = s.paymentPlan === "Instalment" && s.instalments.length
    ? `<table class="grid"><tr><th>#</th><th>Due date</th><th class="r">Amount</th></tr>${s.instalments.map((i) => `<tr><td>${i.dueNo}</td><td>${esc(day(i.dueDate))}</td><td class="r">${esc(fmt(i.amount))}</td></tr>`).join("")}</table>` : ""
  return page("Sale agreement", `${header(business, "VEHICLE SALE AGREEMENT", s.receiptNumber ?? String(s.genericSaleId), s.saleDate)}
    <p>This agreement is made on ${esc(s.saleDate)} between <b>${esc(business)}</b> (the Seller) and <b>${esc(buyer)}</b> (the Buyer).</p>
    <h2>1. The vehicle</h2>${carTable(c)}
    <h2>2. Price and payment</h2><p>The price is <b>${esc(fmt(s.saleTotal))}</b>${(s.taxAmount ?? 0) > 0 ? ` including tax of ${esc(fmt(s.taxAmount!))}` : ""}${(s.carsOnSale ?? 1) > 1 && s.wholeSaleTotal != null ? ` (part of one sale of ${s.carsOnSale} cars for ${esc(fmt(s.wholeSaleTotal))})` : ""}${s.discount > 0 ? ` after a discount of ${esc(fmt(s.discount))}` : ""}, ${esc(pay)}.</p>${sched}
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
