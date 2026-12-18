"use client"

// Animal Register -- every tagged animal, searchable by tag or name, laid out
// like poultry's Flocks page: totals, filters, then a table with a status
// badge and Edit / Sold-died-culled / Move / Delete on every row (cards on a
// phone). Kind, status and group are asked of the server; sex, breed, parents
// and age narrow the loaded list here.

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import {
  AlertCircle, ArrowDown, ArrowUp, ArrowUpDown, ChevronDown, Heart, LogOut, PawPrint, Pencil, RefreshCw, Search, Shuffle,
  Tag, Tags, Trash2, Users,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent } from "@/components/ui/card"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { ConfirmDeleteDialog } from "@/components/ui/confirm-delete-dialog"
import { useIsMobile } from "@/hooks/use-mobile"
import { cn } from "@/lib/utils"
import { AnimalFormDialog } from "@/components/livestock/animal-form-dialog"
import { ANIMAL_STATUS_LABEL, AnimalMoveDialog, AnimalStatusDialog } from "@/components/livestock/animal-status-dialogs"
import { Input } from "@/components/ui/input"
import { DataPagination } from "@/components/ui/data-pagination"
import { usePagination } from "@/hooks/use-pagination"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { deleteAnimal, listAnimals, listGroups, type AnimalSex, type AnimalStatus, type LivestockAnimal, type LivestockGroup } from "@/lib/api/livestock"
import { useLivestockSpecies } from "@/hooks/use-livestock-species"
import { TagManyDialog } from "@/components/livestock/tag-many-dialog"
import { AMBER_BUTTON, LivestockPage, LoadError, Loading, fmtAge, fmtNum } from "@/components/livestock/livestock-page"

const ALL = "__all"
const NONE = "__none"

type ParentsFilter = typeof ALL | "both" | "mother" | "father" | "none"
const AGES = [
  { key: "u6m", label: "Under 6 months", test: (d: number) => d < 183 },
  { key: "6to12m", label: "6 to 12 months", test: (d: number) => d >= 183 && d < 365 },
  { key: "1to2y", label: "1 to 2 years", test: (d: number) => d >= 365 && d < 730 },
  { key: "o2y", label: "Over 2 years", test: (d: number) => d >= 730 },
] as const

type SortField = "tagNumber" | "ageDays" | "groupName"

function StatusBadge({ a }: { a: LivestockAnimal }) {
  const cls = {
    Active: "bg-green-100 text-green-800 border-green-200",
    Sold: "bg-blue-50 text-blue-800 border-blue-200",
    Dead: "bg-red-50 text-red-700 border-red-200",
    Culled: "bg-slate-100 text-slate-700 border-slate-300",
  }[a.status]
  return <Badge variant="outline" className={cls} title={a.statusNotes ?? undefined}>{ANIMAL_STATUS_LABEL[a.status]}</Badge>
}

function ScoreCard({ label, value, note, icon: Icon, tint }: {
  label: string; value: string; note: string; icon: typeof Tag; tint: "amber" | "emerald" | "red" | "sky"
}) {
  const t = {
    amber: "border-amber-200 bg-amber-50 text-amber-800",
    emerald: "border-emerald-200 bg-emerald-50 text-emerald-700",
    red: "border-red-200 bg-red-50 text-red-600",
    sky: "border-sky-200 bg-sky-50 text-sky-700",
  }[tint]
  return (
    <div className={cn("rounded-lg border px-3 py-2.5 shadow-sm", t.split(" ").slice(0, 2).join(" "))}>
      <div className="flex items-center gap-1.5 text-xs font-medium text-slate-600"><Icon className={cn("h-3.5 w-3.5", t.split(" ")[2])} />{label}</div>
      <div className={cn("mt-1 text-xl font-bold leading-tight tabular-nums", t.split(" ")[2])}>{value}</div>
      <p className="mt-0.5 truncate text-[11px] text-slate-500">{note}</p>
    </div>
  )
}

