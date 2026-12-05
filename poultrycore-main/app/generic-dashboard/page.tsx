"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import {
  TrendingUp, TrendingDown, ShoppingCart, Wallet, Boxes, Users, Truck,
  AlertTriangle, Loader2, ShoppingBag, FileText, Plus, ArrowLeft,
  Smartphone, Wrench, Shield, CreditCard,
  Cake, BookOpen, Factory, Package, Tag, Repeat, Timer,
  Pill, Car, Shirt, CheckCircle2, FileCheck,
} from "lucide-react"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import { getDashboard, type GenericDashboard } from "@/lib/api/generic"
import { getBusinessTemplateFor } from "@/lib/api/generic-subscriptions"
import { getElectronicsDashboard, type ElectronicsDashboard } from "@/lib/api/generic-electronics"
import { getBakeryDashboard, type BakeryDashboard } from "@/lib/api/generic-bakery"
import { getWholesalerDashboard, type WholesalerDashboard } from "@/lib/api/generic-wholesaler"
import { getGroceryDashboard, type GroceryDashboard } from "@/lib/api/generic-grocery"
import { getPharmacyDashboard, type PharmacyDashboard } from "@/lib/api/generic-pharmacy"
import { getCarDashboard, type CarDashboard } from "@/lib/api/generic-cars"
import { getClothingDashboard, type ClothingDashboard } from "@/lib/api/generic-clothing"
import { useGenericModules } from "@/hooks/use-generic-modules"
import { GenericSubscriptionDashboard } from "@/components/generic/subscription-dashboard"
import { useDashboardMoney } from "@/hooks/use-dashboard-money"

function fmtMoney(n: number) {
  return new Intl.NumberFormat(undefined, { style: "currency", currency: "GHS", maximumFractionDigits: 2 }).format(n)
}

