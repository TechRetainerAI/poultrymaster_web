"use client"

// Employee lifecycle actions for Business Office → Users & Permissions
// (migrations 636-638): the per-row "⋯" menu and its dialogs.
//
//  - Recover access: the admin re-enters their own password, then gets a
//    one-time code to read to the employee. Shown once, never stored.
//  - Sign out everywhere.
//  - Suspend / Reactivate (one company, optionally until a date).
//  - Terminate (one company, effective now or on a date; history kept).
//  - Rehire (a new employment period; NO earlier permissions come back).
//  - Account & Access: periods, open items, security history.
//  - Read-only access (734_Enock): per company, the person can still open
//    the pages their Staff Page Access allows but cannot change or export
//    anything there. Their ticks are kept, so switching it off restores them.
//
// Every rule (no self, no owner, only the org owner may act on an admin, the
// company must be the caller's) is enforced on the server. This file shows
// the server's answer in plain words and never pretends something happened.

import { useEffect, useMemo, useState } from "react"
import {
  AlertTriangle, Ban, CalendarClock, CheckCircle2, Clock, Copy, Eye, History, KeyRound, Loader2, LogOut,
  MoreHorizontal, PauseCircle, PlayCircle, RotateCcw, ShieldCheck, Trash2, UserX,
} from "lucide-react"
import { Switch } from "@/components/ui/switch"
import { ReasonSelect } from "@/components/ui/reason-select"
import { READ_ONLY_OFF_REASONS, READ_ONLY_ON_REASONS } from "@/lib/reversal-reasons"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useToast } from "@/hooks/use-toast"
import { assignRole, getIamRoles, getUserRoles, revokeRole } from "@/lib/api/iam"
import {
  getEmployeeAccount, getRecoveryEligibility, issueRecoveryCode, reactivateEmployee, rehireEmployee,
  revokeEmployeeSessions, setEmployeeReadOnly, suspendEmployee, terminateEmployee, reasonLabel,
  STATUS_BADGE, STATUS_LABEL, TERMINATION_REASONS,
  type EmployeeAccount, type EmployeeStatusRow, type EmploymentStatus, type ReadOnlyState, type RecoveryCode, type TerminationReason,
} from "@/lib/api/employee-access"

export type LifecycleAction = "recover" | "revoke" | "suspend" | "reactivate" | "terminate" | "rehire" | "account" | "readonly" | "delete"

export interface LifecyclePerson {
  id: string
  name: string
  userName?: string | null
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Local "YYYY-MM-DDTHH:mm" for <input type="datetime-local">. */
function localInputValue(d = new Date()) {
  const p = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}

function toIso(local: string): string | null {
  if (!local) return null
  const d = new Date(local)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

function fmtDateTime(v: string | null | undefined) {
  if (!v) return "—"
  const d = new Date(v)
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })
}

function fmtDate(v: string | null | undefined) {
  if (!v) return "—"
  const d = new Date(v)
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleDateString(undefined, { dateStyle: "medium" })
}

/** What the person's status looks like across companies, for the list. */
export function summarizeStatus(rows: EmployeeStatusRow[]): { status: EmploymentStatus; scheduled: boolean; label: string } {
  if (rows.length === 0) return { status: "active", scheduled: false, label: "Active" }
  const scheduled = rows.some((r) => r.status === "active" && !!r.accessEndsAt)
  const counts = { active: 0, suspended: 0, terminated: 0 }
  for (const r of rows) counts[r.status] += 1
  const status: EmploymentStatus = counts.active > 0 ? "active" : counts.suspended > 0 ? "suspended" : "terminated"
  const mixed = Object.values(counts).filter((n) => n > 0).length > 1
  return { status, scheduled, label: mixed ? `${STATUS_LABEL[status]} (mixed)` : STATUS_LABEL[status] }
}

