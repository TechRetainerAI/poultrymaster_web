"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { Badge } from "@/components/ui/badge"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { ClipboardCheck, Plus, Check, X, RotateCcw } from "lucide-react"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import {
  getVehicleLoadings, getVehicleLoadingItems,
  getDriverReturns, createDriverReturn, approveReconcileDriverReturn, cancelDriverReturn, reverseDriverReturn,
  type VehicleLoading, type VehicleLoadingItem, type DriverReturn, type DriverReturnItem, type DeliveryExpense,
  EXPENSE_CATEGORIES,
} from "@/lib/api/generic-vehicle-loadings"
import { fmtMoney as formatCompanyMoney } from "@/lib/currency"

function fmt(n: number) { return formatCompanyMoney(n) }

export default function GenericDriverReturnsPage() {
  const router = useRouter()
  const farmId = useAuthStore((s) => s.activeFarmId) ?? ""
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const logout = useLogout()
  const { toast } = useToast()

  const [returns, setReturns] = useState<DriverReturn[]>([])
  const [loadings, setLoadings] = useState<VehicleLoading[]>([])
  const [loading, setLoading] = useState(true)
  const [statusFilter, setStatusFilter] = useState("")

  // Create dialog
  const [createOpen, setCreateOpen] = useState(false)
  const [selectedLoadingId, setSelectedLoadingId] = useState("")
  const [items, setItems] = useState<DriverReturnItem[]>([])
  const [expenses, setExpenses] = useState<DeliveryExpense[]>([])
  const [cashCollected, setCashCollected] = useState("0")
  const [momoCollected, setMomoCollected] = useState("0")
  const [bankCollected, setBankCollected] = useState("0")
  const [creditSales, setCreditSales] = useState("0")
  const [cashReturned, setCashReturned] = useState("0")
  const [notes, setNotes] = useState("")
  const [saving, setSaving] = useState(false)

  useEffect(() => { if (activeFarmType && activeFarmType !== "Generic") router.replace("/dashboard") }, [activeFarmType, router])

  const load = useCallback(async () => {
    if (!farmId) return
    setLoading(true)
    try {
      const [r, l] = await Promise.all([
        getDriverReturns(farmId, statusFilter || undefined),
        getVehicleLoadings(farmId, "Loaded"),
      ])
      setReturns(r); setLoadings(l)
    } catch {}
    setLoading(false)
  }, [farmId, statusFilter])

  useEffect(() => { load() }, [load])

  // When a loading is selected, pre-fill items from its loaded products
  const onSelectLoading = async (loadingId: string) => {
    setSelectedLoadingId(loadingId)
    if (!loadingId) { setItems([]); return }
    try {
      const loadingItems = await getVehicleLoadingItems(farmId, Number(loadingId))
      setItems(loadingItems.map(li => ({
        genericProductId: li.genericProductId,
        productName: li.productName,
        quantityLoaded: li.quantityLoaded,
        quantitySold: 0,
        quantityReturned: 0,
        quantityDamaged: 0,
        unitPrice: li.unitPrice,
      })))
    } catch { setItems([]) }
  }

  const updateItem = (idx: number, patch: Partial<DriverReturnItem>) => setItems(is => is.map((it, i) => i === idx ? { ...it, ...patch } : it))

  const totalExpenses = useMemo(() => expenses.reduce((s, e) => s + e.amount, 0), [expenses])
  const totalExpectedSales = useMemo(() => items.reduce((s, i) => s + i.quantitySold * i.unitPrice, 0), [items])
  const totalCollected = useMemo(() => (Number(cashCollected) || 0) + (Number(momoCollected) || 0) + (Number(bankCollected) || 0) + (Number(creditSales) || 0) + (Number(cashReturned) || 0) + totalExpenses, [cashCollected, momoCollected, bankCollected, creditSales, cashReturned, totalExpenses])

  const handleCreate = async () => {
    if (!selectedLoadingId || items.length === 0) return
    setSaving(true)
    try {
      await createDriverReturn(farmId, {
        genericVehicleLoadingId: Number(selectedLoadingId),
        cashCollected: Number(cashCollected) || 0,
        moMoCollected: Number(momoCollected) || 0,
        bankCollected: Number(bankCollected) || 0,
        creditSalesAmount: Number(creditSales) || 0,
        cashReturnedByDriver: Number(cashReturned) || 0,
        salesPostingMode: "Detailed",
        notes: notes || null,
        items: items.map(i => ({ ...i })),
        expenses: expenses.filter(e => e.amount > 0),
      })
      toast({ title: "Driver return created as Draft" })
      setCreateOpen(false); load()
    } catch (e: any) { toast({ title: "Error", description: e.message, variant: "destructive" }) }
    setSaving(false)
  }

  const statusColor = (s: string) => s === "Approved" ? "default" : s === "Cancelled" ? "destructive" : "secondary"

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h1 className="text-2xl font-semibold text-slate-900 flex items-center gap-2"><ClipboardCheck className="h-6 w-6 text-emerald-600" /> Driver Returns</h1>
              <p className="text-sm text-slate-500 mt-1">Reconcile delivery runs — record sold, returned, damaged, cash collected, and expenses.</p>
            </div>
            <div className="flex gap-2">
              <Select value={statusFilter || "__all__"} onValueChange={v => setStatusFilter(v === "__all__" ? "" : v)}>
                <SelectTrigger className="w-36"><SelectValue placeholder="All statuses" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="__all__">All</SelectItem>
                  <SelectItem value="Draft">Draft</SelectItem>
                  <SelectItem value="Approved">Approved</SelectItem>
                  <SelectItem value="Cancelled">Cancelled</SelectItem>
                </SelectContent>
              </Select>
              <Button onClick={() => { setSelectedLoadingId(""); setItems([]); setExpenses([]); setCashCollected("0"); setMomoCollected("0"); setBankCollected("0"); setCreditSales("0"); setCashReturned("0"); setNotes(""); setCreateOpen(true) }}>
                <Plus className="h-4 w-4 mr-1" /> Record Return
              </Button>
            </div>
          </div>

          <Card>
            <CardContent className="p-0">
              {loading ? <p className="text-center py-8 text-slate-500">Loading...</p> : returns.length === 0 ? (
                <p className="text-center py-8 text-slate-500">No driver returns found. Load a vehicle first, then record the return.</p>
              ) : (
                <Table>
                  <TableHeader><TableRow>
                    <TableHead>Return Date</TableHead><TableHead>Driver</TableHead><TableHead>Vehicle</TableHead>
                    <TableHead className="text-right">Sold</TableHead><TableHead className="text-right">Returned</TableHead>
                    <TableHead className="text-right">Cash</TableHead><TableHead className="text-right">MoMo</TableHead>
                    <TableHead className="text-right">Credit</TableHead><TableHead className="text-right">Expenses</TableHead>
                    <TableHead className="text-right">Shortage</TableHead>
                    <TableHead>Status</TableHead><TableHead></TableHead>
                  </TableRow></TableHeader>
                  <TableBody>
                    {returns.map(r => (
                      <TableRow key={r.genericDriverReturnId}>
                        <TableCell className="text-sm">{new Date(r.returnDate).toLocaleDateString()}</TableCell>
                        <TableCell className="text-sm font-medium">{r.driverName || "—"}</TableCell>
                        <TableCell className="text-sm">{r.vehicleName || "—"}</TableCell>
                        <TableCell className="text-sm text-right">{r.totalQuantitySold}</TableCell>
                        <TableCell className="text-sm text-right">{r.totalQuantityReturned}</TableCell>
                        <TableCell className="text-sm text-right">{fmt(r.cashCollected)}</TableCell>
                        <TableCell className="text-sm text-right">{fmt(r.moMoCollected)}</TableCell>
                        <TableCell className="text-sm text-right">{fmt(r.creditSalesAmount)}</TableCell>
                        <TableCell className="text-sm text-right">{fmt(r.approvedDeliveryExpenses)}</TableCell>
                        <TableCell className="text-sm text-right">{r.shortageAmount > 0 ? <span className="text-red-600 font-medium">{fmt(r.shortageAmount)}</span> : "—"}</TableCell>
                        <TableCell><Badge variant={statusColor(r.status)}>{r.status}</Badge></TableCell>
                        <TableCell>
                          <div className="flex gap-1">
                            {r.status === "Draft" && <Button size="sm" variant="outline" onClick={async () => { try { await approveReconcileDriverReturn(farmId, r.genericDriverReturnId); toast({ title: "Approved & reconciled" }); load() } catch (e: any) { toast({ title: "Error", description: e.message, variant: "destructive" }) } }} title="Approve & Reconcile"><Check className="h-4 w-4" /></Button>}
                            {r.status === "Draft" && <Button size="sm" variant="ghost" onClick={async () => { try { await cancelDriverReturn(farmId, r.genericDriverReturnId); toast({ title: "Cancelled" }); load() } catch (e: any) { toast({ title: "Error", description: e.message, variant: "destructive" }) } }} title="Cancel"><X className="h-4 w-4 text-red-500" /></Button>}
                            {r.status === "Approved" && <Button size="sm" variant="ghost" onClick={async () => { try { await reverseDriverReturn(farmId, r.genericDriverReturnId); toast({ title: "Reversed" }); load() } catch (e: any) { toast({ title: "Error", description: e.message, variant: "destructive" }) } }} title="Reverse"><RotateCcw className="h-4 w-4" /></Button>}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>

          {/* ============ CREATE RETURN DIALOG ============ */}
          <Dialog open={createOpen} onOpenChange={setCreateOpen}>
            <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
              <DialogHeader><DialogTitle>Record Driver Return</DialogTitle></DialogHeader>
              <div className="space-y-4">
                {/* Select loading */}
                <div>
                  <Label>Vehicle Loading *</Label>
                  <Select value={selectedLoadingId} onValueChange={onSelectLoading}>
                    <SelectTrigger><SelectValue placeholder="Select a loaded vehicle..." /></SelectTrigger>
                    <SelectContent>
                      {loadings.map(l => (
                        <SelectItem key={l.genericVehicleLoadingId} value={String(l.genericVehicleLoadingId)}>
                          {new Date(l.loadDate).toLocaleDateString()} — {l.driverName || "No driver"} — {l.vehicleName || "No vehicle"} ({l.itemCount} products, {fmt(l.totalExpectedSales)} expected)
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                {/* Per-product reconciliation */}
                {items.length > 0 && (
                  <div>
                    <Label className="font-medium mb-2 block">Product Reconciliation</Label>
                    <Table>
                      <TableHeader><TableRow>
                        <TableHead>Product</TableHead>
                        <TableHead className="w-20 text-right">Loaded</TableHead>
                        <TableHead className="w-20 text-right">Sold</TableHead>
                        <TableHead className="w-20 text-right">Returned</TableHead>
                        <TableHead className="w-20 text-right">Damaged</TableHead>
                        <TableHead className="w-20 text-right">Short</TableHead>
                        <TableHead className="w-24 text-right">Price</TableHead>
                        <TableHead className="w-28 text-right">Expected</TableHead>
                      </TableRow></TableHeader>
                      <TableBody>
                        {items.map((it, idx) => {
                          const short = Math.max(it.quantityLoaded - it.quantitySold - it.quantityReturned - it.quantityDamaged, 0)
                          return (
                            <TableRow key={idx}>
                              <TableCell className="font-medium">{it.productName || `Product #${it.genericProductId}`}</TableCell>
                              <TableCell className="text-right text-slate-500">{it.quantityLoaded}</TableCell>
                              <TableCell><Input type="number" className="h-8 text-right w-20" min="0" value={it.quantitySold || ""} onChange={e => updateItem(idx, { quantitySold: Number(e.target.value) || 0 })} /></TableCell>
                              <TableCell><Input type="number" className="h-8 text-right w-20" min="0" value={it.quantityReturned || ""} onChange={e => updateItem(idx, { quantityReturned: Number(e.target.value) || 0 })} /></TableCell>
                              <TableCell><Input type="number" className="h-8 text-right w-20" min="0" value={it.quantityDamaged || ""} onChange={e => updateItem(idx, { quantityDamaged: Number(e.target.value) || 0 })} /></TableCell>
                              <TableCell className="text-right text-slate-500">{short > 0 ? <span className="text-red-600">{short}</span> : "0"}</TableCell>
                              <TableCell className="text-right">{fmt(it.unitPrice)}</TableCell>
                              <TableCell className="text-right font-medium">{fmt(it.quantitySold * it.unitPrice)}</TableCell>
                            </TableRow>
                          )
                        })}
                        <TableRow className="bg-slate-50 font-bold">
                          <TableCell>Total</TableCell>
                          <TableCell className="text-right">{items.reduce((s, i) => s + i.quantityLoaded, 0)}</TableCell>
                          <TableCell className="text-right">{items.reduce((s, i) => s + i.quantitySold, 0)}</TableCell>
                          <TableCell className="text-right">{items.reduce((s, i) => s + i.quantityReturned, 0)}</TableCell>
                          <TableCell className="text-right">{items.reduce((s, i) => s + i.quantityDamaged, 0)}</TableCell>
                          <TableCell className="text-right">{items.reduce((s, i) => s + Math.max(i.quantityLoaded - i.quantitySold - i.quantityReturned - i.quantityDamaged, 0), 0)}</TableCell>
                          <TableCell></TableCell>
                          <TableCell className="text-right">{fmt(totalExpectedSales)}</TableCell>
                        </TableRow>
                      </TableBody>
                    </Table>
                  </div>
                )}

                {/* Cash collection */}
                <div>
                  <Label className="font-medium mb-2 block">Cash Collection</Label>
                  <div className="grid grid-cols-5 gap-3">
                    <div><Label className="text-xs">Cash</Label><Input type="number" step="0.01" value={cashCollected} onChange={e => setCashCollected(e.target.value)} /></div>
                    <div><Label className="text-xs">MoMo</Label><Input type="number" step="0.01" value={momoCollected} onChange={e => setMomoCollected(e.target.value)} /></div>
                    <div><Label className="text-xs">Bank</Label><Input type="number" step="0.01" value={bankCollected} onChange={e => setBankCollected(e.target.value)} /></div>
                    <div><Label className="text-xs">Credit Sales</Label><Input type="number" step="0.01" value={creditSales} onChange={e => setCreditSales(e.target.value)} /></div>
                    <div><Label className="text-xs">Cash Returned</Label><Input type="number" step="0.01" value={cashReturned} onChange={e => setCashReturned(e.target.value)} /></div>
                  </div>
                </div>

                {/* Delivery expenses */}
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <Label className="font-medium">Delivery Expenses</Label>
                    <Button variant="outline" size="sm" onClick={() => setExpenses(es => [...es, { expenseCategory: "Fuel", amount: 0, description: "" }])}><Plus className="h-3 w-3 mr-1" /> Add</Button>
                  </div>
                  {expenses.map((exp, idx) => (
                    <div key={idx} className="flex items-center gap-2 mb-2">
                      <Select value={exp.expenseCategory} onValueChange={v => setExpenses(es => es.map((e, i) => i === idx ? { ...e, expenseCategory: v } : e))}>
                        <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
                        <SelectContent>{EXPENSE_CATEGORIES.map(c => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
                      </Select>
                      <Input type="number" step="0.01" className="w-28" placeholder="Amount" value={exp.amount || ""} onChange={e => setExpenses(es => es.map((ex, i) => i === idx ? { ...ex, amount: Number(e.target.value) || 0 } : ex))} />
                      <Input className="flex-1" placeholder="Description" value={exp.description || ""} onChange={e => setExpenses(es => es.map((ex, i) => i === idx ? { ...ex, description: e.target.value } : ex))} />
                      <Button variant="ghost" size="sm" onClick={() => setExpenses(es => es.filter((_, i) => i !== idx))}><X className="h-4 w-4 text-red-500" /></Button>
                    </div>
                  ))}
                </div>

                {/* Summary */}
                <Card className="bg-slate-50">
                  <CardContent className="p-3 text-sm space-y-1">
                    <div className="flex justify-between"><span>Expected sales:</span><span className="font-medium">{fmt(totalExpectedSales)}</span></div>
                    <div className="flex justify-between"><span>Total accounted for:</span><span className="font-medium">{fmt(totalCollected)}</span></div>
                    <div className="flex justify-between"><span>Delivery expenses:</span><span>{fmt(totalExpenses)}</span></div>
                    {totalCollected < totalExpectedSales && <div className="flex justify-between text-red-600"><span>Shortage:</span><span className="font-bold">{fmt(totalExpectedSales - totalCollected)}</span></div>}
                    {totalCollected > totalExpectedSales && <div className="flex justify-between text-emerald-600"><span>Overage:</span><span className="font-bold">{fmt(totalCollected - totalExpectedSales)}</span></div>}
                  </CardContent>
                </Card>

                <div><Label>Notes</Label><Textarea value={notes} onChange={e => setNotes(e.target.value)} rows={2} /></div>
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
                <Button onClick={handleCreate} disabled={saving || !selectedLoadingId || items.length === 0}>{saving ? "Creating..." : "Create Return (Draft)"}</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </main>
      </div>
    </div>
  )
}