export default function GenericDashboardPage() {
  const router = useRouter()
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const activeFarmName = useAuthStore((s) => s.activeFarmName)
  const logout = useLogout()
  const { toast } = useToast()
  // Page access: sales, profit, cash and debt figures need "Dashboard money figures" (test 20).
  const showMoney = useDashboardMoney()
  const [data, setData] = useState<GenericDashboard | null>(null)
  const [elecDash, setElecDash] = useState<ElectronicsDashboard | null>(null)
  const [bakeryDash, setBakeryDash] = useState<BakeryDashboard | null>(null)
  const [wholesalerDash, setWholesalerDash] = useState<WholesalerDashboard | null>(null)
  const [groceryDash, setGroceryDash] = useState<GroceryDashboard | null>(null)
  const [pharmacyDash, setPharmacyDash] = useState<PharmacyDashboard | null>(null)
  const [carDash, setCarDash] = useState<CarDashboard | null>(null)
  const [clothingDash, setClothingDash] = useState<ClothingDashboard | null>(null)
  const [loading, setLoading] = useState(true)

  // A subscription business gets a different dashboard, not the same one with
  // different numbers -- see components/generic/subscription-dashboard.tsx.
  // Until the template has loaded neither is fetched: firing the retail
  // dashboard and then throwing it away is a wasted round trip on every visit.
  const modules = useGenericModules()
  const showSubscription = modules.isSubscriptionBusiness
  const activeFarmId = useAuthStore((s) => s.activeFarmId)

  // Signup template redirect: if the user just registered with a specific
  // business type (e.g. Pharmacy), the registration only created a bare
  // Generic company. On first dashboard visit, detect the missing template
  // and auto-redirect to the setup wizard with the chosen industry.
  useEffect(() => {
    if (!activeFarmId || activeFarmType !== "Generic") return
    const industry = localStorage.getItem("vc.signup.industryTemplate")
    if (!industry) return
    void getBusinessTemplateFor(activeFarmId).then((t) => {
      if (t?.genericIndustryTemplate) {
        localStorage.removeItem("vc.signup.industryTemplate")
        localStorage.removeItem("vc.signup.businessTypeId")
        return
      }
      localStorage.removeItem("vc.signup.industryTemplate")
      localStorage.removeItem("vc.signup.businessTypeId")
      router.push(`/generic-setup/wizard?industry=${encodeURIComponent(industry)}`)
    }).catch(() => {
      localStorage.removeItem("vc.signup.industryTemplate")
      localStorage.removeItem("vc.signup.businessTypeId")
    })
  }, [activeFarmId, activeFarmType, router])

  useEffect(() => {
    // activeFarmType is null on first render before Zustand persist rehydrates.
    // Firing the API call during that window pulls farmId from localStorage —
    // which may belong to a Water/Poultry company — causing a 409 "Farm '...'
    // is not a Generic company" toast right before the redirect below kicks in.
    // Wait until hydration completes.
    if (activeFarmType === null || activeFarmType === undefined) return
    if (activeFarmType !== "Generic") {
      router.replace("/dashboard")
      return
    }
    if (modules.isLoading || showSubscription) return
    let cancelled = false
    ;(async () => {
      try {
        const ind = modules.industry
        const [d, ed, bd, wd, gd, pd, cd, cld] = await Promise.all([
          getDashboard(),
          ind === "ElectronicsShop" ? getElectronicsDashboard().catch(() => null) : Promise.resolve(null),
          ind === "Bakery" ? getBakeryDashboard().catch(() => null) : Promise.resolve(null),
          ind === "Wholesaler" ? getWholesalerDashboard().catch(() => null) : Promise.resolve(null),
          ind === "Grocery" ? getGroceryDashboard().catch(() => null) : Promise.resolve(null),
          ind === "Pharmacy" ? getPharmacyDashboard().catch(() => null) : Promise.resolve(null),
          ind === "CarDealership" ? getCarDashboard().catch(() => null) : Promise.resolve(null),
          ind === "Clothing" ? getClothingDashboard().catch(() => null) : Promise.resolve(null),
        ])
        if (!cancelled) {
          setData(d); setElecDash(ed); setBakeryDash(bd); setWholesalerDash(wd); setGroceryDash(gd)
          setPharmacyDash(pd); setCarDash(cd); setClothingDash(cld)
        }
      } catch (e: any) {
        if (!cancelled) {
          toast({ title: "Could not load dashboard", description: e?.message ?? String(e), variant: "destructive" })
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => { cancelled = true }
  }, [activeFarmType, router, toast, modules.isLoading, showSubscription])

  const today = data?.today
  const week  = data?.week
  const cash  = data?.cashAccounts ?? []
  const alerts = data?.alerts
  const yesterdayDelta = today ? today.todaySales - today.yesterdaySales : 0

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6">
          {showSubscription ? (
            <GenericSubscriptionDashboard companyName={activeFarmName} />
          ) : (
          <>
          <div className="mb-6 flex items-end justify-between flex-wrap gap-2">
            <div>
              <button onClick={() => router.back()} className="rounded-full p-1 hover:bg-slate-200 transition" title="Go back"><ArrowLeft className="w-5 h-5 text-slate-600" /></button>
              <h1 className="text-2xl font-semibold text-slate-900 flex items-center gap-2">
                <ShoppingBag className="h-6 w-6 text-emerald-600" />
                {activeFarmName ?? "Business"} dashboard
              </h1>
              <p className="text-sm text-slate-500">Today, this week and what needs your attention.</p>
            </div>
            <div className="flex gap-2 flex-wrap">
              <Button asChild size="sm"><Link href="/generic-sales/new"><Plus className="h-4 w-4 mr-1" />New sale</Link></Button>
              <Button asChild size="sm" variant="outline"><Link href="/generic-daily-closings"><FileText className="h-4 w-4 mr-1" />Daily closing</Link></Button>
            </div>
          </div>

          {loading ? (
            <div className="flex items-center gap-2 text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
          ) : !data ? (
            <p className="text-slate-500">No data yet.</p>
          ) : (
            <>
              {/* Headline cards */}
              {showMoney && <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
                <MetricCard
                  title="Today's sales"
                  value={fmtMoney(today!.todaySales)}
                  hint={
                    <span className="flex items-center gap-1">
                      {yesterdayDelta >= 0 ? <TrendingUp className="h-3 w-3 text-emerald-600" /> : <TrendingDown className="h-3 w-3 text-rose-600" />}
                      vs {fmtMoney(today!.yesterdaySales)} yesterday
                    </span>
                  }
                  accent="emerald"
                />
                <MetricCard title="Today's expenses"   value={fmtMoney(today!.todayExpenses)}      hint={`Purchases paid: ${fmtMoney(today!.todayPurchasesPaid)}`} accent="amber" />
                <MetricCard title="Today's profit"      value={fmtMoney(today!.todayGrossProfit)}   hint="Sales − expenses (gross)" accent="sky" />
                <MetricCard title="Cash at hand"        value={fmtMoney(today!.cashAtHand)}         hint={`${cash.filter((a) => a.isActive).length} active account(s)`} accent="slate" />
              </div>}

              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
                {showMoney && <MetricCard title="Inventory value" value={fmtMoney(today!.inventoryValue)} hint="At cost price" accent="cyan" icon={Boxes} />}
                {showMoney && <MetricCard title="Customer debt"   value={fmtMoney(today!.customerDebt)}   hint={`${alerts!.customersOwingCount} customer(s) owing`} accent="rose"  icon={Users}  />}
                {showMoney && <MetricCard title="Supplier debt"   value={fmtMoney(today!.supplierDebt)}   hint={`${alerts!.suppliersOwedCount} supplier(s) owed`}  accent="orange" icon={Truck}  />}
                <MetricCard
                  title="Low stock"
                  value={`${alerts!.lowStockCount}`}
                  hint="Products at/below minimum"
                  accent={alerts!.lowStockCount > 0 ? "rose" : "emerald"}
                  icon={AlertTriangle}
                />
              </div>

              {/* This week + cash accounts */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-4">
                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-xs uppercase tracking-wide text-slate-500">This week (last 7 days)</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="grid grid-cols-2 gap-x-4 gap-y-3">
                      <KV label="Sales"           value={fmtMoney(week!.weekSales)} />
                      <KV label="Expenses"        value={fmtMoney(week!.weekExpenses)} />
                      <KV label="Purchases paid"  value={fmtMoney(week!.weekPurchasesPaid)} />
                      <KV label="Gross profit"    value={fmtMoney(week!.weekGrossProfit)} valueClass="text-emerald-700" />
                    </div>
                    <hr className="my-4" />
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <div className="text-xs text-slate-500">Top selling</div>
                        <div>
                          {week!.topSellingItem ? (
                            <>
                              <span className="font-medium">{week!.topSellingItem}</span>
                              <span className="text-slate-500"> — {week!.topSellingQuantity} sold</span>
                            </>
                          ) : (
                            <span className="text-slate-500">No sales this week.</span>
                          )}
                        </div>
                      </div>
                      <div>
                        <div className="text-xs text-slate-500">Top expense</div>
                        <div>
                          {week!.topExpenseCategory ? (
                            <>
                              <span className="font-medium">{week!.topExpenseCategory}</span>
                              <span className="text-slate-500"> — {fmtMoney(week!.topExpenseAmount)}</span>
                            </>
                          ) : (
                            <span className="text-slate-500">No expenses this week.</span>
                          )}
                        </div>
                      </div>
                    </div>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-xs uppercase tracking-wide text-slate-500 flex items-center gap-2">
                      <Wallet className="h-4 w-4" /> Cash accounts
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    {cash.length === 0 ? (
                      <p className="text-slate-500 text-sm">No cash accounts. Run setup.</p>
                    ) : (
                      <ul className="space-y-2">
                        {cash.map((a) => (
                          <li key={a.genericCashAccountId} className="flex items-center justify-between text-sm">
                            <span>
                              {a.accountName} <span className="text-xs text-slate-400">({a.accountType})</span>
                              {!a.isActive && <Badge variant="outline" className="ml-2">Inactive</Badge>}
                            </span>
                            <span className={`font-semibold ${a.currentBalance < 0 ? "text-rose-600" : ""}`}>
                              {fmtMoney(a.currentBalance)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </CardContent>
                </Card>
              </div>

              {/* Electronics shop widgets */}
              {elecDash && (
                <div className="space-y-3">
                  <h2 className="text-sm font-semibold text-slate-700 flex items-center gap-1.5">
                    <Smartphone className="h-4 w-4" /> Phone Shop Overview
                  </h2>
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                    <MetricCard title="Devices in stock" value={String(elecDash.devicesInStock)} icon={Smartphone} accent="sky"
                      hint={showMoney ? `Value: ${fmtMoney(elecDash.stockValue)}` : undefined} />
                    <MetricCard title="Active repairs" value={String(elecDash.activeRepairs)} icon={Wrench} accent="orange"
                      hint={elecDash.readyRepairs > 0 ? `${elecDash.readyRepairs} ready for collection` : undefined} />
                    <MetricCard title="Warranties" value={String(elecDash.activeWarranties)} icon={Shield} accent="emerald"
                      hint={elecDash.expiringWarranties > 0 ? `${elecDash.expiringWarranties} expiring in 30 days` : undefined} />
                    <MetricCard title="Installments" value={String(elecDash.activeInstallments)} icon={CreditCard} accent="amber"
                      hint={showMoney ? `Balance: ${fmtMoney(elecDash.installmentBalance)}` : elecDash.overdueInstallments > 0 ? `${elecDash.overdueInstallments} overdue` : undefined} />
                  </div>
                </div>
              )}

              {/* Bakery widgets */}
              {bakeryDash && (
                <div className="space-y-3">
                  <h2 className="text-sm font-semibold text-slate-700 flex items-center gap-1.5">
                    <Cake className="h-4 w-4" /> Bakery Overview
                  </h2>
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                    <MetricCard title="Recipes" value={String(bakeryDash.totalRecipes)} icon={BookOpen} accent="amber"
                      hint={showMoney ? `Avg cost/unit: ${fmtMoney(bakeryDash.avgCostPerUnit)}` : undefined} />
                    <MetricCard title="Today's batches" value={String(bakeryDash.todayBatches)} icon={Factory} accent="sky"
                      hint={`${bakeryDash.todayProduced} units produced`} />
                    <MetricCard title="Pending orders" value={String(bakeryDash.pendingOrders)} icon={Cake} accent="orange"
                      hint={showMoney ? `Revenue: ${fmtMoney(bakeryDash.orderRevenue)}` : `${bakeryDash.todayDeliveries} delivering today`} />
                    <MetricCard title="Today's waste" value={String(bakeryDash.todayWaste)} icon={AlertTriangle}
                      accent={bakeryDash.todayWaste > 0 ? "rose" : "emerald"}
                      hint={showMoney ? `Cost: ${fmtMoney(bakeryDash.todayWasteCost)}` : undefined} />
                  </div>
                </div>
              )}

              {/* Wholesaler widgets */}
              {wholesalerDash && (
                <div className="space-y-3">
                  <h2 className="text-sm font-semibold text-slate-700 flex items-center gap-1.5">
                    <Truck className="h-4 w-4" /> Wholesale & Distribution Overview
                  </h2>
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                    <MetricCard title="Customers" value={String(wholesalerDash.totalCustomers)} icon={Users} accent="sky"
                      hint={`${wholesalerDash.territories} territories`} />
                    <MetricCard title="Active reps" value={String(wholesalerDash.activeReps)} icon={Users} accent="emerald"
                      hint={`${wholesalerDash.priceTiers} price tiers`} />
                    <MetricCard title="Pending returns" value={String(wholesalerDash.pendingReturns)} icon={Repeat}
                      accent={wholesalerDash.pendingReturns > 0 ? "orange" : "emerald"}
                      hint={showMoney ? `Value: ${fmtMoney(wholesalerDash.returnsValue)}` : undefined} />
                    <MetricCard title="Active load-outs" value={String(wholesalerDash.activeLoadouts)} icon={Truck} accent="amber"
                      hint={showMoney ? `Revenue: ${fmtMoney(wholesalerDash.loadoutRevenue)}` : `${wholesalerDash.needsReorder} needs reorder`} />
                  </div>
                </div>
              )}

              {/* Grocery widgets */}
              {groceryDash && (
                <div className="space-y-3">
                  <h2 className="text-sm font-semibold text-slate-700 flex items-center gap-1.5">
                    <ShoppingBag className="h-4 w-4" /> Grocery Overview
                  </h2>
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                    <MetricCard title="Products" value={String(groceryDash.totalProducts)} icon={Package} accent="sky"
                      hint={`${groceryDash.reorderTemplates} reorder templates`} />
                    <MetricCard title="Expiring soon" value={String(groceryDash.expiringIn7Days)} icon={Timer}
                      accent={groceryDash.expiringIn7Days > 0 ? "orange" : "emerald"}
                      hint={`${groceryDash.expiringIn14Days} in 14 days`} />
                    <MetricCard title="Active promos" value={String(groceryDash.activePromos)} icon={Tag} accent="amber"
                      hint={groceryDash.lastStockTake ? `Last stock take: ${new Date(groceryDash.lastStockTake).toLocaleDateString()}` : "No stock take yet"} />
                    <MetricCard title="Monthly shrinkage" value={String(groceryDash.monthlyShrinkageCount)} icon={AlertTriangle}
                      accent={groceryDash.monthlyShrinkageCount > 0 ? "rose" : "emerald"}
                      hint={showMoney ? `Cost: ${fmtMoney(groceryDash.monthlyShrinkage)}` : undefined} />
                  </div>
                </div>
              )}

              {/* Pharmacy widgets */}
              {pharmacyDash && (
                <div className="space-y-3">
                  <h2 className="text-sm font-semibold text-slate-700 flex items-center gap-1.5">
                    <Pill className="h-4 w-4" /> Pharmacy Overview
                  </h2>
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                    <MetricCard title="Medicines" value={String(pharmacyDash.totalMedicines)} icon={Pill} accent="sky"
                      hint={`${pharmacyDash.controlledCount} controlled`} />
                    <MetricCard title="Stock units" value={String(pharmacyDash.totalStock)} icon={Boxes} accent="emerald"
                      hint={showMoney ? `Value: ${fmtMoney(pharmacyDash.stockValue)}` : undefined} />
                    <MetricCard title="Expired batches" value={String(pharmacyDash.expiredBatches)} icon={AlertTriangle}
                      accent={pharmacyDash.expiredBatches > 0 ? "rose" : "emerald"}
                      hint={`${pharmacyDash.expiringIn30Days} expiring in 30 days`} />
                    <MetricCard title="Prescriptions today" value={String(pharmacyDash.prescriptionsToday)} icon={FileCheck} accent="amber"
                      hint={`${pharmacyDash.prescriptionsWeek} this week`} />
                  </div>
                </div>
              )}

              {/* Car Dealership widgets */}
              {carDash && (
                <div className="space-y-3">
                  <h2 className="text-sm font-semibold text-slate-700 flex items-center gap-1.5">
                    <Car className="h-4 w-4" /> Car Dealership Overview
                  </h2>
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                    <MetricCard title="In stock" value={String(carDash.vehiclesInStock)} icon={Car} accent="sky"
                      hint={`${carDash.totalVehicles} total vehicles`} />
                    <MetricCard title="In transit / clearing" value={String(carDash.vehiclesInTransit)} icon={Truck} accent="amber"
                      hint={`Avg ${carDash.avgDaysInStock} days in stock`} />
                    <MetricCard title="Sold" value={String(carDash.vehiclesSold)} icon={CheckCircle2} accent="emerald"
                      hint={carDash.pendingDvla > 0 ? `${carDash.pendingDvla} pending DVLA` : "All DVLA complete"} />
                    <MetricCard title="Pending cheques" value={String(carDash.pendingCheques)} icon={CreditCard}
                      accent={carDash.pendingCheques > 0 ? "orange" : "emerald"}
                      hint={showMoney ? `Value: ${fmtMoney(carDash.chequesValue)}` : undefined} />
                  </div>
                </div>
              )}

              {/* Clothing widgets */}
              {clothingDash && (
                <div className="space-y-3">
                  <h2 className="text-sm font-semibold text-slate-700 flex items-center gap-1.5">
                    <Shirt className="h-4 w-4" /> Clothing & Shoes Overview
                  </h2>
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                    <MetricCard title="Styles" value={String(clothingDash.totalStyles)} icon={Shirt} accent="sky"
                      hint={`${clothingDash.totalItems} items in catalog`} />
                    <MetricCard title="Stock units" value={String(clothingDash.totalStock)} icon={Boxes} accent="emerald"
                      hint={showMoney ? `Value: ${fmtMoney(clothingDash.stockValue)}` : undefined} />
                    <MetricCard title="Open bales" value={String(clothingDash.openBales)} icon={Package} accent="amber"
                      hint={showMoney && clothingDash.balesCost > 0
                        ? `Recovered: ${fmtMoney(clothingDash.balesRecovered)} / ${fmtMoney(clothingDash.balesCost)}`
                        : undefined} />
                    <MetricCard title="Low stock" value={String(clothingDash.lowStockCount)} icon={AlertTriangle}
                      accent={clothingDash.lowStockCount > 0 ? "rose" : "emerald"}
                      hint="Items at/below minimum" />
                  </div>
                </div>
              )}

              {/* Quick links */}
              <div className="flex flex-wrap gap-2">
                {/* Electronics quick links */}
                {elecDash && elecDash.readyRepairs > 0 && (
                  <Button asChild size="sm" variant="secondary">
                    <Link href="/generic-electronics-repairs?status=Ready">
                      <Wrench className="h-3.5 w-3.5 mr-1" /> {elecDash.readyRepairs} repair(s) ready →
                    </Link>
                  </Button>
                )}
                {elecDash && elecDash.overdueInstallments > 0 && (
                  <Button asChild size="sm" variant="secondary">
                    <Link href="/generic-electronics-installments?status=Active">
                      <CreditCard className="h-3.5 w-3.5 mr-1" /> {elecDash.overdueInstallments} overdue installment(s) →
                    </Link>
                  </Button>
                )}
                {elecDash && elecDash.expiringWarranties > 0 && (
                  <Button asChild size="sm" variant="outline">
                    <Link href="/generic-electronics-warranty">
                      <Shield className="h-3.5 w-3.5 mr-1" /> {elecDash.expiringWarranties} warranty expiring soon →
                    </Link>
                  </Button>
                )}
                {elecDash && elecDash.pendingTradeIns > 0 && (
                  <Button asChild size="sm" variant="outline">
                    <Link href="/generic-electronics-trade-ins">
                      {elecDash.pendingTradeIns} trade-in(s) pending →
                    </Link>
                  </Button>
                )}
                {/* Bakery quick links */}
                {bakeryDash && bakeryDash.pendingOrders > 0 && (
                  <Button asChild size="sm" variant="secondary">
                    <Link href="/generic-bakery-orders?status=Pending">
                      <Cake className="h-3.5 w-3.5 mr-1" /> {bakeryDash.pendingOrders} pending order(s) →
                    </Link>
                  </Button>
                )}
                {bakeryDash && bakeryDash.todayWaste > 0 && (
                  <Button asChild size="sm" variant="outline">
                    <Link href="/generic-bakery-waste">
                      <AlertTriangle className="h-3.5 w-3.5 mr-1" /> {bakeryDash.todayWaste} waste entries today →
                    </Link>
                  </Button>
                )}
                {/* Wholesaler quick links */}
                {wholesalerDash && wholesalerDash.pendingReturns > 0 && (
                  <Button asChild size="sm" variant="secondary">
                    <Link href="/generic-wholesaler-returns?status=Pending">
                      <Repeat className="h-3.5 w-3.5 mr-1" /> {wholesalerDash.pendingReturns} pending return(s) →
                    </Link>
                  </Button>
                )}
                {wholesalerDash && wholesalerDash.needsReorder > 0 && (
                  <Button asChild size="sm" variant="outline">
                    <Link href="/generic-wholesaler-reorder">
                      <Package className="h-3.5 w-3.5 mr-1" /> {wholesalerDash.needsReorder} needs reorder →
                    </Link>
                  </Button>
                )}
                {/* Grocery quick links */}
                {groceryDash && groceryDash.expiringIn7Days > 0 && (
                  <Button asChild size="sm" variant="secondary">
                    <Link href="/generic-grocery-expiry">
                      <Timer className="h-3.5 w-3.5 mr-1" /> {groceryDash.expiringIn7Days} expiring in 7 days →
                    </Link>
                  </Button>
                )}
                {groceryDash && groceryDash.expiredBatches > 0 && (
                  <Button asChild size="sm" variant="outline">
                    <Link href="/generic-grocery-expiry?status=Expired">
                      <AlertTriangle className="h-3.5 w-3.5 mr-1" /> {groceryDash.expiredBatches} expired batch(es) →
                    </Link>
                  </Button>
                )}
                {/* Pharmacy quick links */}
                {pharmacyDash && pharmacyDash.expiredBatches > 0 && (
                  <Button asChild size="sm" variant="secondary">
                    <Link href="/generic-batches?expired=true">
                      <Pill className="h-3.5 w-3.5 mr-1" /> {pharmacyDash.expiredBatches} expired batch(es) →
                    </Link>
                  </Button>
                )}
                {pharmacyDash && pharmacyDash.lowStockCount > 0 && (
                  <Button asChild size="sm" variant="outline">
                    <Link href="/generic-medicines">
                      <AlertTriangle className="h-3.5 w-3.5 mr-1" /> {pharmacyDash.lowStockCount} low-stock medicine(s) →
                    </Link>
                  </Button>
                )}
                {/* Car quick links */}
                {carDash && carDash.pendingDvla > 0 && (
                  <Button asChild size="sm" variant="secondary">
                    <Link href="/generic-cars?status=SoldPendingDvla">
                      <Car className="h-3.5 w-3.5 mr-1" /> {carDash.pendingDvla} pending DVLA →
                    </Link>
                  </Button>
                )}
                {carDash && carDash.pendingCheques > 0 && (
                  <Button asChild size="sm" variant="outline">
                    <Link href="/generic-cars">
                      <CreditCard className="h-3.5 w-3.5 mr-1" /> {carDash.pendingCheques} pending cheque(s) →
                    </Link>
                  </Button>
                )}
                {/* Clothing quick links */}
                {clothingDash && clothingDash.lowStockCount > 0 && (
                  <Button asChild size="sm" variant="secondary">
                    <Link href="/generic-clothing-styles">
                      <Shirt className="h-3.5 w-3.5 mr-1" /> {clothingDash.lowStockCount} low-stock item(s) →
                    </Link>
                  </Button>
                )}
                {alerts!.pendingClosingsCount > 0 && (
                  <Button asChild size="sm" variant="secondary">
                    <Link href="/generic-daily-closings">
                      {alerts!.pendingClosingsCount} pending closing(s) →
                    </Link>
                  </Button>
                )}
                {alerts!.draftSalesCount > 0 && (
                  <Button asChild size="sm" variant="outline">
                    <Link href="/generic-sales?status=Draft">{alerts!.draftSalesCount} draft sale(s) →</Link>
                  </Button>
                )}
                {alerts!.draftExpensesCount > 0 && (
                  <Button asChild size="sm" variant="outline">
                    <Link href="/generic-expenses?status=Draft">{alerts!.draftExpensesCount} draft expense(s) →</Link>
                  </Button>
                )}
                {alerts!.lowStockCount > 0 && (
                  <Button asChild size="sm" variant="outline">
                    <Link href="/generic-products">{alerts!.lowStockCount} low-stock product(s) →</Link>
                  </Button>
                )}
              </div>
            </>
          )}
          </>
          )}
        </main>
      </div>
    </div>
  )
}

function KV({ label, value, valueClass = "" }: { label: string; value: string; valueClass?: string }) {
  return (
    <div className="min-w-0">
      <div className="text-xs text-slate-500">{label}</div>
      <div className={`text-base font-semibold tabular-nums truncate ${valueClass}`}>{value}</div>
    </div>
  )
}

function MetricCard({
  title, value, hint, accent, icon: Icon = ShoppingCart,
}: {
  title: string
  value: React.ReactNode
  hint?: React.ReactNode
  accent: "emerald" | "amber" | "sky" | "slate" | "cyan" | "rose" | "orange"
  icon?: any
}) {
  // Solid-colour icon box with white icon — matches the farm dashboard
  // (see components/dashboard/metrics-cards.tsx). The Generic + Water + Farm
  // dashboards now share one visual language.
  const iconBg: Record<string, string> = {
    emerald: "bg-emerald-600",
    amber:   "bg-amber-500",
    sky:     "bg-sky-600",
    slate:   "bg-slate-600",
    cyan:    "bg-cyan-600",
    rose:    "bg-rose-600",
    orange:  "bg-orange-500",
  }
  return (
    <Card className="bg-white rounded-xl border border-slate-200 shadow-sm">
      <CardContent className="p-4">
        {/* #4a: icon on the title row so the value gets full card width. */}
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-medium text-slate-500 uppercase tracking-wider truncate">{title}</p>
          <div className={`w-8 h-8 rounded-lg ${iconBg[accent]} flex items-center justify-center shrink-0`}>
            <Icon className="w-4 h-4 text-white" />
          </div>
        </div>
        <div className="text-xl sm:text-2xl font-bold text-slate-900 mt-2 leading-tight truncate">{value}</div>
        {hint && <div className="text-xs text-slate-500 mt-1 truncate">{hint}</div>}
      </CardContent>
    </Card>
  )
}
