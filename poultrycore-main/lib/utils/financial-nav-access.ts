import type { FeatureAccessPermissions } from "@/hooks/use-permissions"

/**
 * Per-route visibility for Financial nav items.
 * Staff no longer need blanket "View Financial" to see Sales or Customers-only access.
 */
export function isFinancialNavItemVisible(
  href: string,
  featureAccess: FeatureAccessPermissions,
  isAdmin: boolean,
  options?: { tempShowPayments?: boolean }
): boolean {
  const f = featureAccess
  if (href === "/sales") return f.canEnterSales
  if (href === "/expenses") return f.canEnterExpenses
  // Company-wide money movement. Rides canViewCashLedger rather than a new flag:
  // staff are deny-by-default, so a fresh permission would quietly remove this
  // page from everyone who can see it today until an admin re-granted it. Same
  // reasoning as cash-reconciliation below.
  if (href === "/cash-flow") return f.canViewCashLedger
  // Financial Activity (290) is Cash Flow and P&L recognition in one timeline,
  // so it rides the same flag as Cash Flow rather than introducing a permission
  // nobody has been granted yet -- staff are deny-by-default, and a new flag
  // would hide the page from everyone until an admin went and granted it.
  if (href === "/poultry-financial-activity") return f.canViewCashLedger
  // The older page, kept alongside it. Same data class, same flag — see the
  // note on the nav entry for what actually differs between the two.
  if (href === "/cash") return f.canViewCashLedger
  if (href === "/poultry-cash-accounts") return f.canViewCashLedger
  // Counting cash is a cash-ledger job; it rides the same flag rather than
  // introducing a permission nobody has been granted yet.
  if (href === "/poultry-cash-reconciliation") return f.canViewCashLedger
  // Migrations 252-254. This function is an ALLOWLIST -- it ends in `return
  // false` -- so a Money nav item that is not named here is hidden from
  // everyone, admins included. All three ride canViewCashLedger, the same flag
  // as the two lines above and for the same reason: staff are deny-by-default,
  // so a fresh permission would hide the page from every person who can see the
  // cash pages today until an admin went and granted it.
  //
  // What each page lets you DO is gated separately, inside it, on the keys
  // migration 255 seeded (poultry.cash-transfers.approve for reversing a
  // transfer, and so on).
  if (href === "/poultry-cash-transfers") return f.canViewCashLedger
  if (href === "/poultry-owner-money") return f.canViewCashLedger
  if (href === "/poultry-loans") return f.canViewCashLedger
  // Migrations 305/306. Employee Loans & Advances is money the company LENT,
  // the mirror of the line above -- so it reads to the same audience and
  // rides the same flag, for the same reason the rest of this block does:
  // staff are deny-by-default, and a fresh permission would hide the page
  // from everyone who can see the cash pages today until an admin granted it.
  //
  // This allowlist ENDS IN `return false`, so omitting the href here would
  // have hidden the row from admins too, on every surface, with nothing to
  // explain why. Deleting the nav entry and forgetting this line is the same
  // bug the Capital Investments note below records.
  if (href === "/poultry-employee-loans") return f.canViewCashLedger
  // Migration 441. Employee Credit is the liability twin of the line above --
  // same audience, same flag, and it must be named here or the allowlist's
  // closing `return false` hides it from admins too.
  if (href === "/poultry-employee-credit") return f.canViewCashLedger
  // Migration 288. Deferred Inventory Costs shows what stock cost and where
  // that cost went, so it rides the expense flag rather than the inventory
  // one: someone who can count the feed is not automatically someone who may
  // see what it cost and what it did to the P&L. canViewFinancial is included
  // for the same reason the Balances rows below include it -- a finance-only
  // reader needs the page that explains their expense lines.
  if (href === "/poultry-deferred-costs") return f.canEnterExpenses || f.canViewFinancial
  // Migrations 270-273. Capital Investments is the other "what did this cost"
  // page in the Expenses column, so it reads to the same audience as the line
  // above. It previously had no rule of its own and the nav entry gated it on
  // "/expenses" instead -- which worked in the top nav but meant the sidebar
  // could not carry the row at all, since that surface gates on the item's own
  // href. Naming it here is what lets both surfaces show it.
  if (href === "/poultry-assets") return f.canEnterExpenses || f.canViewFinancial
  if (href === "/poultry-payments") return isAdmin || f.canViewFinancial || f.canEnterSales
  if (href === "/customers") {
    return (
      isAdmin ||
      f.canViewCustomers ||
      f.canViewFinancial ||
      f.canEnterSales
    )
  }
  if (href === "/suppliers") {
    return (
      isAdmin ||
      f.canViewCustomers ||
      f.canViewFinancial ||
      f.canEnterSales
    )
  }
  // Customer Balances / Supplier Balances. Read generously, matching the pages
  // they summarise: anyone who can see the sales or the customers can see what
  // is outstanding on them. Taking the payment is gated separately, inside the
  // page, on `poultry.customer-payments.create`.
  // Customer Credits (351) is the other half of the same customer ledger --
  // money held for them rather than owed by them -- so it reads to the same people.
  if (href === "/customer-balances" || href === "/customer-credits") {
    return isAdmin || f.canViewFinancial || f.canEnterSales || f.canViewCustomers
  }
  // Supplier Credits (370) is the other half of the supplier ledger -- money
  // a supplier holds for us -- so it reads to the same people.
  if (href === "/supplier-balances" || href === "/supplier-credits") {
    return isAdmin || f.canViewFinancial || f.canEnterExpenses || f.canViewCustomers
  }
  // Supplier Payments is the same audience as Supplier Balances -- it is the
  // paid side of the same ledger. Reversing is gated separately, inside the
  // page, on poultry.supplier-payments.reverse.
  if (href === "/supplier-payments") {
    return isAdmin || f.canViewFinancial || f.canEnterExpenses || f.canViewCustomers
  }
  if (href === "/billing") {
    return options?.tempShowPayments === true || isAdmin || f.canViewFinancial
  }
  // Profit & Loss, both skins. /poultry-profit-loss is the Money row one under
  // Cash Flow; /poultry/reports/profit-loss is the same statement in the report
  // catalogue. They show the same figures, so they read to the same people:
  // whoever can see EITHER the financial pages or the reports.
  //
  // This list is DEFAULT-DENY. Without a rule here the row silently never
  // renders, which is exactly what would have happened when the Money row moved
  // to its own route.
  if (href === "/poultry-profit-loss" || href === "/poultry/reports/profit-loss") {
    return isAdmin || f.canViewFinancial || f.canViewReports
  }
  // 481 Egg Cost & Profit Analyzer: costs, payroll and margins -- the same
  // readers as Profit & Loss (the API maps it to poultry.reports too).
  if (href === "/egg-cost-analyzer") return isAdmin || f.canViewFinancial || f.canViewReports

  // ---- Generic Company financial routes ----
  // Same deny-by-default pattern: staff only see pages whose flag they hold.
  if (href === "/generic-pos" || href === "/generic-pos?tab=sales" || href === "/generic-sales" || href === "/generic-sales/new") return f.canEnterSales
  if (href === "/generic-expenses" || href === "/recurring-expenses") return f.canEnterExpenses
  if (href === "/generic-cash-flow" || href === "/generic-financial-activity") return f.canViewCashLedger
  if (href === "/generic-cash" || href === "/generic-cash-transfers" || href === "/generic-cash-reconciliation") return f.canViewCashLedger
  if (href === "/generic-owner-money" || href === "/generic-employee-loans" || href === "/generic-employee-credit") return f.canViewCashLedger
  if (href === "/generic-profit-loss") return isAdmin || f.canViewFinancial || f.canViewReports
  if (href === "/generic-daily-closings") return f.canViewCashLedger
  // The Customers list follows View Customers (or the Financial umbrella).
  // Enter Sales alone does not show it: the sale form picks customers itself,
  // so an admin can hide the list from someone who only records sales.
  if (href === "/generic-customers") return isAdmin || f.canViewCustomers || f.canViewFinancial
  if (href === "/generic-customer-payments") {
    return isAdmin || f.canViewCustomers || f.canViewFinancial || f.canEnterSales
  }
  if (href === "/generic-customer-balances") {
    return isAdmin || f.canViewFinancial || f.canEnterSales || f.canViewCustomers
  }
  if (href === "/generic-suppliers" || href === "/generic-supplier-payments") {
    return isAdmin || f.canViewFinancial || f.canEnterExpenses || f.canViewCustomers
  }
  if (href === "/generic-customer-credits") {
    return isAdmin || f.canViewFinancial || f.canEnterSales || f.canViewCustomers
  }
  if (href === "/generic-supplier-credits") {
    return isAdmin || f.canViewFinancial || f.canEnterExpenses || f.canViewCustomers
  }
  if (href === "/generic-supplier-balances") {
    return isAdmin || f.canViewFinancial || f.canEnterExpenses || f.canViewCustomers
  }
  if (href === "/generic-payroll" || href === "/generic-staff-payments") return f.canViewCashLedger
  if (href === "/generic-loans") return f.canViewCashLedger
  if (href === "/generic-deferred-costs") return isAdmin || f.canViewFinancial
  if (href === "/generic-assets") return isAdmin || f.canViewFinancial
  if (href === "/generic-reports") return isAdmin || f.canViewReports
  // 482 Projects & Contracts: project money is financial reporting -- the same
  // readers as Profit & Loss. Creating projects and linking older transactions
  // change what reports show, so they need the Financial umbrella.
  if (href === "/generic-projects" || href === "/generic-projects/compare") {
    return Boolean(isAdmin || f.canViewFinancial || f.canViewReports)
  }
  if (href === "/generic-projects/new" || href === "/generic-projects/link") return Boolean(isAdmin || f.canViewFinancial)
  // Invoice Documents (494): same audience as Sales and Customer Balances —
  // whoever can enter or review sales should see the invoices.
  if (href === "/generic-invoices" || href === "/generic-invoice-documents") {
    return isAdmin || f.canViewFinancial || f.canEnterSales || f.canViewCustomers
  }
  if (href === "/generic-coupons") return isAdmin || f.canEnterSales
  // 545 Partners & Capital: who owns the business and what each partner is
  // owed is the most sensitive money in the company. No legacy flag opens it;
  // staff get it only through an explicit Staff Page Access grant (IAM).
  if (href === "/generic-partners" || href === "/generic-partners/setup" || href === "/generic-partners/link"
      || href === "/generic-reports/partnership") return Boolean(isAdmin)
  if (href === "/generic-setup" || href === "/generic-settings" || href === "/generic-business-features" || href === "/generic-financial-settings") return isAdmin

  // Customer Orders & Delivery (642-650)
  if (href === "/generic-customer-orders" || href === "/generic-customer-orders/new") return isAdmin || f.canEnterSales || f.canViewCustomers
  if (href === "/generic-tax-management") return isAdmin || f.canViewFinancial
  if (href === "/generic-tax-settings") return isAdmin

  return false
}

export function canAccessCustomersPage(
  featureAccess: FeatureAccessPermissions,
  isAdmin: boolean
): boolean {
  return isFinancialNavItemVisible("/customers", featureAccess, isAdmin)
}

export function canAccessSuppliersPage(
  featureAccess: FeatureAccessPermissions,
  isAdmin: boolean
): boolean {
  return isFinancialNavItemVisible("/suppliers", featureAccess, isAdmin)
}
