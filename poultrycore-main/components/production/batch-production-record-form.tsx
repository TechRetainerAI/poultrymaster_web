"use client"

// =============================================================================
// BatchProductionRecordForm — the ONE batch production record form.
//
// Same consolidation as ProductionRecordForm, for the batch-level records:
//
//   app/batch-production-records/new/page.tsx        (857 lines)
//   app/batch-production-records/[id]/edit/page.tsx  (821 lines)
//
// were near-identical copies. Unlike the single-flock pair these had NOT
// drifted in what they save — the payloads were field-for-field the same — so
// this consolidation is about stopping the next divergence rather than
// repairing one.
//
// A batch record is deliberately inert: it holds TOTALS for a group of flocks
// and affects nothing until an allocation distributes them (see
// /batch-production-records/[id]/allocate). That is why "save" has two
// outcomes, Draft and PendingAllocation, and why the footer offers both.
//
// The ONLY difference between modal and page is layout.
// =============================================================================

import { EGGS_PER_CRATE } from "@/lib/production/production-record-calc"
import { useEggPackaging } from "@/hooks/use-egg-packaging"
import { boxSize, formatEggQuantity } from "@/lib/poultry/egg-packaging"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Label } from "@/components/ui/label"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { AlertTriangle, Bird, Boxes, Egg, FileText, Info, Loader2, Pill, Scale, Wheat } from "lucide-react"
import { cn } from "@/lib/utils"
import { useToast } from "@/hooks/use-toast"
import { getUserContext } from "@/lib/utils/user-context"
import { usePickSettings } from "@/hooks/use-pick-settings"
import { getFlocks, type Flock } from "@/lib/api/flock"
import { getFlockBatches, type FlockBatch } from "@/lib/api/flock-batch"
import {
  createBatchProductionRecord, updateBatchProductionRecord,
  getBatchProductionRecord, getBatchProductionRecords,
  type BatchSelectionType, type BatchStatus,
  type ProductionBatchIncludedFlock, type ProductionBatchRecordInput,
  type ProductionBatchUsageLine,
} from "@/lib/api/production-batch"
import {
  listPoultryRawMaterialItems, listPoultryRawMaterialPurchases,
  type PoultryRawMaterialItem, type PoultryRawMaterialPurchase,
} from "@/lib/api/poultry-inventory"
import { MedicationLines, computeMedLines, emptyMedLine, type MedLineDraft } from "@/components/production/medication-lines"
import { FeedLines, computeFeedLines, emptyFeedLine, type FeedLineDraft } from "@/components/production/feed-lines"
import { PRODUCTION_EGG_GRADE, eggGradeToApi, formatEggGradeLabel, productionEggGrade } from "@/lib/constants/egg-grade"
import { FormSectionCard, CalcField, NumField } from "./production-record-fields"
import {
  cratesEquivalent, effectiveFeedKg as calcEffectiveFeedKg, eggsExceedBirdsLeft,
  flockAge as calcFlockAge, netSellableEggs as calcNetSellable, pickTotal,
  totalCostOfProduction as calcTotalCost, totalLosses as calcTotalLosses,
} from "@/lib/production/production-record-calc"
import { isFinishedFeedCategory } from "@/lib/utils/feed-item-ledger"
import { formatShortDate, type MissingProductionPrefill } from "@/lib/activity/completeness"
import { isBroilerFlock } from "@/lib/poultry/flock-type"

// Doc §4a: classify a raw-material item as Feed or Medication by its category.
// Feed here means FINISHED feed only. /feed/i also matched "FeedIngredient", so
// maize and soya were offered as something to feed a flock -- they are what
// finished feed is MILLED FROM, and drawing them here bypasses the feed batch
// that turns them into feed. isFinishedFeedCategory is the same test the feed
// formula builder and the feed trackers use.
// 538: supplements and vitamins are given as medication lines too (matches fnpoultry_ismedicationcategory).
const isMedicationCategory = (c?: string | null) => !!c && /(medic|vaccin|drug|supplement|vitamin)/i.test(c)

// Sentinels for the batch-scope dropdown.
const SCOPE_ALL = "all"
const SCOPE_CUSTOM = "custom"

const FEED_TYPES = ["Starter Feed", "Grower Feed", "Layer Feed", "Broiler Feed", "Organic Feed", "Custom Mix"]

const numStr = (v: number | null | undefined) => (v == null ? "" : String(v))

/** Raw-material rows -> the batch usage-line shape the API stores. */
function toBatchUsageLines(
  rows: { item: PoultryRawMaterialItem | null; qty: number; preview: { unitCost: number | null; totalCost?: number | null } }[],
): ProductionBatchUsageLine[] {
  return rows
    .filter((r) => r.item && r.qty > 0)
    .map((r) => ({
      itemId: r.item!.poultryRawMaterialItemId,
      itemName: r.item!.itemName,
      qty: r.qty,
      unitCost: r.preview.unitCost,
      totalCost: Number((r.preview.totalCost ?? 0).toFixed(2)),
      method: r.item!.usageMethod ?? null,
    }))
}

