"use client"

// =============================================================================
// ProductionRecordForm — the ONE production record form.
//
// Before this component there were three implementations of the same form:
//
//   components/production/production-form.tsx   (the list page's modal)
//   app/production-records/new/page.tsx         (full-page add)
//   app/production-records/[id]/page.tsx        (full-page edit)
//
// They had drifted, and not harmlessly. Two live defects the modal carried that
// the full pages had already fixed:
//
//   1. feedKg ignored the Feed Breakdown lines, so feed entered as inventory
//      lines saved as feedKg: 0.
//   2. It wrote a FeedUsage row itself, matching on flock + date. The database
//      triggers on productionrecords already write that row keyed on
//      sourceproductionrecordid; the page-side write was removed as a bug
//      because it overwrote OTHER records' rows for the same day and created
//      rows with no source link. The modal kept doing it.
//
// The full-page behaviour is canonical here, so both defects are fixed for
// every caller by consolidation alone.
//
// The ONLY difference between modal and page is layout: `displayMode` changes
// the container and whether this component renders its own action row. Every
// calculation, validation rule, payload field and side effect is shared.
// =============================================================================

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useEggPackaging } from "@/hooks/use-egg-packaging"
import { boxSize, formatEggQuantity } from "@/lib/poultry/egg-packaging"
import { Label } from "@/components/ui/label"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { AlertTriangle, Bird, CalendarDays, Egg, FileText, Loader2, Pill, Scale, Wheat } from "lucide-react"
import { cn } from "@/lib/utils"
import { getUserContext } from "@/lib/utils/user-context"
import { getFlockSelectEmptyHint } from "@/lib/utils/flock-utils"
import { useBatchFlockSelect, BATCH_ALL } from "@/hooks/use-batch-flock-select"
import { useBirdCounts, birdsText } from "@/hooks/use-bird-counts"
import { usePickSettings } from "@/hooks/use-pick-settings"
import {
  createProductionRecord, updateProductionRecord, getProductionRecord, getProductionRecords, getBirdsOnDate,
  type ProductionRecordInput, type ProductionRecord,
} from "@/lib/api/production-record"
import { getFeedUsages } from "@/lib/api/feed-usage"
import { getFeedUsageCandidates } from "@/lib/api/feed-usage-entries"
import Link from "next/link"
import {
  listPoultryRawMaterialItems, listPoultryRawMaterialPurchases,
  type PoultryRawMaterialItem, type PoultryRawMaterialPurchase,
} from "@/lib/api/poultry-inventory"
import { MedicationLines, computeMedLines, emptyMedLine, buildMedCredit, type MedLineDraft } from "@/components/production/medication-lines"
import { FeedLines, computeFeedLines, emptyFeedLine, buildFeedCredit, type FeedLineDraft } from "@/components/production/feed-lines"
import type { ConsumptionCredit } from "@/lib/utils/raw-material-costing"
import { getBirdsLeftFromRecord, getLatestRecordForFlock } from "@/lib/utils/production-records"
import { PRODUCTION_EGG_GRADE, eggGradeToApi, formatEggGradeLabel, productionEggGrade } from "@/lib/constants/egg-grade"
import { isFinishedFeedCategory } from "@/lib/utils/feed-item-ledger"
import { useToast } from "@/hooks/use-toast"
import { toastFormGuide } from "@/lib/utils/validation-toast"
import { isBroilerFlock } from "@/lib/poultry/flock-type"
import { FormSectionCard, CalcField, NumField, DisposalSplitField, disposedCount, type DisposalMode } from "./production-record-fields"
import {
  EGGS_PER_CRATE, birdsLeft as calcBirdsLeft, cratesEquivalent, effectiveFeedKg as calcEffectiveFeedKg,
  eggsExceedBirdsLeft, flockAge as calcFlockAge, netSellableEggs as calcNetSellable, pickTotal, resolveAge,
  totalCostOfProduction as calcTotalCost, totalLosses as calcTotalLosses,
} from "@/lib/production/production-record-calc"

// Doc §4a: classify a raw-material item as Feed or Medication by its category.
// Feed here means FINISHED feed only. /feed/i also matched "FeedIngredient", so
// maize and soya were offered as something to feed a flock -- they are what
// finished feed is MILLED FROM, and drawing them here bypasses the feed batch
// that turns them into feed. isFinishedFeedCategory is the same test the feed
// formula builder and the feed trackers use.
// 538: supplements and vitamins are given as medication lines too (matches fnpoultry_ismedicationcategory).
const isMedicationCategory = (c?: string | null) => !!c && /(medic|vaccin|drug|supplement|vitamin)/i.test(c)

const FEED_TYPES = [
  "Starter Feed", "Grower Feed", "Layer Feed", "Broiler Feed", "Organic Feed", "Custom Mix",
]

/** Everything the modal chrome needs in order to render its header and footer. */
export interface ProductionRecordFormState {
  dirty: boolean
  saving: boolean
  loading: boolean
  flockName: string | null
  date: string
  summary: {
    totalEggs: number
    totalCrates: number
    totalPieces: number
    /** 393: "20 boxes" on a box farm, else null. Display only. */
    boxesText?: string | null
    brokenEggs: number
    meatyEggs: number
    softEggs: number
    lostEggs: number
    totalLosses: number
    netSellableEggs: number
    deaths: number
    birdsLeft: number
    feedCost: number
    medicationCost: number
    totalCost: number
  }
}

export interface ProductionRecordFormProps {
  mode: "create" | "edit"
  displayMode: "modal" | "page"
  /** Edit mode: the record id to load. */
  recordId?: number
  /** Edit mode: a record already in hand, to skip the fetch. */
  record?: ProductionRecord | null
  /** Pre-selects the flock in create mode (e.g. from a flock page). */
  flockId?: number | null
  /**
   * Create mode: the business date to start on ("yyyy-MM-dd"), e.g. from the
   * dashboard's missing-production list. Falls back to today.
   */
  date?: string | null
  /** DOM id on the <form>, so a sticky footer button can submit it via form=. */
  formId?: string
  /** Modal chrome renders its own actions; page mode renders its own. */
  hideActions?: boolean
  /**
   * Create mode: feed / medication lines to start with instead of blank ones --
   * the step-through catch-up carries the previous day's lines forward. Still
   * fully editable; the stock check runs on them like any typed line.
   */
  initialFeedLines?: FeedLineDraft[] | null
  initialMedLines?: MedLineDraft[] | null
  /** `input` is exactly what was saved, for callers that carry values forward. */
  onSaved?: (recordId: number | null, input?: ProductionRecordInput) => void
  onCancel?: () => void
  /** Lifted so the modal header/footer can show context and a live summary. */
  onStateChange?: (state: ProductionRecordFormState) => void
}

