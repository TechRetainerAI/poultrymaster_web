import { useSyncExternalStore } from "react"
import { getReadOnlySnapshot, subscribeReadOnly } from "@/lib/iam/read-only"

/**
 * 734_Enock: is the signed-in person read-only in the ACTIVE company?
 *
 * A light read of what usePermissions last learned (it publishes the answer),
 * for shared components that only need this one fact. False on the server and
 * until the first permission read, which is the safe default for showing
 * buttons -- the Farm API refuses the request either way.
 */
export function useReadOnly(): boolean {
  return useSyncExternalStore(subscribeReadOnly, getReadOnlySnapshot, () => false)
}
