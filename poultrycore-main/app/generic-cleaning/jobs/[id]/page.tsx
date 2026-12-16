"use client"

// Cleaning -> one job (migration 678). Follows the job through its life:
//   Booked      edit the booking (date, times, instructions, discount), the crew, the services;
//               take a deposit; Start job (needs a cleaner); Cancel (deposit stays as the client's credit).
//   In progress the supervisor ticks the checklist, adds extras agreed on site ("2 extra rugs") and the
//               supplies used; Finish & bill.
//   Done        the bill is one Generic sale (deposits applied); the supplies used are one Internal Use
//               record (stock down, cost in P&L). Take the rest of the payment; book a free re-clean.
// Every rule is checked by the server; its message is shown as it comes.

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useParams, useRouter } from "next/navigation"
import {
  Ban, CheckCircle2, ClipboardList, Loader2, MapPin, Package, Pencil, Phone, Play, Plus, Printer, RotateCcw,
  Trash2, Users, Wallet,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useToast } from "@/hooks/use-toast"
import { Card, CleaningShell, F, NativeSelect, StatusBadge } from "@/components/generic/cleaning/cleaning-shell"
import { useGarageConfirm } from "@/components/generic/garage/garage-confirm"
import {
  addCleanLine, addCleanTask, cancelCleanJob, completeCleanJob, deleteCleanLine, deleteCleanSupply, deleteCleanTask,
  getCleanJob, getCleanServices, getCrewDay, payCleanJob, saveCleanSupply, setCleanTaskDone, startCleanJob, updateCleanJob,
  type CleanJob, type CleanService, type CrewDayRow,
} from "@/lib/api/generic-cleaning"
import { getCashAccounts, getProducts, type GenericCashAccount, type GenericProduct } from "@/lib/api/generic"
import { dayLabel, overlaps, PAY_METHODS, timeRange } from "@/lib/generic/cleaning"
import { companyToday, fmtBusinessDate } from "@/lib/regional/business-time"
import { fmtMoney } from "@/lib/currency"
import { cn } from "@/lib/utils"

const n2 = (x: number) => Math.round(x * 100) / 100

