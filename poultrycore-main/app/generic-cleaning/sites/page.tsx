"use client"

// Cleaning -> Clients' places (migration 678): every place a client has cleaned: a home, an office,
// a shop... One client may have several. Each place keeps the address, a landmark the crew can
// find, size (rooms), access notes ("call gate security", "dog in the yard") and a contact on site.
// A place with jobs is kept for its history; an unused one can be removed.

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { CalendarPlus, Loader2, MapPin, Pencil, Plus, Search, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useToast } from "@/hooks/use-toast"
import { Card, CleaningShell } from "@/components/generic/cleaning/cleaning-shell"
import { EMPTY_SITE_FORM as EMPTY, SiteDialog, type SiteForm as Form } from "@/components/generic/cleaning/site-dialog"
import { useGarageConfirm } from "@/components/generic/garage/garage-confirm"
import { deleteCleanSite, getCleanSites, type CleanSite } from "@/lib/api/generic-cleaning"
import { getCustomers, type GenericCustomer } from "@/lib/api/generic"
import { fmtBusinessDate } from "@/lib/regional/business-time"


export default function CleaningSitesPage() {
  const { toast } = useToast()
  const [ask, confirmCard] = useGarageConfirm()
  const [sites, setSites] = useState<CleanSite[] | null>(null)
  const [customers, setCustomers] = useState<GenericCustomer[]>([])
  const [search, setSearch] = useState("")
  const [edit, setEdit] = useState<Form | null>(null)

  const load = () => getCleanSites().then(setSites).catch((e) => { setSites([]); toast({ title: "Could not load", description: e?.message, variant: "destructive" }) })
  useEffect(() => {
    load()
    getCustomers().then(setCustomers).catch(() => undefined)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const shown = useMemo(() => {
    const k = search.trim().toLowerCase()
    return (sites ?? []).filter((s) => !k || [s.siteName, s.customerName, s.address, s.landmark, s.customerPhone].some((x) => x?.toLowerCase().includes(k)))
  }, [sites, search])

  const remove = async (s: CleanSite) => {
    if (!(await ask({ title: `Remove “${s.siteName}”?`, message: "Only a place with no jobs can be removed.", tone: "danger", confirmLabel: "Remove" }))) return
    try { await deleteCleanSite(s.siteId); load() } catch (e: any) { toast({ title: "Could not remove", description: e?.message, variant: "destructive" }) }
  }

  const toForm = (s: CleanSite): Form => ({
    siteId: s.siteId, clientMode: "existing", customerId: String(s.customerId), clientName: "", clientPhone: "",
    siteName: s.siteName, siteType: s.siteType, address: s.address ?? "", landmark: s.landmark ?? "", rooms: s.rooms != null ? String(s.rooms) : "",
    sizeNote: s.sizeNote ?? "", accessNotes: s.accessNotes ?? "", contactName: s.contactName ?? "", contactPhone: s.contactPhone ?? "",
  })

  return (
    <CleaningShell title="Clients' places" subtitle="Homes, offices and other places you clean, with how to find them and get in"
      actions={<Button id="site-new" onClick={() => setEdit(EMPTY)} className="bg-teal-600 hover:bg-teal-700"><Plus className="h-4 w-4" /> Add a place</Button>}>
      {confirmCard}
      <Card>
        <div className="relative">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
          <Input className="pl-8" placeholder="Search by place, client, phone or area" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        {sites === null ? (
          <div className="flex items-center gap-2 text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
        ) : shown.length === 0 ? (
          <p className="text-sm text-slate-500">{sites.length === 0 ? "No places yet. Add the first one, or add it while booking a job." : "Nothing matches the search."}</p>
        ) : (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {shown.map((s) => (
              <div key={s.siteId} className="rounded-lg border p-3 space-y-1.5 text-sm" data-testid="site-card">
                <div className="flex items-start gap-2">
                  <MapPin className="mt-0.5 h-4 w-4 text-teal-600" />
                  <div className="flex-1 min-w-0">
                    <div className="font-medium text-slate-900">{s.siteName} <span className="text-xs font-normal text-slate-500">· {s.siteType}</span></div>
                    <div className="text-slate-600">{s.customerName}{s.customerPhone ? ` · ${s.customerPhone}` : ""}</div>
                  </div>
                </div>
                {(s.address || s.landmark) && <div className="text-slate-600">{[s.address, s.landmark].filter(Boolean).join(" · ")}</div>}
                {(s.rooms != null || s.sizeNote) && <div className="text-xs text-slate-500">{[s.rooms != null ? `${s.rooms} rooms` : null, s.sizeNote].filter(Boolean).join(" · ")}</div>}
                {s.accessNotes && <div className="rounded bg-amber-50 px-2 py-1 text-xs text-amber-800">{s.accessNotes}</div>}
                <div className="text-xs text-slate-500">
                  {s.jobCount} job{s.jobCount === 1 ? "" : "s"}
                  {s.lastVisit ? ` · last cleaned ${fmtBusinessDate(s.lastVisit)}` : ""}
                  {s.nextVisit ? ` · next ${fmtBusinessDate(s.nextVisit)}` : ""}
                </div>
                <div className="flex gap-2 pt-1">
                  <Link href={`/generic-cleaning/new?site=${s.siteId}`} className="inline-flex items-center gap-1 rounded-md bg-teal-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-teal-700">
                    <CalendarPlus className="h-3.5 w-3.5" /> Book
                  </Link>
                  <Button size="sm" variant="outline" className="h-7" onClick={() => setEdit(toForm(s))}><Pencil className="h-3.5 w-3.5" /> Edit</Button>
                  {s.jobCount === 0 && <Button size="sm" variant="outline" className="h-7 text-rose-600" onClick={() => remove(s)}><Trash2 className="h-3.5 w-3.5" /></Button>}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
      <SiteDialog open={!!edit} initial={edit ?? EMPTY} customers={customers} onClose={() => setEdit(null)}
        onSaved={() => { setEdit(null); load(); getCustomers().then(setCustomers).catch(() => undefined) }} />
    </CleaningShell>
  )
}