export function StatusBadge({ rows }: { rows: EmployeeStatusRow[] }) {
  const s = summarizeStatus(rows)
  const detail = rows
    .map((r) => `${r.farmName}: ${STATUS_LABEL[r.status]}${r.accessEndsAt && r.status === "active" ? ` (ends ${fmtDate(r.accessEndsAt)})` : ""}${r.suspendedUntil && r.status === "suspended" ? ` (until ${fmtDate(r.suspendedUntil)})` : ""}`)
    .join("\n")
  return (
    <span className="inline-flex items-center gap-1.5" title={detail || undefined}>
      <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${STATUS_BADGE[s.status]}`}>
        {s.label}
      </span>
      {s.scheduled && (
        <span className="inline-flex items-center gap-1 rounded-full bg-orange-50 px-2 py-0.5 text-[11px] font-medium text-orange-700 ring-1 ring-orange-200">
          <CalendarClock className="h-3 w-3" aria-hidden /> Ending
        </span>
      )}
    </span>
  )
}

/** "Read only" next to the status, naming the companies on hover. Nothing when off everywhere. */
export function ReadOnlyBadge({ states }: { states: ReadOnlyState[] }) {
  const on = states.filter((s) => s.readOnly)
  if (on.length === 0) return null
  const all = on.length === states.length
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-800 ring-1 ring-sky-200"
      title={`Read only at: ${on.map((s) => s.farmName).join(", ")}`}
    >
      <Eye className="h-3 w-3" aria-hidden /> Read only{all || states.length <= 1 ? "" : ` (${on.length} of ${states.length})`}
    </span>
  )
}

// ---------------------------------------------------------------------------
// The "⋯" menu
// ---------------------------------------------------------------------------

export function EmployeeActionsMenu({
  rows, canDelete, onAction, compact, readOnly,
}: {
  rows: EmployeeStatusRow[]
  /** Delete is only for people who never signed in; the server checks again. */
  canDelete: boolean
  onAction: (a: LifecycleAction) => void
  compact?: boolean
  /** 734: this person's Read only switch per company; omit when the server has no 734. */
  readOnly?: ReadOnlyState[]
}) {
  const hasActive = rows.length === 0 || rows.some((r) => r.status === "active")
  const hasSuspended = rows.some((r) => r.status === "suspended")
  const hasScheduled = rows.some((r) => r.status === "active" && !!r.accessEndsAt)
  const hasTerminated = rows.some((r) => r.status === "terminated")

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className={compact ? "h-10 w-12" : "h-8 w-9 px-0"} aria-label="More actions">
          <MoreHorizontal className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Account &amp; access</DropdownMenuLabel>
        <DropdownMenuItem onSelect={() => onAction("account")}>
          <History className="mr-2 h-4 w-4" /> Employment &amp; security history
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => onAction("recover")}>
          <KeyRound className="mr-2 h-4 w-4" /> Recover access…
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => onAction("revoke")}>
          <LogOut className="mr-2 h-4 w-4" /> Sign out everywhere…
        </DropdownMenuItem>
        {readOnly && readOnly.length > 0 && (
          <DropdownMenuItem onSelect={() => onAction("readonly")}>
            <Eye className="mr-2 h-4 w-4" /> Read-only access…
            {readOnly.some((s) => s.readOnly) && <span className="ml-auto text-[11px] font-medium text-sky-700">On</span>}
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Employment</DropdownMenuLabel>
        {hasActive && (
          <DropdownMenuItem onSelect={() => onAction("suspend")}>
            <PauseCircle className="mr-2 h-4 w-4" /> Suspend…
          </DropdownMenuItem>
        )}
        {(hasSuspended || hasScheduled) && (
          <DropdownMenuItem onSelect={() => onAction("reactivate")}>
            <PlayCircle className="mr-2 h-4 w-4" /> {hasSuspended ? "Reactivate…" : "Cancel scheduled end…"}
          </DropdownMenuItem>
        )}
        {(hasActive || hasSuspended) && (
          <DropdownMenuItem onSelect={() => onAction("terminate")} className="text-red-600 focus:text-red-700">
            <UserX className="mr-2 h-4 w-4" /> Terminate employment…
          </DropdownMenuItem>
        )}
        {hasTerminated && (
          <DropdownMenuItem onSelect={() => onAction("rehire")}>
            <RotateCcw className="mr-2 h-4 w-4" /> Rehire…
          </DropdownMenuItem>
        )}
        {canDelete && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => onAction("delete")} className="text-red-600 focus:text-red-700">
              <Trash2 className="mr-2 h-4 w-4" /> Delete (never signed in)…
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

// ---------------------------------------------------------------------------
// Company picker shared by the dialogs
// ---------------------------------------------------------------------------

function CompanyPicker({
  rows, value, onChange, disabled,
}: { rows: EmployeeStatusRow[]; value: string; onChange: (v: string) => void; disabled?: boolean }) {
  if (rows.length <= 1) {
    const r = rows[0]
    return (
      <div className="rounded-md border bg-muted/40 px-3 py-2 text-sm">
        {r ? r.farmName : "—"}
      </div>
    )
  }
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger><SelectValue placeholder="Choose the company" /></SelectTrigger>
      <SelectContent>
        {rows.map((r) => (
          <SelectItem key={r.farmId} value={r.farmId}>
            {r.farmName} · {STATUS_LABEL[r.status]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

function ScopeNote({ rows, farmId }: { rows: EmployeeStatusRow[]; farmId: string }) {
  const others = rows.filter((r) => r.farmId !== farmId && r.status === "active")
  if (others.length === 0) return null
  return (
    <p className="text-xs text-muted-foreground">
      Only this company is affected. Their access to {others.map((o) => o.farmName).join(", ")} stays as it is.
    </p>
  )
}

function useFarmChoice(rows: EmployeeStatusRow[], open: boolean) {
  const [farmId, setFarmId] = useState("")
  useEffect(() => {
    if (open) setFarmId(rows[0]?.farmId ?? "")
  }, [open, rows])
  return [farmId, setFarmId] as const
}

// ---------------------------------------------------------------------------
// Dialogs
// ---------------------------------------------------------------------------

export function EmployeeLifecycleDialogs({
  person, action, rows, readOnly = [], onClose, onChanged, onRehired,
}: {
  person: LifecyclePerson | null
  action: LifecycleAction | null
  /** This person's status at each company the caller can see. */
  rows: EmployeeStatusRow[]
  /** 734: this person's Read only switch at each company the caller can see. */
  readOnly?: ReadOnlyState[]
  onClose: () => void
  /** Reload statuses after a change. */
  onChanged: () => void
  /** After a rehire: open the page-access editor for them. */
  onRehired: (farmId: string) => void
}) {
  const open = (a: LifecycleAction) => !!person && action === a

  return (
    <>
      <RecoverDialog open={open("recover")} person={person} rows={rows} onClose={onClose} />
      <RevokeDialog open={open("revoke")} person={person} rows={rows} onClose={onClose} onChanged={onChanged} />
      <SuspendDialog open={open("suspend")} person={person} rows={rows.filter((r) => r.status === "active")} allRows={rows} onClose={onClose} onChanged={onChanged} />
      <ReactivateDialog
        open={open("reactivate")}
        person={person}
        rows={rows.filter((r) => r.status === "suspended" || (r.status === "active" && !!r.accessEndsAt))}
        onClose={onClose}
        onChanged={onChanged}
      />
      <TerminateDialog open={open("terminate")} person={person} rows={rows.filter((r) => r.status !== "terminated")} allRows={rows} onClose={onClose} onChanged={onChanged} />
      <RehireDialog open={open("rehire")} person={person} rows={rows.filter((r) => r.status === "terminated")} onClose={onClose} onChanged={onChanged} onRehired={onRehired} />
      <AccountSheet open={open("account")} person={person} rows={rows} onClose={onClose} />
      <ReadOnlyDialog
        open={open("readonly")}
        person={person}
        // A terminated company has nothing left to restrict.
        states={readOnly.filter((s) => rows.find((r) => r.farmId === s.farmId)?.status !== "terminated")}
        onClose={onClose}
        onChanged={onChanged}
      />
    </>
  )
}

type DialogProps = {
  open: boolean
  person: LifecyclePerson | null
  rows: EmployeeStatusRow[]
  onClose: () => void
}

// --- Recover access -----------------------------------------------------------

function RecoverDialog({ open, person, rows, onClose }: DialogProps) {
  const [step, setStep] = useState<"check" | "confirm" | "code" | "refused">("check")
  const [refusal, setRefusal] = useState("")
  const [password, setPassword] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [issued, setIssued] = useState<RecoveryCode | null>(null)
  const [now, setNow] = useState(Date.now())
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!open || !person) return
    setStep("check"); setPassword(""); setError(""); setIssued(null); setCopied(false)
    let live = true
    void getRecoveryEligibility(person.id).then((r) => {
      if (!live) return
      if (r.ok && r.data.allowed) setStep("confirm")
      else { setRefusal(r.ok ? (r.data.reason || "You can't recover access for this person.") : r.message); setStep("refused") }
    })
    return () => { live = false }
  }, [open, person])

  useEffect(() => {
    if (step !== "code") return
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [step])

  const close = () => {
    // The code leaves memory with the dialog.
    setIssued(null); setPassword("")
    onClose()
  }

  const issue = async () => {
    if (!person || !password) return
    setBusy(true); setError("")
    const r = await issueRecoveryCode(person.id, password, rows[0]?.farmId ?? null)
    setBusy(false)
    setPassword("")
    if (r.ok) { setIssued(r.data); setStep("code"); return }
    setError(r.message)
  }

  const msLeft = issued ? new Date(issued.expiresAt).getTime() - now : 0
  const expired = !!issued && msLeft <= 0
  const mm = Math.max(0, Math.floor(msLeft / 60000))
  const ss = Math.max(0, Math.floor((msLeft % 60000) / 1000))

  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent className="sm:max-w-md" onInteractOutside={(e) => step === "code" && e.preventDefault()}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><KeyRound className="h-5 w-5 text-indigo-600" /> Recover access</DialogTitle>
          <DialogDescription>
            {person?.name}{person?.userName ? ` (${person.userName})` : ""}
          </DialogDescription>
        </DialogHeader>

        {step === "check" && (
          <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Checking…</div>
        )}

        {step === "refused" && (
          <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            <AlertTriangle className="mr-1.5 inline h-4 w-4" /> {refusal}
          </div>
        )}

        {step === "confirm" && (
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void issue() }}>
            <div className="rounded-md bg-muted/50 p-3 text-sm text-muted-foreground space-y-1.5">
              <p>You&apos;ll get a one-time code to give to this person, in person or by phone.</p>
              <p>They enter it at <span className="font-medium text-foreground">Sign in → Have a recovery code?</span> and choose their own new password. You never see it.</p>
              <p>The code works once and expires after 15 minutes. Their other devices are signed out when they use it.</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="rc-pass">Your password</Label>
              <Input
                id="rc-pass" type="password" autoComplete="current-password" value={password}
                onChange={(e) => setPassword(e.target.value)} disabled={busy} autoFocus
              />
              <p className="text-xs text-muted-foreground">To confirm it&apos;s really you, before a code is created.</p>
            </div>
            {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={close} disabled={busy}>Cancel</Button>
              <Button type="submit" disabled={busy || !password}>
                {busy ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Creating…</> : "Create recovery code"}
              </Button>
            </DialogFooter>
          </form>
        )}

        {step === "code" && issued && (
          <div className="space-y-4">
            <div className={`rounded-xl border-2 border-dashed p-5 text-center ${expired ? "border-slate-200 bg-slate-50" : "border-indigo-200 bg-indigo-50/50"}`}>
              <div className="text-xs uppercase tracking-wide text-muted-foreground">Recovery code for {issued.username}</div>
              <div className={`mt-2 select-all font-mono text-3xl font-semibold tracking-[0.25em] ${expired ? "text-slate-400 line-through" : "text-slate-900"}`} aria-live="off">
                {issued.code}
              </div>
              <div className={`mt-2 inline-flex items-center gap-1 text-sm ${expired ? "text-red-600" : "text-muted-foreground"}`}>
                <Clock className="h-3.5 w-3.5" aria-hidden />
                {expired ? "Expired. Create a new one if needed." : `Expires in ${mm}:${String(ss).padStart(2, "0")}`}
              </div>
            </div>
            <ul className="space-y-1 text-xs text-muted-foreground list-disc pl-4">
              <li>This code is shown only now. Closing this window removes it.</li>
              <li>Don&apos;t send it by group chat or email others can read.</li>
              <li>Creating another code cancels this one.</li>
            </ul>
            <DialogFooter className="gap-2">
              <Button
                type="button" variant="outline" disabled={expired}
                onClick={async () => { try { await navigator.clipboard.writeText(issued.code); setCopied(true) } catch { /* clipboard blocked */ } }}
              >
                {copied ? <><CheckCircle2 className="mr-2 h-4 w-4 text-emerald-600" /> Copied</> : <><Copy className="mr-2 h-4 w-4" /> Copy</>}
              </Button>
              <Button type="button" onClick={close}>Done</Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

// --- Sign out everywhere ------------------------------------------------------

function RevokeDialog({ open, person, rows, onClose, onChanged }: DialogProps & { onChanged: () => void }) {
  const { toast } = useToast()
  const [busy, setBusy] = useState(false)
  const run = async () => {
    if (!person) return
    const farmId = rows.find((r) => r.status === "active")?.farmId ?? rows[0]?.farmId
    if (!farmId) { toast({ title: "Not possible", description: "This person has no company with you.", variant: "destructive" }); return }
    setBusy(true)
    const r = await revokeEmployeeSessions(person.id, farmId)
    setBusy(false)
    if (!r.ok) { toast({ title: "Could not sign them out", description: r.message, variant: "destructive" }); return }
    toast({ title: "Signed out everywhere", description: `${person.name} has to sign in again on every device.` })
    onChanged(); onClose()
  }
  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><LogOut className="h-5 w-5" /> Sign out everywhere</DialogTitle>
          <DialogDescription>
            {person?.name} will be signed out on every phone and computer within a few seconds. Their access is not
            changed: they can sign in again straight away.
          </DialogDescription>
        </DialogHeader>
        <p className="text-xs text-muted-foreground">Use this for a lost phone or a shared computer someone forgot to sign out of.</p>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button onClick={run} disabled={busy}>
            {busy ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Signing out…</> : "Sign out everywhere"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// --- Suspend --------------------------------------------------------------------

function SuspendDialog({ open, person, rows, allRows, onClose, onChanged }: DialogProps & { allRows: EmployeeStatusRow[]; onChanged: () => void }) {
  const { toast } = useToast()
  const [farmId, setFarmId] = useFarmChoice(rows, open)
  const [startNow, setStartNow] = useState(true)
  const [startsAt, setStartsAt] = useState("")
  const [until, setUntil] = useState("")
  const [reason, setReason] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  useEffect(() => { if (open) { setStartNow(true); setStartsAt(localInputValue()); setUntil(""); setReason(""); setError("") } }, [open])

  const run = async () => {
    if (!person || !farmId) return
    setBusy(true); setError("")
    const r = await suspendEmployee(person.id, {
      farmId, startsAt: startNow ? null : toIso(startsAt), until: toIso(until), reason: reason.trim() || null,
    })
    setBusy(false)
    if (!r.ok) { setError(r.message); return }
    const farm = rows.find((x) => x.farmId === farmId)?.farmName ?? "this company"
    toast({
      title: startNow ? "Suspended" : "Suspension scheduled",
      description: startNow ? `${person.name} can no longer use ${farm}. Their open sessions there have ended.` : `${person.name} will be suspended at ${farm} on ${fmtDateTime(toIso(startsAt))}.`,
    })
    onChanged(); onClose()
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><PauseCircle className="h-5 w-5 text-amber-600" /> Suspend {person?.name}</DialogTitle>
          <DialogDescription>
            A pause, not an ending: their records and permissions are kept and you can reactivate them at any time.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5"><Label>Company</Label><CompanyPicker rows={rows} value={farmId} onChange={setFarmId} disabled={busy} /></div>
          <div className="space-y-2">
            <Label>Starts</Label>
            <div className="flex items-center gap-2">
              <Checkbox id="sus-now" checked={startNow} onCheckedChange={(v) => setStartNow(v === true)} disabled={busy} />
              <Label htmlFor="sus-now" className="font-normal">Now</Label>
            </div>
            {!startNow && <Input type="datetime-local" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} disabled={busy} />}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="sus-until">Until <span className="font-normal text-muted-foreground">(optional)</span></Label>
            <Input id="sus-until" type="datetime-local" value={until} onChange={(e) => setUntil(e.target.value)} disabled={busy} />
            <p className="text-xs text-muted-foreground">Leave empty to keep them suspended until you reactivate them.</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="sus-reason">Reason <span className="font-normal text-muted-foreground">(optional)</span></Label>
            <Input id="sus-reason" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} disabled={busy} placeholder="e.g. On leave pending investigation" />
          </div>
          <ScopeNote rows={allRows} farmId={farmId} />
          {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button onClick={run} disabled={busy || !farmId} className="bg-amber-600 hover:bg-amber-700">
            {busy ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Saving…</> : startNow ? "Suspend now" : "Schedule suspension"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// --- Reactivate / cancel a scheduled end -----------------------------------------

function ReactivateDialog({ open, person, rows, onClose, onChanged }: DialogProps & { onChanged: () => void }) {
  const { toast } = useToast()
  const [farmId, setFarmId] = useFarmChoice(rows, open)
  const [reason, setReason] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  useEffect(() => { if (open) { setReason(""); setError("") } }, [open])
  const row = rows.find((r) => r.farmId === farmId)
  const isScheduled = row?.status === "active"

  const run = async () => {
    if (!person || !farmId) return
    setBusy(true); setError("")
    const r = await reactivateEmployee(person.id, { farmId, reason: reason.trim() || null })
    setBusy(false)
    if (!r.ok) { setError(r.message); return }
    toast({
      title: isScheduled ? "Scheduled end cancelled" : "Reactivated",
      description: isScheduled ? `${person.name} keeps their access to ${row?.farmName}.` : `${person.name} can use ${row?.farmName} again, with the same permissions as before the suspension.`,
    })
    onChanged(); onClose()
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><PlayCircle className="h-5 w-5 text-emerald-600" /> {isScheduled ? "Cancel scheduled end" : "Reactivate"} {person?.name}</DialogTitle>
          <DialogDescription>
            {isScheduled
              ? `Their access was due to end on ${fmtDateTime(row?.accessEndsAt)}. Cancelling keeps them working as now.`
              : row?.suspendedUntil
                ? `Suspended until ${fmtDateTime(row.suspendedUntil)}. Reactivating ends the suspension now.`
                : "Ends the suspension now. Their permissions are as they were."}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5"><Label>Company</Label><CompanyPicker rows={rows} value={farmId} onChange={setFarmId} disabled={busy} /></div>
          <div className="space-y-1.5">
            <Label htmlFor="re-reason">Note <span className="font-normal text-muted-foreground">(optional)</span></Label>
            <Input id="re-reason" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} disabled={busy} />
          </div>
          {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>Close</Button>
          <Button onClick={run} disabled={busy || !farmId}>
            {busy ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Saving…</> : isScheduled ? "Cancel the end" : "Reactivate"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// --- Terminate ------------------------------------------------------------------

const KIND_LABEL: Record<string, string> = {
  employee_loans: "Loans or advances still being repaid",
}

function TerminateDialog({ open, person, rows, allRows, onClose, onChanged }: DialogProps & { allRows: EmployeeStatusRow[]; onChanged: () => void }) {
  const { toast } = useToast()
  const [farmId, setFarmId] = useFarmChoice(rows, open)
  const [effective, setEffective] = useState("")
  const [reason, setReason] = useState<TerminationReason | "">("")
  const [notes, setNotes] = useState("")
  const [revokeNow, setRevokeNow] = useState(true)
  const [confirmText, setConfirmText] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [account, setAccount] = useState<EmployeeAccount | null>(null)

  useEffect(() => {
    if (!open) return
    setEffective(localInputValue()); setReason(""); setNotes(""); setRevokeNow(true); setConfirmText(""); setError("")
  }, [open])

  useEffect(() => {
    if (!open || !person || !farmId) return
    let live = true
    setAccount(null)
    void getEmployeeAccount(person.id, farmId).then((r) => { if (live && r.ok) setAccount(r.data) })
    return () => { live = false }
  }, [open, person, farmId])

  const effectiveIso = toIso(effective)
  const future = !!effectiveIso && new Date(effectiveIso).getTime() > Date.now() + 60_000
  const farmName = rows.find((r) => r.farmId === farmId)?.farmName ?? ""
  const outstanding = (account?.outstanding ?? []).filter((o) => o.itemCount > 0)
  const ready = !!farmId && !!effectiveIso && !!reason && confirmText.trim().toUpperCase() === "TERMINATE"

  const run = async () => {
    if (!person || !ready || !effectiveIso || !reason) return
    setBusy(true); setError("")
    const r = await terminateEmployee(person.id, { farmId, effectiveAt: effectiveIso, revokeAccessNow: revokeNow, reason, notes: notes.trim() || null })
    setBusy(false)
    if (!r.ok) { setError(r.message); return }
    toast({
      title: future && !revokeNow ? "Termination scheduled" : "Employment ended",
      description: future && !revokeNow
        ? `${person.name} keeps access to ${farmName} until ${fmtDateTime(effectiveIso)}.`
        : `${person.name} can no longer use ${farmName}. Their records are kept.`,
    })
    onChanged(); onClose()
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-red-700"><UserX className="h-5 w-5" /> Terminate employment</DialogTitle>
          <DialogDescription>
            {person?.name}&apos;s employment ends at the company you choose. Everything they recorded stays, and the
            history shows who ended it and why. They can be rehired later, starting with no permissions.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5"><Label>Company</Label><CompanyPicker rows={rows} value={farmId} onChange={setFarmId} disabled={busy} /></div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="t-when">Employment ends</Label>
              <Input id="t-when" type="datetime-local" value={effective} onChange={(e) => setEffective(e.target.value)} disabled={busy} />
            </div>
            <div className="space-y-1.5">
              <Label>Reason</Label>
              <Select value={reason} onValueChange={(v) => setReason(v as TerminationReason)} disabled={busy}>
                <SelectTrigger><SelectValue placeholder="Choose a reason" /></SelectTrigger>
                <SelectContent>
                  {TERMINATION_REASONS.map((r) => <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>

          {future && (
            <div className="flex items-start gap-2 rounded-md border p-3">
              <Checkbox id="t-now" checked={revokeNow} onCheckedChange={(v) => setRevokeNow(v === true)} disabled={busy} className="mt-0.5" />
              <div>
                <Label htmlFor="t-now" className="font-normal">End their access now</Label>
                <p className="text-xs text-muted-foreground">
                  {revokeNow
                    ? "They are signed out of this company straight away; the employment end date stays as entered."
                    : `They keep working until ${fmtDateTime(effectiveIso)}, then lose access automatically.`}
                </p>
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="t-notes">Notes <span className="font-normal text-muted-foreground">(optional, kept in the history)</span></Label>
            <Textarea id="t-notes" rows={2} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} disabled={busy} />
          </div>

          <div className="rounded-md border bg-muted/30 p-3">
            <div className="mb-1.5 text-sm font-medium">Before you finish</div>
            {!account ? (
              <div className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Checking open items…</div>
            ) : outstanding.length === 0 ? (
              <p className="flex items-center gap-1.5 text-xs text-emerald-700"><CheckCircle2 className="h-3.5 w-3.5" /> Nothing outstanding found at {farmName}.</p>
            ) : (
              <ul className="space-y-1 text-xs">
                {outstanding.map((o) => (
                  <li key={o.kind} className="flex items-center gap-1.5 text-amber-800">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    {KIND_LABEL[o.kind] ?? o.kind.replace(/_/g, " ")}: {o.itemCount} ({o.balance.toLocaleString(undefined, { maximumFractionDigits: 2 })} owed)
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-1.5 text-[11px] text-muted-foreground">Final pay and returned equipment are not checked here.</p>
          </div>

          <ScopeNote rows={allRows} farmId={farmId} />

          <div className="space-y-1.5">
            <Label htmlFor="t-confirm">Type <span className="font-mono font-semibold">TERMINATE</span> to confirm</Label>
            <Input id="t-confirm" value={confirmText} onChange={(e) => setConfirmText(e.target.value)} disabled={busy} autoComplete="off" />
          </div>

          {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button onClick={run} disabled={busy || !ready} className="bg-red-600 hover:bg-red-700">
            {busy ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Saving…</> : future && !revokeNow ? "Schedule termination" : "Terminate employment"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// --- Rehire ----------------------------------------------------------------------

function RehireDialog({
  open, person, rows, onClose, onChanged, onRehired,
}: DialogProps & { onChanged: () => void; onRehired: (farmId: string) => void }) {
  const { toast } = useToast()
  const [farmId, setFarmId] = useFarmChoice(rows, open)
  const [startedOn, setStartedOn] = useState("")
  const [notes, setNotes] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  useEffect(() => {
    if (open) { setStartedOn(new Date().toISOString().slice(0, 10)); setNotes(""); setError("") }
  }, [open])

  const run = async () => {
    if (!person || !farmId) return
    setBusy(true); setError("")
    const r = await rehireEmployee(person.id, { farmId, startedOn: startedOn || null, notes: notes.trim() || null })
    setBusy(false)
    if (!r.ok) { setError(r.message); return }
    const farm = rows.find((x) => x.farmId === farmId)?.farmName ?? "the company"
    toast({ title: "Rehired", description: `${person.name} is back at ${farm} with no permissions yet. Choose what they can use.` })
    onChanged(); onClose(); onRehired(farmId)
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><RotateCcw className="h-5 w-5 text-indigo-600" /> Rehire {person?.name}</DialogTitle>
          <DialogDescription>
            Starts a new employment period with the same sign-in. Their earlier permissions are <strong>not</strong> brought
            back: you choose them again next.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5"><Label>Company</Label><CompanyPicker rows={rows} value={farmId} onChange={setFarmId} disabled={busy} /></div>
          <div className="space-y-1.5">
            <Label htmlFor="rh-start">Start date</Label>
            <Input id="rh-start" type="date" value={startedOn} onChange={(e) => setStartedOn(e.target.value)} disabled={busy} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="rh-notes">Notes <span className="font-normal text-muted-foreground">(optional)</span></Label>
            <Input id="rh-notes" value={notes} maxLength={1000} onChange={(e) => setNotes(e.target.value)} disabled={busy} />
          </div>
          {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button onClick={run} disabled={busy || !farmId}>
            {busy ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Saving…</> : "Rehire and choose access"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// --- Read-only access (734_Enock) ---------------------------------------------------
// One switch per company. The switches are a form: nothing changes until Save,
// so an administrator can set several companies and give one reason. The
// server decides who may (owner, or Staff Page Access edit) and refuses the
// owner, yourself and a terminated company; its words are shown as they are.

function ReadOnlyDialog({
  open, person, states, onClose, onChanged,
}: {
  open: boolean
  person: LifecyclePerson | null
  states: ReadOnlyState[]
  onClose: () => void
  onChanged: () => void
}) {
  const { toast } = useToast()
  const [want, setWant] = useState<Record<string, boolean>>({})
  const [reason, setReason] = useState("")
  const [busy, setBusy] = useState(false)
  const [errors, setErrors] = useState<string[]>([])
  // The built-in Auditor role (741: view and export only) as a ready-made page
  // set: read-only blocks changes and exports, Auditor decides what they see.
  // Per company: null = cannot tell (role list unreadable, or no right to
  // manage roles), so the option is not offered there.
  const [auditorId, setAuditorId] = useState<number | null>(null)
  const [held, setHeld] = useState<Record<string, { id: number; orgWide: boolean } | null | undefined>>({})
  const [wantAud, setWantAud] = useState<Record<string, boolean>>({})

  useEffect(() => {
    if (!open) return
    setWant(Object.fromEntries(states.map((s) => [s.farmId, s.readOnly])))
    setReason("")
    setErrors([])
    setAuditorId(null); setHeld({}); setWantAud({})
    if (!person) return
    let cancelled = false
    void (async () => {
      const roles = await getIamRoles(states[0]?.farmId)
      const aud = roles?.find((r) => r.roleKey === "sys-auditor" && r.isActive)
      if (cancelled || !aud) return
      const per = await Promise.all(states.map((s) => getUserRoles(s.farmId, person.id)))
      if (cancelled) return
      const h: Record<string, { id: number; orgWide: boolean } | null | undefined> = {}
      states.forEach((s, i) => {
        const list = per[i]
        if (list === null) { h[s.farmId] = undefined; return }
        const a = list.find((r) => r.roleId === aud.roleId)
        h[s.farmId] = a ? { id: a.id, orgWide: a.isOrgWide } : null
      })
      setAuditorId(aud.roleId)
      setHeld(h)
      setWantAud(Object.fromEntries(states.map((s) => [s.farmId, !!h[s.farmId]])))
    })()
    return () => { cancelled = true }
    // Seed once per opening; a reload behind the dialog must not undo the admin's choices.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const changes = states.filter((s) => (want[s.farmId] ?? s.readOnly) !== s.readOnly)
  // Company-level Auditor assignments only; an organisation-wide one is managed in Access Management.
  const audChanges = auditorId === null ? [] : states.filter((s) => {
    const h = held[s.farmId]
    if (h === undefined || h?.orgWide) return false
    return (wantAud[s.farmId] ?? false) !== !!h
  })
  const total = changes.length + audChanges.length
  const turningOn = changes.some((s) => !s.readOnly)
  const allOn = states.length > 0 && states.every((s) => want[s.farmId])
  const allOff = states.every((s) => !want[s.farmId])

  const setAll = (v: boolean) => setWant(Object.fromEntries(states.map((s) => [s.farmId, v])))

  const save = async () => {
    if (!person || total === 0) return
    setBusy(true); setErrors([])
    const failed: string[] = []
    let done = 0
    // One company at a time: each is its own decision on the server, and a
    // refusal at one company must not hide that the others went through.
    for (const s of changes) {
      const on = !s.readOnly
      const r = await setEmployeeReadOnly(person.id, { farmId: s.farmId, readOnly: on, reason: reason.trim() || null })
      if (r.ok) done += 1
      else failed.push(`${s.farmName}: ${r.message}`)
    }
    for (const s of audChanges) {
      const h = held[s.farmId]
      const r = wantAud[s.farmId]
        ? await assignRole({ userId: person.id, roleId: auditorId!, farmId: s.farmId })
        : await revokeRole(h!.id, s.farmId)
      if (r.success) done += 1
      else failed.push(`${s.farmName} (Auditor role): ${r.message || "you may not manage roles in this company"}`)
    }
    setBusy(false)
    if (done > 0) {
      onChanged()
      toast({
        title: "Read-only access updated",
        description: `${person.name}: ${done} ${done === 1 ? "change" : "changes"} saved. It applies to their next action; no sign-out needed.`,
      })
    }
    if (failed.length > 0) { setErrors(failed); return }
    onClose()
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Eye className="h-5 w-5 text-sky-600" /> Read-only access: {person?.name}</DialogTitle>
          <DialogDescription>
            While it is on for a company, {person?.name ?? "they"} can open the pages ticked in their Staff Page Access there,
            but cannot add, edit, delete, approve, reverse or export anything. Their ticks are kept, so switching it
            off gives them their usual access back. Tick <strong>Auditor role</strong> to let them see every page instead
            of only their ticked ones.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {states.length === 0 ? (
            <p className="rounded-md border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
              This person has no company here where read-only can be set.
            </p>
          ) : (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label>Companies</Label>
                {states.length > 1 && (
                  <div className="flex gap-1.5">
                    <Button type="button" variant="outline" size="sm" className="h-7 text-xs" disabled={busy || allOn} onClick={() => setAll(true)}>All read-only</Button>
                    <Button type="button" variant="outline" size="sm" className="h-7 text-xs" disabled={busy || allOff} onClick={() => setAll(false)}>None</Button>
                  </div>
                )}
              </div>
              <div className="divide-y rounded-lg border">
                {states.map((s) => {
                  const on = want[s.farmId] ?? s.readOnly
                  const id = `ro-${s.farmId}`
                  const h = held[s.farmId]
                  const audOn = wantAud[s.farmId] ?? false
                  // Offered where read-only is on, or where they already hold it (so it can be taken off).
                  const showAud = auditorId !== null && h !== undefined && (on || !!h)
                  return (
                    <div key={s.farmId} className={on ? "bg-sky-50/60" : ""}>
                    <div className="flex items-center gap-3 px-3 py-2.5">
                      <div className="min-w-0 flex-1">
                        <Label htmlFor={id} className="block truncate font-medium">{s.farmName}</Label>
                        <p className="text-xs text-muted-foreground">
                          {on ? "Read only: can look, cannot change" : "Usual access"}
                          {s.readOnly && s.changedAt ? ` · on since ${fmtDate(s.changedAt)}` : ""}
                          {on !== s.readOnly ? " · not saved yet" : ""}
                        </p>
                      </div>
                      <Switch
                        id={id}
                        checked={on}
                        disabled={busy}
                        onCheckedChange={(v) => setWant((w) => ({ ...w, [s.farmId]: v === true }))}
                        aria-label={`Read only at ${s.farmName}`}
                      />
                    </div>
                    {showAud && (
                      <label className="flex items-start gap-2 px-3 pb-2.5 text-xs text-slate-700">
                        <Checkbox
                          checked={audOn}
                          disabled={busy || !!h?.orgWide}
                          onCheckedChange={(v) => setWantAud((w) => ({ ...w, [s.farmId]: v === true }))}
                          aria-label={`Auditor role at ${s.farmName}`}
                          className="mt-0.5"
                        />
                        <span>
                          <span className="font-medium">Auditor role</span>: see every page here, view only
                          {h?.orgWide ? " · given for every company in Access Management" : ""}
                          {!h?.orgWide && audOn !== !!h ? " · not saved yet" : ""}
                          {!on && audOn ? <span className="block text-amber-700">Without read-only, Auditor can still export.</span> : null}
                        </span>
                      </label>
                    )}
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {changes.length > 0 && (
            <div className="space-y-1.5">
              <Label htmlFor="ro-reason">Reason <span className="font-normal text-muted-foreground">(optional)</span></Label>
              <ReasonSelect
                id="ro-reason"
                options={turningOn ? READ_ONLY_ON_REASONS : READ_ONLY_OFF_REASONS}
                value={reason}
                onChange={setReason}
                disabled={busy}
              />
              <p className="text-xs text-muted-foreground">Kept in their employment &amp; security history.</p>
            </div>
          )}

          {errors.length > 0 && (
            <div role="alert" className="space-y-1 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
              {errors.map((e) => <p key={e}>{e}</p>)}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button onClick={save} disabled={busy || total === 0}>
            {busy ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Saving…</> : total === 0 ? "No changes" : `Save ${total} ${total === 1 ? "change" : "changes"}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// --- Account & Access panel --------------------------------------------------------

const EVENT_LABEL: Record<string, string> = {
  "Session/Login": "Signed in",
  "Session/LoginFail": "Failed sign-in",
  "Session/Logout": "Signed out",
  "Session/Idle": "Signed out for inactivity",
  "Session/Expire": "Session reached its time limit",
  "Session/Revoke": "Session ended",
  "Session/RevokeAll": "Signed out everywhere",
  "Recovery/Issue": "Recovery code created",
  "Recovery/Use": "Recovery code entered",
  "Recovery/Complete": "Password changed with a recovery code",
  "Password/Change": "Password changed",
  "Employment/Suspend": "Suspended",
  "Employment/Reactivate": "Reactivated",
  "Employment/Terminate": "Employment ended",
  "Employment/Rehire": "Rehired",
  "Employment/ReadOnly": "Read-only access switched on",
  "Employment/ReadWrite": "Read-only access switched off",
}

function eventLabel(e: { entity: string; operation: string }) {
  return EVENT_LABEL[`${e.entity}/${e.operation}`] ?? `${e.entity} · ${e.operation}`
}

function AccountSheet({ open, person, rows, onClose }: DialogProps) {
  const [farmId, setFarmId] = useFarmChoice(rows, open)
  const [data, setData] = useState<EmployeeAccount | null>(null)
  const [error, setError] = useState("")

  useEffect(() => {
    if (!open || !person) return
    let live = true
    setData(null); setError("")
    void getEmployeeAccount(person.id, farmId || null).then((r) => {
      if (!live) return
      if (r.ok) setData(r.data)
      else setError(r.message)
    })
    return () => { live = false }
  }, [open, person, farmId])

  const periods = useMemo(() => [...(data?.periods ?? [])].sort((a, b) => b.startedOn.localeCompare(a.startedOn)), [data])

  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full sm:max-w-xl overflow-y-auto">
        <SheetHeader>
          <SheetTitle className="flex items-center gap-2"><ShieldCheck className="h-5 w-5 text-indigo-600" /> Account &amp; access</SheetTitle>
          <SheetDescription>{person?.name}{person?.userName ? ` · ${person.userName}` : ""}</SheetDescription>
        </SheetHeader>

        <div className="space-y-6 px-4 pb-8">
          <section>
            <h3 className="mb-2 text-sm font-semibold">Status by company</h3>
            {rows.length === 0 ? <p className="text-sm text-muted-foreground">No companies.</p> : (
              <ul className="divide-y rounded-md border">
                {rows.map((r) => (
                  <li key={r.farmId} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                    <span className="font-medium">{r.farmName}</span>
                    <span className="flex items-center gap-2">
                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${STATUS_BADGE[r.status]}`}>{STATUS_LABEL[r.status]}</span>
                      {r.status === "active" && r.accessEndsAt && <span className="text-xs text-orange-700">{r.accessEndStatus === "suspended" ? "Suspension" : "Ends"} {fmtDateTime(r.accessEndsAt)}</span>}
                      {r.status === "suspended" && r.suspendedUntil && <span className="text-xs text-muted-foreground">until {fmtDateTime(r.suspendedUntil)}</span>}
                    </span>
                    {r.statusReason && <span className="w-full text-xs text-muted-foreground">{r.statusReason}</span>}
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-2 text-xs text-muted-foreground">Last sign-in: {fmtDateTime(rows.map((r) => r.lastLoginAt).find(Boolean) ?? null)}</p>
          </section>

          {error && <p role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
          {!data && !error && <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>}

          {data && (
            <>
              <section>
                <h3 className="mb-2 text-sm font-semibold">Employment periods</h3>
                {periods.length === 0 ? <p className="text-sm text-muted-foreground">None recorded.</p> : (
                  <ol className="space-y-2">
                    {periods.map((p) => (
                      <li key={p.id} className="rounded-md border px-3 py-2 text-sm">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium">{p.farmName}</span>
                          <span className="text-xs text-muted-foreground">
                            {fmtDate(p.startedOn)} → {p.endRecordedAt ? fmtDate(p.endedOn) : p.endsAt ? `ends ${fmtDate(p.endsAt)}` : "now"}
                          </span>
                        </div>
                        {p.endReason && <div className="mt-0.5 text-xs text-muted-foreground">{reasonLabel(p.endReason)}{p.endNotes ? ` · ${p.endNotes}` : ""}</div>}
                      </li>
                    ))}
                  </ol>
                )}
              </section>

              {rows.length > 1 && (
                <section className="space-y-1.5">
                  <Label>Open items at</Label>
                  <CompanyPicker rows={rows} value={farmId} onChange={setFarmId} />
                </section>
              )}
              <section>
                <h3 className="mb-2 text-sm font-semibold">Open items{rows.length === 1 ? ` at ${rows[0].farmName}` : ""}</h3>
                {data.outstanding.filter((o) => o.itemCount > 0).length === 0 ? (
                  <p className="flex items-center gap-1.5 text-sm text-emerald-700"><CheckCircle2 className="h-4 w-4" /> Nothing outstanding.</p>
                ) : (
                  <ul className="space-y-1 text-sm">
                    {data.outstanding.filter((o) => o.itemCount > 0).map((o) => (
                      <li key={o.kind} className="flex items-center gap-1.5 text-amber-800">
                        <AlertTriangle className="h-4 w-4" />
                        {KIND_LABEL[o.kind] ?? o.kind.replace(/_/g, " ")}: {o.itemCount} ({o.balance.toLocaleString(undefined, { maximumFractionDigits: 2 })} owed)
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section>
                <h3 className="mb-2 text-sm font-semibold">Security history</h3>
                {!data.historyVisible ? (
                  <p className="flex items-center gap-1.5 text-sm text-muted-foreground"><Ban className="h-4 w-4" /> You need View Security History to see this.</p>
                ) : data.history.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Nothing yet.</p>
                ) : (
                  <ol className="relative space-y-3 border-l pl-4">
                    {data.history.map((e, i) => (
                      <li key={i} className="text-sm">
                        <span className={`absolute -left-[5px] mt-1.5 h-2.5 w-2.5 rounded-full ${e.outcome === "refused" || e.outcome === "failure" ? "bg-red-500" : "bg-slate-300"}`} aria-hidden />
                        <div className="font-medium">{eventLabel(e)}{e.outcome === "refused" ? <span className="ml-1.5 text-xs font-normal text-red-600">refused</span> : null}</div>
                        <div className="text-xs text-muted-foreground">
                          {fmtDateTime(e.occurredAt)}
                          {e.farmName ? ` · ${e.farmName}` : ""}
                          {e.actorName ? ` · by ${e.actorName}` : ""}
                        </div>
                        {e.detail && <div className="text-xs text-muted-foreground">{e.detail}</div>}
                      </li>
                    ))}
                  </ol>
                )}
              </section>
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}
