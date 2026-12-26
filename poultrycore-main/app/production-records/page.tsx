"use client"

import { placePdfLogo } from "@/lib/company/logo"
import { useEffect, useMemo, useState, type ReactNode } from "react"
import { useEggPackaging } from "@/hooks/use-egg-packaging"
import { boxSize, formatEggQuantity } from "@/lib/poultry/egg-packaging"
import { parseDateParam } from "@/lib/utils/date-param"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Pagination, PaginationContent, PaginationItem, PaginationLink, PaginationNext, PaginationPrevious, PaginationEllipsis } from "@/components/ui/pagination"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Input } from "@/components/ui/input"
import { Calendar } from "@/components/ui/calendar"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog"
import { FileText, Plus, Calendar as CalendarIcon, Download, Search, X, RefreshCw, Loader2, ChevronDown, ChevronUp, Filter, Pencil, Trash2, Mail, Info, CalendarDays } from "lucide-react"
import { sendReportEmail } from "@/lib/api/email"
import { getProductionRecords, deleteProductionRecord, type ProductionRecord } from "@/lib/api/production-record"
import { getFlocks, type Flock } from "@/lib/api/flock"
import { getFlockBatches, type FlockBatch } from "@/lib/api/flock-batch"
import { getUserContext } from "@/lib/utils/user-context"
import { usePermissions } from "@/hooks/use-permissions"
import { usePickSettings } from "@/hooks/use-pick-settings"
import { useToast } from "@/hooks/use-toast"
import { ProductionRecordModal } from "@/components/production/production-record-modal"
import { DayRecordsDialog } from "@/components/production/day-records-dialog"
import { SortableHeader, type SortDirection, toggleSort, sortData } from "@/components/ui/sortable-header"
import { format } from "date-fns"
import { cn } from "@/lib/utils"
import { useIsMobile } from "@/hooks/use-mobile"
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet"
import {
  MOBILE_FILTER_SHEET_CONTENT_CLASS,
  MOBILE_FILTER_SELECT_CONTENT_CLASS,
  MOBILE_FILTERS_TOOLBAR_ROW_CLASS,
  MOBILE_FILTERS_TRIGGER_BUTTON_CLASS,
  MobileFilterSheetBody,
  MobileFilterSheetFooter,
  MobileFilterSheetHeader,
} from "@/components/dashboard/mobile-filters"
import { toLocalDateKey } from "@/lib/utils/date-key"
import { PeriodSelect } from "@/components/ui/period-select"
import { rangeToPeriod, type DateRange, type PeriodKey } from "@/lib/date-ranges"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import jsPDF from "jspdf"
import autoTable from "jspdf-autotable"
import {
  sumLatestBirdsByFlock,
  sumLatestBirdsLeftByFlock,
  sumActiveFlocksBirdsLeft,
} from "@/lib/utils/production-records"
import { flockCountsTowardBirdTotals } from "@/lib/utils/flock-eligibility"
import { getFlockPositions, type FlockPositionRow } from "@/lib/api/flock-positions"
import { flockLifetime, positionsById } from "@/lib/flocks/bird-position"
import { eggGradeFromApi, formatEggGradeLabel } from "@/lib/constants/egg-grade"
import { fmtDateTime, businessSortValue } from "@/lib/utils/company-datetime"
import { getEggSortingPicks, getEggSortingSettings } from "@/lib/api/egg-sorting"
import { useEggsPerCrate } from "@/hooks/use-eggs-per-crate"
import { groupProductionDays, type PickStatus } from "@/lib/production/egg-sorting"
import { ViewImpactButton } from "@/components/transaction-impact/view-impact-action"

// A tap-to-read note beside a stat's label. Popover rather than Tooltip on
// purpose: hover doesn't exist on a phone, and these notes were written for
// exactly the person holding one.
function InfoTip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`What "${label}" means`}
          className="grid h-4 w-4 shrink-0 place-items-center rounded-full text-slate-400 transition-colors hover:text-slate-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-400"
        >
          <Info className="h-3.5 w-3.5" />
        </button>
      </PopoverTrigger>
      <PopoverContent side="top" align="start" className="w-64 p-2.5 text-xs font-normal normal-case leading-relaxed tracking-normal text-slate-600">
        {children}
      </PopoverContent>
    </Popover>
  )
}

// Every tile is exactly two lines — label, then value. Anything longer moved
// into the InfoTip: descriptions of different lengths made the grid stretch
// each row to its tallest tile, leaving dead space inside the shorter one.
function StatTile({
  label, value, valueClass, suffix, note, right, isMobile,
}: {
  label: string
  value: string
  valueClass?: string
  suffix?: string
  note?: ReactNode
  right?: ReactNode
  isMobile: boolean
}) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex items-center gap-1">
        <span className="text-xs font-medium uppercase tracking-wider text-slate-500">{label}</span>
        {note && <InfoTip label={label}>{note}</InfoTip>}
      </div>
      <div className="mt-0.5 flex items-end justify-between gap-2">
        <div className="flex min-w-0 items-baseline gap-1.5">
          <span className={cn("font-bold leading-tight tabular-nums", isMobile ? "text-lg" : "text-xl", valueClass)}>{value}</span>
          {suffix && <span className="truncate text-xs text-slate-400">{suffix}</span>}
        </div>
        {right}
      </div>
    </div>
  )
}

/** Desktop table scale: 0.92 = zoomed out to 92% (0.85 was too small). Raise toward 1 if it reads too small. */
const TABLE_ZOOM = 0.92

