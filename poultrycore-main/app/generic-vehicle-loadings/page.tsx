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
import { PackagePlus, Plus, Truck, Check, X, RotateCcw } from "lucide-react"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import {
  getVehicles, getVehicleLoadings, createVehicleLoading, approveVehicleLoading, voidVehicleLoading,
  type GenericVehicle, type VehicleLoading, type VehicleLoadingItem,
} from "@/lib/api/generic-vehicle-loadings"
import { getDrivers, getProducts, getRoutes, type GenericDriver, type GenericProduct, type GenericRoute } from "@/lib/api/generic"
import { fmtMoney as formatCompanyMoney } from "@/lib/currency"

function fmt(n: number) { return formatCompanyMoney(n) }

type ItemRow = { genericProductId: number; productName: string; quantityLoaded: number; unit: string; unitPrice: number }
const blankItem = (): ItemRow => ({ genericProductId: 0, productName: "", quantityLoaded: 0, unit: "", unitPrice: 0 })

export default function GenericVehicleLoadingsPage() {
  const router = useRouter()
  const farmId = useAuthStore((s) => s.activeFarmId) ?? ""
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const logout = useLogout()
  const { toast } = useToast()

  const [loadings, setLoadings] = useState<VehicleLoading[]>([])
  const [vehicles, setVehicles] = useState<GenericVehicle[]>([])
  const [drivers, setDrivers] = useState<GenericDriver[]>([])
  const [products, setProducts] = useState<GenericProduct[]>([])
  const [routes, setRoutes] = useState<GenericRoute[]>([])
  const [loading, setLoading] = useState(true)
  const [statusFilter, setStatusFilter] = useState<string>("")

  // Create dialog
  const [createOpen, setCreateOpen] = useState(false)
  const [vehicleId, setVehicleId] = useState("")
  const [driverId, setDriverId] = useState("")
  const [routeId, setRouteId] = useState("")
  const [openingCash, setOpeningCash] = useState("0")
  const [assistant, setAssistant] = useState("")
  const [notes, setNotes] = useState("")
  const [items, setItems] = useState<ItemRow[]>([blankItem()])
  const [saving, setSaving] = useState(false)

  useEffect(() => { if (activeFarmType && activeFarmType !== "Generic") router.replace("/dashboard") }, [activeFarmType, router])

  const load = useCallback(async () => {
    if (!farmId) return
    setLoading(true)
    try {
      const [l, v, d, p, r] = await Promise.all([
        getVehicleLoadings(farmId, statusFilter || undefined),
        getVehicles(farmId), getDrivers(), getProducts(), getRoutes(),
      ])
      setLoadings(l); setVehicles(v); setDrivers(d); setProducts(p); setRoutes(r)
    } catch {}
    setLoading(false)
  }, [farmId, statusFilter])

  useEffect(() => { load() }, [load])

  const totalExpected = useMemo(() => items.reduce((s, i) => s + i.quantityLoaded * i.unitPrice, 0), [items])

  const updateItem = (idx: number, patch: Partial<ItemRow>) => setItems(is => is.map((it, i) => i === idx ? { ...it, ...patch } : it))

  const pickProduct = (idx: number, productId: string) => {
    const p = products.find(x => x.genericProductId === Number(productId))
    if (!p) { updateItem(idx, { genericProductId: 0, productName: "" }); return }
    updateItem(idx, { genericProductId: p.genericProductId, productName: p.productName, unitPrice: p.sellingPrice, unit: p.unitOfMeasure || "" })
  }

  const handleCreate = async () => {
    const validItems = items.filter(i => i.genericProductId > 0 && i.quantityLoaded > 0)
    if (validItems.length === 0) { toast({ title: "Add at least one product", variant: "destructive" }); return }
    setSaving(true)
    try {
      await createVehicleLoading(farmId, {
        genericVehicleId: vehicleId ? Number(vehicleId) : null,
        genericDriverId: driverId ? Number(driverId) : null,
        genericRouteId: routeId ? Number(routeId) : null,
        driverAssistantName: assistant || null,
        openingCashWithDriver: Number(openingCash) || 0,
        notes: notes || null,
        items: validItems.map(i => ({ genericProductId: i.genericProductId, productName: i.productName, quantityLoaded: i.quantityLoaded, unit: i.unit, unitPrice: i.unitPrice })),
      })
      toast({ title: "Vehicle loading created as Draft" })
      setCreateOpen(false); load()
    } catch (e: any) { toast({ title: "Error", description: e.message, variant: "destructive" }) }
    setSaving(false)
  }

  const handleApprove = async (id: number) => {
    try { await approveVehicleLoading(farmId, id); toast({ title: "Loading approved — stock deducted" }); load() }
    catch (e: any) { toast({ title: "Error", description: e.message, variant: "destructive" }) }
  }

  const handleVoid = async (id: number) => {
    try { await voidVehicleLoading(farmId, id); toast({ title: "Loading voided — stock restored" }); load() }
    catch (e: any) { toast({ title: "Error", description: e.message, variant: "destructive" }) }
  }

  const statusColor = (s: string) => s === "Loaded" ? "default" : s === "Reconciled" ? "default" : s === "Cancelled" ? "destructive" : "secondary"

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h1 className="text-2xl font-semibold text-slate-900 flex items-center gap-2"><PackagePlus className="h-6 w-6 text-emerald-600" /> Vehicle Loadings</h1>
              <p className="text-sm text-slate-500 mt-1">Load multiple products onto vehicles for delivery runs.</p>
            </div>
            <div className="flex gap-2">
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger className="w-36"><SelectValue placeholder="All statuses" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="">All</SelectItem>
                  <SelectItem value="Draft">Draft</SelectItem>
                  <SelectItem value="Loaded">Loaded</SelectItem>
                  <SelectItem value="Reconciled">Reconciled</SelectItem>
                  <SelectItem value="Cancelled">Cancelled</SelectItem>
                </SelectContent>
              </Select>
              <Button onClick={() => { setItems([blankItem()]); setVehicleId(""); setDriverId(""); setRouteId(""); setOpeningCash("0"); setAssistant(""); setNotes(""); setCreateOpen(true) }}>
                <Plus className="h-4 w-4 mr-1" /> Load Vehicle
              </Button>
            </div>
          </div>

          <Card>
            <CardContent className="p-0">
              {loading ? <p className="text-center py-8 text-slate-500">Loading...</p> : loadings.length === 0 ? (
                <p className="text-center py-8 text-slate-500">No vehicle loadings found.</p>
              ) : (
                <Table>
                  <TableHeader><TableRow>
                    <TableHead>Date</TableHead><TableHead>Vehicle</TableHead><TableHead>Driver</TableHead>
                    <TableHead>Route</TableHead><TableHead className="text-right">Products</TableHead>
                    <TableHead className="text-right">Opening Cash</TableHead><TableHead className="text-right">Expected Sales</TableHead>
                    <TableHead>Status</TableHead><TableHead></TableHead>
                  </TableRow></TableHeader>
                  <TableBody>
                    {loadings.map(l => (
                      <TableRow key={l.genericVehicleLoadingId}>
                        <TableCell className="text-sm">{new Date(l.loadDate).toLocaleDateString()}</TableCell>
                        <TableCell className="text-sm font-medium">{l.vehicleName || "—"}{l.vehicleRegistration ? ` (${l.vehicleRegistration})` : ""}</TableCell>
                        <TableCell className="text-sm">{l.driverName || "—"}</TableCell>
                        <TableCell className="text-sm">{l.routeName || "—"}</TableCell>
                        <TableCell className="text-sm text-right">{l.itemCount ?? 0} items ({l.totalQuantityLoaded ?? 0} units)</TableCell>
                        <TableCell className="text-sm text-right">{fmt(l.openingCashWithDriver)}</TableCell>
                        <TableCell className="text-sm text-right font-medium">{fmt(l.totalExpectedSales)}</TableCell>
                        <TableCell><Badge variant={statusColor(l.status)}>{l.status}</Badge></TableCell>
                        <TableCell>
                          <div className="flex gap-1">
                            {l.status === "Draft" && <Button size="sm" variant="outline" onClick={() => handleApprove(l.genericVehicleLoadingId)} title="Approve (deduct stock)"><Check className="h-4 w-4" /></Button>}
                            {(l.status === "Draft" || l.status === "Loaded") && <Button size="sm" variant="ghost" onClick={() => handleVoid(l.genericVehicleLoadingId)} title="Void"><X className="h-4 w-4 text-red-500" /></Button>}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>

          {/* ============ CREATE LOADING DIALOG ============ */}
          <Dialog open={createOpen} onOpenChange={setCreateOpen}>
            <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto">
              <DialogHeader><DialogTitle>Load Vehicle</DialogTitle></DialogHeader>
              <div className="space-y-4">
                <div className="grid grid-cols-3 gap-4">
                  <div>
                    <Label>Vehicle</Label>
                    <Select value={vehicleId} onValueChange={setVehicleId}>
                      <SelectTrigger><SelectValue placeholder="Select vehicle..." /></SelectTrigger>
                      <SelectContent>{vehicles.filter(v => v.status === "Active").map(v => <SelectItem key={v.genericVehicleId} value={String(v.genericVehicleId)}>{v.vehicleName} {v.registrationNumber ? `(${v.registrationNumber})` : ""}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label>Driver</Label>
                    <Select value={driverId} onValueChange={setDriverId}>
                      <SelectTrigger><SelectValue placeholder="Select driver..." /></SelectTrigger>
                      <SelectContent>{drivers.filter(d => d.isActive).map(d => <SelectItem key={d.genericDriverId} value={String(d.genericDriverId)}>{d.driverName}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label>Route</Label>
                    <Select value={routeId} onValueChange={setRouteId}>
                      <SelectTrigger><SelectValue placeholder="Select route..." /></SelectTrigger>
                      <SelectContent>{routes.filter(r => r.isActive).map(r => <SelectItem key={r.genericRouteId} value={String(r.genericRouteId)}>{r.routeName}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div><Label>Opening Cash with Driver</Label><Input type="number" step="0.01" min="0" value={openingCash} onChange={e => setOpeningCash(e.target.value)} /></div>
                  <div><Label>Driver Assistant</Label><Input value={assistant} onChange={e => setAssistant(e.target.value)} placeholder="Optional" /></div>
                </div>

                {/* Product Items */}
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <Label className="font-medium">Products to Load</Label>
                    <Button variant="outline" size="sm" onClick={() => setItems(is => [...is, blankItem()])}><Plus className="h-3 w-3 mr-1" /> Add Product</Button>
                  </div>
                  <Table>
                    <TableHeader><TableRow>
                      <TableHead>Product</TableHead><TableHead className="w-24">Qty</TableHead>
                      <TableHead className="w-24">Unit</TableHead><TableHead className="w-28">Unit Price</TableHead>
                      <TableHead className="w-28 text-right">Expected</TableHead><TableHead className="w-10"></TableHead>
                    </TableRow></TableHeader>
                    <TableBody>
                      {items.map((it, idx) => (
                        <TableRow key={idx}>
                          <TableCell>
                            <Select value={String(it.genericProductId || "")} onValueChange={v => pickProduct(idx, v)}>
                              <SelectTrigger><SelectValue placeholder="Select product..." /></SelectTrigger>
                              <SelectContent>{products.filter(p => p.canSell !== false && p.isActive).map(p => <SelectItem key={p.genericProductId} value={String(p.genericProductId)}>{p.productName}</SelectItem>)}</SelectContent>
                            </Select>
                          </TableCell>
                          <TableCell><Input type="number" step="1" min="0" value={it.quantityLoaded || ""} onChange={e => updateItem(idx, { quantityLoaded: Number(e.target.value) || 0 })} /></TableCell>
                          <TableCell><Input value={it.unit} onChange={e => updateItem(idx, { unit: e.target.value })} placeholder="Unit" /></TableCell>
                          <TableCell><Input type="number" step="0.01" min="0" value={it.unitPrice || ""} onChange={e => updateItem(idx, { unitPrice: Number(e.target.value) || 0 })} /></TableCell>
                          <TableCell className="text-right font-medium">{fmt(it.quantityLoaded * it.unitPrice)}</TableCell>
                          <TableCell><Button variant="ghost" size="sm" onClick={() => setItems(is => is.filter((_, i) => i !== idx))}><X className="h-4 w-4 text-red-500" /></Button></TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                  <div className="text-right mt-2 font-bold">Total Expected: {fmt(totalExpected)}</div>
                </div>

                <div><Label>Notes</Label><Textarea value={notes} onChange={e => setNotes(e.target.value)} rows={2} /></div>
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
                <Button onClick={handleCreate} disabled={saving}>{saving ? "Creating..." : "Create Loading (Draft)"}</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </main>
      </div>
    </div>
  )
}
