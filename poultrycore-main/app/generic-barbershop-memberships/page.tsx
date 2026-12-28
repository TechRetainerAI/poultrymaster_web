"use client"
import { Suspense, useCallback, useEffect, useState } from "react"
import { CreditCard, Plus, Pencil, Trash2, UserPlus } from "lucide-react"
import { BarbershopShell } from "@/components/generic/barbershop/barbershop-shell"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { Label } from "@/components/ui/label"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import { usePermissions } from "@/hooks/use-permissions"
import { CustomerPicker } from "@/components/generic/customer-picker"
import { getCustomers, type GenericCustomer } from "@/lib/api/generic"
import {
  type BarbershopMembershipPlan, type BarbershopMembership,
  getMembershipPlans, saveMembershipPlan, deleteMembershipPlan,
  getMemberships, saveMembership,
} from "@/lib/api/generic-barbershop"

export default function Page() { return <Suspense fallback={null}><Content /></Suspense> }

type Tab = "plans" | "subscriptions"
const statusColor: Record<string, string> = { Active: "bg-green-100 text-green-800", Expired: "bg-slate-100 text-slate-600", Exhausted: "bg-amber-100 text-amber-800", Cancelled: "bg-red-100 text-red-800" }

function Content() {
  const { toast } = useToast(); const fmt = useFmt(); const { isAdmin } = usePermissions()
  const [loading, setLoading] = useState(true)
  const [tab, setTab] = useState<Tab>("plans")
  const [plans, setPlans] = useState<BarbershopMembershipPlan[]>([])
  const [memberships, setMemberships] = useState<BarbershopMembership[]>([])
  const [customers, setCustomers] = useState<GenericCustomer[]>([])

  // Plan dialog
  const [planOpen, setPlanOpen] = useState(false)
  const [editingPlan, setEditingPlan] = useState<BarbershopMembershipPlan | null>(null)
  const [planForm, setPlanForm] = useState({ planname: "", description: "", price: "0", perioddays: "30", visitlimit: "", isactive: true })
  const [planSaving, setPlanSaving] = useState(false)

  // Assign membership dialog
  const [assignOpen, setAssignOpen] = useState(false)
  const [assignForm, setAssignForm] = useState({ genericcustomerid: "", planid: "", notes: "" })
  const [assignSaving, setAssignSaving] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [p, m, c] = await Promise.all([getMembershipPlans(), getMemberships(), getCustomers()])
      setPlans(p ?? [])
      setMemberships(m ?? [])
      setCustomers(c)
    } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) }
    finally { setLoading(false) }
  }, [toast])
  useEffect(() => { load() }, [load])

  // Plan CRUD
  const openNewPlan = () => { setEditingPlan(null); setPlanForm({ planname: "", description: "", price: "0", perioddays: "30", visitlimit: "", isactive: true }); setPlanOpen(true) }
  const openEditPlan = (p: BarbershopMembershipPlan) => {
    setEditingPlan(p)
    setPlanForm({ planname: p.planname, description: p.description ?? "", price: String(p.price), perioddays: String(p.perioddays), visitlimit: p.visitlimit != null ? String(p.visitlimit) : "", isactive: p.isactive })
    setPlanOpen(true)
  }
  const savePlan = async () => {
    if (!planForm.planname.trim()) { toast({ title: "Plan name required", variant: "destructive" }); return }
    setPlanSaving(true)
    try {
      await saveMembershipPlan(editingPlan?.id ?? null, {
        planname: planForm.planname, description: planForm.description,
        price: parseFloat(planForm.price) || 0, perioddays: parseInt(planForm.perioddays) || 30,
        visitlimit: planForm.visitlimit ? parseInt(planForm.visitlimit) : undefined,
        isactive: planForm.isactive,
      } as any)
      toast({ title: editingPlan ? "Plan updated" : "Plan created" })
      setPlanOpen(false); load()
    } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) }
    finally { setPlanSaving(false) }
  }
  const handleDeletePlan = async (p: BarbershopMembershipPlan) => {
    if (!confirm(`Delete plan "${p.planname}"?`)) return
    try { await deleteMembershipPlan(p.id); toast({ title: "Deleted" }); load() }
    catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) }
  }

  // Assign membership
  const openAssign = () => { setAssignForm({ genericcustomerid: "", planid: plans[0]?.id ? String(plans[0].id) : "", notes: "" }); setAssignOpen(true) }
  const assign = async () => {
    if (!assignForm.genericcustomerid || assignForm.genericcustomerid === "__none__") { toast({ title: "Select a customer", variant: "destructive" }); return }
    if (!assignForm.planid) { toast({ title: "Select a plan", variant: "destructive" }); return }
    setAssignSaving(true)
    try {
      await saveMembership(null, { genericcustomerid: parseInt(assignForm.genericcustomerid), planid: parseInt(assignForm.planid), notes: assignForm.notes || undefined })
      toast({ title: "Membership assigned" })
      setAssignOpen(false); load()
    } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) }
    finally { setAssignSaving(false) }
  }

  const activePlans = plans.filter((p) => p.isactive)
  const activeMemberships = memberships.filter((m) => m.effectivestatus === "Active")

  return (
    <BarbershopShell title="Memberships" subtitle="Manage membership plans and customer subscriptions" actions={
      <div className="flex gap-2">
        {tab === "plans" && isAdmin && <Button className="bg-amber-700 hover:bg-amber-800" onClick={openNewPlan}><Plus className="h-4 w-4 mr-1" /> New Plan</Button>}
        {tab === "subscriptions" && activePlans.length > 0 && <Button className="bg-amber-700 hover:bg-amber-800" onClick={openAssign}><UserPlus className="h-4 w-4 mr-1" /> Assign</Button>}
      </div>
    }>
      {/* Stats */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg border bg-white p-3">
          <p className="text-xs text-slate-500">Active Plans</p>
          <p className="text-lg font-semibold">{activePlans.length}</p>
        </div>
        <div className="rounded-lg border bg-white p-3">
          <p className="text-xs text-slate-500">Active Members</p>
          <p className="text-lg font-semibold text-emerald-600">{activeMemberships.length}</p>
        </div>
        <div className="rounded-lg border bg-white p-3">
          <p className="text-xs text-slate-500">Total Subscriptions</p>
          <p className="text-lg font-semibold text-blue-600">{memberships.length}</p>
        </div>
        <div className="rounded-lg border bg-white p-3">
          <p className="text-xs text-slate-500">Revenue</p>
          <p className="text-lg font-semibold text-amber-600">{fmt(memberships.reduce((s, m) => s + (m.planprice ?? 0), 0))}</p>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex gap-1 rounded-lg border bg-white p-1 w-fit">
        <button onClick={() => setTab("plans")} className={`rounded-md px-3 py-1.5 text-sm transition ${tab === "plans" ? "bg-amber-700 text-white" : "text-slate-600 hover:bg-slate-100"}`}>
          Plans
        </button>
        <button onClick={() => setTab("subscriptions")} className={`rounded-md px-3 py-1.5 text-sm transition ${tab === "subscriptions" ? "bg-amber-700 text-white" : "text-slate-600 hover:bg-slate-100"}`}>
          Subscriptions ({memberships.length})
        </button>
      </div>

      {loading && <div className="h-32 animate-pulse rounded-lg bg-slate-200" />}

      {/* Plans tab */}
      {!loading && tab === "plans" && (
        plans.length === 0 ? (
          <div className="rounded-lg border bg-white p-8 text-center">
            <CreditCard className="mx-auto h-10 w-10 text-slate-300" />
            <p className="mt-2 text-sm text-slate-500">No membership plans yet. Create one to start offering subscriptions.</p>
          </div>
        ) : (
          <div className="space-y-2">
            {plans.map((p) => (
              <div key={p.id} className="flex flex-wrap items-center gap-3 rounded-lg border bg-white p-4">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold">{p.planname}</span>
                    {!p.isactive && <Badge variant="outline">Inactive</Badge>}
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {p.perioddays} days · {p.visitlimit != null ? `${p.visitlimit} visits` : "Unlimited visits"}
                    {p.description ? ` · ${p.description}` : ""}
                  </p>
                </div>
                <span className="text-lg font-semibold">{fmt(p.price)}</span>
                {isAdmin && (
                  <div className="flex gap-1">
                    <Button variant="ghost" size="icon" onClick={() => openEditPlan(p)}><Pencil className="h-4 w-4" /></Button>
                    <Button variant="ghost" size="icon" onClick={() => handleDeletePlan(p)}><Trash2 className="h-4 w-4 text-red-500" /></Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )
      )}

      {/* Subscriptions tab */}
      {!loading && tab === "subscriptions" && (
        memberships.length === 0 ? (
          <div className="rounded-lg border bg-white p-8 text-center">
            <UserPlus className="mx-auto h-10 w-10 text-slate-300" />
            <p className="mt-2 text-sm text-slate-500">No memberships yet. Assign a plan to a customer to get started.</p>
          </div>
        ) : (
          <div className="rounded-lg border bg-white overflow-hidden">
            <table className="w-full text-sm">
              <thead><tr className="border-b text-left text-xs text-slate-500">
                <th className="px-4 py-2">Customer</th>
                <th className="px-4 py-2">Plan</th>
                <th className="px-4 py-2 text-right">Visits</th>
                <th className="px-4 py-2 text-right">Ends</th>
                <th className="px-4 py-2 text-right">Status</th>
              </tr></thead>
              <tbody>
                {memberships.map((m) => (
                  <tr key={m.id} className="border-b last:border-0">
                    <td className="px-4 py-2">
                      <div className="font-medium">{m.customername}</div>
                      {m.phonenumber && <div className="text-xs text-slate-400">{m.phonenumber}</div>}
                    </td>
                    <td className="px-4 py-2">{m.planname} <span className="text-xs text-slate-400">({fmt(m.planprice)})</span></td>
                    <td className="px-4 py-2 text-right">
                      {m.visitsused}{m.visitlimit != null ? `/${m.visitlimit}` : ""}
                      {m.visitsremaining != null && m.visitsremaining > 0 && <span className="text-xs text-emerald-600 ml-1">({m.visitsremaining} left)</span>}
                    </td>
                    <td className="px-4 py-2 text-right text-slate-500">{new Date(m.enddate).toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" })}</td>
                    <td className="px-4 py-2 text-right"><Badge className={statusColor[m.effectivestatus] ?? ""}>{m.effectivestatus}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}

      {/* Plan create/edit dialog */}
      <Dialog open={planOpen} onOpenChange={setPlanOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>{editingPlan ? "Edit Plan" : "New Plan"}</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div><Label>Plan Name *</Label><Input value={planForm.planname} onChange={(e) => setPlanForm((f) => ({ ...f, planname: e.target.value }))} placeholder="e.g. Monthly Unlimited" /></div>
            <div><Label>Description</Label><Input value={planForm.description} onChange={(e) => setPlanForm((f) => ({ ...f, description: e.target.value }))} placeholder="What's included" /></div>
            <div className="grid grid-cols-2 gap-2">
              <div><Label>Price</Label><Input type="number" step="0.01" value={planForm.price} onChange={(e) => setPlanForm((f) => ({ ...f, price: e.target.value }))} /></div>
              <div><Label>Period (days)</Label><Input type="number" value={planForm.perioddays} onChange={(e) => setPlanForm((f) => ({ ...f, perioddays: e.target.value }))} /></div>
            </div>
            <div>
              <Label>Visit Limit (blank = unlimited)</Label>
              <Input type="number" value={planForm.visitlimit} onChange={(e) => setPlanForm((f) => ({ ...f, visitlimit: e.target.value }))} placeholder="Leave empty for unlimited" />
            </div>
            <div className="flex items-center gap-2">
              <input type="checkbox" checked={planForm.isactive} onChange={(e) => setPlanForm((f) => ({ ...f, isactive: e.target.checked }))} className="rounded border-slate-300" />
              <Label>Active</Label>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPlanOpen(false)}>Cancel</Button>
            <Button className="bg-amber-700 hover:bg-amber-800" onClick={savePlan} disabled={planSaving}>{planSaving ? "Saving..." : editingPlan ? "Update" : "Create"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Assign membership dialog */}
      <Dialog open={assignOpen} onOpenChange={setAssignOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>Assign Membership</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <CustomerPicker customers={customers} value={assignForm.genericcustomerid} onChange={(id) => setAssignForm((f) => ({ ...f, genericcustomerid: id }))} />
            <div>
              <Label>Plan</Label>
              <Select value={assignForm.planid} onValueChange={(v) => setAssignForm((f) => ({ ...f, planid: v }))}>
                <SelectTrigger><SelectValue placeholder="Select plan..." /></SelectTrigger>
                <SelectContent>{activePlans.map((p) => <SelectItem key={p.id} value={String(p.id)}>{p.planname} — {fmt(p.price)}/{p.perioddays}d</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div><Label>Notes (optional)</Label><Input value={assignForm.notes} onChange={(e) => setAssignForm((f) => ({ ...f, notes: e.target.value }))} /></div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAssignOpen(false)}>Cancel</Button>
            <Button className="bg-amber-700 hover:bg-amber-800" onClick={assign} disabled={assignSaving}>{assignSaving ? "Assigning..." : "Assign"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </BarbershopShell>
  )
}