export default function CleaningJobPage() {
  const { id } = useParams<{ id: string }>()
  const jobId = Number(id)
  const router = useRouter()
  const { toast } = useToast()
  const [ask, confirmCard] = useGarageConfirm()
  const [job, setJob] = useState<CleanJob | null>(null)
  const [missing, setMissing] = useState(false)
  const [services, setServices] = useState<CleanService[]>([])
  const [products, setProducts] = useState<GenericProduct[]>([])
  const [accounts, setAccounts] = useState<GenericCashAccount[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [line, setLine] = useState({ mode: "service" as "service" | "extra", serviceId: "", description: "", quantity: "1", unitPrice: "" })
  const [task, setTask] = useState("")
  const [supply, setSupply] = useState({ productId: "", quantity: "" })
  const [pay, setPay] = useState({ amount: "", method: "Cash", accountId: "", reference: "" })
  const [edit, setEdit] = useState<null | { date: string; start: string; end: string; instructions: string; discount: string }>(null)
  const [crewEdit, setCrewEdit] = useState<number[] | null>(null)
  const [crewDay, setCrewDay] = useState<CrewDayRow[]>([])
  const [finish, setFinish] = useState<null | { note: string }>(null)
  const [cancel, setCancel] = useState<null | { reason: string }>(null)

  const load = useCallback(() => {
    getCleanJob(jobId).then((j) => { setJob(j); setMissing(false) })
      .catch((e) => { setMissing(true); toast({ title: "Could not load the job", description: e?.message, variant: "destructive" }) })
  }, [jobId, toast])

  useEffect(() => {
    load()
    getCleanServices().then(setServices).catch(() => undefined)
    getProducts().then((p) => setProducts(p.filter((x) => x.isActive !== false))).catch(() => undefined)
    getCashAccounts().then((a) => { const act = a.filter((x) => x.isActive); setAccounts(act); if (act[0]) setPay((p) => ({ ...p, accountId: String(act[0].genericCashAccountId) })) }).catch(() => undefined)
  }, [load])

  const run = async (key: string, fn: () => Promise<unknown>, ok?: string) => {
    setBusy(key)
    try { await fn(); if (ok) toast({ title: ok }); load(); return true }
    catch (e: any) { toast({ title: "Not done", description: e?.message, variant: "destructive" }); return false }
    finally { setBusy(null) }
  }

  if (missing && !job) return <CleaningShell title="Job not found"><p className="text-sm text-slate-500">This job does not exist or belongs to another company. <Link className="text-teal-700 underline" href="/generic-cleaning">Back to the schedule</Link></p></CleaningShell>
  if (!job) return <CleaningShell title="Loading…"><div className="flex items-center gap-2 text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div></CleaningShell>

  const open = job.status === "Booked" || job.status === "InProgress"
  const t = job.totals
  const undone = job.tasks.filter((x) => !x.done).length
  const suppliesEstimate = n2(job.supplies.reduce((s, x) => s + x.quantity * x.costPrice, 0))

  const addLine = () => {
    if (line.mode === "service" && !line.serviceId) { toast({ title: "Choose the service", variant: "destructive" }); return }
    if (line.mode === "extra" && !line.description.trim()) { toast({ title: "Describe the extra work", variant: "destructive" }); return }
    run("line", () => addCleanLine(job.jobId, line.mode === "service"
      ? { lineType: "AddOn", serviceId: Number(line.serviceId), quantity: Number(line.quantity) || 1, unitPrice: line.unitPrice === "" ? null : Number(line.unitPrice) }
      : { lineType: "Extra", description: line.description.trim(), quantity: Number(line.quantity) || 1, unitPrice: Number(line.unitPrice) || 0 }),
      job.status === "InProgress" ? "Extra added" : "Added").then((ok) => ok && setLine({ mode: line.mode, serviceId: "", description: "", quantity: "1", unitPrice: "" }))
  }

  const openCrew = () => {
    setCrewEdit([...job.crew].sort((a, b) => Number(b.isLead) - Number(a.isLead)).map((c) => c.staffId))
    getCrewDay(job.scheduledDate).then(setCrewDay).catch(() => setCrewDay([]))
  }

  const takePayment = async () => {
    const amt = Number(pay.amount)
    if (!(amt > 0)) { toast({ title: "Enter the amount", variant: "destructive" }); return }
    if (!pay.accountId) { toast({ title: "Choose where the money went", variant: "destructive" }); return }
    const kind = job.status === "Completed" ? "payment" : "deposit"
    const acc = accounts.find((a) => String(a.genericCashAccountId) === pay.accountId)
    if (!(await ask({
      title: `Record this ${kind}?`, tone: "money", confirmLabel: `Record ${kind}`,
      facts: [{ label: "Amount", value: fmtMoney(amt) }, { label: "Method", value: pay.method }, { label: "Into", value: acc?.accountName ?? "" }],
      message: kind === "deposit" ? "It goes into the cash account now and waits as the client's credit until the job is finished." : undefined,
    }))) return
    run("pay", () => payCleanJob(job.jobId, { amount: amt, method: pay.method, date: companyToday(), cashAccountId: Number(pay.accountId), reference: pay.reference || null }),
      kind === "deposit" ? "Deposit recorded" : "Payment recorded").then((ok) => ok && setPay((p) => ({ ...p, amount: "", reference: "" })))
  }

  const doFinish = async () => {
    if (!finish) return
    if (undone > 0 && !finish.note.trim()) { toast({ title: "Write why some tasks are not ticked", variant: "destructive" }); return }
    setBusy("finish")
    try {
      const r = await completeCleanJob(job.jobId, finish.note.trim() || null)
      setFinish(null)
      toast({ title: r.total > 0 ? `Finished and billed ${fmtMoney(r.total)}` : "Finished (no charge)",
        description: r.creditApplied > 0 ? `Deposit of ${fmtMoney(r.creditApplied)} applied.` : undefined })
      load()
    } catch (e: any) { toast({ title: "Could not finish", description: e?.message, variant: "destructive" }) }
    finally { setBusy(null) }
  }

  const print = () => {
    const w = window.open("", "_blank", "width=420,height=640")
    if (!w) return
    const rows = job.lines.map((l) => `<tr><td>${l.description}${l.quantity !== 1 ? ` × ${l.quantity}` : ""}</td><td style="text-align:right">${l.covered ? "covered" : fmtMoney(l.amount)}</td></tr>`).join("")
    w.document.write(`<html><head><title>${job.jobNumber}</title><style>body{font-family:sans-serif;font-size:13px;padding:16px}td{padding:3px 0}table{width:100%}</style></head><body>
      <h3 style="margin:0">${job.jobNumber}</h3><div>${fmtBusinessDate(job.scheduledDate)} · ${job.customerName ?? ""}</div><div>${job.siteName ?? ""}</div><hr/>
      <table>${rows}</table><hr/><table>
      ${t.discount > 0 ? `<tr><td>Discount</td><td style="text-align:right">-${fmtMoney(t.discount)}</td></tr>` : ""}
      ${t.tax > 0 ? `<tr><td>Tax</td><td style="text-align:right">${fmtMoney(t.tax)}</td></tr>` : ""}
      <tr><td><b>Total</b></td><td style="text-align:right"><b>${fmtMoney(t.total)}</b></td></tr>
      <tr><td>Paid</td><td style="text-align:right">${fmtMoney(t.paid)}</td></tr>
      <tr><td>Balance</td><td style="text-align:right">${fmtMoney(t.balance)}</td></tr></table>
      </body></html>`)
    w.document.close(); w.print()
  }

  const actions = (
    <>
      {job.status === "Booked" && (
        <Button id="job-start" disabled={!!busy} onClick={() => run("start", () => startCleanJob(job.jobId), "Job started")} className="bg-indigo-600 hover:bg-indigo-700">
          <Play className="h-4 w-4" /> Start job
        </Button>
      )}
      {open && (
        <Button id="job-finish" disabled={!!busy} onClick={() => setFinish({ note: "" })} className="bg-emerald-600 hover:bg-emerald-700">
          <CheckCircle2 className="h-4 w-4" /> Finish & bill
        </Button>
      )}
      {job.status === "Completed" && (
        <>
          <Button variant="outline" onClick={print}><Printer className="h-4 w-4" /> Receipt</Button>
          <Link href={`/generic-cleaning/new?reclean=${job.jobId}`}><Button variant="outline" id="job-reclean"><RotateCcw className="h-4 w-4" /> Book a re-clean</Button></Link>
        </>
      )}
      {open && <Button variant="outline" className="text-rose-600" onClick={() => setCancel({ reason: "" })}><Ban className="h-4 w-4" /> Cancel job</Button>}
    </>
  )

  return (
    <CleaningShell title={`${job.jobNumber} · ${job.customerName ?? ""}`} subtitle={`${dayLabel(job.scheduledDate)}${timeRange(job) ? ` · ${timeRange(job)}` : ""}`} actions={actions}>
      {confirmCard}
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <StatusBadge status={job.status} />
        {job.subscriptionId && <span className="rounded-full bg-violet-100 px-2 py-0.5 text-xs text-violet-800">Contract {job.subscriptionNumber ?? ""}: package paid by the contract</span>}
        {job.recleanOfJobId && <span className="rounded-full bg-fuchsia-100 px-2 py-0.5 text-xs text-fuchsia-800">Free re-clean of <Link className="underline" href={`/generic-cleaning/jobs/${job.recleanOfJobId}`}>{job.recleanOfJobNumber}</Link></span>}
        {job.seriesCount > 1 && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-700">One of {job.seriesCount} repeat visits</span>}
        {job.recleans.map((r) => <Link key={r.jobId} href={`/generic-cleaning/jobs/${r.jobId}`} className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-800 underline">Re-clean {r.jobNumber}</Link>)}
        {job.status === "Cancelled" && job.cancelReason && <span className="text-rose-700">Cancelled: {job.cancelReason}</span>}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card title="Where" actions={open && <Button size="sm" variant="outline" onClick={() => setEdit({ date: job.scheduledDate.slice(0, 10), start: job.startTime ?? "", end: job.endTime ?? "", instructions: job.instructions ?? "", discount: String(job.discount || "") })}><Pencil className="h-3.5 w-3.5" /> Edit booking</Button>}>
            <div className="grid gap-2 sm:grid-cols-2 text-sm">
              <div>
                <div className="font-medium">{job.customerName}</div>
                {job.customerPhone && <a href={`tel:${job.customerPhone}`} className="flex items-center gap-1 text-teal-700"><Phone className="h-3.5 w-3.5" />{job.customerPhone}</a>}
              </div>
              <div>
                {job.site ? (
                  <>
                    <div className="flex items-center gap-1 font-medium"><MapPin className="h-3.5 w-3.5 text-teal-600" />{job.site.siteName} <span className="text-xs text-slate-500">· {job.site.siteType}</span></div>
                    <div className="text-slate-600">{[job.site.address, job.site.landmark].filter(Boolean).join(" · ")}</div>
                    {job.site.contactName && <div className="text-xs text-slate-500">On site: {job.site.contactName}{job.site.contactPhone ? ` · ${job.site.contactPhone}` : ""}</div>}
                  </>
                ) : <span className="text-slate-500">No place recorded</span>}
              </div>
            </div>
            {(job.site?.accessNotes || job.instructions) && (
              <div className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900 space-y-0.5">
                {job.site?.accessNotes && <div><b>Access:</b> {job.site.accessNotes}</div>}
                {job.instructions && <div><b>This visit:</b> {job.instructions}</div>}
              </div>
            )}
          </Card>

          <Card title="Services">
            <div className="divide-y rounded-md border text-sm">
              {job.lines.map((l) => (
                <div key={l.lineId} className="flex items-center gap-2 px-3 py-2">
                  <span className="flex-1">{l.description}{l.quantity !== 1 ? <span className="text-slate-500"> × {l.quantity}</span> : null}
                    <span className="ml-2 text-xs text-slate-400">{l.lineType === "Package" ? "package" : l.lineType === "AddOn" ? "add-on" : "extra"}</span>
                    {l.isExtra && <span className="ml-1 rounded bg-amber-100 px-1 text-xs text-amber-800">added on site</span>}
                  </span>
                  {l.covered ? <span className="text-xs text-violet-700">{job.recleanOfJobId ? "free" : "by contract"} ({fmtMoney(l.amount)})</span>
                    : <span className="font-medium">{fmtMoney(l.amount)}</span>}
                  {open && job.lines.length > 1 && (
                    <button title="Remove" className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                      onClick={async () => { if (await ask({ title: `Remove “${l.description}”?`, tone: "danger", confirmLabel: "Remove" })) run("del", () => deleteCleanLine(job.jobId, l.lineId)) }}>
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              ))}
            </div>
            {open && (
              <div className="space-y-2 rounded-md border border-dashed p-3">
                <div className="flex gap-3 text-sm">
                  <label className="flex items-center gap-1.5"><input type="radio" className="accent-teal-600" checked={line.mode === "service"} onChange={() => setLine({ ...line, mode: "service" })} /> From the service menu</label>
                  <label className="flex items-center gap-1.5"><input type="radio" className="accent-teal-600" checked={line.mode === "extra"} onChange={() => setLine({ ...line, mode: "extra" })} /> Other extra work</label>
                </div>
                <div className="grid grid-cols-[1fr_4rem_6rem_auto] gap-2 items-end">
                  {line.mode === "service" ? (
                    <F label="Service">
                      <NativeSelect id="job-line-svc" value={line.serviceId} onChange={(v) => setLine({ ...line, serviceId: v, unitPrice: String(services.find((s) => String(s.serviceId) === v)?.price ?? "") })}>
                        <option value="">Choose…</option>
                        {services.map((s) => <option key={s.serviceId} value={s.serviceId}>{s.serviceName}</option>)}
                      </NativeSelect>
                    </F>
                  ) : (
                    <F label="What was asked"><Input id="job-line-desc" value={line.description} placeholder="Wash 2 extra rugs" onChange={(e) => setLine({ ...line, description: e.target.value })} /></F>
                  )}
                  <F label="Qty"><Input type="number" min={1} value={line.quantity} onChange={(e) => setLine({ ...line, quantity: e.target.value })} /></F>
                  <F label="Price each"><Input id="job-line-price" type="number" min={0} value={line.unitPrice} onChange={(e) => setLine({ ...line, unitPrice: e.target.value })} /></F>
                  <Button id="job-line-add" variant="outline" disabled={busy === "line"} onClick={addLine}><Plus className="h-4 w-4" /> Add</Button>
                </div>
                {job.status === "InProgress" && <p className="text-xs text-slate-500">Added now = an extra agreed on site; it shows apart on the bill.</p>}
              </div>
            )}
          </Card>

          <Card title={<span className="flex items-center gap-2"><ClipboardList className="h-4 w-4 text-teal-600" /> Checklist {job.tasks.length > 0 && <span className="text-xs font-normal text-slate-500">{job.tasks.length - undone} of {job.tasks.length} done</span>}</span>}>
            {job.tasks.length === 0 && <p className="text-sm text-slate-500">No checklist. Add tasks below, or set a checklist for the service under Cleaning settings.</p>}
            <div className="space-y-1">
              {job.tasks.map((x) => (
                <div key={x.taskId} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" className="h-4 w-4 accent-teal-600" checked={x.done} disabled={!open || busy === `t${x.taskId}`} data-testid="task-tick"
                    onChange={(e) => run(`t${x.taskId}`, () => setCleanTaskDone(job.jobId, x.taskId, e.target.checked))} />
                  <span className={cn("flex-1", x.done && "text-slate-400 line-through")}>{x.task}</span>
                  {x.done && x.doneBy && <span className="text-xs text-slate-400">{x.doneBy}</span>}
                  {open && <button title="Remove" className="rounded p-1 text-slate-300 hover:text-rose-600" onClick={() => run("tdel", () => deleteCleanTask(job.jobId, x.taskId))}><Trash2 className="h-3.5 w-3.5" /></button>}
                </div>
              ))}
            </div>
            {open && (
              <div className="flex gap-2">
                <Input id="job-task" value={task} placeholder="Add a task for this visit" onChange={(e) => setTask(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter" && task.trim()) run("task", () => addCleanTask(job.jobId, task.trim())).then((ok) => ok && setTask("")) }} />
                <Button variant="outline" disabled={!task.trim()} onClick={() => run("task", () => addCleanTask(job.jobId, task.trim())).then((ok) => ok && setTask(""))}><Plus className="h-4 w-4" /></Button>
              </div>
            )}
          </Card>

          <Card title={<span className="flex items-center gap-2"><Package className="h-4 w-4 text-teal-600" /> Supplies used</span>}>
            {job.supplies.length === 0 && <p className="text-sm text-slate-500">None recorded. Add the detergent, bleach, polish… used on this job so its cost shows in your profit.</p>}
            <div className="space-y-1 text-sm">
              {job.supplies.map((s) => (
                <div key={s.supplyId} className="flex items-center gap-2">
                  <span className="flex-1">{s.productName} <span className="text-slate-500">× {s.quantity} {s.unit ?? ""}</span></span>
                  <span className="text-slate-600">{fmtMoney(n2(s.quantity * s.costPrice))}</span>
                  {open && <button title="Remove" className="rounded p-1 text-slate-300 hover:text-rose-600" onClick={() => run("sdel", () => deleteCleanSupply(job.jobId, s.supplyId))}><Trash2 className="h-3.5 w-3.5" /></button>}
                </div>
              ))}
            </div>
            {open && (
              <>
                <div className="grid grid-cols-[1fr_6rem_auto] gap-2 items-end">
                  <F label="Supply from stock">
                    <NativeSelect id="job-supply" value={supply.productId} onChange={(v) => setSupply({ ...supply, productId: v })}>
                      <option value="">Choose…</option>
                      {products.map((p) => <option key={p.genericProductId} value={p.genericProductId}>{p.productName} ({p.currentStock} {p.unitOfMeasure ?? ""} in stock)</option>)}
                    </NativeSelect>
                  </F>
                  <F label="Quantity"><Input id="job-supply-qty" type="number" min={0} step="any" value={supply.quantity} onChange={(e) => setSupply({ ...supply, quantity: e.target.value })} /></F>
                  <Button variant="outline" disabled={!supply.productId || !(Number(supply.quantity) > 0)}
                    onClick={() => run("sup", () => saveCleanSupply(job.jobId, Number(supply.productId), Number(supply.quantity))).then((ok) => ok && setSupply({ productId: "", quantity: "" }))}>
                    <Plus className="h-4 w-4" />
                  </Button>
                </div>
                <p className="text-xs text-slate-500">Taken out of stock when the job is finished (one Internal Use record), so the cost reaches Profit & Loss. Buy supplies under Purchases.</p>
              </>
            )}
            {job.internalUsageId && <p className="text-xs text-emerald-700">Posted to stock as Internal Use #{job.internalUsageId}.</p>}
          </Card>
        </div>

        <div className="space-y-4">
          <Card title={<span className="flex items-center gap-2"><Users className="h-4 w-4 text-teal-600" /> Crew</span>} actions={open && <Button size="sm" variant="outline" onClick={openCrew}><Pencil className="h-3.5 w-3.5" /> Change</Button>}>
            {job.crew.length === 0 ? <p className="text-sm text-rose-600">No cleaner assigned yet.</p> : (
              <ul className="text-sm space-y-1">{job.crew.map((c) => <li key={c.staffId}>{c.name}{c.isLead && job.crew.length > 1 ? <span className="text-xs text-teal-700"> · lead</span> : null}</li>)}</ul>
            )}
          </Card>

          <Card title={<span className="flex items-center gap-2"><Wallet className="h-4 w-4 text-teal-600" /> Money</span>} className="mb-[calc(4.5rem+env(safe-area-inset-bottom))] lg:mb-0">
            <dl className="text-sm space-y-1">
              {t.covered > 0 && <div className="flex justify-between text-violet-700"><dt>{job.recleanOfJobId ? "Free re-clean" : "Paid by the contract"}</dt><dd>{fmtMoney(t.covered)}</dd></div>}
              <div className="flex justify-between"><dt>Charged services</dt><dd>{fmtMoney(t.subtotal)}</dd></div>
              {t.extras > 0 && <div className="flex justify-between text-xs text-slate-500"><dt>of which extras on site</dt><dd>{fmtMoney(t.extras)}</dd></div>}
              {t.discount > 0 && <div className="flex justify-between"><dt>Discount</dt><dd>-{fmtMoney(t.discount)}</dd></div>}
              {t.tax > 0 && <div className="flex justify-between"><dt>Tax ({t.taxPct}%)</dt><dd>{fmtMoney(t.tax)}</dd></div>}
              <div className="flex justify-between border-t pt-1 font-semibold"><dt>{job.status === "Completed" ? "Billed" : "Total"}</dt><dd>{fmtMoney(t.total)}</dd></div>
              <div className="flex justify-between"><dt>{job.status === "Completed" ? "Paid" : "Deposits taken"}</dt><dd>{fmtMoney(t.paid)}</dd></div>
              <div className={cn("flex justify-between font-semibold", t.balance > 0 ? "text-rose-600" : "text-emerald-700")}><dt>{job.status === "Completed" ? "Still owed" : "Left to pay"}</dt><dd>{fmtMoney(t.balance)}</dd></div>
              {(job.supplies.length > 0) && <div className="flex justify-between text-xs text-slate-500"><dt>Supplies cost</dt><dd>{fmtMoney(job.internalUsageId ? t.suppliesCost : suppliesEstimate)}</dd></div>}
            </dl>
            {job.status === "Completed" && job.receiptNumber && <p className="text-xs text-slate-500">Sale {job.receiptNumber} on {fmtBusinessDate(job.billedDate ?? job.scheduledDate)}{job.creditApplied > 0 ? `, deposit ${fmtMoney(job.creditApplied)} applied` : ""}.</p>}

            {job.status !== "Cancelled" && (job.status !== "Completed" || t.balance > 0) && t.total > 0 && (
              <div className="space-y-2 rounded-md border p-3">
                <div className="text-xs font-medium text-slate-600">{job.status === "Completed" ? "Take a payment" : `Take a deposit${t.suggestedDeposit > 0 && t.paid === 0 ? ` (usual ${fmtMoney(t.suggestedDeposit)})` : ""}`}</div>
                <div className="grid grid-cols-2 gap-2">
                  <F label="Amount"><Input id="job-pay-amt" type="number" min={0} value={pay.amount} placeholder={String(job.status === "Completed" ? t.balance : t.suggestedDeposit || "")} onChange={(e) => setPay({ ...pay, amount: e.target.value })} /></F>
                  <F label="Method"><NativeSelect value={pay.method} onChange={(v) => setPay({ ...pay, method: v })}>{PAY_METHODS.map((m) => <option key={m}>{m}</option>)}</NativeSelect></F>
                  <F label="Into">
                    <NativeSelect id="job-pay-acc" value={pay.accountId} onChange={(v) => setPay({ ...pay, accountId: v })}>
                      <option value="">Choose…</option>
                      {accounts.map((a) => <option key={a.genericCashAccountId} value={a.genericCashAccountId}>{a.accountName}</option>)}
                    </NativeSelect>
                  </F>
                  <F label="Reference"><Input value={pay.reference} onChange={(e) => setPay({ ...pay, reference: e.target.value })} /></F>
                </div>
                <Button id="job-pay" className="w-full bg-teal-600 hover:bg-teal-700" disabled={busy === "pay"} onClick={takePayment}>
                  {busy === "pay" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wallet className="h-4 w-4" />} Record {job.status === "Completed" ? "payment" : "deposit"}
                </Button>
              </div>
            )}
            {job.payments.length > 0 && (
              <div className="space-y-1 text-xs">
                {job.payments.map((p) => (
                  <div key={p.id} className="flex justify-between text-slate-600">
                    <span>{fmtBusinessDate(p.date)} · {p.kind} · {p.method}{p.reference ? ` (${p.reference})` : ""}</span><span>{fmtMoney(p.amount)}</span>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card title="History">
            <ol className="space-y-1.5 text-xs">
              {job.history.map((h, i) => (
                <li key={i} className="text-slate-600">
                  <span className="text-slate-400">{new Date(h.at + "Z").toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
                  {" · "}{h.note ?? (h.to ? `→ ${h.to}` : "")}{h.by ? <span className="text-slate-400"> · {h.by}</span> : null}
                </li>
              ))}
            </ol>
          </Card>
        </div>
      </div>

      {/* Edit booking */}
      <Dialog open={!!edit} onOpenChange={(o) => { if (!o) setEdit(null) }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>Edit booking</DialogTitle></DialogHeader>
          {edit && (
            <div className="space-y-3">
              <div className="grid grid-cols-3 gap-2">
                <F label="Date"><Input type="date" value={edit.date} onChange={(e) => setEdit({ ...edit, date: e.target.value })} /></F>
                <F label="Start"><Input type="time" value={edit.start} onChange={(e) => setEdit({ ...edit, start: e.target.value })} /></F>
                <F label="End"><Input type="time" value={edit.end} onChange={(e) => setEdit({ ...edit, end: e.target.value })} /></F>
              </div>
              {!job.recleanOfJobId && <F label="Discount"><Input type="number" min={0} value={edit.discount} onChange={(e) => setEdit({ ...edit, discount: e.target.value })} /></F>}
              <F label="Instructions for the crew"><Textarea rows={2} value={edit.instructions} onChange={(e) => setEdit({ ...edit, instructions: e.target.value })} /></F>
              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={() => setEdit(null)}>Cancel</Button>
                <Button className="bg-teal-600 hover:bg-teal-700" disabled={busy === "edit"}
                  onClick={() => run("edit", () => updateCleanJob(job.jobId, { scheduledDate: edit.date, startTime: edit.start, endTime: edit.end, instructions: edit.instructions, discount: Number(edit.discount) || 0 }), "Booking updated").then((ok) => ok && setEdit(null))}>
                  Save
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Crew */}
      <Dialog open={!!crewEdit} onOpenChange={(o) => { if (!o) setCrewEdit(null) }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>Crew for {dayLabel(job.scheduledDate)}</DialogTitle></DialogHeader>
          {crewEdit && (
            <div className="space-y-3">
              <div className="max-h-80 overflow-y-auto divide-y rounded-md border">
                {crewDay.map((row) => {
                  const on = crewEdit.includes(row.staffId)
                  const clash = row.jobs.filter((x) => x.jobId !== job.jobId && x.status !== "Completed" && overlaps(x, job))
                  return (
                    <label key={row.staffId} className={cn("flex items-center gap-2 px-3 py-2 text-sm cursor-pointer", on && "bg-teal-50")}>
                      <input type="checkbox" className="h-4 w-4 accent-teal-600" checked={on}
                        onChange={() => setCrewEdit(on ? crewEdit.filter((x) => x !== row.staffId) : [...crewEdit, row.staffId])} />
                      <span className="flex-1">{row.name}{on && crewEdit[0] === row.staffId && crewEdit.length > 1 && <span className="text-xs text-teal-700"> (lead)</span>}</span>
                      {clash.length > 0 && <span className="text-xs text-amber-700">busy: {clash.map((x) => x.jobNumber).join(", ")}</span>}
                    </label>
                  )
                })}
              </div>
              <p className="text-xs text-slate-500">The first one ticked leads the crew.</p>
              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={() => setCrewEdit(null)}>Cancel</Button>
                <Button className="bg-teal-600 hover:bg-teal-700" disabled={busy === "crew"}
                  onClick={() => run("crew", () => updateCleanJob(job.jobId, { crew: crewEdit.map((staffId, i) => ({ staffId, isLead: i === 0 })) }), "Crew saved").then((ok) => ok && setCrewEdit(null))}>
                  Save crew
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Finish & bill */}
      <Dialog open={!!finish} onOpenChange={(o) => { if (!o) setFinish(null) }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>Finish {job.jobNumber} and bill it?</DialogTitle></DialogHeader>
          {finish && (
            <div className="space-y-3 text-sm">
              <dl className="rounded-md bg-slate-50 p-3 space-y-1">
                <div className="flex justify-between"><dt>Bill</dt><dd className="font-semibold">{fmtMoney(t.total)}</dd></div>
                {t.deposits > 0 && <div className="flex justify-between"><dt>Deposit to apply</dt><dd>-{fmtMoney(Math.min(t.deposits, t.total))}</dd></div>}
                <div className="flex justify-between"><dt>Client will still owe</dt><dd>{fmtMoney(Math.max(t.total - t.deposits, 0))}</dd></div>
                {job.supplies.length > 0 && <div className="flex justify-between text-slate-500"><dt>Supplies taken out of stock</dt><dd>{fmtMoney(suppliesEstimate)}</dd></div>}
              </dl>
              <p className="text-xs text-slate-500">
                {t.total > 0 ? "This makes one sale for the client (Sales, Profit & Loss, Customer balances)." : "Nothing is charged for this visit."} The job then can no longer change.
              </p>
              {undone > 0 && <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800">{undone} checklist task(s) are not ticked. Write why below.</p>}
              <F label={undone > 0 ? "Note (required)" : "Note (optional)"}>
                <Textarea id="job-finish-note" rows={2} value={finish.note} onChange={(e) => setFinish({ note: e.target.value })} />
              </F>
              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={() => setFinish(null)}>Not yet</Button>
                <Button id="job-finish-yes" className="bg-emerald-600 hover:bg-emerald-700" disabled={busy === "finish"} onClick={doFinish}>
                  {busy === "finish" ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} Finish & bill
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Cancel */}
      <Dialog open={!!cancel} onOpenChange={(o) => { if (!o) setCancel(null) }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>Cancel {job.jobNumber}?</DialogTitle></DialogHeader>
          {cancel && (
            <div className="space-y-3 text-sm">
              {t.paid > 0 && <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800">The deposit of {fmtMoney(t.paid)} stays as the client's credit: it is used on their next bill, or refunded from Customer balances.</p>}
              <F label="Reason"><Textarea id="job-cancel-reason" rows={2} value={cancel.reason} onChange={(e) => setCancel({ reason: e.target.value })} /></F>
              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={() => setCancel(null)}>Keep the job</Button>
                <Button className="bg-rose-600 hover:bg-rose-700" disabled={!cancel.reason.trim() || busy === "cancel"}
                  onClick={() => run("cancel", () => cancelCleanJob(job.jobId, cancel.reason.trim()), "Job cancelled").then((ok) => { if (ok) { setCancel(null); router.refresh() } })}>
                  Cancel the job
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </CleaningShell>
  )
}
