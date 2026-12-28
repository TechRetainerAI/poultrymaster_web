// Phase B (694 follow-up): printable documents for Generic customer orders and
// delivery runs. Every builder returns one A4 page of HTML (a string), built from
// data the read endpoints already return — printing never changes anything.
//
// The look reuses the Generic invoice styles (GENERIC_INVOICE_DOC_STYLES), so an
// order, a delivery note and an invoice from the same company look like a set.
// All values are escaped: names, addresses and notes are typed by users.

import { logoHtml, printWhenReady } from "@/lib/company/logo"
import { GENERIC_INVOICE_DOC_STYLES, type InvoiceCompanyInfo } from "@/components/generic/generic-invoice-document"
import { fmtBusinessDate } from "@/lib/regional/business-time"
import type { CustomerOrder, CustomerOrderItem, DeliveryAssignment, DeliveryAssignmentItem } from "@/lib/api/generic-customer-orders"
import type {
  VehicleLoading, VehicleLoadingItem, DriverReturn, DriverReturnItem, DriverReturnCustomerSale, DeliveryExpense,
} from "@/lib/api/generic-vehicle-loadings"

export type Money = (n: number) => string
export type DocCompany = InvoiceCompanyInfo

const esc = (v: unknown): string =>
  String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;")
const date = (d?: string | null) => (d ? fmtBusinessDate(d, { year: "numeric", month: "short", day: "numeric" }) : "—")
const qty = (n?: number | null) => {
  const v = Number(n ?? 0)
  return Number.isInteger(v) ? String(v) : v.toLocaleString(undefined, { maximumFractionDigits: 3 })
}
const r2 = (n: number) => Math.round(n * 100) / 100

const EXTRA_STYLES = `
  .doc-page { page-break-after: always; break-after: page; margin-bottom: 24px; }
  .doc-page:last-child { page-break-after: auto; break-after: auto; margin-bottom: 0; }
  .doc-warn { margin: 0 32px; padding: 10px 14px; border-radius: 8px; background: #fffbeb; color: #92400e;
              border: 1px solid #fde68a; font-size: 0.8125rem; font-weight: 600; }
  .doc-sign { display: grid; grid-template-columns: repeat(3, 1fr); gap: 24px; margin-top: 34px; }
  .doc-sign div { border-top: 1px solid #94a3b8; padding-top: 6px; font-size: 0.75rem; color: var(--inv-muted); }
  .doc-blank { display: inline-block; min-width: 56px; border-bottom: 1px solid #94a3b8; height: 1.1em; }
  .doc-small { font-size: 0.75rem; color: var(--inv-muted); }
  .doc-section { margin-top: 20px; }
  .doc-section h3 { font-size: 0.75rem; font-weight: 700; letter-spacing: 0.12em; text-transform: uppercase;
                    color: var(--inv-accent); margin: 0 0 8px; }
  table.inv-table tfoot td { border-top: 2px solid var(--inv-line); font-weight: 700; }
`

export const DELIVERY_DOC_SCREEN_STYLES = `${GENERIC_INVOICE_DOC_STYLES}${EXTRA_STYLES}`
const PRINT_STYLES = `
  @page { size: A4; margin: 12mm; }
  body { margin: 0; padding: 0; background: #fff; }
  ${DELIVERY_DOC_SCREEN_STYLES}
  .inv-shell { box-shadow: none; border: 0; border-radius: 0; max-width: none; }
  .inv-shell, .inv-shell * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
`