export interface BatchProductionRecordFormState {
  dirty: boolean
  saving: boolean
  loading: boolean
  scopeLabel: string | null
  date: string
  includedFlockCount: number
  summary: {
    totalEggs: number
    totalCrates: number
    totalPieces: number
    /** 393: "5 boxes" on a box farm, else null. Display only. */
    boxesText?: string | null
    totalLosses: number
    netSellableEggs: number
    deaths: number
    birdsLeft: number | null
    feedCost: number
    medicationCost: number
    totalCost: number
  }
}

export interface BatchProductionRecordFormProps {
  mode: "create" | "edit"
  displayMode: "modal" | "page"
  recordId?: number
  formId?: string
  hideActions?: boolean
  /** `recordId` is the saved batch (the new id on create), so a caller can go straight to allocation. */
  onSaved?: (status: BatchStatus, recordId?: number | null) => void
  onCancel?: () => void
  onStateChange?: (state: BatchProductionRecordFormState) => void
  /** Lets the modal footer drive the two save outcomes. */
  onRegisterSave?: (save: (status: BatchStatus) => void) => void
  /**
   * Create mode only. Opened from the dashboard's "Complete Missing Production"
   * (migration 332): pre-selects exactly the flocks that have not reported on
   * that business date, as a custom selection, and sets the date. Everything
   * stays editable — this only decides the starting point.
   */
  prefill?: MissingProductionPrefill | null
}

