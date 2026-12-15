"use client"

// Admin-assisted access recovery (migration 638).
//
// The employee's administrator gave them a one-time recovery code (it lasts
// 15 minutes and works once). Here the employee proves who they are with it
// and chooses their own new password: the administrator never sees or sets
// it. On success every device the employee was signed in on is signed out.
//
// Nothing here is kept: the code and passwords live only in this form's state,
// are sent once over the same-origin proxy, and are cleared afterwards.

import type React from "react"
import { useState } from "react"
import Image from "next/image"
import Link from "next/link"
import { Eye, EyeOff, KeyRound, Lock, User, CheckCircle2, Loader2, ChevronLeft } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { recoverAccess } from "@/lib/api/employee-access"

/** XXXX-XXXX as the person types; the server ignores the dash and case. */
function formatCode(raw: string): string {
  const clean = raw.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8)
  return clean.length > 4 ? `${clean.slice(0, 4)}-${clean.slice(4)}` : clean
}

export default function RecoverAccessPage() {
  const [username, setUsername] = useState("")
  const [code, setCode] = useState("")
  const [password, setPassword] = useState("")
  const [confirm, setConfirm] = useState("")
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [done, setDone] = useState<string | null>(null)

  const codeComplete = code.replace(/-/g, "").length === 8
  const mismatch = confirm.length > 0 && password !== confirm
  const canSubmit = username.trim() && codeComplete && password.length >= 8 && password === confirm && !busy

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!canSubmit) return
    setBusy(true)
    setError("")
    const r = await recoverAccess({ username: username.trim(), code, newPassword: password, confirmPassword: confirm })
    setBusy(false)
    // Never keep the secrets around, whatever the answer.
    setPassword("")
    setConfirm("")
    if (r.ok) {
      setCode("")
      setDone(r.data.message)
      return
    }
    if (r.code === "locked") setCode("")
    setError(r.message)
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-800 to-slate-900 flex items-center justify-center p-4">
      <div className="w-full max-w-md">
        <div className="flex justify-center mb-6">
          <div className="w-16 h-16 bg-white/10 rounded-full flex items-center justify-center shadow-lg">
            <Image src="/logo.png" alt="VisibilityCore logo" width={56} height={56} className="object-contain" priority />
          </div>
        </div>

        <div className="rounded-2xl bg-white/5 ring-1 ring-white/10 p-6 sm:p-8 shadow-xl backdrop-blur">
          {done ? (
            <div className="text-center space-y-4" role="status">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-500/15 ring-8 ring-emerald-500/10">
                <CheckCircle2 className="h-7 w-7 text-emerald-400" aria-hidden />
              </div>
              <h1 className="text-2xl font-semibold text-white">Password changed</h1>
              <p className="text-sm text-slate-300">{done}</p>
              <p className="text-xs text-slate-400">
                For your security, you have been signed out on every other device.
              </p>
              <Link href="/login" className="block">
                <Button className="w-full h-11 bg-orange-500 hover:bg-orange-600 text-white">Go to Sign In</Button>
              </Link>
            </div>
          ) : (
            <>
              <div className="text-center mb-6">
                <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-orange-500/15">
                  <KeyRound className="h-6 w-6 text-orange-400" aria-hidden />
                </div>
                <h1 className="text-2xl font-semibold text-white">Recover your account</h1>
                <p className="mt-2 text-sm text-slate-300">
                  Enter the recovery code your administrator gave you, then choose a new password. The code works once
                  and expires after 15 minutes.
                </p>
              </div>

              {error && (
                <div role="alert" className="mb-5 rounded-lg border border-red-500/30 bg-red-900/20 p-3">
                  <p className="text-sm text-red-300">{error}</p>
                </div>
              )}

              <form onSubmit={submit} className="space-y-4" autoComplete="off">
                <div className="space-y-1.5">
                  <Label htmlFor="ra-user" className="text-slate-200">Username</Label>
                  <div className="relative">
                    <User className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden />
                    <Input
                      id="ra-user"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      autoComplete="username"
                      className="h-11 pl-10 bg-slate-700/50 border-slate-600 text-white placeholder:text-slate-400"
                      placeholder="Your username"
                      disabled={busy}
                      required
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="ra-code" className="text-slate-200">Recovery code</Label>
                  <Input
                    id="ra-code"
                    value={code}
                    onChange={(e) => setCode(formatCode(e.target.value))}
                    inputMode="text"
                    autoComplete="one-time-code"
                    autoCapitalize="characters"
                    spellCheck={false}
                    className="h-12 text-center font-mono text-xl tracking-[0.3em] bg-slate-700/50 border-slate-600 text-white placeholder:text-slate-500"
                    placeholder="XXXX-XXXX"
                    aria-describedby="ra-code-help"
                    disabled={busy}
                    required
                  />
                  <p id="ra-code-help" className="text-xs text-slate-400">8 letters and numbers. The dash is optional.</p>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="ra-pass" className="text-slate-200">New password</Label>
                  <div className="relative">
                    <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden />
                    <Input
                      id="ra-pass"
                      type={show ? "text" : "password"}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      autoComplete="new-password"
                      className="h-11 pl-10 pr-12 bg-slate-700/50 border-slate-600 text-white placeholder:text-slate-400"
                      placeholder="At least 8 characters"
                      aria-describedby="ra-pass-help"
                      disabled={busy}
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShow((v) => !v)}
                      className="absolute right-2 top-1/2 inline-flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md text-slate-300 hover:text-white"
                      aria-label={show ? "Hide passwords" : "Show passwords"}
                    >
                      {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                  <p id="ra-pass-help" className="text-xs text-slate-400">
                    Use upper and lower case letters, a number and a symbol.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="ra-confirm" className="text-slate-200">Confirm new password</Label>
                  <Input
                    id="ra-confirm"
                    type={show ? "text" : "password"}
                    value={confirm}
                    onChange={(e) => setConfirm(e.target.value)}
                    autoComplete="new-password"
                    className="h-11 bg-slate-700/50 border-slate-600 text-white placeholder:text-slate-400"
                    aria-invalid={mismatch}
                    disabled={busy}
                    required
                  />
                  {mismatch && <p className="text-xs text-red-300">The two passwords do not match.</p>}
                </div>

                <Button
                  type="submit"
                  disabled={!canSubmit}
                  className="w-full h-11 bg-orange-500 hover:bg-orange-600 text-white disabled:opacity-50"
                >
                  {busy ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Setting password…</> : "Set new password"}
                </Button>
              </form>

              <div className="mt-6 flex items-center justify-between text-sm">
                <Link href="/login" className="inline-flex items-center text-slate-300 hover:text-white">
                  <ChevronLeft className="mr-1 h-4 w-4" /> Back to Sign In
                </Link>
                <Link href="/forgot-password" className="text-orange-400 hover:text-orange-300">
                  Reset by email instead
                </Link>
              </div>
            </>
          )}
        </div>
        <p className="mt-4 text-center text-xs text-slate-400">
          No code? Ask the administrator of the company you work for. They can issue one from Business Office →
          Users &amp; Permissions.
        </p>
      </div>
    </div>
  )
}
