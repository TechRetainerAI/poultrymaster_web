"use client"

// Garage job card, one stage at a time (user, 10 Dec). The bar shows eight steps; the panel under it
// shows only what the current step needs and one "Next" button that works once that step is done.
// Moves go through the same server rules as before (616); nothing new is stored, except that the
// quality checks and the "waiting for parts" details are written into the move's history note.

import { useEffect, useState } from "react"
import Link from "next/link"
import { ArrowRight, Check, Loader2, Printer, Undo2, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { useToast } from "@/hooks/use-toast"
import { F } from "@/components/generic/garage/garage-shell"
import { moveGarageJob, setGarageLineDone, updateGarageJob, type GarageJob, type JobStatus } from "@/lib/api/generic-garage"
import { JOB_STEPS, QC_CHECKS, jobStepOf, tasksLeft, type JobStep } from "@/lib/generic/garage"
import { fmtMoney } from "@/lib/currency"
import { fmtBusinessDate } from "@/lib/regional/business-time"
import { cn } from "@/lib/utils"

const money = (n: number) => fmtMoney(n)

/** The eight steps across the top: done ones ticked, the current one dark, the rest grey. */
export function JobStepBar({ job }: { job: GarageJob }) {
  const at = jobStepOf(job.status, job.diagnosis)
  if (!at) return <div className="rounded-md bg-rose-50 px-3 py-2 text-sm text-rose-700">This job was cancelled.</div>
  const i = JOB_STEPS.findIndex((s) => s.value === at)
  return (
    <ol className="flex gap-1 overflow-x-auto pb-1" data-testid="step-bar">
      {JOB_STEPS.map((s, n) => (
        <li key={s.value} data-step={s.value} data-state={n < i ? "done" : n === i ? "now" : "todo"}
          className={cn("flex min-w-[92px] flex-1 items-center gap-1.5 rounded-md px-2 py-1.5 text-[11px] whitespace-nowrap",
            n < i ? "bg-teal-100 text-teal-800" : n === i ? "bg-teal-600 text-white font-semibold" : "bg-slate-100 text-slate-400")}>
          <span className={cn("flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[10px]",
            n < i ? "bg-teal-600 text-white" : n === i ? "bg-white text-teal-700" : "bg-slate-200 text-slate-500")}>
            {n < i ? <Check className="h-3 w-3" /> : n + 1}
          </span>
          {s.label}{s.value === "Repair" && job.status === "WaitingParts" && n === i ? " · waiting for parts" : ""}
        </li>
      ))}
    </ol>
  )
}

function Next({ id, disabled, why, busy, onClick, children }: {
  id: string; disabled?: boolean; why?: string | null; busy: boolean; onClick: () => void; children: React.ReactNode
}) {
  return (
    <div className="space-y-1">
      <Button id={id} onClick={onClick} disabled={disabled || busy} className="bg-teal-600 hover:bg-teal-700">
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}{children}<ArrowRight className="h-4 w-4" />
      </Button>
      {disabled && why && <p className="text-xs text-amber-700" data-testid="next-why">{why}</p>}
    </div>
  )
}