export function BatchProductionRecordForm({
  mode, displayMode, recordId,
  formId = "batch-production-record-form", hideActions = false,
  onSaved, onCancel, onStateChange, onRegisterSave, prefill,
}: BatchProductionRecordFormProps) {
  const { toast } = useToast()
  const isEdit = mode === "edit"
  const { labels: pickLabelText, enableFourthPick, enableFifthPick, enableSixthPick } = usePickSettings()

  const [saving, setSaving] = useState(false)
  const [loading, setLoading] = useState(isEdit)
  // Create mode never sets `loading`, so the prefill banner needs its own
  // signal to avoid counting flocks before they have arrived.
  const [flocksLoaded, setFlocksLoaded] = useState(false)
  const [error, setError] = useState("")
  const [dirty, setDirty] = useState(false)

  const today = useMemo(() => new Date().toISOString().slice(0, 10), [])

  // ---- Batch scope --------------------------------------------------------
  const [batches, setBatches] = useState<FlockBatch[]>([])
  const [flocks, setFlocks] = useState<Flock[]>([])
  const [priorCustomNames, setPriorCustomNames] = useState<string[]>([])
  // Only in create mode: an edit always shows what the record actually holds.
  const missingPrefill = !isEdit && prefill && prefill.flockIds.length > 0 ? prefill : null
  const [scopeValue, setScopeValue] = useState<string>(missingPrefill ? SCOPE_CUSTOM : SCOPE_ALL)
  // A name that says what the batch is for when it shows up in the batch list.
  const [batchName, setBatchName] = useState(
    missingPrefill ? `Missing production – ${formatShortDate(missingPrefill.date)}` : "",
  )
  const [selectedFlockIds, setSelectedFlockIds] = useState<number[]>(missingPrefill?.flockIds ?? [])
  const missingFlockIds = useMemo(() => new Set(missingPrefill?.flockIds ?? []), [missingPrefill])

  const activeFlocks = useMemo(() => flocks.filter((f) => f.active), [flocks])
  // Of the flocks the dashboard said were missing, how many this form can
  // actually offer. A flock closed since the link was built is simply absent.
  const prefillMatched = useMemo(
    () => activeFlocks.filter((f) => missingFlockIds.has(f.flockId)).length,
    [activeFlocks, missingFlockIds],
  )

  const batchSelectionType: BatchSelectionType =
    scopeValue === SCOPE_ALL ? "AllBatches" : scopeValue === SCOPE_CUSTOM ? "CustomBatch" : "SpecificBatch"
  const selectedBirdBatchId = batchSelectionType === "SpecificBatch" ? parseInt(scopeValue) : null
  const specificBatch = useMemo(
    () => batches.find((b) => b.batchId === selectedBirdBatchId) ?? null,
    [batches, selectedBirdBatchId],
  )
  const isSpecific = batchSelectionType === "SpecificBatch"

  const toggleFlock = (flockId: number, checked: boolean) => {
    setDirty(true)
    setSelectedFlockIds((prev) => (checked ? [...new Set([...prev, flockId])] : prev.filter((id) => id !== flockId)))
  }

  /** The frozen flock scope for the current selection — previewed live, reused on save. */
  const includedFlocksList = useMemo(() => {
    if (batchSelectionType === "SpecificBatch") return activeFlocks.filter((f) => f.batchId === selectedBirdBatchId)
    if (batchSelectionType === "AllBatches") return activeFlocks
    return activeFlocks.filter((f) => selectedFlockIds.includes(f.flockId))
  }, [batchSelectionType, activeFlocks, selectedBirdBatchId, selectedFlockIds])

  // ---- Inventory ----------------------------------------------------------
  const [rawItems, setRawItems] = useState<PoultryRawMaterialItem[]>([])
  const [purchases, setPurchases] = useState<PoultryRawMaterialPurchase[]>([])
  const medItems = useMemo(() => rawItems.filter((i) => isMedicationCategory(i.category)), [rawItems])

  const [feedLines, setFeedLines] = useState<FeedLineDraft[]>(isEdit ? [] : [emptyFeedLine()])
  const addFeedLine = () => { setDirty(true); setFeedLines((d) => [...d, emptyFeedLine()]) }
  const removeFeedLine = (idx: number) => { setDirty(true); setFeedLines((d) => d.filter((_, i) => i !== idx)) }
  const changeFeedLine = (idx: number, p: Partial<FeedLineDraft>) => {
    setDirty(true); setFeedLines((d) => d.map((row, i) => (i === idx ? { ...row, ...p } : row)))
  }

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

  const [medLines, setMedLines] = useState<MedLineDraft[]>(isEdit ? [] : [emptyMedLine(), emptyMedLine()])
  const addMedLine = () => { setDirty(true); setMedLines((d) => [...d, emptyMedLine()]) }
  const removeMedLine = (idx: number) => { setDirty(true); setMedLines((d) => d.filter((_, i) => i !== idx)) }
  const changeMedLine = (idx: number, p: Partial<MedLineDraft>) => {
    setDirty(true); setMedLines((d) => d.map((row, i) => (i === idx ? { ...row, ...p } : row)))
  }

  const feedComputed = useMemo(() => computeFeedLines(feedLines, feedItems, purchases), [feedLines, feedItems, purchases])
  const medComputed = useMemo(() => computeMedLines(medLines, medItems, purchases), [medLines, medItems, purchases])
  const totalFeedCost = feedComputed.totalCost
  const totalMedicationCost = medComputed.totalCost
  const totalCostOfProduction = calcTotalCost(totalFeedCost, totalMedicationCost)
  const feedFromLines = feedComputed.totalConsumed > 0

  // ---- Core fields --------------------------------------------------------
  const [form, setForm] = useState({
    date: (!isEdit && prefill?.date) || today,
    brokenEggs: "", meatyEggs: "", softEggs: "", lostEggs: "",
    feedType: "", feedKg: "",
    medication: "", deaths: "", birdsLeft: "", notes: "",
    eggGrade: PRODUCTION_EGG_GRADE,
  })
  const patch = useCallback((p: Partial<typeof form>) => {
    setDirty(true)
    setForm((prev) => ({ ...prev, ...p }))
  }, [])

  // Feed comes from the breakdown lines. Allocation computes each flock's share
  // from batch.feeds, and posting passes THAT to spproductionrecord_insert — the
  // batch-level number is never read downstream. Deriving it keeps the figure
  // honest and stops anyone typing a quantity here that silently does nothing.
  const effectiveFeedKg = calcEffectiveFeedKg(feedComputed.totalConsumed, form.feedKg)

  // ---- Crate entry --------------------------------------------------------
  // 393: a box farm also enters whole boxes per pick. A box is just
  // crates-per-box crates, so the stored figures do not change.
  const packaging = useEggPackaging()
  const cpb = boxSize(packaging) ?? 0
  const [picks, setPicks] = useState({
    firstCrates: 0, firstLoose: 0, secondCrates: 0, secondLoose: 0,
    thirdCrates: 0, thirdLoose: 0, fourthCrates: 0, fourthLoose: 0,
    fifthCrates: 0, fifthLoose: 0, sixthCrates: 0, sixthLoose: 0,
    firstBoxes: 0, secondBoxes: 0, thirdBoxes: 0, fourthBoxes: 0, fifthBoxes: 0, sixthBoxes: 0,
  })
  const setPick = (p: Partial<typeof picks>) => { setDirty(true); setPicks((prev) => ({ ...prev, ...p })) }

  const firstTotal = pickTotal(picks.firstBoxes * cpb + picks.firstCrates, picks.firstLoose)
  const secondTotal = pickTotal(picks.secondBoxes * cpb + picks.secondCrates, picks.secondLoose)
  const thirdTotal = pickTotal(picks.thirdBoxes * cpb + picks.thirdCrates, picks.thirdLoose)
  const fourthTotal = pickTotal(picks.fourthBoxes * cpb + picks.fourthCrates, picks.fourthLoose)
  const fifthTotal = pickTotal(picks.fifthBoxes * cpb + picks.fifthCrates, picks.fifthLoose)
  const sixthTotal = pickTotal(picks.sixthBoxes * cpb + picks.sixthCrates, picks.sixthLoose)
  // Every pick counts towards the batch total, including one the farm has
  // since switched off — the allocation has to balance against what was
  // actually entered, not against what is currently on offer.
  const totalEggs = firstTotal + secondTotal + thirdTotal + fourthTotal + fifthTotal + sixthTotal
  const { crates: totalCrates, pieces: totalPieces } = cratesEquivalent(totalEggs)
  const boxesText = boxSize(packaging) != null ? formatEggQuantity(totalEggs, packaging, "BoxesCratesPieces") : null

  const brokenEggs = parseInt(form.brokenEggs) || 0
  const meatyEggs = parseInt(form.meatyEggs) || 0
  const softEggs = parseInt(form.softEggs) || 0
  const lostEggs = parseInt(form.lostEggs) || 0
  const totalLosses = calcTotalLosses({ broken: brokenEggs, meaty: meatyEggs, soft: softEggs, lost: lostEggs })
  // 399: no egg sections when every flock in scope is a broiler flock -- unless
  // this record already carries eggs, which must stay visible while saved.
  const hideEggSections = includedFlocksList.length > 0 && includedFlocksList.every((f) => isBroilerFlock(f))
    && totalEggs === 0 && totalLosses === 0
  const netSellableEggs = calcNetSellable(totalEggs, totalLosses)

  // Advisory only, exactly as on the single-flock form: a hen lays at most one
  // egg a day, so batch totals above the birds left in the batch are nearly
  // always a typo — but a pick can span days or carry eggs over, so both save
  // paths (Draft and Pending Allocation) still go through. "Birds left" here is
  // typed by hand, so an empty box means there is nothing to compare against.
  const birdsLeftEntered = form.birdsLeft === "" ? null : parseInt(form.birdsLeft) || 0
  const eggsOverBirds = eggsExceedBirdsLeft(totalEggs, birdsLeftEntered)
  const eggsOverBirdsMessage = eggsOverBirds
    ? `${totalEggs.toLocaleString()} eggs against ${(birdsLeftEntered ?? 0).toLocaleString()} bird${birdsLeftEntered === 1 ? "" : "s"} left — more than one egg per bird. Check the crates and the birds left, or save anyway if that is right.`
    : ""

  // Age comes from the specific batch's start date, and only for a single batch —
  // a mixed scope has no one age, which is why the payload sends "Mixed".
  const { ageWeeks, ageDays, ageYears } = useMemo(
    () => (isSpecific ? calcFlockAge(specificBatch?.startDate, form.date) : { ageWeeks: 0, ageDays: 0, ageYears: 0 }),
    [isSpecific, specificBatch, form.date],
  )

  // ---- Load selectors (+ the record, when editing) -------------------------
  const hydrated = useRef(false)
  useEffect(() => {
    (async () => {
      try {
        const { userId, farmId } = getUserContext()
        if (!userId || !farmId) return
        const [batchRes, flockRes, items, purch, recRes] = await Promise.all([
          getFlockBatches(userId, farmId),
          getFlocks(userId, farmId),
          listPoultryRawMaterialItems().catch(() => []),
          listPoultryRawMaterialPurchases().catch(() => []),
          isEdit && recordId != null ? getBatchProductionRecord(recordId, farmId) : Promise.resolve(null),
          ])
        setBatches(batchRes.success ? batchRes.data ?? [] : [])
        setFlocks(flockRes.success ? flockRes.data ?? [] : [])
        setRawItems(Array.isArray(items) ? items : [])
        setPurchases(Array.isArray(purch) ? purch : [])

        if (!isEdit) {
          // Distinct custom batch names already used, for the "reuse a name" list.
          try {
            const recs = await getBatchProductionRecords(userId, farmId)
            if (recs.success && recs.data) {
              const names = new Set<string>()
              for (const r of recs.data) {
                if (r.batchSelectionType === "CustomBatch" && r.batchName?.trim()) names.add(r.batchName.trim())
              }
              setPriorCustomNames([...names])
            }
          } catch { /* optional */ }
        }

        if (isEdit) {
          if (!recRes || !recRes.success || !recRes.data) {
            setError(recRes?.message || "Batch production record not found")
          } else {
            const r = recRes.data
            setScopeValue(
              r.batchSelectionType === "AllBatches" ? SCOPE_ALL
                : r.batchSelectionType === "CustomBatch" ? SCOPE_CUSTOM
                  : String(r.selectedBirdBatchId ?? ""),
            )
            setBatchName(r.batchName ?? "")
            setSelectedFlockIds((r.includedFlocks ?? []).map((f) => f.flockId))
            // Stored crates come back as whole boxes + crates on a box farm.
            const splitCrates = (k: string, c: number) => cpb > 0
              ? { [`${k}Boxes`]: Math.floor(c / cpb), [`${k}Crates`]: c % cpb }
              : { [`${k}Boxes`]: 0, [`${k}Crates`]: c }
            setPicks((prev) => ({
              ...prev,
              ...splitCrates("first", r.firstPickCrates ?? 0), firstLoose: r.firstPickLooseEggs ?? 0,
              ...splitCrates("second", r.secondPickCrates ?? 0), secondLoose: r.secondPickLooseEggs ?? 0,
              ...splitCrates("third", r.thirdPickCrates ?? 0), thirdLoose: r.thirdPickLooseEggs ?? 0,
              ...splitCrates("fourth", r.fourthPickCrates ?? 0), fourthLoose: r.fourthPickLooseEggs ?? 0,
              ...splitCrates("fifth", r.fifthPickCrates ?? 0), fifthLoose: r.fifthPickLooseEggs ?? 0,
              ...splitCrates("sixth", r.sixthPickCrates ?? 0), sixthLoose: r.sixthPickLooseEggs ?? 0,
            }))
            setForm({
              date: (r.productionDate || "").split("T")[0] || today,
              brokenEggs: numStr(r.brokenEggs), meatyEggs: numStr(r.meatyEggs),
              softEggs: numStr(r.softEggs), lostEggs: numStr(r.lostEggs),
              feedType: r.feedType ?? "", feedKg: numStr(r.feedKg),
              medication: r.medication ?? "", deaths: numStr(r.deaths),
              birdsLeft: numStr(r.birdsLeft), notes: r.notes ?? "",
              eggGrade: productionEggGrade(r.eggGrade),
            })
            setFeedLines((r.feeds ?? []).length > 0
              ? r.feeds.map((f) => ({ specificFeedUsedId: String(f.itemId), totalFeedConsumed: String(f.qty) }))
              : [emptyFeedLine()])
            setMedLines((r.medications ?? []).length > 0
              ? r.medications.map((m) => ({ specificMedicationUsedId: String(m.itemId), totalMedicationConsumed: String(m.qty) }))
              : [emptyMedLine()])
          }
        }
      } catch (e: any) {
        setError(e?.message || "Failed to load")
      } finally {
        hydrated.current = true
        setDirty(false)
        setLoading(false)
        setFlocksLoaded(true)
      }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEdit, recordId])

  // ---- Lift state ---------------------------------------------------------
  const scopeLabel =
    batchSelectionType === "AllBatches" ? "All batches"
      : batchSelectionType === "CustomBatch" ? (batchName.trim() || "Custom batch")
        : specificBatch?.batchName ?? specificBatch?.batchCode ?? null

  const summary = useMemo(() => ({
    totalEggs, totalCrates, totalPieces, boxesText, totalLosses, netSellableEggs,
    deaths: parseInt(form.deaths) || 0,
    birdsLeft: form.birdsLeft === "" ? null : parseInt(form.birdsLeft) || 0,
    feedCost: totalFeedCost, medicationCost: totalMedicationCost, totalCost: totalCostOfProduction,
  }), [totalEggs, totalCrates, totalPieces, boxesText, totalLosses, netSellableEggs,
       form.deaths, form.birdsLeft, totalFeedCost, totalMedicationCost, totalCostOfProduction])

  useEffect(() => {
    onStateChange?.({
      dirty, saving, loading, scopeLabel, date: form.date,
      includedFlockCount: includedFlocksList.length, summary,
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dirty, saving, loading, scopeLabel, form.date, includedFlocksList.length, summary])

  // ---- Save ---------------------------------------------------------------
  const handleSave = useCallback(async (status: BatchStatus) => {
    try {
      setSaving(true)
      setError("")
      const { userId, farmId } = getUserContext()
      if (!userId || !farmId) throw new Error("Missing user/farm context")

      if (batchSelectionType === "CustomBatch" && includedFlocksList.length === 0) {
        setError("Select at least one flock for the custom batch.")
        setSaving(false)
        return
      }

      const includedFlocks: ProductionBatchIncludedFlock[] = includedFlocksList.map((f) => ({
        flockId: f.flockId,
        flockName: f.name,
        birdBatchId: f.batchId ?? null,
      }))

      const ageDisplay = isSpecific ? `${ageWeeks}w ${ageDays % 7}d` : "Mixed"

      const input: ProductionBatchRecordInput = {
        ...(isEdit && recordId != null ? { id: recordId } : {}),
        farmId, userId, createdBy: userId, updatedBy: userId,
        batchSelectionType,
        selectedBirdBatchId: isSpecific ? selectedBirdBatchId : null,
        batchName: batchName.trim() || null,
        productionDate: form.date,
        ageInWeeks: isSpecific ? ageWeeks : null,
        ageInDays: isSpecific ? ageDays : null,
        ageDisplay,
        firstPickCrates: picks.firstBoxes * cpb + picks.firstCrates, firstPickLooseEggs: picks.firstLoose, firstPickTotal: firstTotal,
        secondPickCrates: picks.secondBoxes * cpb + picks.secondCrates, secondPickLooseEggs: picks.secondLoose, secondPickTotal: secondTotal,
        thirdPickCrates: picks.thirdBoxes * cpb + picks.thirdCrates, thirdPickLooseEggs: picks.thirdLoose, thirdPickTotal: thirdTotal,
        fourthPickCrates: picks.fourthBoxes * cpb + picks.fourthCrates, fourthPickLooseEggs: picks.fourthLoose, fourthPickTotal: fourthTotal,
        fifthPickCrates: picks.fifthBoxes * cpb + picks.fifthCrates, fifthPickLooseEggs: picks.fifthLoose, fifthPickTotal: fifthTotal,
        sixthPickCrates: picks.sixthBoxes * cpb + picks.sixthCrates, sixthPickLooseEggs: picks.sixthLoose, sixthPickTotal: sixthTotal,
        brokenEggs: form.brokenEggs === "" ? null : parseInt(form.brokenEggs) || 0,
        meatyEggs: form.meatyEggs === "" ? null : parseInt(form.meatyEggs) || 0,
        softEggs: form.softEggs === "" ? null : parseInt(form.softEggs) || 0,
        lostEggs: form.lostEggs === "" ? null : parseInt(form.lostEggs) || 0,
        totalEggs,
        feedKg: effectiveFeedKg,
        feedType: form.feedType || null,
        medication: form.medication.trim() || null,
        deaths: parseInt(form.deaths) || 0,
        birdsLeft: form.birdsLeft === "" ? null : parseInt(form.birdsLeft) || 0,
        eggGrade: eggGradeToApi(form.eggGrade),
        totalFeedCost: Number(totalFeedCost.toFixed(2)),
        totalMedicationCost: Number(totalMedicationCost.toFixed(2)),
        totalCostOfProduction: Number(totalCostOfProduction.toFixed(2)),
        status,
        notes: form.notes || null,
        includedFlocks,
        feeds: toBatchUsageLines(feedComputed.rows),
        medications: toBatchUsageLines(medComputed.rows),
      }

      const res = isEdit && recordId != null
        ? await updateBatchProductionRecord(recordId, input)
        : await createBatchProductionRecord(input)
      if (!res.success) throw new Error(res.message || "Failed to save batch production record")

      if (status === "PendingAllocation") {
        toast({
          title: "Saved as Pending Allocation",
          description:
            "This batch production record has been saved as Pending Allocation. It will not affect flock records, inventory, birds left, or production reports until allocation is completed.",
        })
      } else {
        toast({ title: "Saved as draft", description: "This batch production record has been saved as a draft." })
      }

      // Allowed, so it never blocked the save — but said once after the fact so
      // an entry that went in on a typo does not pass silently.
      if (eggsOverBirds) {
        toast({ title: "Check the egg count", description: eggsOverBirdsMessage, variant: "warning" })
      }

      setDirty(false)
      const savedId = isEdit ? (recordId ?? null) : ((res as { data?: { id?: number } | null }).data?.id ?? null)
      onSaved?.(status, savedId)
    } catch (err: any) {
      setError(err?.message || "Failed to save")
    } finally {
      setSaving(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [batchSelectionType, includedFlocksList, isSpecific, ageWeeks, ageDays, selectedBirdBatchId,
      batchName, form, picks, firstTotal, secondTotal, thirdTotal, fourthTotal, fifthTotal, sixthTotal, totalEggs,
      effectiveFeedKg, totalFeedCost, totalMedicationCost, totalCostOfProduction,
      feedComputed.rows, medComputed.rows, isEdit, recordId,
      eggsOverBirds, eggsOverBirdsMessage])

  // The modal footer owns the two save buttons, so hand it the same function
  // this form's own footer calls — one save path, two entry points.
  useEffect(() => { onRegisterSave?.(handleSave) }, [onRegisterSave, handleSave])

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-16 text-slate-500">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading batch production record…
      </div>
    )
  }

  const pickRows = [
    { key: "first", label: pickLabelText.first, boxes: picks.firstBoxes, setB: (v: number | string) => setPick({ firstBoxes: Number(v) || 0 }), crates: picks.firstCrates, loose: picks.firstLoose,
      setC: (v: number | string) => setPick({ firstCrates: Number(v) || 0 }), setL: (v: number | string) => setPick({ firstLoose: Number(v) || 0 }), total: firstTotal },
    { key: "second", label: pickLabelText.second, boxes: picks.secondBoxes, setB: (v: number | string) => setPick({ secondBoxes: Number(v) || 0 }), crates: picks.secondCrates, loose: picks.secondLoose,
      setC: (v: number | string) => setPick({ secondCrates: Number(v) || 0 }), setL: (v: number | string) => setPick({ secondLoose: Number(v) || 0 }), total: secondTotal },
    { key: "third", label: pickLabelText.third, boxes: picks.thirdBoxes, setB: (v: number | string) => setPick({ thirdBoxes: Number(v) || 0 }), crates: picks.thirdCrates, loose: picks.thirdLoose,
      setC: (v: number | string) => setPick({ thirdCrates: Number(v) || 0 }), setL: (v: number | string) => setPick({ thirdLoose: Number(v) || 0 }), total: thirdTotal },
    // Shown when the farm has the pick enabled, or when this batch already
    // holds eggs for it — hiding an entered pick would leave a batch whose
    // allocation can never be made to balance.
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
    <form
      id={formId}
      onSubmit={(e) => { e.preventDefault(); void handleSave("PendingAllocation") }}
      className={cn("space-y-4", displayMode === "modal" ? "" : "mx-auto w-full max-w-[110rem]")}
    >
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}

      {/* ------------------------------------------------ Batch scope */}
      <FormSectionCard
        title="Batch & Date"
        description="Which flocks these totals cover, and the day they were collected."
        badge={`${includedFlocksList.length} flock${includedFlocksList.length === 1 ? "" : "s"}`}
        accent="sky"
        icon={Boxes}
      >
        {missingPrefill && (
          <Alert className="mb-3 border-amber-200 bg-amber-50 text-amber-900">
            <AlertTriangle className="h-4 w-4 !text-amber-600" />
            <AlertDescription className="text-amber-900">
              <p>
                Completing missing production for <b>{!flocksLoaded ? missingPrefill.flockIds.length : prefillMatched}</b>{" "}
                flock{(!flocksLoaded ? missingPrefill.flockIds.length : prefillMatched) === 1 ? "" : "s"} on{" "}
                <b>{formatShortDate(missingPrefill.date)}</b>. They are pre-selected and marked below.
              </p>
              <p className="mt-1 text-xs">
                Production is recorded when this batch is allocated and <b>posted</b>. &ldquo;Log Batch Production&rdquo;
                takes you straight to allocation to do that; &ldquo;Save as Draft&rdquo; does not clear the dashboard.
                {form.date !== missingPrefill.date && (
                  <> The date has been changed from {formatShortDate(missingPrefill.date)}; these flocks are only
                  missing on that day.</>
                )}
                {flocksLoaded && prefillMatched < missingPrefill.flockIds.length && (
                  <> {missingPrefill.flockIds.length - prefillMatched} flagged flock
                  {missingPrefill.flockIds.length - prefillMatched === 1 ? " is" : "s are"} no longer active and
                  {missingPrefill.flockIds.length - prefillMatched === 1 ? " was" : " were"} left out.</>
                )}
              </p>
            </AlertDescription>
          </Alert>
        )}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1.5">
            <Label>Batch scope</Label>
            <Select value={scopeValue} onValueChange={(v) => { setDirty(true); setScopeValue(v) }}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={SCOPE_ALL}>All batches</SelectItem>
                <SelectItem value={SCOPE_CUSTOM}>Custom selection</SelectItem>
                {batches.map((b) => (
                  <SelectItem key={b.batchId} value={String(b.batchId)}>
                    {b.batchName || b.batchCode || `Batch ${b.batchId}`}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="bpr-date">Date <span className="text-red-500">*</span></Label>
            <Input id="bpr-date" type="date" value={form.date} onChange={(e) => patch({ date: e.target.value })} required />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="bpr-name">Batch name</Label>
            <Input
              id="bpr-name" value={batchName}
              onChange={(e) => { setDirty(true); setBatchName(e.target.value) }}
              placeholder="e.g. Morning collection"
              list={priorCustomNames.length ? "bpr-prior-names" : undefined}
            />
            {priorCustomNames.length > 0 && (
              <datalist id="bpr-prior-names">
                {priorCustomNames.map((n) => <option key={n} value={n} />)}
              </datalist>
            )}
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

        {batchSelectionType === "CustomBatch" && (
          <div className="mt-3 rounded-md border border-sky-200 bg-sky-50/60 p-3">
            <Label className="text-xs text-slate-600">Flocks in this batch <span className="text-red-500">*</span></Label>
            <div className="mt-2 grid max-h-44 grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3">
              {activeFlocks.length === 0 && <p className="text-xs text-slate-500">No active flocks.</p>}
              {activeFlocks.map((f) => (
                <label key={f.flockId} className="flex items-center gap-2 rounded px-1 py-0.5 text-sm text-slate-700">
                  <Checkbox
                    checked={selectedFlockIds.includes(f.flockId)}
                    onCheckedChange={(c) => toggleFlock(f.flockId, c === true)}
                  />
                  {f.name}
                  {missingFlockIds.has(f.flockId) && (
                    <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-medium text-amber-800">
                      missing
                    </span>
                  )}
                </label>
              ))}
            </div>
          </div>
        )}

        {isSpecific && specificBatch && (
          <p className="mt-3 flex items-center gap-1.5 text-xs text-slate-500">
            <Info className="h-3.5 w-3.5" />
            Age from this batch&apos;s start date: {ageWeeks}w {ageDays % 7}d ({ageYears}y)
          </p>
        )}
        {!isSpecific && (
          <p className="mt-3 flex items-center gap-1.5 text-xs text-slate-500">
            <Info className="h-3.5 w-3.5" />
            A mixed scope has no single age, so this record saves its age as &ldquo;Mixed&rdquo;.
          </p>
        )}
      </FormSectionCard>

      {/* --------------------------------------------- Egg Production */}
      {!hideEggSections && <>
      <FormSectionCard
        title="Egg Production"
        description={`Total = ${cpb ? `boxes × ${cpb} crates + ` : ""}crates × ${EGGS_PER_CRATE} + pieces. These are BATCH totals, split across flocks at allocation.`}
        badge={`${totalEggs.toLocaleString()} eggs`}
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
                <NumField label="Pieces" value={p.loose} onChange={p.setL} />
                <CalcField label="Total eggs" value={p.total.toLocaleString()} />
              </div>
            </div>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-1 rounded-md border border-amber-200 bg-amber-100/70 px-3 py-2 text-sm">
          <span className="text-slate-600">Total picked eggs <b className="ml-1 tabular-nums text-slate-900">{totalEggs.toLocaleString()}</b></span>
          <span className="text-slate-600">
            Crates equivalent
            <b className="ml-1 tabular-nums text-slate-900">
              {totalCrates} crate{totalCrates === 1 ? "" : "s"}{totalPieces > 0 ? ` + ${totalPieces} pcs` : ""}
            </b>
          </span>
          {/* 393: a box farm also sees boxes. Display only -- production is
              still recorded in eggs, and no figure here changes. */}
          {boxesText && (
            <span className="text-slate-600">
              Boxes equivalent <b className="ml-1 tabular-nums text-slate-900">{boxesText}</b>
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

      {/* --------------------------------------- Egg Losses/Quality */}
      <FormSectionCard
        title="Egg Losses / Quality"
        description="Eggs that cannot be sold. Net sellable = total picked − these."
        badge={totalLosses > 0 ? `${totalLosses.toLocaleString()} lost` : undefined}
        accent="rose"
        icon={AlertTriangle}
      >
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <NumField label="Broken eggs" value={form.brokenEggs} onChange={(v) => patch({ brokenEggs: String(v) })} text />
          <NumField label="Meaty eggs" value={form.meatyEggs} onChange={(v) => patch({ meatyEggs: String(v) })} text />
          <NumField label="Soft eggs" value={form.softEggs} onChange={(v) => patch({ softEggs: String(v) })} text />
          <NumField label="Lost eggs" value={form.lostEggs} onChange={(v) => patch({ lostEggs: String(v) })} text />
          <CalcField label="Net sellable" value={netSellableEggs.toLocaleString()} tone="good" />
        </div>
      </FormSectionCard>
      </>}

      {/* --------------------------------------------------- Birds */}
      <FormSectionCard
        title="Birds"
        description="Batch-level deaths and remaining birds. Allocation shares deaths across the included flocks."
        accent="emerald"
        icon={Bird}
      >
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <NumField label="Deaths" value={form.deaths} onChange={(v) => patch({ deaths: String(v) })} text />
          <NumField label="Birds left" value={form.birdsLeft} onChange={(v) => patch({ birdsLeft: String(v) })} text />
          <CalcField label="Flocks in scope" value={String(includedFlocksList.length)} />
          <CalcField label="Age" value={isSpecific ? `${ageWeeks}w ${ageDays % 7}d` : "Mixed"} />
        </div>
      </FormSectionCard>

      {/* ---------------------------------------------------- Feed */}
      <FormSectionCard
        title="Feed"
        description="Drawn from inventory. Allocation computes each flock's share from these lines."
        badge={totalFeedCost > 0 ? `Cost ${totalFeedCost.toFixed(2)}` : undefined}
        accent="orange"
        icon={Wheat}
      >
        <div className="grid grid-cols-12 gap-3">
          <FeedLines
            lines={feedLines} rows={feedComputed.rows} feedItems={feedItems}
            stockByItemId={feedComputed.pendingStockByItemId}
            onAdd={addFeedLine} onRemove={removeFeedLine} onChange={changeFeedLine}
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

      {/* ---------------------------------------------- Medication */}
      <FormSectionCard
        title="Medication"
        description="Drawn from inventory for the whole batch."
        badge={totalMedicationCost > 0 ? `Cost ${totalMedicationCost.toFixed(2)}` : undefined}
        accent="violet"
        icon={Pill}
      >
        <div className="grid grid-cols-12 gap-3">
          <MedicationLines
            lines={medLines} rows={medComputed.rows} medItems={medItems}
            stockByItemId={medComputed.pendingStockByItemId}
            onAdd={addMedLine} onRemove={removeMedLine} onChange={changeMedLine}
          />
        </div>
        <div className="mt-3 grid grid-cols-1 gap-3 border-t pt-3 sm:grid-cols-4">
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="bpr-medication">Medication notes</Label>
            <Input id="bpr-medication" value={form.medication} onChange={(e) => patch({ medication: e.target.value })} placeholder="e.g. Newcastle vaccine" />
          </div>
          {/* Summed straight from the medication lines. Unlike feed — which is
              kilograms throughout — medication items carry their own units, so
              this is a count of quantity entered, not a single-unit measure. */}
          <CalcField label="Total medication consumed" value={medComputed.totalConsumed.toLocaleString(undefined, { maximumFractionDigits: 2 })} />
          <CalcField label="Total medication cost" value={totalMedicationCost.toFixed(2)} />
        </div>
      </FormSectionCard>

      {/* --------------------------------------------------- Notes */}
      <FormSectionCard title="Notes" description="Anything worth remembering about this batch." accent="slate" icon={FileText}>
        <Textarea value={form.notes} onChange={(e) => patch({ notes: e.target.value })} rows={3} placeholder="Optional" />
      </FormSectionCard>

      {/* ------------------------------------------------- Summary */}
      <FormSectionCard title="Summary" description="Check these before saving." accent="indigo" icon={Scale}>
        <div className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-3 lg:grid-cols-4">
          <SummaryItem label="Total eggs" value={totalEggs.toLocaleString()} />
          <SummaryItem label="Total crates" value={`${totalCrates} + ${totalPieces}`} />
          {boxesText && <SummaryItem label="Boxes equivalent" value={boxesText} />}
          <SummaryItem label="Broken" value={brokenEggs.toLocaleString()} />
          <SummaryItem label="Meaty" value={meatyEggs.toLocaleString()} />
          <SummaryItem label="Soft" value={softEggs.toLocaleString()} />
          <SummaryItem label="Lost" value={lostEggs.toLocaleString()} />
          <SummaryItem label="Net sellable" value={netSellableEggs.toLocaleString()} />
          <SummaryItem label="Deaths" value={(parseInt(form.deaths) || 0).toLocaleString()} />
          <SummaryItem label="Flocks in scope" value={String(includedFlocksList.length)} />
          <SummaryItem label="Feed cost" value={totalFeedCost.toFixed(2)} />
          <SummaryItem label="Medication cost" value={totalMedicationCost.toFixed(2)} />
          <SummaryItem label="Total production cost" value={totalCostOfProduction.toFixed(2)} strong />
        </div>
      </FormSectionCard>

      {!hideActions && (
        <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-4">
          {onCancel && <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>Cancel</Button>}
          <Button type="button" variant="outline" disabled={saving} onClick={() => void handleSave("Draft")}>
            {saving ? "Saving…" : "Save as Draft"}
          </Button>
          <Button type="submit" disabled={saving}>
            {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
            {isEdit ? "Save Batch Production" : "Log Batch Production"}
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
