"use client"

// Sign-in session supervision for every page (migrations 636-638).
//
// Mounted once in app/layout.tsx. It:
//  - installs the central 401/403 handling (lib/session/session-client.ts);
//  - watches for deliberate activity (keys, clicks, touches, typing, scrolling
//    with the wheel) and reports it to the server at most once a minute;
//  - renews the short-lived access token just before it expires, which never
//    counts as activity;
//  - warns at 28 minutes of inactivity and signs out at 30 (the server enforces
//    the same limit on its own, so a closed laptop cannot cheat it);
//  - re-checks with the server when the tab comes back to the front;
//  - keeps every tab in step: a sign-out, an expiry or "stay signed in" in one
//    tab reaches the others.
//
// It does nothing until someone is signed in.

import { useCallback, useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { Clock, LogIn, LogOut, ShieldAlert, ShieldCheck, Building2 } from "lucide-react"
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import {
  countdownAnnouncement,
  formatCountdown,
  idlePhase,
  jwtExpiryMs,
  refreshDelayMs,
  sessionEndedText,
  shouldReportActivity,
} from "@/lib/session/session-core"
import {
  ACCESS_CHANGED_EVENT,
  clearAuthStorage,
  checkSession,
  hasToken,
  installSessionFetch,
  isSessionEnded,
  LAST_ACTIVITY_KEY,
  LAST_REPORT_KEY,
  loginUrl,
  markActivity,
  notifySessionEnded,
  onTabMessage,
  readLastActivity,
  readPolicy,
  refreshTokens,
  reportActivity,
  SESSION_ENDED_EVENT,
  SIGNED_IN_EVENT,
  signOut,
  staySignedIn,
} from "@/lib/session/session-client"

/** Events that mean a person is actually using the page. Not mousemove, not timers. */
const ACTIVITY_EVENTS = ["keydown", "pointerdown", "touchstart", "wheel", "input"] as const
/** Pages where nobody is signed in (or signing in is the point). */
const PUBLIC_PREFIXES = ["/login", "/login-2fa", "/register", "/forgot-password", "/reset-password", "/recover-access", "/confirm-login-alerts"]

type Ended = { reason: string; message?: string } | null
type AccessChange = { status?: string; message?: string } | null

export function SessionProvider() {
  const router = useRouter()
  const [signedIn, setSignedIn] = useState(false)
  const [warningMs, setWarningMs] = useState<number | null>(null)
  const [warningTotalMs, setWarningTotalMs] = useState(120_000)
  const [ended, setEnded] = useState<Ended>(null)
  const [accessChange, setAccessChange] = useState<AccessChange>(null)
  const [staying, setStaying] = useState(false)
  const [stayError, setStayError] = useState<string | null>(null)
  const [announcement, setAnnouncement] = useState("")
  const prevLeftRef = useRef<number>(Infinity)
  const lastMarkRef = useRef(0)
  const warningRef = useRef<number | null>(null)
  warningRef.current = warningMs

  const onPublicPage = () =>
    typeof window !== "undefined" && PUBLIC_PREFIXES.some((p) => window.location.pathname.startsWith(p))

  // --- install once --------------------------------------------------------
  useEffect(() => {
    ;(window as Window & { __vcSessionProvider?: boolean }).__vcSessionProvider = true
    installSessionFetch()
    setSignedIn(hasToken())
  }, [])

  // --- the session ended (this tab or another) ------------------------------
  const showEnded = useCallback((reason: string, message?: string) => {
    if (onPublicPage()) return
    setWarningMs(null)
    setEnded({ reason, message })
  }, [])

  useEffect(() => {
    const onEnded = (e: Event) => {
      const d = (e as CustomEvent).detail ?? {}
      showEnded(d.reason ?? "revoked", d.message)
    }
    const onAccess = (e: Event) => {
      const d = (e as CustomEvent).detail ?? {}
      if (onPublicPage()) return
      setAccessChange({ status: d.status, message: d.message })
    }
    const onSignedInHere = () => {
      setEnded(null)
      setAccessChange(null)
      setSignedIn(true)
    }
    window.addEventListener(SESSION_ENDED_EVENT, onEnded)
    window.addEventListener(ACCESS_CHANGED_EVENT, onAccess)
    window.addEventListener(SIGNED_IN_EVENT, onSignedInHere)

    const offTabs = onTabMessage((msg) => {
      if (msg.type === "ended") {
        // Another tab signed out or expired: this one stops too.
        notifySessionEnded(msg.reason, undefined, { broadcast: false })
      } else if (msg.type === "active") {
        setWarningMs(null)
        setStayError(null)
      } else if (msg.type === "signed-in") {
        setEnded(null)
        setAccessChange(null)
        setSignedIn(true)
      }
    })

    // A tab that signs out with an older build (or a page's own handler)
    // removes the token; notice that in the other tabs as well.
    const onStorage = (e: StorageEvent) => {
      if (e.key === "auth_token") {
        if (!e.newValue && e.oldValue && !onPublicPage()) notifySessionEnded("logout", undefined, { broadcast: false })
        if (e.newValue) setSignedIn(true)
      }
      if (e.key === LAST_ACTIVITY_KEY) {
        setWarningMs(null)
      }
    }
    window.addEventListener("storage", onStorage)

    return () => {
      window.removeEventListener(SESSION_ENDED_EVENT, onEnded)
      window.removeEventListener(ACCESS_CHANGED_EVENT, onAccess)
      window.removeEventListener(SIGNED_IN_EVENT, onSignedInHere)
      window.removeEventListener("storage", onStorage)
      offTabs()
    }
  }, [showEnded])

  // --- deliberate activity --------------------------------------------------
  useEffect(() => {
    if (!signedIn) return
    if (!readLastActivity()) markActivity()

    const onActivity = () => {
      if (document.visibilityState !== "visible" || isSessionEnded()) return
      const now = Date.now()
      // While the warning is up, only "Stay signed in" counts: a stray key
      // press must not silently extend a session the server may already be ending.
      if (warningRef.current !== null) return
      if (now - lastMarkRef.current < 5_000) return
      lastMarkRef.current = now
      markActivity(now)
    }
    for (const ev of ACTIVITY_EVENTS) window.addEventListener(ev, onActivity, { passive: true, capture: true })
    return () => {
      for (const ev of ACTIVITY_EVENTS) window.removeEventListener(ev, onActivity, { capture: true } as EventListenerOptions)
    }
  }, [signedIn])

  // --- the clock: warning, expiry, activity reports --------------------------
  useEffect(() => {
    if (!signedIn) return
    const tick = () => {
      if (!hasToken() || isSessionEnded() || onPublicPage()) {
        setWarningMs(null)
        return
      }
      const now = Date.now()
      const policy = readPolicy()
      const last = readLastActivity() || now
      const { phase, msLeft } = idlePhase(now, last, policy)

      if (phase === "expired") {
        setWarningMs(null)
        void signOut({ reason: "idle", redirect: false }).then(() => showEnded("idle"))
        return
      }
      if (phase === "warning") {
        setWarningTotalMs(Math.min(policy.warningSeconds * 1000, policy.idleMinutes * 60_000))
        const say = countdownAnnouncement(prevLeftRef.current, msLeft)
        if (say) setAnnouncement(say)
        prevLeftRef.current = msLeft
        setWarningMs(msLeft)
      } else {
        prevLeftRef.current = Infinity
        setWarningMs(null)
      }

      // Report real activity to the server, once a minute at most, from whichever tab sees it first.
      const lastReport = Number(localStorage.getItem(LAST_REPORT_KEY)) || 0
      if (phase === "active" && shouldReportActivity(now, last, lastReport)) {
        void reportActivity().then((r) => {
          if (!r.ok && !r.network) notifySessionEnded(r.reason)
        })
      }
    }
    tick()
    const id = window.setInterval(tick, 1_000)
    return () => window.clearInterval(id)
  }, [signedIn, showEnded])

  // --- quiet token renewal ------------------------------------------------------
  useEffect(() => {
    if (!signedIn) return
    let timer: number | undefined
    const schedule = () => {
      window.clearTimeout(timer)
      const delay = refreshDelayMs(jwtExpiryMs(localStorage.getItem("auth_token")), Date.now())
      if (delay == null) return
      timer = window.setTimeout(async () => {
        if (!hasToken() || isSessionEnded()) return
        const r = await refreshTokens()
        if (!r.ok && r.reason !== "network") notifySessionEnded(r.reason)
        schedule()
      }, delay)
    }
    schedule()
    const onStorage = (e: StorageEvent) => { if (e.key === "auth_token") schedule() }
    window.addEventListener("storage", onStorage)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener("storage", onStorage)
    }
  }, [signedIn])

  // --- coming back (tab focus, laptop wake, phone resume) ---------------------
  useEffect(() => {
    if (!signedIn) return
    let lastCheck = 0
    const onBack = async () => {
      if (document.visibilityState !== "visible" || !hasToken() || isSessionEnded() || onPublicPage()) return
      const now = Date.now()
      if (now - lastCheck < 20_000) return
      lastCheck = now
      // The local clock first (a long sleep is caught without a round trip)...
      const { phase } = idlePhase(now, readLastActivity() || now, readPolicy())
      if (phase === "expired") {
        await signOut({ reason: "idle", redirect: false })
        showEnded("idle")
        return
      }
      // ...then the server, which knows about revocations and terminations.
      const exp = jwtExpiryMs(localStorage.getItem("auth_token"))
      if (exp != null && exp - now < 60_000) {
        const r = await refreshTokens()
        if (!r.ok && r.reason !== "network") { notifySessionEnded(r.reason); return }
      }
      const s = await checkSession()
      if (!s.ok && !s.network) notifySessionEnded(s.reason)
    }
    document.addEventListener("visibilitychange", onBack)
    window.addEventListener("focus", onBack)
    window.addEventListener("online", onBack)
    void onBack()
    return () => {
      document.removeEventListener("visibilitychange", onBack)
      window.removeEventListener("focus", onBack)
      window.removeEventListener("online", onBack)
    }
  }, [signedIn, showEnded])

  // --- actions --------------------------------------------------------------
  const onStay = async () => {
    setStaying(true)
    setStayError(null)
    const r = await staySignedIn()
    setStaying(false)
    if (r.ok) {
      setWarningMs(null)
      prevLeftRef.current = Infinity
      return
    }
    if (r.network) {
      setStayError("We couldn't reach VisibilityCore. Check your connection and try again.")
      return
    }
    // The server says it is over: do not pretend the button saved it.
    notifySessionEnded(r.reason)
  }

  const onLogOutNow = () => {
    setWarningMs(null)
    void signOut({ reason: "logout" })
  }

  const onSignInAgain = () => {
    const reason = ended?.reason
    clearAuthStorage()
    setEnded(null)
    setSignedIn(false)
    window.location.href = loginUrl(reason ?? "revoked")
  }

  const onAccessOk = () => {
    setAccessChange(null)
    router.push("/business-office")
  }

  const endedText = sessionEndedText(ended?.reason)
  const showWarning = warningMs !== null && !ended
  const pct = showWarning ? Math.max(0, Math.min(100, (warningMs! / warningTotalMs) * 100)) : 0

  return (
    <>
      {/* Inactivity warning */}
      <AlertDialog open={showWarning}>
        <AlertDialogContent
          className="sm:max-w-md"
          onEscapeKeyDown={(e) => e.preventDefault()}
          aria-describedby="vc-idle-desc"
        >
          <AlertDialogHeader className="items-center text-center sm:text-center">
            <div className="mb-1 flex h-14 w-14 items-center justify-center rounded-full bg-amber-50 ring-8 ring-amber-50/60 dark:bg-amber-950/40 dark:ring-amber-950/20">
              <Clock className="h-7 w-7 text-amber-600 dark:text-amber-400" aria-hidden />
            </div>
            <AlertDialogTitle className="text-xl">Are you still there?</AlertDialogTitle>
            <AlertDialogDescription id="vc-idle-desc" className="text-center">
              You&apos;ve been inactive for a while. For your security, your session will end automatically unless you
              choose to continue.
            </AlertDialogDescription>
          </AlertDialogHeader>

          <div className="space-y-3 py-1">
            <div className="text-center">
              <div className="text-4xl font-semibold tabular-nums tracking-tight text-foreground" aria-hidden>
                {formatCountdown(warningMs ?? 0)}
              </div>
              <div className="mt-1 text-xs text-muted-foreground">until you are signed out</div>
            </div>
            <Progress value={pct} className="h-1.5 [&>div]:bg-amber-500" aria-hidden />
            <p className="sr-only" aria-live="polite" aria-atomic="true">{announcement}</p>
            <p className="text-center text-xs text-muted-foreground">
              Signing out idle sessions keeps your farm&apos;s records safe on shared or unattended devices.
            </p>
            {stayError && (
              <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-center text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300">
                {stayError}
              </p>
            )}
          </div>

          <AlertDialogFooter className="flex-col-reverse gap-2 sm:flex-row sm:justify-center">
            <Button variant="outline" onClick={onLogOutNow} disabled={staying}>
              <LogOut className="mr-2 h-4 w-4" aria-hidden />
              Log Out Now
            </Button>
            <Button onClick={onStay} disabled={staying} autoFocus className="min-w-[10rem]">
              <ShieldCheck className="mr-2 h-4 w-4" aria-hidden />
              {staying ? "Checking…" : "Stay Signed In"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Session ended: cannot be dismissed, only signed back into */}
      <AlertDialog open={!!ended}>
        <AlertDialogContent className="sm:max-w-md" onEscapeKeyDown={(e) => e.preventDefault()}>
          <AlertDialogHeader className="items-center text-center sm:text-center">
            <div className="mb-1 flex h-14 w-14 items-center justify-center rounded-full bg-slate-100 ring-8 ring-slate-100/60 dark:bg-slate-800 dark:ring-slate-800/40">
              <ShieldAlert className="h-7 w-7 text-slate-700 dark:text-slate-200" aria-hidden />
            </div>
            <AlertDialogTitle className="text-xl">{endedText.title}</AlertDialogTitle>
            <AlertDialogDescription className="text-center">
              {endedText.body}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <p className="text-center text-xs text-muted-foreground">
            Anything you had not saved was not sent. After you sign in you&apos;ll come back to this page.
          </p>
          <AlertDialogFooter className="sm:justify-center">
            <Button onClick={onSignInAgain} autoFocus className="min-w-[10rem]">
              <LogIn className="mr-2 h-4 w-4" aria-hidden />
              Sign In Again
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Access to this company ended (termination / suspension) */}
      <AlertDialog open={!!accessChange && !ended}>
        <AlertDialogContent className="sm:max-w-md" onEscapeKeyDown={(e) => e.preventDefault()}>
          <AlertDialogHeader className="items-center text-center sm:text-center">
            <div className="mb-1 flex h-14 w-14 items-center justify-center rounded-full bg-orange-50 ring-8 ring-orange-50/60 dark:bg-orange-950/40 dark:ring-orange-950/20">
              <Building2 className="h-7 w-7 text-orange-600 dark:text-orange-400" aria-hidden />
            </div>
            <AlertDialogTitle className="text-xl">Your Access Has Changed</AlertDialogTitle>
            <AlertDialogDescription className="text-center">
              Your access to this company is no longer active. Please contact your company administrator if you believe
              this is an error.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <p className="text-center text-xs text-muted-foreground">
            If you work for other companies, you can open them from the Business Office.
          </p>
          <AlertDialogFooter className="flex-col-reverse gap-2 sm:flex-row sm:justify-center">
            <Button variant="outline" onClick={() => void signOut({ reason: "logout" })}>
              <LogOut className="mr-2 h-4 w-4" aria-hidden />
              Sign Out
            </Button>
            <Button onClick={onAccessOk} autoFocus>
              <Building2 className="mr-2 h-4 w-4" aria-hidden />
              Go to Business Office
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
