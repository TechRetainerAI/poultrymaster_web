// The Generic reports catalogue: ONE list that the Reports home, its search,
// pins and "recently opened" all read. A report that is not here cannot be
// found from the home page, so every report page under /generic-reports (and
// each industry's own reports page) is listed, gated on the module that feeds it.

import type { TemplateLabels } from "@/lib/generic/template-labels"

export type ReportCategory =
  | "money" | "sales" | "purchases" | "stock" | "projects" | "people" | "tax"
  | "subscription" | "partnership" | "industry"

export const REPORT_CATEGORIES: { key: ReportCategory; label: string; blurb: string }[] = [
  { key: "money",        label: "Money",                  blurb: "Profit, cash and daily closings" },
  { key: "sales",        label: "Sales & customers",      blurb: "What sold, to whom, and what is still owed" },
  { key: "purchases",    label: "Purchases & suppliers",  blurb: "What you bought and what you owe" },
  { key: "stock",        label: "Stock",                  blurb: "What is on hand, used, lost and due for reorder" },
  { key: "projects",     label: "Projects & contracts",   blurb: "Each project and contract on its own" },
  { key: "people",       label: "People",                 blurb: "What the business pays its people" },
  { key: "tax",          label: "Tax",                    blurb: "What you charged, paid and owe" },
  { key: "subscription", label: "Subscriptions",          blurb: "Recurring billing and the customers behind it" },
  { key: "partnership",  label: "Partnership & capital",  blurb: "Partners' capital, profit shares and loans" },
  { key: "industry",     label: "Your industry",          blurb: "Reports made for your kind of business" },
]

/** What a report needs switched on to be worth showing. */
export interface ReportGateContext {
  showNew: (key: string) => boolean
  showExisting: (key: string) => boolean
  isSubscriptionBusiness: boolean
  industry: string | null
}

export interface ReportEntry {
  /** Stable id, used for pins and "recently opened". The href, normally. */
  id: string
  href: string
  title: string
  description: string
  category: ReportCategory
  /** Shorter name for the Reports menu, where the group heading already says the rest. */
  menuTitle?: string
  /** Extra words search should match ("vat", "debtors"…). */
  keywords?: string
  gate?: (c: ReportGateContext) => boolean
}

const products = (c: ReportGateContext) => c.showExisting("enableProducts")
const notSub = (c: ReportGateContext) => !c.isSubscriptionBusiness

function r(href: string, title: string, description: string, category: ReportCategory, extra: Partial<ReportEntry> = {}): ReportEntry {
  return { id: href, href, title, description, category, ...extra }
}

/** Every industry's own reports page. Shown only to that industry. */
const INDUSTRY_REPORTS: Record<string, { href: string; title: string; description: string }> = {
  SaaS:            { href: "/generic-software/reports",    title: "Software reports",    description: "Support, customer health, sales, onboarding, development, time, uptime and hosting cost." },
  Pharmacy:        { href: "/generic-pharmacy-reports",    title: "Pharmacy reports",    description: "Medicines, prescriptions, expiry and dispensing." },
  Clothing:        { href: "/generic-clothing-reports",    title: "Clothing reports",    description: "Bales, styles and shop-floor sales." },
  CarDealership:   { href: "/generic-cars/reports",        title: "Car reports",         description: "Stock of cars, sales and margins per car." },
  ElectronicsShop: { href: "/generic-electronics-reports", title: "Electronics reports", description: "Devices, repairs, warranties, trade-ins and instalments." },
  Wholesaler:      { href: "/generic-wholesaler-reports",  title: "Wholesaler reports",  description: "Load-outs, reps, returns and reorders." },
  Bakery:          { href: "/generic-bakery-reports",      title: "Bakery reports",      description: "Production, recipes, orders and waste." },
  Grocery:         { href: "/generic-grocery-reports",     title: "Grocery reports",     description: "Expiry, shrinkage, promotions and stocktakes." },
  Barbershop:      { href: "/generic-barbershop-reports",  title: "Barbershop reports",  description: "Appointments, walk-ins and services." },
  Salon:           { href: "/generic-salon-reports",       title: "Salon reports",       description: "Appointments, stylists and treatments." },
  AutoRepair:      { href: "/generic-autorepair-reports",  title: "Repair reports",      description: "Jobs, parts and workshop takings." },
  Tailor:          { href: "/generic-tailor-reports",      title: "Tailor reports",      description: "Orders, measurements and delivery." },
  Laundry:         { href: "/generic-laundry-reports",     title: "Laundry reports",     description: "Tickets, pricing and turnaround." },
  Freelancer:      { href: "/generic-freelancer-reports",  title: "Freelance reports",   description: "Projects, milestones and time logged." },
  HardwareShop:    { href: "/generic-hardware-reports",    title: "Hardware reports",    description: "Quotes, rentals and special orders." },
  ProduceSeller:   { href: "/generic-produce-reports",     title: "Produce reports",     description: "Harvests, market prices and spoilage." },
}

