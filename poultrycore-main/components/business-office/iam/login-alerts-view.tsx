"use client"

// Access Management → Security → Login Alerts (migration 639).
//
// Sign-ins are ALWAYS recorded in the Activity Log; this screen only decides
// whether the owner (and confirmed extra addresses) also get an email. Turning
// alerts off never stops the recording.
//
// The server decides who may read or change this (owner, or Manage Login
// Alerts); the page disables what it knows will be refused, nothing more.
import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Loader2, Mail, Plus, RotateCw, Save, Trash2, AlertTriangle } from "lucide-react"
import { useToast } from "@/hooks/use-toast"
import { useAuthStore } from "@/lib/store/auth-store"
import {
  addLoginAlertRecipient, getLoginAlertSettings, removeLoginAlertRecipient, resendLoginAlertConfirmation,
  saveLoginAlertSettings, type LoginAlertSettings,
} from "@/lib/api/login-alerts"
import { formatDate } from "./shared"

export function LoginAlertsView({ farmId }: { farmId: string | null }) {
  const { toast } = useToast()
  const activeFarmId = useAuthStore((s) => s.activeFarmId)
  const companyId = farmId || activeFarmId || (typeof window !== "undefined" ? localStorage.getItem("farmId") : null)

  const [settings, setSettings] = useState<LoginAlertSettings | null>(null)
  const [draft, setDraft] = useState({ enabled: false, notifyOwner: true, includeIp: false })
  const [canManage, setCanManage] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [saving, setSaving] = useState(false)
  const [newEmail, setNewEmail] = useState("")
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(async () => {
    // These are organisation settings: with no company open (Business Office)
    // the server uses the owner's own organisation.
    setLoading(true)
    setError("")
    try {
      const s = await getLoginAlertSettings(companyId || null)
      setSettings(s)
      setDraft({ enabled: s.enabled, notifyOwner: s.notifyOwner, includeIp: s.includeIp })
      setCanManage(!!s.canManage)
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load login alert settings.")
    } finally {
      setLoading(false)
    }
  }, [companyId])

  useEffect(() => { void load() }, [load])

  const dirty = !!settings && (draft.enabled !== settings.enabled || draft.notifyOwner !== settings.notifyOwner || draft.includeIp !== settings.includeIp)

  async function save() {
    setSaving(true)
    try {
      const res = await saveLoginAlertSettings(companyId || null, draft)
      if (!res.success) { toast({ title: "Could not save", description: res.message, variant: "destructive" }); return }
      toast({ title: "Login alert settings saved", description: draft.enabled ? "Emails go out for each new sign-in." : "No emails. Sign-ins are still recorded in the Activity Log." })
      await load()
    } finally { setSaving(false) }
  }

  async function add() {
    if (!newEmail.trim()) return
    setBusy("add")
    try {
      const res = await addLoginAlertRecipient(companyId || null, newEmail.trim())
      if (!res.success) { toast({ title: "Could not add address", description: res.message, variant: "destructive" }); return }
      toast({ title: "Confirmation email sent", description: `${newEmail.trim()} gets alerts once its owner confirms.` })
      setNewEmail("")
      await load()
    } finally { setBusy(null) }
  }

  async function remove(id: number, email: string) {
    setBusy(`rm-${id}`)
    try {
      const res = await removeLoginAlertRecipient(companyId || null, id)
      if (!res.success) { toast({ title: "Could not remove", description: res.message, variant: "destructive" }); return }
      toast({ title: "Address removed", description: email })
      await load()
    } finally { setBusy(null) }
  }

  async function resend(id: number) {
    setBusy(`rs-${id}`)
    try {
      const res = await resendLoginAlertConfirmation(companyId || null, id)
      toast(res.success
        ? { title: "Confirmation email sent again" }
        : { title: "Could not resend", description: res.message, variant: "destructive" })
    } finally { setBusy(null) }
  }

  if (loading) return <div className="flex items-center gap-2 text-slate-500 p-8"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
  if (error || !settings) {
    return (
      <Card><CardContent className="p-6 text-sm text-slate-600 flex items-start gap-2">
        <AlertTriangle className="h-4 w-4 text-amber-600 mt-0.5 shrink-0" />
        <span>{error || "Login alert settings are unavailable."}</span>
      </CardContent></Card>
    )
  }

  const ownerReachable = !!settings.ownerEmail && settings.ownerEmailConfirmed
  const confirmedExtras = settings.recipients.filter((r) => !r.pending).length
  const nobodyGetsIt = draft.enabled && !(draft.notifyOwner && ownerReachable) && confirmedExtras === 0

  return (
    <div className="space-y-4">
      <Card><CardContent className="p-4 space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="font-semibold text-slate-900">Login Activity Notifications</div>
            <p className="text-sm text-slate-600 mt-0.5">Get an email when someone signs in to your organization.</p>
          </div>
          <Switch
            checked={draft.enabled}
            onCheckedChange={(v) => setDraft((d) => ({ ...d, enabled: v }))}
            disabled={!canManage}
            aria-label="Email notifications for successful logins"
          />
        </div>
        <p className="text-xs text-slate-500">
          Every sign-in is recorded in the{" "}
          <Link href="/audit-logs" className="text-blue-600 hover:underline">Activity Log</Link>{" "}
          whether this is on or off
          {settings.recordingSince ? <> (recorded since {formatDate(settings.recordingSince)})</> : null}.
          Failed sign-ins are recorded but never emailed.
        </p>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex items-start gap-3 rounded-md border p-3">
            <Switch
              checked={draft.notifyOwner}
              onCheckedChange={(v) => setDraft((d) => ({ ...d, notifyOwner: v }))}
              disabled={!canManage}
            />
            <span className="text-sm">
              <span className="font-medium text-slate-900">Email the owner</span>
              <span className="block text-xs text-slate-500">
                {settings.ownerEmail
                  ? <>{settings.ownerEmail}{!settings.ownerEmailConfirmed && " — not confirmed, so nothing is sent to it"}</>
                  : "The owner account has no email address."}
              </span>
            </span>
          </label>
          <label className="flex items-start gap-3 rounded-md border p-3">
            <Switch
              checked={draft.includeIp}
              onCheckedChange={(v) => setDraft((d) => ({ ...d, includeIp: v }))}
              disabled={!canManage}
            />
            <span className="text-sm">
              <span className="font-medium text-slate-900">Include the IP address</span>
              <span className="block text-xs text-slate-500">Off by default. The Activity Log keeps it either way.</span>
            </span>
          </label>
        </div>

        {nobodyGetsIt && (
          <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            Alerts are on but no confirmed address will receive them. Turn on “Email the owner” or add an address below.
          </div>
        )}

        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-slate-500">
            {settings.updatedAt ? <>Last changed {formatDate(settings.updatedAt)}{settings.updatedBy ? ` by ${settings.updatedBy}` : ""}</> : "Never changed: alerts are off."}
          </span>
          <Button size="sm" onClick={save} disabled={!canManage || !dirty || saving}>
            {saving ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : <Save className="h-4 w-4 mr-1.5" />} Save
          </Button>
        </div>
        {!canManage && (
          <p className="text-xs text-slate-500">Only the owner, or someone with “Manage Login Alerts”, can change these settings.</p>
        )}
      </CardContent></Card>

      <Card><CardContent className="p-4 space-y-3">
        <div>
          <div className="font-semibold text-slate-900">Other recipients</div>
          <p className="text-sm text-slate-600 mt-0.5">
            Each address gets a confirmation email first and receives nothing until its owner clicks the link.
          </p>
        </div>

        {canManage && (
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void add() }}>
            <Label htmlFor="la-email" className="sr-only">Email address</Label>
            <Input id="la-email" type="email" placeholder="name@example.com" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} className="max-w-sm" />
            <Button type="submit" size="sm" variant="outline" disabled={!newEmail.trim() || busy === "add"}>
              {busy === "add" ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : <Plus className="h-4 w-4 mr-1.5" />} Add
            </Button>
          </form>
        )}

        {settings.recipients.length === 0 ? (
          <p className="text-sm text-slate-500">No other recipients.</p>
        ) : (
          <div className="divide-y rounded-md border">
            {settings.recipients.map((r) => (
              <div key={r.id} className="flex items-center gap-3 px-3 py-2">
                <Mail className="h-4 w-4 text-slate-400 shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="text-sm text-slate-900 truncate">{r.email}</div>
                  <div className="text-xs text-slate-500">
                    Added {formatDate(r.addedAt)}{r.addedBy ? ` by ${r.addedBy}` : ""}
                    {r.verifiedAt && <> · confirmed {formatDate(r.verifiedAt)}</>}
                  </div>
                </div>
                {r.pending
                  ? <Badge variant="secondary" className="bg-amber-100 text-amber-800 hover:bg-amber-100">Waiting for confirmation</Badge>
                  : <Badge variant="secondary" className="bg-emerald-100 text-emerald-700 hover:bg-emerald-100">Confirmed</Badge>}
                {canManage && r.pending && (
                  <Button size="sm" variant="ghost" title="Send the confirmation email again" onClick={() => resend(r.id)} disabled={busy === `rs-${r.id}`}>
                    <RotateCw className="h-3.5 w-3.5" />
                  </Button>
                )}
                {canManage && (
                  <Button size="sm" variant="ghost" className="text-red-600" title="Remove" onClick={() => remove(r.id, r.email)} disabled={busy === `rm-${r.id}`}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                )}
              </div>
            ))}
          </div>
        )}
      </CardContent></Card>
    </div>
  )
}
