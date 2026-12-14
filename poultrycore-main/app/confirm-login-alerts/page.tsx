"use client"

// The link in a "confirm you want login alerts" email (migration 639).
// No sign-in: the one-time token in the link is the proof. The address only
// starts receiving login alerts after this succeeds. The token is read from the
// URL, sent once, and the URL is cleaned so it is not left in the history.

import { useEffect, useRef, useState } from "react"
import Image from "next/image"
import Link from "next/link"
import { CheckCircle2, Loader2, XCircle } from "lucide-react"
import { confirmLoginAlertRecipient } from "@/lib/api/login-alerts"

export default function ConfirmLoginAlertsPage() {
  const [state, setState] = useState<{ status: "working" | "ok" | "error"; message: string; organization?: string }>({
    status: "working", message: "Confirming…",
  })
  const sent = useRef(false)

  useEffect(() => {
    if (sent.current) return
    sent.current = true
    const token = new URLSearchParams(window.location.search).get("token") ?? ""
    window.history.replaceState(null, "", window.location.pathname)
    if (!token) {
      setState({ status: "error", message: "This link is incomplete. Open it again from the email." })
      return
    }
    void confirmLoginAlertRecipient(token).then((r) =>
      setState({ status: r.ok ? "ok" : "error", message: r.message, organization: r.organization }))
  }, [])

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-800 to-slate-900 flex items-center justify-center p-4">
      <div className="w-full max-w-md">
        <div className="flex justify-center mb-6">
          <div className="w-16 h-16 bg-white/10 rounded-full flex items-center justify-center shadow-lg">
            <Image src="/logo.png" alt="VisibilityCore logo" width={56} height={56} className="object-contain" priority />
          </div>
        </div>
        <div className="rounded-2xl bg-white p-6 shadow-xl text-center space-y-3">
          {state.status === "working" && <Loader2 className="h-10 w-10 mx-auto animate-spin text-slate-400" />}
          {state.status === "ok" && <CheckCircle2 className="h-10 w-10 mx-auto text-emerald-600" />}
          {state.status === "error" && <XCircle className="h-10 w-10 mx-auto text-red-600" />}
          <h1 className="text-lg font-semibold text-slate-900">Login alerts</h1>
          <p className="text-sm text-slate-600">{state.message}</p>
          {state.status === "ok" && state.organization && (
            <p className="text-xs text-slate-500">Organization: {state.organization}</p>
          )}
          <Link href="/login" className="inline-block text-sm font-medium text-blue-600 hover:underline">Go to sign in</Link>
        </div>
      </div>
    </div>
  )
}