// key, full title, menu title (under the "Partnership & capital" heading), description
const PARTNERSHIP: [string, string, string, string][] = [
  ["capital", "Partner capital summary", "Capital summary", "Contributions, withdrawals and net capital per partner."],
  ["balances", "Partner account balances", "Account balances", "Each partner's capital, profit, distributions and balance."],
  ["statement", "Partner financial statement", "Partner statement", "One partner's transactions with a running balance."],
  ["allocations", "Profit allocation report", "Profit allocations", "Approved profit and loss allocations."],
  ["distributions", "Profit distribution report", "Profit distributions", "What was actually paid to partners."],
  ["undistributed", "Undistributed profit", "Undistributed profit", "Allocated profit not yet paid."],
  ["retained", "Retained profit", "Retained profit", "Profit kept in the company and later released."],
  ["project-partnership", "Project partnership report", "Partners by project", "Partner participation by project."],
  ["project-capital", "Project capital contributions", "Project contributions", "Contributions per partner per project."],
  ["project-profit", "Project profit sharing", "Project profit sharing", "Allocated project profit per partner."],
  ["loans", "Partner loans", "Partner loans", "Loans to and from partners, outstanding."],
  ["commitments", "Capital commitments", "Capital commitments", "Promised versus actual funding."],
  ["agreements", "Partnership agreement history", "Agreement history", "Every agreement version and its ratios."],
  ["reconciliation", "Profit allocation reconciliation", "Profit reconciliation", "Allocated versus unallocated profit, by project and General."],
  ["performance", "Partner investment performance", "Investment performance", "Profit earned on average capital, with the formula."],
]

