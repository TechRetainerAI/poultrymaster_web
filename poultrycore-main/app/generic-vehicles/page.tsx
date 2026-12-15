"use client"

import { useCallback, useEffect, useState } from "react"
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
import { Car, Plus, Pencil } from "lucide-react"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import { getVehicles, upsertVehicle, VEHICLE_TYPES, FUEL_TYPES, VEHICLE_STATUSES, type GenericVehicle, type GenericVehicleInput } from "@/lib/api/generic-vehicle-loadings"
import { getDrivers, type GenericDriver } from "@/lib/api/generic"

export default function GenericVehiclesPage() {
  const router = useRouter()
  const farmId = useAuthStore((s) => s.activeFarmId) ?? ""
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const logout = useLogout()
  const { toast } = useToast()
  const [vehicles, setVehicles] = useState<GenericVehicle[]>([])
  const [drivers, setDrivers] = useState<GenericDriver[]>([])
  const [loading, setLoading] = useState(true)
  const [dialog, setDialog] = useState(false)
  const [form, setForm] = useState<Partial<GenericVehicleInput>>({ vehicleType: "Truck", status: "Active" })
  const [editId, setEditId] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => { if (activeFarmType && activeFarmType !== "Generic") router.replace("/dashboard") }, [activeFarmType, router])

  const load = useCallback(async () => {
    if (!farmId) return
    setLoading(true)
    try {
      const [v, d] = await Promise.all([getVehicles(farmId), getDrivers()])
      setVehicles(v); setDrivers(d)
    } catch {}
    setLoading(false)
  }, [farmId])

  useEffect(() => { load() }, [load])

  const openNew = () => { setEditId(null); setForm({ vehicleName: "", vehicleType: "Truck", status: "Active" }); setDialog(true) }
  const openEdit = (v: GenericVehicle) => { setEditId(v.genericVehicleId); setForm({ vehicleName: v.vehicleName, vehicleType: v.vehicleType, registrationNumber: v.registrationNumber, capacityUnits: v.capacityUnits, capacityDescription: v.capacityDescription, fuelType: v.fuelType, defaultDriverId: v.defaultDriverId, status: v.status, notes: v.notes }); setDialog(true) }

  const handleSave = async () => {
    if (!form.vehicleName?.trim()) return
    setSaving(true)
    try {
      await upsertVehicle(farmId, { genericVehicleId: editId, vehicleName: form.vehicleName!, vehicleType: form.vehicleType ?? "Truck", registrationNumber: form.registrationNumber, capacityUnits: form.capacityUnits, capacityDescription: form.capacityDescription, fuelType: form.fuelType, defaultDriverId: form.defaultDriverId, status: form.status ?? "Active", notes: form.notes })
      toast({ title: editId ? "Vehicle updated" : "Vehicle created" })
      setDialog(false); load()
    } catch (e: any) { toast({ title: "Error", description: e.message, variant: "destructive" }) }
    setSaving(false)
  }

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h1 className="text-2xl font-semibold text-slate-900 flex items-center gap-2"><Car className="h-6 w-6 text-emerald-600" /> Vehicles</h1>
              <p className="text-sm text-slate-500 mt-1">Manage your delivery fleet — vehicles, capacity, and status.</p>
            </div>
            <Button onClick={openNew}><Plus className="h-4 w-4 mr-1" /> Add Vehicle</Button>
          </div>

          <Card>
            <CardContent className="p-0">
              {loading ? <p className="text-center py-8 text-slate-500">Loading...</p> : vehicles.length === 0 ? (
                <p className="text-center py-8 text-slate-500">No vehicles yet. Add your first vehicle to start loading deliveries.</p>
              ) : (
                <Table>
                  <TableHeader><TableRow>
                    <TableHead>Vehicle</TableHead><TableHead>Type</TableHead><TableHead>Registration</TableHead>
                    <TableHead>Capacity</TableHead><TableHead>Fuel</TableHead><TableHead>Default Driver</TableHead>
                    <TableHead>Status</TableHead><TableHead></TableHead>
                  </TableRow></TableHeader>
                  <TableBody>
                    {vehicles.map(v => (
                      <TableRow key={v.genericVehicleId}>
                        <TableCell className="font-medium">{v.vehicleName}</TableCell>
                        <TableCell>{v.vehicleType}</TableCell>
                        <TableCell>{v.registrationNumber || "—"}</TableCell>
                        <TableCell>{v.capacityUnits ? `${v.capacityUnits} ${v.capacityDescription || "units"}` : "—"}</TableCell>
                        <TableCell>{v.fuelType || "—"}</TableCell>
                        <TableCell>{v.defaultDriverName || "—"}</TableCell>
                        <TableCell><Badge variant={v.status === "Active" ? "default" : "secondary"}>{v.status}</Badge></TableCell>
                        <TableCell><Button variant="ghost" size="sm" onClick={() => openEdit(v)}><Pencil className="h-4 w-4" /></Button></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>

          <Dialog open={dialog} onOpenChange={setDialog}>
            <DialogContent>
              <DialogHeader><DialogTitle>{editId ? "Edit" : "Add"} Vehicle</DialogTitle></DialogHeader>
              <div className="space-y-4">
                <div><Label>Vehicle Name *</Label><Input value={form.vehicleName ?? ""} onChange={e => setForm(f => ({ ...f, vehicleName: e.target.value }))} placeholder="e.g. Delivery Truck #1" /></div>
                <div className="grid grid-cols-2 gap-4">
                  <div><Label>Type</Label><Select value={form.vehicleType ?? "Truck"} onValueChange={v => setForm(f => ({ ...f, vehicleType: v }))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{VEHICLE_TYPES.map(t => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent></Select></div>
                  <div><Label>Registration</Label><Input value={form.registrationNumber ?? ""} onChange={e => setForm(f => ({ ...f, registrationNumber: e.target.value }))} /></div>
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div><Label>Capacity</Label><Input type="number" value={form.capacityUnits ?? ""} onChange={e => setForm(f => ({ ...f, capacityUnits: Number(e.target.value) || undefined }))} /></div>
                  <div><Label>Fuel Type</Label><Select value={form.fuelType ?? ""} onValueChange={v => setForm(f => ({ ...f, fuelType: v || undefined }))}><SelectTrigger><SelectValue placeholder="Select..." /></SelectTrigger><SelectContent>{FUEL_TYPES.map(t => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent></Select></div>
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div><Label>Default Driver</Label><Select value={form.defaultDriverId ? String(form.defaultDriverId) : "__none__"} onValueChange={v => setForm(f => ({ ...f, defaultDriverId: v === "__none__" ? undefined : Number(v) }))}><SelectTrigger><SelectValue placeholder="None" /></SelectTrigger><SelectContent><SelectItem value="__none__">None</SelectItem>{drivers.filter(d => d.isActive).map(d => <SelectItem key={d.genericDriverId} value={String(d.genericDriverId)}>{d.driverName}</SelectItem>)}</SelectContent></Select></div>
                  <div><Label>Status</Label><Select value={form.status ?? "Active"} onValueChange={v => setForm(f => ({ ...f, status: v }))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{VEHICLE_STATUSES.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent></Select></div>
                </div>
                <div><Label>Notes</Label><Textarea value={form.notes ?? ""} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} rows={2} /></div>
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setDialog(false)}>Cancel</Button>
                <Button onClick={handleSave} disabled={saving || !form.vehicleName?.trim()}>{saving ? "Saving..." : "Save"}</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </main>
      </div>
    </div>
  )
}
