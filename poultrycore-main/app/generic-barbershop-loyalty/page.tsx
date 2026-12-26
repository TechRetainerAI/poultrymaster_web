"use client"
import { Suspense, useCallback, useEffect, useState } from "react"
import { Star, Settings, Gift, RefreshCw } from "lucide-react"
import { BarbershopShell } from "@/components/generic/barbershop/barbershop-shell"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import {
  type BarbershopLoyaltySettings, type BarbershopLoyaltyRecord,
  getLoyaltyList, getLoyaltySettings, saveLoyaltySettings, redeemLoyalty,
} from "@/lib/api/generic-barbershop"

export default function Page() { return <Suspense fallback={null}><Content /></Suspense> }

function Content() {
  const { toast } = useToast(); const fmt = useFmt()
  const [loading, setLoading] = useState(true)
  const [records, setRecords] = useState<BarbershopLoyaltyRecord[]>([])
  const [settings, setSettings] = useState<BarbershopLoyaltySettings | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsForm, setSettingsForm] = useState({ visitsforreward: "10", rewardtype: "FreeService", rewarddescription: "Free service after required visits", discountpercent: "100", isactive: true })
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [r, s] = await Promise.all([getLoyaltyList(), getLoyaltySettings()])
      setRecords(r ?? [])
      setSettings(s)
    } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) }
    finally { setLoading(false) }
  }, [toast])
  useEffect(() => { load() }, [load])

  const openSettings = () => {
    if (settings) {
      setSettingsForm({
        visitsforreward: String(settings.visitsforreward),
        rewardtype: settings.rewardtype,
        rewarddescription: settings.rewarddescription ?? "",
        discountpercent: String(settings.discountpercent),
        isactive: settings.isactive,
      })
    }
    setSettingsOpen(true)
  }

  const saveSettings = async () => {
    setSaving(true)
    try {
      await saveLoyaltySettings({
        visitsforreward: parseInt(settingsForm.visitsforreward) || 10,
        rewardtype: settingsForm.rewardtype,
        rewarddescription: settingsForm.rewarddescription,
        discountpercent: parseFloat(settingsForm.discountpercent) || 100,
        isactive: settingsForm.isactive,
      })
      toast({ title: "Settings saved" })
      setSettingsOpen(false)
      load()
    } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) }
    finally { setSaving(false) }
  }

  const handleRedeem = async (customerId: number, name: string) => {
    try {
      await redeemLoyalty(customerId)
      toast({ title: "Reward redeemed", description: `${name}'s reward has been marked as redeemed.` })
      load()
    } catch (e: any) { toast({ title: "Error", description: e?.message, variant: "destructive" }) }
  }

  const withReward = records.filter((r) => r.rewardearned)
  const totalVisits = records.reduce((s, r) => s + r.totalvisits, 0)

  return (
    <BarbershopShell title="Loyalty Program" subtitle="Track customer visits and manage rewards" actions={
      <Button variant="outline" onClick={openSettings}><Settings className="h-4 w-4 mr-1" /> Settings</Button>
    }>
      {/* Stats */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg border bg-white p-3">
          <p className="text-xs text-slate-500">Tracked Customers</p>
          <p className="text-lg font-semibold">{records.length}</p>
        </div>
        <div className="rounded-lg border bg-white p-3">
          <p className="text-xs text-slate-500">Total Visits</p>
          <p className="text-lg font-semibold text-blue-600">{totalVisits}</p>
        </div>
        <div className="rounded-lg border bg-white p-3">
          <p className="text-xs text-slate-500">Rewards Pending</p>
          <p className="text-lg font-semibold text-amber-600">{withReward.length}</p>
        </div>
        <div className="rounded-lg border bg-white p-3">
          <p className="text-xs text-slate-500">Visits for Reward</p>
          <p className="text-lg font-semibold text-emerald-600">{settings?.visitsforreward ?? 10}</p>
        </div>
      </div>

      {/* Status banner */}
      {settings && !settings.isactive && (
        <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
          Loyalty program is currently <strong>disabled</strong>. Enable it in Settings to start tracking.
        </div>
      )}

      {/* Rewards pending section */}
      {withReward.length > 0 && (
        <div className="rounded-lg border bg-white overflow-hidden">
          <div className="px-4 py-2 border-b bg-amber-50 font-medium text-sm flex items-center gap-2"><Gift className="h-4 w-4 text-amber-600" /> Rewards Ready to Redeem</div>
          <div className="divide-y">
            {withReward.map((r) => (
              <div key={r.id} className="flex items-center gap-3 px-4 py-2">
                <div className="flex-1">
                  <span className="font-medium text-sm">{r.customername}</span>
                  <span className="text-xs text-slate-500 ml-2">{r.totalvisits} visits</span>
                </div>
                <Button size="sm" className="bg-amber-600 hover:bg-amber-700" onClick={() => handleRedeem(r.genericcustomerid, r.customername)}>
                  <Gift className="h-3.5 w-3.5 mr-1" /> Redeem
                </Button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* All customers */}
      {loading ? <div className="h-32 animate-pulse rounded-lg bg-slate-200" />
      : records.length === 0 ? (
        <div className="rounded-lg border bg-white p-8 text-center">
          <Star className="mx-auto h-10 w-10 text-slate-300" />
          <p className="mt-2 text-sm text-slate-500">No loyalty records yet. Visits are tracked automatically when linked customers check out.</p>
        </div>
      ) : (
        <div className="rounded-lg border bg-white overflow-hidden">
          <div className="px-4 py-2 border-b bg-slate-50 font-medium text-sm flex items-center justify-between">
            <span className="flex items-center gap-2"><Star className="h-4 w-4" /> All Customers</span>
            <Button variant="ghost" size="sm" onClick={load}><RefreshCw className="h-3.5 w-3.5" /></Button>
          </div>
          <table className="w-full text-sm">
            <thead><tr className="border-b text-left text-xs text-slate-500">
              <th className="px-4 py-2">Customer</th>
              <th className="px-4 py-2">Phone</th>
              <th className="px-4 py-2 text-right">Visits</th>
              <th className="px-4 py-2 text-right">To Reward</th>
              <th className="px-4 py-2 text-right">Last Visit</th>
              <th className="px-4 py-2 text-right">Status</th>
            </tr></thead>
            <tbody>
              {records.map((r) => (
                <tr key={r.id} className="border-b last:border-0">
                  <td className="px-4 py-2 font-medium">{r.customername}</td>
                  <td className="px-4 py-2 text-slate-500">{r.phonenumber || "—"}</td>
                  <td className="px-4 py-2 text-right">{r.totalvisits}</td>
                  <td className="px-4 py-2 text-right">{r.visitsremaining}</td>
                  <td className="px-4 py-2 text-right text-slate-500">{r.lastvisitdate ? new Date(r.lastvisitdate).toLocaleDateString([], { month: "short", day: "numeric" }) : "—"}</td>
                  <td className="px-4 py-2 text-right">
                    {r.rewardearned ? <Badge className="bg-amber-500 text-white text-[10px]">Reward!</Badge>
                    : r.rewardredeemed ? <Badge variant="outline" className="text-[10px]">Redeemed</Badge>
                    : <span className="text-xs text-slate-400">Collecting</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Settings dialog */}
      <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>Loyalty Settings</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div>
              <Label>Visits for Reward</Label>
              <Input type="number" value={settingsForm.visitsforreward} onChange={(e) => setSettingsForm((f) => ({ ...f, visitsforreward: e.target.value }))} />
              <p className="text-xs text-slate-500 mt-0.5">Customer gets a reward after this many visits</p>
            </div>
            <div>
              <Label>Reward Type</Label>
              <Select value={settingsForm.rewardtype} onValueChange={(v) => setSettingsForm((f) => ({ ...f, rewardtype: v }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="FreeService">Free Service</SelectItem>
                  <SelectItem value="Discount">Discount</SelectItem>
                  <SelectItem value="FreeProduct">Free Product</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {settingsForm.rewardtype === "Discount" && (
              <div>
                <Label>Discount %</Label>
                <Input type="number" value={settingsForm.discountpercent} onChange={(e) => setSettingsForm((f) => ({ ...f, discountpercent: e.target.value }))} />
              </div>
            )}
            <div>
              <Label>Description</Label>
              <Input value={settingsForm.rewarddescription} onChange={(e) => setSettingsForm((f) => ({ ...f, rewarddescription: e.target.value }))} placeholder="e.g. Free haircut after 10 visits" />
            </div>
            <div className="flex items-center gap-2">
              <input type="checkbox" checked={settingsForm.isactive} onChange={(e) => setSettingsForm((f) => ({ ...f, isactive: e.target.checked }))} className="rounded border-slate-300" />
              <Label>Program Active</Label>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSettingsOpen(false)}>Cancel</Button>
            <Button className="bg-amber-700 hover:bg-amber-800" onClick={saveSettings} disabled={saving}>{saving ? "Saving..." : "Save"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </BarbershopShell>
  )
}
