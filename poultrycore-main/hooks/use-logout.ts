"use client"

import { useCallback } from "react"
import { signOut } from "@/lib/session/session-client"

/**
 * Sign out everywhere it matters: the session ends on the server (its refresh
 * token stops working), this browser forgets it, and every other open tab
 * shows the signed-out notice.
 */
export function useLogout() {
  return useCallback(() => {
    void signOut({ reason: "logout" })
  }, [])
}