export default function LivestockAnimalsPage() {
  const isMobile = useIsMobile()
  const { kept } = useLivestockSpecies()
  const [everyone, setEveryone] = useState<LivestockAnimal[]>([])
  const [sortField, setSortField] = useState<SortField | null>(null)
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc")
  const [tableOnPhone, setTableOnPhone] = useState(false)
  const [editing, setEditing] = useState<LivestockAnimal | null>(null)
  const [leaving, setLeaving] = useState<LivestockAnimal | null>(null)
  const [moving, setMoving] = useState<LivestockAnimal | null>(null)
  const [deleting, setDeleting] = useState<LivestockAnimal | null>(null)
  const [animals, setAnimals] = useState<LivestockAnimal[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [species, setSpecies] = useState(ALL)
  const [status, setStatus] = useState<AnimalStatus | "All">("Active")
  const [search, setSearch] = useState("")
  const [term, setTerm] = useState("")
  const [tagMany, setTagMany] = useState(false)
  const [tagParents, setTagParents] = useState(false)
  const [groups, setGroups] = useState<LivestockGroup[]>([])
  const [groupId, setGroupId] = useState(ALL)
  const [sex, setSex] = useState<AnimalSex | typeof ALL>(ALL)
  const [breed, setBreed] = useState(ALL)
  const [parentsF, setParentsF] = useState<ParentsFilter>(ALL)
  const [age, setAge] = useState(ALL)

  useEffect(() => { listGroups().then(setGroups).catch(() => setGroups([])) }, [])
  // Groups of the chosen kind; a group of another kind is let go.
  const groupOptions = groups.filter((g) => species === ALL || g.speciesCode === species)
  useEffect(() => {
    if (groupId !== ALL && !groupOptions.some((g) => String(g.groupId) === groupId)) setGroupId(ALL)
  }, [species, groups]) // eslint-disable-line react-hooks/exhaustive-deps

  // Search waits for a pause in typing.
  useEffect(() => { const t = setTimeout(() => setTerm(search.trim()), 300); return () => clearTimeout(t) }, [search])

  const load = useCallback(async () => {
    setError(null)
    try {
      setAnimals(await listAnimals({
        speciesCode: species === ALL ? undefined : species, status, search: term || undefined,
        groupId: groupId === ALL ? undefined : Number(groupId),
      }))
      // The totals count every tagged animal, whatever the status filter.
      listAnimals({ status: "All" }).then(setEveryone).catch(() => setEveryone([]))
    } catch (e: any) { setError(e?.message ?? String(e)) }
  }, [species, status, term, groupId])
  useEffect(() => { load() }, [load])

  const breeds = useMemo(() => [...new Set((animals ?? []).map((a) => a.breed).filter((b): b is string => !!b))].sort(), [animals])
  const filtered = useMemo(() => (animals ?? []).filter((a) => {
    if (sex !== ALL && a.sex !== sex) return false
    if (breed === NONE ? !!a.breed : breed !== ALL && a.breed !== breed) return false
    if (parentsF === "both" && !(a.damId && a.sireId)) return false
    if (parentsF === "mother" && !a.damId) return false
    if (parentsF === "father" && !a.sireId) return false
    if (parentsF === "none" && (a.damId || a.sireId)) return false
    if (age === NONE) return a.ageDays == null
    if (age !== ALL) {
      const band = AGES.find((x) => x.key === age)
      if (a.ageDays == null || !band?.test(a.ageDays)) return false
    }
    return true
  }), [animals, sex, breed, parentsF, age])
  const shown = useMemo(() => {
    if (!sortField) return filtered
    const dir = sortDir === "asc" ? 1 : -1
    return [...filtered].sort((a, b) => {
      const x = a[sortField], y = b[sortField]
      if (x == null || y == null) return x == null ? (y == null ? 0 : 1) : -1
      return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true })) * dir
    })
  }, [filtered, sortField, sortDir])
  const pg = usePagination(shown, 10)
  const totals = useMemo(() => {
    const mine = everyone.filter((a) => species === ALL || a.speciesCode === species)
    const alive = mine.filter((a) => a.status === "Active")
    return {
      tagged: mine.length,
      alive: alive.length,
      females: alive.filter((a) => a.sex === "Female").length,
      males: alive.filter((a) => a.sex === "Male").length,
      sold: mine.filter((a) => a.status === "Sold").length,
      died: mine.filter((a) => a.status === "Dead").length,
      culled: mine.filter((a) => a.status === "Culled").length,
      noParents: alive.filter((a) => !a.damId && !a.sireId).length,
    }
  }, [everyone, species])
  const sortBy = (f: SortField) => {
    if (sortField === f) setSortDir((d) => (d === "asc" ? "desc" : "asc"))
    else { setSortField(f); setSortDir("asc") }
  }
  const SortHead = ({ field, children, className }: { field: SortField; children: React.ReactNode; className?: string }) => (
    <TableHead className={cn("font-semibold text-slate-900 cursor-pointer hover:bg-slate-100", className)} onClick={() => sortBy(field)}>
      <div className="flex items-center gap-2">
        {children}
        {sortField === field ? (sortDir === "asc" ? <ArrowUp className="h-4 w-4" /> : <ArrowDown className="h-4 w-4" />) : <ArrowUpDown className="h-4 w-4 text-slate-400" />}
      </div>
    </TableHead>
  )
  const H = ({ children, className }: { children: React.ReactNode; className?: string }) =>
    <TableHead className={cn("font-semibold text-slate-900", className)}>{children}</TableHead>

  // Sold / died / culled and Move are for animals still on the farm; an animal
  // that left is set back to alive from its own page.
  const rowActions = (a: LivestockAnimal, wide = false) => {
    const alive = a.status === "Active"
    if (wide) return (
      <div className="grid grid-cols-2 gap-2 pt-2">
        <Button variant="outline" size="sm" className="h-10" onClick={() => setEditing(a)}><Pencil className="h-4 w-4 mr-2" />Edit</Button>
        {alive && <Button variant="outline" size="sm" className="h-10" onClick={() => setLeaving(a)}><LogOut className="h-4 w-4 mr-2" />Sold / died</Button>}
        {alive && <Button variant="outline" size="sm" className="h-10" onClick={() => setMoving(a)}><Shuffle className="h-4 w-4 mr-2" />Move</Button>}
        <Button variant="outline" size="sm" className="h-10 text-red-600 border-red-200 hover:bg-red-50" onClick={() => setDeleting(a)}><Trash2 className="h-4 w-4 mr-2" />Delete</Button>
      </div>
    )
    const gap = <span className="inline-block h-8 w-8" aria-hidden />
    return (
      <div className="flex items-center justify-center gap-1">
        <Button variant="ghost" size="icon" className="h-8 w-8 hover:bg-blue-50 hover:text-blue-600" title="Edit" aria-label={`Edit tag ${a.tagNumber}`} onClick={() => setEditing(a)}>
          <Pencil className="w-4 h-4" />
        </Button>
        {alive ? (
          <Button variant="ghost" size="icon" className="h-8 w-8 text-amber-700 hover:bg-amber-50" title="Sold, died or culled" onClick={() => setLeaving(a)}>
            <LogOut className="w-4 h-4" />
          </Button>
        ) : gap}
        {alive ? (
          <Button variant="ghost" size="icon" className="h-8 w-8 text-indigo-600 hover:bg-indigo-50" title="Move to another group" onClick={() => setMoving(a)}>
            <Shuffle className="w-4 h-4" />
          </Button>
        ) : gap}
        <Button variant="ghost" size="icon" className="h-8 w-8 text-red-600 hover:text-red-700 hover:bg-red-50" title="Delete tag" aria-label={`Delete tag ${a.tagNumber}`} onClick={() => setDeleting(a)}>
          <Trash2 className="w-4 h-4" />
        </Button>
      </div>
    )
  }
  const filtering = !!search || species !== ALL || status !== "Active" || groupId !== ALL || sex !== ALL || breed !== ALL || parentsF !== ALL || age !== ALL
  const clear = () => {
    setSearch(""); setSpecies(ALL); setStatus("Active"); setGroupId(ALL); setSex(ALL); setBreed(ALL); setParentsF(ALL); setAge(ALL)
  }

  return (
    <LivestockPage
      title="Animal register"
      description="Tagged animals: who they are, where they are, and their parents."
      icon={Tag}
      actions={
        <div className="flex gap-2">
          <Button variant="outline" className="border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100" onClick={() => setTagParents(true)}><Users className="h-4 w-4 mr-1" /> Tag parents</Button>
          <Button className={AMBER_BUTTON} onClick={() => setTagMany(true)}><Tags className="h-4 w-4 mr-1" /> Tag several</Button>
        </div>
      }
    >
      {everyone.length > 0 && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <ScoreCard label="Tagged animals" value={fmtNum(totals.tagged)} note="Every tag, alive or gone" icon={Tag} tint="amber" />
          <ScoreCard label="Alive on farm" value={fmtNum(totals.alive)} note={`${fmtNum(totals.females)} female · ${fmtNum(totals.males)} male`} icon={Heart} tint="emerald" />
          <ScoreCard label="Sold / died / culled" value={fmtNum(totals.sold + totals.died + totals.culled)}
            note={`${fmtNum(totals.sold)} sold · ${fmtNum(totals.died)} died · ${fmtNum(totals.culled)} culled`} icon={AlertCircle} tint="red" />
          <ScoreCard label="No parents recorded" value={fmtNum(totals.noParents)} note="Alive, with no mother or father" icon={Users} tint="sky" />
        </div>
      )}

      <div className="flex items-center gap-3 flex-wrap">
        <div className="relative">
          <Search className="h-4 w-4 absolute left-2.5 top-2.5 text-stone-400" />
          <Input className="pl-8 w-56 bg-white" placeholder="Search tag or name..." value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Select value={species} onValueChange={setSpecies}>
          <SelectTrigger className="w-44 bg-white"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All animals</SelectItem>
            {kept.map((s) => <SelectItem key={s.speciesCode} value={s.speciesCode}>{s.name}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={status} onValueChange={(v) => setStatus(v as AnimalStatus | "All")}>
          <SelectTrigger className="w-40 bg-white"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="Active">Alive on farm</SelectItem>
            <SelectItem value="Sold">Sold</SelectItem>
            <SelectItem value="Dead">Died</SelectItem>
            <SelectItem value="Culled">Culled</SelectItem>
            <SelectItem value="All">All</SelectItem>
          </SelectContent>
        </Select>
        <Select value={groupId} onValueChange={setGroupId}>
          <SelectTrigger className="w-44 bg-white"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All groups</SelectItem>
            {groupOptions.map((g) => <SelectItem key={g.groupId} value={String(g.groupId)}>{g.name}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={sex} onValueChange={(v) => setSex(v as AnimalSex | typeof ALL)}>
          <SelectTrigger className="w-36 bg-white"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Any sex</SelectItem>
            <SelectItem value="Female">Female</SelectItem>
            <SelectItem value="Male">Male</SelectItem>
            <SelectItem value="Unknown">Sex not known</SelectItem>
          </SelectContent>
        </Select>
        <Select value={breed} onValueChange={setBreed}>
          <SelectTrigger className="w-40 bg-white"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Any breed</SelectItem>
            {breeds.map((b) => <SelectItem key={b} value={b}>{b}</SelectItem>)}
            <SelectItem value={NONE}>Breed not given</SelectItem>
          </SelectContent>
        </Select>
        <Select value={parentsF} onValueChange={(v) => setParentsF(v as ParentsFilter)}>
          <SelectTrigger className="w-44 bg-white"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Any parents</SelectItem>
            <SelectItem value="both">Both parents known</SelectItem>
            <SelectItem value="mother">Mother known</SelectItem>
            <SelectItem value="father">Father known</SelectItem>
            <SelectItem value="none">No parent known</SelectItem>
          </SelectContent>
        </Select>
        <Select value={age} onValueChange={setAge}>
          <SelectTrigger className="w-40 bg-white"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Any age</SelectItem>
            {AGES.map((x) => <SelectItem key={x.key} value={x.key}>{x.label}</SelectItem>)}
            <SelectItem value={NONE}>Age not known</SelectItem>
          </SelectContent>
        </Select>
        <div className="ml-auto flex items-center gap-3">
          {animals && (
            <span className="text-sm text-slate-500">
              {shown.length === animals.length ? `${animals.length} animals` : `${shown.length} of ${animals.length} animals`}
            </span>
          )}
          {filtering && <Button variant="outline" size="sm" onClick={clear}><RefreshCw className="h-4 w-4 mr-2" />Reset</Button>}
        </div>
      </div>

      {error ? <LoadError message={error} onRetry={load} /> : !animals ? <Loading label="Loading animals..." /> : shown.length === 0 ? (
        <Card className="bg-white">
          <CardContent className="p-12 text-center">
            <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-amber-50"><Tag className="h-8 w-8 text-amber-700" /></div>
            <h3 className="text-lg font-semibold text-slate-900 mb-2">{filtering ? "No animal matches" : "No tagged animals yet"}</h3>
            <p className="text-slate-600 mb-6">{filtering ? "Try other filters, or reset them." : "Register animals you follow one by one: breeding stock, goats, pigs, cattle."}</p>
            {!filtering && <Button className={AMBER_BUTTON} onClick={() => setTagMany(true)}><Tags className="h-4 w-4 mr-1" />Tag several</Button>}
          </CardContent>
        </Card>
      ) : (
        <Card className="bg-white overflow-hidden gap-0 py-0">
          <CardContent className="p-0">
            {isMobile && !tableOnPhone ? (
              <div className="space-y-3 p-3">
                {pg.pageItems.map((a, idx) => (
                  <Collapsible key={a.animalId} defaultOpen className={cn("group overflow-hidden rounded-xl border shadow-sm",
                    idx % 2 === 0 ? "bg-amber-50 border-amber-200" : "bg-white border-slate-200")}>
                    <div className="p-4">
                      <CollapsibleTrigger asChild>
                        <div className="flex items-start justify-between gap-3 cursor-pointer">
                          <div className="flex min-w-0 flex-1 items-start gap-2.5">
                            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-amber-100 text-amber-700"><Tag className="h-4 w-4" /></span>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2 flex-wrap">
                                <Link href={`/livestock-animals/${a.animalId}`} className="truncate font-semibold text-slate-900 hover:underline" onClick={(e) => e.stopPropagation()}>
                                  Tag {a.tagNumber}{a.name ? ` · ${a.name}` : ""}
                                </Link>
                                <StatusBadge a={a} />
                              </div>
                              <div className="mt-1 text-sm text-slate-600">{[a.speciesName, a.sex !== "Unknown" && a.sex, a.ageDays != null && fmtAge(a.ageDays)].filter(Boolean).join(" · ")}</div>
                            </div>
                          </div>
                          <ChevronDown className="h-5 w-5 text-slate-400 shrink-0 transition-transform group-data-[state=open]:rotate-180" />
                        </div>
                      </CollapsibleTrigger>
                      <CollapsibleContent>
                        <div className="mt-4 pt-4 border-t border-slate-100 space-y-2 text-sm">
                          <div className="grid grid-cols-2 gap-2 [&>*]:min-w-0">
                            <div className="flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 border-violet-200 bg-violet-50"><span className="text-violet-700">Breed</span> <span className="truncate font-medium text-slate-900">{a.breed || "—"}</span></div>
                            <div className="flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 border-sky-200 bg-sky-50"><span className="text-sky-700">Group</span> <span className="truncate font-medium text-slate-900">{a.groupName}</span></div>
                            <div className="flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 border-pink-200 bg-pink-50"><span className="text-pink-700">Mother</span> <span className="truncate font-medium text-slate-900">{a.damTag ?? "—"}</span></div>
                            <div className="flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 border-blue-200 bg-blue-50"><span className="text-blue-700">Father</span> <span className="truncate font-medium text-slate-900">{a.sireTag ?? "—"}</span></div>
                          </div>
                          {rowActions(a, true)}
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
                <Table className="w-full min-w-[1000px]">
                  <TableHeader>
                    <TableRow className="border-b bg-slate-50">
                      <SortHead field="tagNumber" className="min-w-[120px]">Tag</SortHead>
                      <H>Animal</H>
                      <H>Breed</H>
                      <H>Sex</H>
                      <SortHead field="ageDays">Age</SortHead>
                      <SortHead field="groupName">Group</SortHead>
                      <H>Mother</H>
                      <H>Father</H>
                      <H>Status</H>
                      <H className="text-center min-w-[150px]">Actions</H>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {pg.pageItems.map((a) => (
                      <TableRow key={a.animalId} className="hover:bg-slate-50 transition-colors">
                        <TableCell className="font-medium text-slate-900">
                          <Link href={`/livestock-animals/${a.animalId}`} className="hover:underline hover:text-amber-800">{a.tagNumber}</Link>
                          {a.name && <div className="text-xs text-slate-500">{a.name}</div>}
                        </TableCell>
                        <TableCell className="text-slate-600">{a.speciesName}</TableCell>
                        <TableCell className="text-slate-600 max-w-[180px]">
                          <div className="flex items-center gap-2 min-w-0"><PawPrint className="w-4 h-4 shrink-0 text-slate-400" /><span className="truncate" title={a.breed ?? ""}>{a.breed || "—"}</span></div>
                        </TableCell>
                        <TableCell className="text-slate-600">{a.sex === "Unknown" ? "—" : a.sex}</TableCell>
                        <TableCell className="text-slate-600 text-sm">{a.ageDays != null ? fmtAge(a.ageDays) : "—"}</TableCell>
                        <TableCell className="text-slate-600 max-w-[180px]">
                          <Link href={`/livestock-groups/${a.groupId}`} className="block truncate text-amber-800 hover:underline" title={a.groupName}>{a.groupName}</Link>
                        </TableCell>
                        <TableCell className="text-slate-600">{a.damId ? <Link className="hover:underline" href={`/livestock-animals/${a.damId}`}>{a.damTag}</Link> : "—"}</TableCell>
                        <TableCell className="text-slate-600">{a.sireId ? <Link className="hover:underline" href={`/livestock-animals/${a.sireId}`}>{a.sireTag}</Link> : "—"}</TableCell>
                        <TableCell><StatusBadge a={a} /></TableCell>
                        <TableCell className="text-center whitespace-nowrap">{rowActions(a)}</TableCell>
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

      <AnimalFormDialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)} animal={editing} onSaved={() => { setEditing(null); load() }} />
      {leaving && <AnimalStatusDialog animal={leaving} onClose={() => setLeaving(null)} onDone={() => { setLeaving(null); load() }} />}
      {moving && <AnimalMoveDialog animal={moving} onClose={() => setMoving(null)} onDone={() => { setMoving(null); load() }} />}
      <ConfirmDeleteDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete tag ${deleting?.tagNumber ?? ""}?`}
        description="Only for a tag entered by mistake. An animal that was sold or died should be marked so instead, to keep its history."
        onConfirm={() => deleteAnimal(deleting!.animalId)}
        onSuccess={() => { setDeleting(null); load() }}
      />
      <TagManyDialog open={tagMany} onOpenChange={setTagMany} onSaved={load} />
      <TagManyDialog mode="parents" open={tagParents} onOpenChange={setTagParents} onSaved={load} />
    </LivestockPage>
  )
}