/** Opens one print job holding every page given (each starts on a new sheet). */
export function printDocuments(title: string, pages: string[]): boolean {
  if (pages.length === 0) return false
  const w = window.open("", "_blank", "width=900,height=1100")
  if (!w) return false
  w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${PRINT_STYLES}</style></head><body>${pages.join("")}</body></html>`)
  w.document.close()
  void printWhenReady(w)
  return true
}

function shell(company: DocCompany, docType: string, docNo: string, badge: string | null, body: string): string {
  const meta = [company.address, company.phone, company.email].filter(Boolean).map(m => `<p class="inv-brand-meta">${esc(m)}</p>`).join("")
  return `<div class="doc-page"><div class="inv-shell">
    <div class="inv-head">
      <div>${logoHtml("plate")}<p class="inv-brand-name">${esc(company.name)}</p>${meta}</div>
      <div class="inv-head-doc"><p class="inv-doc-type">${esc(docType)}</p><p class="inv-no">${esc(docNo)}</p>
        ${badge ? `<span class="inv-badge inv-badge-draft">${esc(badge)}</span>` : ""}</div>
    </div>${body}</div></div>`
}

function metaRow(cells: Array<[string, string, string?]>): string {
  return `<div class="inv-meta">${cells.map(([label, strong, sub]) =>
    `<div><p class="inv-label">${esc(label)}</p><p class="inv-strong">${strong}</p>${sub ? `<p class="inv-sub">${sub}</p>` : ""}</div>`).join("")}</div>`
}

const signLine = (labels: string[]) => `<div class="doc-sign">${labels.map(l => `<div>${esc(l)}</div>`).join("")}</div>`
const lines = (...parts: Array<string | null | undefined>) => parts.filter(Boolean).map(esc).join("<br/>")

function runMeta(l: VehicleLoading): string {
  return metaRow([
    ["Driver", esc(l.driverName ?? "—"), l.driverAssistantName ? `Assistant: ${esc(l.driverAssistantName)}` : undefined],
    ["Vehicle", esc(l.vehicleName ?? "—"), l.vehicleRegistration ? esc(l.vehicleRegistration) : undefined],
    ["Route / date", esc(l.routeName ?? "—"), esc(date(l.loadDate))],
  ])
}

// -----------------------------------------------------------------------------
// Customer Order + Pro Forma Invoice
// -----------------------------------------------------------------------------

function orderTotals(o: CustomerOrder, money: Money): string {
  const deposit = o.advanceReceived ?? o.advancePaymentAmount ?? 0
  const rows: Array<[string, number]> = [["Subtotal", o.subtotalAmount + (o.discountAmount ?? 0)]]
  if ((o.discountAmount ?? 0) > 0) rows.push(["Discount", -o.discountAmount])
  rows.push([o.taxInclusive ? "Tax (included)" : "Tax", o.taxAmount])
  const left = Math.max(r2(o.totalAmount - deposit), 0)
  return `<div class="inv-totals">
    ${rows.map(([k, v]) => `<div class="inv-totals-row"><span>${esc(k)}</span><strong>${esc(money(v))}</strong></div>`).join("")}
    <div class="inv-total-big"><span class="label">Order total</span><span class="amt">${esc(money(o.totalAmount))}</span></div>
    ${deposit > 0 ? `<div class="inv-totals-row credit"><span>Deposit received</span><strong>${esc(money(deposit))}</strong></div>
    <div class="inv-totals-row"><span>Balance on delivery</span><strong>${esc(money(left))}</strong></div>` : ""}
  </div>`
}

function orderItemsTable(items: CustomerOrderItem[], money: Money): string {
  const showProject = items.some(i => i.projectName)
  return `<div class="inv-table-wrap"><table class="inv-table"><thead><tr>
      <th>Item</th>${showProject ? "<th>Project</th>" : ""}<th class="num">Qty</th><th class="num">Unit price</th>
      <th class="num">Discount</th><th class="num">Tax</th><th class="num">Amount</th></tr></thead><tbody>
    ${items.map(i => `<tr>
      <td class="strong">${esc(i.productName || i.description || "—")}${i.notes ? `<div class="doc-small">${esc(i.notes)}</div>` : ""}</td>
      ${showProject ? `<td>${esc(i.projectName ?? "General")}</td>` : ""}
      <td class="num" data-label="Qty">${esc(qty(i.orderedQuantity))}${i.salesUnit ? ` ${esc(i.salesUnit)}` : ""}</td>
      <td class="num" data-label="Unit price">${esc(money(i.agreedUnitPrice))}</td>
      <td class="num" data-label="Discount">${i.discountAmount > 0 ? esc(money(i.discountAmount)) : "—"}</td>
      <td class="num" data-label="Tax">${i.taxRate > 0 ? `${esc(qty(i.taxRate))}%` : "—"}</td>
      <td class="num strong" data-label="Amount">${esc(money(i.lineTotal))}</td></tr>`).join("")}
  </tbody></table></div>`
}

export function customerOrderDoc(company: DocCompany, o: CustomerOrder, items: CustomerOrderItem[], money: Money,
  kind: "order" | "proforma" = "order"): string {
  const no = o.orderReference || `ORD-${o.genericCustomerOrderId}`
  const proforma = kind === "proforma"
  const body = `
    ${metaRow([
      [proforma ? "Prepared for" : "Customer", esc(o.customerName ?? "—"),
        lines(o.contactPerson, o.contactPhone, o.billingAddress)],
      ["Deliver to", esc(o.deliveryAddress || "—"), lines(o.requestedDeliveryDate ? `Requested ${date(o.requestedDeliveryDate)}` : null, o.fulfillmentMethod)],
      [proforma ? "Pro forma date" : "Order date", esc(date(proforma ? new Date().toISOString() : o.orderDate)),
        lines(o.customerPOReference ? `Your ref: ${o.customerPOReference}` : null, o.paymentTerms ? `Terms: ${o.paymentTerms}` : null)],
    ])}
    ${proforma ? `<div style="padding-top:14px"><p class="doc-warn">PRO FORMA INVOICE — this is a quotation of the order, not a tax invoice. It is not a demand for payment and creates no sale.</p></div>` : ""}
    <div class="inv-body">
      ${orderItemsTable(items, money)}
      <div class="inv-foot">
        <div class="inv-notes">
          ${o.deliveryInstructions ? `<p><strong>Delivery instructions:</strong> ${esc(o.deliveryInstructions)}</p>` : ""}
          ${o.specialInstructions ? `<p><strong>Notes:</strong> ${esc(o.specialInstructions)}</p>` : ""}
          ${proforma ? `<p>Prices, tax and availability are confirmed when the goods are delivered and invoiced.</p>` : `<p>Status: <strong>${esc(o.orderStatus)}</strong> · Fulfilment: <strong>${esc(o.fulfillmentStatus)}</strong></p>`}
        </div>
        ${orderTotals(o, money)}
      </div>
      ${proforma ? "" : signLine(["Prepared by", "Customer signature", "Date"])}
    </div>`
  return shell(company, proforma ? "Pro forma invoice" : "Customer order", no, proforma ? "Not a tax invoice" : o.orderStatus, body)
}

// -----------------------------------------------------------------------------
// Delivery run documents
// -----------------------------------------------------------------------------

export type RunStop = { assignment: DeliveryAssignment; items: DeliveryAssignmentItem[] }

const runNo = (l: VehicleLoading) => `RUN-${l.genericVehicleLoadingId}`

/** Everything going on the vehicle, product by product (orders + direct sales). */
export function loadingSheetDoc(company: DocCompany, l: VehicleLoading, items: VehicleLoadingItem[], money: Money): string {
  type Row = { name: string; project: string; unit: string; order: number; direct: number }
  const map = new Map<string, Row>()
  for (const it of items) {
    const key = `${it.genericProductId}:${it.genericProjectId ?? ""}`
    const row = map.get(key) ?? { name: it.productName ?? `Product #${it.genericProductId}`, project: it.projectName ?? "", unit: it.unit ?? "", order: 0, direct: 0 }
    if (it.loadPurpose === "Order") row.order += it.quantityLoaded; else row.direct += it.quantityLoaded
    map.set(key, row)
  }
  const rows = Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name))
  const showProject = rows.some(r => r.project)
  const tot = rows.reduce((s, r) => ({ order: s.order + r.order, direct: s.direct + r.direct }), { order: 0, direct: 0 })
  const body = `${runMeta(l)}<div class="inv-body">
    <div class="inv-table-wrap"><table class="inv-table"><thead><tr><th>Product</th>${showProject ? "<th>Project</th>" : ""}
      <th class="num">For orders</th><th class="num">Direct sales</th><th class="num">Total to load</th><th class="num">Checked</th></tr></thead><tbody>
      ${rows.map(r => `<tr><td class="strong">${esc(r.name)}${r.unit ? ` <span class="doc-small">(${esc(r.unit)})</span>` : ""}</td>
        ${showProject ? `<td>${esc(r.project || "General")}</td>` : ""}
        <td class="num" data-label="For orders">${esc(qty(r.order))}</td><td class="num" data-label="Direct sales">${esc(qty(r.direct))}</td>
        <td class="num strong" data-label="Total">${esc(qty(r.order + r.direct))}</td><td class="num"><span class="doc-blank"></span></td></tr>`).join("")}
    </tbody><tfoot><tr><td>Total</td>${showProject ? "<td></td>" : ""}<td class="num">${esc(qty(tot.order))}</td>
      <td class="num">${esc(qty(tot.direct))}</td><td class="num">${esc(qty(tot.order + tot.direct))}</td><td></td></tr></tfoot></table></div>
    <p class="doc-small" style="margin-top:12px">Opening cash float with the driver: <strong>${esc(money(l.openingCashWithDriver ?? 0))}</strong>${l.notes ? ` · Notes: ${esc(l.notes)}` : ""}</p>
    ${signLine(["Loaded by (store)", "Checked by (driver)", "Date / time"])}
  </div>`
  return shell(company, "Loading sheet", runNo(l), l.status, body)
}