export function reportCatalog(l: TemplateLabels): ReportEntry[] {
  const list: ReportEntry[] = [
    // ---- Money
    r("/generic-reports/period-pnl", "Profit & loss", "Income, cost of goods sold, expenses and profit for any period.", "money", { keywords: "p&l income statement profit loss" }),
    r("/generic-reports/balance-sheet", "Balance sheet", "What the business has, what it owes and what is left for the owners, as of today.", "money", { keywords: "assets liabilities equity net worth position" }),
    r("/generic-reports/daily-summary", "Daily business summary", "Today's sales, spending, profit, cash and alerts on one page.", "money", { keywords: "today snapshot" }),
    r("/generic-reports/cash-summary", "Cash flow", "Money in, money out and the closing balance of every cash account.", "money", { keywords: "cash flow statement" }),
    r("/generic-reports/expenses-by-category", "Expense report", "Where the money went: by category, by supplier and month by month.", "money", { keywords: "spending costs" }),
    r("/generic-reports/cash-accounts", "Cash account report", "Each account's opening, money in, money out and closing, with reconciliation.", "money", { keywords: "bank momo till" }),
    r("/generic-reports/cash-movement", "Cash movement", "Every cash inflow and outflow across all accounts, by type and source.", "money"),
    r("/generic-reports/money-movement", "Money movement", "Transfers, owner money and loans: money that moved but is not income or expense.", "money", { keywords: "owner drawings capital transfer loan" }),
    r("/generic-reports/closing-report", "Closing report", "Every daily closing, its cash count and approval.", "money", { keywords: "daily closing" }),
    r("/generic-reports/closing-by-category", "Closing by category", "Period totals from approved daily closings, by financial category.", "money", { keywords: "daily closing" }),
    r("/generic-financial-activity", "Financial activity", "Every money event in one list, with what it did to profit and cash.", "money", { keywords: "ledger journal transactions" }),

    // ---- Sales & customers
    r("/generic-reports/sales-by-product", "Sales by product", "Revenue, cost and profit per product.", "sales", { gate: products, keywords: "items best sellers margin" }),
    r("/generic-reports/product-variants", "Product variants", "Sizes, colours and other variants: family totals, which variant sells and earns most, stock, low stock and stock age.", "sales", { gate: products, keywords: "variants family size colour attribute low stock aging deferred" }),
    r("/generic-reports/sales-by-customer", "Sales by customer", "Top customers by revenue, with what they still owe.", "sales", { gate: products, keywords: "clients" }),
    r("/generic-reports/sale-returns", "Sales returns", "Goods brought back and sales reversed, with the reason, refund and credit.", "sales", { gate: products, keywords: "refunds reversals returned goods" }),
    r("/generic-reports/discounts", "Discounts & coupons", "What discounts and coupons gave away, by product, staff member and coupon.", "sales", { keywords: "discount coupon promotion markdown" }),
    r("/generic-reports/customer-balance", `${l.customer} balance`, "Who owes what, who has credit, and who is over their limit.", "sales", { keywords: "debtors receivables owing" }),
    r("/generic-reports/collections", "Collections", "Payments received against invoices, and who is slow to pay.", "sales", { gate: (c) => c.showNew("enableInvoices"), keywords: "receipts debtors" }),
    r("/generic-reports/invoice-aging", "Invoice aging", "Unpaid invoices by how long they have been due.", "sales", { gate: (c) => c.showNew("enableInvoices"), keywords: "overdue debtors 30 60 90" }),
    r("/generic-reports/customer-orders", "Customer orders", "Orders by status, value and fulfilment.", "sales", { gate: (c) => products(c) && notSub(c), keywords: "orders fulfilment" }),
    r("/generic-reports/order-aging", "Order aging", "Open orders and how long each has waited.", "sales", { gate: (c) => products(c) && notSub(c), keywords: "backorders late" }),
    r("/generic-reports/delivery-report", "Delivery report", "Driver performance, sell-through and route profit.", "sales", { gate: products, keywords: "drivers routes vehicles" }),

    // ---- Purchases & suppliers
    r("/generic-reports/supplier-balance", "Supplier balance", "What is owed to suppliers, advances paid, and the net position.", "purchases", { keywords: "creditors payables vendors" }),
    r("/generic-reports/purchases-by-supplier", "Purchases by supplier", "What you bought from each supplier, how often, what is paid and what is owed.", "purchases", { keywords: "suppliers vendors buying spend" }),
    r("/generic-reports/purchases-by-product", "Purchases by product", "Quantity of each stock product bought and how its price moved.", "purchases", { gate: products, keywords: "buying price cost increase" }),
    r("/generic-reports/additional-inventory-costs", "Additional inventory costs", "Shipping, duty, clearing and other costs added to stock: by kind, supplier or item, what is still deferred and what is owed.", "purchases", { gate: products, keywords: "landed cost freight customs duty clearing shipping" }),
    r("/generic-reports/supplier-payments", "Supplier payments", "Every payment to suppliers, paid at purchase or later, by supplier and account.", "purchases", { keywords: "vendors paid creditors cash out refunds" }),

    // ---- Stock
    r("/generic-reports/inventory-value", "Inventory value", "Stock value at cost and at selling price, by category.", "stock", { gate: products, keywords: "stock valuation" }),
    r("/generic-reports/inventory-balance", "Inventory balance", "Opening, in, out and closing quantity per product.", "stock", { gate: products, keywords: "stock on hand" }),
    r("/generic-reports/internal-consumption", "Internal use", "Stock the business used itself, and what it cost.", "stock", { gate: (c) => products(c) && c.showExisting("enableInternalUse"), keywords: "own use consumption" }),
    r("/generic-reports/restock-forecast", "Restock forecast", "What will run out soon, and how much to reorder.", "stock", { gate: products, keywords: "reorder stock out" }),
    r("/generic-reports/inventory-reconciliation", "Inventory reconciliation", "Recorded stock against what the costing layers explain.", "stock", { gate: products, keywords: "stock count variance" }),
    r("/generic-reports/stock-ledger", "Stock movement ledger", "Every stock in and out with the balance after each one: where your stock went.", "stock", { gate: products, keywords: "movements history running balance bin card" }),
    r("/generic-reports/stock-adjustments", "Loss, damage & adjustments", "Stock written off or added: theft, damage, expiry and count differences.", "stock", { menuTitle: "Loss & damage", gate: products, keywords: "write off shrinkage theft expiry stocktake" }),

    // ---- Projects & contracts
    r("/generic-reports/project-profitability", "Project profitability", "Every project and contract from income down to net profit, with General alongside.", "projects", { gate: (c) => c.showNew("enableProjects"), keywords: "contracts profit margin loss compare projects side by side" }),
    r("/generic-reports/budget-vs-actual", "Budget vs actual", "What each project planned to spend against what it has spent, line by line.", "projects", { gate: (c) => c.showNew("enableProjects"), keywords: "contracts budget overspend variance" }),
    r("/generic-reports/contract-billing", "Contract billing & collections", "Contract value, billed, still to bill, received and owed.", "projects", { menuTitle: "Billing & collections", gate: (c) => c.showNew("enableProjects"), keywords: "contracts invoices receivable debtors" }),
    r("/generic-reports/project-cash-flow", "Project cash flow", "Money in and out for each project, month by month.", "projects", { gate: (c) => c.showNew("enableProjects"), keywords: "contracts cash monthly" }),
    r("/generic-stock-by-project", "Stock by project", "Which project or contract holds which stock, and its value.", "projects", { gate: (c) => c.showNew("enableProjects") && products(c), keywords: "contracts inventory scope" }),

    // ---- People
    r("/generic-reports/staff-cost", "Staff & contractor cost", "Everything paid to people, by person, month and role.", "people", { keywords: "payroll wages salaries" }),
    r("/generic-reports/payroll-summary", "Payroll summary", "Each payroll run: gross, deductions, net, which account paid it and what is still to pay.", "people", { keywords: "salaries wages payroll runs" }),
    r("/generic-reports/employee-loans", "Employee loans & advances", "What each staff member was given, has repaid and still owes.", "people", { menuTitle: "Staff loans & advances", keywords: "salary advance staff debt" }),
    r("/generic-reports/loans", "Loans", "Money the business borrowed: received, repaid, interest paid and outstanding.", "money", { menuTitle: "Business loans", keywords: "borrowing bank lender interest debt financing" }),
    r("/generic-reports/asset-register", "Fixed asset register", "Each asset's cost, depreciation so far and book value today.", "money", { keywords: "capital assets equipment depreciation book value" }),

    // ---- Tax
    r("/generic-reports/tax-summary", "Tax summary", "Tax charged on sales against tax paid on purchases: what is due.", "tax", { gate: (c) => c.showNew("enableTax"), keywords: "vat nhil getfund levy" }),
    r("/generic-reports/tax-collected", "Tax collected", "Tax charged on each sale, by tax type.", "tax", { gate: (c) => c.showNew("enableTax"), keywords: "vat output" }),
    r("/generic-reports/tax-paid", "Tax paid on purchases", "Tax paid on purchases and expenses, by tax type.", "tax", { gate: (c) => c.showNew("enableTax"), keywords: "vat input" }),

    // ---- Subscriptions
    r("/generic-reports/subscription-revenue", `${l.subscription} revenue`, `What was billed and collected, by month, by ${l.plan.toLowerCase()} and by ${l.customer.toLowerCase()}.`, "subscription", { gate: (c) => c.isSubscriptionBusiness }),
    r("/generic-reports/mrr", "Monthly recurring revenue", "Active, new and lost recurring revenue month by month.", "subscription", { gate: (c) => c.isSubscriptionBusiness, keywords: "mrr churn" }),
    r("/generic-reports/customer-payments", `${l.customer} payments`, "Every payment received, how it was paid, and what it settled.", "subscription", { gate: (c) => c.isSubscriptionBusiness }),
    r("/generic-reports/unpaid-customers", `Unpaid ${l.customerPlural.toLowerCase()}`, "Who is late, by how much, for how long, and how to reach them.", "subscription", { gate: (c) => c.isSubscriptionBusiness, keywords: "overdue" }),
    r("/generic-reports/hosting-cost", "Hosting & cloud cost", "What infrastructure costs each month, and its share of revenue.", "subscription", { gate: (c) => c.isSubscriptionBusiness }),
    r("/generic-reports/break-even", "Break-even", `How many paying ${l.customerPlural.toLowerCase()} it takes to cover a month.`, "subscription", { gate: (c) => c.isSubscriptionBusiness }),

    // ---- Partnership
    ...PARTNERSHIP.map(([key, title, menuTitle, description]) =>
      r(`/generic-reports/partnership?report=${key}`, title, description, "partnership", { menuTitle, gate: (c) => c.showNew("enablePartnerships"), keywords: "partners capital" })),

    // ---- Industry
    r("/generic-crop-production/reports", "Crop production reports", "Cycles, costs, yields and harvest value.", "industry", { gate: (c) => c.showNew("enableCropProduction"), keywords: "farm harvest yield" }),
    ...Object.entries(INDUSTRY_REPORTS).map(([industry, e]) =>
      r(e.href, e.title, e.description, "industry", { gate: (c) => c.industry === industry })),
    // An auto-repair business has a second page: the garage workshop's own reports.
    r("/generic-garage/reports", "Garage reports", "Cars checked in, what is in the workshop now by stage, bills owed and services due.", "industry", { gate: (c) => c.industry === "AutoRepair", keywords: "workshop mechanic" }),
  ]
  return list
}

/** The catalogue narrowed to what this company has switched on. */
export function visibleReports(l: TemplateLabels, ctx: ReportGateContext, canOpen?: (href: string) => boolean): ReportEntry[] {
  return reportCatalog(l).filter((e) => (!e.gate || e.gate(ctx)) && (!canOpen || canOpen(e.href.split("?")[0])))
}

/** Case-insensitive match on title, description, keywords and category name. */
export function searchReports(list: ReportEntry[], q: string): ReportEntry[] {
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return list
  return list.filter((e) => {
    const cat = REPORT_CATEGORIES.find((c) => c.key === e.category)?.label ?? ""
    const hay = `${e.title} ${e.description} ${e.keywords ?? ""} ${cat}`.toLowerCase()
    return words.every((w) => hay.includes(w))
  })
}

/** The catalogue entry a page belongs to (for pins and "recently opened"). */
export function findReport(l: TemplateLabels, href: string): ReportEntry | undefined {
  return reportCatalog(l).find((e) => e.href === href)
}