export default function ProductionRecordsPage() {
  const router = useRouter()
  const permissions = usePermissions()
  // When the farm has the 4th pick switched off in Egg Pick Settings, the
  // column is dropped everywhere this page shows picks — table, mobile cards,
  // CSV and PDF — rather than shown as a run of zeros.
  const { enableFourthPick, enableFifthPick, enableSixthPick } = usePickSettings()
  // A column per pick the farm collects. Gated on the setting alone, not on
  // "some record has one": a column that appeared and vanished as you paged or
  // filtered would move every column after it.
  const pickColumns = [
    { on: enableFourthPick, header: "4th Pick", key: "production4thPick" as const },
    { on: enableFifthPick, header: "5th Pick", key: "production5thPick" as const },
    { on: enableSixthPick, header: "6th Pick", key: "production6thPick" as const },
  ].filter((c) => c.on)
  const { toast } = useToast()
  const [records, setRecords] = useState<ProductionRecord[]>([])
  // Egg Sorting Workspace (341-343): per-record sorting status, only when the
  // farm sorts. Production stays about production -- this is a status chip
  // and a link, never the sorting grid itself.
  const [sortingStatus, setSortingStatus] = useState<Map<number, { status: PickStatus; left: number }>>(new Map())
  const [flocks, setFlocks] = useState<Flock[]>([])
  // 421: each flock's server-side bird position; empty before 421 is deployed.
  const [positionByFlock, setPositionByFlock] = useState<Map<number, FlockPositionRow>>(new Map())
  const [batches, setBatches] = useState<FlockBatch[]>([])
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
  const [deletingId, setDeletingId] = useState<number | null>(null)
  const [isDeleting, setIsDeleting] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")

  // Filters
  const [search, setSearch] = useState("")
  const [dateFrom, setDateFrom] = useState("")
  const [dateTo, setDateTo] = useState("")
  const [selectedBatchId, setSelectedBatchId] = useState<string>("ALL")
  const [selectedFlockId, setSelectedFlockId] = useState<string>("ALL")
  const [selectedMonth, setSelectedMonth] = useState<string>("ALL")
  const [selectedYear, setSelectedYear] = useState<string>("ALL")

  // Pagination state
  const [currentPage, setCurrentPage] = useState(1)
  const [itemsPerPage, setItemsPerPage] = useState(15)

  // Modal state
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<ProductionRecord | null>(null)
  // "View by day": every record on one day, across all flocks.
  const [dayOpen, setDayOpen] = useState(false)

  // Sort state
  const [sortKey, setSortKey] = useState<string | null>(null)
  const [sortDirection, setSortDirection] = useState<SortDirection>(null)

  // Mobile: compact view by default, button to show all columns; filters in sheet
  const isMobile = useIsMobile()
  const [showAllColumnsMobile, setShowAllColumnsMobile] = useState(false)
  const [filtersOpen, setFiltersOpen] = useState(false)

  /** Mobile sheet: draft values until Apply (fixes iOS + Radix Select in Sheet). */
  const [draftDateFrom, setDraftDateFrom] = useState("")
  const [draftDateTo, setDraftDateTo] = useState("")

  // ?date=yyyy-MM-dd (Daily Closing's "Review" links): open on that one day.
  useEffect(() => {
    const d = parseDateParam(window.location.search)
    if (!d) return
    setDateFrom(d); setDateTo(d); setDraftDateFrom(d); setDraftDateTo(d)
  }, [])
  const [draftBatchId, setDraftBatchId] = useState<string>("ALL")
  const [draftFlockId, setDraftFlockId] = useState<string>("ALL")
  const [draftMonth, setDraftMonth] = useState<string>("ALL")
  const [draftYear, setDraftYear] = useState<string>("ALL")

  // Period presets drive the From/To boxes. No dates at all is this page's
  // unfiltered default, so it reads as All Time (and picking All Time clears
  // the dates rather than writing a 2000-01-01 floor); hand-picked dates fall
  // back to Custom via rangeToPeriod.
  const periodOf = (from: string, to: string): PeriodKey => (!from && !to ? "allTime" : rangeToPeriod(from, to))
  const applyPeriod = (p: PeriodKey, rg: DateRange | null, setFrom: (v: string) => void, setTo: (v: string) => void) => {
    if (p === "allTime") { setFrom(""); setTo("") }
    else if (rg) { setFrom(rg.from); setTo(rg.to) }
  }

  const hasActiveFilters = search || dateFrom || dateTo || selectedBatchId !== "ALL" || selectedFlockId !== "ALL" || selectedMonth !== "ALL" || selectedYear !== "ALL"
  const hasDraftChanges =
    draftDateFrom !== dateFrom ||
    draftDateTo !== dateTo ||
    draftBatchId !== selectedBatchId ||
    draftFlockId !== selectedFlockId ||
    draftMonth !== selectedMonth ||
    draftYear !== selectedYear

  const handleSort = (key: string) => {
    const result = toggleSort(key, sortKey, sortDirection)
    setSortKey(result.key)
    setSortDirection(result.direction)
  }

  useEffect(() => { load() }, [])

  const load = async () => {
    const { userId, farmId } = getUserContext()
    if (!userId || !farmId) {
      setError("User context not found. Please log in again.")
      setLoading(false)
      return
    }
    const [res, flocksRes, batchesRes, posRows] = await Promise.all([
      getProductionRecords(userId, farmId),
      getFlocks(userId, farmId),
      getFlockBatches(userId, farmId),
      getFlockPositions(farmId),
    ])
    setPositionByFlock(positionsById(posRows))
    if (res.success && res.data) {
      setRecords(res.data)
      setError("")
    } else setError(res.message || "Failed to load records")
    if (flocksRes.success && flocksRes.data) setFlocks(flocksRes.data)
    if (batchesRes.success && batchesRes.data) setBatches(batchesRes.data)
    setLoading(false)
    void loadSortingStatus()
  }

  // Last 120 days is plenty for "what still needs sorting"; older records show no chip.
  const loadSortingStatus = async () => {
    try {
      const settings = await getEggSortingSettings()
      if (!settings.enableEggSorting) { setSortingStatus(new Map()); return }
      const from = new Date(Date.now() - 120 * 86400000).toISOString().slice(0, 10)
      const days = groupProductionDays(await getEggSortingPicks({ fromDate: from }))
      setSortingStatus(new Map(days.map((d) => [d.productionRecordId, { status: d.status, left: d.left }])))
    } catch {
      setSortingStatus(new Map())   // before 341, or no access: no chip
    }
  }

  const openDeleteDialog = (id: number) => {
    setDeletingId(id)
    setDeleteDialogOpen(true)
  }

  const handleDelete = async () => {
    if (!deletingId) return
    const { userId, farmId } = getUserContext()
    if (!userId || !farmId) {
      toast({ title: "Session issue", description: "We could not confirm your farm or user. Please sign in again.", variant: "destructive" })
      return
    }
    setIsDeleting(true)
    const res = await deleteProductionRecord(deletingId, userId, farmId)
    if (res.success) {
      toast({ title: "Record deleted", description: "The production record has been successfully deleted." })
      load()
    } else {
      toast({ title: "Delete failed", description: res.message || "Something went wrong. Please try again.", variant: "destructive" })
    }
    setIsDeleting(false)
    setDeleteDialogOpen(false)
    setDeletingId(null)
  }

  const handleLogout = () => {
    localStorage.clear()
    router.push("/login")
  }

  // Distinct flocks derived from current records
  const distinctFlocks = useMemo(() => {
    const map = new Map<string, { name: string }>()
    records.forEach((r: any) => {
      if (r.flockId && r.flockName) map.set(String(r.flockId), { name: r.flockName })
    })
    return Array.from(map.entries()).map(([id, v]) => ({ id, name: v.name }))
  }, [records])

  // Records carry only flockId; each flock carries its batchId. This map lets us
  // filter production rows by the batch their flock belongs to.
  const batchIdByFlockId = useMemo(() => {
    const m = new Map<number, number | null>()
    for (const f of flocks) m.set(f.flockId, f.batchId ?? null)
    return m
  }, [flocks])

  // Batch dropdown options (leading "All" rendered inline in the Select).
  const batchOptions = useMemo(
    () =>
      batches
        .filter((b) => b.batchId != null)
        .map((b) => ({ value: String(b.batchId), label: b.batchName || b.batchCode || `Batch #${b.batchId}` })),
    [batches],
  )

  // Flocks narrowed to a chosen batch — feeds the Flock dropdown so it only lists
  // flocks in the selected batch. Desktop reads committed state, mobile the draft.
  const flocksForBatch = useMemo(() => {
    if (selectedBatchId === "ALL") return flocks
    const bid = Number(selectedBatchId)
    return flocks.filter((f) => f.batchId === bid)
  }, [flocks, selectedBatchId])

  const draftFlocksForBatch = useMemo(() => {
    if (draftBatchId === "ALL") return flocks
    const bid = Number(draftBatchId)
    return flocks.filter((f) => f.batchId === bid)
  }, [flocks, draftBatchId])

  // Changing the batch clears a now-invalid flock selection (flock not in batch).
  const handleBatchChange = (value: string) => {
    setSelectedBatchId(value)
    if (value !== "ALL" && selectedFlockId !== "ALL") {
      const bid = Number(value)
      const stillValid = flocks.some((f) => String(f.flockId) === selectedFlockId && f.batchId === bid)
      if (!stillValid) setSelectedFlockId("ALL")
    }
  }

  const handleDraftBatchChange = (value: string) => {
    setDraftBatchId(value)
    if (value !== "ALL" && draftFlockId !== "ALL") {
      const bid = Number(value)
      const stillValid = flocks.some((f) => String(f.flockId) === draftFlockId && f.batchId === bid)
      if (!stillValid) setDraftFlockId("ALL")
    }
  }

  // Distinct months/years
  const { distinctMonths, distinctYears } = useMemo(() => {
    const monthSet = new Set<string>()
    const yearSet = new Set<string>()
    records.forEach((r) => {
      const d = new Date(r.date)
      const year = `${d.getFullYear()}`
      const month = `${year}-${String(d.getMonth() + 1).padStart(2, '0')}`
      monthSet.add(month)
      yearSet.add(year)
    })
    return { distinctMonths: Array.from(monthSet).sort().reverse(), distinctYears: Array.from(yearSet).sort().reverse() }
  }, [records])

  // Apply filters
  const filtered = useMemo(() => {
    let list = records.slice()
    if (search) {
      const q = search.toLowerCase()
      list = list.filter((r: any) => (
        r.flockName?.toLowerCase().includes(q) ||
        r.medication?.toLowerCase().includes(q) ||
        String(r.eggGrade ?? "").toLowerCase().includes(q) ||
        formatEggGradeLabel((r as any).eggGrade).toLowerCase().includes(q) ||
        fmtDateTime(r.date, r).toLowerCase().includes(q)
      ))
    }
    if (dateFrom) list = list.filter((r) => toLocalDateKey(r.date) >= dateFrom)
    if (dateTo) list = list.filter((r) => toLocalDateKey(r.date) <= dateTo)
    if (selectedBatchId !== "ALL") {
      const bid = Number(selectedBatchId)
      list = list.filter((r: any) => r.flockId != null && batchIdByFlockId.get(r.flockId) === bid)
    }
    if (selectedFlockId !== "ALL") list = list.filter((r: any) => String(r.flockId) === selectedFlockId)
    if (selectedMonth !== "ALL") list = list.filter(r => {
      const d = new Date(r.date); const m = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`; return m === selectedMonth
    })
    if (selectedYear !== "ALL") list = list.filter(r => new Date(r.date).getFullYear().toString() === selectedYear)
    return list
  }, [records, search, dateFrom, dateTo, selectedBatchId, batchIdByFlockId, selectedFlockId, selectedMonth, selectedYear])

  /** Active + start date reached — same flock rule as Flocks; deaths only count for these flocks. */
  const eligibleFlockIds = useMemo(
    () => new Set(flocks.filter((f) => flockCountsTowardBirdTotals(f)).map((f) => f.flockId)),
    [flocks],
  )

  /** Lookup flock name by ID — API doesn't return flockName on records. */
  const flockNameById = useMemo(() => {
    const m = new Map<number, string>()
    for (const f of flocks) if (f.name) m.set(f.flockId, f.name)
    return m
  }, [flocks])

  const resolveFlockLabel = (r: any): string => {
    if (r.flockId == null) return "-"
    const name = flockNameById.get(r.flockId) ?? r.flockName
    return name ?? `Flock #${r.flockId}`
  }

  /** Lookup batch label by ID — for the Batch column (record → flock → batch). */
  const batchLabelById = useMemo(() => {
    const m = new Map<number, string>()
    for (const b of batches) m.set(b.batchId, b.batchName || b.batchCode || `Batch #${b.batchId}`)
    return m
  }, [batches])

  const resolveBatchLabel = (r: any): string => {
    if (r.flockId == null) return "-"
    const bid = batchIdByFlockId.get(r.flockId)
    if (bid == null) return "-"
    return batchLabelById.get(bid) ?? `Batch #${bid}`
  }

  // Summaries
  const totalEggs = useMemo(() => filtered.reduce((s, r) => s + (Number(r.totalProduction) || 0), 0), [filtered])
  const totalFeed = useMemo(() => filtered.reduce((s, r) => s + (Number(r.feedKg) || 0), 0), [filtered])
  const totalDeaths = useMemo(() => {
    return filtered.reduce((sum, r) => {
      const fid = r.flockId
      if (fid == null || !eligibleFlockIds.has(fid)) return sum
      return sum + (Number(r.mortality) || 0)
    }, 0)
  }, [filtered, eligibleFlockIds])
  const totalDeathsAllRowsFarmWide = useMemo(
    () => records.reduce((sum, r) => sum + (Number(r.mortality) || 0), 0),
    [records],
  )
  const total9AM = useMemo(() => filtered.reduce((s, r) => s + (Number(r.production9AM) || 0), 0), [filtered])
  const total12PM = useMemo(() => filtered.reduce((s, r) => s + (Number(r.production12PM) || 0), 0), [filtered])
  const total4PM = useMemo(() => filtered.reduce((s, r) => s + (Number(r.production4PM) || 0), 0), [filtered])
  const total4thPick = useMemo(() => filtered.reduce((s, r) => s + (Number((r as any).production4thPick) || 0), 0), [filtered])
  const total5thPick = useMemo(() => filtered.reduce((s, r) => s + (Number((r as any).production5thPick) || 0), 0), [filtered])
  const total6thPick = useMemo(() => filtered.reduce((s, r) => s + (Number((r as any).production6thPick) || 0), 0), [filtered])
  const pickTotalsByKey: Record<string, number> = {
    production4thPick: total4thPick, production5thPick: total5thPick, production6thPick: total6thPick,
  }
  const totalBrokens = useMemo(() => filtered.reduce((s, r) => s + (Number((r as any).brokenEggs) || 0), 0), [filtered])

  // Farm-wide bird headlines: same definitions as the Flocks page (eligible flocks only; ignores table date/search filters).
  // 421: placed = birds each flock STARTED with (for a flock from Initial Farm
  // Setup flock.quantity is only the opening LIVE count), left = live now.
  const farmOverallTotalBirds = useMemo(
    () =>
      flocks
        .filter((f) => flockCountsTowardBirdTotals(f))
        .reduce((sum, flock) => {
          const p = positionByFlock.get(flock.flockId)
          return sum + (p ? flockLifetime(p).started : (flock.quantity || 0))
        }, 0),
    [flocks, positionByFlock],
  )

  const farmTotalBirdsLeft = useMemo(() => {
    if (positionByFlock.size === 0) return sumActiveFlocksBirdsLeft(flocks, records)
    return flocks
      .filter((f) => flockCountsTowardBirdTotals(f))
      .reduce((sum, flock) => {
        const p = positionByFlock.get(flock.flockId)
        return sum + (p ? p.currentLiveBirds : 0)
      }, 0)
  }, [flocks, records, positionByFlock])

  const birdsLostPlacedMinusLeft = useMemo(
    () => Math.max(0, farmOverallTotalBirds - farmTotalBirdsLeft),
    [farmOverallTotalBirds, farmTotalBirdsLeft],
  )

  const footerTotalBirds = useMemo(() => sumLatestBirdsByFlock(filtered), [filtered])
  const footerTotalBirdsLeft = useMemo(() => sumLatestBirdsLeftByFlock(filtered), [filtered])
  const footerBirdsLeftDisplay = footerTotalBirdsLeft
  const avgEggsPerRecord = useMemo(() => filtered.length ? Math.round(totalEggs / filtered.length) : 0, [filtered, totalEggs])
  const EGGS_PER_CRATE = useEggsPerCrate()
  const totalEggsCrates = Math.floor(totalEggs / EGGS_PER_CRATE)
  const totalEggsPieces = totalEggs % EGGS_PER_CRATE
  // 393: the box equivalent on a box farm (display only), else null.
  const eggPackaging = useEggPackaging()
  const totalEggsBoxes = boxSize(eggPackaging) != null ? formatEggQuantity(totalEggs, eggPackaging, "BoxesCratesPieces") : null

  // Sort filtered data
  const sortedFiltered = useMemo(() => {
    return sortData(filtered, sortKey, sortDirection, (item: any, key: string) => {
      switch (key) {
        case "date": return businessSortValue(item.date, item)
        case "flockId": return item.flockId ?? 0
        case "batchName": return resolveBatchLabel(item).toLowerCase()
        case "age": return item.ageInDays ?? 0
        case "production9AM": return Number(item.production9AM) || 0
        case "production12PM": return Number(item.production12PM) || 0
        case "production4PM": return Number(item.production4PM) || 0
        case "production4thPick": return Number(item.production4thPick) || 0
        case "production5thPick": return Number((item as any).production5thPick) || 0
        case "production6thPick": return Number((item as any).production6thPick) || 0
        case "brokenEggs": return Number(item.brokenEggs) || 0
        case "totalProduction": return Number(item.totalProduction) || 0
        case "eggGrade": return eggGradeFromApi(item.eggGrade).toLowerCase()
        case "eggPercent": {
          const b = Number(item.noOfBirds) || 0
          const t = Number(item.totalProduction) || 0
          return b ? (t / b) * 100 : 0
        }
        case "feedKg": return Number(item.feedKg) || 0
        case "noOfBirds": return Number(item.noOfBirds) || 0
        case "mortality": return Number(item.mortality) || 0
        case "left": return (Number(item.noOfBirds) || 0) - (Number(item.mortality) || 0)
        case "medication": return item.medication || ""
        default: return (item as any)[key]
      }
    })
  }, [filtered, sortKey, sortDirection])

  // Pagination logic
  const totalPages = Math.ceil(sortedFiltered.length / itemsPerPage)
  const startIndex = (currentPage - 1) * itemsPerPage
  const endIndex = startIndex + itemsPerPage
  const paginatedRecords = useMemo(() => sortedFiltered.slice(startIndex, endIndex), [sortedFiltered, startIndex, endIndex])

  // Reset to page 1 when filters change
  useEffect(() => {
    setCurrentPage(1)
  }, [search, dateFrom, dateTo, selectedBatchId, selectedFlockId, selectedMonth, selectedYear])

  const handlePageChange = (page: number) => {
    setCurrentPage(page)
  }

  const handlePreviousPage = () => {
    if (currentPage > 1) setCurrentPage(currentPage - 1)
  }

  const handleNextPage = () => {
    if (currentPage < totalPages) setCurrentPage(currentPage + 1)
  }

  const getPageNumbers = () => {
    const pages: (number | string)[] = []
    if (totalPages <= 7) {
      for (let i = 1; i <= totalPages; i++) pages.push(i)
    } else {
      if (currentPage <= 3) {
        for (let i = 1; i <= 4; i++) pages.push(i)
        pages.push('ellipsis')
        pages.push(totalPages)
      } else if (currentPage >= totalPages - 2) {
        pages.push(1)
        pages.push('ellipsis')
        for (let i = totalPages - 3; i <= totalPages; i++) pages.push(i)
      } else {
        pages.push(1)
        pages.push('ellipsis')
        for (let i = currentPage - 1; i <= currentPage + 1; i++) pages.push(i)
        pages.push('ellipsis')
        pages.push(totalPages)
      }
    }
    return pages
  }

  const formatDateShort = (d: string | Date) => {
    const dt = typeof d === 'string' ? new Date(d) : d
    return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: '2-digit' })
  }

  const formatAge = (r: any) => {
    const daysRaw = Number(r.ageInDays ?? r.ageDays)
    const weeksRaw = Number(r.ageInWeeks ?? r.ageWeeks)
    const d = daysRaw || (weeksRaw ? weeksRaw * 7 : 0)
    if (!d) return "-"
    const y = Math.floor(d / 365)
    const w = Math.floor((d % 365) / 7)
    const dd = d % 7
    return `${y} yr ${w} wk ${dd} d (${d} days)`
  }

  const clearFilters = () => {
    setSearch("")
    setDateFrom("")
    setDateTo("")
    setSelectedBatchId("ALL")
    setSelectedFlockId("ALL")
    setSelectedMonth("ALL")
    setSelectedYear("ALL")
    setDraftDateFrom("")
    setDraftDateTo("")
    setDraftBatchId("ALL")
    setDraftFlockId("ALL")
    setDraftMonth("ALL")
    setDraftYear("ALL")
  }

  const syncDraftFromCommitted = () => {
    setDraftDateFrom(dateFrom)
    setDraftDateTo(dateTo)
    setDraftBatchId(selectedBatchId)
    setDraftFlockId(selectedFlockId)
    setDraftMonth(selectedMonth)
    setDraftYear(selectedYear)
  }

  const applyMobileFilters = () => {
    setDateFrom(draftDateFrom)
    setDateTo(draftDateTo)
    setSelectedBatchId(draftBatchId)
    setSelectedFlockId(draftFlockId)
    setSelectedMonth(draftMonth)
    setSelectedYear(draftYear)
    setFiltersOpen(false)
    toast({ title: "Filters applied", description: "Production list updated." })
  }

  const exportCsv = () => {
    const headers = [
      "Date","FlockId","Batch","Age","1st Pick","2nd Pick","3rd Pick",
      ...pickColumns.map((c) => c.header),
      "Total","Size","EggPercent","FeedKg","Birds","Deaths","Left","Medication"
    ]
    const rows = filtered.map((r: any) => [
      fmtDateTime(r.date, r),
      r.flockId ?? "",
      resolveBatchLabel(r),
      formatAge(r),
      r.production9AM ?? 0,
      r.production12PM ?? 0,
      r.production4PM ?? 0,
      ...pickColumns.map((c) => (r as any)[c.key] ?? 0),
      r.totalProduction ?? 0,
      r.eggGrade ?? "",
      (() => { const b = Number(r.noOfBirds)||0; const t = Number(r.totalProduction)||0; return b? ((t/b)*100).toFixed(1):"" })(),
      r.feedKg ?? 0,
      r.noOfBirds ?? 0,
      r.mortality ?? 0,
      (Number(r.noOfBirds) || 0) - (Number(r.mortality) || 0),
      r.medication || "",
    ])
    const csv = [headers, ...rows].map(r => r.map(v => typeof v === 'string' && v.includes(',') ? `"${v}"` : v).join(',')).join('\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `production-${new Date().toISOString().slice(0,10)}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  // Builds the jsPDF document so both exportPdf and emailReport can reuse it.
  const buildProductionPdfDoc = () => {
    const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" })
    const farmName = localStorage.getItem("farmName") || "Farm"
    const today = new Date().toLocaleDateString()

    placePdfLogo(doc, { x: doc.internal.pageSize.getWidth() - 14, y: 8, maxW: 45, maxH: 16, align: "right" })
    // Title
    doc.setFontSize(16)
    doc.setTextColor(33, 37, 41)
    doc.text(`${farmName} - Egg Production Report`, 14, 18)
    doc.setFontSize(10)
    doc.setTextColor(100, 100, 100)
    doc.text(`Generated: ${today}  |  Records: ${filtered.length}`, 14, 25)

    // Summary row
    doc.setFontSize(9)
    doc.text(
      `Total Eggs: ${totalEggs.toLocaleString()} (${totalEggsCrates} crates + ${totalEggsPieces} pcs${totalEggsBoxes ? ` = ${totalEggsBoxes}` : ""})  |  Feed: ${totalFeed.toFixed(2)} kg  |  Deaths (active flocks): ${totalDeaths}  |  Deaths (all logs): ${totalDeathsAllRowsFarmWide}  |  Placed birds: ${farmOverallTotalBirds}  |  Birds left: ${farmTotalBirdsLeft}`,
      14, 31
    )

    // Table
    const headers = [
      "Date", "Flock", "Batch", "Age", "1st Pick", "2nd Pick", "3rd Pick",
      ...pickColumns.map((c) => c.header),
      "Total", "Size", "Egg%", "Feed(kg)", "Birds", "Deaths", "Left", "Medication"
    ]

    const rows = filtered.map((r: any) => {
      const b = Number(r.noOfBirds) || 0
      const t = Number(r.totalProduction) || 0
      const m = Number(r.mortality) || 0
      const eggPct = b ? ((t / b) * 100).toFixed(1) + "%" : "-"
      return [
        fmtDateTime(r.date, r),
        r.flockId != null ? `#${r.flockId}` : "-",
        resolveBatchLabel(r),
        formatAge(r),
        r.production9AM ?? 0,
        r.production12PM ?? 0,
        r.production4PM ?? 0,
        ...pickColumns.map((c) => (r as any)[c.key] ?? 0),
        r.totalProduction ?? 0,
        formatEggGradeLabel(r.eggGrade),
        eggPct,
        (r.feedKg ?? 0).toFixed ? Number(r.feedKg).toFixed(2) : r.feedKg,
        b,
        m,
        b - m,
        r.medication || "-",
      ]
    })

    // Add totals row
    rows.push([
      "TOTALS", "", "", "",
      total9AM, total12PM, total4PM,
      ...pickColumns.map((c) => pickTotalsByKey[c.key]),
      `${totalEggs} (${totalEggsCrates}c+${totalEggsPieces}p)`,
      "",
      "", totalFeed.toFixed(2),
      footerTotalBirds, totalDeaths, footerBirdsLeftDisplay, ""
    ])

    autoTable(doc, {
      startY: 35,
      head: [headers],
      body: rows,
      styles: { fontSize: 7, cellPadding: 1.5 },
      headStyles: { fillColor: [37, 99, 235], textColor: 255, fontStyle: "bold", fontSize: 7 },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      footStyles: { fillColor: [226, 232, 240], textColor: [30, 41, 59], fontStyle: "bold" },
      // Keyed by column index, so the two that sit to the right of the 4th-pick
      // column shift left by one when that column is dropped. The first three
      // sit to its left and are unaffected.
      columnStyles: {
        0: { cellWidth: 22 },
        2: { cellWidth: 24 },
        3: { cellWidth: 28 },
        // Both sit after the pick columns, so they move by however many picks
        // the farm has switched on rather than by the 4th alone.
        [8 + pickColumns.length]: { cellWidth: 16 },   // Size
        [14 + pickColumns.length]: { cellWidth: 22 }, // Medication
      },
      didParseCell: (data: any) => {
        // Bold the last (totals) row
        if (data.row.index === rows.length - 1) {
          data.cell.styles.fontStyle = "bold"
          data.cell.styles.fillColor = [226, 232, 240]
        }
      },
    })

    return { doc, farmName }
  }

  const exportPdf = () => {
    if (filtered.length === 0) {
      toast({ title: "Nothing to export", description: "Adjust your filters and try again.", variant: "destructive" })
      return
    }
    const { doc } = buildProductionPdfDoc()
    doc.save(`production-${new Date().toISOString().slice(0, 10)}.pdf`)
  }

  const [emailingReport, setEmailingReport] = useState(false)
  const handleEmailReport = async () => {
    if (filtered.length === 0) {
      toast({ title: "Nothing to email", description: "Adjust your filters and try again.", variant: "destructive" })
      return
    }
    const recipient = (typeof window !== "undefined" ? localStorage.getItem("username") || "" : "").trim()
    if (!recipient || !recipient.includes("@")) {
      toast({ title: "No recipient email", description: "Sign in with an email address to receive the report.", variant: "destructive" })
      return
    }
    setEmailingReport(true)
    try {
      const { doc, farmName } = buildProductionPdfDoc()
      const blob = doc.output("blob") as Blob
      const filename = `production-${new Date().toISOString().slice(0, 10)}.pdf`
      const res = await sendReportEmail({
        blob,
        filename,
        to: recipient,
        farmName,
        reportTitle: "Egg Production Report",
      })
      if (res.success) toast({ title: "Report emailed", description: `Sent to ${recipient}.` })
      else toast({ title: "Email failed", description: res.message || "Unknown error.", variant: "destructive" })
    } finally {
      setEmailingReport(false)
    }
  }

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={handleLogout} />
      <div className="flex-1 flex flex-col min-w-0">
        <DashboardHeader />
        <main className="flex-1 overflow-y-auto overflow-x-hidden px-2 py-4 sm:p-6 pb-20 lg:pb-4">
          <div className="space-y-4 sm:space-y-6 min-w-0 w-full">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div className="flex items-start gap-3 min-w-0">
                <div className="w-10 h-10 shrink-0 bg-emerald-100 rounded-lg flex items-center justify-center">
                  <FileText className="w-5 h-5 text-emerald-600" />
                </div>
                <div className="min-w-0">
                  <h1 className="text-xl sm:text-2xl font-bold text-slate-900 truncate">Production Records</h1>
                  <p className="text-sm text-slate-600">Track daily egg production and performance metrics</p>
                </div>
              </div>
              <div className="flex flex-col sm:flex-row sm:items-center gap-2 shrink-0 w-full sm:w-auto">
                <Button className="gap-2 w-full sm:w-auto h-11 sm:h-10 bg-emerald-600 hover:bg-emerald-700" onClick={() => { setEditing(null); setFormOpen(true) }}>
                  <Plus className="w-4 h-4" /> Log Production
                </Button>
                <Button variant="outline" className="gap-2 w-full sm:w-auto h-11 sm:h-10" onClick={() => setDayOpen(true)}>
                  <CalendarDays className="w-4 h-4" /> View by Day
                </Button>
                {/* Exports sit beside the main action on desktop. Phones keep
                    their compact CSV / PDF buttons in the filter row below. */}
                {!isMobile && (
                  <>
                    <Button variant="outline" className="h-10" onClick={exportCsv}><Download className="h-4 w-4 mr-2" /> Export CSV</Button>
                    <Button variant="outline" className="h-10" onClick={exportPdf}><Download className="h-4 w-4 mr-2" /> Export PDF</Button>
                    <Button variant="outline" className="h-10" onClick={handleEmailReport} disabled={emailingReport}>
                      {emailingReport ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Mail className="h-4 w-4 mr-2" />} Email Report
                    </Button>
                  </>
                )}
              </div>
            </div>

            {error && (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}

            {/* Filters - Mobile: Sheet; Desktop: Inline */}
            {isMobile ? (
              <div className="space-y-3 w-full min-w-0">
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                  <Input placeholder="Search records..." value={search} onChange={(e) => setSearch(e.target.value)} className="pl-10 h-11" />
                </div>
                <div className={MOBILE_FILTERS_TOOLBAR_ROW_CLASS}>
                  <Sheet
                    open={filtersOpen}
                    onOpenChange={(open) => {
                      setFiltersOpen(open)
                      if (open) {
                        syncDraftFromCommitted()
                      } else {
                        // Dismissing the sheet should NOT silently apply pending edits.
                        syncDraftFromCommitted()
                      }
                    }}
                  >
                    <SheetTrigger asChild>
                      <Button variant="outline" className={MOBILE_FILTERS_TRIGGER_BUTTON_CLASS}>
                        <Filter className="h-4 w-4" />
                        <span className="truncate">Filters</span>
                        {hasActiveFilters && (
                          <span className="ml-1 h-5 min-w-[20px] px-1.5 rounded-full bg-orange-500 text-white text-xs flex items-center justify-center">
                            {[search, dateFrom, dateTo, selectedBatchId !== "ALL", selectedFlockId !== "ALL", selectedMonth !== "ALL", selectedYear !== "ALL"].filter(Boolean).length}
                          </span>
                        )}
                      </Button>
                    </SheetTrigger>
                    <SheetContent side="bottom" className={MOBILE_FILTER_SHEET_CONTENT_CLASS}>
                      <MobileFilterSheetHeader />
                      <MobileFilterSheetBody>
                        <div className="space-y-3">
                          <p className="text-sm font-medium text-slate-700">Date range</p>
                          <PeriodSelect
                            label={null}
                            className="h-12 w-full text-base"
                            value={periodOf(draftDateFrom, draftDateTo)}
                            onChange={(p, rg) => applyPeriod(p, rg, setDraftDateFrom, setDraftDateTo)}
                          />
                          <div className="flex flex-col gap-4">
                            <div className="min-w-0 space-y-2">
                              <label htmlFor="prod-filter-from" className="text-xs font-medium text-slate-500">
                                Start date
                              </label>
                              <Input
                                id="prod-filter-from"
                                type="date"
                                value={draftDateFrom}
                                onChange={(e) => setDraftDateFrom(e.target.value)}
                                className="h-12 min-w-0 w-full text-base"
                              />
                            </div>
                            <div className="min-w-0 space-y-2">
                              <label htmlFor="prod-filter-to" className="text-xs font-medium text-slate-500">
                                End date
                              </label>
                              <Input
                                id="prod-filter-to"
                                type="date"
                                value={draftDateTo}
                                onChange={(e) => setDraftDateTo(e.target.value)}
                                className="h-12 min-w-0 w-full text-base"
                              />
                            </div>
                          </div>
                        </div>
                        <div className="space-y-2">
                          <label className="text-sm font-medium text-slate-700">Batch</label>
                          <Select value={draftBatchId} onValueChange={handleDraftBatchChange}>
                            <SelectTrigger className="h-12 text-base">
                              <SelectValue placeholder="All Batches" />
                            </SelectTrigger>
                            <SelectContent className={MOBILE_FILTER_SELECT_CONTENT_CLASS}>
                              <SelectItem value="ALL">All Batches</SelectItem>
                              {batchOptions.map((b) => (
                                <SelectItem key={b.value} value={b.value}>
                                  {b.label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="space-y-2">
                          <label className="text-sm font-medium text-slate-700">Flock</label>
                          <Select value={draftFlockId} onValueChange={setDraftFlockId}>
                            <SelectTrigger className="h-12 text-base">
                              <SelectValue placeholder="All Flocks" />
                            </SelectTrigger>
                            <SelectContent className={MOBILE_FILTER_SELECT_CONTENT_CLASS}>
                              <SelectItem value="ALL">All Flocks</SelectItem>
                              {draftFlocksForBatch.map((f) => (
                                <SelectItem key={f.flockId} value={String(f.flockId)}>
                                  {f.name} ({f.quantity} birds)
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                          <div className="space-y-2">
                            <label className="text-sm font-medium text-slate-700">Month</label>
                            <Select value={draftMonth} onValueChange={setDraftMonth}>
                              <SelectTrigger className="h-12 text-base">
                                <SelectValue placeholder="All months" />
                              </SelectTrigger>
                              <SelectContent className={MOBILE_FILTER_SELECT_CONTENT_CLASS}>
                                <SelectItem value="ALL">All Months</SelectItem>
                                {distinctMonths.map((m) => {
                                  const [y, mm] = m.split("-")
                                  const d = new Date(parseInt(y, 10), parseInt(mm, 10) - 1)
                                  return (
                                    <SelectItem key={m} value={m}>
                                      {d.toLocaleDateString("en-US", { month: "short", year: "numeric" })}
                                    </SelectItem>
                                  )
                                })}
                              </SelectContent>
                            </Select>
                          </div>
                          <div className="space-y-2">
                            <label className="text-sm font-medium text-slate-700">Year</label>
                            <Select value={draftYear} onValueChange={setDraftYear}>
                              <SelectTrigger className="h-12 text-base">
                                <SelectValue placeholder="All years" />
                              </SelectTrigger>
                              <SelectContent className={MOBILE_FILTER_SELECT_CONTENT_CLASS}>
                                <SelectItem value="ALL">All</SelectItem>
                                {distinctYears.map((y) => (
                                  <SelectItem key={y} value={y}>
                                    {y}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                        </div>
                        <p className="text-xs text-slate-500">
                          Choose options, then tap Apply. Month/year filter records that fall in that calendar month/year.
                        </p>
                      </MobileFilterSheetBody>
                      <MobileFilterSheetFooter>
                        <div className="flex gap-3">
                          <Button
                            type="button"
                            variant="outline"
                            className="h-12 flex-1"
                            onClick={() => {
                              setDraftDateFrom("")
                              setDraftDateTo("")
                              setDraftBatchId("ALL")
                              setDraftFlockId("ALL")
                              setDraftMonth("ALL")
                              setDraftYear("ALL")
                              setDateFrom("")
                              setDateTo("")
                              setSelectedBatchId("ALL")
                              setSelectedFlockId("ALL")
                              setSelectedMonth("ALL")
                              setSelectedYear("ALL")
                              setFiltersOpen(false)
                              toast({ title: "Filters cleared" })
                            }}
                          >
                            Clear all
                          </Button>
                          <Button
                            type="button"
                            className="h-12 flex-1"
                            onClick={applyMobileFilters}
                            disabled={!hasDraftChanges}
                          >
                            Apply
                          </Button>
                        </div>
                      </MobileFilterSheetFooter>
                    </SheetContent>
                  </Sheet>
                  <Button variant="outline" size="sm" onClick={exportCsv} className="h-11 px-4 min-w-[72px]">CSV</Button>
                  <Button size="sm" onClick={exportPdf} className="h-11 px-4 min-w-[72px]">PDF</Button>
                  <Button variant="outline" size="sm" onClick={handleEmailReport} disabled={emailingReport} className="h-11 px-4 min-w-[72px] gap-1">
                    {emailingReport ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mail className="h-4 w-4" />} Email
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-row flex-nowrap items-center gap-2 p-2 bg-white rounded-lg border overflow-x-auto">
                <div className="relative flex-[1.6] basis-0 min-w-[120px]">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                  <Input placeholder="Search..." value={search} onChange={(e) => setSearch(e.target.value)} className="pl-9" />
                </div>
                <div className="flex-1 basis-0 min-w-[96px]">
                  <PeriodSelect
                    label={null}
                    className="w-full"
                    value={periodOf(dateFrom, dateTo)}
                    onChange={(p, rg) => applyPeriod(p, rg, setDateFrom, setDateTo)}
                  />
                </div>
                <Input type="date" placeholder="From" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="w-[134px] shrink-0 px-2" />
                <Input type="date" placeholder="To" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="w-[134px] shrink-0 px-2" />
                <div className="flex-1 basis-0 min-w-[96px]">
                <Select value={selectedBatchId} onValueChange={handleBatchChange}>
                  <SelectTrigger className="w-full"><SelectValue placeholder="Batch" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ALL">All Batches</SelectItem>
                    {batchOptions.map(b => (
                      <SelectItem key={b.value} value={b.value}>{b.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                </div>
                <div className="flex-1 basis-0 min-w-[96px]">
                <Select value={selectedFlockId} onValueChange={setSelectedFlockId}>
                  <SelectTrigger className="w-full"><SelectValue placeholder="Flock" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ALL">All Flocks</SelectItem>
                    {flocksForBatch.map(f => (
                      <SelectItem key={f.flockId} value={String(f.flockId)}>{f.name} ({f.quantity} birds)</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                </div>
                <div className="flex-1 basis-0 min-w-[96px]">
                <Select value={selectedMonth} onValueChange={setSelectedMonth}>
                  <SelectTrigger className="w-full"><SelectValue placeholder="Month" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ALL">All Months</SelectItem>
                    {distinctMonths.map((m) => {
                      const [y, mm] = m.split('-'); const d = new Date(parseInt(y), parseInt(mm) - 1)
                      return <SelectItem key={m} value={m}>{d.toLocaleDateString('en-US', { month: 'long' })}</SelectItem>
                    })}
                  </SelectContent>
                </Select>
                </div>
                <div className="w-[84px] shrink-0">
                <Select value={selectedYear} onValueChange={setSelectedYear}>
                  <SelectTrigger className="w-full"><SelectValue placeholder="Year" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ALL">All</SelectItem>
                    {distinctYears.map((y) => (
                      <SelectItem key={y} value={y}>{y}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                </div>
                <Button variant="outline" size="sm" onClick={clearFilters} className="h-9 shrink-0"><RefreshCw className="h-4 w-4 mr-1.5" /> Reset</Button>
              </div>
            )}

            {/* Metrics - Mobile: 2-col grid, larger touch targets */}
            {!loading && (
              <div className={cn(
                "grid gap-3",
                isMobile ? "grid-cols-2" : "grid-cols-1 sm:grid-cols-2 xl:grid-cols-6"
              )}>
                <StatTile
                  isMobile={isMobile}
                  label="Total Eggs"
                  value={totalEggs.toLocaleString()}
                  valueClass="text-emerald-600"
                  suffix={totalEggsBoxes ?? `${totalEggsCrates}c + ${totalEggsPieces}p`}
                />
                <StatTile
                  isMobile={isMobile}
                  label="Avg / Record"
                  value={avgEggsPerRecord.toLocaleString()}
                  valueClass="text-slate-900"
                />
                <StatTile
                  isMobile={isMobile}
                  label="Feed (kg)"
                  value={totalFeed.toFixed(2)}
                  valueClass="text-slate-900"
                />
                <StatTile
                  isMobile={isMobile}
                  label="Recorded Mortality"
                  value={totalDeaths.toLocaleString()}
                  valueClass="text-red-600"
                  // Renamed from "Total Deaths" (migration 319). This number is
                  // mortality RECORDED HERE, and it never included a farm's
                  // history from before it joined -- it is summed from production
                  // records, and Initial Farm Setup writes none. Saying so in the
                  // label is what stops it being read as lifetime mortality.
                  note={
                    <>
                      Mortality recorded here during the selected period, in <b>active flocks</b>. <b>All logs</b>{" "}
                      counts every day ever logged, including flocks that have since closed. Losses from before
                      this farm started being tracked are held separately as the opening position and are not
                      counted here. Placed − left is {birdsLostPlacedMinusLeft.toLocaleString()}.
                    </>
                  }
                  right={
                    <div className="shrink-0 text-right">
                      <div className="text-[10px] font-medium uppercase tracking-wide text-slate-500">All logs</div>
                      <div className="text-sm font-semibold leading-tight tabular-nums text-slate-800">
                        {totalDeathsAllRowsFarmWide.toLocaleString()}
                      </div>
                    </div>
                  }
                />
                <StatTile
                  isMobile={isMobile}
                  label="Overall Total Birds"
                  value={farmOverallTotalBirds.toLocaleString()}
                  valueClass="text-slate-900"
                  note="Birds each flock was placed with, including birds lost before tracking began."
                />
                <StatTile
                  isMobile={isMobile}
                  label="Total Birds Left"
                  value={farmTotalBirdsLeft.toLocaleString()}
                  valueClass="text-emerald-700"
                  note="Birds alive now per flock: your last count, less birds sold or closed out since."
                />
              </div>
            )}

            {/* Table */}
            {loading ? (
              <Card className="bg-white"><CardContent className="py-6">
                <div className="space-y-3">
                  {[...Array(5)].map((_, i) => (
                    <div key={i} className="h-10 w-full bg-slate-50 animate-pulse rounded" />
                  ))}
                </div>
              </CardContent></Card>
            ) : (
              <Card className="bg-white overflow-hidden">
                <CardContent className="p-0">
                  {/* Mobile: Card list (default) or Table (when "View table" tapped) */}
                  {isMobile && !showAllColumnsMobile ? (
                    <div className="space-y-3">
                      {paginatedRecords.length === 0 ? (
                        <div className="py-16 px-4 text-center">
                          <p className="text-slate-500 mb-4">No records found</p>
                          <Button onClick={() => { setEditing(null); setFormOpen(true) }}>Log one now</Button>
                        </div>
                      ) : (
                        paginatedRecords.map((r: any, idx: number) => (
                          <Collapsible
                            key={r.id}
                            defaultOpen
                            className={cn(
                              "group w-full rounded-xl border shadow-sm overflow-hidden",
                              idx % 2 === 0 ? "bg-amber-100 border-amber-300" : "bg-white border-slate-200"
                            )}
                          >
                            <div className={cn("px-2.5 py-3 transition-colors", idx % 2 === 1 && "active:bg-black/5", idx % 2 === 0 && "active:bg-black/10")}>
                              <CollapsibleTrigger asChild>
                                <div className="relative cursor-pointer">
                                  <ChevronDown className="absolute right-0 top-0 h-4 w-4 text-slate-400 shrink-0 transition-transform group-data-[state=open]:rotate-180" />
                                  <div className="min-w-0">
                                    {/* Only the heading lines clear the chevron —
                                        pr-6 on the whole block would inset the
                                        tiles below it too, leaving a dead gutter
                                        down the right of every card. */}
                                    <div className="pr-6">
                                      <div className="flex items-center gap-2">
                                        <span className="font-semibold text-slate-900">{formatDateShort(r.date)}</span>
                                        <span className="text-slate-500">•</span>
                                        <span className="text-slate-600 truncate">{resolveFlockLabel(r)}</span>
                                      </div>
                                      {resolveBatchLabel(r) !== "-" && (
                                        <div className="mt-0.5 text-xs text-slate-500 truncate">Batch: {resolveBatchLabel(r)}</div>
                                      )}
                                    </div>
                                    <div className="mt-3 grid grid-cols-2 gap-2">
                                      <div className="rounded-lg bg-emerald-100 border border-emerald-300 px-3 py-2 shadow-sm">
                                        <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-900">Eggs</p>
                                        <p className="text-xl font-extrabold text-emerald-800 leading-tight">{(r.totalProduction ?? 0).toLocaleString()}</p>
                                      </div>
                                      <div className="rounded-lg bg-blue-100 border border-blue-300 px-3 py-2 shadow-sm">
                                        <p className="text-[11px] font-semibold uppercase tracking-wide text-blue-900">Birds Left</p>
                                        <p className="text-xl font-extrabold text-blue-800 leading-tight">{((Number(r.noOfBirds) || 0) - (Number(r.mortality) || 0)).toLocaleString()}</p>
                                      </div>
                                      {r.medication && r.medication !== "-" && (
                                        <div className="col-span-2 rounded-lg bg-violet-100 border border-violet-300 px-3 py-2 shadow-sm">
                                          <p className="text-[11px] font-semibold uppercase tracking-wide text-violet-900">Medication</p>
                                          <p className="text-sm font-medium text-violet-900 line-clamp-2 break-words">{r.medication}</p>
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                </div>
                              </CollapsibleTrigger>
                              <CollapsibleContent>
                                <div className="mt-4 pt-4 border-t border-slate-100 space-y-2 text-sm">
                                  <div className="grid grid-cols-2 gap-2">
                                    <div><span className="text-slate-500">1st Pick</span> <span className="font-medium text-blue-700">{r.production9AM ?? 0}</span></div>
                                    <div><span className="text-slate-500">2nd Pick</span> <span className="font-medium text-orange-700">{r.production12PM ?? 0}</span></div>
                                    <div><span className="text-slate-500">3rd Pick</span> <span className="font-medium text-purple-700">{r.production4PM ?? 0}</span></div>
                                    {pickColumns.map((c) => (
                                      <div key={c.key}><span className="text-slate-500">{c.header}</span> <span className="font-medium text-teal-700">{(r as any)[c.key] ?? 0}</span></div>
                                    ))}
                                    <div><span className="text-slate-500">Feed</span> <span className="font-medium">{(r.feedKg ?? 0).toFixed ? (r.feedKg ?? 0).toFixed(2) : r.feedKg} kg</span></div>
                                    <div><span className="text-slate-500">Deaths</span> <span className={cn("font-medium", (r.mortality ?? 0) > 0 ? "text-red-600" : "")}>{r.mortality ?? 0}</span></div>
                                    <div><span className="text-slate-500">Age</span> <span className="text-slate-700 truncate">{formatAge(r)}</span></div>
                                  </div>
                                  <div className="flex gap-2 pt-2">
                                    <ViewImpactButton type="production-record" id={r.id} label className="flex-1 h-10 border" />
                                    <Button variant="outline" size="sm" className="flex-1 h-10" onClick={(e) => { e.stopPropagation(); setEditing(r); setFormOpen(true) }}>
                                      <Pencil className="h-4 w-4 mr-2" /> Edit
                                    </Button>
                                    {permissions.canDelete && (
                                      <Button variant="outline" size="sm" className="flex-1 h-10 text-red-600 border-red-200 hover:bg-red-50" onClick={(e) => { e.stopPropagation(); openDeleteDialog(r.id) }}>
                                        <Trash2 className="h-4 w-4 mr-2" /> Delete
                                      </Button>
                                    )}
                                  </div>
                                </div>
                              </CollapsibleContent>
                            </div>
                          </Collapsible>
                        ))
                      )}
                      {isMobile && paginatedRecords.length > 0 && (
                        <div className="px-4 py-3 bg-slate-50/50 border-t">
                          <Button variant="ghost" size="sm" className="w-full text-slate-600" onClick={() => setShowAllColumnsMobile(true)}>
                            View table format <ChevronDown className="h-4 w-4 ml-1" />
                          </Button>
                        </div>
                      )}
                    </div>
                  ) : (
                  <div className={cn("overflow-x-auto overflow-y-visible table-scroll-wrapper", isMobile && "pb-2")} style={{ WebkitOverflowScrolling: 'touch' }}>
                    {isMobile && (
                      <>
                        <div className="px-4 py-2 border-b bg-slate-50 flex items-center justify-between gap-2 sticky top-0 z-10">
                          <span className="text-xs text-slate-600">Table view • Scroll → for more</span>
                          <Button variant="ghost" size="sm" onClick={() => setShowAllColumnsMobile(false)}>
                            <ChevronUp className="h-4 w-4 mr-1" /> Cards
                          </Button>
                        </div>
                      </>
                    )}
                    {/* Zoomed out slightly on desktop (asked for 2026-11-07) so more
                        rows and columns fit: text, padding and the column
                        min-widths all shrink together. The zoom is on the table,
                        not its scroll box, so the box keeps its full height; the
                        width is divided by the zoom so the table still fills it. */}
                    <Table className={cn("min-w-[1250px] text-xs", isMobile && "min-w-[1150px]")}
                      style={isMobile ? undefined : { zoom: TABLE_ZOOM, width: `calc(100% / ${TABLE_ZOOM})` }}>
                      <TableHeader className="sticky top-0 bg-blue-50 z-10">
                        <TableRow className="border-b border-blue-200">
                          {/* Only Date is pinned on mobile. Pinning Flock and
                              Actions as well cost 350px of a 390px screen and
                              left a ~40px slot for the numbers this table
                              exists to show — Age was clipped mid-column. */}
                          <SortableHeader label="Date" sortKey="date" currentSort={sortKey} currentDirection={sortDirection} onSort={handleSort} className={cn("min-w-[100px] px-2 py-1.5", isMobile && "sticky-col-date bg-blue-50")} />
                          <SortableHeader label="Flock" sortKey="flockId" currentSort={sortKey} currentDirection={sortDirection} onSort={handleSort} className="min-w-[120px] px-2 py-1.5" />
                          <SortableHeader label="Batch" sortKey="batchName" currentSort={sortKey} currentDirection={sortDirection} onSort={handleSort} className="min-w-[120px] px-2 py-1.5 whitespace-nowrap" />
                          <SortableHeader label="Age" sortKey="age" currentSort={sortKey} currentDirection={sortDirection} onSort={handleSort} className="min-w-[140px] px-2 py-1.5" />
                          <SortableHeader label="1st Pick" sortKey="production9AM" currentSort={sortKey} currentDirection={sortDirection} onSort={handleSort} className="text-right min-w-[60px] px-2 py-1.5 bg-blue-100 text-blue-900 font-semibold whitespace-nowrap" />
                          <SortableHeader label="2nd Pick" sortKey="production12PM" currentSort={sortKey} currentDirection={sortDirection} onSort={handleSort} className="text-right min-w-[60px] px-2 py-1.5 bg-orange-100 text-orange-900 font-semibold whitespace-nowrap" />
                          <SortableHeader label="3rd Pick" sortKey="production4PM" currentSort={sortKey} currentDirection={sortDirection} onSort={handleSort} className="text-right min-w-[60px] px-2 py-1.5 bg-purple-100 text-purple-900 font-semibold whitespace-nowrap" />
                          {pickColumns.map((c) => (
                            <SortableHeader key={c.key} label={c.header} sortKey={c.key} currentSort={sortKey} currentDirection={sortDirection} onSort={handleSort} className="text-right min-w-[60px] px-2 py-1.5 bg-teal-100 text-teal-900 font-semibold whitespace-nowrap" />
                          ))}
                          <SortableHeader label="Brokens" sortKey="brokenEggs" currentSort={sortKey} currentDirection={sortDirection} onSort={handleSort} className="text-right min-w-[60px] px-2 py-1.5 bg-red-50 text-red-800 font-semibold" />
                          <SortableHeader label="Total" sortKey="totalProduction" currentSort={sortKey} currentDirection={sortDirection} onSort={handleSort} className="text-right min-w-[60px] px-2 py-1.5" />
                          <SortableHeader label="Egg%" sortKey="eggPercent" currentSort={sortKey} currentDirection={sortDirection} onSort={handleSort} className="text-right min-w-[60px] px-2 py-1.5" />
                          <SortableHeader label="Feed" sortKey="feedKg" currentSort={sortKey} currentDirection={sortDirection} onSort={handleSort} className="text-right min-w-[60px] px-2 py-1.5" />
                          <SortableHeader label="Birds" sortKey="noOfBirds" currentSort={sortKey} currentDirection={sortDirection} onSort={handleSort} className="text-right min-w-[60px] px-2 py-1.5" />
                          <SortableHeader label="Deaths" sortKey="mortality" currentSort={sortKey} currentDirection={sortDirection} onSort={handleSort} className="text-right min-w-[56px] px-2 py-1.5 whitespace-nowrap" />
                          <SortableHeader label="Left" sortKey="left" currentSort={sortKey} currentDirection={sortDirection} onSort={handleSort} className="text-right min-w-[52px] px-2 py-1.5 whitespace-nowrap" />
                          <SortableHeader label="Meds" sortKey="medication" currentSort={sortKey} currentDirection={sortDirection} onSort={handleSort} className="min-w-[100px] px-2 py-1.5 whitespace-nowrap" />
                          <TableHead className="text-left min-w-[130px] px-2 py-1.5 whitespace-nowrap">Actions</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {paginatedRecords.length === 0 ? (
                          <TableRow>
                            <TableCell colSpan={17} className="py-12 text-center text-slate-500">
                              No records found for the selected filters.
                              <Button variant="link" className="ml-1" onClick={() => { setEditing(null); setFormOpen(true) }}>Log one now</Button>
                            </TableCell>
                          </TableRow>
                        ) : paginatedRecords.map((r: any, idx: number) => (
                          <TableRow
                            key={r.id}
                            className={cn(
                              "hover:bg-slate-50/60",
                              idx % 2 === 0 ? "bg-white" : "bg-slate-50/40"
                            )}
                          >
                            {/* The pinned cell needs its own OPAQUE background —
                                the row's own bg-slate-50/40 is translucent, so
                                columns would scroll visibly through it. Match
                                the stripe rather than always white. */}
                            <TableCell className={cn("px-2 py-1.5 whitespace-nowrap min-w-[100px]", isMobile && (idx % 2 === 0 ? "sticky-col-date bg-white" : "sticky-col-date bg-slate-100"))}>{isMobile ? formatDateShort(r.date) : fmtDateTime(r.date, r)}</TableCell>
                            <TableCell className="px-2 py-1.5 whitespace-nowrap min-w-[120px] font-medium text-slate-800">
                              {resolveFlockLabel(r)}
                              {/* 389: feed recorded from Feed Usage, production not filled in yet. */}
                              {r.sourceType === "FeedUsage" && (
                                <span className="ml-1.5 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800" title="Feed was recorded from Feed Usage. Click Edit to fill in production.">
                                  Production not filled
                                </span>
                              )}
                            </TableCell>
                            <TableCell className="px-2 py-1.5 whitespace-nowrap min-w-[120px] text-slate-600">{resolveBatchLabel(r)}</TableCell>
                            <TableCell className="px-2 py-1.5">{formatAge(r)}</TableCell>
                            <TableCell className="text-right px-2 py-1.5 text-blue-700 bg-blue-50/40 rounded-sm">{r.production9AM ?? 0}</TableCell>
                            <TableCell className="text-right px-2 py-1.5 text-orange-700 bg-orange-50/40 rounded-sm">{r.production12PM ?? 0}</TableCell>
                            <TableCell className="text-right px-2 py-1.5 text-purple-700 bg-purple-50/40 rounded-sm">{r.production4PM ?? 0}</TableCell>
                            {pickColumns.map((c) => (
                              <TableCell key={c.key} className="text-right px-2 py-1.5 text-teal-700 bg-teal-50/40 rounded-sm">{(r as any)[c.key] ?? 0}</TableCell>
                            ))}
                            <TableCell className="text-right px-2 py-1.5 text-red-700 bg-red-50/40 rounded-sm">{(r as any).brokenEggs ?? 0}</TableCell>
                            <TableCell className="text-right px-2 py-1.5 font-semibold text-slate-900">{r.totalProduction ?? 0}</TableCell>
                            <TableCell className="text-right px-2 py-1.5">{(() => { const b = Number(r.noOfBirds)||0; const t = Number(r.totalProduction)||0; return b? ((t/b)*100).toFixed(1)+"%":"-" })()}</TableCell>
                            <TableCell className="text-right px-2 py-1.5">{(r.feedKg ?? 0).toFixed ? r.feedKg.toFixed(2) : r.feedKg}</TableCell>
                            <TableCell className="text-right px-2 py-1.5">{r.noOfBirds ?? 0}</TableCell>
                            <TableCell className="text-right px-2 py-1.5">
                              <span className={cn("px-2 py-0.5 rounded text-xs", (r.mortality ?? 0) > 0 ? "bg-red-50 text-red-700" : "bg-slate-50 text-slate-600")}>{r.mortality ?? 0}</span>
                            </TableCell>
                            <TableCell className="text-right px-2 py-1.5">{(Number(r.noOfBirds) || 0) - (Number(r.mortality) || 0)}</TableCell>
                            <TableCell className="px-2 py-1.5">{r.medication || "-"}</TableCell>
                            <TableCell className="text-left px-2 py-1.5 whitespace-nowrap">
                              <div className="flex items-center gap-1 min-w-[110px]">
                                <ViewImpactButton type="production-record" id={r.id} className="shrink-0 h-7 w-7" />
                                <Button variant="ghost" size="sm" className="shrink-0 h-7 px-2 text-xs" onClick={() => { setEditing(r); setFormOpen(true) }}>Edit</Button>
                                {permissions.canDelete && (
                                  <Button variant="ghost" size="sm" className="text-red-600 shrink-0 h-7 px-2 text-xs" onClick={() => openDeleteDialog(r.id)}>Delete</Button>
                                )}
                                {sortingStatus.get(r.id) && (() => {
                                  const st = sortingStatus.get(r.id)!
                                  return (
                                    <Link href={`/poultry-egg-sorting?record=${r.id}`}
                                      title={st.left > 0 ? `${st.left.toLocaleString()} eggs not sorted yet — sort eggs` : "All eggs sorted"}
                                      className={cn("shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium",
                                        st.status === "Complete" ? "bg-emerald-100 text-emerald-800"
                                          : st.status === "Partial" ? "bg-amber-100 text-amber-800" : "bg-slate-100 text-slate-700")}>
                                      {st.status === "Complete" ? "Sorted" : st.status === "Partial" ? `${st.left.toLocaleString()} unsorted` : "Sort eggs"}
                                    </Link>
                                  )
                                })()}
                              </div>
                            </TableCell>
                          </TableRow>
                        ))}
                        {filtered.length > 0 && (
                          <TableRow className="bg-slate-50/60">
                            <TableCell className={cn("font-semibold text-xs px-2 py-1.5 bg-slate-50", isMobile && "sticky-col-date")}>Totals</TableCell>
                            <TableCell className="bg-slate-50"></TableCell>
                            <TableCell></TableCell>
                            <TableCell></TableCell>
                            <TableCell className="text-right font-semibold px-2 py-1.5 text-blue-800 bg-blue-50 border border-blue-100 rounded">{total9AM.toLocaleString()}<div className="text-xs font-normal text-blue-600">{Math.floor(total9AM / EGGS_PER_CRATE)}c + {total9AM % EGGS_PER_CRATE}p</div></TableCell>
                            <TableCell className="text-right font-semibold px-2 py-1.5 text-orange-800 bg-orange-50 border border-orange-100 rounded">{total12PM.toLocaleString()}<div className="text-xs font-normal text-orange-600">{Math.floor(total12PM / EGGS_PER_CRATE)}c + {total12PM % EGGS_PER_CRATE}p</div></TableCell>
                            <TableCell className="text-right font-semibold px-2 py-1.5 text-purple-800 bg-purple-50 border border-purple-100 rounded">{total4PM.toLocaleString()}<div className="text-xs font-normal text-purple-600">{Math.floor(total4PM / EGGS_PER_CRATE)}c + {total4PM % EGGS_PER_CRATE}p</div></TableCell>
                            {pickColumns.map((c) => {
                              const t = pickTotalsByKey[c.key]
                              return (
                                <TableCell key={c.key} className="text-right font-semibold px-2 py-1.5 text-teal-800 bg-teal-50 border border-teal-100 rounded">{t.toLocaleString()}<div className="text-xs font-normal text-teal-600">{Math.floor(t / EGGS_PER_CRATE)}c + {t % EGGS_PER_CRATE}p</div></TableCell>
                              )
                            })}
                            <TableCell className="text-right font-semibold px-2 py-1.5 text-red-700 bg-red-50 border border-red-100 rounded">{totalBrokens.toLocaleString()}<div className="text-xs font-normal text-red-500">{Math.floor(totalBrokens / EGGS_PER_CRATE)}c + {totalBrokens % EGGS_PER_CRATE}p</div></TableCell>
                            <TableCell className="text-right font-semibold px-2 py-1.5 text-emerald-700">{totalEggs.toLocaleString()}<div className="text-xs font-normal text-slate-500">{totalEggsCrates}c + {totalEggsPieces}p</div></TableCell>
                            {/* Egg% — no meaningful total */}
                            <TableCell></TableCell>
                            <TableCell className="text-right font-semibold px-2 py-1.5">{totalFeed.toFixed(2)}</TableCell>
                            <TableCell className="text-right font-semibold px-2 py-1.5 text-slate-700">{footerTotalBirds.toLocaleString()}</TableCell>
                            <TableCell className="text-right font-semibold px-2 py-1.5 text-red-700">{totalDeaths.toLocaleString()}</TableCell>
                            <TableCell className="text-right font-semibold px-2 py-1.5 text-emerald-700">{footerBirdsLeftDisplay.toLocaleString()}</TableCell>
                            <TableCell></TableCell>
                            <TableCell className="bg-slate-50"></TableCell>
                          </TableRow>
                        )}
                        {/* The boxes figure gets its own row: inside the Total
                            cell it made that column ~180px wide. It spans the
                            columns up to Total and ends under it. */}
                        {filtered.length > 0 && totalEggsBoxes && (
                          <TableRow className="bg-slate-50/60">
                            <TableCell className={cn("px-2 py-1.5 bg-slate-50", isMobile && "sticky-col-date")}></TableCell>
                            <TableCell colSpan={8 + pickColumns.length} className="px-2 py-1.5 text-right text-xs text-slate-500 whitespace-nowrap">
                              Total eggs in boxes: <span className="font-medium text-slate-700">≈ {totalEggsBoxes}</span>
                            </TableCell>
                            <TableCell colSpan={7}></TableCell>
                          </TableRow>
                        )}
                      </TableBody>
                    </Table>
                  </div>
                  )}
                </CardContent>
              </Card>
            )}

            {/* Pagination */}
            {!loading && filtered.length > 0 && (
            <div className="flex flex-col sm:flex-row items-center justify-between gap-4 mt-2">
                <div className="flex items-center gap-4">
                  <span className="text-sm text-slate-600">
                    Showing {startIndex + 1} to {Math.min(endIndex, sortedFiltered.length)} of {sortedFiltered.length} records
                  </span>
                  <Select value={String(itemsPerPage)} onValueChange={(v) => { setItemsPerPage(Number(v)); setCurrentPage(1) }}>
                    <SelectTrigger className="w-[100px] h-8">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="5">5 / page</SelectItem>
                      <SelectItem value="10">10 / page</SelectItem>
                      <SelectItem value="15">15 / page</SelectItem>
                      <SelectItem value="25">25 / page</SelectItem>
                      <SelectItem value="50">50 / page</SelectItem>
                      <SelectItem value="100">100 / page</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <Pagination>
                  <PaginationContent>
                    <PaginationItem>
                      <PaginationPrevious
                        onClick={handlePreviousPage}
                        className={currentPage === 1 ? "pointer-events-none opacity-50" : "cursor-pointer"}
                      />
                    </PaginationItem>
                    {getPageNumbers().map((page, index) => (
                      <PaginationItem key={index}>
                        {page === 'ellipsis' ? (
                          <PaginationEllipsis />
                        ) : (
                          <PaginationLink
                            onClick={() => handlePageChange(page as number)}
                            isActive={currentPage === page}
                            className="cursor-pointer"
                          >
                            {page}
                          </PaginationLink>
                        )}
                      </PaginationItem>
                    ))}
                    <PaginationItem>
                      <PaginationNext
                        onClick={handleNextPage}
                        className={currentPage === totalPages ? "pointer-events-none opacity-50" : "cursor-pointer"}
                      />
                    </PaginationItem>
                  </PaginationContent>
                </Pagination>
              </div>
            )}

            {/* Summary footer to mirror client - hidden on mobile to save space */}
            {!loading && (
              <div className="hidden md:grid grid-cols-1 md:grid-cols-5 gap-2 mt-2">
                <div className="p-2 bg-muted/30 rounded border"><div className="text-xs">Average Egg %:</div><div className="text-lg font-bold text-emerald-700">{(() => { const percents = filtered.map((r: any)=>{const b=Number(r.noOfBirds)||0;const t=Number(r.totalProduction)||0;return b? (t/b)*100:null}).filter(Boolean) as number[]; const v = percents.length? percents.reduce((a,b)=>a+b,0)/percents.length:0; return v.toFixed(1)+'%'; })()}</div></div>
                <div className="p-2 bg-muted/30 rounded border"><div className="text-xs">Avg Total Eggs:</div><div className="text-lg font-bold">{avgEggsPerRecord}</div></div>
                <div className="p-2 bg-muted/30 rounded border">
                  <div className="text-xs">Deaths (active flocks)</div>
                  <div className="text-lg font-bold text-red-600">{totalDeaths.toLocaleString()}</div>
                  <div className="text-[10px] text-slate-500 mt-1">All logs</div>
                  <div className="text-sm font-semibold text-slate-800">{totalDeathsAllRowsFarmWide.toLocaleString()}</div>
                </div>
                <div className="p-2 bg-muted/30 rounded border"><div className="text-xs">Total Eggs:</div><div className="text-lg font-bold">{totalEggs.toLocaleString()}</div></div>
                <div className="p-2 bg-muted/30 rounded border"><div className="text-xs">Total Crates:</div><div className="text-lg font-bold">{Math.floor(totalEggs/EGGS_PER_CRATE).toLocaleString()}</div></div>
              </div>
            )}

          </div>
        </main>
      </div>

      <ProductionRecordModal open={formOpen} onOpenChange={setFormOpen} record={editing} onSaved={load} />

      <DayRecordsDialog
        open={dayOpen}
        onOpenChange={setDayOpen}
        records={records}
        pickColumns={pickColumns}
        flockLabel={resolveFlockLabel}
        batchLabel={resolveBatchLabel}
        canEdit
        onEdit={(r) => { setDayOpen(false); setEditing(r); setFormOpen(true) }}
        onShowInTable={(d) => {
          setDateFrom(d); setDateTo(d); setDraftDateFrom(d); setDraftDateTo(d)
          setDayOpen(false)
        }}
      />

      {/* Delete Confirmation Dialog */}
      <AlertDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Production Record</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete this production record? This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete} disabled={isDeleting} className="bg-red-600 hover:bg-red-700 focus:ring-red-600">
              {isDeleting ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" />Deleting...</> : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}