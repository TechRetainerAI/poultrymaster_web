// One signal for "something was added to a list". Every form list that is open listens and loads itself
// again, so a record made with "+ Add new" is there at once, in each dropdown that shows it.

import { useEffect, useRef } from "react"

const listeners = new Set<() => void>()

export function listsChanged() { for (const go of [...listeners]) go() }
export function onListsChanged(go: () => void) { listeners.add(go); return () => { listeners.delete(go) } }

/** Runs `go` (always the newest one) after something was added. */
export function useListsChanged(go: () => void) {
  const last = useRef(go)
  useEffect(() => { last.current = go })
  useEffect(() => onListsChanged(() => last.current()), [])
}
