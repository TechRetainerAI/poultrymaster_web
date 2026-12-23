// =============================================================================
// Read-only employees (734_Enock), browser side.
//
// The Farm API refuses every change and export by a read-only employee at that
// company (IamEnforcementFilter, always on). The app follows the same rule so
// it does not offer buttons that can only fail: a permission key is
// `module.resource.action`, and only `view` keys survive read-only. Pages stay
// exactly as ticked in Staff Page Access.
// =============================================================================

/** Does this key name something other than looking (create, edit, delete, approve, reverse, export)? */
export function isChangeKey(key: string): boolean {
  const dot = key.lastIndexOf(".")
  if (dot < 0) return false
  return key.slice(dot + 1) !== "view"
}

/** `can` with every change and export key taken away; unchanged when not read-only. */
export function withReadOnly<K extends string>(can: (key: K) => boolean, readOnly: boolean): (key: K) => boolean {
  if (!readOnly) return can
  return (key: K) => !isChangeKey(key) && can(key)
}

// ---- Shared state ----------------------------------------------------------
// usePermissions (always mounted through the top navigation) publishes the
// answer here, so light components -- the shared form footer, the header
// badge, the page guard -- can follow it without each starting their own
// permission polling.

let current = false
const listeners = new Set<() => void>()

export function publishReadOnly(value: boolean) {
  if (value === current) return
  current = value
  for (const l of listeners) l()
}

export function subscribeReadOnly(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function getReadOnlySnapshot(): boolean {
  return current
}

/** Is a route a form for adding or changing a record (…/new, …/edit, …/create)? */
export function isWriteRoute(pathname: string): boolean {
  const parts = pathname.split("?")[0].split("/").filter(Boolean)
  return parts.some((p) => p === "new" || p === "edit" || p === "create")
}

/** The words the app shows wherever a read-only employee meets a refused action. */
export const READ_ONLY_MESSAGE =
  "You have read-only access in this company. Ask your administrator if you need to make changes."
