"use client"

// Fashion -> Settings (migration 693): order number prefix, the usual deposit, days to the
// fitting and the pickup, inches or centimetres, the measurements the studio takes (in order),
// and a note printed on receipts. Saved by the owner / an admin.

import { useEffect, useState } from "react"
import Link from "next/link"
import { ArrowDown, ArrowUp, Loader2, Plus, Save, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { useToast } from "@/hooks/use-toast"
import { Card, DEFAULT_FASHION_SETTINGS, F, FashionShell, NativeSelect } from "@/components/generic/fashion/fashion-shell"
import { getFashionSettings, saveFashionSettings, type FashionSettings } from "@/lib/api/generic-fashion"

export default function FashionSettingsPage() {
  const { toast } = useToast()
  const [s, setS] = useState<FashionSettings | null>(null)
  const [field, setField] = useState("")
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    getFashionSettings().then((x) => setS(x ?? DEFAULT_FASHION_SETTINGS)).catch(() => setS(DEFAULT_FASHION_SETTINGS))
  }, [])

  if (!s) return <FashionShell title="Fashion settings"><div className="flex items-center gap-2 text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div></FashionShell>

  const moveField = (i: number, d: -1 | 1) => {
    const f = [...s.measureFields]
    const j = i + d
    if (j < 0 || j >= f.length) return
    ;[f[i], f[j]] = [f[j], f[i]]
    setS({ ...s, measureFields: f })
  }

  const save = async () => {
    setBusy(true)
    try {
      const { saved: _saved, ...rest } = s
      await saveFashionSettings(rest)
      setS({ ...s, saved: true })
      toast({ title: "Settings saved" })
    } catch (e: any) { toast({ title: "Not saved", description: e?.message, variant: "destructive" }) }
    finally { setBusy(false) }
  }

  return (
    <FashionShell title="Fashion settings" settings={s}
      actions={<Button id="fs-save" onClick={save} disabled={busy} className="bg-violet-600 hover:bg-violet-700">{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save</Button>}>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Orders">
          <div className="grid gap-3 sm:grid-cols-2">
            <F label="Order number starts with" hint="FS gives FS-0001, FS-0002…"><Input maxLength={8} value={s.orderPrefix} onChange={(e) => setS({ ...s, orderPrefix: e.target.value.toUpperCase() })} /></F>
            <F label="Usual deposit (%)" hint="Suggested on a new order"><Input type="number" min="0" max="100" value={s.depositPct} onChange={(e) => setS({ ...s, depositPct: Number(e.target.value) || 0 })} /></F>
            <F label="Days to the fitting"><Input type="number" min="0" value={s.fittingDays} onChange={(e) => setS({ ...s, fittingDays: Number(e.target.value) || 0 })} /></F>
            <F label="Days to the pickup"><Input type="number" min="0" value={s.pickupDays} onChange={(e) => setS({ ...s, pickupDays: Number(e.target.value) || 0 })} /></F>
            <F label="Note on receipts" className="sm:col-span-2" hint="e.g. Garments not collected after 60 days…"><Textarea rows={3} value={s.orderNote ?? ""} onChange={(e) => setS({ ...s, orderNote: e.target.value || null })} /></F>
          </div>
        </Card>

        <Card title="Measurements you take">
          <F label="Measure in"><NativeSelect value={s.measureUnit} onChange={(v) => setS({ ...s, measureUnit: v as "in" | "cm" })}><option value="in">Inches</option><option value="cm">Centimetres</option></NativeSelect></F>
          <ul className="space-y-1">
            {s.measureFields.map((f, i) => (
              <li key={f} className="flex items-center gap-1 rounded border px-2 py-1 text-sm">
                <span className="flex-1">{f}</span>
                <Button size="icon" variant="ghost" className="h-7 w-7" title="Up" onClick={() => moveField(i, -1)}><ArrowUp className="h-3 w-3" /></Button>
                <Button size="icon" variant="ghost" className="h-7 w-7" title="Down" onClick={() => moveField(i, 1)}><ArrowDown className="h-3 w-3" /></Button>
                <Button size="icon" variant="ghost" className="h-7 w-7" title="Remove" onClick={() => setS({ ...s, measureFields: s.measureFields.filter((x) => x !== f) })}><Trash2 className="h-3 w-3 text-rose-600" /></Button>
              </li>
            ))}
          </ul>
          <div className="flex gap-2">
            <Input value={field} placeholder="Add one, e.g. Back width" onChange={(e) => setField(e.target.value)} />
            <Button variant="outline" disabled={!field.trim()} onClick={() => {
              if (!s.measureFields.some((x) => x.toLowerCase() === field.trim().toLowerCase())) setS({ ...s, measureFields: [...s.measureFields, field.trim()] })
              setField("")
            }}><Plus className="h-4 w-4" /> Add</Button>
          </div>
          <p className="text-xs text-slate-500">Old measurements keep their figures even if you remove a name here.</p>
        </Card>

        <Card title="Your price lists" className="lg:col-span-2">
          <ul className="list-disc pl-5 text-sm text-slate-600 space-y-1">
            <li><b>Fabrics</b> (price per yard and per piece): on the <Link className="text-violet-700 underline" href="/generic-fashion/fabrics">Fabrics</Link> page.</li>
            <li><b>Sewing rates</b> (Kaba &amp; Slit, Kaftan, Suit, Gown…) and extras (embroidery, beading, express fee): add them as services on <Link className="text-violet-700 underline" href="/generic-products">Products &amp; Services</Link>.</li>
            <li><b>Trims</b> (zips, buttons, lining, thread): stock items on the same page.</li>
            <li><b>Tailors and seamstresses</b>: on <Link className="text-violet-700 underline" href="/generic-staff">Staff</Link>.</li>
          </ul>
        </Card>
      </div>
    </FashionShell>
  )
}
