"use client"
import { Suspense, useCallback, useEffect, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { Plus, Armchair, CalendarCheck, UserCheck, Clock, ShoppingCart, CheckCircle2, X, History, Timer, Layers, Package, DollarSign, Star, Monitor, CreditCard } from "lucide-react"
import { BarbershopShell } from "@/components/generic/barbershop/barbershop-shell"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Label } from "@/components/ui/label"
import {
  type BarbershopWalkin, type BarbershopService, type BarbershopAppointment, type BarbershopLoyalty, type BarbershopMembershipCheck,
  getWalkins, createWalkin, updateWalkin, getServices, getAppointments, updateAppointment,
  getLoyalty, incrementLoyalty, redeemLoyalty, checkMembership, useMembershipVisit,
} from "@/lib/api/generic-barbershop"
import { getCustomers, getStaff, getProducts, createSale, approveSale, createCustomerPayment, approveCustomerPayment, getCashAccounts, type GenericCustomer, type GenericCashAccount, type GenericStaff, type GenericProduct } from "@/lib/api/generic"
import { resolveTax } from "@/lib/api/generic-tax"
import { useGenericModules } from "@/hooks/use-generic-modules"
import { useAuthStore } from "@/lib/store/auth-store"
import { CustomerPicker } from "@/components/generic/customer-picker"
import { companyToday } from "@/lib/regional/business-time"
import { cn } from "@/lib/utils"

export default function Page() { return <Suspense fallback={null}><Content /></Suspense> }

const walkinStatusColor: Record<string, string> = { Waiting: "bg-amber-100 text-amber-800", InChair: "bg-blue-100 text-blue-800", Completed: "bg-green-100 text-green-800" }
const apptStatusColor: Record<string, string> = { Scheduled: "bg-blue-100 text-blue-800", InProgress: "bg-amber-100 text-amber-800", Completed: "bg-green-100 text-green-800", Cancelled: "bg-slate-100 text-slate-600", NoShow: "bg-red-100 text-red-800" }

type Tab = "waiting" | "appointments"
type DoneLine = { itemType: "Service" | "Product"; serviceId: number | null; productId: number | null; name: string; price: string; taxRate: number; taxAmount: number }
const PAY_METHODS = ["Cash", "MoMo", "Card", "Mixed"] as const