/** The stops in delivery order, with what to hand over and collect at each. */
export function manifestDoc(company: DocCompany, l: VehicleLoading, stops: RunStop[], money: Money): string {
  const body = `${runMeta(l)}<div class="inv-body">
    <div class="inv-table-wrap"><table class="inv-table"><thead><tr><th>#</th><th>Customer / address</th><th>Goods</th>
      <th class="num">Order value</th><th class="num">Deposit</th><th class="num">To collect</th><th>Signed</th></tr></thead><tbody>
      ${stops.map((s, i) => {
        const a = s.assignment
        const value = r2(s.items.reduce((t, it) => t + (it.assignedGross ?? it.assignedQuantity * it.unitPrice), 0))
        const dep = Math.min(a.depositAvailable ?? 0, value)
        return `<tr><td class="strong">${i + 1}</td>
          <td><div class="strong">${esc(a.customerName ?? "—")}${a.orderReference ? ` <span class="doc-small">${esc(a.orderReference)}</span>` : ""}</div>
            <div class="doc-small">${lines(a.deliveryAddress, [a.contactPerson, a.contactPhone].filter(Boolean).join(" · "), a.deliveryInstructions)}</div></td>
          <td class="doc-small">${s.items.map(it => `${esc(qty(it.assignedQuantity))} × ${esc(it.productName ?? "Item")}`).join("<br/>")}</td>
          <td class="num" data-label="Order value">${esc(money(value))}</td>
          <td class="num" data-label="Deposit">${dep > 0 ? esc(money(dep)) : "—"}</td>
          <td class="num strong" data-label="To collect">${esc(money(Math.max(r2(value - dep), 0)))}</td>
          <td><span class="doc-blank"></span></td></tr>`
      }).join("")}
    </tbody></table></div>
    <p class="doc-small" style="margin-top:12px">"To collect" is the order value less the deposit already paid. A customer on credit may pay less — record what was actually paid on the return.</p>
    ${signLine(["Dispatched by", "Driver", "Date"])}
  </div>`
  return shell(company, "Delivery manifest", runNo(l), `${stops.length} stop${stops.length === 1 ? "" : "s"}`, body)
}

