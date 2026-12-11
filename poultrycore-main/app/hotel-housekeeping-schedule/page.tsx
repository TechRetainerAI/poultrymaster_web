"use client"
import { companyToday } from "@/lib/regional/business-time"
import { useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { Loader2, CalendarCheck, Plus, Play, CheckCircle2, SkipForward, Users } from "lucide-react"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"
import { useToast } from "@/hooks/use-toast"
import {
  listHKSchedule, createHKSchedule, bulkCreateHKSchedule, updateHKScheduleStatus,
  listHotelRooms, listHotelHKTaskTypes, listHotelStaff,
  type HotelRoom, type HotelHKTaskType, type HotelStaff,
} from "@/lib/api/hotel"
import { HotelOtherSelect, type HotelOtherSelectHandle } from "@/components/hotel/other-select"

const STATUS_COLORS: Record<string, string> = { Scheduled: "bg-blue-100 text-blue-700", InProgress: "bg-amber-100 text-amber-700", Completed: "bg-emerald-100 text-emerald-700", Skipped: "bg-slate-100 text-slate-700" }

export default function HotelHKSchedulePage() {
  const router = useRouter(); const { toast } = useToast(); const logout = useLogout()
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const [items, setItems] = useState<any[]>([])
  const [rooms, setRooms] = useState<HotelRoom[]>([])
  const [taskTypes, setTaskTypes] = useState<HotelHKTaskType[]>([])
  const [staff, setStaff] = useState<any[]>([])
  const [loading, setLoading] = useState(true); const [bulking, setBulking] = useState(false)
  const [schedDate, setSchedDate] = useState(companyToday())
  const [open, setOpen] = useState(false); const [saving, setSaving] = useState(false)
  // Handle on the Task Type dropdown -- see handleSave.
  const taskTypeOther = useRef<HotelOtherSelectHandle>(null)
  const [form, setForm] = useState({ scheduleDate: "", hotelRoomId: 0, assignedTo: "", taskType: "Daily Cleaning", priority: "Normal", notes: "" })
  const [assignedSelection, setAssignedSelection] = useState("")
  const [customAssigned, setCustomAssigned] = useState("")

  useEffect(() => { if (!activeFarmType) return; if (activeFarmType !== "Hotel") { router.replace("/dashboard"); return }; load() }, [activeFarmType, router])
  useEffect(() => { if (activeFarmType === "Hotel") load() }, [schedDate])

  async function load() {
    setLoading(true)
    try {
      const [s, r, tt, st] = await Promise.all([
        listHKSchedule(schedDate),
        listHotelRooms(),
        listHotelHKTaskTypes().catch(() => []),
        listHotelStaff().catch(() => []),
      ])
      setItems(s); setRooms(r); setTaskTypes(tt)
      setStaff(st.filter((s: any) => (s.isActive ?? s.isactive) && (s.department ?? s.Department ?? "").toLowerCase().includes("housekeeping")))
    } catch (e: any) {
      toast({ title: "Failed", description: e?.message, variant: "destructive" })
    } finally { setLoading(false) }
  }

  async function handleBulk() {
    setBulking(true)
    try {
      const r = await bulkCreateHKSchedule({ scheduleDate: schedDate, taskType: "Daily Cleaning" })
      toast({ title: `${r.created} room(s) scheduled out of ${r.totalRooms} occupied` }); await load()
    } catch (e: any) { toast({ title: "Failed", description: e?.message, variant: "destructive" }) }
    finally { setBulking(false) }
  }

  function openCreate() {
    setForm({ scheduleDate: schedDate, hotelRoomId: 0, assignedTo: "", taskType: "", priority: "Normal", notes: "" })
    setAssignedSelection(""); setCustomAssigned("")
    setOpen(true)
  }

  async function handleSave() {
    if (!form.hotelRoomId) { toast({ title: "Select a room", variant: "destructive" }); return }
    if (!form.taskType) { toast({ title: "Select a task type", variant: "destructive" }); return }
    setSaving(true)
    try {
      await createHKSchedule({ ...form, scheduleDate: schedDate })
      // Before setOpen(false): closing unmounts the field and nulls the ref.
      await taskTypeOther.current?.remember()
      toast({ title: "Scheduled" }); setOpen(false); await load()
    } catch (e: any) { toast({ title: "Failed", description: e?.message, variant: "destructive" }) }
    finally { setSaving(false) }
  }

  async function doStatus(id: number, status: string) {
    try { await updateHKScheduleStatus(id, status); toast({ title: `Status → ${status}` }); await load() }
    catch (e: any) { toast({ title: "Failed", description: e?.message, variant: "destructive" }) }
  }

  const scheduled = items.filter((i: any) => i.status === "Scheduled").length
  const inProgress = items.filter((i: any) => i.status === "InProgress").length
  const completed = items.filter((i: any) => i.status === "Completed").length
  const skipped = items.filter((i: any) => i.status === "Skipped").length

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6">
          {/* Stacks on a phone. Side by side, "Housekeeping Schedule" wrapped to
              two lines and the 200px "Schedule All Occupied" button still pushed
              "+ Add" past the right edge — both visible in the 2026-09-18
              screenshots. min-w-0 on the text block is what actually lets the
              heading wrap instead of forcing the row wider than the screen. */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between mb-4">
            <div className="flex items-center gap-3 min-w-0">
              <div className="rounded-xl bg-violet-100 p-2.5 shrink-0"><CalendarCheck className="h-6 w-6 text-violet-700" /></div>
              <div className="min-w-0">
                <h1 className="text-xl sm:text-2xl font-bold text-slate-900 break-words">Housekeeping Schedule</h1>
                <p className="text-sm text-slate-500">{items.length} entries for {schedDate}</p>
              </div>
            </div>
            {/* Full width and evenly split on a phone, so both buttons are
                comfortably tappable rather than squeezed against the edge. */}
            <div className="flex gap-2 shrink-0">
              <Button variant="outline" onClick={handleBulk} disabled={bulking} className="flex-1 sm:flex-none h-10">
                {bulking ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <Users className="h-4 w-4 mr-1" />} Schedule All Occupied
              </Button>
              <Button onClick={openCreate} className="flex-1 sm:flex-none h-10 bg-violet-600 hover:bg-violet-700"><Plus className="h-4 w-4 mr-1" /> Add</Button>
            </div>
          </div>

          {/* The date input was a fixed w-44 beside an inline label; on a phone
              it left a stranded gap. It now takes the rest of the row. */}
          <div className="flex items-center gap-3 mb-4">
            <Label className="shrink-0">Date:</Label>
            <Input type="date" value={schedDate} onChange={(e) => setSchedDate(e.target.value)} className="h-10 flex-1 sm:flex-none sm:w-44" />
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
            <Card><CardContent className="p-3 text-center"><div className="text-2xl font-bold text-blue-700">{scheduled}</div><div className="text-xs text-slate-500">Scheduled</div></CardContent></Card>
            <Card><CardContent className="p-3 text-center"><div className="text-2xl font-bold text-amber-700">{inProgress}</div><div className="text-xs text-slate-500">In Progress</div></CardContent></Card>
            <Card><CardContent className="p-3 text-center"><div className="text-2xl font-bold text-emerald-700">{completed}</div><div className="text-xs text-slate-500">Completed</div></CardContent></Card>
            <Card><CardContent className="p-3 text-center"><div className="text-2xl font-bold text-slate-500">{skipped}</div><div className="text-xs text-slate-500">Skipped</div></CardContent></Card>
          </div>

          {loading ? <div className="flex justify-center py-20"><Loader2 className="h-8 w-8 animate-spin text-violet-600" /></div> : (
            <Card><CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full text-sm min-w-[520px]">
                <thead className="bg-slate-50 border-b">
                  <tr>
                    <th className="text-left p-3">Room</th>
                    <th className="text-left p-3">Floor</th>
                    <th className="text-left p-3">Type</th>
                    <th className="text-left p-3">Task</th>
                    <th className="text-left p-3">Assigned</th>
                    <th className="text-left p-3">Priority</th>
                    <th className="text-left p-3">Status</th>
                    <th className="text-left p-3">Time</th>
                    <th className="text-right p-3">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((s: any, i: number) => {
                    const elapsed = s.starttime && s.endtime ? `${Math.round((new Date(s.endtime).getTime() - new Date(s.starttime).getTime()) / 60000)} min` : s.starttime ? "In progress..." : "—"
                    return (
                      <tr key={s.hotelschedid ?? i} className="border-b hover:bg-slate-50">
                        <td className="p-3 font-semibold text-violet-700">{s.roomnumber}</td>
                        <td className="p-3">{s.floorname ?? "—"}</td>
                        <td className="p-3 text-xs">{s.roomtypename ?? "—"}</td>
                        <td className="p-3"><Badge variant="outline" className="bg-violet-50 text-violet-700">{s.tasktype}</Badge></td>
                        <td className="p-3">{s.assignedto ?? "—"}</td>
                        <td className="p-3">
                          <Badge variant="outline" className={s.priority === "High" ? "bg-red-50 text-red-700" : s.priority === "Normal" ? "bg-blue-50 text-blue-700" : "bg-slate-50"}>{s.priority}</Badge>
                        </td>
                        <td className="p-3"><Badge className={STATUS_COLORS[s.status] ?? ""}>{s.status}</Badge></td>
                        <td className="p-3 text-xs">{elapsed}</td>
                        <td className="p-3 text-right whitespace-nowrap">
                          {s.status === "Scheduled" && (
                            <>
                              <Button size="sm" variant="ghost" onClick={() => doStatus(s.hotelschedid, "InProgress")} title="Start"><Play className="h-4 w-4 text-blue-600" /></Button>
                              <Button size="sm" variant="ghost" onClick={() => doStatus(s.hotelschedid, "Skipped")} title="Skip"><SkipForward className="h-4 w-4 text-slate-500" /></Button>
                            </>
                          )}
                          {s.status === "InProgress" && <Button size="sm" variant="ghost" onClick={() => doStatus(s.hotelschedid, "Completed")} title="Complete"><CheckCircle2 className="h-4 w-4 text-emerald-600" /></Button>}
                        </td>
                      </tr>
                    )
                  })}
                  {items.length === 0 && <tr><td colSpan={9} className="p-8 text-center text-slate-400">No schedule for this date. Click &quot;Schedule All Occupied&quot; to create today&apos;s roster.</td></tr>}
                </tbody>
                </table>
              </div>
            </CardContent></Card>
          )}

          {/* Add Schedule Entry Dialog */}
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogContent>
              <DialogHeader><DialogTitle>Add Schedule Entry</DialogTitle></DialogHeader>
              <div className="space-y-4">
                <div>
                  <Label>Room *</Label>
                  <Select value={form.hotelRoomId ? String(form.hotelRoomId) : "__none__"} onValueChange={(v) => setForm((f) => ({ ...f, hotelRoomId: v === "__none__" ? 0 : Number(v) }))}>
                    <SelectTrigger><SelectValue placeholder="Select room" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none__">-- Select --</SelectItem>
                      {rooms.map((r: any) => <SelectItem key={r.hotelRoomId} value={String(r.hotelRoomId)}>Room {r.roomNumber} ({r.status})</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <Label>Task Type *</Label>
                    <HotelOtherSelect
                      ref={taskTypeOther}
                      listKey="HKTaskType"
                      baseOptions={taskTypes.map((t) => t.description)}
                      value={form.taskType}
                      onChange={(v) => setForm((f) => ({ ...f, taskType: v ?? "" }))}
                      placeholder="Select task"
                      includeNone
                      noneLabel="Select task"
                      otherLabel="Other (type task)"
                    />
                  </div>
                  <div>
                    <Label>Priority</Label>
                    <Select value={form.priority} onValueChange={(v) => setForm((f) => ({ ...f, priority: v }))}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="Low">Low</SelectItem>
                        <SelectItem value="Normal">Normal</SelectItem>
                        <SelectItem value="High">High</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>


                <div>
                  <Label>Assigned To</Label>
                  <Select value={assignedSelection || "__none__"} onValueChange={(v) => {
                    const sel = v === "__none__" ? "" : v
                    setAssignedSelection(sel)
                    if (sel !== "__other__") { setCustomAssigned(""); setForm((f) => ({ ...f, assignedTo: sel })) }
                    else { setForm((f) => ({ ...f, assignedTo: customAssigned || "" })) }
                  }}>
                    <SelectTrigger><SelectValue placeholder="Select staff" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none__">Unassigned</SelectItem>
                      {staff.map((s: any) => {
                        const fn = s.firstName ?? s.firstname ?? ""
                        const ln = s.lastName ?? s.lastname ?? ""
                        const role = s.role ?? ""
                        const dept = s.department ?? ""
                        const id = s.hotelStaffId ?? s.hotelstaffid
                        return <SelectItem key={id} value={`${fn} ${ln}`}>{fn} {ln} — {role}{dept ? ` (${dept})` : ""}</SelectItem>
                      })}
                      <SelectItem value="__other__">Other (type name)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                {assignedSelection === "__other__" && (
                  <div>
                    <Label>Staff Name</Label>
                    <Input value={customAssigned} onChange={(e) => { setCustomAssigned(e.target.value); setForm((f) => ({ ...f, assignedTo: e.target.value })) }} placeholder="Type staff name" />
                  </div>
                )}

                <div>
                  <Label>Notes</Label>
                  <Input value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} placeholder="Special instructions" />
                </div>
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
                <Button onClick={handleSave} disabled={saving} className="bg-violet-600 hover:bg-violet-700">
                  {saving && <Loader2 className="h-4 w-4 mr-1 animate-spin" />} Schedule
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </main>
      </div>
    </div>
  )
}