function Content() {
  const router = useRouter()
  const { toast } = useToast(); const fmt = useFmt()
  const farmId = useAuthStore((s) => s.activeFarmId) ?? ""
  const modules = useGenericModules()
  const [loading, setLoading] = useState(true)
  const [walkins, setWalkins] = useState<BarbershopWalkin[]>([])
  const [appointments, setAppointments] = useState<BarbershopAppointment[]>([])
  const [services, setServices] = useState<BarbershopService[]>([])
  const [customers, setCustomers] = useState<GenericCustomer[]>([])
  const [cashAccounts, setCashAccounts] = useState<GenericCashAccount[]>([])
  const [staff, setStaff] = useState<GenericStaff[]>([])
  const [products, setProducts] = useState<GenericProduct[]>([])
  const [tab, setTab] = useState<Tab>("waiting")

  // Check-in dialog
  const [dialogOpen, setDialogOpen] = useState(false)
  const [customerType, setCustomerType] = useState<"walkin" | "appointment">("walkin")
  const [selectedApptId, setSelectedApptId] = useState("")
  const [form, setForm] = useState({ genericcustomerid: "", customername: "", serviceid: "", chairnumber: "", amountcharged: "0", tip: "0", notes: "" })
  const [saving, setSaving] = useState(false)

  // "Finish and Record Sale" confirmation dialog
  const [doneDialogOpen, setDoneDialogOpen] = useState(false)
  const [doneTarget, setDoneTarget] = useState<{ type: "walkin"; item: BarbershopWalkin } | { type: "appointment"; item: BarbershopAppointment } | null>(null)
  const [doneLines, setDoneLines] = useState<DoneLine[]>([])
  const [doneTip, setDoneTip] = useState("")
  const [doneNotes, setDoneNotes] = useState("")
  const [donePaymentMethod, setDonePaymentMethod] = useState("Cash")
  const [doneBarber, setDoneBarber] = useState("")
  const [doneSaving, setDoneSaving] = useState(false)
  const [doneTaxLoading, setDoneTaxLoading] = useState(false)
  const [doneLoyalty, setDoneLoyalty] = useState<BarbershopLoyalty | null>(null)
  const [doneMembership, setDoneMembership] = useState<BarbershopMembershipCheck | null>(null)
  const [rewardApplied, setRewardApplied] = useState(false)
  const [membershipApplied, setMembershipApplied] = useState(false)

  const today = companyToday()

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [w, a, s, c, ca, st, pr] = await Promise.all([getWalkins(), getAppointments(), getServices(), getCustomers(), getCashAccounts(), getStaff(), getProducts()])
      setWalkins(w)
      setAppointments(a)
      setServices(s)
      setCustomers(c)
      setCashAccounts(ca)
      setStaff(st.filter((x) => x.isActive && !x.isDeleted))
      setProducts(pr.filter((x) => x.isActive && !x.isDeleted))
    } catch (e: any) { toast({ title: "Could not load", description: e?.message, variant: "destructive" }) }
    finally { setLoading(false) }
  }, [toast])
  useEffect(() => { load() }, [load])

  // Filter today's appointments only
  const todayAppts = appointments.filter((a) => a.appointmentdate?.slice(0, 10) === today)
  const scheduledAppts = todayAppts.filter((a) => a.status === "Scheduled")

  // Stats
  const waiting = walkins.filter((w) => w.status === "Waiting").length
  const inChair = walkins.filter((w) => w.status === "InChair").length
  const completed = walkins.filter((w) => w.status === "Completed").length
  const todayApptCount = todayAppts.length
  const bookedSlots = todayAppts.filter((a) => a.status === "Scheduled" || a.status === "InProgress").length

  // Estimated wait time: avg service duration × waiting count
  const avgDuration = useMemo(() => {
    const active = services.filter((s) => s.isactive && s.duration > 0)
    return active.length > 0 ? Math.round(active.reduce((s, x) => s + x.duration, 0) / active.length) : 20
  }, [services])
  const estWaitMin = waiting * avgDuration

  // Daily summary: today's completed walkins
  const todayCompleted = useMemo(() => walkins.filter((w) => w.status === "Completed" && w.createdat?.slice(0, 10) === today), [walkins, today])
  const todayRevenue = todayCompleted.reduce((s, w) => s + (w.amountcharged ?? 0), 0)
  const todayTips = todayCompleted.reduce((s, w) => s + (w.tip ?? 0), 0)

  // Customer visit count (all-time, for "Regular" badge)
  const customerVisitCount = useMemo(() => {
    const map = new Map<number, number>()
    for (const w of walkins) {
      if (w.status === "Completed" && w.genericcustomerid) {
        map.set(w.genericcustomerid, (map.get(w.genericcustomerid) ?? 0) + 1)
      }
    }
    return map
  }, [walkins])

  // Customer history: completed walkins grouped by customer
  const customerHistory = useMemo(() => {
    const map = new Map<number, BarbershopWalkin[]>()
    for (const w of walkins) {
      if (w.status === "Completed" && w.genericcustomerid) {
        const list = map.get(w.genericcustomerid) ?? []
        list.push(w)
        map.set(w.genericcustomerid, list)
      }
    }
    // Sort each list by date desc and keep last 5
    for (const [k, v] of map) map.set(k, v.sort((a, b) => b.createdat.localeCompare(a.createdat)).slice(0, 5))
    return map
  }, [walkins])

  // Get history for a customer ID
  const getHistory = (customerId: number | null | undefined) => customerId ? customerHistory.get(customerId) ?? [] : []

  // Service bundles: services with category "Bundle" that have component IDs in description
  const bundles = useMemo(() => {
    return services.filter((s) => s.isactive && s.category === "Bundle")
  }, [services])

  // Expand a bundle into component service lines
  const expandBundle = (bundle: BarbershopService): DoneLine[] => {
    try {
      const parsed = JSON.parse(bundle.description ?? "{}")
      const ids: number[] = parsed.services ?? []
      if (ids.length === 0) return [{ itemType: "Service", serviceId: bundle.id, productId: null, name: bundle.servicename, price: String(bundle.price), taxRate: 0, taxAmount: 0 }]
      return ids.map((id) => {
        const svc = services.find((s) => s.id === id)
        return { itemType: "Service" as const, serviceId: svc?.id ?? null, productId: null, name: svc?.servicename ?? bundle.servicename, price: String(svc?.price ?? 0), taxRate: 0, taxAmount: 0 }
      })
    } catch {
      return [{ itemType: "Service", serviceId: bundle.id, productId: null, name: bundle.servicename, price: String(bundle.price), taxRate: 0, taxAmount: 0 }]
    }
  }

  // Open check-in dialog
  const openCheckIn = () => {
    setCustomerType("walkin")
    setSelectedApptId("")
    setForm({ genericcustomerid: "", customername: "", serviceid: "", chairnumber: "", amountcharged: "0", tip: "0", notes: "" })
    setDialogOpen(true)
  }

  // When appointment is selected, auto-fill form
  const onSelectAppointment = (apptIdStr: string) => {
    setSelectedApptId(apptIdStr)
    const appt = todayAppts.find((a) => String(a.id) === apptIdStr)
    if (appt) {
      setForm((f) => ({
        ...f,
        genericcustomerid: appt.genericcustomerid ? String(appt.genericcustomerid) : "",
        customername: appt.customerNameLinked ?? appt.customername ?? "",
        serviceid: appt.serviceid ? String(appt.serviceid) : "",
        chairnumber: appt.chairnumber ? String(appt.chairnumber) : "",
        amountcharged: appt.serviceprice ? String(appt.serviceprice) : "0",
        notes: appt.notes ?? "",
      }))
    }
  }

  // Save check-in (creates a walk-in entry and optionally marks appointment as InProgress)
  const save = async () => {
    setSaving(true)
    try {
      await createWalkin({
        ...form,
        genericcustomerid: form.genericcustomerid && form.genericcustomerid !== "__none__" ? parseInt(form.genericcustomerid) : null,
        serviceid: form.serviceid ? parseInt(form.serviceid) : undefined,
        chairnumber: form.chairnumber ? parseInt(form.chairnumber) : undefined,
        amountcharged: parseFloat(form.amountcharged) || 0,
        tip: parseFloat(form.tip) || 0,
      } as any)
      // If checking in an appointment, mark it InProgress
      if (customerType === "appointment" && selectedApptId) {
        await updateAppointment(parseInt(selectedApptId), { status: "InProgress" } as any).catch(() => {})
      }
      toast({ title: "Customer checked in" })
      setDialogOpen(false)
      load()
    } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) }
    finally { setSaving(false) }
  }

  const setWalkinStatus = async (w: BarbershopWalkin, status: string) => {
    try { await updateWalkin(w.id, { status } as any); toast({ title: `Marked ${status}` }); load() }
    catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) }
  }

  // Resolve tax for a single done-line and update it in place
  const resolveLineTax = useCallback(async (line: DoneLine): Promise<DoneLine> => {
    const itemId = line.itemType === "Product" ? line.productId : line.serviceId
    if (!farmId || !itemId || (parseFloat(line.price) || 0) <= 0) return { ...line, taxRate: 0, taxAmount: 0 }
    try {
      const res = await resolveTax(farmId, { transactionType: "Sale", itemType: line.itemType, itemId })
      if (res.resolvedMode === "NotConfigured" || res.resolvedMode === "None" || res.resolvedRate === 0) return { ...line, taxRate: 0, taxAmount: 0 }
      const amount = parseFloat(line.price) || 0
      const rate = res.resolvedRate
      const tax = res.taxInclusive
        ? Math.round((amount - amount / (1 + rate / 100)) * 100) / 100
        : Math.round(amount * rate / 100 * 100) / 100
      return { ...line, taxRate: rate, taxAmount: tax }
    } catch { return { ...line, taxRate: 0, taxAmount: 0 } }
  }, [farmId])

  // Resolve taxes for all lines
  const resolveAllLineTaxes = useCallback(async (lines: DoneLine[]) => {
    setDoneTaxLoading(true)
    try {
      const resolved = await Promise.all(lines.map(resolveLineTax))
      setDoneLines(resolved)
    } finally { setDoneTaxLoading(false) }
  }, [resolveLineTax])

  // Add a service line
  const addDoneLine = () => setDoneLines((ls) => [...ls, { itemType: "Service", serviceId: null, productId: null, name: "", price: "0", taxRate: 0, taxAmount: 0 }])
  const addProductLine = (p: GenericProduct) => setDoneLines((ls) => [...ls, { itemType: "Product", serviceId: null, productId: p.genericProductId, name: p.productName, price: String(p.sellingPrice ?? 0), taxRate: 0, taxAmount: 0 }])

  // Update a service line (pick from service list)
  const updateDoneLineService = (idx: number, serviceIdStr: string) => {
    const svc = services.find((s) => String(s.id) === serviceIdStr)
    setDoneLines((ls) => {
      const copy = [...ls]
      copy[idx] = { itemType: "Service", serviceId: svc?.id ?? null, productId: null, name: svc?.servicename ?? "", price: String(svc?.price ?? 0), taxRate: 0, taxAmount: 0 }
      resolveAllLineTaxes(copy)
      return copy
    })
  }

  // Update a line's price
  const updateDoneLinePrice = (idx: number, price: string) => {
    setDoneLines((ls) => {
      const copy = [...ls]
      copy[idx] = { ...copy[idx], price }
      return copy
    })
  }

  // Remove a line
  const removeDoneLine = (idx: number) => setDoneLines((ls) => ls.filter((_, i) => i !== idx))

  // Apply loyalty reward: zero out first service or apply discount %
  const applyReward = () => {
    if (!doneLoyalty || !doneLoyalty.rewardearned || rewardApplied) return
    const discountPct = doneLoyalty.discountpercent ?? 100
    setDoneLines((ls) => {
      if (ls.length === 0) return ls
      const copy = [...ls]
      const original = parseFloat(copy[0].price) || 0
      const discounted = discountPct >= 100 ? 0 : Math.round(original * (1 - discountPct / 100) * 100) / 100
      copy[0] = { ...copy[0], price: String(discounted) }
      return copy
    })
    setRewardApplied(true)
    toast({ title: "Reward applied!", description: discountPct >= 100 ? "First service is free" : `${discountPct}% discount applied to first service` })
  }

  // Apply membership: zero out all service lines (covered by plan)
  const applyMembership = () => {
    if (!doneMembership?.isValid || membershipApplied) return
    setDoneLines((ls) => ls.map((l) => l.itemType === "Service" ? { ...l, price: "0" } : l))
    setMembershipApplied(true)
    toast({ title: "Membership applied!", description: `Services covered by ${doneMembership.planname}` })
  }

  // Computed totals
  const doneSubtotal = doneLines.reduce((s, l) => s + (parseFloat(l.price) || 0), 0)
  const doneTipNum = parseFloat(doneTip) || 0
  const doneTotalTax = doneLines.reduce((s, l) => s + l.taxAmount, 0)
  const doneGrandTotal = doneSubtotal + doneTipNum + doneTotalTax

  // Open the "Finish and Record Sale" confirmation popup
  const openDonePopup = (target: typeof doneTarget) => {
    if (!target) return
    const item = target.item
    const price = target.type === "walkin"
      ? ((item as BarbershopWalkin).amountcharged ?? (item as BarbershopWalkin).serviceprice ?? 0)
      : ((item as BarbershopAppointment).serviceprice ?? 0)
    const tip = target.type === "walkin" ? (item as BarbershopWalkin).tip ?? 0 : 0
    const serviceId = ("serviceid" in item ? item.serviceid : null) ?? null
    const serviceName = ("servicename" in item ? item.servicename : null) ?? "Barbershop service"
    const firstLine: DoneLine = { itemType: "Service", serviceId, productId: null, name: serviceName, price: String(price), taxRate: 0, taxAmount: 0 }
    setDoneTarget(target)
    setDoneLines([firstLine])
    setDoneTip(String(tip))
    setDoneNotes("")
    setDonePaymentMethod("Cash")
    setDoneBarber("")
    setDoneLoyalty(null)
    setDoneMembership(null)
    setRewardApplied(false)
    setMembershipApplied(false)
    setDoneDialogOpen(true)
    resolveAllLineTaxes([firstLine])
    // Fetch loyalty + membership status for linked customer
    const custId = item.genericcustomerid
    if (custId) {
      getLoyalty(custId).then(setDoneLoyalty).catch(() => {})
      checkMembership(custId).then(setDoneMembership).catch(() => {})
    }
  }

  // Execute "Finish and Record Sale": mark done + create + approve sale + post payment
  const executeDoneAndRecord = async () => {
    if (!doneTarget || doneLines.length === 0) return
    setDoneSaving(true)
    try {
      const item = doneTarget.item
      const barberStaff = doneBarber && doneBarber !== "__none__" ? staff.find((s) => String(s.genericStaffId) === doneBarber) : null
      const barberLabel = barberStaff ? `${barberStaff.firstName} ${barberStaff.lastName}`.trim() : ""

      // 1. Mark as completed
      if (doneTarget.type === "walkin") {
        await updateWalkin(item.id, { status: "Completed", amountcharged: doneSubtotal, tip: doneTipNum } as any)
      } else {
        await updateAppointment(item.id, { status: "Completed" } as any)
      }

      // 2. Build sale
      const customerId = item.genericcustomerid ?? null
      const customerName = ("customerNameLinked" in item ? item.customerNameLinked : null) ?? ("customername" in item ? item.customername : null) ?? ""
      const chairNo = ("chairnumber" in item ? item.chairnumber : null)

      const defaultAccId = modules.businessSettings?.defaultCashAccountForPayments
      const defaultAccount = defaultAccId ? cashAccounts.find((a) => a.genericCashAccountId === defaultAccId && a.isActive) : null
      const cashAccount = defaultAccount ?? cashAccounts.find((a) => a.isActive)

      const notesParts: string[] = []
      if (doneNotes) notesParts.push(doneNotes)
      else {
        const svcNames = doneLines.map((l) => l.name).filter(Boolean).join(", ")
        notesParts.push(`Barbershop: ${svcNames || "service"}`)
      }
      if (chairNo) notesParts.push(`Chair ${chairNo}`)
      if (barberLabel) notesParts.push(`Barber: ${barberLabel}`)
      if (doneTipNum > 0) notesParts.push(`Tip: ${doneTipNum}`)

      // Build sale items — one per line, plus a tip line if present
      const saleItems = doneLines.map((l) => ({
        itemType: l.itemType as "Service" | "Product",
        ...(l.itemType === "Product" && l.productId ? { genericProductId: l.productId } : {}),
        description: l.name || (l.itemType === "Product" ? "Product" : "Barbershop service"),
        quantity: 1,
        unitPrice: parseFloat(l.price) || 0,
        discountAmount: 0,
        ...(l.taxRate > 0 ? { taxRate: l.taxRate, taxAmount: l.taxAmount } : {}),
      }))
      if (doneTipNum > 0) {
        saleItems.push({ itemType: "Service" as const, description: "Tip", quantity: 1, unitPrice: doneTipNum, discountAmount: 0 })
      }

      const saleResult = await createSale({
        saleDate: today,
        genericCustomerId: customerId,
        salesType: "Walk-in",
        salesChannel: "Barbershop",
        headerDiscountAmount: 0,
        taxAmount: doneTotalTax,
        amountPaid: doneGrandTotal,
        paymentMethod: donePaymentMethod,
        genericCashAccountId: cashAccount?.genericCashAccountId,
        notes: notesParts.join(" · "),
        items: saleItems,
      })

      // 3. Auto-approve the sale
      const saleId = saleResult?.genericSaleId
      if (saleId) {
        await approveSale(saleId).catch(() => {})

        // 4. Post customer payment
        if (customerId) {
          try {
            const payment = await createCustomerPayment({
              genericCustomerId: customerId,
              amount: doneGrandTotal,
              paymentMethod: donePaymentMethod,
              genericCashAccountId: cashAccount?.genericCashAccountId,
              linkedSaleId: saleId,
              paymentDate: today,
              notes: `Barbershop sale #${saleId}${barberLabel ? ` (${barberLabel})` : ""}`,
            })
            if (payment?.genericCustomerPaymentId) {
              await approveCustomerPayment(payment.genericCustomerPaymentId).catch(() => {})
            }
          } catch { /* best-effort */ }
        }
      }

      // 5. Loyalty: increment visit + auto-redeem if reward was applied
      if (customerId) {
        try {
          const loyaltyResult = await incrementLoyalty(customerId)
          if (loyaltyResult?.rewardearned && !rewardApplied) {
            toast({ title: "Reward earned!", description: `${customerName || "Customer"} earned a reward after ${loyaltyResult.totalvisits} visits! It will be available on their next checkout.` })
          }
        } catch { /* best-effort */ }
        // Redeem the reward if it was applied to this sale
        if (rewardApplied) {
          try { await redeemLoyalty(customerId) } catch { /* best-effort */ }
        }
      }

      // 6. Use membership visit if membership was applied
      if (membershipApplied && doneMembership?.membershipId) {
        try { await useMembershipVisit(doneMembership.membershipId) } catch { /* best-effort */ }
      }

      toast({ title: "Sale recorded", description: `${customerName || "Customer"} — ${fmt(doneSubtotal + doneTipNum)}${doneTotalTax > 0 ? ` + ${fmt(doneTotalTax)} tax` : ""}` })
      setDoneDialogOpen(false)
      load()
    } catch (e: any) {
      toast({ title: "Error recording sale", description: e?.message, variant: "destructive" })
    } finally { setDoneSaving(false) }
  }

  // Navigate to New Sale page pre-populated (full record sale for multiple services)
  const fullRecordSale = (w: BarbershopWalkin) => {
    sessionStorage.setItem("barbershop_sale_prefill", JSON.stringify({
      customerId: w.genericcustomerid ?? null,
      customerName: w.customerNameLinked ?? w.customername ?? "",
      serviceName: w.servicename ?? "",
      servicePrice: w.amountcharged ?? w.serviceprice ?? 0,
      notes: `Barbershop service${w.chairnumber ? ` (Chair ${w.chairnumber})` : ""}`,
    }))
    router.push("/generic-sales/new?from=barbershop")
  }

  const fullRecordSaleAppt = (a: BarbershopAppointment) => {
    sessionStorage.setItem("barbershop_sale_prefill", JSON.stringify({
      customerId: a.genericcustomerid ?? null,
      customerName: a.customerNameLinked ?? a.customername ?? "",
      serviceName: a.servicename ?? "",
      servicePrice: a.serviceprice ?? 0,
      notes: `Barbershop appointment${a.chairnumber ? ` (Chair ${a.chairnumber})` : ""}`,
    }))
    router.push("/generic-sales/new?from=barbershop")
  }

  const markApptStatus = async (a: BarbershopAppointment, status: string) => {
    try { await updateAppointment(a.id, { status } as any); toast({ title: `Marked ${status}` }); load() }
    catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) }
  }

  return (
    <BarbershopShell title="Reception Area" subtitle="Check in and manage today's customers">
      {/* Stats cards */}
      {/* Queue stats */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg border bg-white p-3">
          <p className="text-xs text-slate-500">Waiting</p>
          <p className="text-lg font-semibold text-amber-600">{waiting}</p>
        </div>
        <div className="rounded-lg border bg-white p-3">
          <p className="text-xs text-slate-500">In Chair</p>
          <p className="text-lg font-semibold text-blue-600">{inChair}</p>
        </div>
        <div className="rounded-lg border bg-white p-3">
          <div className="flex items-center gap-1 text-xs text-slate-500"><Timer className="h-3 w-3" /> Est. Wait</div>
          <p className="text-lg font-semibold text-orange-600">{waiting === 0 ? "No wait" : `~${estWaitMin} min`}</p>
        </div>
        <div className="rounded-lg border bg-white p-3">
          <p className="text-xs text-slate-500">Appointments</p>
          <p className="text-lg font-semibold text-blue-600">{todayApptCount} <span className="text-xs font-normal text-slate-400">({bookedSlots} open)</span></p>
        </div>
      </div>

      {/* Daily summary */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg border bg-white p-3">
          <div className="flex items-center gap-1 text-xs text-slate-500"><DollarSign className="h-3 w-3" /> Today's Revenue</div>
          <p className="text-lg font-semibold text-emerald-600">{fmt(todayRevenue)}</p>
        </div>
        <div className="rounded-lg border bg-white p-3">
          <p className="text-xs text-slate-500">Today's Tips</p>
          <p className="text-lg font-semibold text-blue-600">{fmt(todayTips)}</p>
        </div>
        <div className="rounded-lg border bg-white p-3">
          <p className="text-xs text-slate-500">Completed Today</p>
          <p className="text-lg font-semibold text-green-600">{todayCompleted.length}</p>
        </div>
        <div className="rounded-lg border bg-white p-3 flex items-center justify-center">
          <Button variant="outline" size="sm" onClick={() => window.open("/generic-barbershop-queue", "_blank")} className="text-xs">
            <Monitor className="h-3.5 w-3.5 mr-1" /> Queue Display
          </Button>
        </div>
      </div>

      {/* Action bar + tabs */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex gap-1 rounded-lg border bg-white p-1">
          <button onClick={() => setTab("waiting")} className={cn("flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm transition", tab === "waiting" ? "bg-amber-700 text-white" : "text-slate-600 hover:bg-slate-100")}>
            <Clock className="h-4 w-4" /> Waiting Queue
          </button>
          <button onClick={() => setTab("appointments")} className={cn("flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm transition", tab === "appointments" ? "bg-amber-700 text-white" : "text-slate-600 hover:bg-slate-100")}>
            <CalendarCheck className="h-4 w-4" /> Today's Appointments
          </button>
        </div>
        <Button className="bg-amber-700 hover:bg-amber-800" onClick={openCheckIn}>
          <Plus className="h-4 w-4 mr-1" /> Check In
        </Button>
      </div>

      {/* TAB: Waiting Queue */}
      {tab === "waiting" && (
        loading ? <div className="h-32 animate-pulse rounded-lg bg-slate-200" />
        : walkins.length === 0
        ? <div className="rounded-lg border bg-white p-8 text-center"><Armchair className="mx-auto h-10 w-10 text-slate-300" /><p className="mt-2 text-sm text-slate-500">No customers in the queue.</p></div>
        : <div className="space-y-2">{walkins.map((w) => {
          const waitingList = walkins.filter((x) => x.status === "Waiting")
          const posInQueue = w.status === "Waiting" ? waitingList.indexOf(w) + 1 : 0
          const history = getHistory(w.genericcustomerid)
          return (
          <div key={w.id} className="rounded-lg border bg-white p-3 space-y-1.5">
            <div className="flex flex-wrap items-center gap-3">
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-medium">{(w.customerNameLinked ?? w.customername) || "Customer"}</span>
                {w.genericcustomerid && <Badge variant="outline" className="bg-blue-50 text-blue-700 text-[10px]">Linked</Badge>}
                {w.genericcustomerid && (customerVisitCount.get(w.genericcustomerid) ?? 0) >= 3 && (
                  <Badge variant="outline" className="bg-amber-50 text-amber-700 text-[10px]"><Star className="h-2.5 w-2.5 mr-0.5 inline" />Regular ({customerVisitCount.get(w.genericcustomerid)} visits)</Badge>
                )}
                <Badge className={walkinStatusColor[w.status] ?? ""}>{w.status}</Badge>
                {w.chairnumber && <span className="text-xs text-slate-500">Chair {w.chairnumber}</span>}
                {posInQueue > 0 && <span className="text-xs text-orange-600 font-medium">#{posInQueue} · ~{posInQueue * avgDuration} min</span>}
              </div>
              <p className="text-xs text-slate-500">{w.servicename ?? "Service"} · {new Date(w.starttime).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</p>
            </div>
            <div className="text-right text-sm">
              <p className="font-medium">{fmt(w.amountcharged)}</p>
              {w.tip > 0 && <p className="text-xs text-green-600">+{fmt(w.tip)} tip</p>}
            </div>
            <div className="flex flex-wrap gap-1">
              {w.status === "Waiting" && (
                <>
                  <Button size="sm" variant="outline" onClick={() => setWalkinStatus(w, "InChair")}>Start</Button>
                  <Button size="sm" className="bg-emerald-600 hover:bg-emerald-700" onClick={() => openDonePopup({ type: "walkin", item: w })}>
                    <CheckCircle2 className="h-3.5 w-3.5 mr-1" /> Finish and Record Sale
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => fullRecordSale(w)}>
                    <ShoppingCart className="h-3.5 w-3.5 mr-1" /> Record Full Sale
                  </Button>
                </>
              )}
              {w.status === "InChair" && (
                <>
                  <Button size="sm" className="bg-emerald-600 hover:bg-emerald-700" onClick={() => openDonePopup({ type: "walkin", item: w })}>
                    <CheckCircle2 className="h-3.5 w-3.5 mr-1" /> Finish and Record Sale
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => fullRecordSale(w)}>
                    <ShoppingCart className="h-3.5 w-3.5 mr-1" /> Record Full Sale
                  </Button>
                </>
              )}
            </div>
          </div>
            {/* Customer history (shown for linked customers) */}
            {history.length > 0 && (
              <div className="flex items-start gap-1.5 pl-1">
                <History className="h-3 w-3 text-slate-400 mt-0.5 shrink-0" />
                <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-slate-500">
                  {history.map((h) => (
                    <span key={h.id}>{h.servicename} · {fmt(h.amountcharged)} · {new Date(h.createdat).toLocaleDateString([], { month: "short", day: "numeric" })}</span>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
        )}</div>
      )}

      {/* TAB: Today's Appointments */}
      {tab === "appointments" && (
        loading ? <div className="space-y-3">{[1,2,3].map((i) => <div key={i} className="h-16 animate-pulse rounded-lg bg-slate-200" />)}</div>
        : todayAppts.length === 0
        ? <div className="rounded-lg border bg-white p-8 text-center"><CalendarCheck className="mx-auto h-10 w-10 text-slate-300" /><p className="mt-2 text-sm text-slate-500">No appointments scheduled for today.</p></div>
        : <div className="space-y-2">{todayAppts.map((a) => (
          <div key={a.id} className="flex flex-wrap items-center gap-3 rounded-lg border bg-white p-3">
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-medium">{(a.customerNameLinked ?? a.customername) || "Walk-in"}</span>
                {a.genericcustomerid && <Badge variant="outline" className="bg-blue-50 text-blue-700 text-[10px]">Linked</Badge>}
                <Badge className={apptStatusColor[a.status] ?? ""}>{a.status}</Badge>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                {a.appointmenttime ?? "No time"} · {a.servicename ?? "No service"}
                {a.chairnumber ? ` · Chair ${a.chairnumber}` : ""}
              </p>
            </div>
            <div className="flex flex-wrap gap-1">
              {a.status === "Scheduled" && (
                <>
                  <Button size="sm" variant="outline" onClick={() => { setCustomerType("appointment"); setSelectedApptId(String(a.id)); onSelectAppointment(String(a.id)); setDialogOpen(true) }}>
                    <UserCheck className="h-3.5 w-3.5 mr-1" /> Check In
                  </Button>
                  <Button size="sm" variant="outline" className="text-red-600 hover:text-red-700" onClick={() => markApptStatus(a, "NoShow")}>No-Show</Button>
                </>
              )}
              {a.status === "InProgress" && (
                <>
                  <Button size="sm" className="bg-emerald-600 hover:bg-emerald-700" onClick={() => openDonePopup({ type: "appointment", item: a })}>
                    <CheckCircle2 className="h-3.5 w-3.5 mr-1" /> Finish and Record Sale
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => fullRecordSaleAppt(a)}>
                    <ShoppingCart className="h-3.5 w-3.5 mr-1" /> Record Full Sale
                  </Button>
                </>
              )}
            </div>
          </div>
        ))}</div>
      )}

      {/* Check-in Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>Check In Customer</DialogTitle></DialogHeader>
          <div className="space-y-3">
            {/* Customer type selector */}
            <div>
              <Label>Customer Type</Label>
              <div className="flex gap-2 mt-1">
                <button
                  onClick={() => { setCustomerType("walkin"); setSelectedApptId(""); setForm({ genericcustomerid: "", customername: "", serviceid: "", chairnumber: "", amountcharged: "0", tip: "0", notes: "" }) }}
                  className={cn("flex-1 rounded-md border px-3 py-2 text-sm transition", customerType === "walkin" ? "border-amber-700 bg-amber-50 text-amber-800 font-medium" : "border-slate-200 text-slate-600 hover:bg-slate-50")}
                >
                  Walk-in
                </button>
                <button
                  onClick={() => setCustomerType("appointment")}
                  className={cn("flex-1 rounded-md border px-3 py-2 text-sm transition", customerType === "appointment" ? "border-amber-700 bg-amber-50 text-amber-800 font-medium" : "border-slate-200 text-slate-600 hover:bg-slate-50")}
                >
                  Appointment
                </button>
              </div>
            </div>

            {/* If appointment, show today's scheduled appointments */}
            {customerType === "appointment" && (
              <div>
                <Label>Select Appointment</Label>
                <Select value={selectedApptId} onValueChange={onSelectAppointment}>
                  <SelectTrigger><SelectValue placeholder="Pick from today's bookings..." /></SelectTrigger>
                  <SelectContent>
                    {scheduledAppts.length === 0 && <div className="px-3 py-2 text-sm text-slate-500">No scheduled appointments today</div>}
                    {scheduledAppts.map((a) => (
                      <SelectItem key={a.id} value={String(a.id)}>
                        {(a.customerNameLinked ?? a.customername) || "Customer"} — {a.appointmenttime ?? "No time"} · {a.servicename ?? ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            {/* Walk-in fields (or editable after appointment selection) */}
            {customerType === "walkin" && (
              <CustomerPicker customers={customers} value={form.genericcustomerid} onChange={(id, c) => setForm((f) => ({ ...f, genericcustomerid: id, customername: c?.customerName ?? "" }))} />
            )}
            {customerType === "walkin" && (
              <div>
                <Label>Customer Name {form.genericcustomerid ? "(auto)" : ""}</Label>
                <Input value={form.customername} onChange={(e) => setForm((f) => ({ ...f, customername: e.target.value }))} disabled={!!form.genericcustomerid && form.genericcustomerid !== "__none__"} />
              </div>
            )}

            {/* Customer visit history */}
            {form.genericcustomerid && form.genericcustomerid !== "__none__" && getHistory(parseInt(form.genericcustomerid)).length > 0 && (
              <div className="rounded-md border border-blue-100 bg-blue-50 px-3 py-2">
                <div className="flex items-center gap-1 text-xs font-medium text-blue-700 mb-1"><History className="h-3 w-3" /> Recent visits</div>
                <div className="space-y-0.5">
                  {getHistory(parseInt(form.genericcustomerid)).map((h) => (
                    <div key={h.id} className="flex justify-between text-[11px] text-blue-600">
                      <span>{h.servicename ?? "Service"}</span>
                      <span>{fmt(h.amountcharged)} · {new Date(h.createdat).toLocaleDateString([], { month: "short", day: "numeric" })}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div>
              <Label>Service</Label>
              <Select value={form.serviceid} onValueChange={(v) => { const svc = services.find((s) => String(s.id) === v); setForm((f) => ({ ...f, serviceid: v, amountcharged: svc ? String(svc.price) : f.amountcharged })) }}>
                <SelectTrigger><SelectValue placeholder="Pick..." /></SelectTrigger>
                <SelectContent>{services.filter((s) => s.isactive).map((s) => <SelectItem key={s.id} value={String(s.id)}>{s.servicename} — {fmt(s.price)}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="flex gap-2">
              <div className="flex-1"><Label>Chair # (optional)</Label><Input type="number" value={form.chairnumber} onChange={(e) => setForm((f) => ({ ...f, chairnumber: e.target.value }))} /></div>
              <div className="flex-1"><Label>Amount</Label><Input type="number" step="0.01" value={form.amountcharged} onChange={(e) => setForm((f) => ({ ...f, amountcharged: e.target.value }))} /></div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button>
            <Button className="bg-amber-700 hover:bg-amber-800" onClick={save} disabled={saving}>
              {saving ? "Checking in..." : "Check In"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Finish and Record Sale Dialog */}
      <Dialog open={doneDialogOpen} onOpenChange={setDoneDialogOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Finish and Record Sale</DialogTitle>
            <DialogDescription>
              Add all services performed. The first service is pre-filled from check-in.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            {/* Customer history in done dialog */}
            {doneTarget && doneTarget.item.genericcustomerid && getHistory(doneTarget.item.genericcustomerid).length > 0 && (
              <div className="rounded-md border border-blue-100 bg-blue-50 px-3 py-2">
                <div className="flex items-center gap-1 text-xs font-medium text-blue-700 mb-1"><History className="h-3 w-3" /> Recent visits</div>
                <div className="space-y-0.5">
                  {getHistory(doneTarget.item.genericcustomerid).map((h) => (
                    <div key={h.id} className="flex justify-between text-[11px] text-blue-600">
                      <span>{h.servicename ?? "Service"}</span>
                      <span>{fmt(h.amountcharged)} · {new Date(h.createdat).toLocaleDateString([], { month: "short", day: "numeric" })}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Loyalty reward */}
            {doneLoyalty && doneLoyalty.loyaltyactive && (
              <div className={cn("rounded-md px-3 py-2 text-sm", doneLoyalty.rewardearned && !rewardApplied ? "border-2 border-amber-400 bg-amber-50" : "border border-slate-200 bg-slate-50")}>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <Star className="h-3.5 w-3.5 text-amber-500" />
                    <span className="font-medium text-xs">{doneLoyalty.totalvisits} visits</span>
                    {!doneLoyalty.rewardearned && <span className="text-xs text-slate-500">· {doneLoyalty.visitsremaining} to next reward</span>}
                  </div>
                  {doneLoyalty.rewardearned && !rewardApplied && (
                    <Button size="sm" className="h-6 bg-amber-600 hover:bg-amber-700 text-[11px] px-2" onClick={applyReward}>
                      <Star className="h-3 w-3 mr-1" /> Apply Reward
                    </Button>
                  )}
                  {rewardApplied && <Badge className="bg-amber-500 text-white text-[10px]">Reward applied!</Badge>}
                </div>
                {doneLoyalty.rewardearned && !rewardApplied && (
                  <p className="text-[11px] text-amber-700 mt-1">
                    {(doneLoyalty.discountpercent ?? 100) >= 100 ? "Free service available!" : `${doneLoyalty.discountpercent}% discount available!`}
                    {doneLoyalty.rewarddescription ? ` — ${doneLoyalty.rewarddescription}` : ""}
                  </p>
                )}
              </div>
            )}

            {/* Membership */}
            {doneMembership?.hasMembership && (
              <div className={cn("rounded-md px-3 py-2 text-sm", doneMembership.isValid && !membershipApplied ? "border-2 border-emerald-400 bg-emerald-50" : "border border-slate-200 bg-slate-50")}>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <CreditCard className="h-3.5 w-3.5 text-emerald-600" />
                    <span className="font-medium text-xs">{doneMembership.planname}</span>
                    {doneMembership.visitsremaining != null && (
                      <span className="text-xs text-slate-500">· {doneMembership.visitsremaining} visits left</span>
                    )}
                  </div>
                  {doneMembership.isValid && !membershipApplied && (
                    <Button size="sm" className="h-6 bg-emerald-600 hover:bg-emerald-700 text-[11px] px-2" onClick={applyMembership}>
                      <CreditCard className="h-3 w-3 mr-1" /> Use Membership
                    </Button>
                  )}
                  {membershipApplied && <Badge className="bg-emerald-500 text-white text-[10px]">Membership used!</Badge>}
                  {!doneMembership.isValid && <Badge variant="outline" className="text-[10px] text-slate-500">Expired</Badge>}
                </div>
                {doneMembership.isValid && doneMembership.enddate && !membershipApplied && (
                  <p className="text-[11px] text-emerald-600 mt-0.5">Valid until {new Date(doneMembership.enddate).toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" })} — tap to cover services</p>
                )}
              </div>
            )}

            {/* Quick bundles */}
            {bundles.length > 0 && (
              <div>
                <div className="flex items-center gap-1 mb-1.5"><Layers className="h-3.5 w-3.5 text-amber-600" /><Label className="text-xs">Quick bundles</Label></div>
                <div className="flex flex-wrap gap-1.5">
                  {bundles.map((b) => (
                    <button key={b.id} type="button" onClick={() => { const lines = expandBundle(b); setDoneLines(lines); resolveAllLineTaxes(lines) }}
                      className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800 hover:bg-amber-100 transition">
                      {b.servicename} — {fmt(b.price)}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Service lines */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <Label>Services</Label>
                <button type="button" onClick={addDoneLine} className="flex items-center gap-1 text-xs text-amber-700 hover:text-amber-800 font-medium">
                  <Plus className="h-3 w-3" /> Add service
                </button>
              </div>
              <div className="space-y-2">
                {doneLines.map((line, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <Select value={line.serviceId ? String(line.serviceId) : ""} onValueChange={(v) => updateDoneLineService(idx, v)}>
                      <SelectTrigger className="flex-1 h-8 text-sm"><SelectValue placeholder="Pick service..." /></SelectTrigger>
                      <SelectContent>{services.filter((s) => s.isactive && s.category !== "Bundle").map((s) => <SelectItem key={s.id} value={String(s.id)}>{s.servicename}</SelectItem>)}</SelectContent>
                    </Select>
                    <Input type="number" step="0.01" className="w-24 h-8 text-sm text-right" value={line.price}
                      onChange={(e) => updateDoneLinePrice(idx, e.target.value)}
                      onBlur={() => resolveAllLineTaxes(doneLines)}
                    />
                    {doneLines.length > 1 && (
                      <button type="button" onClick={() => removeDoneLine(idx)} className="text-slate-400 hover:text-red-500 transition">
                        <X className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* Product upsell */}
            {products.length > 0 && (
              <div>
                <div className="flex items-center gap-1 mb-1.5"><Package className="h-3.5 w-3.5 text-blue-600" /><Label className="text-xs">Add products</Label></div>
                <div className="flex flex-wrap gap-1.5">
                  {products.slice(0, 8).map((p) => (
                    <button key={p.genericProductId} type="button" onClick={() => addProductLine(p)}
                      className="rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] text-blue-800 hover:bg-blue-100 transition">
                      {p.productName} — {fmt(p.sellingPrice ?? 0)}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Tip, Payment method, Barber — compact row */}
            <div className="grid grid-cols-3 gap-2">
              <div>
                <Label className="text-xs">Tip</Label>
                <Input type="number" step="0.01" className="h-8 text-sm" value={doneTip} onChange={(e) => setDoneTip(e.target.value)} placeholder="0" />
              </div>
              <div>
                <Label className="text-xs">Payment</Label>
                <Select value={donePaymentMethod} onValueChange={setDonePaymentMethod}>
                  <SelectTrigger className="h-8 text-sm"><SelectValue /></SelectTrigger>
                  <SelectContent>{PAY_METHODS.map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div>
                <Label className="text-xs">Barber</Label>
                <Select value={doneBarber} onValueChange={setDoneBarber}>
                  <SelectTrigger className="h-8 text-sm"><SelectValue placeholder="Optional" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">None</SelectItem>
                    {staff.map((s) => <SelectItem key={s.genericStaffId} value={String(s.genericStaffId)}>{s.firstName} {s.lastName}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {/* Notes */}
            <div>
              <Label className="text-xs">Notes (optional)</Label>
              <Input className="h-8 text-sm" value={doneNotes} onChange={(e) => setDoneNotes(e.target.value)} placeholder="Extra comments..." />
            </div>

            {/* Totals */}
            {doneSubtotal > 0 && (
              <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800 space-y-0.5">
                {doneLines.length > 1 && doneLines.map((l, i) => (
                  <div key={i} className="flex justify-between text-xs text-slate-600">
                    <span>{l.name || "Service"}</span>
                    <span>{fmt(parseFloat(l.price) || 0)}{l.taxAmount > 0 ? ` +${fmt(l.taxAmount)}` : ""}</span>
                  </div>
                ))}
                <div className="flex justify-between">
                  <span>Subtotal</span>
                  <span>{fmt(doneSubtotal)}</span>
                </div>
                {doneTipNum > 0 && (
                  <div className="flex justify-between text-xs text-emerald-600">
                    <span>Tip</span>
                    <span>{fmt(doneTipNum)}</span>
                  </div>
                )}
                {doneTaxLoading ? (
                  <div className="flex justify-between text-xs text-slate-500"><span>Tax</span><span>calculating...</span></div>
                ) : doneTotalTax > 0 && (
                  <div className="flex justify-between text-xs text-slate-600">
                    <span>Tax</span>
                    <span>{fmt(doneTotalTax)}</span>
                  </div>
                )}
                <div className="flex justify-between font-semibold border-t border-emerald-200 pt-1 mt-1">
                  <span>Total</span>
                  <span>{fmt(doneGrandTotal)}</span>
                </div>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDoneDialogOpen(false)}>Cancel</Button>
            <Button className="bg-emerald-600 hover:bg-emerald-700" onClick={executeDoneAndRecord} disabled={doneSaving || doneLines.length === 0}>
              {doneSaving ? "Recording..." : "Finish and Record Sale"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </BarbershopShell>
  )
}