/** One delivery note per stop: blank before the trip, filled in once the outcome is recorded. */
export function deliveryNoteDoc(company: DocCompany, l: VehicleLoading, s: RunStop, money: Money, stopNo: number): string {
  const a = s.assignment
  const final = !!a.outcomeRecordedAt
  const showProject = s.items.some(i => i.projectName)
  const value = r2(s.items.reduce((t, it) => t + (it.assignedGross ?? it.assignedQuantity * it.unitPrice), 0))
  const deliveredValue = r2(s.items.reduce((t, it) => t + (it.deliveredGross ?? 0), 0))
  const body = `${metaRow([
      ["Deliver to", esc(a.customerName ?? "—"), lines(a.deliveryAddress, [a.contactPerson, a.contactPhone].filter(Boolean).join(" · "))],
      ["Order", esc(a.orderReference ?? `#${a.genericCustomerOrderId}`), `Stop ${stopNo}`],
      ["Run", esc(runNo(l)), lines(date(final ? (a.actualDeliveryDate ?? l.loadDate) : l.loadDate), l.driverName ? `Driver: ${l.driverName}` : null, l.vehicleName)],
    ])}
    <div class="inv-body">
      <div class="inv-table-wrap"><table class="inv-table"><thead><tr><th>Item</th>${showProject ? "<th>Project</th>" : ""}
        <th class="num">Sent</th><th class="num">Delivered</th><th class="num">Damaged</th><th class="num">Refused</th></tr></thead><tbody>
        ${s.items.map(it => `<tr><td class="strong">${esc(it.productName ?? "Item")}${it.salesUnit ? ` <span class="doc-small">(${esc(it.salesUnit)})</span>` : ""}</td>
          ${showProject ? `<td>${esc(it.projectName ?? "General")}</td>` : ""}
          <td class="num" data-label="Sent">${esc(qty(it.assignedQuantity))}</td>
          <td class="num" data-label="Delivered">${final ? esc(qty(it.deliveredQuantity)) : '<span class="doc-blank"></span>'}</td>
          <td class="num" data-label="Damaged">${final ? esc(qty(it.damagedQuantity)) : '<span class="doc-blank"></span>'}</td>
          <td class="num" data-label="Refused">${final ? esc(qty(it.refusedQuantity ?? 0)) : '<span class="doc-blank"></span>'}</td></tr>`).join("")}
      </tbody></table></div>
      <div class="inv-foot">
        <div class="inv-notes">
          ${a.deliveryInstructions ? `<p><strong>Instructions:</strong> ${esc(a.deliveryInstructions)}</p>` : ""}
          ${final && a.failureReason ? `<p><strong>Not delivered because:</strong> ${esc(a.failureReason)}</p>` : ""}
          ${final ? `<p>Received by: <strong>${esc(a.recipientName || "—")}</strong>${a.recipientContact ? ` · ${esc(a.recipientContact)}` : ""}</p>`
                  : `<p>Received by: <span class="doc-blank" style="min-width:220px"></span></p><p>Phone: <span class="doc-blank" style="min-width:160px"></span></p>`}
        </div>
        <div class="inv-totals">
          <div class="inv-totals-row"><span>Value sent</span><strong>${esc(money(value))}</strong></div>
          ${final ? `<div class="inv-totals-row"><span>Value delivered</span><strong>${esc(money(deliveredValue))}</strong></div>
            <div class="inv-totals-row credit"><span>Paid on delivery</span><strong>${esc(money((a.cashPaid ?? 0) + (a.moMoPaid ?? 0) + (a.bankPaid ?? 0)))}</strong></div>` : ""}
        </div>
      </div>
      ${signLine(["Driver", "Customer signature", "Date / time"])}
    </div>`
  return shell(company, "Delivery note", `${runNo(l)}-${stopNo}`, final ? "Delivered" : "For signature", body)
}

/** Stock on the vehicle for direct (walk-in) sales, with blank columns the driver fills in. */
export function directStockSheetDoc(company: DocCompany, l: VehicleLoading, items: VehicleLoadingItem[], money: Money): string {
  const direct = items.filter(i => i.loadPurpose !== "Order")
  const showProject = direct.some(i => i.projectName)
  const total = direct.reduce((s, i) => s + i.quantityLoaded * i.unitPrice, 0)
  const body = `${runMeta(l)}<div class="inv-body">
    <div class="inv-table-wrap"><table class="inv-table"><thead><tr><th>Product</th>${showProject ? "<th>Project</th>" : ""}
      <th class="num">Loaded</th><th class="num">Price</th><th class="num">Sold</th><th class="num">Returned</th><th class="num">Damaged</th><th class="num">Cash</th></tr></thead><tbody>
      ${direct.map(i => `<tr><td class="strong">${esc(i.productName ?? `Product #${i.genericProductId}`)}</td>
        ${showProject ? `<td>${esc(i.projectName ?? "General")}</td>` : ""}
        <td class="num" data-label="Loaded">${esc(qty(i.quantityLoaded))}</td><td class="num" data-label="Price">${esc(money(i.unitPrice))}</td>
        <td class="num"><span class="doc-blank"></span></td><td class="num"><span class="doc-blank"></span></td>
        <td class="num"><span class="doc-blank"></span></td><td class="num"><span class="doc-blank"></span></td></tr>`).join("")
        || `<tr><td colspan="${showProject ? 8 : 7}" class="doc-small">No stock for direct sales on this run.</td></tr>`}
    </tbody></table></div>
    <p class="doc-small" style="margin-top:12px">Value at list price (before tax): <strong>${esc(money(total))}</strong>. Stock for customer orders is on the delivery notes, not on this sheet.</p>
    ${signLine(["Driver", "Checked by", "Date"])}
  </div>`
  return shell(company, "Direct sales stock sheet", runNo(l), null, body)
}

/** What came back: stock, money, expenses and the customer orders, for the cashier and the driver to sign. */
export function driverReturnSummaryDoc(company: DocCompany, l: VehicleLoading, r: DriverReturn, items: DriverReturnItem[],
  sales: DriverReturnCustomerSale[], expenses: DeliveryExpense[], stops: RunStop[], money: Money): string {
  const showProject = items.some(i => i.projectName)
  const orderCash = stops.reduce((s, x) => s + (x.assignment.cashPaid ?? 0), 0)
  const orderOther = stops.reduce((s, x) => s + (x.assignment.moMoPaid ?? 0) + (x.assignment.bankPaid ?? 0), 0)
  const exp = expenses.filter(e => e.isApproved !== false).reduce((s, e) => s + e.amount, 0)
  const body = `${runMeta(l)}${metaRow([
      ["Return", esc(date(r.returnDate)), esc(r.status)],
      ["Sales posting", esc(r.salesPostingMode), r.approvedBy ? `Approved by ${esc(r.approvedBy)}` : undefined],
      ["Shortage / overage", esc(money(r.shortageAmount > 0 ? -r.shortageAmount : r.overageAmount)), r.shortageAmount > 0 ? "Shortage" : r.overageAmount > 0 ? "Overage" : "Balanced"],
    ])}
    <div class="inv-body">
      <div class="doc-section" style="margin-top:0"><h3>Stock</h3>
      <div class="inv-table-wrap"><table class="inv-table"><thead><tr><th>Product</th>${showProject ? "<th>Project</th>" : ""}
        <th class="num">Loaded</th><th class="num">Orders delivered</th><th class="num">Direct sold</th><th class="num">Returned</th><th class="num">Damaged</th></tr></thead><tbody>
        ${items.map(i => `<tr><td class="strong">${esc(i.productName ?? `Product #${i.genericProductId}`)}</td>
          ${showProject ? `<td>${esc(i.projectName ?? "General")}</td>` : ""}
          <td class="num" data-label="Loaded">${esc(qty(i.quantityLoaded))}</td>
          <td class="num" data-label="Orders delivered">${esc(qty(i.orderDelivered ?? 0))}</td>
          <td class="num" data-label="Direct sold">${esc(qty(i.quantitySold))}</td>
          <td class="num" data-label="Returned">${esc(qty(i.quantityReturned + (i.orderReturned ?? 0)))}</td>
          <td class="num" data-label="Damaged">${esc(qty(i.quantityDamaged + (i.orderDamaged ?? 0)))}</td></tr>`).join("")}
      </tbody></table></div></div>

      ${stops.length > 0 ? `<div class="doc-section"><h3>Customer orders</h3>
      <div class="inv-table-wrap"><table class="inv-table"><thead><tr><th>Customer</th><th>Outcome</th>
        <th class="num">Cash</th><th class="num">MoMo</th><th class="num">Bank</th></tr></thead><tbody>
        ${stops.map(s => `<tr><td class="strong">${esc(s.assignment.customerName ?? "—")}${s.assignment.orderReference ? ` <span class="doc-small">${esc(s.assignment.orderReference)}</span>` : ""}</td>
          <td>${esc(s.assignment.deliveryOutcome ?? s.assignment.assignmentStatus)}${s.assignment.failureReason ? `<div class="doc-small">${esc(s.assignment.failureReason)}</div>` : ""}</td>
          <td class="num" data-label="Cash">${esc(money(s.assignment.cashPaid ?? 0))}</td>
          <td class="num" data-label="MoMo">${esc(money(s.assignment.moMoPaid ?? 0))}</td>
          <td class="num" data-label="Bank">${esc(money(s.assignment.bankPaid ?? 0))}</td></tr>`).join("")}
      </tbody></table></div></div>` : ""}

      ${sales.length > 0 ? `<div class="doc-section"><h3>Direct sales by customer</h3>
      <div class="inv-table-wrap"><table class="inv-table"><thead><tr><th>Customer</th><th class="num">Total</th><th class="num">Paid</th><th class="num">Credit</th></tr></thead><tbody>
        ${sales.map(c => `<tr><td>${esc(c.customerLabel || "Customer")}</td><td class="num">${esc(money(c.totalAmount))}</td>
          <td class="num">${esc(money(c.cashPaid + c.moMoPaid + c.bankPaid))}</td><td class="num">${esc(money(c.creditAmount))}</td></tr>`).join("")}
      </tbody></table></div></div>` : ""}

      <div class="inv-foot">
        <div class="inv-notes">
          ${expenses.length > 0 ? `<p><strong>Delivery expenses:</strong><br/>${expenses.map(e => `${esc(e.expenseCategory)} — ${esc(money(e.amount))}${e.isApproved === false ? " (not approved)" : ""}${e.description ? ` · ${esc(e.description)}` : ""}`).join("<br/>")}</p>` : ""}
          ${r.notes ? `<p><strong>Notes:</strong> ${esc(r.notes)}</p>` : ""}
        </div>
        <div class="inv-totals">
          <div class="inv-totals-row"><span>Opening float</span><strong>${esc(money(l.openingCashWithDriver ?? 0))}</strong></div>
          <div class="inv-totals-row"><span>Direct sales cash</span><strong>${esc(money(r.cashCollected))}</strong></div>
          <div class="inv-totals-row"><span>Customer order cash</span><strong>${esc(money(orderCash))}</strong></div>
          <div class="inv-totals-row"><span>Expenses paid from float</span><strong>${esc(money(-exp))}</strong></div>
          <div class="inv-total-big"><span class="label">Cash to hand over</span><span class="amt">${esc(money(Math.max(r2((l.openingCashWithDriver ?? 0) + r.cashCollected + orderCash - exp), 0)))}</span></div>
          <div class="inv-totals-row"><span>Cash handed over</span><strong>${esc(money(r.cashReturnedByDriver + r.cashCollected + orderCash))}</strong></div>
          <div class="inv-totals-row"><span>MoMo / bank (not cash)</span><strong>${esc(money(r.moMoCollected + r.bankCollected + orderOther))}</strong></div>
          <div class="inv-totals-row"><span>Given on credit</span><strong>${esc(money(r.creditSalesAmount))}</strong></div>
        </div>
      </div>
      ${signLine(["Driver", "Cashier", "Approved by"])}
    </div>`
  return shell(company, "Driver return summary", runNo(l), r.status, body)
}
