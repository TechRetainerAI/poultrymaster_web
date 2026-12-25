// Report 64: the shared Generic paper design. Checks that every module's paper builds, escapes what
// people type, shows the right status pill, and that the till roll / A4 switch works.
// SHOTS=<dir> also writes each paper to <dir>/<name>.html (used for screenshots).

import { describe, expect, it } from "vitest"
import { writeFileSync } from "node:fs"
import { join } from "node:path"
import { esc, paperPage, PAPER_ACCENTS } from "./paper"
import { agreementHtml, gatePassHtml, invoiceHtml } from "./car-print"
import { billHtml, estimateHtml, jobCardHtml } from "./garage-print"
import { cleaningJobHtml } from "./cleaning-print"
import { fashionReceiptHtml, fashionTicketHtml } from "./fashion-print"
import { tillReceiptHtml } from "./till-print"

const fmt = (n: number) => `GH₵ ${n.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

const car: any = {
  make: "Toyota", model: "Corolla", year: 2019, trim: "LE", vin: "2T1BURHE0KC123456", plateNo: "GR 1234-19",
  condition: "HomeUsed", exteriorColour: "Silver", engineCc: 1800, fuelType: "Petrol", transmission: "Automatic",
  mileage: 48210, mileageUnit: "km", stockNumber: "CAR-0007", keyCount: 2, icumsRef: "ICU-55821",
  sale: {
    genericSaleId: 81, receiptNumber: "INV-0081", saleDate: "2026-12-20", buyerType: "Individual", buyerName: "Kwame <b>Mensah</b>",
    buyerGhanaCard: "GHA-712345678-9", buyerPhone: "024 555 0101", buyerEmail: "kwame@example.com", buyerAddress: "East Legon, Accra",
    agreedPrice: 185000, discount: 5000, saleTotal: 180000, tradeInValue: 40000, tradeInLabel: "Honda Fit 2012",
    amountPaid: 150000, balance: 30000, paymentPlan: "Instalment", deposit: 70000, registrationBy: "Dealer", notes: null,
    instalments: [{ dueNo: 1, dueDate: "2027-01-20", amount: 15000 }, { dueNo: 2, dueDate: "2027-02-20", amount: 15000 }],
    deliveredDate: "2026-12-21", receivedBy: "Kwame Mensah",
    gatePass: { keys: 2, fuelLevel: "1/2", mileageOut: 48215, spareTyre: true, jackAndTools: true, triangle: true, fireExtinguisher: false, manual: true, documents: [], remarks: "Small scratch on rear bumper noted." },
  },
}

const garageJob: any = {
  jobNumber: "JOB-0042", checkinDate: "2026-12-18", billedDate: "2026-12-21", billedAt: "2026-12-21", status: "Ready",
  customerName: "Ama Owusu", customerPhone: "020 111 2222", complaint: "Brakes squeal; engine light on.", fuelLevel: "1/4",
  conditionNotes: "Dent on left door", itemsLeft: "Phone charger", promisedDate: "2026-12-22", diagnosis: "Worn front pads; faulty O2 sensor.",
  mileageIn: 120450, mileageOut: 120462, warrantyUntil: "2027-03-21", warrantyKm: 5000, nextServiceDate: "2027-06-21", nextServiceMileage: 125000,
  vehicle: { make: "Nissan", model: "Almera", year: 2015, vehicleType: "Car", plateNumber: "AS 902-15", vin: "3N1CN7AP0FL800001", colour: "Blue" },
  lines: [
    { description: "Replace front brake pads", lineType: "Labour", quantity: 1, unitPrice: 250, amount: 250, approved: true, done: true, staffName: "Yaw" },
    { description: "Front brake pads (set)", lineType: "Part", quantity: 1, unitPrice: 420, amount: 420, approved: true, done: true },
    { description: "O2 sensor", lineType: "Part", quantity: 1, unitPrice: 610, amount: 610, approved: false, done: false },
  ],
  totals: { labour: 250, parts: 1030, labourDiscount: 0, partsDiscount: 30, tax: 0, taxPct: 0, total: 1250, deposits: 300, balance: 450, suggestedDeposit: 0 },
  payments: [{ kind: "Deposit", date: "2026-12-18", method: "MoMo", amount: 300 }, { kind: "Payment", date: "2026-12-21", method: "Cash", amount: 500 }],
}

const cleanJob: any = {
  jobNumber: "CLN-0019", status: "Completed", scheduledDate: "2026-12-19", startTime: "09:00", endTime: "13:30",
  customerName: "Blue Ridge Offices", customerPhone: "030 222 3333", siteName: "Head office", address: "12 Liberation Rd, Accra", landmark: "Opposite the mall",
  subscriptionNumber: "SUB-004", recleanOfJobId: null, recleanOfJobNumber: null, billed: true, receiptNumber: "RCP-0310", completionNote: "All floors done; windows on 2nd floor next visit.",
  crew: [{ name: "Efua", isLead: true }, { name: "Kofi", isLead: false }],
  lines: [
    { description: "Office deep clean", quantity: 1, unitPrice: 1200, amount: 1200, covered: true, isExtra: false },
    { description: "Carpet shampoo", quantity: 3, unitPrice: 150, amount: 450, covered: false, isExtra: true },
  ],
  totals: { subtotal: 450, covered: 1200, discount: 0, tax: 0, taxPct: 0, total: 450, paid: 450, balance: 0 },
  payments: [{ kind: "Payment", date: "2026-12-19", method: "Cash", amount: 450 }],
}

const fashionOrder: any = {
  orderNumber: "FSH-0007", kind: "Combo", stage: "Sewing", orderDate: "2026-12-15", fittingDate: "2026-12-22", pickupDate: "2026-12-28",
  customerName: "Akosua Darko", customerPhone: "054 777 8888", staffName: "Auntie Esi", styleName: "Kaba and slit",
  styleNotes: "Puff sleeves, peplum, back zip.", ownFabric: null, photoUrl: null,
  measurement: { unit: "in", measures: { Bust: 36, Waist: 29, Hip: 40, "Kaba length": 22 }, takenOn: "2026-12-15", takenBy: "Esi", notes: "Prefers loose fit." },
  lines: [
    { lineType: "Fabric", description: "Kente, gold weave", quantity: 6, unit: "Yard", unitPrice: 120, amount: 720, isExtra: false },
    { lineType: "Service", description: "Kaba and slit sewing", quantity: 1, unit: null, unitPrice: 450, amount: 450, isExtra: false },
    { lineType: "Trim", description: "Gold zip", quantity: 1, unit: null, unitPrice: 30, amount: 30, isExtra: true },
  ],
  totals: { total: 1200, tax: 0, discount: 0, paid: 600, balance: 600, bills: 2 },
  bills: [{ receiptNumber: "RCP-0401" }, { receiptNumber: "RCP-0415" }],
  payments: [{ kind: "Deposit", date: "2026-12-15", method: "MoMo", amount: 600 }],
}

const till = {
  receiptNumber: "POS-1001", date: "2026-12-22", customer: "Walk-in", paymentMethod: "Cash",
  lines: [
    { name: "Paracetamol 500mg", qty: 2, unit: "strip", price: 12, total: 24, directions: "2 tablets 3 times a day after food" },
    { name: "ORS sachet", qty: 5, unit: "sachet", price: 3, total: 15 },
  ],
  total: 39, received: 50, change: 11,
}

const papers: Record<string, string> = {
  "car-invoice": invoiceHtml(car, "Accra Auto Hub", fmt, { warrantyText: "3 months engine and gearbox warranty." }),
  "car-agreement": agreementHtml(car, "Accra Auto Hub", fmt),
  "car-gatepass": gatePassHtml(car, "Accra Auto Hub"),
  "garage-jobcard": jobCardHtml(garageJob, "Kumasi Fix Garage"),
  "garage-estimate": estimateHtml(garageJob, "Kumasi Fix Garage", fmt, "2026-12-18"),
  "garage-bill": billHtml(garageJob, "Kumasi Fix Garage", fmt, "Thank you. Bring the car back if the brakes squeal again."),
  "cleaning-invoice": cleaningJobHtml(cleanJob, "Sparkle Clean Ltd", fmt),
  "fashion-ticket": fashionTicketHtml(fashionOrder, "Esi Couture"),
  "fashion-receipt": fashionReceiptHtml(fashionOrder, "Esi Couture", fmt, "Collect within 30 days."),
  "pharmacy-receipt": tillReceiptHtml({ ...till, notes: ["Prescription #12 recorded."] }, "Good Health Pharmacy", fmt, { accent: "pharmacy", tagline: "Pharmacy" }),
  "clothing-receipt": tillReceiptHtml({ ...till, lines: [{ name: "Slim jeans, 32, blue", qty: 1, price: 180, total: 180 }, { name: "T-shirt, M, white", qty: 2, price: 60, total: 120 }],
    discount: 20, discountLabel: "Bundle discount", total: 280, received: 300, change: 20 }, "Trendy Wear", fmt, { accent: "clothing", tagline: "Clothing & shoes" }),
}

if (process.env.SHOTS) for (const [name, html] of Object.entries(papers)) writeFileSync(join(process.env.SHOTS, `${name}.html`), html)

describe("Generic papers (Report 64)", () => {
  it("every paper builds as a full HTML document with its module colour", () => {
    const accent: Record<string, string> = { car: PAPER_ACCENTS.car, garage: PAPER_ACCENTS.garage, cleaning: PAPER_ACCENTS.cleaning,
      fashion: PAPER_ACCENTS.fashion, pharmacy: PAPER_ACCENTS.pharmacy, clothing: PAPER_ACCENTS.clothing }
    for (const [name, html] of Object.entries(papers)) {
      expect(html.startsWith("<!DOCTYPE html>"), name).toBe(true)
      expect(html, name).toContain(`--accent:${accent[name.split("-")[0]]}`)
    }
  })

  it("escapes what people type", () => {
    expect(papers["car-invoice"]).toContain("Kwame &lt;b&gt;Mensah&lt;/b&gt;")
    expect(papers["car-invoice"]).not.toContain("Kwame <b>Mensah</b>")
    expect(esc(`<script>"x"&'y'`)).toBe("&lt;script&gt;&quot;x&quot;&amp;&#39;y&#39;")
  })

  it("shows paid / balance due on the money papers", () => {
    expect(papers["car-invoice"]).toContain("Balance due GH₵ 30,000.00")
    expect(papers["garage-bill"]).toContain("Balance due GH₵ 450.00")
    expect(papers["cleaning-invoice"]).toContain("Paid in full")
    expect(papers["fashion-receipt"]).toContain("Balance due GH₵ 600.00")
    expect(papers["clothing-receipt"]).toContain("Bundle discount")
    // cleaning: the contract's share is shown, not taken off again (subtotal = charged services)
    expect(papers["cleaning-invoice"]).toContain("Paid by the contract (not charged)")
    expect(papers["cleaning-invoice"]).toContain("Charged services</td><td class=\"r\">GH₵ 450.00")
  })

  it("tills open on the till roll, invoices on A4", () => {
    expect(papers["pharmacy-receipt"]).toContain(`<html class="receipt">`)
    expect(papers["garage-bill"]).toContain(`<html class="a4">`)
    expect(paperPage("x", "", { accent: "car", size: "receipt" })).toContain(`class="receipt"`)
  })
})
