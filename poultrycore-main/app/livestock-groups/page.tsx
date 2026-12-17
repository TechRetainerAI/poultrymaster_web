"use client"

// Animal Groups -- laid out like poultry's Flocks page: farm totals, filters,
// then a table with a status badge and Edit / Delete on every row (cards on a
// phone). Head now comes from the head ledger. Clicking a name opens the
// group for its history, tagging, closing and the rest.

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import {
  AlertCircle, ArrowDown, ArrowUp, ArrowUpDown, Calendar, ChevronDown, Home, Layers, Package, PawPrint, Pencil, Plus,
  RefreshCw, Search, Tag, Trash2, Users,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { DataPagination } from "@/components/ui/data-pagination"
import { usePagination } from "@/hooks/use-pagination"
import { useIsMobile } from "@/hooks/use-mobile"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { ConfirmDeleteDialog } from "@/components/ui/confirm-delete-dialog"
import { deleteGroup, listGroups, type GroupPurpose, type LivestockGroup } from "@/lib/api/livestock"
import { useLivestockSpecies } from "@/hooks/use-livestock-species"
import { GroupFormDialog } from "@/components/livestock/group-form-dialog"
import { AMBER_BUTTON, EmptyState, LivestockPage, LoadError, Loading, fmtAge, fmtDate, fmtNum } from "@/components/livestock/livestock-page"
import { cn } from "@/lib/utils"

const ALL = "__all"
const NONE = "__none"

const PURPOSES: GroupPurpose[] = ["Meat", "Eggs", "Milk", "Breeding", "Mixed"]
type TaggingFilter = typeof ALL | "all" | "some" | "none"
const AGES = [
  { key: "u6m", label: "Under 6 months", test: (d: number) => d < 183 },
  { key: "6to12m", label: "6 to 12 months", test: (d: number) => d >= 183 && d < 365 },
  { key: "1to2y", label: "1 to 2 years", test: (d: number) => d >= 365 && d < 730 },
  { key: "o2y", label: "Over 2 years", test: (d: number) => d >= 730 },
] as const

type SortField = "name" | "head" | "startDate" | "ageDays"

function StatusBadge({ g }: { g: LivestockGroup }) {
  return g.status === "Active"
    ? <Badge className="bg-green-100 text-green-800 hover:bg-green-100">Active</Badge>
    : <Badge variant="secondary" className="bg-slate-800 text-white" title={[g.closedDate && `Closed ${fmtDate(g.closedDate)}`, g.closeReason].filter(Boolean).join(" — ")}>Closed</Badge>
}

function AnimalsCount({ g }: { g: LivestockGroup }) {
  return g.placed !== g.head
    ? <span title={`${fmtNum(g.head)} now of ${fmtNum(g.placed)} placed`}>{fmtNum(g.head)} <span className="text-slate-400">of</span> {fmtNum(g.placed)}</span>
    : <span>{fmtNum(g.head)}</span>
}

export default function LivestockGroupsPage() {
  const router = useRouter()
  const isMobile = useIsMobile()
  const { kept, loaded } = useLivestockSpecies()
  const [groups, setGroups] = useState<LivestockGroup[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState<"Active" | "Closed" | "All">("Active")
  const includeClosed = status !== "Active"
  const [species, setSpecies] = useState(ALL)
  const [search, setSearch] = useState("")
  const [pen, setPen] = useState(ALL)
  const [breed, setBreed] = useState(ALL)
  const [purpose, setPurpose] = useState<GroupPurpose | typeof ALL>(ALL)
  const [tagging, setTagging] = useState<TaggingFilter>(ALL)
  const [age, setAge] = useState(ALL)
  const [sortField, setSortField] = useState<SortField | null>(null)
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc")
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<LivestockGroup | null>(null)
  const [deleting, setDeleting] = useState<LivestockGroup | null>(null)
  const [tableOnPhone, setTableOnPhone] = useState(false)

  const load = useCallback(async () => {
    setError(null)
    try { setGroups(await listGroups(includeClosed)) } catch (e: any) { setError(e?.message ?? String(e)) }
  }, [includeClosed])
  useEffect(() => { load() }, [load])

  const ofKind = useMemo(() => (groups ?? []).filter((g) => species === ALL || g.speciesCode === species), [groups, species])
  const pens = useMemo(() => [...new Set(ofKind.map((g) => g.penName).filter((x): x is string => !!x))].sort(), [ofKind])
  const breeds = useMemo(() => [...new Set(ofKind.map((g) => g.breed).filter((x): x is string => !!x))].sort(), [ofKind])
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase()
    const list = ofKind.filter((g) => {
      if (status !== "All" && g.status !== status) return false
      if (q && !`${g.name} ${g.batchCode ?? ""} ${g.breed ?? ""}`.toLowerCase().includes(q)) return false
      if (pen === NONE ? !!g.penName : pen !== ALL && g.penName !== pen) return false
      if (breed === NONE ? !!g.breed : breed !== ALL && g.breed !== breed) return false
      if (purpose !== ALL && g.purpose !== purpose) return false
      if (tagging === "all" && !(g.head > 0 && g.tagged >= g.head)) return false
      if (tagging === "some" && !(g.tagged > 0 && g.tagged < g.head)) return false
      if (tagging === "none" && g.tagged > 0) return false
      if (age !== ALL) {
        const band = AGES.find((x) => x.key === age)
        if (!band?.test(g.ageDays)) return false
      }
      return true
    })
    if (!sortField) return list
    const dir = sortDir === "asc" ? 1 : -1
    return [...list].sort((a, b) => {
      const x = a[sortField], y = b[sortField]
      return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y))) * dir
    })
  }, [ofKind, status, search, pen, breed, purpose, tagging, age, sortField, sortDir])
  const pg = usePagination(shown, 10)
  const filtering = !!search || species !== ALL || status !== "Active" || pen !== ALL || breed !== ALL || purpose !== ALL || tagging !== ALL || age !== ALL
  const clear = () => {
    setSearch(""); setSpecies(ALL); setStatus("Active"); setPen(ALL); setBreed(ALL); setPurpose(ALL); setTagging(ALL); setAge(ALL)
  }
  const totals = useMemo(() => {
    const active = shown.filter((g) => g.status === "Active")
    return {
      groups: active.length,
      placed: active.reduce((s, g) => s + g.placed, 0),
      deaths: active.reduce((s, g) => s + g.deaths, 0),
      head: active.reduce((s, g) => s + g.head, 0),
      tagged: active.reduce((s, g) => s + g.tagged, 0),
    }
  }, [shown])

  const sortBy = (f: SortField) => {
    if (sortField === f) setSortDir((d) => (d === "asc" ? "desc" : "asc"))
    else { setSortField(f); setSortDir("asc") }
  }
  const SortHead = ({ field, children, className }: { field: SortField; children: React.ReactNode; className?: string }) => (
    <TableHead className={cn("font-semibold text-slate-900 cursor-pointer hover:bg-slate-100", className)} onClick={() => sortBy(field)}>
      <div className="flex items-center gap-2">
        {children}
        {sortField === field
          ? (sortDir === "asc" ? <ArrowUp className="h-4 w-4" /> : <ArrowDown className="h-4 w-4" />)
          : <ArrowUpDown className="h-4 w-4 text-slate-400" />}
      </div>
    </TableHead>
  )

  // A closed group is history: it is reopened from its page, never deleted here.
  const rowActions = (g: LivestockGroup, wide = false) => (
    <>
      <Button variant={wide ? "outline" : "ghost"} size={wide ? "sm" : "icon"} title="Edit"
        className={wide ? "flex-1 h-10" : "h-8 w-8 hover:bg-blue-50 hover:text-blue-600"} onClick={() => setEditing(g)}>
        <Pencil className={wide ? "h-4 w-4 mr-2" : "w-4 h-4"} />{wide && "Edit"}
      </Button>
      {g.status === "Active" && (
        <Button variant={wide ? "outline" : "ghost"} size={wide ? "sm" : "icon"} title="Delete"
          className={wide ? "flex-1 h-10 text-red-600 border-red-200 hover:bg-red-50" : "h-8 w-8 text-red-600 hover:text-red-700 hover:bg-red-50"}
          onClick={() => setDeleting(g)}>
          <Trash2 className={wide ? "h-4 w-4 mr-2" : "w-4 h-4"} />{wide && "Delete"}
        </Button>
      )}
    </>
  )

  return (
    <LivestockPage
      title="Animal groups"
      description="Manage your animal groups"
      icon={Layers}
      actions={
        <Button className={AMBER_BUTTON} disabled={loaded && kept.length === 0} onClick={() => setCreating(true)}>
          <Plus className="h-4 w-4 mr-1" /> Add group
        </Button>
      }
    >
      {loaded && kept.length === 0 && (
        <EmptyState title="Choose the animals your farm keeps first"
          action={<Button asChild className={AMBER_BUTTON}><Link href="/livestock-animals-kept">Choose your animals</Link></Button>}>
          Groups are made for a kind of animal, so pick the kinds you keep in Farm setup.
        </EmptyState>
      )}

      {/* Farm totals -- compact scorecards, like Flocks. */}
      {groups && groups.length > 0 && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-lg border px-3 py-2.5 shadow-sm border-amber-200 bg-amber-50">
            <div className="flex items-center gap-1.5 text-xs font-medium text-slate-600"><PawPrint className="h-3.5 w-3.5 text-amber-700" />Total animals placed</div>
            <div className="mt-1 text-xl font-bold leading-tight tabular-nums text-amber-800">{fmtNum(totals.placed)}</div>
            <p className="mt-0.5 truncate text-[11px] text-slate-500">In {fmtNum(totals.groups)} active group{totals.groups === 1 ? "" : "s"}</p>
          </div>
          <div className="rounded-lg border px-3 py-2.5 shadow-sm border-red-200 bg-red-50">
            <div className="flex items-center gap-1.5 text-xs font-medium text-slate-600"><AlertCircle className="h-3.5 w-3.5 text-red-600" />Total deaths</div>
            <div className="mt-1 text-xl font-bold leading-tight tabular-nums text-red-600">{fmtNum(totals.deaths)}</div>
            <p className="mt-0.5 truncate text-[11px] text-slate-500">Placed − animals now: {fmtNum(totals.placed - totals.head)}</p>
          </div>
          <div className="rounded-lg border px-3 py-2.5 shadow-sm border-blue-200 bg-blue-50">
            <div className="flex items-center gap-1.5 text-xs font-medium text-slate-600"><Users className="h-3.5 w-3.5 text-blue-600" />Animals now</div>
            <div className="mt-1 text-xl font-bold leading-tight tabular-nums text-blue-700">{fmtNum(totals.head)}</div>
            <p className="mt-0.5 truncate text-[11px] text-slate-500">Tagged: {fmtNum(totals.tagged)}</p>
          </div>
        </div>
      )}

      <div className="flex items-center gap-3 flex-wrap">
        <div className="relative">
          <Search className="h-4 w-4 absolute left-2.5 top-2.5 text-slate-400" />
          <Input className="pl-8 w-56 bg-white" placeholder="Search groups..." value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Select value={status} onValueChange={(v) => setStatus(v as typeof status)}>
          <SelectTrigger className="w-40 bg-white"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="Active">Active</SelectItem>
            <SelectItem value="Closed">Closed</SelectItem>
            <SelectItem value="All">All statuses</SelectItem>
          </SelectContent>
        </Select>
        <Select value={species} onValueChange={(v) => { setSpecies(v); setPen(ALL); setBreed(ALL) }}>
          <SelectTrigger className="w-40 bg-white"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All animals</SelectItem>
            {kept.map((s) => <SelectItem key={s.speciesCode} value={s.speciesCode}>{s.name}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={pen} onValueChange={setPen}>
          <SelectTrigger className="w-40 bg-white"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All pens</SelectItem>
            {pens.map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}
            <SelectItem value={NONE}>No pen</SelectItem>
          </SelectContent>
        </Select>
        <Select value={breed} onValueChange={setBreed}>
          <SelectTrigger className="w-40 bg-white"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All breeds</SelectItem>
            {breeds.map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}
            <SelectItem value={NONE}>Breed not given</SelectItem>
          </SelectContent>
        </Select>
        <Select value={purpose} onValueChange={(v) => setPurpose(v as GroupPurpose | typeof ALL)}>
          <SelectTrigger className="w-36 bg-white"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Any purpose</SelectItem>
            {PURPOSES.map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={tagging} onValueChange={(v) => setTagging(v as TaggingFilter)}>
          <SelectTrigger className="w-40 bg-white"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Any tagging</SelectItem>
            <SelectItem value="all">All animals tagged</SelectItem>
            <SelectItem value="some">Some tagged</SelectItem>
            <SelectItem value="none">None tagged</SelectItem>
          </SelectContent>
        </Select>
        <Select value={age} onValueChange={setAge}>
          <SelectTrigger className="w-36 bg-white"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Any age</SelectItem>
            {AGES.map((x) => <SelectItem key={x.key} value={x.key}>{x.label}</SelectItem>)}
          </SelectContent>
        </Select>
        <div className="ml-auto flex items-center gap-3">
          {groups && <span className="text-sm text-slate-500">{shown.length} group{shown.length === 1 ? "" : "s"}</span>}
          {filtering && <Button variant="outline" size="sm" onClick={clear}><RefreshCw className="h-4 w-4 mr-2" />Reset</Button>}
        </div>
      </div>

      {error ? <LoadError message={error} onRetry={load} /> : !groups ? <Loading label="Loading groups..." /> : shown.length === 0 ? (
        <Card className="bg-white">
          <CardContent className="p-12 text-center">
            <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-amber-50"><Layers className="h-8 w-8 text-amber-700" /></div>
            <h3 className="text-lg font-semibold text-slate-900 mb-2">{filtering ? "No group matches" : "No groups found"}</h3>
            <p className="text-slate-600 mb-6">{filtering ? "Try other filters, or reset them." : "Create a group for animals already on the farm, or divide an intake batch."}</p>
            {!filtering && kept.length > 0 && <Button className={AMBER_BUTTON} onClick={() => setCreating(true)}><Plus className="h-4 w-4 mr-1" />Add group</Button>}
          </CardContent>
        </Card>
      ) : (
        <Card className="bg-white overflow-hidden gap-0 py-0">
          <CardContent className="p-0">
            {isMobile && !tableOnPhone ? (
              <div className="space-y-3 p-3">
                {pg.pageItems.map((g, idx) => (
                  <Collapsible key={g.groupId} defaultOpen className={cn("group overflow-hidden rounded-xl border shadow-sm",
                    idx % 2 === 0 ? "bg-amber-50 border-amber-200" : "bg-white border-slate-200")}>
                    <div className="p-4">
                      <CollapsibleTrigger asChild>
                        <div className="flex items-start justify-between gap-3 cursor-pointer">
                          <div className="flex min-w-0 flex-1 items-start gap-2.5">
                            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-amber-100 text-amber-700"><Layers className="h-4 w-4" /></span>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2 flex-wrap">
                                <Link href={`/livestock-groups/${g.groupId}`} className="truncate font-semibold text-slate-900 hover:underline" onClick={(e) => e.stopPropagation()}>{g.name}</Link>
                                <StatusBadge g={g} />
                              </div>
                              <div className="mt-1 flex items-baseline gap-2 flex-wrap">
                                <span className="text-lg font-bold tabular-nums text-amber-800">{fmtNum(g.head)}</span>
                                <span className="text-xs text-slate-500">{g.placed !== g.head ? `of ${fmtNum(g.placed)} ${g.speciesName.toLowerCase()}` : g.speciesName.toLowerCase()}</span>
                                <span className="text-slate-300">•</span>
                                <span className="text-sm text-slate-600">{fmtDate(g.startDate)}</span>
                              </div>
                            </div>
                          </div>
                          <ChevronDown className="h-5 w-5 text-slate-400 shrink-0 transition-transform group-data-[state=open]:rotate-180" />
                        </div>
                      </CollapsibleTrigger>
                      <CollapsibleContent>
                        <div className="mt-4 pt-4 border-t border-slate-100 space-y-2 text-sm">
                          <div className="grid grid-cols-2 gap-2 [&>*]:min-w-0">
                            <div className="flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 border-violet-200 bg-violet-50"><span className="text-violet-700">Breed</span> <span className="truncate font-medium text-slate-900">{g.breed || "—"}</span></div>
                            <div className="flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 border-sky-200 bg-sky-50"><span className="text-sky-700">Pen</span> <span className="truncate font-medium text-slate-900">{g.penName || "—"}</span></div>
                            <div className="flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 border-blue-200 bg-blue-50"><span className="text-blue-700">Batch</span> <span className="truncate font-medium text-slate-900">{g.batchCode || "—"}</span></div>
                            <div className="flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 border-rose-200 bg-rose-50"><span className="text-rose-700">Deaths</span> <span className="truncate font-medium text-slate-900">{fmtNum(g.deaths)}</span></div>
                          </div>
                          <div className="flex gap-2 pt-2">{rowActions(g, true)}</div>
                        </div>
                      </CollapsibleContent>
                    </div>
                  </Collapsible>
                ))}
                <Button variant="ghost" size="sm" className="w-full text-slate-600" onClick={() => setTableOnPhone(true)}>
                  View table format <ChevronDown className="h-4 w-4 ml-1" />
                </Button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                {isMobile && (
                  <div className="px-4 py-2 border-b bg-slate-50 flex items-center justify-between">
                    <span className="text-xs text-slate-600">Table • Scroll → for more</span>
                    <Button variant="ghost" size="sm" onClick={() => setTableOnPhone(false)}>Cards</Button>
                  </div>
                )}
                <Table className="w-full min-w-[900px]">
                  <TableHeader>
                    <TableRow className="border-b bg-slate-50">
                      <SortHead field="name" className="min-w-[140px]">Name</SortHead>
                      <TableHead className="font-semibold text-slate-900">Status</TableHead>
                      <SortHead field="head">Animals</SortHead>
                      <TableHead className="font-semibold text-slate-900">Animal</TableHead>
                      <TableHead className="font-semibold text-slate-900">Breed</TableHead>
                      <TableHead className="font-semibold text-slate-900">Pen</TableHead>
                      <TableHead className="font-semibold text-slate-900">Batch</TableHead>
                      <TableHead className="font-semibold text-slate-900 text-right">Deaths</TableHead>
                      <SortHead field="startDate">Start date</SortHead>
                      <SortHead field="ageDays">Age</SortHead>
                      <TableHead className="font-semibold text-slate-900 text-center">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {pg.pageItems.map((g) => (
                      <TableRow key={g.groupId} className="hover:bg-slate-50 transition-colors">
                        <TableCell className="font-medium text-slate-900">
                          <Link href={`/livestock-groups/${g.groupId}`} className="hover:underline hover:text-amber-800">{g.name}</Link>
                          <div className="text-xs text-slate-500">{g.purpose}{g.tagged > 0 && <> · <Tag className="inline h-3 w-3" /> {fmtNum(g.tagged)} tagged</>}</div>
                        </TableCell>
                        <TableCell><StatusBadge g={g} /></TableCell>
                        <TableCell className="text-slate-600 tabular-nums">
                          <div className="flex items-center gap-2"><Users className="w-4 h-4 text-slate-400" /><AnimalsCount g={g} /></div>
                        </TableCell>
                        <TableCell className="text-slate-600">{g.speciesName}</TableCell>
                        <TableCell className="text-slate-600 max-w-[180px]">
                          <div className="flex items-center gap-2 min-w-0"><PawPrint className="w-4 h-4 shrink-0 text-slate-400" /><span className="truncate" title={g.breed ?? ""}>{g.breed || "—"}</span></div>
                        </TableCell>
                        <TableCell className="text-slate-600">
                          <div className="flex items-center gap-2"><Home className="w-4 h-4 text-slate-400" /><span>{g.penName || "—"}</span></div>
                        </TableCell>
                        <TableCell className="text-slate-600">
                          <div className="flex items-center gap-2"><Package className="w-4 h-4 text-slate-400" /><span>{g.batchCode || "—"}</span></div>
                        </TableCell>
                        <TableCell className="text-right text-slate-600 tabular-nums">{fmtNum(g.deaths)}</TableCell>
                        <TableCell className="text-slate-600">
                          <div className="flex items-center gap-2"><Calendar className="w-4 h-4 text-slate-400" /><span>{fmtDate(g.startDate)}</span></div>
                        </TableCell>
                        <TableCell className="text-slate-600 text-sm">{fmtAge(g.ageDays)}</TableCell>
                        <TableCell className="text-center whitespace-nowrap">
                          <div className="flex items-center justify-center gap-1 min-w-[90px]">{rowActions(g)}</div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
            <DataPagination {...pg.paginationProps} variant="records" />
          </CardContent>
        </Card>
      )}

      <GroupFormDialog open={creating} onOpenChange={setCreating} onSaved={(id) => router.push(`/livestock-groups/${id}`)} />
      <GroupFormDialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)} group={editing}
        onSaved={() => { setEditing(null); load() }} />
      <ConfirmDeleteDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete ${deleting?.name ?? "group"}?`}
        description="Only a group made by mistake can be deleted: one with nothing recorded on it but its starting animals. Animals from a batch go back to the batch."
        onConfirm={() => deleteGroup(deleting!.groupId)}
        onSuccess={() => { setDeleting(null); load() }}
      />
    </LivestockPage>
  )
}
