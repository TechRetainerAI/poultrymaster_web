// Doc3-D: when an API call reports an expired/invalid session (HTTP 401), the
// person must not keep attempting tasks. Since migration 637 the central fetch
// handling (lib/session/session-client.ts) has usually dealt with it already:
// it renews an expired token, and shows the non-dismissable "session expired"
// notice when the session really ended. This is for the ~45 modules that call
// it on their own 401: renew once; only if that fails, end the session the
// same central way (notice + return to this page after signing in again).
import { notifySessionEnded, refreshTokens, isSessionEnded } from "@/lib/session/session-client"

let checking = false

export function forceReauth(): void {
  if (typeof window === "undefined") return
  if (checking || isSessionEnded()) return
  if (window.location.pathname === "/login") return
  if (!localStorage.getItem("auth_token") && !localStorage.getItem("refresh_token")) {
    notifySessionEnded("revoked")
    return
  }
  checking = true
  void refreshTokens()
    .then((r) => {
      if (!r.ok && r.reason !== "network") notifySessionEnded(r.reason)
    })
    .finally(() => {
      checking = false
    })
}