export function ProductionRecordForm({
  mode, displayMode, recordId, record: recordProp, flockId: initialFlockId, date: initialDate,
  formId = "production-record-form", hideActions = false,
  initialFeedLines, initialMedLines,
  onSaved, onCancel, onStateChange,
}: ProductionRecordFormProps) {
  const { toast } = useToast()
  const isEdit = mode === "edit"
  const isModal = displayMode === "modal"

  const { labels: pickLabelText, enableFourthPick, enableFifthPick, enableSixthPick } = usePickSettings()
  // Closed flocks are not offered (338) -- except the one an edited record
  // already belongs to, which is only known once the record has loaded.
  const [keepFlockId, setKeepFlockId] = useState<number | null>(
    isEdit ? ((recordProp as any)?.flockId ?? initialFlockId ?? null) : null,
  )
  const {
    batchOptions, selectedBatchId, setSelectedBatchId,
    allFlocks, flockOptions: flocksForSelect,
    loading: batchFlockLoading, error: batchFlockError,
  } = useBatchFlockSelect({ excludeClosed: true, keepFlockId })
  // Live birds beside each batch and flock in the pickers (bird ledger, "now").
  const birdCounts = useBirdCounts()

  const [saving, setSaving] = useState(false)
  const [loading, setLoading] = useState(isEdit && !recordProp)
  const [error, setError] = useState("")
  const [flocksError, setFlocksError] = useState("")
  const [dirty, setDirty] = useState(false)

  const today = useMemo(() => new Date().toISOString().slice(0, 10), [])

  const [form, setForm] = useState({
    flockId: initialFlockId != null ? String(initialFlockId) : "",
    date: (!isEdit && initialDate) || today,
    morning: "", noon: "", evening: "", fourth: "", fifth: "", sixth: "",
    brokenEggs: "", meatyEggs: "", softEggs: "", lostEggs: "",
    feedKg: "", feedType: "",
    mortality: "", numBirds: "",
    notes: "", medication: "",
    eggGrade: PRODUCTION_EGG_GRADE,
    // 372: Keep = into Broken Eggs / Dead Birds stock; Disposed = gone at once.
    // "" on an edit whose record came back without it (an older API): not sent,
    // so the saved choice is left as it is.
    brokenEggDisposition: "Keep" as "Keep" | "Disposed" | "",
    // 390 / 391: keep all / dispose some / dispose all; *Disposed is the
    // "some" count as typed.
    brokenEggMode: "keep" as DisposalMode,
    brokenEggsDisposed: "",
    mortalityDisposition: "Keep" as "Keep" | "Disposed" | "",
    mortalityMode: "keep" as DisposalMode,
    mortalityDisposed: "",
  })

  // Mark dirty on any user edit. Hydration uses setForm directly so loading a
  // record for edit does not itself count as a change.
  const patch = useCallback((p: Partial<typeof form>) => {
    setDirty(true)
    setForm((prev) => ({ ...prev, ...p }))
  }, [])

  // ---------------------------------------------------------------- feed/med
  const [feedLines, setFeedLines] = useState<FeedLineDraft[]>(() =>
    isEdit ? []
      : initialFeedLines?.length ? initialFeedLines.map((l) => ({ ...l }))
        : [emptyFeedLine()],
  )
  const addFeedLine = () => { setDirty(true); setFeedLines((d) => [...d, emptyFeedLine()]) }
  const removeFeedLine = (idx: number) => { setDirty(true); setFeedLines((d) => d.filter((_, i) => i !== idx)) }
  const changeFeedLine = (idx: number, p: Partial<FeedLineDraft>) => {
    setDirty(true)
    setFeedLines((d) => d.map((row, i) => (i === idx ? { ...row, ...p } : row)))
  }

  const [medLines, setMedLines] = useState<MedLineDraft[]>(() =>
    isEdit ? []
      : initialMedLines?.length ? initialMedLines.map((l) => ({ ...l }))
        : [emptyMedLine(), emptyMedLine()],
  )
  const addMedLine = () => { setDirty(true); setMedLines((d) => [...d, emptyMedLine()]) }
  const removeMedLine = (idx: number) => { setDirty(true); setMedLines((d) => d.filter((_, i) => i !== idx)) }
  const changeMedLine = (idx: number, p: Partial<MedLineDraft>) => {
    setDirty(true)
    setMedLines((d) => d.map((row, i) => (i === idx ? { ...row, ...p } : row)))
  }

  // Credit back this record's own prior consumption so editing doesn't falsely
  // block on stock the record itself is holding.
  const [feedCredit, setFeedCredit] = useState<ConsumptionCredit>({})
  const [medCredit, setMedCredit] = useState<ConsumptionCredit>({})

  const [rawItems, setRawItems] = useState<PoultryRawMaterialItem[]>([])
  const [purchases, setPurchases] = useState<PoultryRawMaterialPurchase[]>([])
  useEffect(() => {
    (async () => {
      try {
        const [items, purch] = await Promise.all([
          listPoultryRawMaterialItems().catch(() => []),
          listPoultryRawMaterialPurchases().catch(() => []),
        ])
        setRawItems(Array.isArray(items) ? items : [])
        setPurchases(Array.isArray(purch) ? purch : [])
      } catch { /* inventory optional */ }
    })()
  }, [])

  // Only finished feed can be PICKED. A record saved before that rule may
  // already reference an ingredient, so any item a line already points at is
  // kept in the list: dropping it would blank the line on edit and hide which
  // stock the record actually drew.
  const referencedFeedIds = useMemo(
    () => new Set(feedLines.map((l) => l.specificFeedUsedId).filter(Boolean)),
    [feedLines],
  )
  const feedItems = useMemo(
    () => rawItems.filter(
      (i) => isFinishedFeedCategory(i.category)
        || referencedFeedIds.has(String(i.poultryRawMaterialItemId)),
    ),
    [rawItems, referencedFeedIds],
  )
  const medItems = useMemo(() => rawItems.filter((i) => isMedicationCategory(i.category)), [rawItems])

  // Client-side preview of the FIFO/LIFO/HIFO batch draw (mirrors the server's
  // spPoultryRawMaterialItem_ConsumeBatches). The server recomputes and persists
  // the authoritative cost at save time — this is just a live preview.
  const feedComputed = useMemo(
    () => computeFeedLines(feedLines, feedItems, purchases, feedCredit),
    [feedLines, feedItems, purchases, feedCredit],
  )
  const medComputed = useMemo(
    () => computeMedLines(medLines, medItems, purchases, medCredit),
    [medLines, medItems, purchases, medCredit],
  )

  const totalFeedCost = feedComputed.totalCost
  const totalMedicationCost = medComputed.totalCost
  const totalCostOfProduction = calcTotalCost(totalFeedCost, totalMedicationCost)

  // The Feed Breakdown is authoritative when it has lines: the same feed must
  // not be entered twice. With lines present the manual box shows their sum and
  // is read-only; with none it behaves as before, which is how most farms still
  // record feed. Every feed raw-material item is measured in kilograms, so
  // summing the line quantities into this field is unit-safe.
  const feedFromLines = feedComputed.totalConsumed > 0
  const effectiveFeedKg = calcEffectiveFeedKg(feedComputed.totalConsumed, form.feedKg)

  // ------------------------------------------------------------ crate entry
  // 393: a box farm also enters whole boxes per pick. A box is just
  // crates-per-box crates, so the stored figures do not change.
  const packaging = useEggPackaging()
  const cpb = boxSize(packaging) ?? 0
  const [picks, setPicks] = useState({
    morningBoxes: 0, morningCrates: 0, morningLoose: 0,
    noonBoxes: 0, noonCrates: 0, noonLoose: 0,
    eveningBoxes: 0, eveningCrates: 0, eveningLoose: 0,
    fourthBoxes: 0, fourthCrates: 0, fourthLoose: 0,
    fifthBoxes: 0, fifthCrates: 0, fifthLoose: 0,
    sixthBoxes: 0, sixthCrates: 0, sixthLoose: 0,
  })
  const setPick = (p: Partial<typeof picks>) => { setDirty(true); setPicks((prev) => ({ ...prev, ...p })) }

  const morningTotal = pickTotal(picks.morningBoxes * cpb + picks.morningCrates, picks.morningLoose)
  const noonTotal = pickTotal(picks.noonBoxes * cpb + picks.noonCrates, picks.noonLoose)
  const eveningTotal = pickTotal(picks.eveningBoxes * cpb + picks.eveningCrates, picks.eveningLoose)
  const fourthTotal = pickTotal(picks.fourthBoxes * cpb + picks.fourthCrates, picks.fourthLoose)
  const fifthTotal = pickTotal(picks.fifthBoxes * cpb + picks.fifthCrates, picks.fifthLoose)
  const sixthTotal = pickTotal(picks.sixthBoxes * cpb + picks.sixthCrates, picks.sixthLoose)

  // Crates/loose drive the stored per-pick egg counts. Guarded on change so
  // hydrating an edit (which sets the totals directly) is not overwritten by a
  // zeroed crate breakdown — the saved record stores eggs, not crates.
  const hydrated = useRef(false)
  useEffect(() => {
    if (isEdit && !hydrated.current) return
    setForm((prev) => ({
      ...prev,
      morning: String(morningTotal), noon: String(noonTotal),
      evening: String(eveningTotal), fourth: String(fourthTotal),
      fifth: String(fifthTotal), sixth: String(sixthTotal),
    }))
  }, [morningTotal, noonTotal, eveningTotal, fourthTotal, fifthTotal, sixthTotal, isEdit])

  const total =
    (parseInt(form.morning) || 0) + (parseInt(form.noon) || 0) +
    (parseInt(form.evening) || 0) + (parseInt(form.fourth) || 0) +
    // A pick the farm has turned off is still summed if a record HOLDS one:
    // hiding the input must not quietly subtract eggs somebody already counted.
    (parseInt(form.fifth) || 0) + (parseInt(form.sixth) || 0)
  const { crates: totalCrates, pieces: totalPieces } = cratesEquivalent(total)
  const boxesText = boxSize(packaging) != null ? formatEggQuantity(total, packaging, "BoxesCratesPieces") : null

  const brokenEggs = parseInt(form.brokenEggs) || 0
  const meatyEggs = parseInt(form.meatyEggs) || 0
  const softEggs = parseInt(form.softEggs) || 0
  const lostEggs = parseInt(form.lostEggs) || 0
  // Migration 198's rule: an egg counts towards stock on hand only if it is not
  // broken, meaty, soft-shelled or lost. Same definition as the Egg Stock
  // Balance report, so the two cannot disagree.
  const totalLosses = calcTotalLosses({ broken: brokenEggs, meaty: meatyEggs, soft: softEggs, lost: lostEggs })
  const netSellableEggs = calcNetSellable(total, totalLosses)

  // Birds left must always equal numBirds - mortality to keep data consistent.
  const numBirdsNum = parseInt(form.numBirds) || 0
  const selectedBatchBirds = selectedBatchId === BATCH_ALL ? undefined : birdCounts.byBatch.get(Number(selectedBatchId))
  const selectedFlockBirds = form.flockId ? birdCounts.byFlock.get(Number(form.flockId)) : undefined
  const mortalityNum = parseInt(form.mortality) || 0
  const birdsLeft = calcBirdsLeft(numBirdsNum, mortalityNum)

  // Advisory only. A hen lays at most one egg a day, so picking more eggs than
  // there are birds left is nearly always a typo — but a pick can cover more
  // than one day, or carry eggs over, so the save goes through either way. Same
  // sentence under the picks and in the toast on save, so the two cannot drift.
  // No bird count yet means nothing to compare against — the eggs are typed
  // before the birds on this form, so comparing early would cry every time.
  const eggsOverBirds = eggsExceedBirdsLeft(total, numBirdsNum > 0 ? birdsLeft : null)
  const eggsOverBirdsMessage = eggsOverBirds
    ? `${total.toLocaleString()} eggs against ${birdsLeft.toLocaleString()} bird${birdsLeft === 1 ? "" : "s"} left — more than one egg per bird. Check the crates and the bird count, or save anyway if that is right.`
    : ""

  // ------------------------------------------------------------------- age
  const [manualAge, setManualAge] = useState(false)
  const [manualWeeks, setManualWeeks] = useState("")
  const [manualDays, setManualDays] = useState("")
  const [manualYears, setManualYears] = useState("")
  const [previousBirdsLeft, setPreviousBirdsLeft] = useState<number | null>(null)
  // 406: birds sold out of the flock since its last record, taken off the
  // opening count. birdsSoldToDate goes back with a new record so the bird
  // position does not take the same birds off twice. Null = not seeded from
  // the server (older API): the last count is carried forward as before.
  const [soldSeed, setSoldSeed] = useState<{ since: number; toDate: number } | null>(null)

  const selectedFlock = useMemo(
    () => allFlocks.find((f) => String(f.flockId) === form.flockId),
    [allFlocks, form.flockId],
  )

  // 399: a broiler flock lays no eggs, so its record has no egg sections.
  // Shown anyway when this record already HAS eggs (a flock retyped later, or
  // eggs typed before switching flock) -- hiding them would hide data that is
  // still about to be saved.
  const hideEggSections = isBroilerFlock(selectedFlock) && total === 0 && totalLosses === 0

  const { ageWeeks, ageDays, ageYears } = useMemo(
    () => calcFlockAge(selectedFlock?.startDate, form.date),
    [selectedFlock, form.date],
  )

  useEffect(() => {
    if (batchFlockLoading) return
    if (batchFlockError) { setFlocksError(batchFlockError); return }
    setFlocksError(flocksForSelect.length === 0 ? getFlockSelectEmptyHint("production") : "")
  }, [batchFlockLoading, batchFlockError, flocksForSelect.length])

  // Picking a flock picks its batch. Also covers a flock that arrives already
  // chosen (?flockId=, an edited record). Only moves the Batch box when the
  // flock's batch is one of the listed batches, so the flock never disappears
  // from its own list; a flock with no batch leaves the Batch box as it is.
  useEffect(() => {
    if (!form.flockId) return
    const flock = allFlocks.find((f) => String(f.flockId) === form.flockId)
    const batchId = flock?.batchId
    if (batchId == null) return
    const value = String(batchId)
    if (value === selectedBatchId) return
    if (!batchOptions.some((b) => b.value === value)) return
    setSelectedBatchId(value)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.flockId, allFlocks, batchOptions])

  // If the user picks a batch and their selected flock isn't in it, clear the
  // flockId so they don't accidentally save against a hidden flock. Applies in
  // edit mode too, now that the flock can be changed there.
  useEffect(() => {
    if (selectedBatchId === BATCH_ALL) return
    if (!form.flockId) return
    if (!flocksForSelect.some((o) => o.value === form.flockId)) {
      setForm((prev) => ({ ...prev, flockId: "" }))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedBatchId, flocksForSelect, isEdit])

  // "Number of birds" is seeded from the flock's last record.
  //
  // The count in the box always belongs to ONE flock, and this ref remembers
  // which. Switching flock (or batch, which switches flock underneath) makes
  // the figure in the box another flock's number, so it is replaced outright —
  // not just filled when empty, which used to leave the old flock's count (and
  // therefore the wrong "Birds left") sitting under the new flock. Hydration
  // sets the ref too, so simply opening an edit is not treated as a switch and
  // the saved figure survives.
  const seededForFlockRef = useRef<string | null>(null)

  useEffect(() => {
    const run = async () => {
      if (!form.flockId || !form.date) { setPreviousBirdsLeft(null); return }
      const flockSwitched = seededForFlockRef.current !== form.flockId
      // Empty box: fill it. Switched flock: overwrite the stale count, and
      // clear it when the new flock has nothing to seed from.
      const applySeed = (value: number | null) => {
        seededForFlockRef.current = form.flockId
        if (flockSwitched) {
          setForm((prev) => ({ ...prev, numBirds: value == null ? "" : String(value) }))
        } else if (!form.numBirds && value != null && value > 0) {
          setForm((prev) => ({ ...prev, numBirds: String(value) }))
        }
      }
      try {
        const { userId, farmId } = getUserContext()
        if (!userId || !farmId) return
        // Fast, sale-aware path: last birds left minus birds sold since.
        const editingIdForSeed = recordId ?? loadedRecord?.id ?? null
        const server = await getBirdsOnDate(farmId, parseInt(form.flockId), form.date, editingIdForSeed)
        if (server) {
          setPreviousBirdsLeft(server.previousBirdsLeft)
          setSoldSeed({ since: server.birdsSoldSince, toDate: server.birdsSoldToDate })
          applySeed(server.birds)
          return
        }
        setSoldSeed(null)
        const res = await getProductionRecords(userId, farmId)
        if (!res.success || !res.data) return
        const flockIdNum = parseInt(form.flockId)
        // Exclude the record being edited, or it reports itself as the flock's
        // previous entry.
        const editingId = recordId ?? loadedRecord?.id
        // Only records BEFORE this entry's date: a back-dated entry (a missed
        // day being caught up) must open with the birds left on the day
        // before it, not with the flock's latest record, which may be days
        // after the gap.
        const pool = res.data.filter((r: any) =>
          (editingId == null || r.id !== editingId) &&
          String(r.date ?? r.Date ?? "").slice(0, 10) < form.date)
        const mostRecent = getLatestRecordForFlock(pool, flockIdNum)
        if (mostRecent) {
          const lastBirdsLeft = getBirdsLeftFromRecord(mostRecent)
          setPreviousBirdsLeft(lastBirdsLeft)
          applySeed(lastBirdsLeft)
        } else {
          const flock = allFlocks.find((f) => f.flockId === flockIdNum)
          if (flock) {
            setPreviousBirdsLeft(flock.quantity || 0)
            applySeed(flock.quantity || 0)
          } else {
            setPreviousBirdsLeft(null)
            applySeed(null)
          }
        }
      } catch {
        setPreviousBirdsLeft(null)
      }
    }
    void run()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.flockId, form.date, allFlocks, isEdit])

  // -------------------------------------------------------------- hydration
  const [loadedRecord, setLoadedRecord] = useState<ProductionRecord | null>(recordProp ?? null)

  const hydrate = useCallback(async (rec: ProductionRecord) => {
    const r0 = rec as any
    const dateStr = new Date(rec.date).toISOString().split("T")[0]
    setLoadedRecord(rec)
    // The saved bird count belongs to the record's own flock — mark it seeded
    // so the seeding effect leaves it alone until the user changes flock.
    seededForFlockRef.current = r0.flockId != null ? String(r0.flockId) : ""
    setKeepFlockId(r0.flockId ?? null)
    setForm({
      flockId: r0.flockId != null ? String(r0.flockId) : "",
      date: dateStr,
      morning: String(rec.production9AM ?? 0),
      noon: String(rec.production12PM ?? 0),
      evening: String(rec.production4PM ?? 0),
      fourth: String(r0.production4thPick ?? 0),
      fifth: String(r0.production5thPick ?? 0),
      sixth: String(r0.production6thPick ?? 0),
      brokenEggs: String(r0.brokenEggs ?? 0),
      meatyEggs: r0.meatyEggs == null ? "" : String(r0.meatyEggs),
      softEggs: r0.softEggs == null ? "" : String(r0.softEggs),
      lostEggs: r0.lostEggs == null ? "" : String(r0.lostEggs),
      feedKg: String(rec.feedKg ?? ""),
      feedType: "",
      mortality: String(rec.mortality ?? ""),
      numBirds: String(rec.noOfBirds ?? ""),
      notes: r0.notes ?? "",
      medication: rec.medication ?? "",
      eggGrade: productionEggGrade(r0.eggGrade),
      brokenEggDisposition: r0.brokenEggDisposition === "Disposed" ? "Disposed" : r0.brokenEggDisposition === "Keep" ? "Keep" : "",
      ...((m) => ({ brokenEggMode: m.mode, brokenEggsDisposed: m.disposed }))(
        disposalModeFrom(r0.brokenEggs ?? 0, r0.brokenEggsDisposed, r0.brokenEggDisposition)),
      mortalityDisposition: r0.mortalityDisposition === "Disposed" ? "Disposed" : r0.mortalityDisposition === "Keep" ? "Keep" : "",
      ...((m) => ({ mortalityMode: m.mode, mortalityDisposed: m.disposed }))(
        disposalModeFrom(rec.mortality ?? 0, r0.mortalityDisposed, r0.mortalityDisposition)),
    })

    // Crate boxes reflect the stored egg counts so the breakdown is editable:
    // whole boxes first on a box farm, then crates, then pieces.
    const splitPick = (k: string, eggs: number) => {
      const perBox = cpb * EGGS_PER_CRATE
      const b = perBox > 0 ? Math.floor(eggs / perBox) : 0
      const rest = eggs - b * perBox
      return { [`${k}Boxes`]: b, [`${k}Crates`]: Math.floor(rest / EGGS_PER_CRATE), [`${k}Loose`]: rest % EGGS_PER_CRATE }
    }
    setPicks((prev) => ({
      ...prev,
      ...splitPick("morning", rec.production9AM ?? 0),
      ...splitPick("noon", rec.production12PM ?? 0),
      ...splitPick("evening", rec.production4PM ?? 0),
      ...splitPick("fourth", r0.production4thPick ?? 0),
      ...splitPick("fifth", r0.production5thPick ?? 0),
      ...splitPick("sixth", r0.production6thPick ?? 0),
    }))

    // Credit = what this record already consumed, so the edit preview reverses
    // it the way the server will on save. Fall back to the legacy single
    // feed/medication column for records saved before 147/148.
    const feedsForCredit = Array.isArray(r0.feeds) && r0.feeds.length > 0
      ? r0.feeds
      : r0.specificFeedUsedId != null
        ? [{ specificFeedUsedId: r0.specificFeedUsedId, totalFeedConsumed: r0.totalFeedConsumed, feedUnitCost: r0.feedUnitCost }]
        : []
    const medsForCredit = Array.isArray(r0.medications) && r0.medications.length > 0
      ? r0.medications
      : r0.specificMedicationUsedId != null
        ? [{ specificMedicationUsedId: r0.specificMedicationUsedId, totalMedicationConsumed: r0.totalMedicationConsumed, medicationUnitCost: r0.medicationUnitCost }]
        : []
    setFeedCredit(buildFeedCredit(feedsForCredit))
    setMedCredit(buildMedCredit(medsForCredit))

    const feedRows = r0.feeds as { specificFeedUsedId?: number | null; totalFeedConsumed?: number | null }[] | undefined
    if (Array.isArray(feedRows) && feedRows.length > 0) {
      setFeedLines(feedRows.map((f) => ({
        specificFeedUsedId: f.specificFeedUsedId == null ? "" : String(f.specificFeedUsedId),
        totalFeedConsumed: f.totalFeedConsumed == null ? "" : String(f.totalFeedConsumed),
      })))
    } else if (r0.specificFeedUsedId != null) {
      setFeedLines([{
        specificFeedUsedId: String(r0.specificFeedUsedId),
        totalFeedConsumed: r0.totalFeedConsumed == null ? "" : String(r0.totalFeedConsumed),
      }])
    } else {
      setFeedLines([])
    }

    const medRows = r0.medications as { specificMedicationUsedId?: number | null; totalMedicationConsumed?: number | null }[] | undefined
    if (Array.isArray(medRows) && medRows.length > 0) {
      setMedLines(medRows.map((m) => ({
        specificMedicationUsedId: m.specificMedicationUsedId == null ? "" : String(m.specificMedicationUsedId),
        totalMedicationConsumed: m.totalMedicationConsumed == null ? "" : String(m.totalMedicationConsumed),
      })))
    } else if (r0.specificMedicationUsedId != null) {
      setMedLines([{
        specificMedicationUsedId: String(r0.specificMedicationUsedId),
        totalMedicationConsumed: r0.totalMedicationConsumed == null ? "" : String(r0.totalMedicationConsumed),
      }])
    } else {
      setMedLines([])
    }

    // Feed Type isn't stored on the production record — pull it from the
    // matching FeedUsage row (same flock + date) so it can be shown.
    if (r0.flockId) {
      try {
        const { userId, farmId } = getUserContext()
        const fuRes = await getFeedUsages(userId, farmId)
        if (fuRes.success && fuRes.data) {
          const match = (fuRes.data as any[]).find(
            (fu) => fu.flockId === r0.flockId && new Date(fu.usageDate).toISOString().split("T")[0] === dateStr,
          )
          if (match?.feedType) setForm((p) => ({ ...p, feedType: match.feedType }))
        }
      } catch { /* feed usage optional */ }
    }

    hydrated.current = true
    setDirty(false)
  }, [])

  useEffect(() => {
    if (!isEdit) { hydrated.current = true; return }
    // ALWAYS re-fetch by id, even when a record was handed in. The list payload
    // is not guaranteed to carry the feeds / medications line arrays, and
    // hydrating from a record without them would show an empty Feed Breakdown
    // and then SAVE that emptiness over the real lines. The single-record
    // endpoint is the one the full-page edit has always used.
    const id = recordId ?? recordProp?.id
    if (id == null) return
    ;(async () => {
      setLoading(true)
      try {
        const { userId, farmId } = getUserContext()
        const res = await getProductionRecord(id, userId, farmId)
        if (res.success && res.data) await hydrate(res.data)
        else setError(res.message || "Could not load this production record.")
      } catch (e: any) {
        setError(e?.message || "Could not load this production record.")
      } finally {
        setLoading(false)
      }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEdit, recordId, recordProp])

  // ------------------------------------------------------------ lift state
  const summary = useMemo(() => ({
    totalEggs: total, totalCrates, totalPieces, boxesText,
    brokenEggs, meatyEggs, softEggs, lostEggs,
    totalLosses, netSellableEggs,
    deaths: mortalityNum, birdsLeft,
    feedCost: totalFeedCost, medicationCost: totalMedicationCost, totalCost: totalCostOfProduction,
  }), [total, totalCrates, totalPieces, boxesText, brokenEggs, meatyEggs, softEggs, lostEggs,
       totalLosses, netSellableEggs, mortalityNum, birdsLeft,
       totalFeedCost, totalMedicationCost, totalCostOfProduction])

  // True once the user has moved an existing record to a different flock —
  // drives the warning under the picker.
  const originalFlockId = loadedRecord ? (loadedRecord as any).flockId ?? null : null
  const flockChanged =
    isEdit && originalFlockId != null && form.flockId !== "" &&
    parseInt(form.flockId) !== Number(originalFlockId)

  const flockName = selectedFlock?.name
    ?? (loadedRecord ? (loadedRecord as any).flockName ?? null : null)
    ?? null

  useEffect(() => {
    onStateChange?.({ dirty, saving, loading, flockName, date: form.date, summary })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dirty, saving, loading, flockName, form.date, summary])

  // ---------------------------------------------------------------- submit
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    try {
      setSaving(true)
      setError("")
      const { userId, farmId } = getUserContext()
      if (!userId || !farmId) throw new Error("Missing user/farm context")

      const numBirds = parseInt(form.numBirds) || 0
      const mortality = parseInt(form.mortality) || 0
      // Always numBirds - mortality, to keep noOfBirds and noOfBirdsLeft consistent.
      const calculatedLeft = numBirds - mortality

      if (mortality > numBirds) {
        const msg = `Deaths (${mortality}) cannot be greater than number of birds (${numBirds})`
        setError(msg); toastFormGuide(toast, msg, "Double-check numbers"); setSaving(false); return
      }
      if (calculatedLeft < 0) {
        const msg = "Birds left cannot be negative. Check your deaths and number of birds."
        setError(msg); toastFormGuide(toast, msg, "Double-check numbers"); setSaving(false); return
      }
      // The box clamps as you type, but the picks can be lowered afterwards.
      const broken = parseInt(form.brokenEggs) || 0
      if (broken > total) {
        const msg = `Broken eggs (${broken.toLocaleString()}) cannot be more than the eggs picked (${total.toLocaleString()}).`
        setError(msg); toastFormGuide(toast, msg, "Double-check numbers"); setSaving(false); return
      }
      if (!form.flockId) {
        const msg = "Choose which flock this production entry is for."
        setError(msg); toastFormGuide(toast, msg); setSaving(false); return
      }
      if (feedComputed.firstShortfall) {
        const s = feedComputed.firstShortfall
        const msg = `Not enough purchased stock tracked for "${s.item?.itemName ?? "this feed"}" to cover ${s.qty} — record a new purchase first.`
        setError(msg); toastFormGuide(toast, msg); setSaving(false); return
      }
      if (medComputed.firstShortfall) {
        const s = medComputed.firstShortfall
        const msg = `Not enough purchased stock tracked for "${s.item?.itemName ?? "this medication"}" to cover ${s.qty} — record a new purchase first.`
        setError(msg); toastFormGuide(toast, msg); setSaving(false); return
      }

      const { ageInDays: resolvedDays, ageInWeeks: resolvedWeeks } = resolveAge(
        manualAge,
        { weeks: manualWeeks, days: manualDays, years: manualYears },
        { ageWeeks, ageDays },
      )

      const input: ProductionRecordInput = {
        farmId, userId, createdBy: userId, updatedBy: userId,
        ageInWeeks: resolvedWeeks,
        ageInDays: resolvedDays,
        date: form.date,
        noOfBirds: numBirds,
        mortality,
        noOfBirdsLeft: calculatedLeft,
        feedKg: effectiveFeedKg,
        medication: form.medication || "None",
        notes: form.notes || null,
        production9AM: parseInt(form.morning) || 0,
        production12PM: parseInt(form.noon) || 0,
        production4PM: parseInt(form.evening) || 0,
        production4thPick: parseInt(form.fourth) || 0,
        production5thPick: parseInt(form.fifth) || 0,
        production6thPick: parseInt(form.sixth) || 0,
        brokenEggs: parseInt(form.brokenEggs) || 0,
        ...((p) => ({ brokenEggsDisposed: p.disposed, brokenEggDisposition: p.disposition }))(
          disposalPayload(form.brokenEggMode, form.brokenEggsDisposed, form.brokenEggDisposition, parseInt(form.brokenEggs) || 0)),
        ...((p) => ({ mortalityDisposed: p.disposed, mortalityDisposition: p.disposition }))(
          disposalPayload(form.mortalityMode, form.mortalityDisposed, form.mortalityDisposition, parseInt(form.mortality) || 0)),
        meatyEggs: form.meatyEggs === "" ? null : parseInt(form.meatyEggs) || 0,
        softEggs: form.softEggs === "" ? null : parseInt(form.softEggs) || 0,
        lostEggs: form.lostEggs === "" ? null : parseInt(form.lostEggs) || 0,
        totalProduction: total,
        flockId: form.flockId ? parseInt(form.flockId) : null,
        // 406: only on a new record whose count was opened by the server.
        birdsSoldReflected: !isEdit && soldSeed ? soldSeed.toDate : null,
        eggGrade: eggGradeToApi(form.eggGrade),
        // Migrations 147/148: the line arrays drive the aggregate columns
        // server-side, so the single-feed / single-medication fields stay null.
        specificFeedUsedId: null, specificFeedUsedName: null, feedUnitCost: null,
        totalFeedConsumed: null, totalFeedCost: null,
        feeds: feedComputed.feeds,
        specificMedicationUsedId: null, specificMedicationUsedName: null, medicationUnitCost: null,
        totalMedicationConsumed: null, totalMedicationCost: null,
        medications: medComputed.medications,
        totalCostOfProduction: Number(totalCostOfProduction.toFixed(2)),
        // 389: saving a feed-only record from this form makes it production.
        markRecorded: isEdit && loadedRecord?.sourceType === "FeedUsage",
      }

      let savedId: number | null = null
      if (isEdit) {
        const id = recordId ?? loadedRecord?.id
        if (id == null) throw new Error("Missing record id")
        const res = await updateProductionRecord(id, input)
        if (!res.success) throw new Error(res.message || "Failed to save record")
        savedId = id
      } else {
        const res = await createProductionRecord(input)
        if (!res.success) throw new Error(res.message || "Failed to save record")
        savedId = ((res as any).data as any)?.id ?? null
      }

      // FeedUsage is written by the database triggers on productionrecords
      // (trg_productionrecord_insertfeedusage / _update / _delete), keyed on
      // sourceproductionrecordid. Writing it from here as well — matching on
      // flock + date — overwrote other records' rows for the same day and
      // created rows with no source link. The trigger is the writer.

      // More eggs than birds is allowed, so it never blocked the save — but it
      // is said once more here, after the fact, so an entry that went in on a
      // typo does not pass silently.
      if (eggsOverBirds) {
        toast({ title: "Saved — check the egg count", description: eggsOverBirdsMessage, variant: "warning" })
      }

      setDirty(false)
      onSaved?.(savedId, input)
    } catch (err: any) {
      setError(err?.message || "Failed to save")
    } finally {
      setSaving(false)
    }
  }

  // 389: Feed Usage may already have made a feed-only record for this flock-day.
  // A new record for it completes that record on the server (its feed is kept),
  // so say so here -- otherwise the same feed could be typed in twice.
  const [feedOnlyHere, setFeedOnlyHere] = useState<{ recordId: number; feedLines: string | null } | null>(null)
  useEffect(() => {
    if (isEdit || !form.flockId || !form.date) { setFeedOnlyHere(null); return }
    let live = true
    getFeedUsageCandidates(form.date)
      .then((cands) => {
        const c = cands.find((x) => String(x.flockId) === form.flockId)
        if (live) setFeedOnlyHere(c?.recordStatus === "FeedOnly" && c.productionRecordId ? { recordId: c.productionRecordId, feedLines: c.feedLines } : null)
      })
      .catch(() => { if (live) setFeedOnlyHere(null) })
    return () => { live = false }
  }, [isEdit, form.flockId, form.date])

  // ---------------------------------------------------------------- render
  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-16 text-slate-500">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading production record…
      </div>
    )
  }

  const pickRows = [
    { key: "morning", label: pickLabelText.first, boxes: picks.morningBoxes, setB: (v: number | string) => setPick({ morningBoxes: Number(v) || 0 }), crates: picks.morningCrates, loose: picks.morningLoose,
      setC: (v: number | string) => setPick({ morningCrates: Number(v) || 0 }), setL: (v: number | string) => setPick({ morningLoose: Number(v) || 0 }), total: morningTotal },
    { key: "noon", label: pickLabelText.second, boxes: picks.noonBoxes, setB: (v: number | string) => setPick({ noonBoxes: Number(v) || 0 }), crates: picks.noonCrates, loose: picks.noonLoose,
      setC: (v: number | string) => setPick({ noonCrates: Number(v) || 0 }), setL: (v: number | string) => setPick({ noonLoose: Number(v) || 0 }), total: noonTotal },
    { key: "evening", label: pickLabelText.third, boxes: picks.eveningBoxes, setB: (v: number | string) => setPick({ eveningBoxes: Number(v) || 0 }), crates: picks.eveningCrates, loose: picks.eveningLoose,
      setC: (v: number | string) => setPick({ eveningCrates: Number(v) || 0 }), setL: (v: number | string) => setPick({ eveningLoose: Number(v) || 0 }), total: eveningTotal },
    // Each later pick is shown when the farm has enabled it (Business office →
    // Egg pick settings) OR when this record already carries eggs for it —
    // otherwise turning a pick off would hide eggs that are still in the total
    // and still in the ledger, with no way to correct them.
    ...(enableFourthPick || fourthTotal > 0
      ? [{ key: "fourth", label: pickLabelText.fourth, boxes: picks.fourthBoxes, setB: (v: number | string) => setPick({ fourthBoxes: Number(v) || 0 }), crates: picks.fourthCrates, loose: picks.fourthLoose,
           setC: (v: number | string) => setPick({ fourthCrates: Number(v) || 0 }), setL: (v: number | string) => setPick({ fourthLoose: Number(v) || 0 }), total: fourthTotal }]
      : []),
    ...(enableFifthPick || fifthTotal > 0
      ? [{ key: "fifth", label: pickLabelText.fifth, boxes: picks.fifthBoxes, setB: (v: number | string) => setPick({ fifthBoxes: Number(v) || 0 }), crates: picks.fifthCrates, loose: picks.fifthLoose,
           setC: (v: number | string) => setPick({ fifthCrates: Number(v) || 0 }), setL: (v: number | string) => setPick({ fifthLoose: Number(v) || 0 }), total: fifthTotal }]
      : []),
    ...(enableSixthPick || sixthTotal > 0
      ? [{ key: "sixth", label: pickLabelText.sixth, boxes: picks.sixthBoxes, setB: (v: number | string) => setPick({ sixthBoxes: Number(v) || 0 }), crates: picks.sixthCrates, loose: picks.sixthLoose,
           setC: (v: number | string) => setPick({ sixthCrates: Number(v) || 0 }), setL: (v: number | string) => setPick({ sixthLoose: Number(v) || 0 }), total: sixthTotal }]
      : []),
  ]

  return (
    <form id={formId} onSubmit={handleSubmit} className={cn("space-y-4", isModal ? "" : "mx-auto w-full max-w-[110rem]")}>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {flocksError && !error && (
        <Alert>
          <AlertDescription>{flocksError}</AlertDescription>
        </Alert>
      )}

      {isEdit && loadedRecord?.sourceType === "FeedUsage" && (
        <Alert className="border-amber-200 bg-amber-50">
          <AlertDescription className="text-amber-900">
            Feed was recorded for this day from Feed Usage, but production has not been filled in yet. Fill in the eggs, birds and deaths, then save. The day counts as recorded once you save.
          </AlertDescription>
        </Alert>
      )}
      {feedOnlyHere && (
        <Alert className="border-amber-200 bg-amber-50">
          <AlertDescription className="text-amber-900">
            Feed is already recorded for this flock on this day{feedOnlyHere.feedLines ? ` (${feedOnlyHere.feedLines})` : ""}. It is kept, and any feed you add below is added to it. Do not enter it again.{" "}
            <Link href={`/production-records/${feedOnlyHere.recordId}`} className="font-medium underline">Open that record instead</Link>
          </AlertDescription>
        </Alert>
      )}

      {/* ------------------------------------------------ Flock & Date */}
      <FormSectionCard title="Flock & Date" description="Which flock this record is for, and the day it covers." accent="sky" icon={CalendarDays}>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1.5">
            <Label>Batch</Label>
            <Select value={selectedBatchId} onValueChange={setSelectedBatchId}>
              <SelectTrigger className="w-full"><SelectValue placeholder="All batches" /></SelectTrigger>
              <SelectContent>
                {batchOptions.map((b) => {
                  const n = b.value === BATCH_ALL ? undefined : birdCounts.byBatch.get(Number(b.value))
                  return (
                    <SelectItem key={b.value} value={b.value}>
                      {b.label}
                      {n && <span className="ml-1.5 text-slate-500">· {birdsText(n.total)}</span>}
                    </SelectItem>
                  )
                })}
              </SelectContent>
            </Select>
            {selectedBatchBirds && (
              <p className="text-xs text-slate-500">
                {birdsText(selectedBatchBirds.total)} now
                {selectedBatchBirds.unplaced > 0 && ` (${selectedBatchBirds.unplaced.toLocaleString()} not placed in a flock)`}
              </p>
            )}
          </div>
          <div className="space-y-1.5">
            <Label>Flock <span className="text-red-500">*</span></Label>
            <Select
              value={form.flockId}
              onValueChange={(v) => patch({ flockId: v })}
              disabled={batchFlockLoading}
            >
              <SelectTrigger className="w-full"><SelectValue placeholder="Select a flock" /></SelectTrigger>
              <SelectContent>
                {flocksForSelect.map((o) => {
                  const n = birdCounts.byFlock.get(Number(o.value))
                  return (
                    <SelectItem key={o.value} value={o.value}>
                      {o.label}
                      {n != null && <span className="ml-1.5 text-slate-500">· {birdsText(n)}</span>}
                    </SelectItem>
                  )
                })}
              </SelectContent>
            </Select>
            {selectedFlockBirds != null && (
              <p className="text-xs text-slate-500">{birdsText(selectedFlockBirds)} in this flock now</p>
            )}
            {isEdit && flockChanged && (
              <p className="text-xs text-amber-700">
                Moving this record to a different flock. Its eggs, deaths and feed/medication
                usage move with it — check the bird numbers below still make sense.
              </p>
            )}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pr-date">Date <span className="text-red-500">*</span></Label>
            <Input id="pr-date" type="date" value={form.date} onChange={(e) => patch({ date: e.target.value })} required />
          </div>
          {!hideEggSections && <div className="space-y-1.5">
            <Label>Egg grade</Label>
            {/* Automatic since egg sorting: the day's collection is mixed
                sizes; sizes are recorded in Egg Sorting. An
                older record keeps the grade it was saved with. */}
            <div className="flex h-9 items-center rounded-md border border-slate-200 bg-slate-50 px-3 text-sm text-slate-700">
              {formatEggGradeLabel(eggGradeToApi(form.eggGrade))}
            </div>
            <p className="text-xs text-slate-500">
              {form.eggGrade === PRODUCTION_EGG_GRADE
                ? "Set automatically. Sizes are recorded when the eggs are sorted."
                : "Recorded before egg sorting; kept as it was."}
            </p>
          </div>}
        </div>
      </FormSectionCard>

      {/* --------------------------------------------- Egg Production */}
      {!hideEggSections && <>
      <FormSectionCard
        title="Egg Production"
        description={`Total = ${cpb ? `boxes × ${cpb} crates + ` : ""}crates × ${EGGS_PER_CRATE} + pieces`}
        badge={`${total.toLocaleString()} eggs`}
        accent="amber"
        icon={Egg}
      >
        {/* Two picks per line from lg up (1st + 2nd, then 3rd + 4th); one per
            line below that. The field columns are capped rather than fixed so a
            half-width card shrinks them instead of overflowing. */}
        <div className="grid grid-cols-1 gap-x-4 gap-y-3 lg:grid-cols-2">
          {pickRows.map((p) => (
            // The pick name sits above its card; the card holds only the
            // numbers, in equal columns.
            <div key={p.key} className="space-y-1">
              <div className="px-0.5 text-xs font-semibold text-slate-700">{p.label}</div>
              <div className={`grid items-end gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 ${cpb ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-3"}`}>
                {cpb > 0 && <NumField label="Boxes" value={p.boxes} onChange={p.setB} />}
                <NumField label="Crates" value={p.crates} onChange={p.setC} />
                <NumField label="Pieces" value={p.loose} onChange={p.setL} max={EGGS_PER_CRATE - 1} />
                <CalcField label="Total eggs" value={p.total.toLocaleString()} />
              </div>
            </div>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-1 rounded-md border border-amber-200 bg-amber-100/70 px-3 py-2 text-sm">
          <span className="text-slate-500">Total picked eggs <b className="ml-1 text-slate-900 tabular-nums">{total.toLocaleString()}</b></span>
          <span className="text-slate-500">
            Crates equivalent
            <b className="ml-1 text-slate-900 tabular-nums">
              {totalCrates} crate{totalCrates === 1 ? "" : "s"}{totalPieces > 0 ? ` + ${totalPieces} pcs` : ""}
            </b>
          </span>
          {/* 393: a box farm also sees boxes. Display only -- production is
              still recorded in eggs, and no figure here changes. */}
          {boxesText && (
            <span className="text-slate-500">
              Boxes equivalent <b className="ml-1 text-slate-900 tabular-nums">{boxesText}</b>
            </span>
          )}
        </div>
        {eggsOverBirds && (
          <div className="mt-2 flex items-start gap-2 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{eggsOverBirdsMessage}</span>
          </div>
        )}
      </FormSectionCard>

      {/* ------------------------------------------ Egg Losses/Quality */}
      <FormSectionCard
        title="Egg Losses / Quality"
        description="Eggs that cannot be sold. Net sellable = total picked − these."
        badge={totalLosses > 0 ? `${totalLosses.toLocaleString()} lost` : undefined}
        accent="rose"
        icon={AlertTriangle}
      >
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <NumField label="Broken eggs" value={form.brokenEggs} onChange={(v) => patch({ brokenEggs: String(v) })} text max={total} />
          <NumField label="Meaty eggs" value={form.meatyEggs} onChange={(v) => patch({ meatyEggs: String(v) })} text />
          <NumField label="Soft eggs" value={form.softEggs} onChange={(v) => patch({ softEggs: String(v) })} text />
          <NumField label="Lost eggs" value={form.lostEggs} onChange={(v) => patch({ lostEggs: String(v) })} text />
          <CalcField label="Net sellable" value={netSellableEggs.toLocaleString()} tone="good" />
        </div>
        <div className="mt-3">
          <DisposalSplitField
            label="Broken Egg Stock allocation"
            noun={["broken egg", "broken eggs"]}
            stockName="Broken Egg stock"
            count={brokenEggs}
            mode={form.brokenEggMode}
            disposed={form.brokenEggsDisposed}
            onChange={(p) => patch({
              // Any choice here is a choice: lifts the "" (not loaded) marker.
              ...(form.brokenEggDisposition === "" ? { brokenEggDisposition: "Keep" as const } : {}),
              ...(p.mode ? { brokenEggMode: p.mode } : {}),
              ...(p.disposed !== undefined ? { brokenEggsDisposed: p.disposed } : {}),
            })}
          />
        </div>
      </FormSectionCard>
      </>}

      {/* --------------------------------------------- Birds & Age */}
      <FormSectionCard
        title="Birds & Age"
        description={previousBirdsLeft != null
          ? (soldSeed && soldSeed.since > 0
              ? `Last recorded birds left: ${previousBirdsLeft.toLocaleString()} · ${soldSeed.since.toLocaleString()} sold since, so this record opens with ${Math.max(previousBirdsLeft - soldSeed.since, 0).toLocaleString()}`
              : `Last recorded birds left for this flock: ${previousBirdsLeft.toLocaleString()}`)
          : undefined}
        accent="emerald"
        icon={Bird}
      >
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <NumField label="Number of birds" value={form.numBirds} onChange={(v) => patch({ numBirds: String(v) })} text />
          <NumField label="Deaths" value={form.mortality} onChange={(v) => patch({ mortality: String(v) })} text />
          <CalcField label="Birds left" value={birdsLeft.toLocaleString()} tone={birdsLeft < 0 ? "bad" : undefined} />
          {manualAge ? (
            <>
              <NumField label="Age (weeks)" value={manualWeeks} onChange={(v) => { setDirty(true); setManualWeeks(String(v)) }} text />
              <NumField label="Age (days)" value={manualDays} onChange={(v) => { setDirty(true); setManualDays(String(v)) }} text />
              <NumField label="Age (years)" value={manualYears} onChange={(v) => { setDirty(true); setManualYears(String(v)) }} text />
            </>
          ) : (
            <>
              <CalcField label="Age (weeks)" value={String(ageWeeks)} />
              <CalcField label="Age (days)" value={String(ageDays)} />
              <CalcField label="Age (years)" value={String(ageYears)} />
            </>
          )}
        </div>
        <div className="mt-3">
          <DisposalSplitField
            label="Dead Bird Stock allocation"
            noun={["dead bird", "dead birds"]}
            stockName="Dead Bird stock"
            count={mortalityNum}
            mode={form.mortalityMode}
            disposed={form.mortalityDisposed}
            onChange={(p) => patch({
              // Any choice here is a choice: lifts the "" (not loaded) marker.
              ...(form.mortalityDisposition === "" ? { mortalityDisposition: "Keep" as const } : {}),
              ...(p.mode ? { mortalityMode: p.mode } : {}),
              ...(p.disposed !== undefined ? { mortalityDisposed: p.disposed } : {}),
            })}
          />
        </div>
        <label className="mt-3 flex items-center gap-2 text-sm text-slate-600">
          <input
            type="checkbox"
            checked={manualAge}
            onChange={(e) => { setDirty(true); setManualAge(e.target.checked) }}
            className="h-4 w-4 rounded border-slate-300"
          />
          Enter age manually
          <span className="text-xs text-slate-400">
            (otherwise calculated from the flock&apos;s start date)
          </span>
        </label>
      </FormSectionCard>

      {/* ------------------------------------------------------ Feed */}
      <FormSectionCard
        title="Feed"
        description="Draw feed from inventory as lines, or record a plain quantity."
        badge={totalFeedCost > 0 ? `Cost ${totalFeedCost.toFixed(2)}` : undefined}
        accent="orange"
        icon={Wheat}
      >
        <div className="grid grid-cols-12 gap-3">
          <FeedLines
            lines={feedLines}
            rows={feedComputed.rows}
            feedItems={feedItems}
            stockByItemId={feedComputed.pendingStockByItemId}
            onAdd={addFeedLine}
            onRemove={removeFeedLine}
            onChange={changeFeedLine}
          />
        </div>
        <div className="mt-3 grid grid-cols-1 gap-3 border-t pt-3 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label>Feed type</Label>
            <Select value={form.feedType || "none"} onValueChange={(v) => patch({ feedType: v === "none" ? "" : v })}>
              <SelectTrigger className="w-full"><SelectValue placeholder="Select feed type" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">None</SelectItem>
                {FEED_TYPES.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          {/* Always derived, never typed — the Feed Breakdown lines are the only
              way to record feed. It shows `effectiveFeedKg`, which is precisely
              what gets saved, so an older record that still carries a manual
              figure displays that figure rather than a misleading 0. */}
          <div className="space-y-1.5">
            <CalcField label="Total feed (kg)" value={effectiveFeedKg.toLocaleString(undefined, { maximumFractionDigits: 2 })} />
            <p className="text-xs text-slate-500">
              {feedFromLines
                ? "Summed from the feed lines above, so it isn't counted twice."
                : effectiveFeedKg > 0
                  ? "Carried over from this record's saved figure. Add a feed line above to change it."
                  : "Add a feed line above to record feed."}
            </p>
          </div>
          <CalcField label="Total feed cost" value={totalFeedCost.toFixed(2)} />
        </div>
      </FormSectionCard>

      {/* ------------------------------------------------ Medication */}
      <FormSectionCard
        title="Medication"
        description="Medication drawn from inventory for this flock on this day."
        badge={totalMedicationCost > 0 ? `Cost ${totalMedicationCost.toFixed(2)}` : undefined}
        accent="violet"
        icon={Pill}
      >
        <div className="grid grid-cols-12 gap-3">
          <MedicationLines
            lines={medLines}
            rows={medComputed.rows}
            medItems={medItems}
            stockByItemId={medComputed.pendingStockByItemId}
            onAdd={addMedLine}
            onRemove={removeMedLine}
            onChange={changeMedLine}
          />
        </div>
        <div className="mt-3 grid grid-cols-1 gap-3 border-t pt-3 sm:grid-cols-4">
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="pr-medication">Medication notes</Label>
            <Input
              id="pr-medication" value={form.medication}
              onChange={(e) => patch({ medication: e.target.value })}
              placeholder="e.g. Newcastle vaccine"
            />
          </div>
          {/* Summed straight from the medication lines. Unlike feed — which is
              kilograms throughout — medication items carry their own units, so
              this is a count of quantity entered, not a single-unit measure. */}
          <CalcField label="Total medication consumed" value={medComputed.totalConsumed.toLocaleString(undefined, { maximumFractionDigits: 2 })} />
          <CalcField label="Total medication cost" value={totalMedicationCost.toFixed(2)} />
        </div>
      </FormSectionCard>

      {/* ----------------------------------------------------- Notes */}
      <FormSectionCard title="Notes" description="Anything worth remembering about this day." accent="slate" icon={FileText}>
        <Textarea
          value={form.notes}
          onChange={(e) => patch({ notes: e.target.value })}
          rows={3}
          placeholder="Optional"
        />
      </FormSectionCard>

      {/* --------------------------------------------------- Summary */}
      <FormSectionCard title="Summary" description="Check these before saving." accent="indigo" icon={Scale}>
        <div className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-3 lg:grid-cols-4">
          <SummaryItem label="Total eggs" value={total.toLocaleString()} />
          <SummaryItem label="Total crates" value={`${totalCrates} + ${totalPieces}`} />
          {boxesText && <SummaryItem label="Boxes equivalent" value={boxesText} />}
          <SummaryItem label="Broken" value={brokenEggs.toLocaleString()} />
          <SummaryItem label="Meaty" value={meatyEggs.toLocaleString()} />
          <SummaryItem label="Soft" value={softEggs.toLocaleString()} />
          <SummaryItem label="Lost" value={lostEggs.toLocaleString()} />
          <SummaryItem label="Net sellable" value={netSellableEggs.toLocaleString()} />
          <SummaryItem label="Deaths" value={mortalityNum.toLocaleString()} />
          <SummaryItem label="Birds left" value={birdsLeft.toLocaleString()} />
          <SummaryItem label="Feed cost" value={totalFeedCost.toFixed(2)} />
          <SummaryItem label="Medication cost" value={totalMedicationCost.toFixed(2)} />
          <SummaryItem label="Total production cost" value={totalCostOfProduction.toFixed(2)} strong />
        </div>
      </FormSectionCard>

      {!hideActions && (
        <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-4">
          {onCancel && (
            <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>Cancel</Button>
          )}
          <Button type="submit" disabled={saving}>
            {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
            {isEdit ? "Update Production Record" : "Save Production Record"}
          </Button>
        </div>
      )}
    </form>
  )
}

function SummaryItem({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-2 border-b border-dashed border-slate-200 pb-1">
      <span className="text-slate-500">{label}</span>
      <span className={cn("tabular-nums", strong ? "font-semibold text-slate-900" : "text-slate-800")}>{value}</span>
    </div>
  )
}

/**
 * 390 / 391: the form's disposal mode from a saved record. An older API sends
 * no count, so the Keep / Disposed choice decides (none / all).
 */
function disposalModeFrom(
  count: number, disposed: number | null | undefined, disposition: string | undefined,
): { mode: DisposalMode; disposed: string } {
  const out = disposed ?? (disposition === "Disposed" ? count : 0)
  if (out <= 0) return { mode: "keep", disposed: "" }
  if (out >= count) return { mode: "all", disposed: "" }
  return { mode: "some", disposed: String(out) }
}

/**
 * 390 / 391: what the save sends for the broken eggs or the dead birds. The
 * count is the authority; Keep / Disposed rides along for none / all only, so
 * an older API never reads "some" as "all". An edit whose record came back
 * without a choice ("") sends nothing until the user picks one, so the saved
 * choice is left alone.
 */
function disposalPayload(
  mode: DisposalMode, disposed: string, disposition: "Keep" | "Disposed" | "", count: number,
): { disposed?: number; disposition?: "Keep" | "Disposed" } {
  if (disposition === "") return {}
  const out = disposedCount(mode, disposed, count)
  if (out === 0) return { disposed: 0, disposition: "Keep" }
  if (out === count) return { disposed: out, disposition: "Disposed" }
  return { disposed: out }
}