/** The current step's form and its Next button. */
export function JobStagePanel({ job, requireApproval, onChanged, onPrintEstimate }: {
  job: GarageJob; requireApproval: boolean; onChanged: () => void; onPrintEstimate: () => void
}) {
  const { toast } = useToast()
  const step = jobStepOf(job.status, job.diagnosis)
  const [busy, setBusy] = useState(false)
  const [findings, setFindings] = useState(job.diagnosis ?? "")
  const [editFindings, setEditFindings] = useState(false)
  const [note, setNote] = useState("")
  const [parts, setParts] = useState({ part: "", from: "", expected: "" })
  const [showParts, setShowParts] = useState(false)
  const [checks, setChecks] = useState<boolean[]>(QC_CHECKS.map(() => false))
  const [backNote, setBackNote] = useState("")
  const [showBack, setShowBack] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [reason, setReason] = useState("")
  // A new step starts with an empty form.
  useEffect(() => {
    setFindings(job.diagnosis ?? ""); setEditFindings(false); setNote(""); setParts({ part: "", from: "", expected: "" })
    setShowParts(false); setChecks(QC_CHECKS.map(() => false)); setBackNote(""); setShowBack(false); setCancelling(false); setReason("")
  }, [job.status]) // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (fn: () => Promise<unknown>, done?: string) => {
    setBusy(true)
    try { await fn(); if (done) toast({ title: done }); onChanged() }
    catch (e: any) { toast({ title: "Could not do that", description: e?.message, variant: "destructive" }) }
    finally { setBusy(false) }
  }
  const move = (to: JobStatus, n?: string | null, done?: string) => run(() => moveGarageJob(job.jobId, to, n?.trim() || null), done)
  const can = (to: JobStatus) => job.next.includes(to)

  const info = JOB_STEPS.find((s) => s.value === step)
  const lines = job.lines.length
  const left = tasksLeft(job.lines)
  const extras = job.lines.filter((l) => !l.approved).length
  const lastNote = (to: JobStatus) => [...job.history].reverse().find((h) => h.to === to)?.note ?? null

  if (!step) return null
  const showEditFindings = step === "Estimate" && editFindings

  return (
    <div className="rounded-lg border border-teal-200 bg-teal-50/40 p-3 space-y-3" data-testid="stage-panel" data-step={step}>
      <div>
        <div className="text-sm font-semibold text-teal-900">Step {JOB_STEPS.findIndex((s) => s.value === step) + 1} of {JOB_STEPS.length}: {info?.label}</div>
        <p className="text-xs text-teal-900/80">{info?.guide}</p>
      </div>

      {/* 1. Checked in */}
      {step === "CheckedIn" && (
        <>
          <div className="rounded-md bg-white p-2 text-sm space-y-0.5">
            <div><span className="text-slate-500">Complaint:</span> {job.complaint}</div>
            <div className="text-xs text-slate-500">
              {job.mileageIn != null ? `${job.mileageIn.toLocaleString()} km` : "Mileage not written"} · fuel {job.fuelLevel ?? "not written"}
              {job.promisedDate ? ` · promised ${fmtBusinessDate(job.promisedDate)}` : ""}
            </div>
          </div>
          <Next id="next-inspect" busy={busy} disabled={!can("Diagnosing")} onClick={() => move("Diagnosing", null, "Inspection started")}>Start inspection</Next>
        </>
      )}

      {/* 2. Inspection (and editing the findings from the Estimate step) */}
      {(step === "Inspection" || showEditFindings) && (
        <>
          <F label="What is wrong, and why (the mechanic's findings)">
            <Textarea id="st-findings" rows={3} className="bg-white" value={findings} onChange={(e) => setFindings(e.target.value)}
              placeholder="e.g. Front brake pads worn to the metal; discs scored. Engine oil overdue." />
          </F>
          <div className="flex flex-wrap items-start gap-2">
            <Next id="next-findings" busy={busy} disabled={!findings.trim()} why="Write the findings first."
              onClick={() => run(() => updateGarageJob(job.jobId, { diagnosis: findings.trim() }), "Findings saved")}>
              {showEditFindings ? "Save findings" : "Save findings, go to estimate"}
            </Next>
            {showEditFindings && <Button variant="ghost" onClick={() => setEditFindings(false)}>Keep as is</Button>}
          </div>
        </>
      )}

      {/* 3. Estimate */}
      {step === "Estimate" && !showEditFindings && (
        <>
          <div className="rounded-md bg-white p-2 text-sm">
            <span className="text-slate-500">Findings:</span> {job.diagnosis}{" "}
            <button className="text-xs text-teal-700 underline" onClick={() => setEditFindings(true)}>change</button>
          </div>
          <div className="text-sm" data-testid="estimate-summary">
            {lines ? <>{lines} line{lines === 1 ? "" : "s"} in the list below · total <b>{money(job.totals.total)}</b></> : "No work or parts added yet: use “Add” in the list below."}
          </div>
          <div className="flex flex-wrap items-start gap-2">
            <Next id="next-estimate" busy={busy} disabled={!lines || !can("AwaitingApproval")} why="Add at least one line of work or parts below."
              onClick={() => { onPrintEstimate(); move("AwaitingApproval", null, "Estimate given to the customer") }}>
              Print estimate, give to customer
            </Next>
            <Button variant="outline" onClick={onPrintEstimate} disabled={!lines}><Printer className="h-4 w-4" /> Print only</Button>
          </div>
          {!requireApproval && can("InRepair") && (
            <button className="text-xs text-slate-600 underline" onClick={() => move("InRepair", "Started without written approval", "Repair started")}>
              Start repair without asking the customer (your settings allow it)</button>
          )}
        </>
      )}

      {/* 4. Approval */}
      {step === "Approval" && (
        <>
          <div className="rounded-md bg-white p-2 text-sm space-y-0.5">
            <div>Estimate: <b>{money(job.totals.total)}</b></div>
            <div className="text-xs text-slate-500">
              {job.totals.deposits > 0 ? `Deposit received: ${money(job.totals.deposits)}` : job.totals.suggestedDeposit > 0 ? `No deposit yet (usual: ${money(job.totals.suggestedDeposit)}); take it in the Money box.` : "No deposit taken."}
            </div>
          </div>
          <F label="How did the customer approve? (optional)">
            <Input id="st-approve-note" className="bg-white" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. In person, signed the estimate" />
          </F>
          <div className="flex flex-wrap items-start gap-2">
            <Next id="next-approve" busy={busy} disabled={!can("InRepair")} onClick={() => move("InRepair", note, "Approved: repair started")}>Customer approved, start repair</Next>
            <Button variant="outline" onClick={onPrintEstimate}><Printer className="h-4 w-4" /> Print estimate again</Button>
            {can("Diagnosing") && <Button variant="ghost" id="st-changes" onClick={() => move("Diagnosing", note || "Customer wants changes", "Back to the estimate")}>
              <Undo2 className="h-4 w-4" /> Customer wants changes</Button>}
          </div>
        </>
      )}

      {/* 5. In repair (and waiting for parts) */}
      {step === "Repair" && job.status === "InRepair" && (
        <>
          <div className="rounded-md bg-white p-2 space-y-1" data-testid="task-list">
            {job.lines.filter((l) => l.lineType === "Labour" || l.lineType === "Outside").map((l) => (
              <label key={l.lineId} className="flex items-center gap-2 text-sm">
                <input type="checkbox" data-testid="task-tick" checked={l.done} disabled={busy}
                  onChange={() => run(() => setGarageLineDone(job.jobId, l.lineId, !l.done))} />
                <span className={cn(l.done && "line-through text-slate-400")}>{l.description}</span>
                <span className="ml-auto text-xs text-slate-500">{l.lineType === "Outside" ? "outside" : l.staffName ?? "lead mechanic"}</span>
              </label>
            ))}
            {!job.lines.some((l) => l.lineType === "Labour" || l.lineType === "Outside") && <p className="text-xs text-slate-500">No work lines to tick.</p>}
          </div>
          <div className="flex flex-wrap items-start gap-2">
            <Next id="next-qc" busy={busy} disabled={left > 0 || extras > 0 || !can("QualityCheck")}
              why={extras > 0 ? "Extra work is waiting for the customer's approval (yellow box above)." : `${left} task${left === 1 ? "" : "s"} still to tick.`}
              onClick={() => move("QualityCheck", null, "Sent to quality check")}>All work done, quality check</Next>
            {can("WaitingParts") && <Button variant="outline" id="st-parts" onClick={() => setShowParts((x) => !x)}>Waiting for parts</Button>}
          </div>
          {showParts && (
            <div className="rounded-md border bg-white p-2 space-y-2">
              <div className="grid gap-2 sm:grid-cols-3">
                <F label="Which part"><Input id="wp-part" value={parts.part} onChange={(e) => setParts({ ...parts, part: e.target.value })} placeholder="e.g. Clutch plate" /></F>
                <F label="From where"><Input id="wp-from" value={parts.from} onChange={(e) => setParts({ ...parts, from: e.target.value })} placeholder="e.g. Abossey Okai" /></F>
                <F label="Expected"><Input id="wp-date" type="date" value={parts.expected} onChange={(e) => setParts({ ...parts, expected: e.target.value })} /></F>
              </div>
              <Button size="sm" id="wp-save" disabled={!parts.part.trim() || busy} className="bg-teal-600 hover:bg-teal-700"
                onClick={() => move("WaitingParts", [parts.part.trim(), parts.from.trim() && `from ${parts.from.trim()}`, parts.expected && `expected ${fmtBusinessDate(parts.expected)}`].filter(Boolean).join(", "), "Job paused: waiting for parts")}>
                Pause the job</Button>
            </div>
          )}
        </>
      )}
      {step === "Repair" && job.status === "WaitingParts" && (
        <>
          <div className="rounded-md bg-amber-50 p-2 text-sm text-amber-900">Paused, waiting for: <b>{lastNote("WaitingParts") ?? "a part"}</b></div>
          <p className="text-xs text-slate-500">When the part comes: if you bought it for stock, record it under Purchases and add it to the parts below.</p>
          <Next id="next-arrived" busy={busy} disabled={!can("InRepair")} onClick={() => move("InRepair", "Part arrived", "Back in repair")}>Part arrived, continue repair</Next>
        </>
      )}

      {/* 6. Quality check */}
      {step === "QualityCheck" && (
        <>
          <div className="rounded-md bg-white p-2 space-y-1" data-testid="qc-list">
            {QC_CHECKS.map((c, n) => (
              <label key={c} className="flex items-center gap-2 text-sm">
                <input type="checkbox" data-testid="qc-tick" checked={checks[n]} onChange={() => setChecks(checks.map((x, k) => (k === n ? !x : x)))} />{c}
              </label>
            ))}
          </div>
          <div className="flex flex-wrap items-start gap-2">
            <Next id="next-ready" busy={busy} disabled={checks.some((x) => !x) || !can("Ready")} why="Tick every check first."
              onClick={() => move("Ready", `Checked: ${QC_CHECKS.join("; ")}`, "Vehicle ready for pickup")}>Mark ready for pickup</Next>
            {can("InRepair") && <Button variant="outline" id="st-back" onClick={() => setShowBack((x) => !x)}><Undo2 className="h-4 w-4" /> Problem found</Button>}
          </div>
          {showBack && (
            <div className="flex flex-wrap gap-2">
              <Input id="st-back-note" className="max-w-sm bg-white" value={backNote} onChange={(e) => setBackNote(e.target.value)} placeholder="What still needs fixing?" />
              <Button size="sm" id="st-back-save" disabled={!backNote.trim() || busy} onClick={() => move("InRepair", backNote, "Back in repair")}>Back to repair</Button>
            </div>
          )}
        </>
      )}

      {/* 7. Ready & pay: the money box does the work; this shows what is left */}
      {step === "Ready" && (
        <>
          <ol className="rounded-md bg-white p-2 text-sm space-y-1" data-testid="ready-list">
            <li className={cn(job.billedAt ? "text-emerald-700" : "text-slate-800")}>{job.billedAt ? "✓" : "1."} Bill the job {job.billedAt ? `(${money(job.totals.total)})` : "(“Bill the job” in the Money box)"}</li>
            <li className={cn(job.billedAt && job.totals.balance <= 0 ? "text-emerald-700" : "text-slate-800")}>
              {job.billedAt && job.totals.balance <= 0 ? "✓" : "2."} Take the payment {job.billedAt && job.totals.balance > 0 ? `(still to pay ${money(job.totals.balance)})` : ""}</li>
            <li className="text-slate-800">3. Deliver the vehicle (“Deliver” in the Money box)</li>
          </ol>
          {!job.billedAt && can("InRepair") && (
            <button className="text-xs text-slate-600 underline" onClick={() => move("InRepair", "Reopened before billing", "Back in repair")}>Something else to fix? Back to repair</button>
          )}
        </>
      )}

      {/* 8. Completed */}
      {step === "Completed" && (
        <div className="text-sm space-y-1">
          <div>Delivered {job.deliveredDate ? fmtBusinessDate(job.deliveredDate) : ""}{job.onCredit ? " (on credit)" : ""}.
            {job.warrantyUntil ? ` Warranty until ${fmtBusinessDate(job.warrantyUntil)}.` : ""}
            {job.nextServiceDate ? ` Next service ${fmtBusinessDate(job.nextServiceDate)}.` : ""}</div>
          <Link className="text-xs text-teal-700 underline" href={`/generic-garage/new?vehicle=${job.vehicle.vehicleId}`}>Vehicle came back? Check it in again</Link>
        </div>
      )}

      {/* Cancel, on every open step that allows it */}
      {can("Cancelled") && (
        cancelling ? (
          <div className="flex flex-wrap gap-2 border-t border-teal-100 pt-2">
            <Input id="st-cancel-reason" className="max-w-sm bg-white" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why is the job cancelled?" />
            <Button size="sm" id="st-cancel-save" disabled={!reason.trim() || busy} className="bg-rose-600 hover:bg-rose-700" onClick={() => move("Cancelled", reason, "Job cancelled")}>Cancel the job</Button>
            <Button size="sm" variant="ghost" onClick={() => setCancelling(false)}>Keep it</Button>
            {job.totals.deposits > 0 && <p className="w-full text-xs text-amber-700">The deposit ({money(job.totals.deposits)}) stays as the customer's credit.</p>}
          </div>
        ) : (
          <button id="st-cancel" className="flex items-center gap-1 text-xs text-rose-700 hover:underline" onClick={() => setCancelling(true)}><X className="h-3 w-3" /> Cancel this job</button>
        )
      )}
    </div>
  )
}
