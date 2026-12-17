"use client"

// "Sold, died or culled" and "Move to another group" for one tagged animal,
// used by the Animal register rows and the animal's own page.

import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useToast } from "@/hooks/use-toast"
import { listGroups, moveAnimal, setAnimalStatus, type AnimalStatus, type LivestockAnimal, type LivestockGroup } from "@/lib/api/livestock"
import { AMBER_BUTTON, todayIso } from "./livestock-page"

export const ANIMAL_STATUS_LABEL: Record<AnimalStatus, string> = { Active: "Alive", Sold: "Sold", Dead: "Died", Culled: "Culled" }
const STATUS_LABEL = ANIMAL_STATUS_LABEL

export function AnimalStatusDialog({ animal, onClose, onDone }: { animal: LivestockAnimal; onClose: () => void; onDone: () => void }) {
  const { toast } = useToast()
  const [status, setStatus] = useState<AnimalStatus>("Sold")
  const [date, setDate] = useState(todayIso())
  const [notes, setNotes] = useState("")
  const [saving, setSaving] = useState(false)
  const save = async () => {
    setSaving(true)
    try {
      await setAnimalStatus(animal.animalId, status, date, notes.trim() || null)
      toast({ title: `Tag ${animal.tagNumber} marked ${STATUS_LABEL[status].toLowerCase()}` })
      onDone()
    } catch (e: any) {
      toast({ title: "Not changed", description: e?.message ?? String(e), variant: "destructive" })
    } finally { setSaving(false) }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>Tag {animal.tagNumber} left the farm</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>What happened</Label>
              <Select value={status} onValueChange={(v) => setStatus(v as AnimalStatus)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="Sold">Sold</SelectItem>
                  <SelectItem value="Dead">Died</SelectItem>
                  <SelectItem value="Culled">Culled</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label htmlFor="s-date">Date</Label>
              <Input id="s-date" type="date" max={todayIso()} value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
          </div>
          <div>
            <Label htmlFor="s-notes">{status === "Dead" ? "Cause" : "Notes"}</Label>
            <Textarea id="s-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
          <p className="text-xs text-stone-500">{animal.groupName} goes down by one.</p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button className={AMBER_BUTTON} disabled={saving || !date} onClick={save}>{saving ? "Saving…" : "Save"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function AnimalMoveDialog({ animal, onClose, onDone }: { animal: LivestockAnimal; onClose: () => void; onDone: () => void }) {
  const { toast } = useToast()
  const [groups, setGroups] = useState<LivestockGroup[]>([])
  const [to, setTo] = useState("")
  const [date, setDate] = useState(todayIso())
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    listGroups().then((gs) => setGroups(gs.filter((g) => g.speciesCode === animal.speciesCode && g.groupId !== animal.groupId)))
      .catch(() => setGroups([]))
  }, [animal.speciesCode, animal.groupId])
  const save = async () => {
    setSaving(true)
    try { await moveAnimal(animal.animalId, Number(to), date); toast({ title: "Moved" }); onDone() }
    catch (e: any) { toast({ title: "Not moved", description: e?.message ?? String(e), variant: "destructive" }) }
    finally { setSaving(false) }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>Move tag {animal.tagNumber}</DialogTitle></DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label>To group</Label>
            <Select value={to} onValueChange={setTo}>
              <SelectTrigger><SelectValue placeholder={groups.length ? "Choose" : "No other group"} /></SelectTrigger>
              <SelectContent>{groups.map((g) => <SelectItem key={g.groupId} value={String(g.groupId)}>{g.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div>
            <Label htmlFor="m-date">Date</Label>
            <Input id="m-date" type="date" max={todayIso()} value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button className={AMBER_BUTTON} disabled={saving || !to} onClick={save}>{saving ? "Saving…" : "Move"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
